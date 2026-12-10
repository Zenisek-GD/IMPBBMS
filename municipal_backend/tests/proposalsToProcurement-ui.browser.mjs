import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import puppeteer from "puppeteer-core";

test("Function 3 UI: Office PPMP vs Consolidated APP separation, proposal line linking, carry forward & TraceabilityDrawer", { timeout: 180000 }, async (t) => {
  const executablePath = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find((file) => file && fs.existsSync(file));
  assert.ok(executablePath, "Set CHROME_PATH to an installed browser.");

  const app = express();
  const dist = path.resolve("../municipal-frontend/dist");
  app.use(express.static(dist));
  app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });

  const browser = await puppeteer.launch({ executablePath, headless: true });
  t.after(async () => {
    await browser.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const origin = `http://127.0.0.1:${server.address().port}`;
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  const year = new Date(Date.now() + 8 * 3600000).getUTCFullYear();
  let carriedForwardPayload = null;
  let gppbPayload = null;
  let createdPayload = null;

  const ppmpEntry = {
    id: 501,
    projectTitle: "Culvert Precast PPMP",
    fiscalYear: year,
    abc: 200000,
    status: "pendingConsolidation",
    planCycle: "indicative",
    planStage: "ppmp",
    aipEntryId: 1,
    budgetProposalLineId: 77,
    budgetProposalLine: { id: 77, title: "Drainage Precast Materials", proposedAmount: 300000 },
    implementingUnitId: 1,
    implementingUnitCode: "ENGR",
    procurementMode: "smallValueProcurement",
    targetStartQuarter: "Q1",
    targetCompletionQuarter: "Q2",
    editable: false,
  };

  const finalAppEntry = {
    id: 502,
    projectTitle: "Road Grader Final APP",
    fiscalYear: year,
    abc: 950000,
    status: "locked",
    planCycle: "final",
    planStage: "finalApp",
    appropriationId: 88,
    aipEntryId: 1,
    indicativeOriginId: 500,
    indicativeOrigin: { id: 500, projectTitle: "Road Grader Indicative", abc: 1000000, abcVariance: -50000 },
    implementingUnitId: 1,
    implementingUnitCode: "ENGR",
    procurementMode: "competitiveBidding",
    targetStartQuarter: "Q1",
    targetCompletionQuarter: "Q4",
    editable: false,
  };

  const traceResponse = {
    anchor: { type: "appEntry", id: 502, title: "Road Grader Final APP", fiscalYear: year, departmentCode: "ENGR", departmentName: "Engineering" },
    waterfall: {
      aipEstimatedCost: 1100000,
      proposedAmount: 1050000,
      recommendedAmount: 1000000,
      finalProposalAmount: 950000,
      appropriatedAmount: 950000,
      indicativeAbc: 1000000,
      finalAbc: 950000,
      marketScopingMedian: 920000,
      prCommittedTotal: 940000,
      obligatedTotal: 940000,
      awardedTotal: 915000,
      contractTotal: 915000,
      grossDisbursedTotal: 915000,
      netPaidTotal: 900000,
    },
    warnings: [{ code: "PROPOSAL_REDUCED", severity: "info", message: "Proposal reduced from ₱1,050,000 to ₱950,000 during budget review." }],
    stages: [
      { key: "developmentPlan", order: 1, title: "Comprehensive Development Plan", status: "completed", route: "/planning", record: { title: "CDP 2026-2028", horizon: "2026-2028", status: "adopted", resolutionNo: "RES-01" } },
      { key: "developmentGoal", order: 2, title: "Development Goal & Executive Priority", status: "completed", route: "/planning", record: { title: "Road Mobility", sector: "infrastructure", isMayorPriority: true, priorityRank: 1 } },
      { key: "aipEntry", order: 3, title: "Annual Investment Program (AIP)", status: "completed", route: "/planning", record: { reference: "AIP-01", title: "Drainage & Grading", estimatedCost: 1100000, fund: "generalFund", expenseClass: "co" } },
      { key: "budgetProposal", order: 4, title: "Department Budget Proposal", status: "completed", route: "/budget/preparation", record: { title: "Road Grader Line", proposedAmount: 1050000, finalAmount: 950000, proposalStatus: "finalised", executiveBudgetStatus: "enacted" } },
      { key: "appropriation", order: 5, title: "Appropriation Ordinance & Division Pool", status: "completed", route: "/budget/appropriations", record: { ordinanceNo: "ORD-2026-01", title: "Engineering Capital Outlay", amount: 950000, status: "enacted", divisionAllocations: [] } },
      { key: "indicativePpmp", order: 6, title: "Indicative PPMP & Early Procurement Plan", status: "completed", route: "/app-entries?tab=ppmp", record: { id: 500, projectTitle: "Road Grader Indicative", abc: 1000000, planStage: "indicativeApp", status: "locked" } },
      { key: "finalApp", order: 7, title: "Consolidated / Final APP", status: "completed", route: "/app-entries?tab=consolidated-app", record: { id: 502, projectTitle: "Road Grader Final APP", abc: 950000, planStage: "finalApp", status: "locked" } },
      { key: "marketScoping", order: 8, title: "Market Scoping Study", status: "completed", route: "/market-scoping/1", record: { referenceNo: "MS-2026-01", version: 1, title: "Heavy Equipment Study", status: "verified", medianTotalPrice: 920000, comparableObservationCount: 3, suppliersCapableCount: 3 } },
      { key: "purchaseRequisition", order: 9, title: "Purchase Requisition (LGC Sec. 344)", status: "completed", route: "/purchase-requisitions", record: { count: 1, totalAmount: 940000, items: [{ id: 1, prNumber: "PR-2026-01", totalAmount: 940000, status: "approved" }] } },
      { key: "obligation", order: 10, title: "Obligation Request & Status (ORS)", status: "completed", route: "/purchase-requisitions", record: { count: 1, activeTotal: 940000, items: [{ id: 1, obligationNo: "ORS-2026-01", amount: 940000, status: "obligated" }] } },
      { key: "biddingAndAward", order: 11, title: "Solicitation, Evaluation & Notice of Award", status: "completed", route: "/evaluation", record: { solicitations: [{ id: 1, referenceNo: "ITB-2026-01", status: "awarded", bidCount: 1, bids: [{ bidder: "Sealed Bidder A", amount: null, blind: true }] }], awards: [{ id: 1, noaNumber: "NOA-2026-01", amount: 915000, awardBasis: "LCRB", vendorName: "Heavy Motors Corp." }] } },
      { key: "contractAndPayment", order: 12, title: "Contract / PO, Delivery & Payment", status: "completed", route: "/invoices", record: { contracts: [{ id: 1, contractNo: "CON-2026-01", instrumentType: "contract", amount: 915000, amountPaid: 900000, status: "completed", vendorName: "Heavy Motors Corp." }], deliveryCount: 1, acceptedDeliveryCount: 1, invoiceCount: 1, grossDisbursedTotal: 915000, netPaidTotal: 900000 } },
    ],
  };

  await page.setRequestInterception(true);
  page.on("request", async (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api/")) return url.origin === origin || url.protocol === "data:" ? request.continue() : request.abort();
    const key = url.pathname.slice(4);
    const method = request.method();
    let data = {};
    if (key === "/auth/me") {
      data = {
        id: 5,
        name: "Budget & BAC Lead",
        departmentId: 1,
        role: "bacSecretariat",
        roleName: "BAC Secretariat",
        permissions: [
          "app.view",
          "app.create",
          "app.submit",
          "app.consolidate",
          "budget.view",
          "planning.view",
          "marketScoping.view",
          "pr.view",
          "bidding.view",
          "contract.view",
          "payment.view",
        ],
        themePreference: "light",
        loginSessionExpiresAt: Date.now() + 600000,
        serverTime: Date.now(),
        mfaVerified: true,
        mfaEnrollmentRequired: false,
      };
    } else if (key === "/settings") {
      data = { lgu: { name: "Roxas LGU", lguType: "municipality", incomeClass: "1st" }, branding: { systemName: "ProcureNance" }, thresholds: {}, options: {} };
    } else if (key === "/app-entries/summary") {
      data = { ppmpCount: 1, ppmpTotalAbc: 200000, consolidatedAppCount: 1, indicativeAppCount: 0, updatedIndicativeAppCount: 0, finalAppCount: 1, consolidatedTotalAbc: 950000, readyForCarryForwardCount: 1, gppbSubmittedCount: 0 };
    } else if (key === "/app-entries/contingency") {
      data = { fiscalYear: year, ceiling: 400000, programmed: 50000, remaining: 350000 };
    } else if (key === "/app-entries/proposal-line-options") {
      data = [{ id: 77, title: "Drainage Precast Materials", fiscalYear: year, proposedAmount: 300000, activeCeiling: 300000, committedIndicativeAbc: 200000, remainingIndicativeBalance: 100000, aipEntryId: 1, divisionName: "Civil Works", linkedAppropriationOrdinanceNo: "ORD-2026-01" }];
    } else if (key === "/app-entries" && method === "GET") {
      const view = url.searchParams.get("view");
      const rows = view === "ppmp" ? [ppmpEntry] : view === "consolidatedApp" ? [finalAppEntry] : [ppmpEntry, finalAppEntry];
      data = { rows, total: rows.length, page: 1, pageSize: 10, totalPages: 1 };
    } else if (key === "/app-entries" && method === "POST") {
      createdPayload = JSON.parse(request.postData());
      data = { ...ppmpEntry, ...createdPayload, id: 509 };
    } else if (key === "/app-entries/501/carry-forward" && method === "POST") {
      carriedForwardPayload = JSON.parse(request.postData());
      data = { ...finalAppEntry, id: 503, abc: carriedForwardPayload.abc ?? 200000 };
    } else if (key === "/app-entries/gppb-submission" && method === "POST") {
      gppbPayload = JSON.parse(request.postData());
      data = { fiscalYear: year, lines: 1, notice: "Submitted within the end-of-January deadline." };
    } else if (key.endsWith("/traceability")) {
      data = traceResponse;
    } else if (key === "/finance/appropriations") {
      data = [{ id: 88, fiscalYear: year, ordinanceNo: "ORD-2026-01", title: "Engineering Capital Outlay", fundLabel: "General Fund", expenseClassLabel: "MOOE", amount: 950000, programmed: 0, unprogrammed: 950000, status: "enacted", budgetProposalLineId: 77, departmentId: 1, departmentName: "Engineering" }];
    } else if (key === "/finance/obligations") {
      data = [];
    } else if (key === "/finance/appropriations/options") {
      data = { funds: [], expenseClasses: [], types: [] };
    } else if (key === "/planning/aip-entries") {
      data = [{ id: 1, fiscalYear: year, title: "Drainage & Grading", estimatedCost: 1100000 }];
    } else if (key === "/budget-preparation/budgets") {
      data = [{
        id: 1,
        fiscalYear: year,
        status: "enacted",
        statusLabel: "Enacted",
        estimatedIncome: 10000000,
        expenditureCeiling: 8000000,
        totals: { proposed: 1050000, recommended: 1000000, final: 950000 },
        proposals: [{
          id: 11,
          departmentId: 1,
          departmentName: "Engineering",
          proposedTotal: 1050000,
          recommendedTotal: 1000000,
          finalTotal: 950000,
          status: "finalised",
          lines: [{ id: 77, title: "Drainage Precast Materials", proposedAmount: 1050000, recommendedAmount: 1000000, finalAmount: 950000, expenseClass: "mooe", fund: "generalFund" }],
        }],
        proceedings: [],
      }];
    } else if (key === "/budget-preparation/options") {
      data = { funds: [], expenseClasses: [], proceedingTypes: [] };
    }
    await request.respond({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
  });

  const clickButton = async (label) => {
    await page.waitForFunction(
      (txt) => [...document.querySelectorAll("button")].some((b) => b.getClientRects().length && b.textContent.includes(txt)),
      {},
      label
    );
    await page.evaluate((txt) => {
      const btn = [...document.querySelectorAll("button")].find((b) => b.getClientRects().length && b.textContent.includes(txt));
      btn.click();
    }, label);
  };

  await page.setViewport({ width: 1366, height: 900 });
  await page.goto(`${origin}/app-entries`, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => document.body.innerText.includes("Office PPMPs") && document.body.innerText.includes("Consolidated APP"));

  // Verify NEW INDICATIVE PPMP form renders Supporting Budget Proposal Line options cleanly
  await clickButton("NEW INDICATIVE PPMP");
  await page.waitForSelector('select[name="budgetProposalLineId"]');
  await page.waitForFunction(() => [...document.querySelector('select[name="budgetProposalLineId"]')?.options ?? []].some((o) => o.textContent.includes("Drainage Precast Materials")));
  await page.select('select[name="budgetProposalLineId"]', "77");
  await page.waitForFunction(() => document.body.textContent.includes("Proposal Ceiling:"));
  await clickButton("Cancel");

  // Switch to Office PPMPs tab -> only PPMP row visible, Carry forward button visible
  await clickButton("Office PPMPs");
  await page.waitForFunction(() => document.body.innerText.includes("Culvert Precast PPMP") && !document.body.innerText.includes("Road Grader Final APP"));

  // Carry forward modal works and sends appropriationId + abc
  await clickButton("Carry forward");
  await page.waitForSelector('[role="dialog"]');
  await page.waitForFunction(() => document.body.innerText.includes("ORD-2026-01"));
  await clickButton("Carry forward to Final APP");
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
  assert.equal(carriedForwardPayload.appropriationId, 88);

  // Switch to Consolidated APP tab -> stage pills + GPPB button + Final APP visible
  await clickButton("Consolidated APP");
  await page.waitForFunction(() => document.body.innerText.includes("Road Grader Final APP") && document.body.innerText.includes("Record GPPB Submission"));
  await clickButton("Record GPPB Submission");
  await page.waitForSelector('[role="dialog"]');
  await clickButton("Record GPPB submission");
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
  assert.equal(gppbPayload.fiscalYear, year);

  // Open TraceabilityDrawer -> shows waterfall + 12 stages + sealed bid masked; Esc closes
  await clickButton("Trace Flow");
  await page.waitForFunction(() => /proposals-to-procurement traceability/i.test(document.body.textContent) && document.body.textContent.includes("NOA-2026-01") && document.body.textContent.includes("Sealed Bidder A: Sealed"));
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector('[aria-label="Proposals to procurement traceability"]'));

  // Budget Preparation -> expand proposal lines -> Trace Flow opens drawer
  await page.goto(`${origin}/budget/preparation`, { waitUntil: "networkidle0" });
  await page.waitForSelector('button[aria-label="Expand lines for Engineering"]');
  await page.click('button[aria-label="Expand lines for Engineering"]');
  await page.waitForFunction(() => document.body.innerText.includes("Drainage Precast Materials"));
  await clickButton("Trace Flow");
  await page.waitForFunction(() => /proposals-to-procurement traceability/i.test(document.body.textContent));
  await clickButton("Close");

  // Appropriations -> Trace Flow opens drawer
  await page.goto(`${origin}/budget/appropriations`, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => document.body.innerText.includes("Engineering Capital Outlay"));
  await clickButton("Trace Flow");
  await page.waitForFunction(() => /proposals-to-procurement traceability/i.test(document.body.textContent));
  void createdPayload;

  assert.deepEqual(errors, []);
});
