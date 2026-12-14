// Disposable MySQL test fixtures only. No posting, payment or external call is made.
export async function pastNotices(m, rfq) {
  const publishedAt = new Date(Date.now() - 10 * 86400000);
  await m.Announcement.create({
    rfqId: rfq.id,
    title: rfq.title,
    body: "Fictional RFQ notice",
    status: "published",
    publishedAt,
  });
  for (const channel of ["philgeps", "premises"])
    await m.ProcurementEvidence.create({
      rfqId: rfq.id,
      channel,
      eventAt: publishedAt,
      reference: "TEST-" + channel,
      proof: "Synthetic filing",
      recordedById: 1,
      verifiedById: 2,
      verifiedAt: publishedAt,
      status: "verified",
    });
}

export const documentedVoucher = {
  basis: "approved",
  departmentCertification: "TEST-DEPT",
  appropriation: "TEST-BUDGET",
  obligation: "TEST-ORS",
  funds: "TEST-TREAS",
  authority: "TEST-LCE",
};

export async function engineeringStudy({
  m,
  call,
  app,
  office,
  requester,
  secretariat,
  chair,
  head,
  year,
  assert,
  quantity = 1,
}) {
  const prices = await import("../controllers/priceIndexController.js");
  const ms = await import("../controllers/marketScopingController.js");
  const { GPPB_MATRIX_PARAMETERS } = await import("../services/marketScopingService.js");
  const profile = {
    code: "ME-101",
    name: "Measuring tape",
    category: "Tools",
    subcategory: "Survey",
    specifications: "30 m fiberglass reel",
    unit: "piece",
    unitPrice: 650,
    source: "Fictional BAC catalog",
    effective: `${year}-01-01`,
    validUntil: `${year}-12-31`,
    evidence: "TEST-CATALOG-01",
  };
  const [ref] = await call(prices.createPrices, secretariat, {}, profile);
  const study = await m.MarketScoping.create({
    referenceNo: `MS-ENG-${app.id}`,
    fiscalYear: year,
    title: app.projectTitle,
    appEntryId: app.id,
    departmentId: office.id,
    createdById: requester.id,
    conductedById: requester.id,
    proposedAbc: 1000 * quantity,
  });
  const params = { id: study.id };
  const items = await m.MarketScopingItem.bulkCreate(
    ["Measuring tape", "Survey markers"].map((itemName, i) => ({
      marketScopingId: study.id,
      itemNo: i + 1,
      itemName,
      technicalSpecifications: i ? "Water resistant, pack of four field markers" : null,
      unit: "piece",
      quantity,
    })),
  );
  const indexed = { priceIndexId: ref.id, marketScopingItemId: items[0].id, unitPrice: 1 };
  const review = { status: "verified", remarks: "Checked filed source and matching specifications." };
  await assert.rejects(call(prices.reviewPrice, secretariat, { priceId: ref.id }, review), /different BAC/);
  await assert.rejects(call(ms.createMarketScopingObservation, requester, params, indexed), /no longer current/);
  await call(prices.reviewPrice, chair, { priceId: ref.id }, review);
  await call(ms.createMarketScopingObservation, requester, params, indexed);
  const [later] = await call(prices.createPrices, secretariat, {}, { ...profile, unitPrice: 675 });
  await call(prices.reviewPrice, chair, { priceId: later.id }, review);
  const saved = await m.MarketScopingObservation.findOne({ where: { marketScopingId: study.id } });
  assert.equal(Number(saved.unitPrice), 650);
  assert.equal(saved.priceIndexSnapshot.revision, ref.revision);
  await call(ms.createMarketScopingObservation, requester, params, {
    sourceType: "canvass",
    marketScopingItemId: items[1].id,
    sourceName: "Fictional survey depot",
    sourceReference: "ENG-INQUIRY-01",
    quantity,
    unit: "piece",
    unitPrice: 350,
    vatIncluded: true,
  });
  await assert.rejects(call(ms.submitMarketScoping, requester, params), /methodology/);
  await m.MarketScopingMethod.create({
    marketScopingId: study.id,
    methodType: "canvassing",
    isConducted: true,
    activityDate: new Date().toISOString().slice(0, 10),
    summary: "Compared indexed tape with a separate inquiry for markers.",
  });
  const assessment = {
    observedFactsSummary: "Both items available for delivery within seven days. Dry storage confirmed.",
    conclusionExplanation: "Each kit costs PHP 1,000. Verify item specifications on delivery.",
  };
  for (const param of GPPB_MATRIX_PARAMETERS) {
    assessment[param.statusField] = "yes";
    assessment[param.remarksField] = "Reviewed the filed catalog and inquiry for the two survey items.";
  }
  await call(ms.upsertMarketScopingAssessment, requester, params, assessment);
  await call(ms.submitMarketScoping, requester, params);
  await call(ms.verifyMarketScoping, chair, params, { remarks: "Prices and supply conditions checked." });
  await call(ms.completeMarketScoping, head, params, { remarks: "Checklist reviewed and completed." });
  assert.equal((await study.reload()).status, "completed");
}

export async function proof(call, actor, permission, entityRef, entityId, docType) {
  const { uploadDocument } = await import("../controllers/documentController.js");
  const buffer = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    Buffer.from("test-document-" + entityId + docType),
  ]);
  return call(
    uploadDocument,
    actor,
    {},
    { entityRef, entityId, docType },
    {
      file: { originalname: "fixture.png", mimetype: "image/png", buffer, size: buffer.length },
      permissions: new Set([permission, "pr.view"]),
    },
  );
}
export async function handoverCase({
  call,
  assert,
  contracts,
  contractId,
  delivery,
  head,
  secretariat,
  batch,
  qty,
}) {
  const { orderPacket } = await import("../services/procurementPacket.js");
  const packet = await orderPacket(contractId);
  assert.ok(packet?.required.includes("signedPo"));
  const inspect = (receivedItems) =>
    call(
      contracts.inspectDelivery,
      head,
      { deliveryId: delivery.id },
      { result: "accepted", acceptedValue: qty ? 75000 : 900, receivedItems },
      { permissions: new Set(["delivery.report"]) },
    );
  if (!batch || batch === 1) {
    await assert.rejects(inspect(), /handover incomplete/);
    for (const key of packet.required)
      await proof(call, secretariat, "contract.draft", "orderPacket", contractId, key);
  }
  const expected=Object.fromEntries(packet.items.map(item=>[item.id,qty??Number(item.quantity)]));
  await assert.rejects(inspect(expected), /GSO delivery photo/);
  const receivedItems = {};
  for (const item of packet.items) {
    receivedItems[item.id] = qty ?? Number(item.quantity);
    await proof(call, head, "delivery.report", "gsoPhoto", delivery.id, "item-" + item.id);
  }
  return receivedItems;
}
