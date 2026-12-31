// npm run test:browser. Drives installed Edge or Chrome through sign-in and the ChatGPT approval.
// Real addresses are mapped to a local copy, so nothing reaches production, Instagram or ChatGPT.
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {createHash, randomBytes} from 'node:crypto'
import puppeteer from 'puppeteer-core'
import {start} from '../harness.mjs'
import {root} from '../store.mjs'

const executablePath = [process.env.BROWSER_PATH, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && existsSync(p))
assert.ok(executablePath, 'Set BROWSER_PATH to Edge or Chrome')
const app = await start({host: '127.0.0.1', port: 0, https: true})
const {port} = await app.mf.ready
const rules = [new URL(root).host, 'chatgpt.com'].map(host => `MAP ${host}:443 127.0.0.1:${port}`).join(', ')
const browser = await puppeteer.launch({executablePath, headless: true, acceptInsecureCerts: true, args: ['--ignore-certificate-errors', `--host-resolver-rules=${rules}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`]})
const problems = []
const open = async (width, height) => {
  const page = await (await browser.createBrowserContext()).newPage()
  await page.setViewport({width, height})
  page.on('console', m => { if (m.type() === 'error' && !/^https:\/\/chatgpt\.com/.test(m.location().url)) problems.push(m.text()) })
  page.on('pageerror', e => problems.push(e.message))
  page.setDefaultTimeout(12000)
  return page
}
const click = (page, selector) => Promise.all([page.waitForNavigation(), page.click(selector)])
const fits = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), page.url() + ' is wider than the screen')

async function signIn() {
  const page = await open(390, 844)
  await page.goto(root + '/')
  await fits(page)
  await page.focus('#ask-ramen')
  await page.keyboard.press('ArrowDown')
  assert.deepEqual(await page.$$eval('.answer', all => all.filter(a => getComputedStyle(a).display !== 'none').map(a => a.className)), ['answer tyre'])
  await click(page, '.lead .button')
  assert.equal(new URL(page.url()).pathname, '/link')
  await fits(page)
  const line = await page.$eval('#line', e => e.textContent)
  const opened = page.waitForNavigation()
  await app.dm('browser-a', line)
  await opened
  assert.equal(new URL(page.url()).pathname, '/')
  await app.dm('browser-a', app.reel('Cedar Ramen ' + 'long'.repeat(80), 'miso'))
  for (const path of ['/', '/?q=miso', '/settings', '/chatgpt', '/privacy', '/support']) {
    await page.goto(root + path)
    await fits(page)
  }
  console.log('ok  sign-in opens the library by itself, and every page fits a phone')
}
async function expiry() {
  const page = await open(1280, 800)
  await page.goto(root + '/')
  await click(page, '.lead .button')
  const cookie = (await page.browserContext().cookies()).find(c => c.name === '__Host-owner').value
  await app.db.prepare('UPDATE sessions SET expires=1 WHERE token=?').bind(createHash('sha256').update(cookie).digest('hex')).run()
  await page.waitForSelector('[data-expired]:not([hidden])')
  const before = await page.$eval('#line', e => e.textContent)
  await click(page, '[data-expired] .button')
  assert.notEqual(await page.$eval('#line', e => e.textContent), before)
  console.log('ok  an expired line offers a new one')
}
async function copy() {
  const page = await open(1280, 800)
  await page.browserContext().overridePermissions(root, ['clipboard-read', 'clipboard-sanitized-write'])
  await page.goto(root + '/chatgpt')
  await page.click('[data-copy=address]')
  await page.waitForFunction(() => document.querySelector('[data-copy=address]').textContent === 'Copied')
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), root + '/mcp')
  await page.click('[data-copy=live]')
  await page.waitForFunction(() => document.querySelector('[data-copy=live]').textContent === 'Copied')
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^Use Save It With Dot to watch .*reel\.saved/)
  console.log('ok  the Dot page copies the server address and the message for Dot')
}
async function connect(name, redirect_uri) {
  const reg = await app.get('/register', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({client_name: name, redirect_uris: [redirect_uri], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code']})})
  const challenge = createHash('sha256').update(randomBytes(40).toString('base64url')).digest('base64url')
  const page = await open(1280, 800)
  await page.goto(root + '/authorize?' + new URLSearchParams({client_id: (await reg.json()).client_id, redirect_uri, response_type: 'code', scope: 'reels.read offline_access', resource: root + '/mcp', state: 'from-app', code_challenge_method: 'S256', code_challenge: challenge}))
  await click(page, 'main .button')
  const line = await page.$eval('#line', e => e.textContent)
  const back = page.waitForNavigation()
  await app.dm('browser-b', line)
  await back
  assert.equal(await page.$eval('h1', e => e.textContent), `Let ${name} read your reels?`)
  if (process.env.SHOTS) await page.screenshot({path: `${process.env.SHOTS}/consent-${name}.png`, fullPage: true})
  await click(page, 'button[value=approve]')
  const end = new URL(page.url())
  assert.equal(end.origin + end.pathname, redirect_uri)
  assert.ok(end.searchParams.get('code') && end.searchParams.get('state') === 'from-app')
  console.log(`ok  starting from ${name} signs in, asks for consent and returns to ${name}`)
}
try {
  await Promise.all([signIn(), expiry(), copy(), connect('ChatGPT', 'https://chatgpt.com/connector_platform_oauth_redirect')])
  assert.deepEqual(problems, [])
  console.log('ok  no script or policy errors')
} finally {
  await browser.close()
  await app.mf.dispose()
}
