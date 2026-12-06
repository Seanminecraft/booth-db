// UI 測試：預覽／送出不可再無回饋；桌面與手機寬度都要看得到提示。
// 用法：node tests/ui-preview-feedback.js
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

    async function openFill(viewport) {
      const p = await browser.newPage();
      await p.setViewportSize(viewport);
      const errs = [];
      p.on('pageerror', e => errs.push(e.message));
      p.errs = errs;
      await p.goto(base + '?lang=zh&devlogin=dev-owner-1#/events/FFK19', { waitUntil: 'networkidle', timeout: 30000 });
      await sleep(600);
      await p.evaluate(() => {
        const b = [...document.querySelectorAll('#app .btn')].find(x => /填寫我的/.test(x.textContent));
        b && b.click();
      });
      await p.waitForSelector('#modal:not([hidden]) .frow', { timeout: 12000 });
      return p;
    }

    // 1. 預覽等待時立刻顯示「正在預覽變更…」（攔截並延遲 preview）
    const p1 = await openFill({ width: 390, height: 700 });
    let release;
    const held = new Promise(r => { release = r; });
    await p1.route('**/api', async route => {
      const req = route.request();
      let body = {};
      try { body = JSON.parse(req.postData() || '{}'); } catch (e) { }
      if (req.method() === 'POST' && body.action === 'preview') {
        await held;
        await route.continue();
      } else await route.continue();
    });
    await p1.evaluate(() => {
      const row = [...document.querySelectorAll('#modal .frow')].find(x => x.querySelector('.k') && x.querySelector('.k').textContent === '筆名');
      const inp = row.querySelector('input, textarea');
      inp.value = '預覽回饋 ' + Date.now();
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      [...document.querySelectorAll('#modal .btn')].find(x => /預覽變更/.test(x.textContent)).click();
    });
    await p1.waitForSelector('#modal [data-pv-wait], #modal .note', { timeout: 5000 });
    const waiting = await p1.evaluate(() => {
      const n = document.querySelector('#modal [data-pv-wait]') || [...document.querySelectorAll('#modal .note')].find(x => /正在預覽/.test(x.textContent));
      if (!n) return { ok: false };
      const r = n.getBoundingClientRect();
      return { ok: true, text: n.textContent, visible: r.bottom > 0 && r.top < window.innerHeight, top: Math.round(r.top), vh: window.innerHeight };
    });
    ok('手機寬度：按下預覽後立刻顯示「正在預覽變更…」', waiting.ok && /正在預覽/.test(waiting.text || ''), JSON.stringify(waiting));
    ok('等待提示在視窗內（不是默默等）', waiting.visible, JSON.stringify(waiting));
    release();
    await p1.waitForFunction(() => [...document.querySelectorAll('#modal .btn')].some(x => /確認送出/.test(x.textContent)), { timeout: 15000 });
    const confirmVis = await p1.evaluate(() => {
      const b = [...document.querySelectorAll('#modal .btn')].find(x => /確認送出/.test(x.textContent));
      const r = b.getBoundingClientRect();
      return { text: b.textContent, top: Math.round(r.top), bottom: Math.round(r.bottom), vh: window.innerHeight, inView: r.bottom > 0 && r.top < window.innerHeight };
    });
    ok('預覽完成後出現「確認送出」', !!confirmVis.text, JSON.stringify(confirmVis));
    ok('手機寬度：確認送出有捲到可見範圍附近', confirmVis.inView || confirmVis.top < confirmVis.vh + 80, JSON.stringify(confirmVis));
    ok('過程沒有 JS 例外', p1.errs.length === 0, p1.errs.join(' | '));
    await p1.close();

    // 2. 桌面寬度：格式不對的販售資訊要顯示錯誤，不能沒反應
    const p2 = await openFill({ width: 1100, height: 900 });
    await p2.evaluate(() => {
      const sales = [...document.querySelectorAll('#modal .frow')].find(x => x.querySelector('.k') && x.querySelector('.k').textContent === '販售資訊');
      const ta = sales && sales.querySelector('textarea');
      if (ta) { ta.value = '這不是💠格式'; ta.dispatchEvent(new Event('input', { bubbles: true })); }
      else {
        // 編輯器若沒有「其他文字」框，加一列文字：透過既有輸入框改值
        const inp = sales.querySelector('.sales-ed input');
        if (inp) { inp.value = '不是格式'; inp.dispatchEvent(new Event('input', { bubbles: true })); }
      }
      [...document.querySelectorAll('#modal .btn')].find(x => /預覽變更/.test(x.textContent)).click();
    });
    await p2.waitForSelector('#modal .t.diff, #modal .note', { timeout: 10000 });
    const blocked = await p2.evaluate(() => {
      const notes = [...document.querySelectorAll('#modal .note')].map(x => x.textContent);
      const cells = [...document.querySelectorAll('#modal .t.diff td')].map(x => x.textContent);
      return { notes, cells, hasConfirm: [...document.querySelectorAll('#modal .btn')].some(x => /確認送出/.test(x.textContent)), empty: !document.querySelector('#modal .t.diff') && !document.querySelector('#modal .note') };
    });
    ok('販售資訊預覽一定有畫面回饋（差異表或說明）', !blocked.empty, JSON.stringify(blocked));
    ok('過程沒有 JS 例外（桌面）', p2.errs.length === 0, p2.errs.join(' | '));
    await p2.close();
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
