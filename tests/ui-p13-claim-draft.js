// p13 截圖：攤主認領視窗（驗證碼已寫入待完成）、站長佇列（待完成可直接核准／拒絕）
// 用法：先啟動 node tests/dev-server.js 8787，再 node tests/ui-p13-claim-draft.js
'use strict';
const { chromium } = require('playwright-core');
const B = process.env.BASE || 'http://localhost:8787/';
const OUT = process.env.SHOT_DIR || '/workspace/booth-db/p13-shots/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
  const res = [];
  const ok = (n, c, d) => { res.push((c ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + String(d).slice(0, 200) : '')); if (!c) console.error('FAIL', n, d || ''); };
  try {
    // 1. 攤主打開認領視窗：驗證碼出現，狀態為待完成（未按送出申請）
    const p = await b.newPage();
    await p.setViewportSize({ width: 1100, height: 900 });
    await p.goto(B + '?lang=zh&devlogin=p13-shot-owner#/o/C00012', { waitUntil: 'networkidle' });
    await sleep(800);
    await p.locator('#app .dhead .acts button').first().click();
    await p.waitForSelector('#modal:not([hidden]) .code', { timeout: 12000 });
    await sleep(400);
    const modalTxt = await p.locator('#mbody').innerText();
    const code = await p.locator('#modal .code').innerText();
    ok('攤主視窗有驗證碼', /^JP-/.test(code), code);
    ok('攤主視窗提示驗證碼已記錄', /驗證碼已記錄在站長後台/.test(modalTxt));
    ok('攤主視窗仍顯示送出申請（尚未完成）', /送出申請/.test(modalTxt) && !/已送出申請，等待站長確認/.test(modalTxt));
    await p.screenshot({ path: OUT + 'p13_owner_claim_draft.png', fullPage: true });
    await p.close();

    // 2. 站長佇列：待完成條目清楚標示，且有核准／拒絕按鈕
    const a = await b.newPage();
    await a.setViewportSize({ width: 1280, height: 1100 });
    await a.goto(B + '?lang=zh&devlogin=dev-admin#/admin/queue', { waitUntil: 'networkidle' });
    await a.waitForSelector('.qi', { timeout: 15000 });
    await sleep(800);
    const draft = a.locator('.qi.claim.draft').first();
    ok('佇列有待完成認領', await draft.count() > 0);
    const cardTxt = await draft.innerText();
    ok('待完成標籤與驗證碼可見', /待完成/.test(cardTxt) && /JP-/.test(cardTxt), cardTxt.slice(0, 180));
    ok('待完成與待審核一樣有核准／拒絕', /✅ 核准/.test(cardTxt) && /✖ 拒絕/.test(cardTxt));
    // 搜尋框可依驗證碼篩選
    const codeM = cardTxt.match(/JP-[A-Z0-9]{6}/);
    if (codeM) {
      await a.locator('input[aria-label="搜尋認領申請"]').fill(codeM[0]);
      await sleep(200);
      ok('以驗證碼搜尋後仍看得到這一筆', await draft.isVisible());
    }
    await draft.scrollIntoViewIfNeeded();
    await sleep(200);
    await draft.screenshot({ path: OUT + 'p13_admin_queue_draft_card.png' });
    await a.screenshot({ path: OUT + 'p13_admin_queue_draft.png', fullPage: false });
    await a.close();
  } finally {
    await b.close();
    console.log(res.join('\n'));
    if (res.some(x => x.startsWith('FAIL'))) process.exit(1);
  }
})().catch(e => { console.error(e); process.exit(1); });
