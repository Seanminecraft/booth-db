// 部署時（GitHub Actions）把公開資料抓成靜態檔，讓網站第一次打開不用等 Apps Script。
// 用法：API_URL=https://script.google.com/macros/s/…/exec node tools/snapshot.js site/data
// 抓不到時只警告、不寫檔（網站會自動改回直接讀 Apps Script），部署照常進行。
'use strict';
const fs = require('fs'), path = require('path');
const API = process.env.API_URL, OUT = process.argv[2] || 'site/data';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(action, query) {
  for (let i = 1; i <= 3; i++) {
    try {
      const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 60000);
      const r = await fetch(API + '?action=' + action + (query || ''), { redirect: 'follow', signal: ac.signal }); clearTimeout(tm);
      const j = await r.json(); if (!j.ok) throw new Error(j.error || 'not ok');
      return j;
    } catch (e) { console.log(`::warning::${action}${query || ''} 第 ${i} 次失敗：${e.message}`); await sleep(5000 * i); }
  }
  return null;
}
(async () => {
  if (!API) { console.log('::warning::API_URL 未設定，略過快照'); return; }
  fs.mkdirSync(OUT, { recursive: true });
  const meta = await get('meta');
  if (meta) { delete meta.ok; meta.snapshotAt = new Date().toISOString(); fs.writeFileSync(path.join(OUT, 'meta.json'), JSON.stringify(meta)); }
  const idx = await get('index');
  if (idx && idx.data && Array.isArray(idx.data.owners) && idx.data.owners.length > 100) { idx.data.snapshotAt = new Date().toISOString(); fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(idx.data)); console.log('index.json：' + idx.data.owners.length + ' 位攤主'); }
  else console.log('::warning::index 快照失敗，網站會直接讀 Apps Script');
  const rel = await get('relations');
  if (rel && rel.data) fs.writeFileSync(path.join(OUT, 'reloverlay.json'), JSON.stringify(rel.data));
  // 整理中場次清單：每個場次各存一份 data/event_<CODE>.json，讓「整理中場次」在連不到 Apps Script（例如被廣告阻擋外掛擋住）時仍能顯示稍早的清單。
  // 任一場次抓失敗只警告，不影響其他快照與部署。
  const codes = [];
  ((meta && meta.active) || []).concat((meta && meta.events) || []).forEach(e => { const c = e && (typeof e === 'string' ? e : e.code); if (c && codes.indexOf(String(c)) < 0) codes.push(String(c)); });
  for (const code of codes) {
    const safe = code.replace(/[^A-Za-z0-9_-]/g, '');
    if (!safe) { console.log('::warning::場次代碼無法轉成安全檔名，略過：' + code); continue; }
    const ev = await get('event', '&code=' + encodeURIComponent(code));
    if (ev && ev.data && Array.isArray(ev.data.booths)) {
      ev.data.snapshotAt = new Date().toISOString();
      fs.writeFileSync(path.join(OUT, 'event_' + safe + '.json'), JSON.stringify(ev.data));
      console.log('event_' + safe + '.json：' + ev.data.booths.length + ' 攤');
    } else console.log('::warning::' + code + ' 場次快照失敗，該場次在連不到 Apps Script 時會顯示錯誤提示');
  }
})().catch(e => { console.log('::warning::快照失敗：' + e.message); });
