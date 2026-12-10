import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import express from 'express'
import session from 'express-session'
import mysql from 'mysql2/promise'
import puppeteer from 'puppeteer-core'

test('the bidder inbox updates from persisted notices while open or closed', {
  skip: process.env.RUN_PROCUREMENT_DB_TESTS !== '1',
  timeout: 90_000,
}, async (t) => {
  const executablePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium']
    .find((file) => file && existsSync(file))
  assert.ok(executablePath, 'An installed Chrome or Edge is required.')
  const schema = `impbbms_inbox_test_${randomBytes(8).toString('hex')}`
  const port = Number(process.env.PROCUREMENT_TEST_DB_PORT ?? 33317)
  const admin = await mysql.createConnection({ host: '127.0.0.1', port, user: 'root', password: '' })
  assert.match(schema, /^impbbms_inbox_test_[a-f0-9]{16}$/)
  await admin.query(`CREATE DATABASE \`${schema}\``)
  let browser, server, sequelize
  t.after(async () => {
    await browser?.close()
    if (server) {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    }
    await sequelize?.close()
    await admin.query(`DROP DATABASE \`${schema}\``)
    await admin.end()
  })
  Object.assign(process.env, { DB_HOST: '127.0.0.1', DB_PORT: String(port), DB_NAME: schema,
    DB_USER: 'root', DB_PASSWORD: '', NODE_ENV: 'test' })
  const models = await import('../models/index.js')
  sequelize = models.sequelize
  const { default: router } = await import('../routes/index.js')
  const { wrapRouterStack, errorHandler } = await import('../middleware/asyncHandler.js')
  const { DatabaseSessionStore } = await import('../services/sessionStore.js')
  const { notifyUsers, NOTIFICATION_EVENTS } = await import('../services/notifier.js')
  await sequelize.sync()
  const role = await models.Role.create({ key: 'vendor', name: 'Supplier', twoFactorRequired: false })
  const permission = await models.Permission.create({ key: 'bidding.submitBid', module: 'bidding', description: 'Submit bids' })
  await role.addPermission(permission)
  const password = 'SyntheticBidderPass7!'
  const bidder = (name) => models.User.create({ name, email: `${name}@example.test`, password, roleId: role.id, passwordChangedAt: new Date() })
  const [recipient, other] = await Promise.all([bidder('recipient'), bidder('other')])
  await models.Vendor.create({ businessName: 'Test supplier', userId: recipient.id, registrationStatus: 'verified' })

  const app = express()
  app.use(express.json(), session({ store: new DatabaseSessionStore(), secret: randomBytes(32).toString('hex'),
    resave: false, saveUninitialized: false }))
  wrapRouterStack(router)
  app.use(router)
  app.use(errorHandler)
  const dist = fileURLToPath(new URL('../../municipal-frontend/dist/', import.meta.url))
  app.use(express.static(dist))
  app.get('*', (_req, res) => res.sendFile('index.html', { root: dist }))
  server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)) })
  const origin = `http://127.0.0.1:${server.address().port}`
  process.env.FRONTEND_ORIGIN = origin
  const streamPath = '/api/notifications/live'
  assert.equal((await fetch(origin + streamPath)).status, 401)
  browser = await puppeteer.launch({ executablePath, headless: true })
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 900 })
  await page.goto(origin + '/login')
  await page.waitForSelector('input[type="email"]')
  await page.type('input[type="email"]', recipient.email)
  await page.type('input[type="password"]', password)
  const connected = page.waitForResponse((response) => response.url() === origin + streamPath && response.status() === 200)
  await page.click('button[type="submit"]')
  await connected
  assert.equal(await page.$('aside a[href="/help-guide"]'), null)
  const reconnected = page.waitForResponse((response) => response.url() === origin + streamPath && response.status() === 200)
  await page.goto(origin + '/help-guide', { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => location.pathname === '/supplier')
  await reconnected
  assert.equal(await page.$('aside a[href="/help-guide"]'), null)

  const bell = (count) => `button[aria-label="Notifications (${count} unread)"]`
  const panel = '#workspace-notifications'
  const notice = (user, title) => notifyUsers([user.id], {
    type: NOTIFICATION_EVENTS.RFQ_PUBLISHED, title, link: '/supplier/opportunities',
  })
  await page.waitForSelector(bell(0))
  await page.click(bell(0))
  await page.waitForFunction(() => document.querySelector('#workspace-notifications')?.textContent.includes('No updates yet.'))
  await page.click('button[aria-label="Close notifications"]')
  await notice(other, 'Another supplier’s private update')
  await notice(recipient, 'New test opportunity')
  await page.waitForSelector(bell(1), { timeout: 3_000 })
  await page.click(bell(1))
  await page.waitForSelector(panel)
  await notice(recipient, 'Second test opportunity')
  await page.waitForFunction(() => document.querySelector('#workspace-notifications')?.textContent.includes('Second test opportunity'), { timeout: 3_000 })
  const text = await page.$eval(panel, (element) => element.textContent)
  assert.match(text, /New test opportunity/)
  assert.doesNotMatch(text, /Another supplier|Waiting for your action|Fiscal year/)
  await page.click(`${panel} header button:first-of-type`)
  await page.waitForSelector(bell(0))
  assert.equal(await models.Notification.count({ where: { recipientId: recipient.id, readAt: null } }), 0)
  assert.equal(await models.Notification.count({ where: { recipientId: other.id, readAt: null } }), 1)
  await page.click(`${panel} > div button:first-of-type`)
  await page.waitForFunction(() => location.pathname === '/supplier/opportunities')

  await page.evaluateOnNewDocument(() => { window.EventSource = undefined })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector(bell(0))
  await page.click(bell(0))
  await page.waitForFunction(() => document.querySelector('#workspace-notifications')?.textContent.includes('New test opportunity'))
  await notice(recipient, 'Update while disconnected from live delivery')
  await page.waitForSelector(bell(1), { timeout: 8_000 })
})
