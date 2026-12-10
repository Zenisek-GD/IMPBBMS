import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import puppeteer from "puppeteer-core";

test("security settings and inactivity logout in a real browser", { timeout: 180_000 }, async (t) => {
  const executablePath = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find((candidate) => candidate && fs.existsSync(candidate));
  assert.ok(executablePath, "Set CHROME_PATH to an installed Chrome/Edge executable.");
  const app = express();
  const dist = path.resolve("../municipal-frontend/dist");
  assert.ok(fs.existsSync(path.join(dist, "index.html")), "Build the frontend first.");
  app.use(express.static(dist));
  app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  let browser;
  t.after(async () => {
    await browser?.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  browser = await puppeteer.launch({ executablePath, headless: true });
  const origin = "http://127.0.0.1:" + server.address().port;
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const roles = [
    { id: 1, key: "systemAdministrator", name: "System Administrator", twoFactorRequired: true, twoFactorVersion: 0 },
    { id: 2, key: "observer", name: "Observer", twoFactorRequired: false, twoFactorVersion: 0 },
    { id: 3, key: "customRole", name: "Custom Database Role", twoFactorRequired: true, twoFactorVersion: 0 },
  ];
  let currentRole = "systemAdministrator";
  let currentPermissions = [];
  let lastUpdate;
  let authenticated = true;
  let forceExpired = false;
  // Keep expiry warnings out of policy-edit dialogs; expiry is tested below
  // with its own deliberately short idle deadline.
  let deadline = Date.now() + 600_000;
  let activityWrites = 0;
  let policyWrites = 0;
  let sessionPolicyWrites = 0;
  let sessionDurationMinutes = 30;
  const policy = () => ({ roles, requiredRoleCount: roles.filter((role) => role.twoFactorRequired).length,
    trusted2faDurationMinutes: 30 });
  const sessionPolicy = () => ({ automaticSessionLogout: true, sessionDurationMinutes,
    allowedSessionDurationMinutes: [15, 30, 45, 60, 120] });
  const user = () => ({
    id: 1, name: "Browser Test Admin", email: "admin@example.test", role: currentRole,
    roleName: currentRole, permissions: currentPermissions, themePreference: "light",
    // The current browser keeps its original timeout limit.
    loginSessionExpiresAt: deadline, sessionDurationMinutes: 30,
    twoFactorTrustedUntil: deadline, serverTime: Date.now(), mfaVerified: true, mfaEnrollmentRequired: false,
  });
  await page.setRequestInterception(true);
  page.on("request", async (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api/")) return request.continue();
    const headers = {
      "access-control-allow-origin": origin, "access-control-allow-credentials": "true",
      "access-control-allow-methods": "GET, POST, PATCH, OPTIONS",
      "access-control-allow-headers": "content-type", "cache-control": "no-store",
    };
    if (request.method() === "OPTIONS") return request.respond({ status: 204, headers });
    let status = 200;
    let data = {};
    if (["/api/auth/me", "/api/auth/activity"].includes(url.pathname)) {
      if (forceExpired || Date.now() >= deadline) {
        status = 401;
        data = { code: "SESSION_EXPIRED", message: "Your session expired after 30 minutes of inactivity. Please log in again." };
      } else if (!authenticated) { status = 401; data = { message: "Not authenticated." }; }
      else {
        if (url.pathname.endsWith("/activity")) {
          activityWrites++;
          deadline = Date.now() + 30 * 60_000;
        }
        data = user();
      }
    } else if (url.pathname === "/api/security/authentication") {
      if (request.method() === "PATCH") {
        const body = JSON.parse(request.postData());
        assert.ok(Array.isArray(body.roles));
        assert.equal(body.confirmDisable, body.roles.some((update) => !update.twoFactorRequired));
        lastUpdate = body;
        for (const update of body.roles) {
          const role = roles.find((role) => role.id === update.id);
          assert.equal(update.expectedVersion, role.twoFactorVersion);
          role.twoFactorRequired = update.twoFactorRequired;
          role.twoFactorVersion++;
        }
        policyWrites++;
      }
      data = policy();
    } else if (url.pathname === "/api/security/session-policy") {
      if (request.method() === "PATCH") {
        const body = JSON.parse(request.postData());
        assert.equal(body.expectedSessionDurationMinutes, sessionDurationMinutes);
        assert.ok([15, 30, 45, 60, 120].includes(body.sessionDurationMinutes));
        sessionDurationMinutes = body.sessionDurationMinutes;
        sessionPolicyWrites++;
      }
      data = sessionPolicy();
    } else if (url.pathname === "/api/settings") {
      data = { lgu: { name: "Test Municipality" }, branding: { systemName: "ProcureNance" } };
    } else if (url.pathname.includes("notifications")) {
      data = [];
    } else if (url.pathname === "/api/reports/pending-counts") {
      data = { counts: {}, queues: {} };
    }
    await request.respond({ status, contentType: "application/json", headers, body: JSON.stringify(data) });
  });


  const click = async (label) => {
    await page.waitForFunction((label) => [...document.querySelectorAll('button')].some((button) => button.textContent.trim() === label && !button.disabled), {}, label);
    return page.evaluate((label) => {
    const button = [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === label);
    if (!button) throw new Error("Missing button: " + label);
    button.click();
    }, label);
  };
  const waitSaved = (count) => page.waitForFunction((count) =>
    document.body.innerText.includes(count + ' of 3 roles currently require'), {}, count);
  const adminSwitch = '[role="switch"][aria-label="Require 2FA for System Administrator"]';
  const observerSwitch = '[role="switch"][aria-label="Require 2FA for Observer"]';
  const customSwitch = '[role="switch"][aria-label="Require 2FA for Custom Database Role"]';
  await page.goto(origin + "/admin/security-settings", { waitUntil: "networkidle0" });
  await page.waitForSelector(adminSwitch).catch(async (error) => { throw new Error(`${error.message}\nURL: ${page.url()}\nPage: ${await page.evaluate(() => document.body.innerText)}\nErrors: ${errors.join('; ')}`); });
  assert.equal((await page.$$('[role="switch"]')).length, 3);
  assert.match(await page.evaluate(() => document.body.innerText), /2 of 3 roles currently require/);
  assert.match(await page.evaluate(() => document.body.innerText), /Automatic Session Logout/);
  await page.select('#session-duration', '45');
  assert.equal(sessionPolicyWrites, 0);
  await click('Save Session Duration');
  await page.waitForFunction(() => document.body.innerText.includes('Session duration saved'));
  await page.waitForSelector('#session-duration:not([disabled])');
  assert.equal(sessionPolicyWrites, 1);
  assert.equal(sessionDurationMinutes, 45);
  await click("Select All");
  assert.equal(await page.$$eval('input[type="checkbox"]', (items) => items.filter((item) => item.checked).length), 3);
  await click("Clear Selection");
  assert.equal(await page.$$eval('input[type="checkbox"]', (items) => items.filter((item) => item.checked).length), 0);
  assert.equal(policyWrites, 0);
  await page.evaluate(() => document.querySelector('input[aria-label="Select Observer"]')?.click());
  await page.waitForFunction(() => [...document.querySelectorAll('button')]
    .find((button) => button.textContent === 'Enable 2FA for Selected Roles')?.disabled === false);
  await click("Enable 2FA for Selected Roles");
  await page.waitForFunction(() => document.body.innerText.includes('1 unsaved role change(s)'));
  assert.equal(policyWrites, 0);
  assert.equal(roles[1].twoFactorRequired, false);
  await click("Save Security Settings");
  await page.waitForSelector('[role="dialog"]');
  await page.evaluate(() => document.querySelector('[role="dialog"] button[aria-label="Close"]')?.click());
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
  assert.equal(policyWrites, 0);
  await click("Save Security Settings");
  await click("Apply on Next Login");
  await waitSaved(3);
  assert.equal(policyWrites, 1);
  assert.equal(lastUpdate.roles.length, 1);
  assert.equal(lastUpdate.roles[0].id, 2);

  await page.click(adminSwitch);
  assert.equal(policyWrites, 1);
  assert.equal(roles[0].twoFactorRequired, true);
  await click("Save Security Settings");
  await page.waitForSelector('[role="dialog"]');
  assert.match(await page.$eval('[role="dialog"]', (element) => element.innerText), /System Administrator/);
  await page.evaluate(() => document.querySelector('[role="dialog"] button[aria-label="Close"]')?.click());
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
  assert.equal(policyWrites, 1);
  await click("Save Security Settings");
  await click("Disable 2FA");
  await waitSaved(2);
  assert.equal(policyWrites, 2);

  // A mixed save confirms disabling first, then chooses how enabling applies.
  await page.click(adminSwitch);
  await page.click(observerSwitch);
  await page.click(customSwitch);
  await click("Save Security Settings");
  await page.waitForSelector('[role="dialog"]');
  const dialogText = await page.$eval('[role="dialog"]', (element) => element.innerText);
  assert.match(dialogText, /Observer/);
  assert.match(dialogText, /Custom Database Role/);
  await click("Confirm");
  await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.innerText.includes('Apply Security Change'));
  assert.equal(policyWrites, 2);
  await click("Force Re-Authentication Now");
  await waitSaved(1);
  assert.equal(policyWrites, 3);
  assert.equal(lastUpdate.applyMode, "forceReauthentication");
  assert.equal(lastUpdate.roles.length, 3);
  await page.setViewport({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.setViewport({ width: 1280, height: 900 });

  // A delegated database permission also exposes the route and sidebar link.
  currentRole = "observer";
  currentPermissions = ["manage_two_factor_authentication"];
  await page.goto(origin + "/admin/security-settings", { waitUntil: "networkidle0" });
  await page.waitForSelector(adminSwitch);
  assert.ok(await page.$('a[href="/admin/security-settings"]'));
  currentRole = "systemAdministrator";
  currentPermissions = [];

  forceExpired = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForFunction(() => location.pathname === "/login");
  try {
    await page.waitForFunction(() => document.body.innerText.includes("Your session expired after 30 minutes of inactivity"), { timeout: 5000 });
  } catch (error) {
    t.diagnostic(JSON.stringify({ errors, page: await page.evaluate(() => ({ url: location.href, visibility: document.documentElement.style.visibility, html: document.body.innerHTML.slice(0, 2500) })) }));
    throw error;
  }

  forceExpired = false;
  authenticated = true;
  deadline = Date.now() + 5000;
  await page.goto(origin + "/admin/security-settings", { waitUntil: "networkidle0" });
  await page.waitForSelector('#session-warning');
  let activityBefore = activityWrites;
  await click("Continue working");
  await page.waitForSelector('#session-warning', { hidden: true });
  assert.equal(activityWrites, activityBefore + 1);

  deadline = Date.now() + 5000;
  await page.goto(origin + "/admin/security-settings", { waitUntil: "networkidle0" });
  await page.waitForSelector('#session-warning');
  await page.evaluate(() => document.querySelector('#session-warning button[aria-label="Close"]').click());
  activityBefore = activityWrites;
  const renewal = page.waitForResponse((response) => response.url().endsWith('/api/auth/activity') && response.status() === 200);
  await page.keyboard.press('a');
  await renewal;
  assert.equal(activityWrites, activityBefore + 1);
  assert.ok(deadline > Date.now() + 25 * 60_000);

  // Passive status checks and synthetic events do not postpone logout.
  deadline = Date.now() + 5000;
  await page.goto(origin + "/admin/security-settings", { waitUntil: "networkidle0" });
  await page.waitForSelector('[role="switch"]');
  await page.evaluate(() => {
    window.activityTimer = setInterval(() => {
      window.dispatchEvent(new MouseEvent("mousemove"));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    }, 50);
  });
  await page.waitForFunction(() => location.pathname === "/login", { timeout: 10_000 });
  await page.waitForFunction(() => document.body.innerText.includes("Your session expired after 30 minutes of inactivity"), { timeout: 5000 });
  await page.evaluate(() => { clearInterval(window.activityTimer); history.back(); });
  await page.waitForFunction(() => location.pathname === "/login");
  assert.equal(await page.$('[role="switch"]'), null);
  assert.deepEqual(errors, []);
});
