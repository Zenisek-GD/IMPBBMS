import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import express from "express";
import puppeteer from "puppeteer-core";

test("Supply Office shows the service queue, evidence and inspection timeline", { timeout: 120_000 }, async () => {
  const executablePath = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((file) => file && fs.existsSync(file));
  assert.ok(executablePath, "Set CHROME_PATH to an installed Chromium browser.");
  const dist = path.resolve(import.meta.dirname, "../../municipal-frontend/dist");
  const app = express();
  app.use(express.static(dist));
  app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath, headless: true });
    const page = await browser.newPage();
    const origin = "http://127.0.0.1:" + server.address().port;
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setRequestInterception(true);
    let inspection;
    let signedIn = false;
    const user = {
      id: 8, role: "headOfOffice", name: "QA Inspector", permissions: ["delivery.report"],
      loginSessionExpiresAt: Date.now() + 600_000, serverTime: Date.now(), mfaVerified: true,
    };
    const event = {
      id: "audit:1", label: "Reported and routed to Supply Office", timestamp: "2026-12-02T00:00:00Z",
      actorName: "Test Supplier", source: "audit",
    };
    const snapshot = () => ({
      id: 71, contractId: 40, contractNo: "PO-0040", deliveryReference: "SR-0071", fulfillmentType: "services",
      isPartial: true, status: inspection ? "accepted" : "reported", canReadDocuments: true, canUploadDocuments: true,
      stage: inspection ? {
        key: "invoice", label: "Awaiting supplier invoice", office: "Supplier", nextAction: "Submit the invoice.",
      } : {
        key: "inspection", label: "Inspection and acceptance", office: "Supply Office", nextAction: "Review the service completion.",
        startedAt: "2026-12-02T00:00:00Z", dueAt: "2026-12-05T00:00:00Z", timeLimitHours: 72,
        hoursPending: 76, hoursOverdue: 4, overdue: true, assignedUser: "QA Inspector", assignedCount: 1,
      },
      lastAction: inspection ? { label: "Inspection completed and accepted" } : event,
      timeline: inspection ? [event, { ...event, id: "audit:2", label: "Inspection completed and accepted", actorName: "QA Inspector" }] : [event],
    });
    page.on("request", (req) => {
      const url = new URL(req.url());
      if (!url.pathname.startsWith("/api/")) return url.origin === origin || url.protocol === "data:" ? req.continue() : req.abort();
      let body = [];
      let status = 200;
      switch (url.pathname) {
        case "/api/auth/me": status = signedIn ? 200 : 401; body = signedIn ? user : { message: "Sign in required" }; break;
        case "/api/auth/login": signedIn = true; body = user; break;
        case "/api/settings": body = { lgu: { name: "Fixture Municipality" }, branding: { systemName: "BUDGETPRO" } }; break;
        case "/api/my-work": body = { items: [], total: 0, counts: {} }; break;
        case "/api/contracts/deliveries/all": body = [snapshot()]; break;
        case "/api/contracts/deliveries/71/tracking": body = snapshot(); break;
        case "/api/contracts/deliveries/71/inspect": inspection = JSON.parse(req.postData()); body = { status: "accepted" }; break;
        case "/api/documents": body = [{ id: 2, docType: "serviceCompletionEvidence", filename: "completion-report.pdf", sizeBytes: 500, checksum: "f".repeat(64) }]; break;
      }
      return req.respond({ status, contentType: "application/json", body: JSON.stringify(body) });
    });

    await page.setViewport({ width: 1280, height: 900 });
    await page.goto(origin + "/deliveries?delivery=71", { waitUntil: "domcontentloaded" });
    const waitText = async (text) => {
      try {
        await page.waitForFunction((value) => document.body.innerText.includes(value), { timeout: 8_000 }, text);
      } catch (error) {
        throw new Error(`Missing visible text ${JSON.stringify(text)} at ${page.url()}\n${await page.evaluate(() => document.body.innerText)}`, { cause: error });
      }
    };
    await page.waitForSelector('input[name="email"]', { visible: true });
    assert.equal(new URL(page.url()).pathname, "/login");
    await page.type('input[name="email"]', 'test-inspector@example.test');
    await page.type('input[name="password"]', 'TestFixture123!');
    await page.click('button[type="submit"]');
    await waitText("Review the service completion");
    assert.equal(page.url(), origin + "/deliveries?delivery=71");
    await waitText("QA Inspector");
    await waitText("completion-report.pdf");
    await waitText("Reported and routed to Supply Office");
    const click = async (label) => {
      const button = await page.waitForFunction((text) =>
        [...document.querySelectorAll("button")].find((item) => item.getClientRects().length && item.textContent.trim() === text),
      {}, label);
      await button.asElement().click();
    };
    await click("Supply Office queue");
    await waitText("4 h overdue");
    await page.click('a[href="/deliveries?delivery=71"]');
    await click("Record inspection");
    await waitText("Review service completion");
    const dialog = await page.$('[role="dialog"]');
    assert.doesNotMatch(await dialog.evaluate((element) => element.innerText), /Quantity accepted/);
    await dialog.$("input[type=number]").then((field) => field.type("600"));
    await click("ACCEPT");
    await waitText("Awaiting supplier invoice");
    assert.equal(inspection.acceptedValue, 600);
    assert.equal(inspection.acceptedQuantityNote, "");
    await waitText("Inspection completed and accepted");
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
