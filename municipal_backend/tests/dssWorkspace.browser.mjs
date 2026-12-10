import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import express from "express";
import puppeteer from "puppeteer-core";

const finding = {
  id: "operational:protest:77", type: "pendingProtest", severity: "high", rfqId: 77,
  referenceNo: "ITB-2026-0077", abc: 1_200_000, ruleRef: "IRR Sec. 86",
  summary: "The protest remains unresolved for this solicitation.",
  vendorName: "Private vendor fixture", sealedBidValue: 111_222.33,
};
const second = { id: "operational:pr:42", type: "stalledRequisition", severity: "medium", referenceNo: "PR-2026-0042" };
const supplyFinding = {
  id: "supply:overdue:71", type: "supplyStageOverdue", severity: "medium", deliveryId: 71,
  referenceNo: "PO-0040", stageLabel: "Inspection and acceptance", responsibleOffice: "Supply Office", hoursOverdue: 4,
  ruleRef: "Internal Supply Office turnaround targets", summary: "Service completion #71 is overdue at inspection.",
  suggestedAction: "Record the inspection decision.",
};

function overview(year) {
  const empty = year === "2031";
  const items = empty || year === "2032" ? [] : [second, finding, supplyFinding];
  return {
    fiscalYear: year, sampleSize: { requisitions: empty ? 0 : 14 },
    headline: {
      totalAppropriated: empty ? 0 : 10_000_000, totalGrossExpenses: empty ? 0 : 2_345_780,
      totalObligated: 4_000_000, totalAvailable: 1_600_000, utilisationRatio: .234578,
      obligationRate: .4, totalAllocated: 7_000_000, activeProcurements: 6, awardsIssued: 3,
    },
    riskSignals: {
      summary: { total: items.length, high: items.length ? 1 : 0, medium: items.length ? 2 : 0 },
      operationalRisks: items, fiscalYearStatus: "active", daysToYearEnd: 21, fiscalYearProgressPct: 94,
      sampleAdequacy: { reversionReady: true, splittingPrSample: empty ? 0 : 14 },
    },
    aiStatus: { configured: false }, topItems: [], suppliers: [], departmentFlags: [], divisionPools: [],
    cycleTimes: {}, competition: { singleBidderProcurements: 0 },
  };
}

test("shared Decision Support assistant preserves context, drafts, and permissions across routes", { timeout: 120_000 }, async () => {
  const executablePath = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((file) => file && fs.existsSync(file));
  assert.ok(executablePath, "Set CHROME_PATH to an installed Chromium browser.");
  const root = path.resolve(import.meta.dirname, "../../municipal-frontend/dist");
  const app = express();
  app.use(express.static(root));
  app.get("*", (_req, res) => res.sendFile(path.join(root, "index.html")));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath, headless: true });
    const origin = "http://127.0.0.1:" + server.address().port;
    const page = await browser.newPage();
    const errors = [], requestedYears = [], payloads = [], threads = [];
    let allowBudget = true, failed = false;
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setRequestInterception(true);
    page.on("request", async (req) => {
      const url = new URL(req.url());
      if (!url.pathname.startsWith("/api/")) return url.origin === origin || url.protocol === "data:" ? req.continue() : req.abort();
      const route = url.pathname.slice(4);
      let data = [], status = 200;
      if (route === "/auth/me") data = {
        id: 8, name: "Budget Officer", role: "budgetOfficer", roleName: "Budget Officer",
        permissions: allowBudget ? ["budget.view", "budget.manageAppropriations", "dss.viewMethodology", "app.view", "marketScoping.view", "contract.view"] : ["app.view"],
        themePreference: "light", loginSessionExpiresAt: Date.now() + 600_000, serverTime: Date.now(), mfaVerified: true,
      };
      else if (route === "/settings") data = {
        lgu: { name: "Municipality of Roxas", lguType: "municipality", incomeClass: "2nd" },
        branding: { systemName: "BUDGETPRO" }, thresholds: {}, options: {},
      };
      else if (route === "/my-work") data = { items: [], total: 0, counts: {} };
      else if (route === "/market-scoping/27") data = { id: 27, referenceNo: "MS-27", title: "Market Evidence Review", fiscalYear: 2032, status: "draft" };
      else if (route === "/dss") {
        const year = url.searchParams.get("fiscalYear");
        requestedYears.push(year);
        if (year === "2030" && !failed) {
          failed = true; status = 503; data = { message: "Municipal records temporarily unavailable." };
        } else {
          if (year === "2031") await new Promise((resolve) => setTimeout(resolve, 350));
          data = overview(year);
        }
      } else if (route === "/dss/ai/threads") {
        if (req.method() === "POST") {
          data = { ...JSON.parse(req.postData()), id: threads.length + 1, messages: [] };
          threads.unshift(data);
        } else data = threads.filter((item) => String(item.fiscalYear) === url.searchParams.get("fiscalYear"));
      } else if (/^\/dss\/ai\/threads\/\d+$/.test(route)) {
        data = threads.find((item) => item.id === Number(route.split("/").at(-1)));
      } else if (/^\/dss\/ai\/threads\/\d+\/stream$/.test(route)) {
        const thread = threads.find((item) => item.id === Number(route.split("/").at(-2)));
        const payload = JSON.parse(req.postData());
        payloads.push(payload);
        const isMarketScoping = payload.question.includes("Market Scoping Study #27");
        const isSupply = payload.question.includes("supply:overdue:71");
        const userMessage = { id: thread.id * 10 + 1, role: "user", content: payload.question };
        const assistantMessage = {
          id: thread.id * 10 + 2, role: "assistant", grounded: true,
          content: isSupply ? "Supply Office personnel should record the inspection decision for PO-0040." : isMarketScoping
            ? "Review the market scoping evidence. Check that the comparable price observations include the source, date, and basis for comparison."
            : "Resolve the protest before proceeding to the contract award. Review the BAC records and record the formal resolution.",
          citations: isSupply ? [] : isMarketScoping
            ? [{ sectionRef: "IRR Sec. 10.4", law: "RA 12009 IRR", title: "Market scoping", excerpt: "Document the available sources and market evidence." }]
            : [{ sectionRef: "IRR Sec. 86", law: "RA 12009 IRR", title: "Pending protest", excerpt: "Resolve the protest before award." }],
        };
        thread.messages.push(userMessage, assistantMessage);
        return req.respond({ status: 200, contentType: "text/event-stream", body:
          "event: complete\ndata: " + JSON.stringify({ thread, userMessage, assistantMessage }) + "\n\n" });
      }
      await req.respond({ status, contentType: "application/json", body: JSON.stringify(data) });
    });

    const waitText = (text) => page.waitForFunction((value) => document.body.innerText.includes(value), {}, text);
    const clickText = async (text, scope = "body") => {
      const button = await page.waitForFunction((label, selector) =>
        [...document.querySelectorAll(selector + " button")].find((node) => node.getClientRects().length && node.textContent.trim() === label),
      {}, text, scope);
      await button.asElement().click();
    };
    const open = "#budgetpro-assistant[open]";
    const launcher = 'button[aria-controls="budgetpro-assistant"]';
    const screenshots = process.env.DSS_SCREENSHOT_DIR;
    const screenshot = async (name) => {
      if (!screenshots) return;
      fs.mkdirSync(screenshots, { recursive: true });
      await page.screenshot({ path: path.join(screenshots, name) });
    };

    await page.setViewport({ width: 1440, height: 1000 });
    await page.goto(origin + "/dss", { waitUntil: "domcontentloaded" });
    await waitText("Needs your attention");
    assert.match(await page.$eval("main section h3", (element) => element.textContent), /Pending protest/);
    await waitText("Budget utilisation");
    await screenshot("budgetpro-decision-support.png");
    await clickText("Review finding");
    await waitText(finding.summary);
    await clickText("Supporting Data");
    await waitText("Department Allocation Flags");
    await clickText("Risk Signals");
    await clickText("What-if analysis");
    await waitText("Interactive Budget What-If Sandbox");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.body.innerText.includes("Interactive Budget What-If Sandbox"));
    await page.click(launcher);
    await page.waitForSelector(open);
    assert.equal(await page.$eval(open, (element) => element.matches(":modal")), false);
    await clickText("Explore a what-if scenario", open);
    await waitText("Interactive Budget What-If Sandbox");
    assert.equal(await page.$(open), null);
    await page.keyboard.press("Escape");
    await page.waitForSelector(open);
    await page.focus("#dss-policy-question");
    await page.keyboard.type("Draft across pages");
    await page.keyboard.press("Escape");
    await page.waitForFunction((selector) => document.activeElement === document.querySelector(selector), {}, launcher);
    await page.click('a[href="/budget/unexpended"]');
    await page.waitForFunction(() => location.pathname === "/budget/unexpended");
    await page.click(launcher);
    await waitText("Utilisation Monitor");
    assert.equal(await page.$eval("#dss-policy-question", (element) => element.value), "Draft across pages");
    await page.keyboard.press("Escape");
    await page.click('a[href="/dss"]');
    await waitText("Needs your attention");
    await clickText("Ask assistant", '[aria-labelledby="dss-priority-title"]');
    await waitText("Resolve the protest before proceeding");
    assert.match(payloads[0].question, /operational:protest:77.*ITB-2026-0077.*IRR Sec. 86/);
    assert.doesNotMatch(payloads[0].question, /Private vendor fixture|111222|111,222/);
    assert.ok(payloads[0].fiscalYear);
    await page.waitForFunction(() => document.querySelector("#budgetpro-assistant").innerText.includes("Finding: ITB-2026-0077"));
    assert.equal(await page.$eval("#dss-policy-question", (element) => element.value), "Draft across pages");
    await page.focus("#dss-policy-question");
    await page.keyboard.down("Control");
    await page.keyboard.press("A");
    await page.keyboard.up("Control");
    await page.keyboard.press("Backspace");
    await page.focus('[aria-label="Close BudgetPro Assistant"]');
    await screenshot("budgetpro-assistant-open.png");
    await clickText("IRR Sec. 86", open);
    await waitText("Resolve the protest before award.");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement.textContent.trim() === "Ask assistant");
    await page.setViewport({ width: 900, height: 900 });
    assert.equal(await page.$eval("main", (element) => element.scrollWidth <= element.clientWidth), true);
    await page.setViewport({ width: 1440, height: 1000 });

    await clickText("Risk Signals");
    await waitText("Inspection and acceptance · Supply Office · 4 h overdue");
    const supplyRow = (await page.waitForFunction(() => [...document.querySelectorAll('article')]
      .find((row) => row.innerText.includes('PO-0040')))).asElement();
    await supplyRow.$('button[aria-expanded]').then((button) => button.click());
    assert.ok(await supplyRow.$('a[href="/deliveries?delivery=71"]'));
    await supplyRow.$$('button').then((buttons) => buttons[1].click());
    await waitText("Supply Office personnel should record the inspection decision for PO-0040.");
    assert.match(payloads.at(-1).question, /supply:overdue:71.*PO-0040.*\/deliveries\?delivery=71.*Inspection and acceptance.*Supply Office.*Overdue by 4 hour/);
    await page.keyboard.press("Escape");

    await page.select('select[aria-label="Fiscal year"]', "2030");
    await waitText("Municipal records temporarily unavailable.");
    await clickText("Retry");
    await waitText("Needs your attention");
    await page.select('select[aria-label="Fiscal year"]', "2031");
    await page.waitForSelector('[role="status"] .sr-only');
    await waitText("There are no municipal records to assess");
    await page.select('select[aria-label="Fiscal year"]', "2032");
    await waitText("No active findings");
    assert.ok(requestedYears.includes("2032"));

    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.goto(origin + "/market-scoping/27", { waitUntil: "domcontentloaded" });
    await page.waitForSelector(launcher, { visible: true });
    await page.click(launcher);
    await page.waitForSelector(open);
    await waitText("FY 2032 · Market Scoping Study #27");
    await page.waitForSelector("#dss-policy-question", { visible: true });
    assert.equal(await page.$eval(open, (element) => element.matches(":modal")), true);
    await page.$eval("main", (element) => { element.tabIndex = 0; element.focus(); });
    assert.equal(await page.$eval(open, (element) => element.contains(document.activeElement)), true);
    await page.focus("#dss-policy-question");
    await page.keyboard.type("Check this study");
    await page.keyboard.down("Shift");
    await page.keyboard.press("Enter");
    await page.keyboard.up("Shift");
    await page.keyboard.type("for missing evidence");
    assert.match(await page.$eval("#dss-policy-question", (element) => element.value), /\n/);
    await page.keyboard.press("Enter");
    await waitText("Review the market scoping evidence");
    assert.match(payloads.at(-1).question, /Market Scoping Study #27/);
    assert.equal(String(payloads.at(-1).fiscalYear), "2032");
    await screenshot("budgetpro-assistant-mobile.png");
    await page.keyboard.press("Escape");
    await page.waitForFunction((selector) => document.activeElement === document.querySelector(selector), {}, launcher);

    await page.goto(origin + "/app-entries", { waitUntil: "domcontentloaded" });
    await page.waitForSelector(launcher, { visible: true });
    await page.click(launcher);
    await waitText("FY 2032 · APP Funding");
    await waitText("Review the market scoping evidence");
    await page.keyboard.press("Escape");

    allowBudget = false;
    await page.goto(origin + "/app-entries", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("main");
    assert.equal(await page.$(launcher), null);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
