// UI 測試：場次填寫表單最下方應是「預覽變更／確認送出」，縮圖按鈕不可再寫成「送出」。
// 用法：node tests/ui-fill-submit.js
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
  const res = [];
  const ok = (n, c, d) => { res.push((c ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + String(d).slice(0, 280) : '')); };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let fail = 0;
  try {
    await waitHttp(base, 60000);
    const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
    const p = await browser.newPage();
    const errs = [];
    const posts = [];
    p.on('pageerror', e => errs.push(e.message));
    p.on('request', r => {
      if (r.method() === 'POST' && /\/api/.test(r.url())) {
        try { posts.push(JSON.parse(r.postData())); } catch (e) { }
      }
    });
    await p.goto(base + '?lang=zh&devlogin=dev-owner-1#/events/FFK19', { waitUntil: 'networkidle', timeout: 30000 });
    await sleep(800);
    await p.evaluate(() => {
      window.__confirms = [];
      window.confirm = function (msg) { window.__confirms.push(msg); return false; };
      const b = [...document.querySelectorAll('#app .btn')].find(x => /填寫我的/.test(x.textContent));
      b && b.click();
    });
    await p.waitForSelector('#modal:not([hidden]) .frow', { timeout: 12000 });
    const ui = await p.evaluate(() => {
      const labels = [...document.querySelectorAll('#mbody .btn, #mbody .btn.ghost')].map(x => x.textContent.trim());
      const uniq = []; labels.forEach(x => { if (uniq.indexOf(x) < 0) uniq.push(x); });
      const previewIdx = labels.lastIndexOf('預覽變更');
      const thumbIdx = labels.indexOf('送出縮圖');
      const submitIdx = labels.indexOf('送出');
      return { labels: uniq, previewIdx, thumbIdx, submitIdx, hasThumbTitle: /縮圖/.test(document.querySelector('#mbody').textContent) };
    });
    ok('場次表單有「送出縮圖」，沒有泛稱「送出」', ui.thumbIdx >= 0 && ui.submitIdx < 0, JSON.stringify(ui));
    ok('「預覽變更」在「送出縮圖」下方（較接近表單底部）', ui.previewIdx > ui.thumbIdx, JSON.stringify(ui));

    await p.evaluate(() => {
      const row = [...document.querySelectorAll('#modal .frow')].find(x => x.querySelector('.k') && x.querySelector('.k').textContent === '筆名');
      const inp = row.querySelector('input, textarea');
      inp.value = '場次送出檢查 ' + Date.now();
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      [...document.querySelectorAll('#modal .btn')].find(x => /預覽變更/.test(x.textContent)).click();
    });
    await p.waitForFunction(() => [...document.querySelectorAll('#modal .btn')].some(x => /確認送出/.test(x.textContent)), { timeout: 10000 });
    await p.evaluate(() => [...document.querySelectorAll('#modal .btn')].find(x => /確認送出/.test(x.textContent)).click());
    await p.waitForFunction(() => [...document.querySelectorAll('#modal .note.good')].some(x => /已送出|已即時寫入/.test(x.textContent)), { timeout: 15000 });
    const after = await p.evaluate(() => ({
      open: !document.getElementById('modal').hidden,
      confirms: window.__confirms.slice(),
      note: [...document.querySelectorAll('#modal .note')].map(x => x.textContent).join(' | ')
    }));
    ok('預覽後可確認送出場次資料（eventfill），且不會跳出放棄確認', posts.some(x => x.action === 'eventfill') && after.open && after.confirms.length === 0 && /已送出|已即時寫入/.test(after.note), JSON.stringify({ after, actions: posts.map(x => x.action) }));
    ok('過程沒有 JS 例外', errs.length === 0, errs.join(' | '));
    await browser.close();
  } catch (e) {
    ok('執行過程沒有出錯', false, e && e.stack || e);
  } finally {
    try { child.kill('SIGTERM'); } catch (e) { }
  }
  res.forEach(x => { console.log(x); if (x.indexOf('FAIL ') === 0) fail++; });
  console.log(fail ? ('FAILED ' + fail) : 'OK');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
