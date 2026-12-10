import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import puppeteer from "puppeteer-core";

test("the year-end screen separates budgets, packages and obligations and prepares a documented closing", { timeout: 60_000 }, async (t) => {
  const executablePath = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/chromium"].find((file) => file && existsSync(file));
  assert.ok(executablePath, "Set CHROME_PATH to an installed browser.");
  const app = express();
  const dist = fileURLToPath(new URL("../../municipal-frontend/dist/", import.meta.url));
  app.use(express.static(dist));
  app.get("*", (_req, res) => res.sendFile("index.html", { root: dist }));
  const server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  let browser;
  t.after(async () => {
    await browser?.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  browser = await puppeteer.launch({ executablePath, headless: true });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 850 });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const year = Number(new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 4)) - 1;
  const position = { originalAppropriation: 1_000_000, currentAuthorizedAppropriation: 1_000_000,
    netObligations: 850_000, recordedPayments: 600_000, unpaidObligations: 250_000, unobligatedBalance: 150_000 };
  const line = { id: 10, title: "Equipment appropriation", fund: "generalFund", fiscalYear: year, status: "enacted", type: "annual",
    ordinanceNo: "QA-01", packages: [], history: [], conflicts: [], ...position,
    projects: [{ id: 20, title: "Municipal equipment project", allocationId: 30, ...position, savingsUnderReview: 0, validatedSavings: 0,
      packages: [{ id: 31, reference: "ITB-QA", title: "Equipment package", abc: 1_000_000, awarded: 850_000, biddingDifference: 150_000 }] }] };
  const records = { fiscalYear: year, summary: [{ fiscalYear: year, fund: "generalFund", ...position }], lines: [line], requests: [] };
  let requested;
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on("request", async (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api/")) return url.origin === origin ? request.continue() : request.abort();
    let data = {};
    if (url.pathname === "/api/auth/me") data = { id: 1, role: "budgetOfficer", name: "Test Budget Officer",
      permissions: ["budget.view", "budget.requestControl"], loginSessionExpiresAt: Date.now() + 600_000, serverTime: Date.now() };
    else if (url.pathname === "/api/finance/budget-year-end") data = records;
    else if (url.pathname === "/api/finance/budget-controls" && request.method() === "POST") {
      requested = JSON.parse(request.postData());
      data = { id: 99, requesterId: 1, status: "draft", ...requested };
      records.requests = [data];
    } else if (url.pathname === "/api/my-work") data = { items: [], total: 0, counts: {} };
    else if (url.pathname.includes("documents")) data = [];
    await request.respond({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
  });
  await page.goto(origin + `/budget/year-end?year=${year}&line=10&project=20`);
  await page.waitForFunction(() => document.body.innerText.includes("ITB-QA"));
  const text = await page.evaluate(() => document.body.innerText);
  for (const expected of ["Package ABC", "Awarded amount", "Bidding difference", "250,000.00", "150,000.00", "Validated savings"]) assert.ok(text.includes(expected), expected);
  await page.evaluate(() => [...document.querySelectorAll("button")].find((button) => button.textContent.includes("New budget request")).click());
  await page.waitForSelector("#year-end-request");
  const inputFor = async (label) => (await page.evaluateHandle((text) => [...document.querySelectorAll("#year-end-request label")]
    .find((element) => element.textContent.trim().startsWith(text))?.querySelector("input,textarea"), label)).asElement();
  await (await inputFor("Certification or reconciliation")).type("Reconciled ORS register");
  await (await inputFor("Authority or ordinance")).type("LGC sections 322 and 328");
  await (await inputFor("Reason")).type("Post the reviewed ordinary annual unobligated balance.");
  for (const checkbox of await page.$$("#year-end-request input[type=checkbox][required]")) {
    await checkbox.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await checkbox.click();
  }
  const invalid = await page.$$eval("#year-end-request :invalid", (inputs) => inputs.filter((input) => input.name !== undefined)
    .map((input) => ({ label: input.closest("label")?.textContent, message: input.validationMessage })));
  assert.deepEqual(invalid, []);
  await page.click('button[form="year-end-request"]');
  await page.waitForFunction(() => new URLSearchParams(location.search).get("request") === "99", { timeout: 8000 }).catch(async (error) => {
    t.diagnostic(JSON.stringify({ requested, path: page.url(), errors, alerts: await page.$$eval('[role="alert"]', (nodes) => nodes.map((node) => node.textContent)) }));
    throw error;
  });
  assert.equal(requested.kind, "yearEnd");
  assert.equal(requested.amount, "150000.00");
  assert.equal(Number(requested.sourceAppropriationId), 10);
  assert.equal(requested.payload.treatment, "annualReversion");
  assert.equal(requested.payload.unrestrictedCertified, true);
  assert.deepEqual(errors, []);
});
