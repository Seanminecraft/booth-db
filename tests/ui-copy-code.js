// UI 測試：認領視窗驗證碼「複製」按鈕（成功回饋、剪貼簿失敗時選取驗證碼並顯示提示）。
// 用法：node tests/ui-copy-code.js   （會自行啟動 dev-server）
'use strict';
const { spawn } = require('child_process');
const http = require('http');
const net = require('net');
const path = require('path');

function loadPlaywright() {
  const tries = [
    process.env.PLAYWRIGHT_PATH,
    'playwright',
    '/usr/local/lib/pnpm/5/.pnpm/playwright@1.63.0-alpha-2026-08-31/node_modules/playwright'
  ].filter(Boolean);
  for (const p of tries) { try { return require(p); } catch (e) { } }
  throw new Error('找不到 playwright，請設定 PLAYWRIGHT_PATH');
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
}

function waitHttp(url, ms) {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      http.get(url, r => { r.resume(); resolve(); }).on('error', () => {
        if (Date.now() - t0 > ms) reject(new Error('dev-server 未在 ' + ms + 'ms 內就緒'));
        else setTimeout(tick, 80);
      });
    };
    tick();
  });
}

(async () => {
  const { chromium } = loadPlaywright();
  const port = await freePort();
  const base = 'http://127.0.0.1:' + port + '/';
  const child = spawn(process.execPath, [path.join(__dirname, 'dev-server.js'), String(port)], {
    cwd: path.join(__dirname, '..'), stdio: ['ignore', 'pipe', 'pipe']
  });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  const res = [];
  const ok = (n, c, d) => { res.push((c ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + String(d).slice(0, 240) : '')); };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let fail = 0;
  try {
    await waitHttp(base, 15000);
    const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
    async function openClaim(lang) {
      const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
      const p = await ctx.newPage();
      await p.setViewportSize({ width: 1100, height: 900 });
      await p.goto(base + '?lang=' + (lang || 'zh') + '&devlogin=copy-ui-1#/o/C00005', { waitUntil: 'networkidle' });
      await sleep(800);
      await p.evaluate(() => { const x = document.querySelector('#app .dhead .acts button'); x && x.click(); });
      await p.waitForSelector('#modal:not([hidden]) .copyb', { timeout: 10000 });
      return { p, ctx };
    }
    // 1. 正常複製：按鈕改成「已複製」
    let s = await openClaim('zh');
    const code = await s.p.$eval('#modal .code', e => e.textContent);
    ok('驗證碼格式正確', /^JP-[A-Z0-9]{6}$/.test(code), code);
    await s.p.click('#modal .copyb');
    await s.p.waitForFunction(() => document.querySelector('#modal .copyb') && document.querySelector('#modal .copyb').textContent === '已複製', { timeout: 3000 });
    ok('按下複製後按鈕顯示「已複製」', await s.p.$eval('#modal .copyb', e => e.textContent) === '已複製');
    ok('成功時不顯示失敗提示', await s.p.evaluate(() => !document.querySelector('#modal .copyhint')));
    await s.ctx.close();

    // 2. 英文介面成功回饋
    s = await openClaim('en');
    await s.p.click('#modal .copyb');
    await s.p.waitForFunction(() => document.querySelector('#modal .copyb') && document.querySelector('#modal .copyb').textContent === 'Copied', { timeout: 3000 });
    ok('英文介面按下複製後顯示 Copied', await s.p.$eval('#modal .copyb', e => e.textContent) === 'Copied');
    await s.ctx.close();

    // 3. 模擬 Clipboard API 與 execCommand 都失敗
    s = await openClaim('zh');
    const code3 = await s.p.$eval('#modal .code', e => e.textContent);
    await s.p.evaluate(() => {
      document.execCommand = function () { return false; };
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: function () { return Promise.reject(new Error('denied')); } } });
    });
    await s.p.click('#modal .copyb');
    await s.p.waitForSelector('#modal .copyhint', { timeout: 3000 });
    const hint = await s.p.$eval('#modal .copyhint', e => e.textContent);
    const selected = await s.p.evaluate(() => window.getSelection().toString());
    const btnTxt = await s.p.$eval('#modal .copyb', e => e.textContent);
    ok('剪貼簿失敗時顯示手動複製提示', hint === '無法自動複製，請改選取驗證碼再手動複製', hint);
    ok('剪貼簿失敗時選取驗證碼文字', selected === code3, 'sel=' + selected + ' code=' + code3);
    ok('失敗時按鈕維持「複製」（不是沒反應也不是已複製）', btnTxt === '複製', btnTxt);
    ok('失敗標記 data-copy-fail', await s.p.$eval('#modal .copyb', e => e.getAttribute('data-copy-fail') === '1'));
    await s.ctx.close();

    // 4. 日文失敗提示
    s = await openClaim('ja');
    await s.p.evaluate(() => {
      document.execCommand = function () { return false; };
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: function () { return Promise.reject(new Error('denied')); } } });
    });
    await s.p.click('#modal .copyb');
    await s.p.waitForSelector('#modal .copyhint', { timeout: 3000 });
    ok('日文介面失敗提示', await s.p.$eval('#modal .copyhint', e => e.textContent) === '自動コピーできませんでした。コードを選択してコピーしてください。');
    await s.ctx.close();

    await browser.close();
  } catch (e) {
    fail++;
    res.push('FAIL 測試執行例外 — ' + e.stack);
  } finally {
    try { child.kill('SIGTERM'); } catch (e) { }
  }
  const failed = res.filter(x => x.startsWith('FAIL ')).length + fail;
  console.log(res.join('\n'));
  if (out && failed) console.error('\n--- dev-server ---\n' + out.slice(-2000));
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
