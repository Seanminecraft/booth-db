// UI 測試（p8：回報關聯錯誤 → 拆分攤主）。用 C00001（骨頭蹦：吉喵熊熊、楓葉檸檬糖、蘿莉楓糖漿、怎麼幼是妮 被誤歸在一起）的模擬資料。
// 先重新啟動 node tests/dev-server.js 8787，再 PUPPETEER_PATH=… SHOT_DIR=…/ node tests/ui-p8.js [--shots]（--shots 會更新 site/help 的說明截圖）
const puppeteer = require(process.env.PUPPETEER_PATH || 'puppeteer-core');
const path = require('path');
const B = 'http://localhost:8787/', OUT = process.env.SHOT_DIR || '/tmp/', HELP = path.join(__dirname, '../site/help/'), SHOTS = process.argv.includes('--shots'); const res = [];
const ok = (n, c, d) => { res.push((c ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + String(d).slice(0, 240) : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = q => fetch(B + 'api?' + q).then(r => r.json());
(async () => {
  const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
  const errs = [];
  async function pg(url, o = {}) {
    const ctx = await b.createBrowserContext(); const p = await ctx.newPage(); await p.setViewport({ width: o.w || 1000, height: o.h || 1000, deviceScaleFactor: o.dpr || 1.5 });
    p.on('pageerror', e => errs.push(e.message)); p.acts = []; p.on('request', r => { if (r.method() === 'POST' && /\/api/.test(r.url())) { try { p.acts.push(JSON.parse(r.postData()).action); } catch (e) { } } });
    await p.goto(B + url, { waitUntil: 'networkidle0' }); await sleep(o.wait || 1500); p.ctx = ctx; return p;
  }
  const clickText = (p, re, sel) => p.evaluate((src, sel) => { const r = new RegExp(src); const x = [...document.querySelectorAll(sel || 'button, a')].find(e => r.test(e.textContent.trim())); if (x) x.click(); return !!x; }, re.source, sel);
  const items = p => p.evaluate(() => [...document.querySelectorAll('#modal .sp-it')].map(e => e.dataset.name));
  const pickGroup = (p, name, g) => p.evaluate((name, g) => { const it = [...document.querySelectorAll('#modal .sp-it')].find(e => e.dataset.name === name); const bt = it && it.querySelector('button[data-g="' + g + '"]'); if (bt) bt.click(); return !!bt; }, name, g);
  const modalShot = async (p, file, extra) => { // 視窗比畫面高時，先把畫面拉高再截圖，才拍得到整個視窗
    const h0 = await p.evaluate(() => document.querySelector('#modal .mbox').scrollHeight); const vp = p.viewport();
    await p.setViewport(Object.assign({}, vp, { height: Math.min(3000, h0 + 120) })); await sleep(300);
    await (await p.$('#modal .mbox')).screenshot(Object.assign({ path: file }, extra || {})); await p.setViewport(vp); await sleep(200);
  };
  // ===== 1. 攤主（訪客登入）在攤主頁回報：拆分 =====
  let p = await pg('?theme=light&lang=zh&devlogin=p8-visitor#/o/C00001', { wait: 2500 });
  await p.waitForSelector('.dhead', { timeout: 20000 });
  ok('攤主頁有「回報關聯錯誤」，一般訪客沒有「站長直接拆分」', await p.evaluate(() => /回報關聯錯誤/.test(document.querySelector('.dhead').textContent) && !document.querySelector('[data-split]')));
  ok('點「回報關聯錯誤」開啟視窗', await clickText(p, /^回報關聯錯誤$/)); await sleep(500);
  const names = await items(p);
  ok('視窗預設為「拆開」，列出這位攤主 5 個攤名', names.length === 5 && ['骨頭蹦', '吉喵熊熊', '楓葉檸檬糖', '蘿莉楓糖漿', '怎麼幼是妮'].every(n => names.includes(n)), names.join(','));
  ok('每個攤名有「第 N 組」按鈕、場次數與筆名', await p.evaluate(() => { const it = [...document.querySelectorAll('#modal .sp-it')].find(e => e.dataset.name === '骨頭蹦'); return !!it && it.querySelectorAll('button[data-g]').length === 2 && /場/.test(it.textContent) && /筆名：骨頭/.test(it.textContent); }));
  await p.evaluate(() => document.querySelector('#modal [data-submit]').click()); await sleep(300);
  ok('全部在同一組就按送出：顯示「至少要分成 2 組」', await p.evaluate(() => /至少要分成 2 組/.test(document.getElementById('modal').textContent) && !document.getElementById('modal').hidden));
  await p.evaluate(() => document.querySelector('#modal [data-add]').click()); await sleep(200);
  ok('可新增第 3 組', await p.evaluate(() => document.querySelector('#modal .sp-it button[data-g="2"]') !== null));
  await pickGroup(p, '吉喵熊熊', 1); await pickGroup(p, '楓葉檸檬糖', 2); await pickGroup(p, '蘿莉楓糖漿', 2); await sleep(200);
  ok('下方摘要顯示每組有哪些攤名', await p.evaluate(() => { const t = document.querySelector('#modal .sp-sum').textContent; return /第 1 組：.*骨頭蹦/.test(t) && /第 2 組：吉喵熊熊/.test(t) && /第 3 組：.*楓葉檸檬糖/.test(t); }));
  await p.type('#modal textarea', '吉喵、楓糖漿都是獨立攤主，SNS 帳號不同');
  await p.evaluate(() => document.querySelector('#modal').scrollTo && document.querySelector('#modal').scrollTo(0, 0));
  await modalShot(p, OUT + 'p8-split-report.png');
  if (SHOTS) await modalShot(p, HELP + 'zh-report.jpg', { type: 'jpeg', quality: 72 });
  await p.evaluate(() => document.querySelector('#modal [data-submit]').click()); await sleep(1500);
  ok('送出後視窗關閉並顯示「已送出」', await p.evaluate(() => document.getElementById('modal').hidden && /已送出/.test(document.getElementById('toast').textContent)), await p.evaluate(() => document.getElementById('toast').textContent));
  ok('送出的是 report（kind=splitOwner）', p.acts.includes('report'));
  await clickText(p, /^回報關聯錯誤$/); await sleep(500); await pickGroup(p, '吉喵熊熊', 1); await p.evaluate(() => document.querySelector('#modal [data-submit]').click()); await sleep(1200);
  ok('同一人重複送出同一攤主的拆分：顯示錯誤、不重複', await p.evaluate(() => /已經送出過/.test(document.getElementById('toast').textContent)), await p.evaluate(() => document.getElementById('toast').textContent));
  await p.evaluate(() => { document.getElementById('modal').hidden || document.querySelector('#modal .btn.ghost').click(); });
  // 「應該是同一位」模式仍可用
  await clickText(p, /^回報關聯錯誤$/); await sleep(400); await clickText(p, /^應該是同一位$/, '#modal button');
  ok('切到「應該是同一位」：顯示另一位攤主ID欄位、隱藏分組', await p.evaluate(() => { const m = document.getElementById('modal'); return !!m.querySelector('input[placeholder="C01234"]') && m.querySelector('.sp').parentElement.hidden === true && m.querySelector('input[placeholder="C01234"]').parentElement.hidden === false; }));
  await p.ctx.close();
  // ===== 2. 英文／日文：視窗文字與說明截圖 =====
  for (const L of ['en', 'ja']) {
    p = await pg(`?theme=light&lang=${L}&devlogin=guide-${L}#/o/C00001`, { wait: 2500 });
    await p.waitForSelector('.dhead', { timeout: 20000 });
    await clickText(p, L === 'en' ? /Report wrong grouping/ : /関連の誤りを報告/); await sleep(500);
    await pickGroup(p, '吉喵熊熊', 1); await pickGroup(p, '蘿莉楓糖漿', 1); await sleep(200);
    const tx = await p.$eval('#modal', e => e.textContent);
    ok(L + ' 視窗文字已翻譯（分組／說明）', L === 'en' ? /Group 1/.test(tx) && /different people/.test(tx) && /Add a group/.test(tx) : /グループ1/.test(tx) && /別々の出展者/.test(tx) && /グループを追加/.test(tx), tx.slice(0, 120));
    if (SHOTS) await modalShot(p, HELP + L + '-report.jpg', { type: 'jpeg', quality: 72 });
    await p.ctx.close();
  }
  // ===== 3. 站長：關聯判定頁看到拆分申請 → 預覽 → 核准 =====
  p = await pg('?theme=light&lang=zh&devlogin=dev-admin#/admin/relations', { wait: 3000, h: 1100 });
  ok('站長「關聯判定」分頁數字包含拆分申請', await p.evaluate(() => +(document.querySelector('.side [data-b="relations"]') || {}).textContent >= 1));
  ok('「✂️ 拆分申請」卡片列出申請與分組', await p.evaluate(() => { const c = document.querySelector('[data-split-card]'); return !!c && /第 1 組：.*骨頭蹦/.test(c.textContent) && /吉喵熊熊/.test(c.textContent) && /獨立攤主/.test(c.textContent); }));
  await p.evaluate(() => document.querySelector('[data-split-card] [data-open]').click());
  await p.waitForSelector('#modal .sp-pv .qi', { timeout: 15000 }).catch(() => { });
  await sleep(800);
  const pv = await p.evaluate(() => ({ groups: document.querySelectorAll('#modal .sp-pv .qi').length, keep: [...document.querySelectorAll('#modal .sp-pv input[type=radio]')].findIndex(r => r.checked), txt: document.querySelector('#modal .sp-pv').textContent, go: !document.querySelector('#modal [data-go]').disabled }));
  ok('預覽：3 組、預設保留「骨頭蹦」那組（資料最多）、顯示新ID說明', pv.groups === 3 && pv.keep === 0 && /保留原 ID C00001/.test(pv.txt) && /新攤主ID（核准後產生）/.test(pv.txt) && pv.go, JSON.stringify(pv).slice(0, 300));
  ok('預覽列出每組的筆名與 SNS', /筆名：骨頭/.test(pv.txt) && /boneboom/i.test(pv.txt) && /wujimeow/i.test(pv.txt) && /maple830723/i.test(pv.txt));
  ok('分組預先帶入申請內容（吉喵熊熊在第 2 組）', await p.evaluate(() => { const it = [...document.querySelectorAll('#modal .sp-it')].find(e => e.dataset.name === '吉喵熊熊'); return it.querySelector('button.on').dataset.g === '1'; }));
  await sleep(300); await modalShot(p, OUT + 'p8-split-admin.png');
  if (SHOTS) await modalShot(p, HELP + 'admin-split.jpg', { type: 'jpeg', quality: 72 });
  await p.evaluate(() => { document.querySelector('#modal [data-go]').click(); });
  await sleep(3000);
  ok('核准後顯示「已拆分：新攤主 …」', await p.evaluate(() => /已拆分：新攤主 C\d+、C\d+/.test(document.getElementById('toast').textContent)), await p.evaluate(() => document.getElementById('toast').textContent));
  const ow = (await get('action=owner&id=C00001')).data, nm = d => [...new Set(d.history.map(h => h.name).concat(d.dbRows.map(r => r.fields['攤位名稱'])))].filter(Boolean).sort().join(',');
  ok('C00001 只剩 骨頭蹦＋怎麼幼是妮', nm(ow) === '怎麼幼是妮,骨頭蹦', nm(ow));
  const ix = (await get('action=index')).data.owners, nw = ix.filter(o => ['吉喵熊熊', '楓葉檸檬糖', '蘿莉楓糖漿'].some(n => o[2].includes(n)) && o[0] !== 'C00001');
  ok('吉喵熊熊、楓糖漿各自成為新攤主（楓葉檸檬糖＋蘿莉楓糖漿同一位）', nw.length === 2 && nw.some(o => o[2].includes('吉喵熊熊') && o[2].length === 1) && nw.some(o => o[2].includes('楓葉檸檬糖') && o[2].includes('蘿莉楓糖漿')), JSON.stringify(nw.map(o => [o[0], o[2]])));
  ok('拆分申請從清單消失', await p.evaluate(() => !document.querySelector('[data-split-card]')));
  const rel = (await get('action=relations')).data;
  ok('三位兩兩記為「無關」（共 3 組）', nw.length === 2 && [['C00001', nw[0][0]], ['C00001', nw[1][0]], [nw[0][0], nw[1][0]]].every(pr => rel.unrelated.some(u => (u[0] === pr[0] && u[1] === pr[1]) || (u[0] === pr[1] && u[1] === pr[0]))), JSON.stringify(rel.unrelated));
  await p.ctx.close();
  // 新攤主頁可正常開啟；關聯圖不再把他們連在一起
  p = await pg(`?theme=light&lang=zh#/o/${nw[0][0]}`, { wait: 3000 });
  ok('新攤主頁可開啟，攤名只有自己的', await p.evaluate(() => /攤名|場次/.test(document.getElementById('app').textContent) && !/骨頭蹦/.test(document.querySelector('.tags').textContent)));
  await p.ctx.close();
  // ===== 4. 站長在攤主頁直接拆分 =====
  p = await pg('?theme=light&lang=zh&devlogin=dev-admin#/o/C00001', { wait: 2500 });
  await p.waitForSelector('[data-split]', { timeout: 15000 });
  ok('站長在攤主頁有「✂️ 站長直接拆分」', true);
  await p.evaluate(() => document.querySelector('[data-split]').click()); await p.waitForSelector('#modal .sp-it', { timeout: 10000 }); await sleep(600);
  ok('直接拆分視窗：列出這位目前的攤名；未分組時預覽提示至少 2 組、核准鈕停用', await p.evaluate(() => document.querySelectorAll('#modal .sp-it').length === 2 && /至少要分成 2 組/.test(document.querySelector('#modal .sp-pv').textContent) && document.querySelector('#modal [data-go]').disabled));
  await pickGroup(p, '怎麼幼是妮', 1); await sleep(1200);
  ok('分好組後出現預覽、可確定拆分', await p.evaluate(() => document.querySelectorAll('#modal .sp-pv .qi').length === 2 && !document.querySelector('#modal [data-go]').disabled));
  await p.evaluate(() => document.querySelector('#modal [data-go]').click()); await sleep(500);
  ok('直接拆分必須寫原因', await p.evaluate(() => /請寫下拆分原因/.test(document.getElementById('modal').textContent) && !document.getElementById('modal').hidden));
  await p.ctx.close();
  await b.close(); console.log(res.join('\n')); console.log(res.filter(r => r.startsWith('FAIL')).length ? 'FAILED' : 'ALL PASS'); if (errs.length) console.log('PAGE ERRORS:\n' + errs.join('\n'));
  process.exit(res.some(r => r.startsWith('FAIL')) ? 1 : 0);
})().catch(e => { console.error(e); console.log(res.join('\n')); process.exit(1); });
