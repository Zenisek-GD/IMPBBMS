import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import express from "express";
import mysql from "mysql2/promise";

test("Supply Office handoff, stage tracking and overdue email delivery", {
  skip: process.env.RUN_PROCUREMENT_DB_TESTS !== "1", timeout: 180_000,
}, async (t) => {
  const name = "impbbms_supply_test_" + crypto.randomBytes(6).toString("hex");
  const port = Number(process.env.PROCUREMENT_TEST_DB_PORT ?? 3306);
  Object.assign(process.env, {
    DB_HOST: "127.0.0.1", DB_PORT: String(port), DB_NAME: name, DB_USER: "root", DB_PASSWORD: "",
    NODE_ENV: "test", SUPPLY_ALERT_EMAIL_ENABLED: "false",
  });
  const admin = await mysql.createConnection({ host: "127.0.0.1", port, user: "root", password: "" });
  await admin.query("CREATE DATABASE " + name);
  let db, server;
  t.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (db) await db.sequelize.close();
    assert.match(name, /^impbbms_supply_test_[a-f0-9]{12}$/);
    await admin.query("DROP DATABASE " + name);
    await admin.end();
  });
  db = await import("../models/index.js");
  const { default: routes } = await import("../routes/contractRoutes.js");
  const { default: financeRoutes } = await import("../routes/financeRoutes.js");
  const { wrapRouterStack, errorHandler } = await import("../middleware/asyncHandler.js");
  const { credentialStamp } = await import("../services/authPolicy.js");
  const { supplyConfig, loadSupplyStages, projectSupplyStage, listStalledSupplyFindings, supplyContractInclude } =
    await import("../services/supplyWorkflow.js");
  const { sweepSupplyOverdue } = await import("../services/supplyOverdueSweep.js");
  const { migrateSupplyDeliveryColumns } = await import("../services/migrateSupplyDelivery.js");
  await db.sequelize.sync();
  await t.test("additive migration preserves existing delivery records and is repeatable", async () => {
    const legacy = await db.Delivery.create({ description: "Existing report", status: "reported" });
    const query = db.sequelize.getQueryInterface();
    const table = db.Delivery.getTableName();
    const fields = ["fulfillmentType", "deliveryReference", "isPartial"];
    await query.addIndex(table, ["contractId"], { name: "legacy_delivery_contract_fk" });
    await query.removeIndex(table, "delivery_contract_reference_uq");
    for (const field of fields) await query.removeColumn(table, field);
    assert.deepEqual(await migrateSupplyDeliveryColumns(), fields);
    await db.Delivery.sync();
    assert.deepEqual(await migrateSupplyDeliveryColumns(), []);
    await legacy.reload();
    assert.equal(legacy.description, "Existing report");
    assert.equal(legacy.status, "reported");
    assert.ok(fields.every((field) => legacy.get(field) === null));
    await legacy.destroy();
  });

  const office = await db.Department.create({ code: "GSO", name: "Supply Office" });
  const otherOffice = await db.Department.create({ code: "OTHER", name: "Other department" });
  const scanner = await db.Permission.create({ key: "delivery.report", module: "delivery", description: "Inspect" });
  const supplierGrant = await db.Permission.create({ key: "delivery.submitInvoice", module: "delivery", description: "Supply" });
  const staffRole = await db.Role.create({ key: "headOfOffice", name: "Office Head" });
  const vendorRole = await db.Role.create({ key: "vendor", name: "Supplier" });
  const viewPayment = await db.Permission.create({ key: "payment.view", module: "payment", description: "View vouchers" });
  const financeOfficer = async (key, label, code, action) => {
    const office = await db.Department.create({ code, name: label });
    const role = await db.Role.create({ key, name: label });
    const grant = await db.Permission.create({ key: action, module: "payment", description: label });
    await role.addPermissions([viewPayment, grant]);
    return addUser(label, role, office.id);
  };
  await staffRole.addPermission(scanner);
  await vendorRole.addPermission(supplierGrant);
  const addUser = (label, role, departmentId) => db.User.create({
    name: label, email: label.toLowerCase().replaceAll(" ", "-") + "@example.test",
    password: "test-only", roleId: role.id, departmentId,
  });
  const inspector = await addUser("QA Inspector", staffRole, office.id);
  const otherInspector = await addUser("Other Inspector", staffRole, otherOffice.id);
  const supplier = await addUser("QA Supplier", vendorRole);
  const otherSupplier = await addUser("Other Supplier", vendorRole);
  const accountant = await financeOfficer("municipalAccountant", "QA Accountant", "ACCTG", "payment.certify");
  const mayor = await financeOfficer("hope","QA Mayor","OMAYOR","payment.approveVoucher");
  const treasurer = await financeOfficer("municipalTreasurer", "QA Treasurer", "TREAS", "payment.release");
  const vendor = await db.Vendor.create({ businessName: "Synthetic supplier", userId: supplier.id });
  const addContract = (label, category = "goods") => db.Contract.create({
    contractNo: label, amount: 1_500, category, status: "active", vendorId: vendor.id,
    noticeToProceedAt: new Date("2026-01-01T00:00:00Z"),
  });
  const purchase = await addContract("PO-SUPPLY-1");
  const service = await addContract("PO-SERVICE-1");
  const users = new Map([inspector, otherInspector, supplier, otherSupplier, accountant, mayor, treasurer].map((user) => [user.id, user]));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const user = users.get(Number(req.get("X-Test-Actor")));
    if (user) req.session = {
      userId: user.id, authAt: Date.now(), loginSessionExpiresAt: Date.now() + 60_000, credentialHash: credentialStamp(user),
    };
    next();
  });
  wrapRouterStack(routes);
  wrapRouterStack(financeRoutes);
  app.use("/contracts", routes);
  app.use("/finance", financeRoutes);
  app.use(errorHandler);
  server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  const request = async (user, path, payload) => {
    const response = await fetch(origin + path, {
      ...(payload ? { method: "POST", body: JSON.stringify(payload) } : {}),
      headers: { "Content-Type": "application/json", ...(user ? { "X-Test-Actor": String(user.id) } : {}) },
    });
    return { status: response.status, body: await response.json() };
  };

  let goodsId, serviceId, firstScan;
  const config = supplyConfig({ SUPPLY_INSPECTION_HOURS: "1", SUPPLY_ALERT_REMINDER_HOURS: "2", SUPPLY_ALERT_EMAIL_ENABLED: "true" });
  await t.test("goods and general services reach the same Supply Office queue without duplicate handoffs", async () => {
    const report = { deliveryReference: "DR-GOODS-01", fulfillmentType: "goods", isPartial: true, description: "4 of 10 units delivered", deliveredAt: "2026-01-09" };
    const first = await request(supplier, "/contracts/" + purchase.id + "/deliveries", report);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    goodsId = first.body.id;
    const repeated = await request(supplier, "/contracts/" + purchase.id + "/deliveries", report);
    assert.equal(repeated.status, 200);
    assert.equal(repeated.body.id, goodsId);
    assert.equal((await request(supplier, "/contracts/" + purchase.id + "/deliveries", { ...report, description: "Different lot" })).status, 409);
    assert.equal((await request(otherSupplier, "/contracts/" + purchase.id + "/deliveries", report)).status, 403);
    const completion = await request(supplier, "/contracts/" + service.id + "/deliveries", {
      deliveryReference: "SR-SERVICE-01", fulfillmentType: "services", description: "Completed scheduled maintenance", isPartial: false,
    });
    assert.equal(completion.status, 201, JSON.stringify(completion.body));
    serviceId = completion.body.id;
    assert.equal(await db.Delivery.count(), 2);
    const queue = await request(inspector, "/contracts/deliveries/all");
    assert.equal(queue.status, 200);
    assert.deepEqual(queue.body.map((row) => row.fulfillmentType).sort(), ["goods", "services"]);
    assert.ok(queue.body.every((row) => row.status === "reported" && row.stage.key === "inspection"));
    assert.ok(queue.body.every((row) => row.stage.assignedUser === inspector.name));
    const source = await request(supplier, `/contracts?contractId=${purchase.id}`);
    assert.deepEqual(source.body.map((row) => row.id), [purchase.id]);
    assert.deepEqual((await request(otherSupplier, `/contracts?contractId=${purchase.id}`)).body, []);
    const notices = await db.Notification.findAll({ where: { type: "delivery.reported" } });
    assert.equal(notices.length, 2);
    assert.ok(notices.every((notice) => notice.recipientId === inspector.id));
    assert.equal(await db.AuditLog.count({ where: { actionType: "delivery.routedToSupply" } }), 2);
    const read = await request(inspector, first.body.trackingPath.replace("/deliveries?delivery=", "/contracts/deliveries/") + "/tracking");
    assert.equal(read.status, 200, JSON.stringify(read.body));
    assert.equal(read.body.stage.assignedUser, inspector.name);
    assert.equal(read.body.timeline.find((event) => event.label.includes("routed")).actorName, supplier.name);
    const path = "/contracts/deliveries/" + goodsId + "/tracking";
    assert.equal((await request(null, path)).status, 401);
    assert.equal((await request(otherSupplier, path)).status, 404);
    assert.equal((await request(supplier, path)).status, 200);
    assert.equal((await request(supplier, "/contracts/deliveries/" + goodsId + "/inspect", { result: "accepted" })).status, 403);
    const latest = await db.Delivery.findByPk(serviceId);
    firstScan = new Date(latest.createdAt.getTime() + 3_600_001);
  });

  await t.test("scheduled scanning queues once, retries explicit temporary failures and records only accepted mail", async () => {
    const deliveries = await db.Delivery.findAll({ order: [["id", "ASC"]] });
    const before = new Date(deliveries[0].createdAt.getTime() + 3_599_000);
    const emails = [];
    const smtp = async (message) => {
      emails.push(message);
      return emails.length === 1 ? { accepted: false, retryable: true, code: "smtp_451" } : { accepted: true };
    };
    const scan = (now, emailEnabled = true) => sweepSupplyOverdue({
      now, config: { ...config, emailEnabled }, origin: "https://app.example.test", sendMail: smtp,
    });
    assert.deepEqual(await scan(before), { queued: 0, sent: 0 });
    await deliveries[0].update({ description: "The report was clarified without advancing stage." });
    assert.deepEqual(await scan(firstScan, false), { queued: 2, sent: 0 });
    assert.equal(await db.SupplyStageEmail.count({ where: { state: "queued" } }), 2);
    // Stage timing used createdAt despite an unrelated edit to description.
    const contracts = await db.Contract.findAll({ include: [{ model: db.Delivery, as: "deliveries" }] });
    const bottlenecks = await listStalledSupplyFindings(contracts, { now: firstScan, config });
    assert.equal(bottlenecks.length, 2);
    assert.ok(bottlenecks.every((row) => row.responsibleOffice === "Supply Office"));
    const repeated = await Promise.all([scan(firstScan), scan(firstScan)]);
    assert.equal(repeated.reduce((total, run) => total + run.queued, 0), 0);
    assert.equal(emails.length, 2);
    assert.equal(await db.SupplyStageEmail.count({ where: { state: "retry", sentAt: null } }), 1);
    assert.equal(await db.SupplyStageEmail.count({ where: { state: "sent" } }), 1);
    assert.ok(emails.every((email) => email.to === inspector.email
      && email.text.includes("Internal deadline") && email.text.includes("https://app.example.test/deliveries?delivery=")));
    assert.ok(emails.some((email) => email.text.includes("Classification: Goods")));
    assert.ok(emails.some((email) => email.text.includes("Classification: Services")));
    await scan(new Date(firstScan.getTime() + 300_001));
    assert.equal(emails.length, 3);
    assert.equal(new Set(emails.map((email) => email.messageId)).size, 2);
    assert.equal(await db.SupplyStageEmail.count({ where: { state: "sent" } }), 2);

    // A partial report cannot authorize invoicing the entire contract.
    assert.equal((await request(inspector, "/contracts/deliveries/" + goodsId + "/inspect", { result: "accepted" })).status, 400);
    assert.equal((await request(inspector, "/contracts/deliveries/" + goodsId + "/inspect", { result: "accepted", acceptedValue: 1500 })).status, 400);
    const accepted = await request(inspector, "/contracts/deliveries/" + goodsId + "/inspect", { result: "accepted", acceptedValue: 600, acceptedQuantityNote: "4 units" });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    const completed = await db.Delivery.findByPk(goodsId);
    assert.equal(Number(completed.acceptedValue), 600);
    assert.equal(completed.acceptedQuantityNote, "4 units");
    assert.equal((await purchase.reload()).status, "active");
    assert.equal(await db.SupplyStageEmail.count({ where: { deliveryId: goodsId, resolvedAt: null } }), 0);
    await scan(new Date(firstScan.getTime() + 7_200_001));
    assert.equal(emails.length, 4);
    assert.match(emails.at(-1).subject, /SR-SERVICE-01/);

    const serviceAccepted = await request(inspector, "/contracts/deliveries/" + serviceId + "/inspect", {
      result: "accepted", acceptedValue: 900, acceptedQuantityNote: "A stock count submitted by mistake",
    });
    assert.equal(serviceAccepted.status, 200);
    assert.equal((await db.Delivery.findByPk(serviceId)).acceptedQuantityNote, null);
    assert.equal(await db.SupplyStageEmail.count({ where: { deliveryId: serviceId, resolvedAt: null } }), 0);
    const detail = await request(inspector, "/contracts/deliveries/" + goodsId + "/tracking");
    assert.equal(detail.body.stage.key, "invoice");
    assert.equal(detail.body.lastAction.actorName, inspector.name);
  });

  await t.test("invoice, return, payment and missing-history timers follow the recorded transition", async () => {
    const response = await request(supplier, "/finance/invoices", { contractId: purchase.id, deliveryId: goodsId, amount: 600, supplierInvoiceRef: "QA-600" });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const id = response.body.id;
    const delivery = await db.Delivery.findByPk(goodsId, { include: [supplyContractInclude()] });
    assert.equal((await loadSupplyStages([delivery]))[0].stage.key, "certification");
    const invoice = await db.Invoice.findByPk(id);
    const missing = projectSupplyStage(delivery, { ...invoice.get({ plain: true }), status: "returned" });
    assert.equal(missing.missingStart, true);
    assert.equal(missing.overdue, false);
    const date = new Date("2026-01-15T07:00:00Z");
    assert.equal(projectSupplyStage(delivery, { ...invoice.get({ plain: true }), status: "returned" }, date).startedAt.toISOString(), date.toISOString());
    const finance = { ...invoice.get({ plain: true }), status: "certified", payment: { id: 5, status: "prepared", preparedAt: date } };
    assert.equal(projectSupplyStage(delivery, finance).key, "voucher");
    assert.equal(projectSupplyStage(delivery, { ...finance, status: "paid", payment: { ...finance.payment, status: "released", releasedAt: date } }).key, "paid");
    assert.equal(projectSupplyStage({ ...delivery.get({ plain: true }), contract: { status: "rescinded" } }, finance).overdue, false);

    const path = "/contracts/deliveries/" + goodsId + "/tracking";
    const assertStage = async (user, stage, responsible, transition) => {
      const detail = await request(user, path);
      assert.equal(detail.status, 200, JSON.stringify(detail.body));
      assert.equal(detail.body.stage.key, stage);
      if (responsible) assert.equal(detail.body.stage.assignedUser, responsible.name);
      assert.equal(detail.body.lastAction.label, transition);
    };
    await assertStage(accountant, "certification", accountant, "Supplier invoice submitted");
    const returned = await request(accountant, `/finance/invoices/${id}/certify`, { decision: "return", remarks: "Correct the invoice reference" });
    assert.equal(returned.status, 200, JSON.stringify(returned.body));
    await assertStage(supplier, "correction", null, "Invoice returned for correction");
    assert.equal((await request(supplier, path)).body.lastAction.remarks, "Correct the invoice reference");
    assert.equal((await request(supplier, `/finance/invoices/${id}/resubmit`, { amount: 600, supplierInvoiceRef: "QA-600-CORRECTED" })).status, 200);
    assert.equal((await request(accountant, `/finance/invoices/${id}/certify`, { decision: "certify" })).status, 200);
    await assertStage(accountant, "voucher", mayor, "Disbursement voucher prepared");
    const voucher = await db.Payment.findOne({ where: { invoiceId: id } });
    const {documentedVoucher} = await import("./validationFixtures.mjs");
    assert.equal((await request(treasurer, `/finance/payments/${voucher.id}/approve`, documentedVoucher)).status,403);
    assert.equal((await request(mayor, `/finance/payments/${voucher.id}/approve`, documentedVoucher)).status,200);
    await assertStage(treasurer, "release", treasurer, "Voucher approval recorded");
    assert.equal((await request(treasurer, `/finance/payments/${voucher.id}/release`, { method: "bankTransfer" })).status, 200);
    await assertStage(inspector, "paid", null, "Payment released");
    assert.equal((await purchase.reload()).status, "active");
  });

  await t.test("infrastructure keeps its existing inspection notification and stays outside the goods and services timers", async () => {
    const works = await addContract("PO-WORKS-1", "infrastructure");
    const report = await request(supplier, `/contracts/${works.id}/deliveries`, {
      description: "Infrastructure progress reported", fulfillmentType: "works",
    });
    assert.equal(report.status, 201, JSON.stringify(report.body));
    const path = `/contracts/deliveries/${report.body.id}/tracking`;
    const tracked = (await request(inspector, path)).body;
    assert.equal(tracked.stage.key, "inspection");
    assert.equal(tracked.stage.timeLimitHours, null);
    const notices = await db.Notification.findAll({ where: { type: "delivery.accepted", refEntity: "delivery", refId: report.body.id } });
    assert.deepEqual(notices.map((notice) => notice.recipientId).sort(), [inspector.id, otherInspector.id].sort());
  });
});
