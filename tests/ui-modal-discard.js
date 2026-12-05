// UI 測試：填寫表單時點空白處不關閉；✕／Esc 在有未送出內容時會先確認。
// 用法：node tests/ui-modal-discard.js
'use strict';
const http = require('http');
const fs = require('fs');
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

function staticServer(root, port) {
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8' };
  return http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    let rel = decodeURIComponent(u.pathname);
    if (rel === '/') rel = '/index.html';
    const f = path.join(root, rel);
    if (!f.startsWith(root) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  }).listen(port, '127.0.0.1');
}

(async () => {
  const { chromium } = loadPlaywright();
  const port = await freePort();
  const root = path.join(__dirname, '../site');
  const srv = staticServer(root, port);
  const base = 'http://127.0.0.1:' + port + '/?lang=zh';
  const res = [];
  const ok = (n, c, d) => { res.push((c ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + String(d).slice(0, 240) : '')); };
  let fail = 0;
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
  try {
    const p = await browser.newPage();
    await p.goto(base, { waitUntil: 'domcontentloaded' });
    await p.waitForSelector('#modal', { state: 'attached' });

    const openForm = () => p.evaluate(() => {
      const m = document.getElementById('modal'), b = document.getElementById('mbody');
      while (b.firstChild) b.removeChild(b.firstChild);
      const inp = document.createElement('input'); inp.className = 'in'; inp.id = 't-in';
      b.appendChild(inp);
      m.hidden = false;
    });

    await openForm();
    await p.evaluate(() => {
      const m = document.getElementById('modal');
      m.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      m.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    });
    ok('點背景不會關閉視窗', await p.evaluate(() => !document.getElementById('modal').hidden));
    ok('點背景後輸入框仍在', await p.evaluate(() => !!document.getElementById('t-in')));

    await p.evaluate(() => {
      window.__confirms = [];
      window.__confirmOk = false;
      window.confirm = function (msg) { window.__confirms.push(msg); return !!window.__confirmOk; };
    });
    await p.click('#mclose');
    ok('沒有輸入時按 ✕ 會關閉', await p.evaluate(() => !!document.getElementById('modal').hidden));
    ok('沒有輸入時按 ✕ 不跳出確認', await p.evaluate(() => window.__confirms.length === 0), await p.evaluate(() => JSON.stringify(window.__confirms)));

    await openForm();
    await p.fill('#t-in', '尚未送出的內容');
    await p.click('#mclose');
    ok('有輸入時按 ✕ 會跳出確認', await p.evaluate(() => window.__confirms.length === 1 && /尚未送出/.test(window.__confirms[0] || '')), await p.evaluate(() => JSON.stringify(window.__confirms)));
    ok('確認按取消後視窗仍開著、內容還在', await p.evaluate(() => !document.getElementById('modal').hidden && document.getElementById('t-in').value === '尚未送出的內容'));

    await p.evaluate(() => { window.__confirms = []; window.__confirmOk = true; });
    await p.keyboard.press('Escape');
    ok('有輸入時按 Esc 會跳出確認', await p.evaluate(() => window.__confirms.length === 1));
    ok('確認後 Esc 會關閉視窗', await p.evaluate(() => !!document.getElementById('modal').hidden));
  } catch (e) {
    ok('執行過程沒有出錯', false, e && e.stack || e);
  } finally {
    await browser.close();
    srv.close();
  }
  res.forEach(x => { console.log(x); if (x.indexOf('FAIL ') === 0) fail++; });
  console.log(fail ? ('FAILED ' + fail) : 'OK');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
