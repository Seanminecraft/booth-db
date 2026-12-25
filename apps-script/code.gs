/**
 * 攤位資料庫網站 — Apps Script 後端（整份貼上取代 code.gs）
 * ------------------------------------------------------------------
 * 綁定在「攤位資料庫」試算表（1nwZIqcrSz-vVJidCFJLmvDPNZvg7n-NVwnsdRmDFRao）。
 * 只使用：簡易觸發 onOpen / onEdit、Web App doGet / doPost。不建立任何可安裝觸發或時間觸發。
 *
 * 密鑰與設定一律放在「專案設定 › 指令碼屬性 (Script Properties)」，不要寫在程式碼裡：
 *   HMAC_SECRET            必填。選單「🔑 初始化設定」會自動產生（隨機 64 字元）。
 *   OAUTH_CLIENT_ID        必填。Google Identity Services 的 OAuth 用戶端 ID（網頁應用程式）。
 *   EVENT_FILL_MODE        選填。queue（預設，攤主填寫需站長核准）或 live（已核准攤主的低風險填寫即時寫入，可一鍵復原）。
 *   ACTIVE_EVENTS          選填。整理中場次 JSON 陣列（可含 days：1／2／3），由選單「⚙️ 整理中場次設定」或站長後台維護。
 *   SAFE_BROWSING_API_KEY  選填。Google Safe Browsing v4 API 金鑰；未設定時略過該檢查並在審核畫面標示「未檢查」。
 *   ALERT_EMAIL            選填。可疑修改通知信箱；未設定時寄給本指令碼擁有者。
 *   SITE_ORIGIN            選填。網站網址（例：https://xxx.github.io/booth-db），只用於通知信內的連結。
 *   NEXT_OWNER_SEQ         自動維護。新攤主ID流水號。
 *   ADMIN_UIDS             自動維護。站長帳號清單（JSON：[{u:HMAC代號, label:暱稱, role:owner|admin, added}]），只能用選單「👑 新增站長帳號」配對加入。
 *   ADMIN_WEB_DISABLED     選填。設為 1 時網站後台全部停用（緊急開關），只能用試算表選單操作。
 *   ALLOWED_FOLDER_IDS     選填。站長在網站上新增場次／匯入名單時，試算表必須放在這些雲端硬碟資料夾內（逗號分隔資料夾 ID）。
 *                          未設定時＝目前整理中場次整理表所在的資料夾。
 *
 * ⚠ 試算表的「編輯者」等於擁有完整控制權（可讀指令碼屬性的 HMAC_SECRET、改程式、直接改審核狀態）。
 *   只在網站上審核的站長不要給試算表編輯權；試算表建議只分享給擁有者本人。
 *
 * 部署：部署 › 新增部署 › 類型「網頁應用程式」；執行身分「我」；存取權「所有人」。
 * 版本：2026-11-30 phase13（認領驗證碼一產生就寫入「待完成」，站長後台可直接核准／拒絕；按「送出申請」後同一筆改為「待審核」。不新增欄位。包含 phase11 全部內容）。
 * 前一版：2026-11-30 phase11（站長不受「操作太頻繁」限制：一般 LIMITS 與後台操作皆以伺服器端 ADMIN_UIDS 檢查豁免，不看客戶端旗標。包含 phase10 全部內容）。
 * 前一版：2026-11-29 phase10（寄攤：攤主提出證明後經站長審核才寫入整理表，站長可直接寫入；格式「攤位號 [寄]」或「既有號、攤位號 [寄]」；取消只清 [寄]）。包含 phase9 全部內容）。
 * 前一版：2026-11-28 phase9（場次可設 1／2／3 天：攤位卡與匯入支援第三天；FF48 預設 3 天；攤位號改依欄位標題讀取。包含 phase8 全部內容）。
 * 前一版：2026-11-28 phase8（回報關聯錯誤可「拆分攤主」：攤主回報、站長預覽核准或直接拆分、自動記錄為無關、可整批復原；包含 phase7 全部內容）。
 * 前一版：2026-11-28 phase7（站長後台提速＋待審核數量 adminCounts＋「使用過的攤名」可隱藏＋作品類型／年齡分級可複選）。
 * 前一版：2026-11-24 phase6（販售資訊可加「套組」：💠套組名稱＋1. 2. 編號商品）。
 * 前一版：2026-11-24 phase5（認領驗證方式：SNS 貼文／私訊粉專或 LINE／Discord；不新增欄位，寫在「認領申請」的「驗證方式」欄）。
 * 前一版：2026-11-23 phase4（安全性修正：欄位名稱、網址解析、併入驗證、認領貼文、匯入公式、登入預檢、Drive 範圍、擁有者判斷、公開欄位白名單）
 */

/* ============================== 常數 ============================== */
var VERSION = '2026-11-30-p13';
var SH = {
  DB: '新攤位資料庫',
  LOG: '場次出展紀錄',
  CLAIM: '認領申請',
  EDIT: '修改申請',
  ALOG: '站長操作紀錄',
  REL: '關聯判定',
  MAP: 'ID 合併對照',
  NAMEVIS: '攤名顯示設定' // p7：「使用過的攤名」隱藏開關（程式自動建立，只新增不修改；每個攤主以最後一筆為準）
};
var NV_HDR = ['攤主ID', '狀態', '時間', '設定者', '備註'];
var ALOG_HDR = ['時間', '站長代號', '站長暱稱', '動作', '對象', '欄位', '舊值', '新值', '位置', '批次ID', '相關申請ID', '備註'];
var REL_HDR = ['判定ID', '時間', '攤主A（保留）', '攤主B', '判定', '站長代號', '站長暱稱', '備註', '狀態', '批次ID'];
var MAP_HDR = ['舊攤主ID', '新攤主ID', '時間', '站長代號', '批次ID', '狀態'];
var ADMIN_SESSION_MS = 30 * 24 * 3600 * 1000, FRESH_MS = 10 * 60 * 1000; // 2026-12-25：記住登入 30 天（原站長 2 小時）
var SESSION_MS = 30 * 24 * 3600 * 1000; // 2026-12-25：登入 session 有效 30 天（原 12 小時）；session 為簽章字串，不存在 CacheService
var DB_ID_HEADER = '攤主ID';
var DB_NAME_HEADER = '攤位名稱';
/** 新攤位資料庫中，攤主可申請修改的欄位（攤位名稱屬敏感欄位，需二次驗證）。 */
var DB_EDITABLE = ['攤位名稱', '筆名', '創作者類型', 'FB (1)', 'FB (2)', 'Bluesky (1)', 'Bluesky (2)', 'TWITTER (1)', 'TWITTER (2)',
  'PLURK', 'Pixiv', 'Fanbox', 'Fantia', '可洛斯', '其他贊助平台', 'IG', 'YOUTUBE', 'TWITCH', 'LINE', 'DISCORD', '巴哈姆特',
  '官方網站', 'Linktree等連結整合網頁', '其他連結'];
var TEXT_FIELDS = ['攤位名稱', '筆名', '創作者類型', '商品年齡分類', '作品類型 (原創、二創)', '二創參考作品 (原創免填)', '販售資訊', '特殊標籤或備註'];
/** 場次攤位整理表中，攤主可填寫的欄位（以第 1 列標題比對）。攤位名稱、攤位編號、公式欄、Bot用、資料信心度不可由攤主修改。 */
var EVENT_EDITABLE = ['筆名', '創作者類型', '商品年齡分類', '作品類型 (原創、二創)', '二創參考作品 (原創免填)', '販售資訊', '特殊標籤或備註',
  'FB (1)', 'FB (2)', 'Bluesky (1)', 'Bluesky (2)', 'TWITTER (1)', 'TWITTER (2)', 'PLURK', 'Pixiv', 'Fanbox', 'Fantia', '可洛斯',
  '其他贊助平台', 'IG', 'YOUTUBE', 'TWITCH', 'LINE', 'DISCORD', '巴哈姆特', '官方網站', 'Linktree等連結整合網頁', '其他連結',
  '預告', '品書', '預購/通販', '賣場', '縮圖[請備註]', '試閱'];
var EVENT_LOCKED_HINTS = ['攤位名稱', '第一天', '第二天', '第三天', '有無', '資料信心度', '是否有縮圖', 'Bot用', '印量調查'];
/** 首要身分欄位：取代（非新增）這些欄位的既有值，屬敏感修改，需二次驗證。 */
/* IDENTITY_FIELDS 定義在 SNS_COLS 之後（所有網址／SNS 欄位＋攤位名稱）。 */

/** 各欄位允許的網域（含子網域）。null = 任何網域都可，但非常見網域會加風險分數。 */
var FIELD_DOMAINS = {
  'FB (1)': ['facebook.com', 'fb.com', 'fb.me'], 'FB (2)': ['facebook.com', 'fb.com', 'fb.me'],
  'Bluesky (1)': ['bsky.app'], 'Bluesky (2)': ['bsky.app'],
  'TWITTER (1)': ['x.com', 'twitter.com'], 'TWITTER (2)': ['x.com', 'twitter.com'],
  'PLURK': ['plurk.com'], 'Pixiv': ['pixiv.net', 'pixiv.me'], 'Fanbox': ['fanbox.cc', 'pixiv.net'], 'Fantia': ['fantia.jp'],
  '可洛斯': ['clusters.tw'], 'IG': ['instagram.com'], 'YOUTUBE': ['youtube.com', 'youtu.be'], 'TWITCH': ['twitch.tv'],
  'LINE': ['line.me', 'lin.ee'], 'DISCORD': ['discord.gg', 'discord.com'], '巴哈姆特': ['gamer.com.tw'],
  '縮圖[請備註]': ['drive.google.com', 'docs.google.com'],
  '其他贊助平台': null, '官方網站': null, 'Linktree等連結整合網頁': null, '其他連結': null, '預告': null, '品書': null,
  '預購/通販': null, '賣場': null, '試閱': null
};
/** 常見、可信的網域（用於 null 欄位的風險評估；取自既有資料庫出現頻率較高者）。 */
var KNOWN_DOMAINS = ['facebook.com', 'instagram.com', 'x.com', 'twitter.com', 'plurk.com', 'pixiv.net', 'pixiv.me', 'fanbox.cc',
  'fantia.jp', 'bsky.app', 'youtube.com', 'youtu.be', 'twitch.tv', 'discord.gg', 'discord.com', 'gamer.com.tw', 'line.me', 'lin.ee',
  'threads.net', 'threads.com', 'tiktok.com', 'lit.link', 'linktr.ee', 'portaly.cc', 'potofu.me', 'fanme.link', 'linkgoods.com',
  'instabio.cc', 'pont.co', 'taplink.cc', 'linkbio.co', 'linkr.bio', 'linkby.tw', 'joy.link', 'carrd.co', 'bento.me',
  'patreon.com', 'clibo.tw', 'ecpay.com.tw', 'opay.tw', 'furuke.com', 'skeb.jp', 'ko-fi.com', 'streamlabs.com', 'ganknow.com',
  'clusters.tw', 'doujin.com.tw', 'myacg.com.tw', 'shopee.tw', 'ruten.com.tw', 'pinkoi.com', 'booth.pm', 'dlsite.com', 'melonbooks.co.jp',
  'toranoana.jp', 'bilibili.com', 'weibo.com', 'pawoo.net', 'misskey.io', 'sites.google.com', 'docs.google.com', 'forms.gle',
  'drive.google.com', 'weebly.com', 'wixsite.com', 'pixnet.net', 'blogspot.com', 'medium.com', 'notion.site', 'myship.7-11.com.tw',
  'kadokado.com.tw', 'waterring.tw', 'cxc.today', 'nicovideo.jp', 'store.line.me', 'shop.line.me'];
var SHORTENERS = ['bit.ly', 'tinyurl.com', 'reurl.cc', 't.co', 'goo.gl', 'is.gd', 'shorturl.at', 'lihi.cc', 'lihi1.com', 'lihi2.com',
  'pse.is', 'ppt.cc', 'rb.gy', 'cutt.ly', 'ow.ly', 'buff.ly', 'rebrand.ly', 'tiny.cc', 'shorturl.asia', 'l.facebook.com', 'l.instagram.com'];
var LIMITS = { login: [20, 3600], claim: [3, 86400], claimcode: [60, 86400], edit: [20, 86400], eventfill: [30, 86400], consign: [20, 86400], thumb: [30, 3600], report: [10, 86400], namevis: [30, 86400] };
var CACHE_TTL = 21600; // 6 小時；任何經由 onEdit 的修改會換新版本號，網站立即讀到新資料
var EVENT_CACHE_TTL = 300; // 場次整理表（在其他檔案）5 分鐘快取

/* ============================== 設定 ============================== */
function prop_(k, dflt) { var v = PropertiesService.getScriptProperties().getProperty(k); return (v === null || v === '') ? dflt : v; }
function setProp_(k, v) { PropertiesService.getScriptProperties().setProperty(k, v); }
function fillMode_() { return prop_('EVENT_FILL_MODE', 'queue') === 'live' ? 'live' : 'queue'; }
function activeEvents_() { try { return JSON.parse(prop_('ACTIVE_EVENTS', '[]')) || []; } catch (e) { return []; } }
function setActiveEvents_(list) { setProp_('ACTIVE_EVENTS', JSON.stringify(list)); bumpVersion_(); }
function findEvent_(code) { var l = activeEvents_(); for (var i = 0; i < l.length; i++) if (l[i].code === code) return l[i]; return null; }
/** 場次天數（1／2／3）。優先用 ACTIVE_EVENTS.days；否則整理表若有第三天資料→3，已知三天場（FF48）→3，沒有「第二天」欄→1，其餘預設 2。 */
var DEFAULT_EVENT_DAYS = { FF48: 3 };
function clampDays_(n) { n = +n; return n === 1 || n === 2 || n === 3 ? n : 0; }
function evCol_(E, name) { var i = E.hm[normHeader_(name)]; return i === undefined ? -1 : i; }
function evCell_(E, r, name) { var c = evCol_(E, name); return c >= 0 ? str_(r[c]) : ''; }
function eventDaysOf_(ev, E) {
  var set = ev ? clampDays_(ev.days) : 0; if (set) return set;
  if (E) {
    var c3 = evCol_(E, '第三天');
    if (c3 >= 0) { for (var i = 0; i < E.rows.length; i++) if (str_(E.rows[i][c3]).trim()) return 3; }
    if (evCol_(E, '第二天') < 0 && evCol_(E, '第一天') >= 0) return 1;
  }
  var def = ev ? DEFAULT_EVENT_DAYS[String(ev.code || '').toUpperCase()] : 0;
  return clampDays_(def) || 2;
}

/* ============================== 寄攤（p10）============================== */
/** 標記固定為「一個半形空格 + [寄]」。同一天既有自己的攤再寄攤：既有號、寄攤號 [寄]（頓號為全形、）。 */
var CONSIGN_TAG = ' [寄]';
function dayHeader_(n) { return n === 1 ? '第一天' : n === 2 ? '第二天' : n === 3 ? '第三天' : ''; }
function validConsignNo_(s) {
  s = str_(s).trim().replace(/\s*\[寄\]\s*/g, '').replace(/\s+/g, '');
  if (!s || s.length > 40) return '';
  if (/^[=+\-@]/.test(s)) return '';
  if (!/^[A-Za-z0-9\u3400-\u9FFF\uF900-\uFAFF,+\-]+$/.test(s)) return '';
  return s;
}
function parseConsignCell_(cell) {
  cell = str_(cell).trim();
  if (!cell) return { own: '', consign: '' };
  var m = cell.match(/^(?:(.*)、)?(\S+)\s*\[寄\]\s*$/);
  if (m) return { own: str_(m[1]).trim(), consign: str_(m[2]).trim() };
  return { own: cell, consign: '' };
}
function formatConsignCell_(own, consignNo) {
  own = str_(own).trim();
  consignNo = validConsignNo_(consignNo) || str_(consignNo).trim().replace(/\s*\[寄\]\s*/g, '').trim();
  if (!consignNo) return own;
  var marked = consignNo + CONSIGN_TAG;
  return own ? (own + '、' + marked) : marked;
}
function clearConsignCell_(cell) { return parseConsignCell_(cell).own; }
function mergeConsignIntoCell_(current, consignNo) { return formatConsignCell_(parseConsignCell_(current).own, consignNo); }
function consignLogBooth_(cells, nDays) {
  var parts = [], i;
  for (i = 0; i < nDays; i++) parts.push(str_(cells[i]).trim());
  while (parts.length && !parts[parts.length - 1]) parts.pop();
  return parts.join(' / ');
}

/* ============================== 工具 ============================== */
function now_() { return Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss'); }
function b64u_(bytes) { return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, ''); }
function hmac_(msg, key) { return Utilities.computeHmacSha256Signature(msg, key, Utilities.Charset.UTF_8); }
function secret_() { var s = prop_('HMAC_SECRET', ''); if (!s || s.length < 32) throw new Error('HMAC_SECRET 未設定，請先執行選單「🔑 初始化設定」'); return s; }
function newId_(prefix) { return prefix + Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyMMddHHmmss') + '-' + Utilities.getUuid().slice(0, 4); }
function normName_(s) { return String(s || '').normalize('NFKC').toLowerCase().replace(/[\s\u3000·・\.\-_~～！!？?「」『』【】()（）\[\]]/g, ''); }
function normHeader_(s) { return String(s || '').normalize('NFKC').replace(/\s+/g, '').replace(/（/g, '(').replace(/）/g, ')').toLowerCase(); }
function str_(v) { return v === null || v === undefined ? '' : String(v); }
/** 防止公式注入：以 = + - @ 開頭的文字前面加 '，讓 Sheets 視為純文字。 */
function safeCell_(v) { v = str_(v); return /^[=+\-@]/.test(v) ? "'" + v : v; }
function json_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }
function ss_() { return SpreadsheetApp.getActive(); }
function sheet_(name) { var s = ss_().getSheetByName(name); if (!s) throw new Error('找不到工作表：' + name); return s; }
function headerMap_(hdr) { var m = {}; hdr.forEach(function (h, i) { var k = normHeader_(h); if (k && !(k in m)) m[k] = i; }); return m; }
function colLetter_(n) { var s = ''; n = n + 1; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
function esc_(s) { return str_(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

/* ============================== 快取（分段存放） ============================== */
function version_() { var c = CacheService.getScriptCache(); var v = c.get('ver'); if (!v) { v = String(Date.now()); c.put('ver', v, CACHE_TTL); } return v; }
function bumpVersion_() { try { CacheService.getScriptCache().put('ver', Date.now() + '.' + Math.floor(Math.random() * 1000), CACHE_TTL); } catch (e) { } } // p7：加亂數尾碼，同一毫秒內連續兩次寫入也不會共用版本號
function cachePutBig_(key, str, ttl) {
  var c = CacheService.getScriptCache(), size = 90000, n = Math.ceil(str.length / size), o = {};
  if (n > 90) return; // 超過 CacheService 上限就不快取
  for (var i = 0; i < n; i++) o[key + ':' + i] = str.substr(i * size, size);
  o[key + ':n'] = String(n);
  try { c.putAll(o, ttl); } catch (e) { /* p7：快取寫入失敗只是變慢，不可讓請求失敗 */ }
}
function cacheGetBig_(key) {
  var c = CacheService.getScriptCache(), n = c.get(key + ':n'); if (!n) return null; n = +n; var ks = [];
  for (var i = 0; i < n; i++) ks.push(key + ':' + i); var got = c.getAll(ks), out = '';
  for (var j = 0; j < n; j++) { if (got[ks[j]] === undefined || got[ks[j]] === null) return null; out += got[ks[j]]; }
  return out;
}
function cached_(key, ttl, fn) { var k = key + '@' + version_(); var s = cacheGetBig_(k); if (s) return JSON.parse(s); var v = fn(); cachePutBig_(k, JSON.stringify(v), ttl); return v; }

/* ============================== 讀取主資料 ============================== */
function readDb_() {
  var sh = sheet_(SH.DB), vals = sh.getDataRange().getDisplayValues(), hdr = vals[0], hm = headerMap_(hdr);
  var idc = hm[normHeader_(DB_ID_HEADER)], nc = hm[normHeader_(DB_NAME_HEADER)];
  if (idc === undefined) throw new Error('新攤位資料庫缺少「攤主ID」欄');
  return { hdr: hdr, hm: hm, idc: idc, nc: nc, rows: vals.slice(1), sheet: sh };
}
function logCols_(hm) {
  var col = function (h) { return hm[normHeader_(h)]; };
  return { rid: col('紀錄ID'), ev: col('場次'), evn: col('場次名稱'), date: col('日期'), name: col('當屆攤名'), booth: col('攤位號'),
    id: col('攤主ID'), how: col('對應方式'), conf: col('信心'), src: col('來源'), fid: col('縮圖檔案ID'), ts: col('縮圖狀態') };
}
function readLog_() {
  var sh = sheet_(SH.LOG), vals = sh.getDataRange().getDisplayValues(), hdr = vals[0], hm = headerMap_(hdr);
  return { C: logCols_(hm), rows: vals.slice(1), sheet: sh, hdr: hdr };
}
/** p7：唯讀用的快取版（不含 sheet 物件）。任何寫入都會 bumpVersion_ 換新版本號，所以不會讀到舊資料；要寫入的流程仍用 readDb_ / readLog_。
 * 這是提速的主因：以前每個攤主頁、每次站長後台都要重讀整張「新攤位資料庫」與「場次出展紀錄」。 */
function readDbC_() {
  var d = cached_('dbvals', CACHE_TTL, function () { var x = readDb_(); return { hdr: x.hdr, rows: x.rows }; }), hm = headerMap_(d.hdr);
  return { hdr: d.hdr, hm: hm, idc: hm[normHeader_(DB_ID_HEADER)], nc: hm[normHeader_(DB_NAME_HEADER)], rows: d.rows };
}
function readLogC_() {
  var d = cached_('logvals', CACHE_TTL, function () { var x = readLog_(); return { hdr: x.hdr, rows: x.rows }; }), hm = headerMap_(d.hdr);
  return { C: logCols_(hm), rows: d.rows, hdr: d.hdr };
}
var SNS_COLS = ['FB (1)', 'FB (2)', 'Bluesky (1)', 'Bluesky (2)', 'TWITTER (1)', 'TWITTER (2)', 'PLURK', 'Pixiv', 'Fanbox', 'Fantia', '可洛斯',
  '其他贊助平台', 'IG', 'YOUTUBE', 'TWITCH', 'LINE', 'DISCORD', '巴哈姆特', '官方網站', 'Linktree等連結整合網頁', '其他連結'];
/** 身分欄位：攤位名稱＋所有網址／SNS 欄位。取代或清空既有值＝敏感（需二次驗證／第二位站長）；填入原本空白的欄位不算敏感。 */
var IDENTITY_FIELDS = ['攤位名稱'].concat(Object.keys(FIELD_DOMAINS));
/** 用戶端可以送的欄位名稱（必須完全相同，不做正規化比對）。 */
var ALL_FIELDS = DB_EDITABLE.concat(EVENT_EDITABLE).filter(function (x, i, a) { return a.indexOf(x) === i; });
/** 主資料庫對外公開的欄位（白名單；之後新增的私人欄位不會自動公開）。 */
var PUBLIC_DB_FIELDS = DB_EDITABLE.concat(['社群SNS']);
function exactField_(f, list, msg) { f = str_(f); if (list.indexOf(f) < 0) throw new Error((msg || '此欄不可修改：') + f.slice(0, 40)); return f; }
function splitUrls_(v) { return str_(v).split(/[\s\n]+/).filter(function (x) { return /^https?:\/\//i.test(x); }); }
function thumbPublic_(status) { return status === '公開' || status === 'PUBLIC'; }

/** 網站首頁／搜尋用的精簡索引（所有攤主）。 */
function buildIndex_() {
  var db = readDbC_(), lg = readLogC_(), C = lg.C, owners = {}, evs = {}, hid = hiddenNames_();
  function o(id) { return owners[id] || (owners[id] = { id: id, n: '', v: [], t: '', ev: [], th: '', p: [], db: 0, last: '', h: [] }); }
  db.rows.forEach(function (r) {
    var id = r[db.idc]; if (!id) return; var x = o(id), nm = r[db.nc];
    x.db++; if (nm && x.v.indexOf(nm) < 0) x.v.push(nm); if (!x.n) x.n = nm;
    var t = r[db.hm[normHeader_('創作者類型')]]; if (t && !x.t) x.t = t;
    SNS_COLS.forEach(function (h) { var i = db.hm[normHeader_(h)]; if (i === undefined || !r[i]) return; if (x.p.indexOf(h) < 0) x.p.push(h);
      splitUrls_(r[i]).forEach(function (u) { var k = hostOf_(u) + pathHead_(u); if (k && x.h.length < 12 && x.h.indexOf(k) < 0) x.h.push(k); }); });
  });
  lg.rows.forEach(function (r) {
    var id = r[C.id]; if (!id) return; var x = o(id), ev = r[C.ev], d = r[C.date];
    if (!evs[ev]) evs[ev] = [r[C.evn], d];
    if (x.ev.indexOf(ev) < 0) x.ev.push(ev);
    if (r[C.name] && x.v.indexOf(r[C.name]) < 0) x.v.push(r[C.name]);
    if (d >= x.last) { x.last = d; x.n = r[C.name] || x.n; if (thumbPublic_(r[C.ts]) && r[C.fid]) x.th = r[C.fid]; }
    else if (!x.th && thumbPublic_(r[C.ts]) && r[C.fid]) x.th = r[C.fid];
  });
  // p7：攤主選擇隱藏「使用過的攤名」時，公開索引只留目前攤名（舊名不進索引，所以搜尋舊名也找不到）；站長與攤主本人改由需登入的 API 取得完整清單。
  var list = Object.keys(owners).map(function (k) { var x = owners[k], hd = hid[k] ? 1 : 0; return [x.id, x.n, hd ? (x.n ? [x.n] : []) : x.v, x.t, x.ev, x.th, x.p, x.db, x.h, hd]; });
  return { v: version_(), built: now_(), events: evs, active: activeEvents_().map(publicEvent_), owners: list,
    fields: ['id', 'name', 'variants', 'type', 'events', 'thumb', 'platforms', 'dbRows', 'handles', 'namesHidden'] };
}
function publicEvent_(e) { return { code: e.code, name: e.name, start: e.start || '', status: e.status || '整理中', days: eventDaysOf_(e) }; }

/** 單一攤主的完整資料。 */
function ownerDetail_(id, full) {
  if (!/^C\d{5,}$/.test(id)) throw new Error('bad id');
  var db = readDbC_(), lg = readLogC_(), C = lg.C, rows = [], hist = [];
  db.rows.forEach(function (r, i) {
    if (r[db.idc] !== id) return; var rec = { row: i + 2, fields: {} };
    db.hdr.forEach(function (h, j) { if (h && j !== db.idc && r[j] && PUBLIC_DB_FIELDS.indexOf(h) >= 0) rec.fields[h] = r[j]; }); rows.push(rec);
  });
  lg.rows.forEach(function (r) {
    if (r[C.id] !== id) return;
    hist.push({ ev: r[C.ev], evName: r[C.evn], date: r[C.date], name: r[C.name], booth: r[C.booth], how: r[C.how], conf: r[C.conf],
      thumb: thumbPublic_(r[C.ts]) ? r[C.fid] : '', thumbHidden: (!thumbPublic_(r[C.ts]) && (r[C.fid] || r[C.ts])) ? 1 : 0 });
  });
  // 目前攤名（規則與 buildIndex_ 相同：最近一屆；沒有出展紀錄時用主資料庫第一列）
  var cur = '', last = '', names = [], addName = function (n) { if (n && names.indexOf(n) < 0) names.push(n); };
  rows.forEach(function (rc) { var n = rc.fields[DB_NAME_HEADER]; if (!cur) cur = n || ''; addName(n); });
  lg.rows.forEach(function (r) { if (r[C.id] !== id) return; var d = r[C.date]; addName(r[C.name]); if (d >= last) { last = d; cur = r[C.name] || cur; } });
  hist.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  var recent = recentApplied_(id, 10), hidden = !!hiddenNames_()[id], out = { id: id, dbRows: rows, history: hist, recentEdits: recent, v: version_() };
  if (full) { out.names = names; out.namesHidden = hidden ? 1 : 0; out.current = cur; return out; }
  if (hidden) { // 公開版：舊攤名從回應裡拿掉（不是用 CSS 藏）
    var cn = str_(cur).trim(); // 完全相同才保留（只差大小寫的寫法也算舊攤名）
    hist.forEach(function (x) { if (str_(x.name).trim() !== cn) x.name = ''; });
    rows.forEach(function (rc) { if (rc.fields[DB_NAME_HEADER] && str_(rc.fields[DB_NAME_HEADER]).trim() !== cn) delete rc.fields[DB_NAME_HEADER]; });
    out.namesHidden = 1;
  }
  return out;
}
/** p7：「使用過的攤名」隱藏開關。只新增不修改的紀錄表；每個攤主以最後一筆為準；攤主合併後新ID沿用舊ID的設定。 */
function hiddenNames_() {
  return cached_('namevis', CACHE_TTL, function () {
    var sh = ss_().getSheetByName(SH.NAMEVIS), m = {};
    if (sh && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 2).getDisplayValues().forEach(function (r) { if (!r[0]) return; if (r[1] === '隱藏') m[r[0]] = 1; else if (r[1] === '公開') delete m[r[0]]; });
    var mm = mergeMap_(); Object.keys(mm).forEach(function (o) { if (m[resolveId_(o, mm)]) m[o] = 1; });
    return m;
  });
}
function setNameVis_(who, whoLabel, id, hidden) {
  if (!/^C\d{5,}$/.test(id)) throw new Error('bad id');
  var cur = !!hiddenNames_()[id]; hidden = !!hidden; if (cur === hidden) return { hidden: hidden, unchanged: true };
  ensureTab_(SH.NAMEVIS, NV_HDR).appendRow([id, hidden ? '隱藏' : '公開', now_(), safeCell_(whoLabel), '']);
  bumpVersion_(); return { hidden: hidden };
}
/** 攤主本人或站長才能取得未隱藏的完整資料（含舊攤名）。 */
function ownerFull_(uid, me, b) {
  var id = str_(b.ownerId), ad = adminOf_(uid) && prop_('ADMIN_WEB_DISABLED', '') !== '1';
  if (!/^C\d{5,}$/.test(id)) throw new Error('bad id');
  if (!ad && me.owned.indexOf(resolveId_(id, mergeMap_())) < 0 && me.owned.indexOf(id) < 0) throw new Error('沒有權限');
  return ownerDetail_(id, true);
}
/** 站長用：目前被隱藏舊攤名的攤主，與其完整攤名清單。 */
function adminHiddenNames_() {
  return cached_('hidfull', CACHE_TTL, function () {
    var hid = hiddenNames_(), db = readDbC_(), lg = readLogC_(), C = lg.C, out = {};
    var add = function (id, n) { if (!hid[id] || !n) return; var a = out[id] || (out[id] = []); if (a.indexOf(n) < 0) a.push(n); };
    db.rows.forEach(function (r) { add(r[db.idc], r[db.nc]); }); lg.rows.forEach(function (r) { add(r[C.id], r[C.name]); });
    return out;
  });
}
function recentApplied_(id, n) {
  var sh = ss_().getSheetByName(SH.EDIT); if (!sh || sh.getLastRow() < 2) return [];
  var v = sh.getRange(2, 1, sh.getLastRow() - 1, 19).getDisplayValues(), out = [];
  for (var i = v.length - 1; i >= 0 && out.length < n; i--) if (v[i][3] === id && v[i][12] === '已套用') out.push({ at: v[i][17], field: v[i][6], target: v[i][4] });
  return out;
}

/* ============================== 場次整理表 ============================== */
function eventSheet_(ev) {
  var f = SpreadsheetApp.openById(ev.sheetId), sh = ev.tab ? f.getSheetByName(ev.tab) : null;
  if (!sh) { var all = f.getSheets(); for (var i = 0; i < all.length; i++) if (str_(all[i].getRange(1, 1).getDisplayValue()).trim() === '攤位名稱') { sh = all[i]; break; } }
  if (!sh) throw new Error('找不到場次整理表分頁：' + ev.code);
  return sh;
}
function readEvent_(ev) {
  var sh = eventSheet_(ev), vals = sh.getDataRange().getDisplayValues(), hdr = vals[0];
  return { sheet: sh, hdr: hdr, hm: headerMap_(hdr), rows: vals.slice(1) };
}
/** 網站「整理中場次」頁的資料。縮圖只回傳已確認公開的 Drive 檔案。 */
function eventData_(code) {
  var ev = findEvent_(code); if (!ev) throw new Error('非整理中場次：' + code);
  return cached_('ev:' + code, EVENT_CACHE_TTL, function () {
    var E = readEvent_(ev), lg = readLogC_(), C = lg.C, idOf = {};
    lg.rows.forEach(function (r) { if (r[C.ev] === code) idOf[normName_(r[C.name])] = r[C.id]; });
    var thumbCol = E.hm[normHeader_('縮圖[請備註]')], budget = 25, booths = [];
    E.rows.forEach(function (r, i) {
      var name = str_(r[0]).trim(); if (!name) return; var f = {};
      E.hdr.forEach(function (h, j) { var cf = canonEventHeader_(h); if (cf && j > 0 && r[j] && !isLockedHeader_(h, false)) f[cf] = r[j]; }); // 只公開可填欄位（白名單），鍵用正式欄名
      var th = ''; if (thumbCol !== undefined && r[thumbCol]) { var fid = driveId_(r[thumbCol]); if (fid) { var st = thumbStatusCached_(fid, false); if (st === null && budget > 0) { st = thumbStatusCached_(fid, true); budget--; } if (st === 'PUBLIC') th = fid; } }
      delete f['縮圖[請備註]'];
      booths.push({ row: i + 2, name: name, day1: evCell_(E, r, '第一天'), day2: evCell_(E, r, '第二天'), day3: evCell_(E, r, '第三天'), id: idOf[normName_(name)] || '', fields: f, thumb: th });
    });
    return { code: code, name: ev.name, start: ev.start || '', mode: fillMode_(), days: eventDaysOf_(ev, E), booths: booths, built: now_() };
  });
}
function canonEventHeader_(h) { var n = normHeader_(h); for (var i = 0; i < EVENT_EDITABLE.length; i++) if (normHeader_(EVENT_EDITABLE[i]) === n) return EVENT_EDITABLE[i]; return ''; }
function isLockedHeader_(h, forDisplay) {
  var n = normHeader_(h);
  if (forDisplay) return /^有無/.test(n) || n === normHeader_('Bot用') || n === normHeader_('資料信心度') || n === normHeader_('是否有縮圖');
  for (var i = 0; i < EVENT_LOCKED_HINTS.length; i++) if (n.indexOf(normHeader_(EVENT_LOCKED_HINTS[i])) === 0) return true;
  return EVENT_EDITABLE.map(normHeader_).indexOf(n) < 0;
}

/* ============================== Drive 縮圖 ============================== */
/** 從任何 Drive 網址格式取出檔案 ID：/file/d/ID、open?id=ID、uc?id=ID、thumbnail?id=ID、lh3/d/ID、或直接貼 ID。 */
function driveId_(s) {
  s = str_(s).trim(); var m;
  if ((m = s.match(/\/file\/d\/([A-Za-z0-9_-]{20,})/))) return m[1];
  if ((m = s.match(/[?&]id=([A-Za-z0-9_-]{20,})/))) return m[1];
  if ((m = s.match(/googleusercontent\.com\/d\/([A-Za-z0-9_-]{20,})/))) return m[1];
  if ((m = s.match(/\/d\/([A-Za-z0-9_-]{20,})/)) && /google\.com/.test(s)) return m[1];
  if (/^[A-Za-z0-9_-]{25,}$/.test(s)) return s;
  return '';
}
/** 以「未登入」身分檢查檔案是否「知道連結的任何人」可檢視。回傳 PUBLIC / NOT_PUBLIC / NOT_FOUND / NOT_IMAGE / ERROR。 */
function thumbStatus_(fid) {
  try {
    var r = UrlFetchApp.fetch('https://lh3.googleusercontent.com/d/' + encodeURIComponent(fid) + '=w400', { muteHttpExceptions: true, followRedirects: false });
    var code = r.getResponseCode(), h = r.getHeaders(), ct = str_(h['Content-Type'] || h['content-type']), loc = str_(h['Location'] || h['location']);
    if (code === 200 && /^image\//.test(ct)) return 'PUBLIC';
    if (code >= 300 && code < 400) { if (/accounts\.google\.com|ServiceLogin/.test(loc)) return 'NOT_PUBLIC';
      var r2 = UrlFetchApp.fetch(loc, { muteHttpExceptions: true, followRedirects: true }), ct2 = str_(r2.getHeaders()['Content-Type']);
      return r2.getResponseCode() === 200 && /^image\//.test(ct2) ? 'PUBLIC' : 'NOT_PUBLIC'; }
    if (code === 404) return 'NOT_FOUND';
    if (code === 200) return 'NOT_IMAGE';
    return code === 403 ? 'NOT_PUBLIC' : 'ERROR';
  } catch (e) { return 'ERROR'; }
}
function thumbStatusCached_(fid, allowFetch) {
  var c = CacheService.getScriptCache(), k = 'th:' + fid, v = c.get(k); if (v) return v; if (!allowFetch) return null;
  v = thumbStatus_(fid); c.put(k, v, v === 'PUBLIC' ? 86400 : 3600); return v;
}

/* ============================== 連結驗證與風險 ============================== */
/** 網址合法字元（RFC 3986）；反斜線、空白、< > " { } | ^ ` 等一律不接受（瀏覽器會把 \ 當成 /，造成網域判斷錯誤）。 */
var URL_CHARS = /^[A-Za-z0-9\-._~:\/?#\[\]@!$&'()*+,;=%]+$/;
/** 取出主機名稱；格式不嚴謹（反斜線、非 ASCII 網域、不合法字元、空白標籤）一律回傳 ''。 */
function hostOf_(u) {
  u = String(u); if (!URL_CHARS.test(u)) return '';
  var m = u.match(/^https?:\/\/([^\/?#@]+)([\/?#]|$)/i); if (!m) return '';
  var hp = m[1].toLowerCase(), hm = hp.match(/^([a-z0-9.-]+)(?::(\d{1,5}))?$/); if (!hm) return '';
  var host = hm[1]; if (/^\.|\.$|\.\./.test(host) || host.split('.').some(function (l) { return !l || l.length > 63 || /^-|-$/.test(l); })) return '';
  return host.replace(/^www\./, '').replace(/^m\./, '').replace(/^mobile\./, ''); }
function domainIn_(host, list) { for (var i = 0; i < list.length; i++) { var d = list[i]; if (host === d || host.slice(-(d.length + 1)) === '.' + d) return true; } return false; }
/** 驗證單一欄位的新值。回傳 {ok, value, risk, notes[], block}。 */
/** p7：複選欄位。作品類型可選「原創」「二創」；商品年齡分類可選「一般」「R15」「R18」。
 * 接受陣列或以 , ， 、 ； / 分隔的字串（也認 Original／全年齡／R-18 等常見寫法），一律存成標準順序、以「, 」連接（與整理表現有資料 "R18, 一般" 相同分隔符）。 */
var MULTI_FIELDS = { '作品類型 (原創、二創)': ['原創', '二創'], '商品年齡分類': ['一般', 'R15', 'R18'] };
var MULTI_ALIAS = { '原創': '原創', 'オリジナル': '原創', 'original': '原創', '二創': '二創', '二次創作': '二創', 'fanwork': '二創', 'fanworks': '二創', 'fanart': '二創', 'derivative': '二創',
  '一般': '一般', '全年齡': '一般', '全年齢': '一般', '全年齡向': '一般', 'allages': '一般', 'general': '一般', 'r15': 'R15', 'r-15': 'R15', 'r18': 'R18', 'r-18': 'R18', '18禁': 'R18' };
function multiNorm_(field, raw) {
  var opts = MULTI_FIELDS[field], toks = (Array.isArray(raw) ? raw : str_(raw).split(/[,，、;；\/\n|]+/)).map(function (x) { return str_(x).trim(); }).filter(Boolean), got = {}, bad = [];
  var one = function (t) { var k = t.toLowerCase().replace(/[\s_]/g, ''), m = MULTI_ALIAS[k] || MULTI_ALIAS[k.replace(/-/g, '')]; if (m && opts.indexOf(m) >= 0) got[m] = 1; else return false; return true; };
  toks.forEach(function (t) { if (one(t)) return; var sp = t.split(/\s+/); if (sp.length > 1 && sp.every(function (x) { return one(x); })) return; bad.push(t); });
  return { ok: !bad.length, bad: bad, value: opts.filter(function (o) { return got[o]; }).join(', ') };
}
/** 新舊值相同嗎（複選欄位用標準化後比較，所以 "R18, 一般" 與 "一般, R18" 視為相同）。 */
function sameVal_(field, v, old) {
  var a = str_(v).trim(), b = str_(old).trim(); if (MULTI_FIELDS[field]) { var x = multiNorm_(field, b); if (x.ok) b = x.value; } return a === b;
}
function validateField_(field, value, oldValue) {
  var out = { ok: true, value: '', risk: 0, notes: [], block: '' }, v = str_(Array.isArray(value) ? value.join(', ') : value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '').trim();
  // 欄位名稱必須與正式欄名完全相同（避免用「twitter(1)」「販售資訊 」之類的變形繞過白名單與格式檢查）
  if (ALL_FIELDS.indexOf(field) < 0) { out.ok = false; out.block = '不可修改的欄位：' + str_(field).slice(0, 40); return out; }
  if (v.length > 1000) { out.ok = false; out.block = '內容過長（上限 1000 字）'; return out; }
  // HTML：任何像標籤的寫法（< 後面接英文字母、/、!、?）一律拒絕；網址欄的 < > 由網址字元檢查拒絕
  if (/<\s*[A-Za-z\/!?]/.test(v)) { out.ok = false; out.block = '不可包含 HTML 標籤（請不要用 < 加英文字）'; return out; }
  if (MULTI_FIELDS[field] && v) {
    var mn = multiNorm_(field, v);
    if (!mn.ok) { out.ok = false; out.block = field.replace(/ \(.*\)$/, '') + ' 只接受：' + MULTI_FIELDS[field].join('、') + '（可複選）；看不懂：' + mn.bad.join('、').slice(0, 40); return out; }
    v = mn.value;
  }
  var isLink = field in FIELD_DOMAINS && TEXT_FIELDS.indexOf(field) < 0;
  if (isLink && v) {
    var parts = v.split(/[\s\n]+/).filter(Boolean); if (parts.length > 5) { out.ok = false; out.block = '一欄最多 5 個網址'; return out; }
    var clean = [];
    for (var i = 0; i < parts.length; i++) {
      var u = parts[i];
      if (!/^https?:\/\//i.test(u)) { out.ok = false; out.block = '只接受 http(s):// 開頭的網址：' + u.slice(0, 60); return out; }
      if (u.indexOf('\\') >= 0) { out.ok = false; out.block = '網址不可包含反斜線 \\'; return out; }
      var hostRaw = (u.match(/^https?:\/\/([^\/?#]*)/i) || ['', ''])[1];
      if (/[^\x00-\x7F]/.test(hostRaw)) { out.ok = false; out.block = '網域只接受英文字母、數字、- 和 .（國際化網域請用 xn-- 格式）'; return out; }
      u = u.replace(/[^\x00-\x7F]+/g, function (x) { return encodeURIComponent(x); }); // 路徑中的中文等字元自動轉成 %XX
      if (!URL_CHARS.test(u)) { out.ok = false; out.block = '網址含不允許的字元（例如空白、< > " { } | ^ `）'; return out; }
      if (/^https?:\/\/[^\/]*@/i.test(u)) { out.ok = false; out.block = '網址不可含帳號密碼'; return out; }
      var host = hostOf_(u); if (!host) { out.ok = false; out.block = '無法辨識網域'; return out; }
      if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.indexOf(':') >= 0) { out.ok = false; out.block = '不接受 IP 位址網址'; return out; }
      if (domainIn_(host, SHORTENERS)) { out.ok = false; out.block = '不接受縮網址（' + host + '），請貼原始網址'; return out; }
      if (/(^|\.)xn--/.test(host)) { out.risk += 40; out.notes.push('國際化網域（可能為仿冒）：' + host); }
      var allow = FIELD_DOMAINS[field];
      if (allow && !domainIn_(host, allow)) { out.ok = false; out.block = field + ' 只接受 ' + allow.join(' / ') + ' 的網址'; return out; }
      if (!allow && !domainIn_(host, KNOWN_DOMAINS)) { out.risk += 30; out.notes.push('非常見網域：' + host); }
      u = u.replace(/([?&])(fbclid|igsh|igshid|si|utm_[a-z]+|__cft__\[0\]|__tn__|mibextid|srsltid|ref|s|t)=[^&#]*/gi, '$1').replace(/[?&]+(#|$)/, '$1').replace(/[?&]{2,}/g, '&').replace(/\?&/, '?');
      clean.push(u);
    }
    v = clean.join('\n');
  }
  if (field === '販售資訊' && v) { var sf = salesFormat_(v); if (!sf.ok) { out.ok = false; out.block = sf.error; return out; } v = sf.value; }
  if (str_(oldValue).trim() && !sameVal_(field, v, oldValue)) {
    out.risk += v ? 15 : 25; out.notes.push(v ? '取代既有值' : '清空既有值');
    if (IDENTITY_FIELDS.indexOf(field) >= 0) { out.risk += 25; out.notes.push('身分欄位：需二次驗證'); out.sensitive = true; }
  }
  if (field === '攤位名稱' && v !== str_(oldValue).trim()) { out.sensitive = true; if (out.notes.indexOf('身分欄位：需二次驗證') < 0) out.notes.push('身分欄位：需二次驗證'); }
  out.value = v; return out;
}
/** 販售資訊格式（p6 起可混用單品與套組）：
 *   單品：「💠類別【內容】」一行一項（p5 規則不變）。
 *   套組：「💠套組名稱」（不含【】）後面接 1 個以上「1. 商品名」「2. 商品名」…（從 1 開始連號）。
 * 前後空白、全形空白自動整理；編號統一寫成「N. 」。不符合的行回傳錯誤（指出第幾行）。其他自由文字一律不接受。 */
var SALES_LINE = /^💠\s*([^【】\n]*?)\s*【\s*([^【】\n]*?)\s*】$/;
var SALES_BUNDLE = /^💠\s*([^【】\n]+?)$/, SALES_ITEM = /^(\d{1,2})\s*[.．、)）]\s*(.+)$/;
function salesFormat_(v) {
  var lines = str_(v).replace(/\r/g, '').split('\n').map(function (x) { return x.replace(/\u3000/g, ' ').trim(); }).filter(Boolean), out = [];
  if (lines.length > 80) return { ok: false, error: '販售資訊最多 80 行' };
  var bundle = null, bad = function (i, why) { return { ok: false, error: '販售資訊第 ' + (i + 1) + ' 行' + why }; };
  var FMT = '，請用「💠類別【內容】」（單品），或「💠套組名稱」加上「1. 商品名」「2. 商品名」（套組）';
  for (var i = 0; i < lines.length; i++) {
    var l = lines[i], m = l.match(SALES_LINE), it;
    if (m) { if (bundle && !bundle.n) return bad(bundle.at, '：套組「' + bundle.name + '」至少要有 1 個商品'); if (!m[1] || !m[2]) return bad(i, '格式不符' + FMT); bundle = null; out.push('💠' + m[1] + '【' + m[2] + '】'); continue; }
    if ((it = l.match(SALES_ITEM))) {
      if (!bundle) return bad(i, '：編號商品必須放在「💠套組名稱」下面' + FMT);
      if (+it[1] !== bundle.n + 1) return bad(i, '：套組「' + bundle.name + '」的編號要從 1 開始連號（這一行應該是 ' + (bundle.n + 1) + '.）');
      if (/[【】]/.test(it[2])) return bad(i, '：套組商品名不能有【】');
      if (++bundle.n > 30) return bad(i, '：一個套組最多 30 個商品');
      out.push(bundle.n + '. ' + it[2].trim()); continue;
    }
    if ((m = l.match(SALES_BUNDLE))) { if (bundle && !bundle.n) return bad(bundle.at, '：套組「' + bundle.name + '」至少要有 1 個商品'); bundle = { name: m[1].trim(), n: 0, at: i }; out.push('💠' + bundle.name); continue; }
    return bad(i, '格式不符' + FMT + '，例如：💠新刊【畫冊 Vol.2 NT$300】');
  }
  if (bundle && !bundle.n) return bad(bundle.at, '：套組「' + bundle.name + '」至少要有 1 個商品');
  return { ok: true, value: out.join('\n') };
}
/** Google Safe Browsing v4（若有設定金鑰）。回傳 {checked, bad[]}。 */
function safeBrowsing_(urls) {
  var key = prop_('SAFE_BROWSING_API_KEY', ''); if (!key || !urls.length) return { checked: false, bad: [] };
  try {
    var body = { client: { clientId: 'booth-db', clientVersion: VERSION }, threatInfo: { threatTypes: ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE', 'POTENTIALLY_HARMFUL_APPLICATION'],
      platformTypes: ['ANY_PLATFORM'], threatEntryTypes: ['URL'], threatEntries: urls.map(function (u) { return { url: u }; }) } };
    var r = UrlFetchApp.fetch('https://safebrowsing.googleapis.com/v4/threatMatches:find?key=' + encodeURIComponent(key), { method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true });
    var j = JSON.parse(r.getContentText() || '{}'); return { checked: r.getResponseCode() === 200, bad: (j.matches || []).map(function (m) { return m.threat.url + '（' + m.threatType + '）'; }) };
  } catch (e) { return { checked: false, bad: [] }; }
}

/* ============================== 驗證身分（不保存 email / 姓名） ============================== */
var LAST_AUTH_AT_ = 0;
/** 登入預檢（不呼叫外部服務）：必須是 JWT 格式（3 段 base64url、長度上限），header 為 RS256，payload 的 aud／iss／exp／sub 正確。
 * 預檢通過才呼叫 Google tokeninfo；tokeninfo 失敗次數有全站上限（LOGIN_FAIL_CAP／15 分鐘），超過時暫停登入驗證，避免 UrlFetch 配額被耗盡。 */
var LOGIN_FAIL_CAP = 100, LOGIN_FAIL_WIN = 900;
function b64uJson_(part) { return JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(part + '==='.slice((part.length + 3) % 4))).getDataAsString()); }
function precheckIdToken_(tok, cid) {
  tok = str_(tok); if (tok.length < 100 || tok.length > 4096) return '格式';
  var parts = tok.split('.'); if (parts.length !== 3 || !parts.every(function (x) { return /^[A-Za-z0-9_-]+$/.test(x); })) return '格式';
  var hd, pl; try { hd = b64uJson_(parts[0]); pl = b64uJson_(parts[1]); } catch (e) { return '格式'; }
  if (!hd || hd.alg !== 'RS256' || !pl || typeof pl !== 'object') return '格式';
  if (pl.aud !== cid) return 'aud';
  if (pl.iss !== 'accounts.google.com' && pl.iss !== 'https://accounts.google.com') return 'iss';
  if (!(+pl.exp * 1000 > Date.now())) return '過期';
  if (!pl.sub || !/^[0-9A-Za-z_-]{1,255}$/.test(String(pl.sub))) return 'sub';
  return '';
}
function loginFailKey_() { return 'lfail:' + Math.floor(Date.now() / 1000 / LOGIN_FAIL_WIN); }
function verifyIdToken_(tok) {
  var cid = prop_('OAUTH_CLIENT_ID', ''); if (!cid) throw new Error('OAUTH_CLIENT_ID 未設定');
  var pre = precheckIdToken_(tok, cid); if (pre) throw new Error('登入驗證失敗（' + pre + '）');
  var cache = CacheService.getScriptCache(), fk = loginFailKey_(), fails = +(cache.get(fk) || 0);
  if (fails >= LOGIN_FAIL_CAP) throw new Error('登入暫時無法使用（短時間內失敗太多次），請 15 分鐘後再試');
  var fail = function (m) { cache.put(fk, String(fails + 1), LOGIN_FAIL_WIN); if (fails + 1 === LOGIN_FAIL_CAP) alert_('登入失敗次數過多', '15 分鐘內 tokeninfo 驗證失敗達 ' + LOGIN_FAIL_CAP + ' 次，已暫停登入驗證到下一個時段。'); throw new Error(m); };
  var r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tok), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) fail('登入驗證失敗');
  var j = {}; try { j = JSON.parse(r.getContentText()); } catch (e) { fail('登入驗證失敗'); }
  if (j.aud !== cid) fail('登入驗證失敗（aud）');
  if (j.iss !== 'accounts.google.com' && j.iss !== 'https://accounts.google.com') fail('登入驗證失敗（iss）');
  if (+j.exp * 1000 < Date.now()) fail('登入已過期');
  LAST_AUTH_AT_ = j.iat ? Math.min(Date.now(), +j.iat * 1000) : Date.now(); // Google 實際完成登入的時間（站長高風險操作用）
  return uidOf_(j.sub); // 只取 sub，立即雜湊；email、姓名、頭像都不讀取也不保存
}
function uidOf_(sub) { return 'u_' + b64u_(hmac_('sub:' + sub, secret_())).slice(0, 22); }
/** session = base64url({u, e:到期, t:Google 驗證時間}) + HMAC。2026-12-25 起有效 30 天（記住登入）；站長不再因超過 2 小時或 10 分鐘被要求重新登入。 */
function makeSession_(uid, authAt) { var p = b64u_(Utilities.newBlob(JSON.stringify({ u: uid, e: Date.now() + SESSION_MS, t: authAt || Date.now() })).getBytes()); return p + '.' + b64u_(hmac_('sess:' + p, secret_())); }
function readSessionObj_(tok) {
  var parts = str_(tok).split('.'); if (parts.length !== 2) throw new Error('請重新登入');
  if (b64u_(hmac_('sess:' + parts[0], secret_())) !== parts[1]) throw new Error('請重新登入');
  var j = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0] + '==='.slice((parts[0].length + 3) % 4))).getDataAsString());
  if (j.e < Date.now()) throw new Error('登入已過期，請重新登入'); return j;
}
function readSession_(tok) { return readSessionObj_(tok).u; }
function claimCode_(uid, ownerId) { return 'JP-' + b64u_(hmac_('claim:' + uid + ':' + ownerId, secret_())).replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase(); }

/** 讀取認領狀態：回傳 {owned:[攤主ID], pending:[待審核], drafts:[待完成], suspended:bool} */
function claimsOf_(uid) {
  var sh = sheet_(SH.CLAIM), n = sh.getLastRow(), out = { owned: [], pending: [], drafts: [], suspended: false, rejected: [] }; if (n < 2) return out;
  var v = sh.getRange(2, 1, n - 1, 14).getDisplayValues();
  v.forEach(function (r) { if (r[4] !== uid) return; var st = r[9];
    if (st === '核准') out.owned.push(r[2]); else if (st === '待審核') out.pending.push(r[2]); else if (st === '待完成') out.drafts.push(r[2]); else if (st === '停權') out.suspended = true; else if (st === '拒絕') out.rejected.push(r[2]); });
  // 攤主合併後：管理舊ID的人自動管理新ID（ID 合併對照）
  var mm = mergeMap_(); out.owned = out.owned.map(function (x) { return resolveId_(x, mm); }).filter(function (x, i, a) { return a.indexOf(x) === i; });
  out.pending = out.pending.map(function (x) { return resolveId_(x, mm); });
  out.drafts = out.drafts.map(function (x) { return resolveId_(x, mm); }).filter(function (x, i, a) { return a.indexOf(x) === i && out.pending.indexOf(x) < 0; });
  return out;
}
function ownerSuspended_(ownerId) {
  var sh = sheet_(SH.CLAIM), n = sh.getLastRow(); if (n < 2) return false;
  return sh.getRange(2, 1, n - 1, 14).getDisplayValues().some(function (r) { return r[2] === ownerId && r[9] === '停權' && r[4] === '*'; });
}
function rate_(uid, kind) {
  if (adminOf_(uid)) return; // p11：站長不受「操作太頻繁」限制（以 ADMIN_UIDS 伺服器端檢查為準，不看客戶端旗標）
  var lim = LIMITS[kind]; if (!lim) return; var c = CacheService.getScriptCache(), win = Math.floor(Date.now() / 1000 / lim[1]), k = 'rl:' + kind + ':' + uid + ':' + win;
  var n = +(c.get(k) || 0) + 1; c.put(k, String(n), lim[1]);
  if (n > lim[0]) { if (n === lim[0] + 1) alert_('頻率限制觸發', '使用者 ' + uid + ' 在 ' + kind + ' 超過上限（' + lim[0] + '/' + lim[1] + ' 秒）'); throw new Error('操作太頻繁，請稍後再試'); }
}
function alert_(subject, body) {
  try {
    var c = CacheService.getScriptCache(), k = 'alert:' + subject; if (c.get(k)) return; c.put(k, '1', 600);
    var to = prop_('ALERT_EMAIL', '') || Session.getEffectiveUser().getEmail(); if (!to) return;
    MailApp.sendEmail(to, '[攤位資料庫] ' + subject, body + '\n\n試算表：' + ss_().getUrl() + '\n網站：' + prop_('SITE_ORIGIN', '(未設定)'));
  } catch (e) { }
}

/* ============================== Web API ============================== */
function doGet(e) {
  var p = (e && e.parameter) || {}, a = p.action || 'meta';
  try {
    if (a === 'meta') return json_({ ok: true, version: VERSION, v: version_(), active: activeEvents_().map(publicEvent_), fillMode: fillMode_(), clientId: prop_('OAUTH_CLIENT_ID', '') });
    if (a === 'index') return json_({ ok: true, data: cached_('index', CACHE_TTL, buildIndex_) });
    if (a === 'owner') { var to = resolveId_(str_(p.id), mergeMap_()); if (to !== str_(p.id)) return json_({ ok: true, data: { id: p.id, redirect: to } });
      return json_({ ok: true, data: cached_('owner:' + p.id, CACHE_TTL, function () { return ownerDetail_(p.id); }) }); }
    if (a === 'relations') return json_({ ok: true, data: cached_('reloverlay', CACHE_TTL, relOverlay_) });
    if (a === 'event') return json_({ ok: true, data: eventData_(p.code) });
    if (a === 'layoutPublic') return json_({ ok: true, data: layoutPublic_(p) });
    return json_({ ok: false, error: 'unknown action' });
  } catch (err) { return json_({ ok: false, error: String(err.message || err) }); }
}
function doPost(e) {
  var body = {}; try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (x) { return json_({ ok: false, error: 'bad json' }); }
  var lock = LockService.getScriptLock();
  try {
    var a = body.action;
    if (a === 'feedback.submit') return json_(feedbackSubmit_(body, lock)); // 使用回饋（不需登入）
    if (a === 'login') { var uid0 = verifyIdToken_(body.idToken); rate_(uid0, 'login'); return json_({ ok: true, session: makeSession_(uid0, LAST_AUTH_AT_), me: meInfo_(uid0) }); }
    if (/^admin\./.test(str_(a))) return json_(adminApi_(a, body, lock));
    var uid = readSession_(body.session);
    if (/^layout\./.test(str_(a))) return json_(layoutApi_(a, uid, body, lock));
    if (a === 'me') return json_({ ok: true, me: meInfo_(uid) });
    if (a === 'preview') { rate_(uid, 'thumb'); var pv = {}, ch = body.changes || {}, old = body.old || {};
      Object.keys(ch).slice(0, 40).forEach(function (f) { var r = validateField_(String(f), ch[f], str_(old[f])); pv[f] = { ok: r.ok, value: r.value, risk: r.risk, notes: r.notes, block: r.block, sensitive: !!r.sensitive }; });
      return json_({ ok: true, data: pv }); }
    if (a === 'checkThumb') { rate_(uid, 'thumb'); var fid = driveId_(body.url); return json_({ ok: true, fileId: fid, status: fid ? thumbStatus_(fid) : 'BAD_LINK' }); }
    if (a === 'withdraw') { lock.waitLock(20000); return json_({ ok: true, done: withdraw_(uid) }); }
    var me = claimsOf_(uid); if (me.suspended) throw new Error('此帳號已被停權，如有疑問請聯絡站長');
    if (a === 'ownerFull') { rate_(uid, 'thumb'); return json_({ ok: true, data: ownerFull_(uid, me, body) }); }
    lock.waitLock(20000);
    if (a === 'nameVis') { rate_(uid, 'namevis'); var nid = str_(body.ownerId); if (me.owned.indexOf(nid) < 0) throw new Error('尚未核准管理此攤主'); return json_({ ok: true, data: setNameVis_(uid, '攤主 ' + uid.slice(0, 8), nid, body.hidden) }); }
    if (a === 'claim') { rate_(uid, body.preview ? 'claimcode' : 'claim'); return json_({ ok: true, data: submitClaim_(uid, body) }); }
    if (a === 'edit') { rate_(uid, 'edit'); return json_({ ok: true, data: submitEdit_(uid, me, body) }); }
    if (a === 'eventfill') { rate_(uid, 'eventfill'); return json_({ ok: true, data: submitEventFill_(uid, me, body) }); }
    if (a === 'consign') { rate_(uid, 'consign'); return json_({ ok: true, data: submitConsign_(uid, me, body) }); }
    if (a === 'consignHint') { rate_(uid, 'thumb'); return json_({ ok: true, data: consignHint_(body) }); }
    if (a === 'report') { rate_(uid, 'report'); return json_({ ok: true, data: submitReport_(uid, body) }); }
    if (a === 'thumb') { rate_(uid, 'thumb'); return json_({ ok: true, data: submitThumb_(uid, me, body) }); }
    return json_({ ok: false, error: 'unknown action' });
  } catch (err) { return json_({ ok: false, error: String(err.message || err) }); }
  finally { try { lock.releaseLock(); } catch (x) { } }
}
function meInfo_(uid) { var c = claimsOf_(uid), ad = adminOf_(uid); return { uid: uid.slice(0, 8) + '…', owned: c.owned, pending: c.pending, drafts: c.drafts, suspended: c.suspended, fillMode: fillMode_(), active: activeEvents_().map(publicEvent_), admin: !!ad && prop_('ADMIN_WEB_DISABLED', '') !== '1', adminRole: ad ? ad.role : '' }; }

/** 認領驗證方式（p5）：sns＝SNS 貼文（必須是貼文網址）；dm＝私訊 FB 粉專或 LINE 官方帳號；discord＝在動漫同人展資訊組 Discord 申請。
 * 三種方式都會產生同一個驗證碼，而且一律要站長人工核准。舊前端送的 post／空白視為 sns（空白時貼文網址選填，相容 p4 以前的流程）。 */
var CLAIM_METHODS = { sns: 'SNS 貼文', dm: '私訊粉專／LINE', discord: 'Discord' };
function claimMethodKey_(label) { label = str_(label); if (/discord/i.test(label)) return 'discord'; if (/私訊|LINE/i.test(label)) return 'dm'; return 'sns'; }
/** 未結案的認領狀態：待完成＝驗證碼已產生、攤主尚未按送出；待審核＝已送出，等站長處理。 */
var CLAIM_OPEN_ST = ['待完成', '待審核'];
function findOpenClaim_(uid, ownerId) {
  var rows = claimRows_(), at = -1;
  rows.forEach(function (r, i) {
    if (r[2] === ownerId && r[4] === uid && CLAIM_OPEN_ST.indexOf(r[9]) >= 0) {
      if (at < 0 || r[9] === '待審核') at = i; // 同一人同一攤主若有兩筆（不應發生），優先用待審核
    }
  });
  return at < 0 ? null : { i: at, r: rows[at], status: rows[at][9] };
}
function claimOwnerName_(id) {
  var detail = ownerDetail_(id);
  return detail.dbRows.length ? detail.dbRows[0].fields[DB_NAME_HEADER] : (detail.history.length ? detail.history[detail.history.length - 1].name : '');
}
/** p13：驗證碼一律由伺服器以 HMAC 產生（忽略客戶端傳來的 code）。預覽時立刻寫入「待完成」；再開視窗或再預覽只重用同一列。 */
function ensureDraftClaim_(uid, id, code) {
  var ex = findOpenClaim_(uid, id);
  if (ex) return { status: ex.status, code: ex.r[7] || code, method: ex.r[5] ? claimMethodKey_(ex.r[5]) : '', proof: ex.r[6], existing: true, id: ex.r[0] };
  if (ownerSuspended_(id)) return { status: '未送出', code: code };
  var name = claimOwnerName_(id), rowId = newId_('CL');
  sheet_(SH.CLAIM).appendRow([rowId, now_(), id, safeCell_(name), uid, '', '', code, '', '待完成', '', '', 'owner', now_()]);
  bumpVersion_();
  return { status: '待完成', code: code, method: '', proof: '', existing: false, id: rowId };
}
/** 認領：b.preview＝取得驗證碼並寫入／重用「待完成」（已待審核則不改狀態）；否則送出或更新同一列為「待審核」。驗證碼不採信客戶端。 */
function submitClaim_(uid, b) {
  var id = str_(b.ownerId); if (!/^C\d{5,}$/.test(id)) throw new Error('攤主ID 格式錯誤');
  var c = claimsOf_(uid); if (c.owned.indexOf(id) >= 0) return { status: '已核准' };
  var code = claimCode_(uid, id); // 伺服器端產生，與 uid＋攤主ID 綁定；不使用 b.code
  if (b.preview) {
    var d = ensureDraftClaim_(uid, id, code);
    return { status: d.status, code: d.code, method: d.method || '', proof: d.proof || '' };
  }
  if (ownerSuspended_(id)) throw new Error('此攤主目前鎖定中，請聯絡站長');
  var raw = str_(b.method).trim().toLowerCase(), legacy = raw === '';
  var mk = raw === 'post' || raw === 'sns' || legacy ? 'sns' : raw === 'dm' || raw === 'line' || raw === 'fb' ? 'dm' : raw === 'discord' ? 'discord' : '';
  if (!mk) throw new Error('驗證方式只能是 SNS 貼文、私訊粉專／LINE 或 Discord');
  var proof = mk === 'sns' ? str_(b.proofUrl).trim() : ''; // 私訊／Discord 不收網址
  if (mk === 'sns' && !proof && !legacy) throw new Error('SNS 驗證需要貼上「含驗證碼的那則貼文」網址');
  if (proof) { var vf = validateField_('其他連結', proof, ''); if (!vf.ok) throw new Error('驗證連結：' + vf.block); proof = vf.value;
    if (!isPostUrl_(proof)) throw new Error('驗證連結必須是「一則貼文」的網址（例如 https://x.com/帳號/status/數字），不能是個人頁'); }
  var detail = ownerDetail_(id), known = []; detail.dbRows.forEach(function (r) { Object.keys(r.fields).forEach(function (h) { splitUrls_(r.fields[h]).forEach(function (u) { known.push(snsKey_(u)); }); }); });
  var pk = proof ? snsKey_(proof) : '', match = !!pk && pk.indexOf('/') > 0 && known.some(function (k) { return k === pk; }); // 只比帳號（網域＋帳號），單純網域不算
  var name = detail.dbRows.length ? detail.dbRows[0].fields[DB_NAME_HEADER] : (detail.history.length ? detail.history[detail.history.length - 1].name : '');
  var note = safeCell_(str_(b.note).slice(0, 300)) + (match ? '｜帳號相符，仍需確認貼文含驗證碼' : (proof ? '｜⚠ 貼文帳號不在資料庫內' : ''));
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var ex = findOpenClaim_(uid, id);
    if (ex) { // 已有待完成／待審核：更新同一列（不新增、不改申請時間與驗證碼）；送出後狀態一律為待審核
      code = ex.r[7] || code;
      if (!legacy || ex.status === '待完成') {
        sheet_(SH.CLAIM).getRange(ex.i + 2, 6, 1, 5).setValues([[CLAIM_METHODS[mk], safeCell_(proof), code, note, '待審核']]);
        sheet_(SH.CLAIM).getRange(ex.i + 2, 14).setValue(now_());
        bumpVersion_();
      }
      return { status: '待審核', code: code, method: (!legacy || ex.status === '待完成') ? mk : claimMethodKey_(ex.r[5]), updated: !legacy || ex.status === '待完成' };
    }
    sheet_(SH.CLAIM).appendRow([newId_('CL'), now_(), id, safeCell_(name), uid, CLAIM_METHODS[mk], safeCell_(proof), code, note, '待審核', '', '', 'owner', now_()]);
    bumpVersion_();
  } finally { lock.releaseLock(); }
  return { status: '待審核', code: code, method: mk };
}
/** 認領驗證只接受「單一貼文」網址（個人頁、首頁不算）。 */
var POST_URL_RES = [
  /^https?:\/\/(www\.|mobile\.)?(x|twitter)\.com\/[A-Za-z0-9_]{1,20}\/status(es)?\/\d{5,}/i,
  /^https?:\/\/(www\.|m\.|web\.)?facebook\.com\/[^\/?#]+\/(posts|videos|photos)\/[^\/?#]+/i,
  /^https?:\/\/(www\.|m\.|web\.)?facebook\.com\/(permalink|story)\.php\?(?=.*story_fbid=)/i,
  /^https?:\/\/(www\.)?instagram\.com\/(p|reel)\/[A-Za-z0-9_-]{5,}/i,
  /^https?:\/\/(www\.)?plurk\.com\/p\/[a-z0-9]{4,}/i,
  /^https?:\/\/bsky\.app\/profile\/[^\/]+\/post\/[a-z0-9]{5,}/i,
  /^https?:\/\/(www\.)?threads\.(net|com)\/@[^\/]+\/post\/[A-Za-z0-9_-]{5,}/i
];
function isPostUrl_(u) { return POST_URL_RES.some(function (re) { return re.test(str_(u)); }); }
function pathHead_(u) { var m = String(u).match(/^https?:\/\/[^\/]+\/(@?[A-Za-z0-9_.\-]+)/); return m ? '/' + m[1].toLowerCase() : ''; }
/** 比對用的帳號鍵：同一服務的別名網域視為相同（twitter.com＝x.com、fb.com＝facebook.com、pixiv.me 不變）。 */
var HOST_ALIAS = { 'twitter.com': 'x.com', 'mobile.twitter.com': 'x.com', 'fxtwitter.com': 'x.com', 'vxtwitter.com': 'x.com', 'fb.com': 'facebook.com', 'web.facebook.com': 'facebook.com', 'instagr.am': 'instagram.com' };
var NON_ACCOUNT_SEG = ['p', 'reel', 'reels', 'share', 'watch', 'groups', 'events', 'hashtag', 'search', 'home', 'i', 'intent', 'explore', 'stories', 'photo.php', 'story.php', 'permalink.php', 'profile.php', 'people', 'profile', 'channel', 'c', 'user', 'artworks', 'users', 'en', 'ja'];
/** 帳號比對鍵：服務別名統一（twitter.com＝x.com），並辨識各平台的帳號位置（bsky /profile/帳號、FB profile.php?id=、YouTube /channel/ID、pixiv /users/ID）。不是帳號的網址（例如 IG /p/）回傳只有網域，不會被當成同一帳號。 */
function snsKey_(u) {
  var h = hostOf_(u); if (!h) return ''; h = HOST_ALIAS[h] || h;
  var path = str_(u).replace(/^https?:\/\/[^\/?#]+/i, ''), segs = path.split(/[?#]/)[0].split('/').filter(Boolean), m;
  if (h === 'facebook.com' && (m = path.match(/[?&]id=(\d{5,})/))) return h + '/id:' + m[1];
  if (h === 'facebook.com' && segs[0] === 'people' && segs[2] && /^\d{5,}$/.test(segs[2])) return h + '/id:' + segs[2];
  if (h === 'bsky.app' && segs[0] === 'profile' && segs[1]) return h + '/' + segs[1].toLowerCase();
  if (/(^|\.)youtube\.com$/.test(h) && (segs[0] === 'channel' || segs[0] === 'c' || segs[0] === 'user') && segs[1]) return 'youtube.com/' + segs[0] + ':' + segs[1].toLowerCase();
  if (h === 'pixiv.net' && (m = path.match(/\/users\/(\d+)/))) return h + '/users:' + m[1];
  var first = (segs[0] || '').toLowerCase(); if (!first || NON_ACCOUNT_SEG.indexOf(first) >= 0 || !/^@?[a-z0-9_.\-]+$/.test(first)) return h;
  return h + '/' + first;
}

/** 準備主資料修改：找出資料列（或新列模式）、逐欄驗證、Safe Browsing。攤主申請與站長直接修改共用同一套檢查。 */
function prepareDbEdit_(id, rowName, changes, who) {
  var db = readDb_(), rowIdx = -1, key = str_(rowName), newRow = false, row;
  db.rows.forEach(function (r, i) { if (r[db.idc] === id && (rowIdx < 0 || r[db.nc] === key)) rowIdx = i; });
  if (rowIdx >= 0) row = db.rows[rowIdx];
  else {
    // 只出現在「場次出展紀錄」、主資料庫還沒有列的攤主：核准後才新增一列（攤位名稱＝最近一屆攤名，攤主ID＝此攤主）
    var hist = ownerDetail_(id, true).history; if (!hist.length) throw new Error('找不到此攤主的任何資料');
    key = str_(hist[hist.length - 1].name).trim(); if (!key) throw new Error('找不到此攤主的攤位名稱');
    newRow = true; row = db.hdr.map(function () { return ''; }); row[db.nc] = key; row[db.idc] = id;
  }
  changes = changes || {}; var urls = [], fields = Object.keys(changes); if (fields.length > 30) throw new Error('一次最多修改 30 欄');
  var prepared = fields.map(function (f) {
    f = exactField_(f, DB_EDITABLE, '此欄不可修改：');
    var ci = db.hm[normHeader_(f)], old = ci === undefined ? '' : row[ci], vf = validateField_(f, changes[f], old);
    if (!vf.ok) throw new Error(f + '：' + vf.block); if (sameVal_(f, vf.value, old)) return null;
    splitUrls_(vf.value).forEach(function (u) { urls.push(u); }); return { f: f, old: old, vf: vf };
  }).filter(Boolean);
  var sb = safeBrowsing_(urls), sbNote = sb.checked ? (sb.bad.length ? '⛔ Safe Browsing：' + sb.bad.join('、') : 'Safe Browsing OK') : 'Safe Browsing 未檢查';
  if (sb.bad.length) { alert_('Safe Browsing 攔截', who + ' 對 ' + id + ' 提交危險連結：' + sb.bad.join('\n')); throw new Error('連結被判定為危險網站，已拒絕'); }
  return { db: db, row: row, key: row[db.nc], newRow: newRow, prepared: prepared, sbNote: sbNote };
}
/** 主資料修改：每欄一列寫入「修改申請」，一律待審核。 */
function submitEdit_(uid, me, b) {
  var id = str_(b.ownerId); if (me.owned.indexOf(id) < 0) throw new Error('尚未核准管理此攤主');
  if (ownerSuspended_(id)) throw new Error('此攤主目前鎖定中，請聯絡站長');
  var P = prepareDbEdit_(id, b.rowName, b.changes, uid), prepared = P.prepared, out = [], batch = newId_('B');
  if (!prepared.length) return { queued: 0 };
  var extra = prepared.length > 8 ? 10 : 0, sh = sheet_(SH.EDIT), maxRisk = 0;
  prepared.forEach(function (p) {
    var risk = Math.min(100, p.vf.risk + extra), notes = p.vf.notes.concat([P.sbNote]).concat(P.newRow ? ['新增主資料列'] : []); maxRisk = Math.max(maxRisk, risk);
    sh.appendRow([newId_('ED'), now_(), '主資料修改', id, SH.DB, safeCell_(P.key), p.f, safeCell_(p.old), safeCell_(p.vf.value), uid, risk, notes.join('｜'), '待審核', '', '', '', '', '', batch]);
    out.push(p.f);
  });
  var sens = prepared.some(function (p) { return p.vf.sensitive; });
  if (maxRisk >= 50 || sens) alert_('可疑修改待審核', uid + ' 對 ' + id + '（' + P.key + '）提交 ' + out.length + ' 欄修改，最高風險 ' + maxRisk + (sens ? '，含身分欄位變更（需二次驗證）' : '') + '\n欄位：' + out.join('、'));
  return { queued: out.length, batch: batch, newRow: P.newRow, rowName: P.key };
}

/** 場次整理表填寫：依設定 queue（預設）或 live。 */
function submitEventFill_(uid, me, b) {
  var id = str_(b.ownerId), code = str_(b.event), ev = findEvent_(code);
  if (!ev) throw new Error('此場次未開放填寫'); if (me.owned.indexOf(id) < 0) throw new Error('尚未核准管理此攤主');
  if (ownerSuspended_(id)) throw new Error('此攤主目前鎖定中，請聯絡站長');
  var lg = readLog_(), C = lg.C, names = lg.rows.filter(function (r) { return r[C.ev] === code && r[C.id] === id; }).map(function (r) { return r[C.name]; });
  var booth = str_(b.booth); if (names.indexOf(booth) < 0) throw new Error('此攤位不屬於你管理的攤主');
  var E = readEvent_(ev), loc = locateEventRow_(E, booth, str_(b.boothNo)); if (loc.error) throw new Error(loc.error);
  var row = E.rows[loc.index], changes = b.changes || {}, fields = Object.keys(changes), urls = [], batch = newId_('B');
  if (fields.length > 40) throw new Error('一次最多 40 欄');
  var prepared = fields.map(function (f) {
    f = exactField_(f, EVENT_EDITABLE, '此欄不可由攤主填寫：'); // 欄名必須完全相同；之後一律用正式欄名驗證
    var ci = E.hm[normHeader_(f)]; if (ci === undefined || isLockedHeader_(E.hdr[ci], false)) throw new Error('此欄不可由攤主填寫：' + f);
    var old = row[ci], vf = validateField_(f, changes[f], old); if (!vf.ok) throw new Error(f + '：' + vf.block);
    if (f === '縮圖[請備註]' && vf.value) { var fid = driveId_(vf.value), st = fid ? thumbStatus_(fid) : 'BAD_LINK'; if (st !== 'PUBLIC') throw new Error('縮圖連結無法公開檢視（' + st + '），請將共用設定改為「知道連結的任何人」'); }
    if (sameVal_(f, vf.value, old)) return null; splitUrls_(vf.value).forEach(function (u) { urls.push(u); });
    return { f: f, ci: ci, old: old, vf: vf };
  }).filter(Boolean);
  if (!prepared.length) return { queued: 0, applied: 0 };
  var sb = safeBrowsing_(urls); if (sb.bad.length) { alert_('Safe Browsing 攔截', uid + ' 對 ' + code + '/' + booth + '：' + sb.bad.join('\n')); throw new Error('連結被判定為危險網站，已拒絕'); }
  var sbNote = sb.checked ? 'Safe Browsing OK' : 'Safe Browsing 未檢查', live = fillMode_() === 'live', sh = sheet_(SH.EDIT), applied = 0, queued = 0, maxRisk = 0;
  prepared.forEach(function (p) {
    var risk = p.vf.risk, notes = p.vf.notes.concat([sbNote]), canLive = live && risk < 30 && !p.vf.sensitive, status = '待審核', where = '', before = '', at = '';
    maxRisk = Math.max(maxRisk, risk);
    if (canLive) { var r = applyEventCell_(ev, booth, str_(b.boothNo), p.f, p.vf.value, p.old); if (r.ok) { status = '已套用'; where = r.where; before = r.before; at = now_(); applied++; } else { status = '需人工'; notes.push(r.error); } }
    else queued++;
    sh.appendRow([newId_('EF'), now_(), '場次填寫', id, code, safeCell_(booth + (b.boothNo ? '｜' + b.boothNo : '')), p.f, safeCell_(p.old), safeCell_(p.vf.value), uid, risk, notes.join('｜'), status, canLive ? now_() : '', canLive ? '即時制自動套用' : '', where, safeCell_(before), at, batch]);
  });
  if (applied) bumpVersion_();
  if (maxRisk >= 50) alert_('可疑場次填寫', uid + ' 對 ' + code + '/' + booth + ' 提交修改，最高風險 ' + maxRisk);
  return { queued: queued, applied: applied, mode: live ? 'live' : 'queue', batch: batch };
}
/** 在場次整理表中找到攤位所在列：攤位名稱完全相同（去頭尾空白），若有多列再以攤位編號（第一天/第二天/第三天）區分。 */
function locateEventRow_(E, booth, boothNo) {
  var target = str_(booth).trim(), hits = [];
  E.rows.forEach(function (r, i) { if (str_(r[0]).trim() === target) hits.push(i); });
  if (!hits.length) { var nn = normName_(target); E.rows.forEach(function (r, i) { if (normName_(r[0]) === nn) hits.push(i); }); }
  if (hits.length > 1 && boothNo) { var bn = str_(boothNo).replace(/\s/g, ''); hits = hits.filter(function (i) { return (evCell_(E, E.rows[i], '第一天') + ',' + evCell_(E, E.rows[i], '第二天') + ',' + evCell_(E, E.rows[i], '第三天')).replace(/\s/g, '').split(',').indexOf(bn) >= 0; }); }
  if (hits.length === 1) return { index: hits[0], row: hits[0] + 2 };
  return { error: hits.length ? '整理表中有多列同名攤位，需站長處理' : '整理表中找不到此攤位：' + target };
}
/** 寫入場次整理表的一格；寫入前確認目前值仍等於申請時的舊值（避免覆蓋站長同時間的修改）。 */
function applyEventCell_(ev, booth, boothNo, field, value, expectOld) {
  var E = readEvent_(ev), loc = locateEventRow_(E, booth, boothNo); if (loc.error) return { ok: false, error: loc.error };
  if (EVENT_EDITABLE.indexOf(field) < 0) return { ok: false, error: '欄位不可寫入：' + field };
  var ci = E.hm[normHeader_(field)]; if (ci === undefined || isLockedHeader_(E.hdr[ci], false)) return { ok: false, error: '欄位不可寫入：' + field };
  var cur = str_(E.rows[loc.index][ci]);
  // 2026-12-25：站長核准時，目前值已等於要寫入的新值 → 直接視為已套用；不同 → 依站長決定寫入（套用前值記錄實際目前值，可復原）。
  if (expectOld !== null && expectOld !== undefined && cur.trim() !== str_(expectOld).trim() && !sameApplied_(field, cur, value) && !arguments[6]) return { ok: false, error: '整理表此格已被他人修改（目前值不同），請人工確認' };
  var rg = E.sheet.getRange(loc.row, ci + 1); rg.setValue(safeCell_(value));
  CacheService.getScriptCache().remove('ev:' + ev.code + '@' + version_());
  return { ok: true, where: ev.code + '!' + colLetter_(ci) + loc.row, before: cur };
}

/* ---------- 寄攤：寫入整理表（核准後或站長直接寫） ---------- */
function collectOwnerEventFields_(ownerId, name) {
  var out = {}, db = readDbC_();
  if (name) out['攤位名稱'] = str_(name).trim();
  db.rows.forEach(function (r) {
    if (r[db.idc] !== ownerId) return;
    db.hdr.forEach(function (h, i) {
      if (!h || h === DB_ID_HEADER) return;
      var v = str_(r[i]).trim(); if (!v) return;
      if (h === DB_NAME_HEADER) { if (!out['攤位名稱']) out['攤位名稱'] = v; return; }
      if (EVENT_EDITABLE.indexOf(h) >= 0 || h === '筆名' || h === '創作者類型') { if (!out[h]) out[h] = v; }
    });
  });
  return out;
}
function findOwnerEventLoc_(E, ev, ownerId, nameHint) {
  var lg = readLogC_(), C = lg.C, names = [], seen = {};
  lg.rows.forEach(function (r) {
    if (r[C.ev] === ev.code && r[C.id] === ownerId && r[C.name]) {
      var n = str_(r[C.name]).trim(); if (n && !seen[n]) { seen[n] = 1; names.push(n); }
    }
  });
  if (nameHint && !seen[str_(nameHint).trim()]) names.push(str_(nameHint).trim());
  var i, loc;
  for (i = 0; i < names.length; i++) { loc = locateEventRow_(E, names[i], ''); if (!loc.error) return loc; }
  return { error: names.length ? '整理表中找不到此攤位：' + names[0] : 'no-row' };
}
function readDaysMap_(raw, nDays, allowEmpty) {
  var days = raw || {}, out = {}, i, no, key;
  for (i = 1; i <= nDays; i++) {
    key = String(i);
    no = days[key] !== undefined ? days[key] : days[i];
    if (no === undefined || no === null || str_(no).trim() === '') continue;
    no = validConsignNo_(no);
    if (!no) throw new Error(dayHeader_(i) + '的攤位號格式不正確');
    out[key] = no;
  }
  if (!allowEmpty && !Object.keys(out).length) throw new Error('請至少勾選一天並填寫寄攤攤位號');
  return out;
}
function proofNotes_(proof, extra) {
  proof = proof || {};
  var parts = extra ? extra.slice() : [];
  if (str_(proof.host).trim()) parts.push('接待攤：' + str_(proof.host).trim().slice(0, 80));
  if (str_(proof.link).trim()) parts.push('證明：' + str_(proof.link).trim().slice(0, 300));
  if (str_(proof.note).trim()) parts.push('說明：' + str_(proof.note).trim().slice(0, 500));
  return parts;
}
function validateProof_(proof, required) {
  proof = proof || {};
  var host = str_(proof.host).trim().slice(0, 80), link = str_(proof.link).trim().slice(0, 300), note = str_(proof.note).trim().slice(0, 500);
  if (link) {
    var vf = validateField_('其他連結', link, '');
    if (!vf.ok) throw new Error('證明連結：' + vf.block);
    link = vf.value;
    var sb = safeBrowsing_([link]); if (sb.bad.length) throw new Error('證明連結被判定為危險網站，已拒絕');
  }
  if (required && (!host || (!link && !note))) throw new Error('請填接待攤名／攤主，並提供證明連結或說明');
  return { host: host, link: link, note: note };
}
function snapshotDays_(E, loc, nDays) {
  var out = {}, i, r = loc && loc.index >= 0 ? E.rows[loc.index] : null;
  for (i = 1; i <= nDays; i++) out[String(i)] = r ? evCell_(E, r, dayHeader_(i)) : '';
  return out;
}
function writeEventDay_(ev, E, loc, dayN, value) {
  var ci = evCol_(E, dayHeader_(dayN)); if (ci < 0) return { ok: false, error: '整理表沒有「' + dayHeader_(dayN) + '」欄' };
  var cur = str_(E.rows[loc.index][ci]);
  E.sheet.getRange(loc.row, ci + 1).setValue(safeCell_(value));
  E.rows[loc.index][ci] = value;
  return { ok: true, where: ev.code + '!' + colLetter_(ci) + loc.row, before: cur };
}
function appendConsignRow_(E, ev, name, dayMap, fields, nDays) {
  var row = E.hdr.map(function () { return ''; }), h, ci, i, key;
  row[0] = safeCell_(name);
  Object.keys(fields || {}).forEach(function (h0) {
    h = h0; if (h === '攤位名稱') return;
    var v = str_(fields[h]).trim(); if (!v) return;
    ci = evCol_(E, h); if (ci >= 0) row[ci] = safeCell_(v);
  });
  for (i = 1; i <= nDays; i++) {
    key = String(i);
    if (!dayMap[key]) continue;
    ci = evCol_(E, dayHeader_(i));
    if (ci >= 0) row[ci] = safeCell_(formatConsignCell_('', dayMap[key]));
  }
  E.sheet.appendRow(row);
  return E.sheet.getLastRow();
}
function upsertConsignLog_(ev, ownerId, name, boothLine) {
  var lg = readLog_(), C = lg.C, hit = -1;
  if (C.ev === undefined || C.id === undefined || C.booth === undefined) return;
  lg.rows.forEach(function (r, i) { if (r[C.ev] === ev.code && r[C.id] === ownerId) hit = i; });
  if (hit >= 0) { lg.sheet.getRange(hit + 2, C.booth + 1).setValue(safeCell_(boothLine)); return; }
  var row = lg.hdr.map(function () { return ''; });
  if (C.rid !== undefined) row[C.rid] = newId_('E');
  row[C.ev] = ev.code;
  if (C.evn !== undefined) row[C.evn] = ev.name || ev.code;
  if (C.date !== undefined) row[C.date] = ev.start || '';
  if (C.name !== undefined) row[C.name] = name;
  row[C.booth] = safeCell_(boothLine);
  row[C.id] = ownerId;
  if (C.how !== undefined) row[C.how] = '寄攤';
  if (C.conf !== undefined) row[C.conf] = 'medium';
  if (C.src !== undefined) row[C.src] = '寄攤申請';
  lg.sheet.appendRow(row);
}
function applyConsignPayload_(ev, payload, isCancel) {
  var E = readEvent_(ev), nDays = eventDaysOf_(ev, E), name = str_(payload.name || '').trim();
  var ownerId = str_(payload.ownerId), loc = findOwnerEventLoc_(E, ev, ownerId, name);
  var i, key, cur, next, wheres = [], firstWhere = '', firstBefore = '', cells = [];
  var appended = false, newRow;
  if (loc.error) {
    if (isCancel) return { ok: false, error: '整理表中找不到此攤位，無法取消寄攤' };
    if (!name) return { ok: false, error: '找不到攤名，無法新增寄攤列' };
    var fields = payload.fields && typeof payload.fields === 'object' ? payload.fields : collectOwnerEventFields_(ownerId, name);
    if (!fields['攤位名稱']) fields['攤位名稱'] = name;
    newRow = appendConsignRow_(E, ev, fields['攤位名稱'] || name, payload.days || {}, fields, nDays);
    appended = true;
    E = readEvent_(ev);
    loc = { index: newRow - 2, row: newRow };
    firstWhere = ev.code + '!A' + newRow;
  } else {
    for (i = 1; i <= nDays; i++) {
      key = String(i);
      if (isCancel) {
        if (payload.days && Object.keys(payload.days).length && payload.days[key] === undefined) continue;
        cur = evCell_(E, E.rows[loc.index], dayHeader_(i));
        next = clearConsignCell_(cur);
        if (next === cur) continue;
      } else {
        if (!(payload.days && payload.days[key])) continue;
        cur = evCell_(E, E.rows[loc.index], dayHeader_(i));
        next = mergeConsignIntoCell_(cur, payload.days[key]);
        if (next === cur) continue;
      }
      var wr = writeEventDay_(ev, E, loc, i, next);
      if (!wr.ok) return wr;
      wheres.push(wr.where);
      if (!firstWhere) { firstWhere = wr.where; firstBefore = wr.before; }
    }
  }
  E = readEvent_(ev);
  for (i = 1; i <= nDays; i++) cells.push(evCell_(E, E.rows[loc.index], dayHeader_(i)));
  upsertConsignLog_(ev, ownerId, name || str_(E.rows[loc.index][0]), consignLogBooth_(cells, nDays));
  try { CacheService.getScriptCache().remove('ev:' + ev.code + '@' + version_()); } catch (e) { }
  bumpVersion_();
  return { ok: true, where: firstWhere || (ev.code + '!A' + loc.row), before: firstBefore, appended: appended, cells: cells, row: loc.row };
}
function applyConsignEdit_(r, isCancel) {
  var ev = findEvent_(str_(r.target)); if (!ev) return { ok: false, error: '場次已不在整理中清單' };
  var payload;
  try { payload = JSON.parse(isCancel ? (str_(r.val) || str_(r.old)) : str_(r.val)); } catch (e) { return { ok: false, error: '寄攤資料無法解析' }; }
  if (!payload.ownerId) payload.ownerId = str_(r.owner);
  if (!payload.name) payload.name = str_(r.key).split('｜')[0];
  return applyConsignPayload_(ev, payload, isCancel);
}
function revertConsign_(n, r, crossFile) {
  if (!crossFile) return { ok: false, error: '跨檔案，請用選單復原' };
  var ev = findEvent_(str_(r.target)); if (!ev) { setEdit_(n, { status: '需人工', revNote: str_(r.revNote) + '｜場次已不在清單' }); return { ok: false, error: '場次已不在整理中清單' }; }
  var oldP;
  try { oldP = JSON.parse(str_(r.old) || '{}'); } catch (e) { oldP = {}; }
  var E = readEvent_(ev), nDays = eventDaysOf_(ev, E), loc = findOwnerEventLoc_(E, ev, str_(r.owner), str_(r.key).split('｜')[0]);
  if (loc.error) { setEdit_(n, { status: '需人工', revNote: str_(r.revNote) + '｜找不到列' }); return { ok: false, error: loc.error }; }
  var snap = oldP.cells || oldP, i, key, cur, want, wr;
  for (i = 1; i <= nDays; i++) {
    key = String(i);
    want = snap[key] !== undefined ? str_(snap[key]) : evCell_(E, E.rows[loc.index], dayHeader_(i));
    cur = evCell_(E, E.rows[loc.index], dayHeader_(i));
    if (cur === want) continue;
    wr = writeEventDay_(ev, E, loc, i, want);
    if (!wr.ok) { setEdit_(n, { status: '需人工', revNote: str_(r.revNote) + '｜' + wr.error }); return wr; }
  }
  setEdit_(n, { status: '已復原', revNote: str_(r.revNote) + '｜' + now_() + ' 已復原' }); bumpVersion_();
  try { CacheService.getScriptCache().remove('ev:' + ev.code + '@' + version_()); } catch (e2) { }
  return { ok: true };
}
function pendingConsign_(ownerId, code, isCancel) {
  var typ = isCancel ? '寄攤取消' : '寄攤', found = false;
  rowsFromFirst_(sheet_(SH.EDIT), 19, 13, function (s0) { return OPEN_ST.indexOf(s0) >= 0; }).rows.forEach(function (r) {
    if (OPEN_ST.indexOf(r[12]) >= 0 && r[2] === typ && r[3] === ownerId && r[4] === code) found = true;
  });
  return found;
}
function ownerDisplayName_(ownerId) {
  var idx = cached_('index', CACHE_TTL, buildIndex_), i;
  for (i = 0; i < idx.owners.length; i++) if (idx.owners[i][0] === ownerId) return idx.owners[i][1] || ownerId;
  var db = readDbC_();
  for (i = 0; i < db.rows.length; i++) if (db.rows[i][db.idc] === ownerId) return str_(db.rows[i][db.nc]) || ownerId;
  var lg = readLogC_(), C = lg.C, best = '';
  lg.rows.forEach(function (r) { if (r[C.id] === ownerId && r[C.name]) best = r[C.name]; });
  return best || ownerId;
}
function consignHint_(b) {
  var code = str_(b.event), ev = findEvent_(code); if (!ev) throw new Error('此場次未開放填寫');
  var no = validConsignNo_(b.boothNo || b.number || ''); if (!no) return { matches: [] };
  var E = readEvent_(ev), nDays = eventDaysOf_(ev, E), matches = [], i, d, cell, p, parts, k;
  for (i = 0; i < E.rows.length; i++) {
    var name = str_(E.rows[i][0]).trim(); if (!name) continue;
    for (d = 1; d <= nDays; d++) {
      cell = evCell_(E, E.rows[i], dayHeader_(d)); if (!cell) continue;
      p = parseConsignCell_(cell);
      parts = p.own ? p.own.split(',') : [];
      for (k = 0; k < parts.length; k++) if (validConsignNo_(parts[k]) === no) matches.push({ name: name, day: d, role: 'own' });
      if (p.consign && validConsignNo_(p.consign) === no) matches.push({ name: name, day: d, role: 'consign' });
    }
  }
  return { number: no, matches: matches };
}
function submitConsign_(uid, me, b) {
  var id = str_(b.ownerId), code = str_(b.event), ev = findEvent_(code);
  if (!ev) throw new Error('此場次未開放填寫');
  if (me.owned.indexOf(id) < 0) throw new Error('尚未核准管理此攤主');
  if (ownerSuspended_(id)) throw new Error('此攤主目前鎖定中，請聯絡站長');
  var isCancel = !!b.cancel;
  if (pendingConsign_(id, code, isCancel)) throw new Error(isCancel ? '你已有一筆本場取消寄攤申請待審核' : '你已有一筆本場寄攤申請待審核');
  var E = readEvent_(ev), nDays = eventDaysOf_(ev, E), name = ownerDisplayName_(id);
  var days = readDaysMap_(b.days, nDays, isCancel);
  if (isCancel && !Object.keys(days).length) { var j; days = {}; for (j = 1; j <= nDays; j++) days[String(j)] = '1'; }
  var loc = findOwnerEventLoc_(E, ev, id, name);
  var haveRow = !loc.error;
  if (isCancel && !haveRow) throw new Error('整理表中找不到此攤位，無法取消寄攤');
  if (!isCancel) validateProof_(b.proof, true);
  var oldCells = snapshotDays_(E, haveRow ? loc : null, nDays);
  var payload = { ownerId: id, name: haveRow ? str_(E.rows[loc.index][0]).trim() : name, days: isCancel ? days : days, fields: haveRow ? {} : collectOwnerEventFields_(id, name), cells: oldCells, proof: isCancel ? {} : validateProof_(b.proof, true), append: !haveRow && !isCancel };
  var typ = isCancel ? '寄攤取消' : '寄攤', batch = newId_('B');
  var notes = proofNotes_(payload.proof, isCancel ? ['攤主申請取消寄攤'] : (payload.append ? ['本場尚無自己的攤，核准後加在列表最下面'] : ['本場已有攤位，核准後加寄攤天數']));
  sheet_(SH.EDIT).appendRow([newId_('CS'), now_(), typ, id, code, safeCell_(payload.name), typ, safeCell_(JSON.stringify(oldCells)), safeCell_(JSON.stringify(payload)), uid, 0, notes.join('｜'), '待審核', '', '', '', '', '', batch]);
  return { queued: 1, batch: batch, append: payload.append, cancel: isCancel };
}
function adminConsign_(ctx, b) {
  var id = str_(b.ownerId); if (!/^C\d{5,}$/.test(id)) throw new Error('攤主ID 格式錯誤');
  var code = str_(b.event), ev = findEvent_(code); if (!ev) throw new Error('此場次不在整理中清單');
  if (ownerSuspended_(id)) throw new Error('此攤主目前鎖定中');
  var isCancel = !!b.cancel;
  var E = readEvent_(ev), nDays = eventDaysOf_(ev, E), name = str_(b.name).trim() || ownerDisplayName_(id);
  var days = readDaysMap_(b.days, nDays, isCancel);
  if (isCancel && !Object.keys(days).length) { var j; days = {}; for (j = 1; j <= nDays; j++) days[String(j)] = '1'; }
  var loc = findOwnerEventLoc_(E, ev, id, name);
  var haveRow = !loc.error;
  if (isCancel && !haveRow) throw new Error('整理表中找不到此攤位，無法取消寄攤');
  var oldCells = snapshotDays_(E, haveRow ? loc : null, nDays);
  var payload = { ownerId: id, name: haveRow ? str_(E.rows[loc.index][0]).trim() : name, days: days, fields: haveRow ? {} : collectOwnerEventFields_(id, name), cells: oldCells, proof: validateProof_(b.proof || {}, false), append: !haveRow && !isCancel };
  var typ = isCancel ? '寄攤取消' : '寄攤', batch = newId_('B'), sh = sheet_(SH.EDIT);
  var notes = proofNotes_(payload.proof, ['站長直接' + (isCancel ? '取消寄攤' : '寫入')]).concat(payload.append ? ['本場尚無自己的攤，加在列表最下面'] : []);
  var res = applyConsignPayload_(ev, payload, isCancel);
  if (!res.ok) throw new Error(res.error || '寫入失敗');
  sh.appendRow([newId_('AC'), now_(), typ, id, code, safeCell_(payload.name), typ, safeCell_(JSON.stringify(oldCells)), safeCell_(JSON.stringify(payload)), ctx.uid, 0, notes.join('｜'), '已套用', now_(), '站長直接修改 by 站長 ' + ctx.admin.label, res.where || '', safeCell_(JSON.stringify(oldCells)), now_(), batch]);
  alog_(ctx.uid, isCancel ? '直接取消寄攤' : '直接新增寄攤', id + ' ' + payload.name, typ, JSON.stringify(oldCells), JSON.stringify(payload.days), res.where || '', batch, '', payload.append ? '新列加在最下面' : '');
  return { applied: 1, queued: 0, waiting: 0, failed: [], append: res.appended, row: res.row, cells: res.cells, where: res.where, batch: batch };
}

function submitReport_(uid, b) {
  var a = str_(b.a); if (!/^C\d{5,}$/.test(a)) throw new Error('攤主ID 格式錯誤');
  if (b.kind === 'splitOwner') { // p8：回報「這個攤主其實是不同人」，附上分組（以攤名為單位）
    var mm = mergeMap_(); a = resolveId_(a, mm);
    var P = ownerParts_(a, readDbC_(), readLogC_()), G = splitGroups_(P, b.groups);
    var pend = false; rowsFromFirst_(sheet_(SH.EDIT), 19, 13, function (s0) { return s0 === '待審核'; }).rows.forEach(function (r) { if (r[12] === '待審核' && r[2] === '關聯回報' && r[3] === a && r[6] === '應拆分' && r[9] === uid) pend = true; });
    if (pend) throw new Error('你已經送出過這位攤主的拆分申請，請等站長處理');
    var disp = G.groups.map(function (g) { return g.map(function (k) { return P.disp[k]; }); });
    sheet_(SH.EDIT).appendRow([newId_('RP'), now_(), '關聯回報', a, '關聯', 'SPLIT', '應拆分', safeCell_(JSON.stringify(disp)), safeCell_(str_(b.note).slice(0, 300)), uid, 0, '', '待審核', '', '', '', '', '', '']);
    return { queued: 1 };
  }
  var c = str_(b.b); if (!/^C\d{5,}$/.test(c)) throw new Error('攤主ID 格式錯誤');
  sheet_(SH.EDIT).appendRow([newId_('RP'), now_(), '關聯回報', a, '關聯', c, b.kind === 'split' ? '應拆開' : '應合併', '', safeCell_(str_(b.note).slice(0, 300)), uid, 0, '', '待審核', '', '', '', '', '', '']);
  return { queued: 1 };
}
/** 使用者自行刪除：撤銷其所有認領，並把所有列的申請者代號改為「（已刪除）」。只改動相關儲存格。 */
function withdraw_(uid) {
  var n = 0;
  [[SH.CLAIM, 5, 10], [SH.EDIT, 10, 13]].forEach(function (t) {
    var sh = sheet_(t[0]), last = sh.getLastRow(); if (last < 2) return;
    var who = sh.getRange(2, t[1], last - 1, 1).getValues(), st = sh.getRange(2, t[2], last - 1, 1).getValues();
    for (var i = 0; i < who.length; i++) {
      if (who[i][0] !== uid) continue; n++;
      sh.getRange(i + 2, t[1]).setValue('（已刪除）');
      if (t[0] === SH.CLAIM && st[i][0] !== '停權') sh.getRange(i + 2, t[2]).setValue('撤銷');
      if (t[0] === SH.EDIT && st[i][0] === '待審核') sh.getRange(i + 2, t[2]).setValue('拒絕');
    }
  });
  bumpVersion_(); return n;
}

/** 攤主主頁縮圖（非特定場次）：寫入「場次出展紀錄」中該攤主最新一筆的縮圖檔案ID。必須已公開。 */
function submitThumb_(uid, me, b) {
  var id = str_(b.ownerId); if (me.owned.indexOf(id) < 0) throw new Error('尚未核准管理此攤主');
  if (ownerSuspended_(id)) throw new Error('此攤主目前鎖定中，請聯絡站長');
  if (b.event && findEvent_(b.event)) { var ch = {}; ch['縮圖[請備註]'] = b.url; return submitEventFill_(uid, me, { ownerId: id, event: b.event, booth: b.booth, boothNo: b.boothNo, changes: ch }); }
  var fid = driveId_(b.url); if (!fid) throw new Error('看不懂這個連結，請貼上 Google 雲端硬碟的分享連結');
  var st = thumbStatus_(fid); if (st !== 'PUBLIC') throw new Error('縮圖無法公開檢視（' + st + '）');
  var lg = readLog_(), C = lg.C, best = -1;
  lg.rows.forEach(function (r, i) { if (r[C.id] === id && (best < 0 || r[C.date] >= lg.rows[best][C.date])) best = i; });
  if (best < 0) throw new Error('此攤主沒有出展紀錄，無法設定縮圖');
  var r = lg.rows[best];
  sheet_(SH.EDIT).appendRow([newId_('TH'), now_(), '縮圖', id, SH.LOG, r[C.rid], '縮圖檔案ID', r[C.fid], fid, uid, r[C.fid] ? 15 : 0, (r[C.fid] ? '取代既有縮圖｜' : '') + 'Drive 公開檢查 OK', '待審核', '', '', '', '', '', newId_('B')]);
  return { queued: 1, fileId: fid };
}

/* ============================== 站長：套用／復原 ============================== */
var E_COL = { id: 1, at: 2, type: 3, owner: 4, target: 5, key: 6, field: 7, old: 8, val: 9, who: 10, risk: 11, notes: 12, status: 13, revAt: 14, revNote: 15, where: 16, before: 17, appliedAt: 18, batch: 19 };
function editRow_(n) { var v = sheet_(SH.EDIT).getRange(n, 1, 1, 19).getValues()[0]; var o = { n: n }; Object.keys(E_COL).forEach(function (k) { o[k] = v[E_COL[k] - 1]; }); return o; }
function setEdit_(n, obj) { var sh = sheet_(SH.EDIT); Object.keys(obj).forEach(function (k) { sh.getRange(n, E_COL[k]).setValue(k === 'before' || k === 'old' || k === 'val' ? safeCell_(obj[k]) : obj[k]); }); }
/** 套用一列「核准」的申請。crossFile=false 時（onEdit 簡易觸發）只處理同一檔案內的目標。 */
function applyRow_(n, crossFile) {
  var r = editRow_(n); if (r.status !== '核准') return { ok: false, error: '狀態不是核准' };
  // 2026-12-25：狀態已是「核准」代表站長已決定套用；身分欄位不再因審核備註沒有「二次驗證OK」而改判「需人工」，改為補記。
  if (/需二次驗證/.test(str_(r.notes)) && !/二次驗證OK/i.test(str_(r.revNote))) { r.revNote = str_(r.revNote) + '｜二次驗證OK（站長核准套用）'; setEdit_(n, { revNote: r.revNote }); }
  // 套用前再驗證一次（舊版或試算表手動新增的申請列也要符合目前規則）
  if (r.type === '主資料修改' || r.type === '場次填寫') {
    var allowF = r.type === '主資料修改' ? DB_EDITABLE : EVENT_EDITABLE, rv = allowF.indexOf(str_(r.field)) < 0 ? { ok: false, block: '不可修改的欄位：' + r.field } : validateField_(str_(r.field), str_(r.val), '');
    // 2026-12-25：站長已核准的值照站長決定寫入；格式與當初規則不同時只記錄在審核備註，不再改判「需人工」。
    if (!rv.ok && allowF.indexOf(str_(r.field)) >= 0) { r.revNote = str_(r.revNote) + '｜站長核准照原值寫入（格式提醒：' + rv.block + '）'; setEdit_(n, { revNote: r.revNote }); }
  }
  var res;
  if (r.type === '主資料修改') res = applyDbCell_(r.owner, str_(r.key), str_(r.field), str_(r.val), str_(r.old), /新增主資料列/.test(str_(r.notes)), true);
  else if (r.type === '縮圖') res = applyLogThumb_(str_(r.key), str_(r.val), str_(r.old), true);
  else if (r.type === '場次填寫') { if (!crossFile) return { ok: false, error: '跨檔案，請用選單套用' };
    var ev = findEvent_(str_(r.target)); if (!ev) res = { ok: false, error: '場次已不在整理中清單' };
    else { var kb = str_(r.key).split('｜'); res = applyEventCell_(ev, kb[0], kb[1] || '', str_(r.field), str_(r.val), str_(r.old), true); } }
  else if (r.type === '寄攤' || r.type === '寄攤取消') { if (!crossFile) return { ok: false, error: '跨檔案，請用選單套用' }; res = applyConsignEdit_(r, r.type === '寄攤取消'); }
  else if (r.type === '關聯回報') res = { ok: true, where: '（人工處理）', before: '' };
  else res = { ok: false, error: '未知類型' };
  if (res.ok) { var upd = { status: '已套用', where: res.where, before: res.before, appliedAt: now_(), revAt: r.revAt || now_() }; if (res.created) upd.revNote = str_(r.revNote) + '｜' + res.created; setEdit_(n, upd); bumpVersion_(); }
  else setEdit_(n, { status: '需人工', revNote: str_(r.revNote) + '｜' + res.error });
  return res;
}
/** 目前值是否已經等於要寫入的新值（忽略頭尾空白；複選欄位忽略順序）。 */
function sameApplied_(field, cur, value) { var a = str_(cur).trim(), b = str_(value).trim(); if (a === b) return true; try { return sameVal_(field, b, a) && (!MULTI_FIELDS[field] || multiNorm_(field, a).ok); } catch (e) { return false; } }
function applyDbCell_(ownerId, key, field, value, expectOld, allowNewRow, adminForce) {
  var db = readDb_(), ci = db.hm[normHeader_(field)]; if (ci === undefined || DB_EDITABLE.indexOf(field) < 0) return { ok: false, error: '欄位不可寫入' };
  var hits = [], own = []; db.rows.forEach(function (row, i) { if (row[db.idc] !== ownerId) return; own.push(i); if (str_(row[db.nc]).trim() === key.trim()) hits.push(i); });
  var created = '';
  if (!hits.length && allowNewRow) {
    if (own.length === 1) hits = own; // 同一批先套用了「攤位名稱」：用剛新增的那一列
    else if (!own.length) { // 主資料庫還沒有此攤主：新增一列（只寫攤位名稱與攤主ID）
      var nr = db.hdr.map(function () { return ''; }); nr[db.nc] = safeCell_(key); nr[db.idc] = ownerId; db.sheet.appendRow(nr);
      created = '（新增第 ' + db.sheet.getLastRow() + ' 列）'; db = readDb_(); db.rows.forEach(function (row, i) { if (row[db.idc] === ownerId) hits.push(i); });
    }
  }
  // 2026-12-25：站長核准時，攤位名稱已改而此攤主只有一列 → 用該列
  if (!hits.length && adminForce && own.length === 1 && field !== '攤位名稱') hits = own;
  if (hits.length !== 1) return { ok: false, error: hits.length ? '同名多列' : '找不到資料列（可能已改名或刪除）' };
  var cur = str_(db.rows[hits[0]][ci]);
  // 2026-12-25：站長核准時，目前值已等於新值（例如重複送出的申請已被另一筆套用）→ 視為已套用；不同 → 依站長決定寫入。
  if (cur.trim() !== str_(expectOld).trim() && !sameApplied_(field, cur, value) && !adminForce) return { ok: false, error: '目前值與申請時不同，請人工確認' };
  db.sheet.getRange(hits[0] + 2, ci + 1).setValue(safeCell_(value));
  return { ok: true, where: SH.DB + '!' + colLetter_(ci) + (hits[0] + 2), before: cur, created: created };
}
function applyLogThumb_(rid, fid, expectOld, adminForce) {
  var lg = readLog_(), C = lg.C, i = -1; lg.rows.forEach(function (r, k) { if (r[C.rid] === rid) i = k; }); if (i < 0) return { ok: false, error: '找不到出展紀錄' };
  var cur = str_(lg.rows[i][C.fid]); if (cur !== str_(expectOld) && cur !== str_(fid) && !adminForce) return { ok: false, error: '縮圖已被修改，請人工確認' };
  lg.sheet.getRange(i + 2, C.fid + 1).setValue(fid); lg.sheet.getRange(i + 2, C.ts + 1).setValue('公開');
  return { ok: true, where: SH.LOG + '!' + colLetter_(C.fid) + (i + 2), before: cur };
}
/** 復原一列「已套用」：只有目前值仍等於當初寫入的新值時才會還原，否則標示需人工。 */
function revertRow_(n, crossFile) {
  var r = editRow_(n); if (r.status !== '已套用' && r.status !== '復原') return { ok: false, error: '此列不是已套用' };
  if (r.type === '寄攤' || r.type === '寄攤取消') return revertConsign_(n, r, crossFile);
  var where = str_(r.where), m = where.match(/^(.+)!([A-Z]+)(\d+)$/); if (!m) { setEdit_(n, { status: '需人工', revNote: str_(r.revNote) + '｜無套用位置' }); return { ok: false }; }
  var tab = m[1], target;
  if (tab === SH.DB || tab === SH.LOG) target = sheet_(tab).getRange(m[2] + m[3]);
  else { if (!crossFile) return { ok: false, error: '跨檔案，請用選單復原' }; var ev = findEvent_(tab); if (!ev) return { ok: false, error: '場次不在清單' }; target = eventSheet_(ev).getRange(m[2] + m[3]); }
  var cur = str_(target.getDisplayValue()), want = str_(r.val);
  if (tab === SH.LOG && r.type === '縮圖') { target.setValue(str_(r.before)); target.offset(0, 1).setValue(r.before ? '公開' : ''); }
  else { if (cur.trim() !== want.trim()) { setEdit_(n, { status: '需人工', revNote: str_(r.revNote) + '｜復原失敗：此格之後又被修改過' }); return { ok: false }; } target.setValue(safeCell_(r.before)); }
  setEdit_(n, { status: '已復原', revNote: str_(r.revNote) + '｜' + now_() + ' 已復原' }); bumpVersion_(); return { ok: true };
}

/* ============================== 簡易觸發 ============================== */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('🗂 攤位資料庫網站')
    .addItem('🔍 審核待處理申請（連結預覽／差異）', 'menuReview')
    .addItem('✅ 套用所有「核准」的申請', 'menuApplyApproved')
    .addItem('↩️ 復原選取的修改申請列', 'menuRevertSelected')
    .addItem('⏪ 一鍵復原某攤主的近期修改…', 'menuRevertOwner')
    .addItem('⛔ 停權／恢復攤主或帳號…', 'menuSuspend')
    .addSeparator()
    .addItem('📥 匯入新場次攤位名單…', 'menuImport')
    .addItem('📤 場次整理表 → 併入新攤位資料庫…', 'menuMerge')
    .addItem('⚙️ 整理中場次設定…', 'menuEvents')
    .addItem('⚙️ 切換場次填寫模式（審核制／即時制）', 'menuToggleMode')
    .addSeparator()
    .addItem('🔄 清除網站快取', 'menuClearCache')
    .addItem('🧪 自我檢查（不寫入）', 'menuSelfTest')
    .addItem('🔑 初始化設定', 'menuSetup')
    .addSeparator()
    .addItem('🧱 初始化站長功能（建立分頁＋備份）', 'menuInitAdmin')
    .addItem('👑 新增站長帳號（輸入配對碼）…', 'menuAddAdmin')
    .addItem('👥 站長帳號清單／移除…', 'menuAdmins')
    .addToUi();
}
/** 簡易觸發 onEdit：①任何主資料修改→網站快取換版本（網站立即反映試算表變更）②在「修改申請」把狀態改成核准／復原時，同檔案內的目標立即套用。 */
function onEdit(e) {
  try {
    var sh = e.range.getSheet(), name = sh.getName();
    if (name === SH.DB || name === SH.LOG || name === SH.CLAIM) { bumpVersion_(); return; }
    if (name !== SH.EDIT || e.range.getColumn() > E_COL.status || e.range.getLastColumn() < E_COL.status) return;
    for (var row = e.range.getRow(); row <= e.range.getLastRow(); row++) {
      if (row < 2) continue; var st = str_(sh.getRange(row, E_COL.status).getValue()), target = str_(sh.getRange(row, E_COL.target).getValue());
      var sameFile = target === SH.DB || target === SH.LOG || target === '關聯';
      if (st === '核准') { if (sameFile) applyRow_(row, false); else sh.getRange(row, E_COL.revNote).setValue('跨檔案：請按選單「✅ 套用所有核准的申請」'); }
      if (st === '復原' && sameFile) revertRow_(row, false);
      if (st === '核准' || st === '拒絕') { if (!sh.getRange(row, E_COL.revAt).getValue()) sh.getRange(row, E_COL.revAt).setValue(now_()); }
    }
  } catch (err) { /* 簡易觸發不可中斷使用者編輯 */ }
}

/* ============================== 站長選單 ============================== */
function ui_() { return SpreadsheetApp.getUi(); }
function menuApplyApproved() {
  var sh = sheet_(SH.EDIT), last = sh.getLastRow(); if (last < 2) return ui_().alert('沒有申請');
  var st = sh.getRange(2, E_COL.status, last - 1, 1).getValues(), ok = 0, bad = 0;
  for (var i = 0; i < st.length; i++) if (st[i][0] === '核准') { var r = applyRow_(i + 2, true); r.ok ? ok++ : bad++; }
  ui_().alert('套用完成：成功 ' + ok + ' 筆，需人工 ' + bad + ' 筆（請看「修改申請」的審核備註）');
}
function menuRevertSelected() {
  var sh = ss_().getActiveSheet(); if (sh.getName() !== SH.EDIT) return ui_().alert('請先在「修改申請」選取要復原的列');
  var rg = sh.getActiveRange(), ok = 0, bad = 0;
  for (var row = rg.getLastRow(); row >= rg.getRow(); row--) { if (row < 2) continue; var r = revertRow_(row, true); r.ok ? ok++ : bad++; }
  ui_().alert('復原：成功 ' + ok + ' 筆，失敗／需人工 ' + bad + ' 筆');
}
function menuRevertOwner() {
  var a = ui_().prompt('一鍵復原', '輸入攤主ID（例 C00045），可加空格與小時數（預設 72）：', ui_().ButtonSet.OK_CANCEL); if (a.getSelectedButton() !== ui_().Button.OK) return;
  var parts = a.getResponseText().trim().split(/\s+/), id = parts[0], hours = +(parts[1] || 72);
  var cutoff = Utilities.formatDate(new Date(Date.now() - hours * 3600e3), 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss');
  var sh = sheet_(SH.EDIT), last = sh.getLastRow(), v = last > 1 ? sh.getRange(2, 1, last - 1, 19).getDisplayValues() : [], ok = 0, bad = 0, rej = 0;
  for (var i = v.length - 1; i >= 0; i--) {
    if (v[i][3] !== id) continue;
    if (v[i][12] === '已套用' && v[i][17] >= cutoff) { var r = revertRow_(i + 2, true); r.ok ? ok++ : bad++; }
    else if (v[i][12] === '待審核') { sh.getRange(i + 2, E_COL.status).setValue('拒絕'); sh.getRange(i + 2, E_COL.revNote).setValue('一鍵復原時一併拒絕'); rej++; }
  }
  ui_().alert(id + '：復原 ' + ok + ' 筆、失敗 ' + bad + ' 筆、拒絕待審核 ' + rej + ' 筆。建議同時使用「⛔ 停權」。');
}
function menuSuspend() {
  var a = ui_().prompt('停權／恢復', '輸入「攤主ID」或「申請者代號 u_…」。要恢復請在前面加「+」，例：+C00045', ui_().ButtonSet.OK_CANCEL); if (a.getSelectedButton() !== ui_().Button.OK) return;
  var t = a.getResponseText().trim(), restore = t.charAt(0) === '+'; if (restore) t = t.slice(1);
  try { var n = suspend_(t, restore, '試算表選單', ''); alog_('', '停權' + (restore ? '恢復' : ''), t, '', '', '', '認領申請', '', '', '試算表選單'); ui_().alert((restore ? '已恢復 ' : '已停權／鎖定 ') + n + ' 筆'); } catch (e) { ui_().alert(e.message); }
}
/** 停權／恢復：t = 申請者代號 u_…（帳號）或攤主ID（鎖定整個攤主）。回傳處理筆數。 */
function suspend_(t, restore, by, note) {
  var sh = sheet_(SH.CLAIM), last = sh.getLastRow(), v = last > 1 ? sh.getRange(2, 1, last - 1, 14).getValues() : [], n = 0, memo = (by ? by + '：' : '') + str_(note).slice(0, 200);
  if (/^u_[A-Za-z0-9_-]{10,}$/.test(t)) {
    if (!restore) { v.forEach(function (r, i) { if (r[4] === t && (r[9] === '核准' || r[9] === '待審核' || r[9] === '待完成')) { sh.getRange(i + 2, 10).setValue('停權'); sh.getRange(i + 2, 12).setValue(now_() + ' 站長停權（原狀態:' + r[9] + '）' + safeCell_(memo)); n++; } });
      if (!n && !v.some(function (r) { return r[4] === t && r[9] === '停權'; })) { sh.appendRow([newId_('CL'), now_(), '', '（帳號停權）', t, '站長', '', '', safeCell_(memo), '停權', now_(), '', 'ban', now_()]); n = 1; } }
    else v.forEach(function (r, i) { if (r[4] === t && r[9] === '停權') { sh.getRange(i + 2, 10).setValue(r[12] === 'ban' ? '撤銷' : /原狀態:待完成/.test(str_(r[11])) ? '待完成' : /原狀態:待審核/.test(str_(r[11])) ? '待審核' : '核准'); sh.getRange(i + 2, 12).setValue(now_() + ' 站長恢復 ' + safeCell_(memo)); n++; } });
  } else if (/^C\d{5,}$/.test(t)) {
    if (!restore) { sh.appendRow([newId_('CL'), now_(), t, '（攤主鎖定）', '*', '站長', '', '', safeCell_('鎖定此攤主：所有帳號暫停修改｜' + memo), '停權', now_(), '站長鎖定', 'lock', now_()]); n = 1; }
    else v.forEach(function (r, i) { if (r[2] === t && r[4] === '*' && r[9] === '停權') { sh.getRange(i + 2, 10).setValue('撤銷'); n++; } });
  } else throw new Error('格式不正確：請輸入攤主ID（C00045）或申請者代號（u_…）');
  if (!restore) rejectPending_(t);
  bumpVersion_(); return n;
}
function rejectPending_(t) {
  var sh = sheet_(SH.EDIT), last = sh.getLastRow(); if (last < 2) return; var v = sh.getRange(2, 1, last - 1, 13).getValues();
  v.forEach(function (r, i) { if ((r[3] === t || r[9] === t) && r[12] === '待審核') { sh.getRange(i + 2, E_COL.status).setValue('拒絕'); sh.getRange(i + 2, E_COL.revNote).setValue('停權時一併拒絕'); } });
}
function menuToggleMode() {
  var m = fillMode_() === 'queue' ? 'live' : 'queue';
  var ok = ui_().alert('場次填寫模式', '目前：' + (fillMode_() === 'queue' ? '審核制（每筆需站長核准）' : '即時制（已核准攤主的低風險填寫立即寫入，可一鍵復原）') + '\n要切換成：' + (m === 'queue' ? '審核制' : '即時制') + '？', ui_().ButtonSet.YES_NO);
  if (ok === ui_().Button.YES) { setProp_('EVENT_FILL_MODE', m); bumpVersion_(); ui_().alert('已切換為 ' + m); }
}
function menuClearCache() { bumpVersion_(); ui_().alert('網站快取已更新，下一次載入就會讀到最新資料'); }
function menuSetup() {
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('HMAC_SECRET')) p.setProperty('HMAC_SECRET', (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
  var a = ui_().prompt('初始化設定', 'OAuth 用戶端 ID（Google Cloud Console › API 和服務 › 憑證 › 網頁應用程式）。目前：' + (p.getProperty('OAUTH_CLIENT_ID') || '未設定') + '\n留空不變：', ui_().ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() === ui_().Button.OK && a.getResponseText().trim()) p.setProperty('OAUTH_CLIENT_ID', a.getResponseText().trim());
  if (!p.getProperty('EVENT_FILL_MODE')) p.setProperty('EVENT_FILL_MODE', 'queue');
  if (!activeEvents_().length) {
    var b = ui_().prompt('整理中場次', '要先登記 FFK19 嗎？輸入 FFK19 整理表的網址（留空略過）：', ui_().ButtonSet.OK_CANCEL);
    var id = b.getSelectedButton() === ui_().Button.OK ? sheetIdFromUrl_(b.getResponseText()) : '';
    if (id) setActiveEvents_([{ code: 'FFK19', name: 'Fancy Frontier 開拓動漫祭 高雄場 19', start: '', sheetId: id, tab: '攤位整理表 請在此填寫資訊', status: '整理中' }]);
  }
  ensureOwnerSeq_(); bumpVersion_();
  ui_().alert('完成。HMAC_SECRET 已設定（不顯示）。接著請到「部署 › 新增部署 › 網頁應用程式」，執行身分：我；存取：所有人。');
}
function sheetIdFromUrl_(u) { var m = str_(u).match(/\/d\/([A-Za-z0-9_-]{25,})/); return m ? m[1] : (/^[A-Za-z0-9_-]{25,}$/.test(str_(u).trim()) ? str_(u).trim() : ''); }
function menuEvents() {
  var list = activeEvents_(), txt = list.map(function (e) { return e.code + '｜' + e.name + '｜' + e.start + '｜' + e.sheetId; }).join('\n') || '（無）';
  var a = ui_().prompt('整理中場次', '目前：\n' + txt + '\n\n新增：add 代碼｜名稱｜開始日 YYYY-MM-DD｜整理表網址\n移除：remove 代碼（只移出清單，不刪任何檔案）', ui_().ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui_().Button.OK) return; var t = a.getResponseText().trim();
  if (/^remove\s+/i.test(t)) { var c = t.replace(/^remove\s+/i, '').trim(); setActiveEvents_(list.filter(function (e) { return e.code !== c; })); return ui_().alert('已移除 ' + c); }
  if (/^add\s+/i.test(t)) { var p = t.replace(/^add\s+/i, '').split(/[｜|]/).map(function (x) { return x.trim(); }); var sid = sheetIdFromUrl_(p[3]); if (!p[0] || !sid) return ui_().alert('格式錯誤');
    list = list.filter(function (e) { return e.code !== p[0]; }); list.push({ code: p[0], name: p[1] || p[0], start: p[2] || '', sheetId: sid, tab: '', status: '整理中' }); setActiveEvents_(list); return ui_().alert('已新增 ' + p[0]); }
}

/* ============================== 審核畫面（連結預覽／差異） ============================== */
function menuReview() {
  var sh = sheet_(SH.EDIT), last = sh.getLastRow(), v = last > 1 ? sh.getRange(2, 1, last - 1, 19).getDisplayValues() : [], items = [];
  for (var i = 0; i < v.length && items.length < 40; i++) if (v[i][12] === '待審核' || v[i][12] === '需人工') items.push(reviewItem_(i + 2, v[i]));
  var t = HtmlService.createTemplate(REVIEW_HTML); t.items = items; t.mode = fillMode_();
  ui_().showModalDialog(t.evaluate().setWidth(1100).setHeight(720), '審核待處理申請（' + items.length + '）');
}
function reviewItem_(n, r) {
  var oldU = splitUrls_(r[7]), newU = splitUrls_(r[8]);
  return { n: n, id: r[0], at: r[1], type: r[2], owner: r[3], target: r[4], key: r[5], field: r[6], old: r[7], val: r[8], who: r[9], risk: +r[10] || 0, notes: r[11], status: r[12], revNote: r[14],
    links: newU.map(function (u) { return { url: u, host: hostOf_(u), isNew: oldU.indexOf(u) < 0, known: domainIn_(hostOf_(u), KNOWN_DOMAINS) }; }), removed: oldU.filter(function (u) { return newU.indexOf(u) < 0; }) };
}
/** 審核畫面按鈕呼叫：decision = approve / approve2 / reject */
function reviewDecide(n, decision, note) {
  var sh = sheet_(SH.EDIT), r = editRow_(n); if (r.status !== '待審核' && r.status !== '需人工') return '此列狀態已變更：' + r.status;
  var memo = str_(note).slice(0, 200);
  if (decision === 'reject') { setEdit_(n, { status: '拒絕', revAt: now_(), revNote: memo }); return '已拒絕'; }
  setEdit_(n, { status: '核准', revAt: now_(), revNote: (decision === 'approve2' ? '二次驗證OK｜' : '') + memo });
  var res = applyRow_(n, true); return res.ok ? '已套用 → ' + res.where : '需人工：' + res.error;
}
var REVIEW_HTML = '<!DOCTYPE html><html><head><base target="_blank"><style>body{font-family:sans-serif;font-size:13px;background:#0f1419;color:#e8eef7;margin:0;padding:10px}'
  + '.it{border:1px solid #2d3a4f;border-radius:10px;padding:10px;margin-bottom:10px;background:#1a2332}.h{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.risk{padding:2px 8px;border-radius:99px;font-weight:700}'
  + '.r0{background:#1dd1a133;color:#1dd1a1}.r1{background:#ff9f4333;color:#ff9f43}.r2{background:#ff6b6b33;color:#ff6b6b}.diff{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:8px 0}'
  + '.old,.new{white-space:pre-wrap;word-break:break-all;padding:6px;border-radius:6px}.old{background:#ff6b6b1a;text-decoration:line-through;color:#ffb3b3}.new{background:#1dd1a11a;color:#b8f5e4}'
  + '.host{font-weight:700;padding:1px 6px;border-radius:4px;background:#5b9df933}.unk{background:#ff6b6b55}.btn{margin-right:6px;padding:6px 12px;border-radius:8px;border:0;cursor:pointer}.ok{background:#1dd1a1}.ok2{background:#48dbfb}.no{background:#ff6b6b;color:#fff}'
  + 'input{width:280px;background:#0f1419;color:#e8eef7;border:1px solid #2d3a4f;border-radius:6px;padding:4px}.m{color:#8b9cb3}</style></head><body>'
  + '<div class="m">場次填寫模式：<?= mode === "live" ? "即時制" : "審核制" ?>。連結只顯示為文字與網域；點「開啟」會在新分頁開啟（noopener）。敏感欄位請先以原認領管道確認，再按「二次驗證後核准」。</div>'
  + '<? for (var i = 0; i < items.length; i++) { var it = items[i]; ?><div class="it" id="it<?= it.n ?>"><div class="h"><b><?= it.type ?></b><span><?= it.owner ?> ／ <?= it.target ?> ／ <?= it.key ?></span><span>欄位：<b><?= it.field ?></b></span>'
  + '<span class="risk <?= it.risk >= 60 ? "r2" : (it.risk >= 30 ? "r1" : "r0") ?>">風險 <?= it.risk ?></span><span class="m"><?= it.at ?> ／ <?= it.who ?> ／ 列 <?= it.n ?></span></div>'
  + '<div class="m"><?= it.notes ?> <?= it.revNote ?></div><div class="diff"><div class="old"><?= it.old || "（空白）" ?></div><div class="new"><?= it.val || "（清空）" ?></div></div>'
  + '<? for (var j = 0; j < it.links.length; j++) { var l = it.links[j]; ?><div><span class="host <?= l.known ? "" : "unk" ?>"><?= l.host ?></span> <?= l.isNew ? "🆕" : "" ?> <code><?= l.url ?></code> <a href="<?= l.url ?>" rel="noopener noreferrer nofollow">開啟</a></div><? } ?>'
  + '<? for (var k = 0; k < it.removed.length; k++) { ?><div class="m">移除：<code><?= it.removed[k] ?></code></div><? } ?>'
  + '<div style="margin-top:8px"><input id="n<?= it.n ?>" placeholder="審核備註（選填）"> <button class="btn ok" onclick="go(<?= it.n ?>,\'approve\')">核准並套用</button>'
  + '<button class="btn ok2" onclick="go(<?= it.n ?>,\'approve2\')">二次驗證後核准</button><button class="btn no" onclick="go(<?= it.n ?>,\'reject\')">拒絕</button> <span id="s<?= it.n ?>"></span></div></div><? } ?>'
  + '<script>function go(n,d){var s=document.getElementById("s"+n);s.textContent="處理中…";google.script.run.withSuccessHandler(function(m){s.textContent=m;}).withFailureHandler(function(e){s.textContent="錯誤："+e.message;}).reviewDecide(n,d,document.getElementById("n"+n).value);}</script></body></html>';

/* ============================== 新攤主ID ============================== */
function ensureOwnerSeq_() {
  var p = PropertiesService.getScriptProperties(); if (p.getProperty('NEXT_OWNER_SEQ')) return;
  var max = 0, scan = function (vals) { vals.forEach(function (r) { var m = str_(r[0]).match(/^C(\d+)$/); if (m) max = Math.max(max, +m[1]); }); };
  var db = readDb_(); scan(db.rows.map(function (r) { return [r[db.idc]]; }));
  var lg = readLog_(); scan(lg.rows.map(function (r) { return [r[lg.C.id]]; }));
  p.setProperty('NEXT_OWNER_SEQ', String(max + 1));
}
function nextOwnerId_() { ensureOwnerSeq_(); var p = PropertiesService.getScriptProperties(), n = +p.getProperty('NEXT_OWNER_SEQ'); p.setProperty('NEXT_OWNER_SEQ', String(n + 1)); return 'C' + ('0000' + n).slice(-5); }
function nextLogSeq_(lg) { var max = 0; lg.rows.forEach(function (r) { var m = str_(r[lg.C.rid]).match(/^E(\d+)$/); if (m) max = Math.max(max, +m[1]); }); return max + 1; }

/* ============================== 匯入新場次攤位名單 ============================== */
/** 把「參加日期／天數」欄的文字判成要寫入哪幾天。days=3 時，「三天／全」進三欄，「兩天」仍只進第一、第二天。 */
function dayFlags_(label, days) {
  var d = normHeader_(label); days = days || 2;
  if (!d) return { all: true, all3: days >= 3 };
  var nth = /第/.test(d);
  if (days >= 3 && !nth && /^(三天|三全日|全部|全天|全日|全場|全|alldays?|all|123|1[^0-9]*2[^0-9]*3)/.test(d)) return { all: true, all3: true };
  if (!nth && /^(兩天|兩日|二天|雙天|both|12|1[^0-9]*2$|六日)/.test(d)) return { all: true };
  if (days < 3 && !nth && /^(全|全日|全場|全天|all)/.test(d)) return { all: true };
  if (/^(第三天|第3天|day3|d3|3日目)$/.test(d) || (days >= 3 && /^(3|三)$/.test(d))) return { d3: true };
  if (/^(第二天|第2天|day2|d2|2日目|週日|星期日|sunday)$/.test(d) || /^(2|二)$/.test(d)) return { d2: true };
  if (/^(第一天|第1天|day1|d1|1日目|週六|星期六|saturday)$/.test(d) || /^(1|一)$/.test(d)) return { d1: true };
  if (days >= 3 && /3|三/.test(d) && !/第[一二12]/.test(d) && !/兩/.test(d)) return { d3: true };
  if (/2|二|sun|週日|星期日/.test(d)) return { d2: true };
  return { d1: true };
}
function inferListDays_(values, hr, cols) {
  if (cols.d3 >= 0) return 3;
  if (cols.day >= 0) {
    for (var i = hr + 1; i < values.length; i++) {
      var d = normHeader_(values[i][cols.day]); if (!d) continue;
      if (/第三|第3天|day3|d3|3日目|三天/.test(d) || /1[^0-9]*2[^0-9]*3/.test(d)) return 3;
    }
  }
  if (cols.d1 >= 0 && cols.d2 < 0 && cols.day < 0 && cols.booth < 0) return 1;
  return 0;
}
/** 解析主辦方攤位名單（任何試算表；可由 xlsx/csv 上傳後以 Google 試算表開啟）。回傳依攤位編號排序、同名合併的列表。daysHint：1／2／3，未給則依名單欄位與「參加日期」判斷。 */
function parseBoothList_(values, daysHint) {
  var NAME = ['攤位名稱', '社團名稱', '攤名', '社團', '名稱', 'circle', 'circlename', 'boothname', '攤商名稱'], PEN = ['筆名', '作者', '攤主', 'pen', 'penname', '作者名'];
  var D1 = ['第一天', 'day1', 'd1', '第1天', '週六', '星期六', '六'], D2 = ['第二天', 'day2', 'd2', '第2天', '週日', '星期日', '日'], D3 = ['第三天', 'day3', 'd3', '第3天'];
  var BOOTH = ['攤位編號', '攤位', '攤號', '攤位號', '位置', 'booth', 'boothno', 'space'], DAY = ['日期', '參加日期', '天數', '參展日', 'day', '場次日'];
  var hr = -1, cols = {};
  function find(h, keys) { for (var i = 0; i < h.length; i++) { var x = normHeader_(h[i]); for (var k = 0; k < keys.length; k++) if (x === normHeader_(keys[k])) return i; } return -1; }
  for (var r = 0; r < Math.min(10, values.length); r++) { var c = find(values[r], NAME); if (c >= 0) { hr = r; break; } }
  if (hr < 0) throw new Error('找不到「攤位名稱／社團名稱」標題列（請確認名單前 10 列內有標題）');
  var h = values[hr]; cols = { name: find(h, NAME), pen: find(h, PEN), d1: find(h, D1), d2: find(h, D2), d3: find(h, D3), booth: find(h, BOOTH), day: find(h, DAY) };
  var inferred = inferListDays_(values, hr, cols), days = clampDays_(daysHint) || inferred || 2;
  var map = {}, order = [];
  function add(arr, v) { str_(v).split(/[,，、\/\s]+/).map(function (x) { return x.trim(); }).filter(Boolean).forEach(function (x) { if (arr.indexOf(x) < 0) arr.push(x); }); }
  values.slice(hr + 1).forEach(function (row) {
    var name = str_(row[cols.name]).trim(); if (!name) return; var k = name;
    var o = map[k] || (map[k] = { name: name, pen: '', d1: [], d2: [], d3: [] }); if (order.indexOf(k) < 0) order.push(k);
    if (cols.pen >= 0 && row[cols.pen] && !o.pen) o.pen = str_(row[cols.pen]).trim();
    if (cols.d1 >= 0 || cols.d2 >= 0 || cols.d3 >= 0) { if (cols.d1 >= 0) add(o.d1, row[cols.d1]); if (cols.d2 >= 0) add(o.d2, row[cols.d2]); if (cols.d3 >= 0) add(o.d3, row[cols.d3]); }
    else if (cols.booth >= 0) {
      var flag = dayFlags_(cols.day >= 0 ? row[cols.day] : '', days), b = row[cols.booth];
      if (flag.all) { add(o.d1, b); if (days >= 2) add(o.d2, b); if (days >= 3 && flag.all3) add(o.d3, b); }
      else { if (flag.d1) add(o.d1, b); if (flag.d2) add(o.d2, b); if (flag.d3) add(o.d3, b); }
    }
  });
  var list = order.map(function (k) { return map[k]; });
  var nat = function (s) { return str_(s).replace(/\d+/g, function (n) { return ('000000' + n).slice(-6); }); };
  list.sort(function (a, b) { var x = nat(a.d1[0] || a.d2[0] || a.d3[0] || '~'), y = nat(b.d1[0] || b.d2[0] || b.d3[0] || '~'); return x < y ? -1 : x > y ? 1 : 0; });
  return { cols: cols, headerRow: hr + 1, booths: list, days: days, inferred: inferred };
}
/** 三天場：整理表要有「第三天」欄。若範本在「第二天」後面剛好有空白欄，直接寫上標題（不移動其他欄，避免打亂公式）；否則在「第二天」後插入一欄。 */
function ensureDay3Col_(sh, hdr, hm) {
  if (hm[normHeader_('第三天')] !== undefined) return { hdr: hdr, hm: hm };
  var d2 = hm[normHeader_('第二天')], start = d2 !== undefined ? d2 + 1 : 3;
  if (start < hdr.length && !str_(hdr[start]).trim()) {
    sh.getRange(1, start + 1).setValue('第三天');
    hdr = hdr.slice(); hdr[start] = '第三天';
    return { hdr: hdr, hm: headerMap_(hdr) };
  }
  var after = (d2 !== undefined ? d2 : 2) + 1;
  sh.insertColumnsAfter(after, 1);
  sh.getRange(1, after + 1).setValue('第三天');
  hdr = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  return { hdr: hdr, hm: headerMap_(hdr) };
}
function boothNosJoin_(b) {
  var s = (b.d1 || []).join(',') + ((b.d2 || []).length ? ' / ' + b.d2.join(',') : '');
  if ((b.d3 || []).length) s += (s ? ' / ' : '') + b.d3.join(',');
  return s;
}
/** 依既定格式建立新場次整理表。opts: {code, name, start, srcId, srcTab, templateId, prefill, thumbSheetUrl, dryRun} */
function importEvent_(opts) {
  opts.code = str_(opts.code).trim().toUpperCase(); if (!/^[A-Z0-9_-]{2,16}$/.test(opts.code)) throw new Error('場次代碼只能用英文大寫、數字、- _（2–16 字）');
  opts.name = str_(opts.name).replace(/[\u0000-\u001F]/g, '').trim().slice(0, 80) || opts.code; opts.start = /^\d{4}-\d{2}-\d{2}$/.test(str_(opts.start)) ? opts.start : '';
  var src = SpreadsheetApp.openById(opts.srcId), srcSh = opts.srcTab ? src.getSheetByName(opts.srcTab) : src.getSheets()[0];
  var parsed = parseBoothList_(srcSh.getDataRange().getDisplayValues(), opts.days), booths = parsed.booths; if (!booths.length) throw new Error('名單沒有任何攤位');
  var days = clampDays_(opts.days) || parsed.inferred || DEFAULT_EVENT_DAYS[opts.code] || parsed.days || 2;
  var db = readDb_(), byName = {};
  db.rows.forEach(function (r, i) { var k = normName_(r[db.nc]); if (k) (byName[k] = byName[k] || []).push(i); });
  var lg0 = readLog_(), logName = {};
  lg0.rows.forEach(function (r) { var k = normName_(r[lg0.C.name]); if (k) (logName[k] = logName[k] || {})[r[lg0.C.id]] = 1; });
  var tplFile = DriveApp.getFileById(opts.templateId), tplCode = (tplFile.getName().match(/^[A-Za-z]+\d+/) || [''])[0];
  if (opts.dryRun) return { booths: booths.length, cols: parsed.cols, days: days, sample: booths.slice(0, 5), matched: booths.filter(function (b) { return byName[normName_(b.name)]; }).length };
  var parents = tplFile.getParents(), folder = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  var copy = tplFile.makeCopy(opts.code + ' 完整攤位整理', folder), f = SpreadsheetApp.openById(copy.getId());
  var sh = null; f.getSheets().forEach(function (s) { if (!sh && str_(s.getRange(1, 1).getDisplayValue()).trim() === '攤位名稱') sh = s; });
  if (!sh) throw new Error('範本中找不到「攤位名稱」分頁');
  var lastCol = sh.getLastColumn(), hdr = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0], hm = headerMap_(hdr);
  if (days >= 3) { var d3c = ensureDay3Col_(sh, hdr, hm); hdr = d3c.hdr; hm = d3c.hm; lastCol = Math.max(lastCol, sh.getLastColumn()); }
  var n = booths.length;
  var f2 = sh.getRange(2, 1, 1, lastCol).getFormulasR1C1()[0], perRow = [];
  for (var c = 0; c < lastCol; c++) if (f2[c]) perRow.push(c);
  var arrayCols = []; var f1 = sh.getRange(1, 1, 1, lastCol).getFormulas()[0]; for (var c1 = 0; c1 < lastCol; c1++) if (f1[c1]) arrayCols.push(c1);
  if (sh.getMaxRows() < n + 1) sh.insertRowsAfter(sh.getMaxRows(), n + 1 - sh.getMaxRows());
  for (var cc = 0; cc < lastCol; cc++) { if (arrayCols.indexOf(cc) >= 0) continue; sh.getRange(2, cc + 1, sh.getMaxRows() - 1, 1).clearContent(); }
  if (sh.getMaxRows() > n + 1) sh.deleteRows(n + 2, sh.getMaxRows() - n - 1);
  var W = function (h) { return hm[normHeader_(h)]; }, grid = [];
  var prefilled = 0, logRows = [], lg = readLog_(), seq = nextLogSeq_(lg);
  booths.forEach(function (b) {
    var row = new Array(lastCol).fill(null);
    if (W('攤位名稱') !== undefined) row[W('攤位名稱')] = safeCell_(b.name); else row[0] = safeCell_(b.name);
    if (W('筆名') !== undefined) row[W('筆名')] = safeCell_(b.pen); else row[1] = safeCell_(b.pen);
    if (W('第一天') !== undefined) row[W('第一天')] = safeCell_(b.d1.join(',')); else row[2] = safeCell_(b.d1.join(','));
    if (W('第二天') !== undefined) row[W('第二天')] = safeCell_(b.d2.join(',')); else if (days >= 2) row[3] = safeCell_(b.d2.join(','));
    if (W('第三天') !== undefined) row[W('第三天')] = safeCell_(b.d3.join(','));
    var hits = byName[normName_(b.name)] || [], ids = {}; hits.forEach(function (i) { ids[db.rows[i][db.idc]] = 1; });
    var id = Object.keys(ids).length === 1 ? Object.keys(ids)[0] : '';
    if (opts.prefill && id) {
      var src = db.rows[hits[hits.length - 1]];
      if (!b.pen && src[db.hm[normHeader_('筆名')]]) row[1] = safeCell_(src[db.hm[normHeader_('筆名')]]);
      ['創作者類型'].concat(SNS_COLS).forEach(function (h) { var ec = W(h), dc = db.hm[normHeader_(h)]; if (ec !== undefined && dc !== undefined && src[dc] && arrayCols.indexOf(ec) < 0 && perRow.indexOf(ec) < 0) row[ec] = safeCell_(src[dc]); });
      prefilled++;
    }
    grid.push(row);
    var how = id ? '匯入：同名（主資料庫）' : (hits.length ? '匯入：同名多攤主，需確認' : '');
    if (!id && !hits.length) { var li = Object.keys(logName[normName_(b.name)] || {}); if (li.length === 1) { id = li[0]; how = '匯入：同名（出展紀錄）'; } else how = li.length ? '匯入：同名多攤主，需確認' : '匯入：新攤主'; }
    if (!id) id = nextOwnerId_();
    // 寫進主試算表「場次出展紀錄」：每個字串都經過 safeCell_（攤名由攤主自取，可能以 = + - @ 開頭）
    logRows.push(['E' + ('0000' + (seq++)).slice(-5), opts.code, opts.name, opts.start || '', b.name, boothNosJoin_(b), id, how, id && hits.length ? 'single' : 'new', '', '主辦攤位名單匯入', '', '', ''].map(safeCell_));
  });
  // 只寫非公式欄：以連續區塊寫入，避免覆蓋 BYROW/MAP 等陣列公式
  var blocks = [], start = -1;
  for (var k = 0; k <= lastCol; k++) { var writable = k < lastCol && arrayCols.indexOf(k) < 0 && perRow.indexOf(k) < 0; if (writable && start < 0) start = k; if (!writable && start >= 0) { blocks.push([start, k - 1]); start = -1; } }
  blocks.forEach(function (bk) { var vals = grid.map(function (r) { return r.slice(bk[0], bk[1] + 1).map(function (x) { return x === null ? '' : x; }); }); sh.getRange(2, bk[0] + 1, n, bk[1] - bk[0] + 1).setValues(vals); });
  perRow.forEach(function (c) { var fr = f2[c]; if (opts.thumbSheetUrl && /IMPORTRANGE\("https:\/\/docs\.google\.com\/spreadsheets\/d\/[^"]+"/.test(fr)) fr = fr.replace(/IMPORTRANGE\("https:\/\/docs\.google\.com\/spreadsheets\/d\/[^"]+"/, 'IMPORTRANGE("' + opts.thumbSheetUrl + '"'); sh.getRange(2, c + 1, n, 1).setFormulaR1C1(fr); });
  // 其他分頁：場次代碼、倒數時間、清空互動區
  if (tplCode) f.getSheets().forEach(function (s) { var t = s.getName(); if (t.indexOf(tplCode) >= 0) s.setName(t.split(tplCode).join(opts.code));
    if (s.getName().indexOf('操作手冊') >= 0) { s.createTextFinder(tplCode).matchEntireCell(false).replaceAllWith(opts.code);
      var cd = s.createTextFinder('距離開場').findNext(); if (cd && opts.start) cd.offset(0, 1).setValue(new Date(opts.start + 'T10:00:00+08:00')); } });
  ['印量調查區', '交流區', '攤位消失攤'].forEach(function (t) { var s = f.getSheetByName(t); if (s && s.getLastRow() > 1) s.getRange(2, 1, s.getLastRow() - 1, s.getLastColumn()).clearContent(); });
  if (logRows.length) lg.sheet.getRange(lg.sheet.getLastRow() + 1, 1, logRows.length, logRows[0].length).setValues(logRows);
  var list = activeEvents_().filter(function (e) { return e.code !== opts.code; });
  var evRec = { code: opts.code, name: opts.name, start: opts.start || '', sheetId: f.getId(), tab: sh.getName(), status: '整理中', created: now_(), days: days };
  list.push(evRec); setActiveEvents_(list);
  return { url: f.getUrl(), sheetId: f.getId(), booths: n, prefilled: prefilled, newOwners: logRows.filter(function (r) { return r[7] === '匯入：新攤主'; }).length, cols: parsed.cols, days: days };
}
function menuImport() {
  var q = function (t, d) { var a = ui_().prompt('匯入新場次（1/6）'.replace('1', t[0]), t[1] + (d ? '\n預設：' + d : ''), ui_().ButtonSet.OK_CANCEL); if (a.getSelectedButton() !== ui_().Button.OK) throw new Error('已取消'); return a.getResponseText().trim() || d || ''; };
  try {
    var code = q(['1', '場次代碼（例 FF48）'], ''), name = q(['2', '場次全名'], code), start = q(['3', '開場日期 YYYY-MM-DD'], '');
    var src = sheetIdFromUrl_(q(['4', '主辦方攤位名單的試算表網址（xlsx/csv 請先上傳到雲端硬碟並用 Google 試算表開啟）'], ''));
    var last = activeEvents_().slice(-1)[0], tpl = sheetIdFromUrl_(q(['5', '範本整理表網址（沿用其格式）'], last ? 'https://docs.google.com/spreadsheets/d/' + last.sheetId : ''));
    var days = clampDays_(q(['6', '場次天數（1、2 或 3；三天場如 FF48 請填 3）'], DEFAULT_EVENT_DAYS[String(code).toUpperCase()] ? String(DEFAULT_EVENT_DAYS[String(code).toUpperCase()]) : '2')) || 2;
    if (!code || !src || !tpl) throw new Error('資料不完整');
    var dry = importEvent_({ code: code, name: name, start: start, srcId: src, templateId: tpl, prefill: true, dryRun: true, days: days });
    var samp = function (b) { return b.name + '(' + [b.d1.join(','), b.d2.join(','), days >= 3 ? (b.d3 || []).join(',') : null].filter(function (x, i) { return i < 2 || x; }).join('/') + ')'; };
    var ok = ui_().alert('確認匯入', '讀到 ' + dry.booths + ' 個攤位（' + days + ' 天場），其中 ' + dry.matched + ' 個在主資料庫有同名資料（會預先帶入 SNS）。\n前 5 筆：' + dry.sample.map(samp).join('、') + '\n\n將複製範本建立「' + code + ' 完整攤位整理」，並登記為整理中場次。繼續？', ui_().ButtonSet.YES_NO);
    if (ok !== ui_().Button.YES) return;
    var r = importEvent_({ code: code, name: name, start: start, srcId: src, templateId: tpl, prefill: true, days: days });
    ui_().alert('完成：' + r.booths + ' 攤（預先帶入 ' + r.prefilled + '，新攤主 ' + r.newOwners + '）\n' + r.url + '\n\n請檢查：①操作手冊文字 ②整理進度分頁的 IMPORTRANGE 來源 ③是否有縮圖欄的縮圖試算表網址。');
  } catch (e) { if (String(e.message) !== '已取消') ui_().alert('匯入失敗：' + e.message); }
}

/* ============================== 場次整理表併入主資料庫 ============================== */
/** policy: event_wins（預設，與 PF45 決策一致）或 db_wins（衝突只記錄待審核）。所有變更記在「修改申請」（類型：場次併入，可復原）。 */
function mergeEventToDb_(code, policy) {
  var ev = findEvent_(code); if (!ev) throw new Error('非整理中場次');
  var E = readEvent_(ev), db = readDb_(), lg = readLog_(), C = lg.C, idOf = {}, stats = { filled: 0, conflicts: 0, appended: 0, pending: 0 };
  lg.rows.forEach(function (r) { if (r[C.ev] === code) idOf[normName_(r[C.name])] = r[C.id]; });
  var fields = ['筆名', '創作者類型'].concat(SNS_COLS), edits = sheet_(SH.EDIT), batch = newId_('MG'), logs = [];
  // 整理表的值和網站送來的值一樣要逐欄驗證：沒通過、敏感（取代既有身分欄位）或高風險的，改成「待審核」申請，不直接寫入
  var pend = function (oid, key, h, ov, nv, why, risk) { stats.pending++; logs.push([newId_('MG'), now_(), '主資料修改', oid, SH.DB, safeCell_(key), h, safeCell_(ov), safeCell_(nv), '站長', risk, code + ' 併入：' + why, '待審核', '', '', '', '', '', batch]); };
  E.rows.forEach(function (r) {
    var name = str_(r[0]).trim(); if (!name) return; var id = idOf[normName_(name)] || '', target = -1;
    db.rows.forEach(function (d, i) { if (normName_(d[db.nc]) === normName_(name) && (!id || d[db.idc] === id)) target = i; });
    if (target < 0) {
      var nameOk = validateField_(DB_NAME_HEADER, name, ''); if (!nameOk.ok) { stats.pending++; logs.push([newId_('MG'), now_(), '場次併入', id, SH.DB, safeCell_(name), '（新增整列）', '', '', '站長', 50, code + ' 攤名驗證失敗：' + nameOk.block + '（未新增）', '需人工', '', '', '', '', '', batch]); return; }
      var oid = id || nextOwnerId_(), later = [];
      var row = db.hdr.map(function (h) {
        if (h === DB_NAME_HEADER) return nameOk.value; if (h === DB_ID_HEADER) return oid;
        var ec = E.hm[normHeader_(h)]; if (ec === undefined || fields.indexOf(h) < 0 || !str_(r[ec]).trim()) return '';
        var vf = validateField_(h, str_(r[ec]), ''); if (vf.ok && vf.risk < 30) return vf.value;
        later.push([h, str_(r[ec]).trim(), vf.ok ? vf.notes.join('｜') : '驗證失敗：' + vf.block, vf.ok ? vf.risk : 50]); return '';
      });
      db.sheet.appendRow(row.map(safeCell_)); stats.appended++;
      logs.push([newId_('MG'), now_(), '場次併入', oid, SH.DB, safeCell_(name), '（新增整列）', '', '', '站長', 0, code + ' 新攤位', '已套用', now_(), '', SH.DB + '!A' + db.sheet.getLastRow(), '', now_(), batch]);
      later.forEach(function (x) { pend(oid, nameOk.value, x[0], '', x[1], x[2], x[3]); });
      return;
    }
    fields.forEach(function (h) {
      var ec = E.hm[normHeader_(h)], dc = db.hm[normHeader_(h)]; if (ec === undefined || dc === undefined) return;
      var raw = str_(r[ec]).trim(), ov = str_(db.rows[target][dc]).trim(); if (!raw || raw === ov) return;
      var oid = db.rows[target][db.idc], key = db.rows[target][db.nc], vf = validateField_(h, raw, ov);
      if (!vf.ok) return pend(oid, key, h, ov, raw, '驗證失敗：' + vf.block, 50);
      var nv = vf.value; if (sameVal_(h, nv, ov)) return;
      var where = SH.DB + '!' + colLetter_(dc) + (target + 2);
      if (vf.sensitive || vf.risk >= 30) { if (ov) stats.conflicts++; return pend(oid, key, h, ov, nv, vf.notes.join('｜') || '需人工確認', vf.risk); }
      if (!ov || policy !== 'db_wins') { db.sheet.getRange(target + 2, dc + 1).setValue(safeCell_(nv)); ov ? stats.conflicts++ : stats.filled++;
        logs.push([newId_('MG'), now_(), '場次併入', oid, SH.DB, safeCell_(key), h, safeCell_(ov), safeCell_(nv), '站長', ov ? 15 : 0, code + (ov ? ' 衝突：場次值覆寫' : ' 補空白'), '已套用', now_(), '', where, safeCell_(ov), now_(), batch]); }
      else { stats.conflicts++; pend(oid, key, h, ov, nv, '衝突：保留主資料，待審核', 15); }
    });
  });
  if (logs.length) edits.getRange(edits.getLastRow() + 1, 1, logs.length, 19).setValues(logs);
  bumpVersion_(); return stats;
}
function menuMerge() {
  var a = ui_().prompt('場次整理表 → 新攤位資料庫', '輸入場次代碼（例 FFK19）。衝突預設「場次值為準」（與 PF45 相同）；若要保留主資料請輸入「FFK19 db」。', ui_().ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui_().Button.OK) return; var p = a.getResponseText().trim().split(/\s+/);
  var ok = ui_().alert('確認', '將把 ' + p[0] + ' 整理表資料併入「新攤位資料庫」，所有變更會記錄在「修改申請」（批次可復原）。建議先備份。繼續？', ui_().ButtonSet.YES_NO); if (ok !== ui_().Button.YES) return;
  var s = mergeEventToDb_(p[0], p[1] === 'db' ? 'db_wins' : 'event_wins'); ui_().alert('完成：補空白 ' + s.filled + '、衝突 ' + s.conflicts + '、新增列 ' + s.appended + '、改為待審核 ' + s.pending + '（沒通過驗證、身分欄位或高風險）');
}

/* ============================== 站長（多位站長、網站後台） ==============================
 * 權限一律在伺服器判斷：每個 admin.* 請求都重新驗證 session 簽章，並確認 uid 在 ADMIN_UIDS。
 * 站長只能用「網站配對碼 → 試算表擁有者在選單輸入」加入，網站上無法自行升級。 */
function admins_() { try { return JSON.parse(prop_('ADMIN_UIDS', '[]')) || []; } catch (e) { return []; } }
function setAdmins_(l) { setProp_('ADMIN_UIDS', JSON.stringify(l)); }
function adminOf_(uid) { var l = admins_(); for (var i = 0; i < l.length; i++) if (l[i].u === uid) return l[i]; return null; }
function adminLabel_(uid) { var a = adminOf_(uid); return a ? (a.label || uid.slice(0, 8) + '…') : (uid ? uid.slice(0, 8) + '…' : '試算表'); }
function ensureTab_(name, hdr) {
  var sh = ss_().getSheetByName(name); if (sh) return sh;
  sh = ss_().insertSheet(name); sh.getRange(1, 1, 1, hdr.length).setValues([hdr]); try { sh.setFrozenRows(1); } catch (e) { } return sh;
}
/** 站長操作紀錄（稽核）：每個網站後台動作一列。 */
function alog_(uid, action, target, field, oldV, newV, where, batch, refId, note) {
  var sh = ensureTab_(SH.ALOG, ALOG_HDR);
  sh.appendRow([now_(), uid || '', safeCell_(uid ? adminLabel_(uid) : '試算表選單'), action, safeCell_(target), safeCell_(field), safeCell_(str_(oldV).slice(0, 2000)), safeCell_(str_(newV).slice(0, 2000)), where || '', batch || '', refId || '', safeCell_(str_(note).slice(0, 500))]);
}
function mergeMap_() {
  return cached_('mergemap', CACHE_TTL, function () {
    var sh = ss_().getSheetByName(SH.MAP), m = {}; if (!sh || sh.getLastRow() < 2) return m;
    sh.getRange(2, 1, sh.getLastRow() - 1, 6).getDisplayValues().forEach(function (r) { if (r[0] && r[1] && r[5] === '有效') m[r[0]] = r[1]; });
    return m;
  });
}
function resolveId_(id, mm) { var n = 0; while (mm && mm[id] && n++ < 10) id = mm[id]; return id; }

/** 公開的關聯覆蓋層：站長判定「無關」的配對、合併對照、以及主資料庫裡「不同攤主共用同一個 SNS 帳號」的即時關聯。 */
function relOverlay_() {
  var out = { unrelated: [], merged: mergeMap_(), live: [], built: now_() };
  var rs = ss_().getSheetByName(SH.REL);
  if (rs && rs.getLastRow() > 1) rs.getRange(2, 1, rs.getLastRow() - 1, REL_HDR.length).getDisplayValues().forEach(function (r) { if (r[4] === '無關' && r[8] === '有效') out.unrelated.push([r[2], r[3]]); });
  var db = readDbC_(), byKey = {}, ID_PLAT = /^(x\.com|instagram\.com|facebook\.com|pixiv\.net|plurk\.com|bsky\.app|fanbox\.cc|youtube\.com)\//;
  db.rows.forEach(function (r) { var id = r[db.idc]; if (!id) return;
    SNS_COLS.forEach(function (h) { var i = db.hm[normHeader_(h)]; if (i === undefined || !r[i]) return;
      splitUrls_(r[i]).forEach(function (u) { var k = snsKey_(u); if (!ID_PLAT.test(k) || k.split('/').length < 2 || k.split('/')[1].length < 2) return; var s = byKey[k] || (byKey[k] = []); if (s.indexOf(id) < 0) s.push(id); }); }); });
  var seen = {};
  Object.keys(byKey).forEach(function (k) { var ids = byKey[k]; if (ids.length < 2 || ids.length > 4) return;
    for (var i = 0; i < ids.length; i++) for (var j = i + 1; j < ids.length; j++) { var a = ids[i] < ids[j] ? ids[i] : ids[j], b = ids[i] < ids[j] ? ids[j] : ids[i]; if (seen[a + b]) continue; seen[a + b] = 1; out.live.push([a, b, '共用帳號（即時）：' + k]); } });
  return out;
}

/* ---------- 配對（加入站長） ---------- */
function pairCode_() { var A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Date.now()), s = ''; for (var i = 0; i < 8; i++) s += A.charAt(((d[i] % 256) + 256) % 256 % A.length); return s; }
function isSheetOwner_() {
  // 取不到擁有者（例如放在共用雲端硬碟）或取不到目前使用者時一律拒絕（fail closed）
  try { var me = str_(Session.getActiveUser().getEmail()).toLowerCase(), ow = ss_().getOwner(); var oe = ow ? str_(ow.getEmail()).toLowerCase() : ''; return !!me && !!oe && me === oe; } catch (e) { return false; }
}
function menuInitAdmin() {
  if (!isSheetOwner_()) return ui_().alert('只有試算表擁有者可以執行');
  var made = [];
  [[SH.ALOG, ALOG_HDR], [SH.REL, REL_HDR], [SH.MAP, MAP_HDR]].forEach(function (t) { if (!ss_().getSheetByName(t[0])) { ensureTab_(t[0], t[1]); made.push(t[0]); } });
  var bk = '';
  try { var f = DriveApp.getFileById(ss_().getId()); bk = f.makeCopy('攤位資料庫 備份 ' + now_().replace(/[: ]/g, '') + '（站長功能初始化前）').getId(); } catch (e) { bk = '（備份失敗：' + e.message + '，請手動「檔案 › 建立副本」）'; }
  if (!prop_('ADMIN_UIDS', '')) setAdmins_([]);
  alog_('', '初始化站長功能', '試算表', '', '', made.join('、') || '（分頁已存在）', '', '', '', '備份：' + bk);
  bumpVersion_();
  ui_().alert('完成。\n新建分頁：' + (made.join('、') || '（都已存在，未變更）') + '\n備份副本 ID：' + bk + '\n\n下一步：在網站登入後到「我的攤位」按「取得站長配對碼」，再回來按「👑 新增站長帳號」。');
}
function menuAddAdmin() {
  if (!isSheetOwner_()) return ui_().alert('只有試算表擁有者可以新增站長');
  var a = ui_().prompt('新增站長帳號', '請對方在網站「我的攤位」按「取得站長配對碼」（10 分鐘內有效），輸入 8 碼配對碼：', ui_().ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui_().Button.OK) return;
  var code = a.getResponseText().trim().toUpperCase().replace(/[^A-Z0-9]/g, ''), c = CacheService.getScriptCache(), raw = c.get('pair:' + code);
  if (!raw) return ui_().alert('配對碼無效或已過期（10 分鐘），請對方重新取得');
  var p = JSON.parse(raw), l = admins_();
  if (adminOf_(p.u)) { c.remove('pair:' + code); return ui_().alert('這個帳號已經是站長：' + adminLabel_(p.u)); }
  var hasOwner = l.some(function (x) { return x.role === 'owner'; });
  var role = 'admin';
  if (!hasOwner) { var q = ui_().alert('站長角色', '這組配對碼是你（試算表擁有者）本人的 Google 帳號嗎？\n選「是」：此帳號成為「擁有者站長」，可在網站上以必填備註覆核身分欄位、移除其他站長。\n選「否」：一般站長。', ui_().ButtonSet.YES_NO); if (q === ui_().Button.YES) role = 'owner'; }
  var ok = ui_().alert('確認', '將新增站長：\n暱稱：' + (p.label || '（未填）') + '\n代號：' + p.u.slice(0, 10) + '…\n角色：' + (role === 'owner' ? '擁有者站長' : '一般站長') + '\n確定？', ui_().ButtonSet.YES_NO);
  if (ok !== ui_().Button.YES) return;
  l.push({ u: p.u, label: str_(p.label).slice(0, 20) || ('站長' + (l.length + 1)), role: role, added: now_() }); setAdmins_(l); c.remove('pair:' + code);
  alog_('', '新增站長', p.u, '', '', (p.label || '') + '（' + role + '）', 'ADMIN_UIDS', '', '', '試算表擁有者以選單配對');
  ui_().alert('已新增。目前站長 ' + l.length + ' 位' + (l.length >= 2 ? '：身分欄位的修改需要第二位站長確認。' : '。'));
}
function menuAdmins() {
  if (!isSheetOwner_()) return ui_().alert('只有試算表擁有者可以管理站長');
  var l = admins_(), txt = l.map(function (x, i) { return (i + 1) + '. ' + x.label + '｜' + (x.role === 'owner' ? '擁有者' : '站長') + '｜' + x.u.slice(0, 10) + '…｜' + x.added; }).join('\n') || '（尚無站長）';
  var a = ui_().prompt('站長帳號', txt + '\n\n要移除請輸入編號（留空不變）：', ui_().ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui_().Button.OK || !a.getResponseText().trim()) return;
  var k = +a.getResponseText().trim() - 1; if (!(k >= 0 && k < l.length)) return ui_().alert('編號不正確');
  var x = l.splice(k, 1)[0]; setAdmins_(l); alog_('', '移除站長', x.u, '', x.label, '', 'ADMIN_UIDS', '', '', '試算表選單'); ui_().alert('已移除 ' + x.label);
}

/* ---------- 網站後台 API ---------- */
function adminCtx_(body, needAdmin) {
  var s = readSessionObj_(body.session), a = adminOf_(s.u);
  if (!needAdmin) return { uid: s.u, admin: a, s: s };
  if (prop_('ADMIN_WEB_DISABLED', '') === '1') throw new Error('網站後台已停用（ADMIN_WEB_DISABLED），請使用試算表選單');
  if (!a) throw new Error('沒有站長權限（伺服器檢查 ADMIN_UIDS）');
  var age = Date.now() - (+s.t || 0);
  if (!(age < SESSION_MS)) throw new Error('登入已過期，請重新登入'); // 2026-12-25：與 session 同步為 30 天
  try { CacheService.getScriptCache().put('alast:' + s.u, now_(), 21600); } catch (e) { }
  return { uid: s.u, admin: a, s: s, fresh: age < FRESH_MS };
}
/** 2026-12-25：站長擁有最大權限，不再要求 10 分鐘內重新登入（記住登入後仍可直接核准／批次核准）。保留函式以免影響既有呼叫。 */
function needFresh_(ctx, what) { return; }
function adminApi_(a, body, lock) {
  try {
    if (a === 'admin.pairStart') { var c0 = adminCtx_(body, false); rate_(c0.uid, 'report');
      if (c0.admin) return { ok: true, data: { already: true, label: c0.admin.label } };
      var code = pairCode_(); CacheService.getScriptCache().put('pair:' + code, JSON.stringify({ u: c0.uid, label: safeCell_(str_(body.label).replace(/[<>]/g, '').slice(0, 20)), at: now_() }), 600);
      return { ok: true, data: { code: code, expiresIn: 600 } }; }
    var ctx = adminCtx_(body, true);
    if (a === 'admin.counts') return { ok: true, data: adminCounts_(ctx) }; // p7：輕量計數（每分鐘輪詢用）
    // p11：站長後台不再套用頻率上限（adminCtx_ 已在伺服器端確認 ADMIN_UIDS）
    var READ = { 'admin.home': adminHome_, 'admin.hiddenNames': adminHiddenNames_, 'admin.summary': adminSummary_, 'admin.queue': adminQueue_, 'admin.audit': adminAudit_, 'admin.events': adminEvents_, 'admin.relations': adminRelations_, 'admin.splitPreview': adminSplitPreview_, 'admin.suspensions': adminSuspensions_ };
    if (READ[a]) return { ok: true, data: READ[a](ctx, body) };
    lock.waitLock(25000);
    var WRITE = { 'admin.decide': adminDecide_, 'admin.revert': adminRevert_, 'admin.ownerEdit': adminOwnerEdit_, 'admin.eventEdit': adminEventEdit_, 'admin.consign': adminConsign_, 'admin.relationDecide': adminRelationDecide_, 'admin.splitApply': adminSplitApply_, 'admin.splitReject': adminSplitReject_,
      'admin.suspend': adminSuspend_, 'admin.setNameVis': adminSetNameVis_, 'admin.mode': adminMode_, 'admin.eventAdd': adminEventAdd_, 'admin.eventRemove': adminEventRemove_, 'admin.eventSetDays': adminEventSetDays_, 'admin.importPreview': adminImport_, 'admin.importCreate': adminImport_,
      'admin.mergeEvent': adminMergeEvent_, 'admin.adminRemove': adminRemove_, 'admin.adminLabel': adminSetLabel_ };
    if (WRITE[a]) return { ok: true, data: WRITE[a](ctx, body, a) };
    return { ok: false, error: 'unknown admin action' };
  } catch (err) { return { ok: false, error: String(err.message || err) }; }
}
function editStatusRows_() { var sh = sheet_(SH.EDIT), last = sh.getLastRow(); return last > 1 ? sh.getRange(2, 1, last - 1, 19).getDisplayValues() : []; }
function claimRows_() { var sh = sheet_(SH.CLAIM), last = sh.getLastRow(); return last > 1 ? sh.getRange(2, 1, last - 1, 14).getDisplayValues() : []; }
var OPEN_ST = ['待審核', '需人工', '待第二位確認'];
/** p7：只讀「狀態」幾欄、算好數字就快取 20 秒（寫入時 bumpVersion_ 會立刻換新）。後台按鈕的數字、每分鐘輪詢、後台摘要都共用這份。 */
function rowsFromFirst_(sh, ncols, statusCol, pred) {
  var last = sh.getLastRow(); if (last < 2) return { off: 0, rows: [] };
  var st = sh.getRange(2, statusCol, last - 1, 1).getDisplayValues(), first = -1;
  for (var i = 0; i < st.length; i++) if (pred(st[i][0])) { first = i; break; }
  if (first < 0) return { off: 0, rows: [] };
  return { off: first, rows: sh.getRange(first + 2, 1, last - 1 - first, ncols).getDisplayValues() }; // 待處理的通常是最新的幾列，只讀這段
}
function adminCountsRaw_() {
  return cached_('acounts', 20, function () {
    var out = { queue: 0, relations: 0, owners: 0, second: [], at: now_() }, cs = ss_().getSheetByName(SH.CLAIM), es = ss_().getSheetByName(SH.EDIT), n;
    if (cs && (n = cs.getLastRow()) > 1) cs.getRange(2, 10, n - 1, 1).getDisplayValues().forEach(function (r) { if (r[0] === '待審核' || r[0] === '待完成') out.queue++; else if (r[0] === '停權') out.owners++; });
    if (es && (n = es.getLastRow()) > 1) {
      var ty = es.getRange(2, 3, n - 1, 1).getDisplayValues(), st = es.getRange(2, 13, n - 1, 3).getDisplayValues();
      for (var i = 0; i < st.length; i++) {
        var s0 = st[i][0], rep = ty[i][0] === '關聯回報';
        if (rep) { if (s0 === '待審核') out.relations++; } else if (OPEN_ST.indexOf(s0) >= 0) out.queue++;
        if (s0 === '待第二位確認') out.second.push(firstApprover_(st[i][2]));
      }
    }
    return out;
  });
}
function adminCounts_(ctx) {
  var c = adminCountsRaw_(), mine = c.second.filter(function (f) { return f !== ctx.uid; }).length;
  return { counts: { queue: c.queue, relations: c.relations, owners: c.owners }, total: c.queue + c.relations, needsMySecond: mine, at: c.at, version: VERSION };
}
function editorsCount_() {
  var c = CacheService.getScriptCache(), v = c.get('sheditors');
  if (v === null || v === undefined) { try { v = String(ss_().getEditors().length); } catch (e) { v = '-1'; } try { c.put('sheditors', v, 600); } catch (e) { } }
  return +v;
}
function adminSummary_(ctx) {
  var cn = adminCounts_(ctx), c = CacheService.getScriptCache(), l = admins_();
  return { admin: ctx.admin.label, uid: ctx.uid.slice(0, 8) + '…', role: ctx.admin.role, version: VERSION, fresh: ctx.fresh, twoAdmin: l.length >= 2, needsMySecond: cn.needsMySecond,
    counts: cn.counts, total: cn.total, at: cn.at, sheetEditors: editorsCount_(), safeBrowsing: !!prop_('SAFE_BROWSING_API_KEY', ''), alertEmail: prop_('ALERT_EMAIL', '') ? '已設定' : '（未設定：寄給指令碼擁有者）', mode: fillMode_(),
    admins: l.map(function (x) { return { u: x.u, uid: x.u.slice(0, 10) + '…', label: x.label, role: x.role, added: x.added, last: c.get('alast:' + x.u) || '', me: x.u === ctx.uid }; }) };
}
/** p7：一次回傳「摘要＋目前分頁資料」，網站進後台只要 1 次往返（以前是摘要→分頁資料，兩次依序）。 */
function adminHome_(ctx, b) {
  var out = { summary: adminSummary_(ctx) }, tab = str_(b.tab), M = { queue: adminQueue_, events: adminEvents_, relations: adminRelations_, owners: adminSuspensions_ };
  if (M[tab]) { out.tabKey = tab; out.tabData = M[tab](ctx, b); }
  return out;
}
/** 場次整理表原始資料（在別的檔案；開檔很慢）：快取 2 分鐘，要求 fresh 時略過。 */
function evRawC_(ev, fresh) {
  var mk = function () { var E = readEvent_(ev), fn = ''; try { fn = E.sheet.getParent().getName(); } catch (e) { } return { hdr: E.hdr, rows: E.rows, fileName: fn }; };
  var d = fresh ? mk() : cached_('evraw:' + ev.code, 120, mk); return { hdr: d.hdr, hm: headerMap_(d.hdr), rows: d.rows, fileName: d.fileName };
}
function firstApprover_(revNote) { var m = str_(revNote).match(/一審:(u_[A-Za-z0-9_-]+)/); return m ? m[1] : ''; }
function adminQueue_(ctx, b) {
  b = b || {};
  var db = readDbC_(), idx = cached_('index', CACHE_TTL, buildIndex_), byId = {}; idx.owners.forEach(function (o) { byId[o[0]] = o; });
  var nm = function (id) { return (byId[id] && byId[id][1]) || id; };
  var cl = rowsFromFirst_(sheet_(SH.CLAIM), 14, 10, function (s0) { return CLAIM_OPEN_ST.indexOf(s0) >= 0; }).rows.filter(function (r) { return CLAIM_OPEN_ST.indexOf(r[9]) >= 0; });
  var EDR = rowsFromFirst_(sheet_(SH.EDIT), 19, 13, function (s0) { return OPEN_ST.indexOf(s0) >= 0; });
  // 只掃一次主資料庫，且只看這些待審項目牽涉到的攤主（以前是每筆待審項目各掃一整張表）
  var need = {}; cl.forEach(function (r) { need[r[2]] = 1; }); EDR.rows.forEach(function (r) { if (OPEN_ST.indexOf(r[12]) >= 0 && r[2] !== '關聯回報') need[r[3]] = 1; });
  var rowsOf = {}; db.rows.forEach(function (r, j) { var id = r[db.idc]; if (need[id]) (rowsOf[id] || (rowsOf[id] = [])).push(j); });
  var knownC = {}, known = function (id) { if (knownC[id]) return knownC[id]; var out = []; (rowsOf[id] || []).forEach(function (j) { var r = db.rows[j]; SNS_COLS.forEach(function (h) { var i = db.hm[normHeader_(h)]; if (i === undefined) return; splitUrls_(r[i]).forEach(function (u) { var k = snsKey_(u); if (k && out.indexOf(k) < 0) out.push(k); }); }); }); return (knownC[id] = out.slice(0, 12)); };
  var cnt = {}; cl.forEach(function (x) { cnt[x[2]] = (cnt[x[2]] || 0) + 1; });
  var claims = cl.map(function (r) { var same = cnt[r[2]];
    return { id: r[0], at: r[1], ownerId: r[2], ownerName: nm(r[2]) || r[3], who: str_(r[4]).slice(0, 8) + '…', whoFull: r[4], method: r[5], proof: r[6], code: r[7], note: str_(r[8]).split('｜')[0], status: r[9], match: /相符/.test(r[8]), competing: same > 1 ? same : 0, known: known(r[2]) }; });
  claims.sort(function (a, b) { return str_(b.at).localeCompare(str_(a.at)); }); // 新的在前（含待完成，不自動過期）
  var E = {}, evOf = function (code) { if (!(code in E)) { var ev = findEvent_(code); try { E[code] = ev ? evRawC_(ev, b.fresh) : null; } catch (x) { E[code] = null; } } return E[code]; };
  var B = {}, order = [];
  EDR.rows.forEach(function (r, i) {
    if (OPEN_ST.indexOf(r[12]) < 0 || r[2] === '關聯回報') return;
    var key = r[18] || r[0], g = B[key]; if (!g) { g = B[key] = { batch: key, type: r[2], ownerId: r[3], ownerName: nm(r[3]), target: r[4], key: r[5], who: adminOf_(r[9]) ? '站長 ' + adminLabel_(r[9]) : str_(r[9]).slice(0, 8) + '…', at: r[1], items: [] }; order.push(key); }
    var cell = '', ev = r[4] === SH.DB ? null : evOf(r[4]);
    if (ev) { var kb = str_(r[5]).split('｜'), loc = locateEventRow_(ev, kb[0], kb[1] || ''), ci = ev.hm[normHeader_(r[6])]; if (loc.row && ci !== undefined) cell = r[4] + '!' + colLetter_(ci) + loc.row; }
    if (r[4] === SH.DB) (rowsOf[r[3]] || []).some(function (j) { var x = db.rows[j]; if (!r[5] || x[db.nc] === r[5]) { var ci2 = db.hm[normHeader_(r[6])]; if (ci2 !== undefined) { cell = SH.DB + '!' + colLetter_(ci2) + (j + 2); return true; } } return false; });
    if (!cell && r[4] === SH.DB && /新增主資料列/.test(r[11])) cell = SH.DB + '（核准後新增一列）';
    var flags = []; splitUrls_(r[8]).forEach(function (u) { var host = hostOf_(u), dom = FIELD_DOMAINS[r[6]];
      flags.push(dom ? (domainIn_(host, dom) ? ['ok', '✓ 符合此欄網域白名單'] : ['bad', '✗ 不在白名單']) : (domainIn_(host, KNOWN_DOMAINS) ? ['ok', '✓ 常見網域'] : ['warn', '⚠ 首次出現的網域']));
      if (/(^|\.)xn--/.test(host)) flags.push(['bad', '✗ 國際化網域（可能仿冒）']);
      flags.push(/Safe Browsing OK/.test(r[11]) ? ['ok', '✓ Safe Browsing OK'] : ['warn', 'Safe Browsing 未檢查']); });
    var first = firstApprover_(r[14]);
    var item = { id: r[0], row: EDR.off + i + 2, field: r[6], old: r[7], val: r[8], risk: +r[10] || 0, notes: str_(r[11]).split('｜').filter(Boolean), status: r[12], sensitive: /需二次驗證/.test(r[11]),
      cell: cell, flags: flags, firstBy: first ? adminLabel_(first) : '', firstIsMe: first === ctx.uid, revNote: r[14] };
    if (r[2] === '寄攤' || r[2] === '寄攤取消') { try { item.consign = JSON.parse(r[8]); item.consignOld = JSON.parse(r[7]); } catch (e1) { } }
    g.items.push(item);
  });
  var batches = order.map(function (k) { return B[k]; }).sort(function (x, y) { var mx = function (b) { return Math.max.apply(null, b.items.map(function (i) { return i.risk; })); }; return (y.items[0].status === '待第二位確認') - (x.items[0].status === '待第二位確認') || mx(y) - mx(x); });
  return { claims: claims, batches: batches, mode: fillMode_(), twoAdmin: admins_().length >= 2, role: ctx.admin.role, at: now_() };
}
/** 審核：decision = approve（一般欄位，可批次）/ approve2（身分欄位：有 2 位以上站長時為「一審」，由另一位站長「二審」）/ override（擁有者站長覆核，必填備註）/ reject / suspend（認領：停權申請帳號）。
 * 全程持有 Script Lock，並在鎖內重新讀取狀態：已被別人處理的項目會回傳 handled（顯示由誰處理），不會套用兩次。 */
function adminDecide_(ctx, b) {
  var ids = (b.ids || []).map(str_).filter(Boolean).slice(0, 200), dec = str_(b.decision), note = str_(b.note).trim().slice(0, 300), me = ctx.admin, label = me.label, two = admins_().length >= 2;
  if (!ids.length) throw new Error('沒有選取項目');
  if (['approve', 'approve2', 'override', 'reject', 'suspend'].indexOf(dec) < 0) throw new Error('未知的決定');
  if (ids.length > 1 && dec !== 'reject') needFresh_(ctx, '批次核准');
  if (dec === 'approve2' || dec === 'override' || dec === 'suspend') needFresh_(ctx, dec === 'suspend' ? '停權' : '身分欄位核准');
  // 2026-12-25：驗證方式改為選填（站長按一次確認即可套用）
  if (dec === 'override') { if (me.role !== 'owner') throw new Error('只有擁有者站長可以覆核'); /* 2026-12-25：覆核理由改為選填 */ }
  var res = { done: 0, skipped: 0, waiting: 0, handled: [], results: [] };
  var csh = sheet_(SH.CLAIM), cl = claimRows_(), esh = sheet_(SH.EDIT), ed = editStatusRows_();
  ids.forEach(function (id) {
    var ci = -1; for (var i = 0; i < cl.length; i++) if (cl[i][0] === id) { ci = i; break; }
    if (ci >= 0) { // ---- 認領 ----
      var cur = str_(csh.getRange(ci + 2, 10).getValue());
      if (CLAIM_OPEN_ST.indexOf(cur) < 0) { res.handled.push({ id: id, status: cur, by: str_(csh.getRange(ci + 2, 12).getValue()) }); return; }
      var st = dec === 'reject' ? '拒絕' : dec === 'suspend' ? '停權' : '核准';
      csh.getRange(ci + 2, 10).setValue(st); csh.getRange(ci + 2, 11).setValue(now_()); csh.getRange(ci + 2, 12).setValue(safeCell_('站長 ' + label + (note ? '：' + note : '')));
      if (dec === 'suspend') suspend_(cl[ci][4], false, '站長 ' + label, note);
      alog_(ctx.uid, '認領' + st, cl[ci][2] + ' ' + cl[ci][3], '', cur, st, SH.CLAIM + '!J' + (ci + 2), '', id, note); res.done++; return;
    }
    var ei = -1; for (var j = 0; j < ed.length; j++) if (ed[j][0] === id) { ei = j; break; }
    if (ei < 0) { res.skipped++; res.results.push({ id: id, ok: false, error: '找不到申請' }); return; }
    var n = ei + 2, r = editRow_(n), stt = str_(r.status);
    if (OPEN_ST.indexOf(stt) < 0) { res.handled.push({ id: id, status: stt, by: handledBy_(r.revNote) }); return; }
    var sens = /需二次驗證/.test(str_(r.notes)), tag = '｜' + now_() + ' ';
    if (dec === 'reject') { setEdit_(n, { status: '拒絕', revAt: now_(), revNote: str_(r.revNote) + tag + '拒絕 by 站長 ' + label + (note ? '：' + note : '') }); alog_(ctx.uid, '拒絕', r.owner + ' ' + r.key, r.field, r.old, r.val, '', r.batch, id, note); res.done++; return; }
    if (dec === 'suspend') { res.skipped++; return; }
    var revNote = str_(r.revNote);
    // 2026-12-25：站長（含擁有者站長）核准即直接套用，不再等待第二位站長確認；批次「核准」也包含身分欄位。
    if (sens) {
      if (dec === 'override') revNote += tag + '二次驗證OK（擁有者覆核 by 站長 ' + label + '）：' + note;
      else revNote += tag + '二次驗證OK（站長 ' + label + ' 核准' + (stt === '需人工' ? '，重審需人工項目' : '') + '）' + (note ? '：' + note : '');
    } else revNote += tag + '核准 by 站長 ' + label + (note ? '：' + note : '');
    setEdit_(n, { status: '核准', revAt: now_(), revNote: revNote });
    var ap = applyRow_(n, true); var after = editRow_(n);
    alog_(ctx.uid, ap.ok ? (dec === 'override' ? '擁有者覆核套用' : '核准套用') : '核准（需人工）', r.owner + ' ' + r.key, r.field, r.old, r.val, ap.where || '', r.batch, id, ap.ok ? note : ap.error);
    res.results.push({ id: id, ok: !!ap.ok, where: ap.where || '', error: ap.error || '', status: after.status }); ap.ok ? res.done++ : res.skipped++;
  });
  bumpVersion_(); return res;
}
function handledBy_(revNote) { var m = str_(revNote).match(/(?:by|一審:u_[A-Za-z0-9_-]+) 站長 ([^｜：）]+)[^｜]*$/); if (m) return '站長 ' + m[1]; var x = str_(revNote).split('｜').filter(Boolean).pop(); return x || '（試算表）'; }
/** 復原：ids（修改申請ID）或 batch（整批，含攤主合併）。只有目前值仍等於當初寫入的值才會還原。 */
function adminRevert_(ctx, b) {
  var ed = editStatusRows_(), ids = (b.ids || []).map(str_), batch = str_(b.batch), res = { ok: 0, fail: 0, already: 0 };
  if (batch) needFresh_(ctx, '整批復原');
  for (var i = ed.length - 1; i >= 0; i--) {
    var r = ed[i]; if (!(ids.indexOf(r[0]) >= 0 || (batch && r[18] === batch))) continue;
    var cur = str_(sheet_(SH.EDIT).getRange(i + 2, E_COL.status).getValue());
    if (cur !== '已套用') { res.already++; continue; }
    var x = revertRow_(i + 2, true); x.ok ? res.ok++ : res.fail++;
    alog_(ctx.uid, x.ok ? '復原' : '復原失敗', r[3] + ' ' + r[5], r[6], r[8], r[16], r[15], r[18], r[0], x.ok ? '' : '此格之後又被修改，需人工');
  }
  if (batch) [[SH.MAP, 5, 6], [SH.REL, 10, 9]].forEach(function (t) { var sh = ss_().getSheetByName(t[0]); if (!sh || sh.getLastRow() < 2) return;
    sh.getRange(2, t[1], sh.getLastRow() - 1, 1).getValues().forEach(function (v, k) { if (v[0] === batch) sh.getRange(k + 2, t[2]).setValue('已復原'); }); });
  bumpVersion_(); return res;
}
/** 站長直接修改主資料：與攤主相同的驗證（白名單、縮網址、公式注入、風險、Safe Browsing）；一般欄位立即套用並記錄（可復原）；
 * 身分欄位在有 2 位以上站長時改為「待第二位確認」。 */
function adminOwnerEdit_(ctx, b) {
  var id = str_(b.ownerId); if (!/^C\d{5,}$/.test(id)) throw new Error('攤主ID 格式錯誤');
  var P = prepareDbEdit_(id, b.rowName, b.changes, '站長 ' + ctx.admin.label); if (!P.prepared.length) return { applied: 0, waiting: 0, failed: [] };
  if (P.prepared.some(function (p) { return p.vf.sensitive; })) needFresh_(ctx, '修改身分欄位');
  var batch = newId_('B');
  return adminApplyPrepared_(ctx, P.prepared, batch, function (p, st, revNote) {
    return [newId_('AD'), now_(), '主資料修改', id, SH.DB, safeCell_(P.key), p.f, safeCell_(p.old), safeCell_(p.vf.value), ctx.uid, p.vf.risk, p.vf.notes.concat([P.sbNote, '站長直接修改']).concat(P.newRow ? ['新增主資料列'] : []).join('｜'), st, now_(), revNote, '', '', '', batch];
  }, id + ' ' + P.key);
}
function adminApplyPrepared_(ctx, prepared, batch, mkRow, target) {
  var two = admins_().length >= 2, sh = sheet_(SH.EDIT), out = { applied: 0, waiting: 0, failed: [], batch: batch, items: [] }, label = ctx.admin.label, tag = now_() + ' ';
  // 攤位名稱先套用（新列模式時讓同批其他欄位找得到新列）
  prepared.sort(function (x, y) { return (y.f === '攤位名稱') - (x.f === '攤位名稱'); });
  prepared.forEach(function (p) {
    var sens = !!p.vf.sensitive, st, revNote;
    // 2026-12-25：站長直接修改直接套用，不再待第二位確認
    { st = '核准'; revNote = tag + (sens ? '二次驗證OK（唯一站長 ' + label + ' 直接修改）' : '站長直接修改 by 站長 ' + label); }
    sh.appendRow(mkRow(p, st, revNote)); var n = sh.getLastRow(), rid = str_(sh.getRange(n, 1).getValue());
    if (st === '待第二位確認') { out.waiting++; alog_(ctx.uid, '直接修改（待第二位確認）', target, p.f, p.old, p.vf.value, '', batch, rid, ''); out.items.push({ id: rid, field: p.f, status: st }); return; }
    var ap = applyRow_(n, true);
    alog_(ctx.uid, ap.ok ? '直接修改' : '直接修改失敗', target, p.f, p.old, p.vf.value, ap.where || '', batch, rid, ap.ok ? '' : ap.error);
    if (ap.ok) out.applied++; else out.failed.push(p.f + '：' + ap.error);
    out.items.push({ id: rid, field: p.f, status: ap.ok ? '已套用' : '需人工', where: ap.where || '' });
  });
  bumpVersion_(); return out;
}
/** 站長直接修改場次整理表（任何攤位，含販售資訊），套用時仍檢查「目前值＝讀取時的值」避免覆蓋別人同時的修改。 */
function adminEventEdit_(ctx, b) {
  var code = str_(b.event), ev = findEvent_(code); if (!ev) throw new Error('此場次不在整理中清單');
  var booth = str_(b.booth), E = readEvent_(ev), loc = locateEventRow_(E, booth, str_(b.boothNo)); if (loc.error) throw new Error(loc.error);
  var row = E.rows[loc.index], changes = b.changes || {}, fields = Object.keys(changes), urls = []; if (fields.length > 40) throw new Error('一次最多 40 欄');
  var expect = b.expect || {};
  var prepared = fields.map(function (f) {
    f = exactField_(f, EVENT_EDITABLE, '此欄不可寫入：');
    var ci = E.hm[normHeader_(f)]; if (ci === undefined || isLockedHeader_(E.hdr[ci], false)) throw new Error('此欄不可寫入：' + f);
    var old = row[ci]; if (f in expect && str_(expect[f]).trim() !== str_(old).trim()) throw new Error(f + '：整理表此格剛被別人修改過，請重新載入後再改');
    var vf = validateField_(f, changes[f], old); if (!vf.ok) throw new Error(f + '：' + vf.block);
    if (f === '縮圖[請備註]' && vf.value) { var fid = driveId_(vf.value), st = fid ? thumbStatus_(fid) : 'BAD_LINK'; if (st !== 'PUBLIC') throw new Error('縮圖連結無法公開檢視（' + st + '）'); }
    if (sameVal_(f, vf.value, old)) return null; splitUrls_(vf.value).forEach(function (u) { urls.push(u); }); return { f: f, old: old, vf: vf };
  }).filter(Boolean);
  if (!prepared.length) return { applied: 0, waiting: 0, failed: [] };
  var sb = safeBrowsing_(urls); if (sb.bad.length) throw new Error('連結被判定為危險網站，已拒絕：' + sb.bad.join('、'));
  if (prepared.some(function (p) { return p.vf.sensitive; })) needFresh_(ctx, '修改身分欄位');
  var lg = readLog_(), C = lg.C, oid = ''; lg.rows.forEach(function (r) { if (r[C.ev] === code && normName_(r[C.name]) === normName_(booth)) oid = r[C.id]; });
  var batch = newId_('B'), sbNote = sb.checked ? 'Safe Browsing OK' : 'Safe Browsing 未檢查';
  var out = adminApplyPrepared_(ctx, prepared, batch, function (p, st, revNote) {
    return [newId_('AE'), now_(), '場次填寫', oid, code, safeCell_(booth + (b.boothNo ? '｜' + b.boothNo : '')), p.f, safeCell_(p.old), safeCell_(p.vf.value), ctx.uid, p.vf.risk, p.vf.notes.concat([sbNote, '站長直接修改']).join('｜'), st, now_(), revNote, '', '', '', batch];
  }, code + ' ' + booth);
  CacheService.getScriptCache().remove('ev:' + code + '@' + version_()); return out;
}
/** 關聯判定：merge（B 併入 A：B 的所有列改成 A 的攤主ID、寫入 ID 合併對照，整批可復原）／unrelated（確認無關，不再顯示微弱關聯）／skip。 */
function adminRelationDecide_(ctx, b) {
  var A = str_(b.a), B = str_(b.b), dec = str_(b.decision), note = str_(b.note).slice(0, 300);
  if (!/^C\d{5,}$/.test(A) || !/^C\d{5,}$/.test(B) || A === B) throw new Error('攤主ID 格式錯誤');
  var mm = mergeMap_(); if (mm[A] || mm[B]) throw new Error('其中一個攤主已被合併過（' + (mm[A] ? A + '→' + mm[A] : B + '→' + mm[B]) + '）');
  var rs = ensureTab_(SH.REL, REL_HDR), batch = newId_('RM'), rid = newId_('RJ');
  if (dec === 'unrelated' || dec === 'skip') {
    rs.appendRow([rid, now_(), A, B, dec === 'unrelated' ? '無關' : '略過', ctx.uid, safeCell_(ctx.admin.label), safeCell_(note), '有效', '']);
    closeReports_(A, B, ctx.admin.label + '：' + (dec === 'unrelated' ? '確認無關' : '略過'));
    alog_(ctx.uid, dec === 'unrelated' ? '關聯：確認無關' : '關聯：略過', A + ' × ' + B, '', '', '', SH.REL, '', rid, note); bumpVersion_(); return { ok: true, id: rid };
  }
  if (dec !== 'merge') throw new Error('未知的判定');
  needFresh_(ctx, '合併攤主');
  if (!b.force) { var rl = ss_().getSheetByName(SH.REL); if (rl && rl.getLastRow() > 1 && rl.getRange(2, 1, rl.getLastRow() - 1, REL_HDR.length).getDisplayValues().some(function (r) { return r[4] === '無關' && r[8] === '有效' && ((r[2] === A && r[3] === B) || (r[2] === B && r[3] === A)); })) throw new Error('UNRELATED:這兩位已被判定為「無關」（例如拆分後）。若確定要合併，請再確認一次'); }
  var db = readDb_(), lg = readLog_(), rows = [], now = now_();
  db.rows.forEach(function (r, i) { if (r[db.idc] === B) { var where = SH.DB + '!' + colLetter_(db.idc) + (i + 2); db.sheet.getRange(i + 2, db.idc + 1).setValue(A); rows.push([newId_('MG'), now, '攤主合併', A, SH.DB, safeCell_(r[db.nc]), '攤主ID', B, A, ctx.uid, 0, '合併 ' + B + ' → ' + A, '已套用', now, '站長 ' + ctx.admin.label + (note ? '：' + safeCell_(note) : ''), where, B, now, batch]); } });
  lg.rows.forEach(function (r, i) { if (r[lg.C.id] === B) { var where = SH.LOG + '!' + colLetter_(lg.C.id) + (i + 2); lg.sheet.getRange(i + 2, lg.C.id + 1).setValue(A); rows.push([newId_('MG'), now, '攤主合併', A, SH.LOG, safeCell_(r[lg.C.rid]), '攤主ID', B, A, ctx.uid, 0, '合併 ' + B + ' → ' + A, '已套用', now, '站長 ' + ctx.admin.label, where, B, now, batch]); } });
  if (!rows.length) throw new Error('找不到攤主 ' + B + ' 的任何資料列');
  var es = sheet_(SH.EDIT); es.getRange(es.getLastRow() + 1, 1, rows.length, 19).setValues(rows);
  ensureTab_(SH.MAP, MAP_HDR).appendRow([B, A, now, ctx.uid, batch, '有效']);
  rs.appendRow([rid, now, A, B, '合併', ctx.uid, safeCell_(ctx.admin.label), safeCell_(note), '有效', batch]);
  closeReports_(A, B, ctx.admin.label + '：已合併');
  alog_(ctx.uid, '合併攤主', B + ' → ' + A, '攤主ID', B, A, rows.length + ' 列', batch, rid, note);
  bumpVersion_(); return { ok: true, moved: rows.length, batch: batch };
}
function closeReports_(A, B, memo) {
  var sh = sheet_(SH.EDIT), ed = editStatusRows_();
  ed.forEach(function (r, i) { if (r[2] === '關聯回報' && r[12] === '待審核' && ((r[3] === A && r[5] === B) || (r[3] === B && r[5] === A))) { sh.getRange(i + 2, E_COL.status).setValue('已套用'); sh.getRange(i + 2, E_COL.revNote).setValue(safeCell_(memo)); sh.getRange(i + 2, E_COL.revAt).setValue(now_()); } });
}
/* ============================== p8：拆分攤主（把被錯誤歸在一起的不同攤主分開） ==============================
 * 做法：以「攤名」為單位分組。同一個攤名在「新攤位資料庫」的列與「場次出展紀錄」的列會一起搬走。
 * 一組留在原本的攤主ID，其餘每組取得新的攤主ID；組與組之間自動記錄為「無關」（關聯判定），之後不會再被自動關聯／誤合併。
 * 每一格變更都寫進「修改申請」（類型＝攤主拆分，同一個批次ID），可在稽核紀錄整批復原。 */
var SPLIT_MAX_GROUPS = 6, SPLIT_MAX_NAMES = 60;
/** 攤主 id 目前所有攤名（主資料庫列＋出展紀錄），以 normName_ 去重；db／lg 可用快取版或即時版。 */
function ownerParts_(id, db, lg) {
  var P = { order: [], disp: {}, db: {}, log: {} }, C = lg.C;
  function reg(n) { var k = normName_(n); if (!k) return ''; if (!P.disp[k]) { P.disp[k] = str_(n).trim(); P.order.push(k); P.db[k] = []; P.log[k] = []; } return k; }
  db.rows.forEach(function (r, i) { if (r[db.idc] !== id) return; var k = reg(r[db.nc]); if (k) P.db[k].push(i); });
  lg.rows.forEach(function (r, i) { if (r[C.id] !== id) return; var k = reg(r[C.name]); if (k) P.log[k].push(i); });
  return P;
}
/** 檢查並整理分組：回傳 { groups: [[normKey…]…], rest: [normKey…] }（沒被列到的攤名＝rest，之後併入「保留」那組）。 */
function splitGroups_(P, groupsIn) {
  if (!Array.isArray(groupsIn)) throw new Error('請選擇要拆開的攤名');
  var seen = {}, groups = [];
  groupsIn.slice(0, SPLIT_MAX_GROUPS + 1).forEach(function (g) {
    var out = []; (Array.isArray(g) ? g : []).slice(0, SPLIT_MAX_NAMES + 1).forEach(function (n) {
      var k = normName_(n); if (!k) return; if (!P.disp[k]) throw new Error('這位攤主沒有這個攤名：' + str_(n).slice(0, 40));
      if (seen[k]) throw new Error('同一個攤名不能放在兩組：' + P.disp[k]); seen[k] = 1; out.push(k); });
    if (out.length) groups.push(out);
  });
  if (groups.length < 2) throw new Error('至少要分成 2 組（每組至少 1 個攤名）');
  if (groups.length > SPLIT_MAX_GROUPS) throw new Error('一次最多分成 ' + SPLIT_MAX_GROUPS + ' 組');
  return { groups: groups, rest: P.order.filter(function (k) { return !seen[k]; }) };
}
/** 拆分計畫（不寫入）：每組的攤名、主資料列、出展場次、筆名、SNS，以及認領／待審核申請的影響。 */
function splitPlan_(id, groupsIn, keepIn, db, lg) {
  var mm = mergeMap_(); if (mm[id]) throw new Error('這個攤主已被合併到 ' + resolveId_(id, mm) + '，請改用合併後的攤主ID');
  var P = ownerParts_(id, db, lg), G = splitGroups_(P, groupsIn), C = lg.C;
  var keep = (keepIn === undefined || keepIn === null || keepIn === '') ? -1 : +keepIn;
  if (!(keep >= 0 && keep < G.groups.length)) { keep = 0; var best = -1; G.groups.forEach(function (g, i) { var n = 0; g.forEach(function (k) { n += P.log[k].length + P.db[k].length; }); if (n > best) { best = n; keep = i; } }); }
  G.groups[keep] = G.groups[keep].concat(G.rest);
  var out = { ownerId: id, keep: keep, groups: [], warnings: [], claims: [], rest: G.rest.map(function (k) { return P.disp[k]; }) };
  G.groups.forEach(function (g, gi) {
    var o = { index: gi, keep: gi === keep, names: g.map(function (k) { return P.disp[k]; }), dbRows: [], dbN: 0, logN: 0, events: [], pens: [], sns: [] }, evSeen = {}, penSeen = {}, snsSeen = {};
    g.forEach(function (k) {
      P.db[k].forEach(function (i) { var r = db.rows[i]; o.dbN++; var pen = str_(r[db.hm[normHeader_('筆名')]]).trim(); if (pen && !penSeen[pen]) { penSeen[pen] = 1; o.pens.push(pen); }
        if (o.dbRows.length < 8) o.dbRows.push({ row: i + 2, name: str_(r[db.nc]) });
        SNS_COLS.forEach(function (h) { var j = db.hm[normHeader_(h)]; if (j === undefined || !r[j]) return; splitUrls_(r[j]).forEach(function (u) { var s = snsKey_(u); if (s && !snsSeen[s]) { snsSeen[s] = 1; if (o.sns.length < 24) o.sns.push(s); } }); }); });
      P.log[k].forEach(function (i) { o.logN++; var e = str_(lg.rows[i][C.ev]); if (e && !evSeen[e]) { evSeen[e] = 1; o.events.push(e); } });
    });
    out.groups.push(o);
  });
  var nameGroup = {}; out.groups.forEach(function (o, gi) { o.names.forEach(function (n) { nameGroup[normName_(n)] = gi; }); });
  claimRows_().forEach(function (r) { if (r[2] !== id || r[9] !== '核准') return; var gi = nameGroup[normName_(r[3])];
    out.claims.push({ who: str_(r[4]).slice(0, 10), name: str_(r[3]), group: gi === undefined ? -1 : gi }); });
  if (out.claims.length) out.warnings.push('此攤主已有 ' + out.claims.length + ' 位認領者；認領留在「保留」那組的攤主ID。拆出去的組會是新的、尚未有人認領的攤主。');
  out.claims.forEach(function (c) { if (c.group >= 0 && c.group !== keep) out.warnings.push('認領者（' + c.who + '）認領的攤名「' + c.name + '」在被拆出去的組；建議改選保留該組。'); });
  if (ownerSuspended_(id)) out.warnings.push('此攤主目前被鎖定（停權／鎖定中）。');
  var open = 0; rowsFromFirst_(sheet_(SH.EDIT), 19, 13, function (s0) { return OPEN_ST.indexOf(s0) >= 0; }).rows.forEach(function (r) { if (OPEN_ST.indexOf(r[12]) >= 0 && r[2] === '主資料修改' && r[3] === id) open++; });
  if (open) out.warnings.push('有 ' + open + ' 筆待處理的主資料修改申請；屬於被拆出去的攤名者會自動改指向新攤主ID。');
  return out;
}
function adminSplitPreview_(ctx, b) {
  var id = str_(b.ownerId); if (!/^C\d{5,}$/.test(id)) throw new Error('攤主ID 格式錯誤');
  var db = readDbC_(), lg = readLogC_(), all = ownerParts_(id, db, lg);
  if (b.namesOnly) { // 開啟拆分視窗時：這位攤主所有攤名，各自的資料列數、場次數、筆名、SNS
    var hm = db.hm, names = all.order.map(function (k) {
      var o = { name: all.disp[k], dbN: all.db[k].length, logN: all.log[k].length, pens: [], sns: [] }, ss = {};
      all.db[k].forEach(function (i) { var r = db.rows[i], pen = str_(r[hm[normHeader_('筆名')]]).trim(); if (pen && o.pens.indexOf(pen) < 0) o.pens.push(pen);
        SNS_COLS.forEach(function (h) { var j = hm[normHeader_(h)]; if (j === undefined || !r[j]) return; splitUrls_(r[j]).forEach(function (u) { var x = snsKey_(u); if (x && !ss[x] && o.sns.length < 12) { ss[x] = 1; o.sns.push(x); } }); }); });
      return o; });
    return { ownerId: id, names: names };
  }
  return splitPlan_(id, b.groups, b.keep, db, lg);
}
/** 站長核准（或直接）拆分。會取得新的攤主ID、搬移資料列、寫入「無關」判定與稽核紀錄。需 10 分鐘內重新登入。 */
function adminSplitApply_(ctx, b) {
  needFresh_(ctx, '拆分攤主');
  var id = str_(b.ownerId), rid0 = str_(b.reportId), note = str_(b.note).slice(0, 300); if (!/^C\d{5,}$/.test(id)) throw new Error('攤主ID 格式錯誤');
  var rep = null; if (rid0) { var ed0 = editStatusRows_(); for (var q = 0; q < ed0.length; q++) if (ed0[q][0] === rid0) { rep = { n: q + 2, r: ed0[q] }; break; }
    if (!rep || rep.r[2] !== '關聯回報' || rep.r[12] !== '待審核' || rep.r[3] !== id) throw new Error('找不到這筆待審核的拆分申請（可能已被處理）'); }
  var db = readDb_(), lg = readLog_(), plan = splitPlan_(id, b.groups, b.keep, db, lg), C = lg.C, P = ownerParts_(id, db, lg);
  var batch = newId_('SP'), now = now_(), by = '站長 ' + ctx.admin.label + (note ? '：' + safeCell_(note) : ''), rows = [], created = [];
  var gkeys = plan.groups.map(function (o) { return o.names.map(normName_); });
  var newIds = plan.groups.map(function (o, gi) { if (gi === plan.keep) return id; var nid = nextOwnerId_(); created.push({ id: nid, names: o.names }); return nid; });
  var moveTo = {}; gkeys.forEach(function (ks, gi) { ks.forEach(function (k) { if (gi !== plan.keep) moveTo[k] = newIds[gi]; }); });
  Object.keys(moveTo).forEach(function (k) {
    P.db[k].forEach(function (i) { var where = SH.DB + '!' + colLetter_(db.idc) + (i + 2); db.sheet.getRange(i + 2, db.idc + 1).setValue(moveTo[k]);
      rows.push([newId_('SG'), now, '攤主拆分', id, SH.DB, safeCell_(db.rows[i][db.nc]), '攤主ID', id, moveTo[k], ctx.uid, 0, '拆分 ' + id + ' → ' + moveTo[k], '已套用', now, by, where, id, now, batch]); });
    P.log[k].forEach(function (i) { var where = SH.LOG + '!' + colLetter_(C.id) + (i + 2); lg.sheet.getRange(i + 2, C.id + 1).setValue(moveTo[k]);
      rows.push([newId_('SG'), now, '攤主拆分', id, SH.LOG, safeCell_(lg.rows[i][C.rid]), '攤主ID', id, moveTo[k], ctx.uid, 0, '拆分 ' + id + ' → ' + moveTo[k], '已套用', now, by, where, id, now, batch]); });
  });
  if (!rows.length) throw new Error('沒有任何資料列需要搬移');
  var es = sheet_(SH.EDIT); es.getRange(es.getLastRow() + 1, 1, rows.length, 19).setValues(rows);
  // 待處理的主資料修改：屬於被搬走攤名者改指向新攤主ID
  var redirected = 0; editStatusRows_().forEach(function (r, i) { if (r[2] !== '主資料修改' || r[3] !== id || OPEN_ST.indexOf(r[12]) < 0) return; var to = moveTo[normName_(r[5])]; if (to) { es.getRange(i + 2, E_COL.owner).setValue(to); redirected++; } });
  // 無關判定：保留組與每個新攤主、新攤主彼此之間（之後不會再被自動關聯或誤合併）
  var rs = ensureTab_(SH.REL, REL_HDR), rel = [], label = safeCell_(ctx.admin.label);
  for (var i = 0; i < newIds.length; i++) for (var j = i + 1; j < newIds.length; j++) {
    var pa = newIds[j] === id ? newIds[j] : newIds[i], pb = pa === newIds[i] ? newIds[j] : newIds[i]; // 保留的原攤主ID放在 A 欄
    rel.push([newId_('RJ'), now, pa, pb, '無關', ctx.uid, label, safeCell_('拆分自 ' + id + (note ? '：' + note : '')), '有效', batch]); }
  rs.getRange(rs.getLastRow() + 1, 1, rel.length, REL_HDR.length).setValues(rel);
  var hid = !!hiddenNames_()[id]; if (hid) created.forEach(function (c) { ensureTab_(SH.NAMEVIS, NV_HDR).appendRow([c.id, '隱藏', now, safeCell_('站長 ' + ctx.admin.label), '拆分自 ' + id + '（沿用「隱藏舊攤名」）']); });
  if (rep) { es.getRange(rep.n, E_COL.status).setValue('已套用'); es.getRange(rep.n, E_COL.revAt).setValue(now); es.getRange(rep.n, E_COL.revNote).setValue(safeCell_(ctx.admin.label + '：已拆分 → ' + created.map(function (c) { return c.id; }).join('、'))); }
  alog_(ctx.uid, '拆分攤主', id, '攤主ID', id, created.map(function (c) { return c.id + '（' + c.names.join('、') + '）'; }).join('；'), rows.length + ' 列', batch, rid0, (note ? note + '｜' : '') + '保留組：' + plan.groups[plan.keep].names.join('、') + (redirected ? '｜待處理申請改指向 ' + redirected + ' 筆' : ''));
  bumpVersion_();
  return { ok: true, batch: batch, keep: id, created: created, moved: rows.length, redirected: redirected };
}
function adminSplitReject_(ctx, b) {
  var rid = str_(b.reportId), note = str_(b.note).slice(0, 300), ed = editStatusRows_(), sh = sheet_(SH.EDIT);
  for (var i = 0; i < ed.length; i++) if (ed[i][0] === rid) {
    if (ed[i][2] !== '關聯回報' || ed[i][12] !== '待審核') throw new Error('這筆申請已被處理');
    sh.getRange(i + 2, E_COL.status).setValue('拒絕'); sh.getRange(i + 2, E_COL.revAt).setValue(now_()); sh.getRange(i + 2, E_COL.revNote).setValue(safeCell_(ctx.admin.label + '：不拆分' + (note ? '（' + note + '）' : '')));
    alog_(ctx.uid, '拒絕拆分申請', ed[i][3], '', '', '', SH.EDIT, '', rid, note); bumpVersion_(); return { ok: true };
  }
  throw new Error('找不到這筆申請');
}
function adminRelations_(ctx) {
  var out = { decisions: [], reports: [] }, rs = ss_().getSheetByName(SH.REL);
  if (rs && rs.getLastRow() > 1) rs.getRange(2, 1, rs.getLastRow() - 1, REL_HDR.length).getDisplayValues().forEach(function (r) { out.decisions.push({ id: r[0], at: r[1], a: r[2], b: r[3], decision: r[4], by: r[6], note: r[7], status: r[8], batch: r[9] }); });
  rowsFromFirst_(sheet_(SH.EDIT), 19, 13, function (s0) { return s0 === '待審核'; }).rows.forEach(function (r) { if (r[2] === '關聯回報' && r[12] === '待審核') { var rp = { id: r[0], at: r[1], a: r[3], b: r[5], kind: r[6], note: r[8] }; if (r[6] === '應拆分') { try { rp.groups = JSON.parse(r[7]); } catch (e) { rp.groups = []; } rp.b = ''; } out.reports.push(rp); } });
  out.merged = mergeMap_(); return out;
}
function adminSuspensions_() {
  return rowsFromFirst_(sheet_(SH.CLAIM), 14, 10, function (s0) { return s0 === '停權'; }).rows.filter(function (r) { return r[9] === '停權'; }).map(function (r) { return { id: r[0], target: r[4] === '*' ? r[2] : r[4], kind: r[4] === '*' ? '攤主鎖定' : '帳號停權', owner: r[2], at: r[10] || r[1], note: str_(r[11]) || str_(r[8]) }; });
}
function adminSetNameVis_(ctx, b) {
  var id = str_(b.ownerId), r = setNameVis_(ctx.uid, '站長 ' + ctx.admin.label, id, !!b.hidden);
  if (!r.unchanged) alog_(ctx.uid, b.hidden ? '隱藏舊攤名' : '公開舊攤名', id, '使用過的攤名', b.hidden ? '公開' : '隱藏', b.hidden ? '隱藏' : '公開', SH.NAMEVIS, '', '', str_(b.note).slice(0, 200));
  return r;
}
function adminSuspend_(ctx, b) {
  var t = str_(b.target).trim(); needFresh_(ctx, b.restore ? '恢復停權' : '停權');
  var n = suspend_(t, !!b.restore, '站長 ' + ctx.admin.label, b.note); alog_(ctx.uid, b.restore ? '恢復' : '停權／鎖定', t, '', '', '', SH.CLAIM, '', '', b.note); return { n: n };
}
function adminMode_(ctx, b) { var m = b.mode === 'live' ? 'live' : 'queue', old = fillMode_(); setProp_('EVENT_FILL_MODE', m); bumpVersion_(); alog_(ctx.uid, '切換填寫模式', 'EVENT_FILL_MODE', '', old, m, 'Script Properties', '', '', ''); return { mode: m }; }
function adminEvents_(ctx, b) {
  var lg = readLogC_(), C = lg.C, fresh = !!(b && b.fresh), pend = {};
  rowsFromFirst_(sheet_(SH.EDIT), 19, 13, function (s0) { return OPEN_ST.indexOf(s0) >= 0; }).rows.forEach(function (r) { if (OPEN_ST.indexOf(r[12]) >= 0) pend[r[4]] = (pend[r[4]] || 0) + 1; });
  return { mode: fillMode_(), active: activeEvents_().map(function (e) {
    var o = publicEvent_(e); o.url = 'https://docs.google.com/spreadsheets/d/' + e.sheetId + '/edit'; o.tab = e.tab || '';
    try { var E = evRawC_(e, fresh); o.fileName = E.fileName || ''; o.days = eventDaysOf_(e, E); var cnt = {}; E.rows.forEach(function (r) { var k = str_(r[0]).trim(); if (k) cnt[k] = (cnt[k] || 0) + 1; });
      o.booths = Object.keys(cnt).length; o.dups = Object.keys(cnt).filter(function (k) { return cnt[k] > 1; }).slice(0, 20); } catch (x) { o.error = x.message; o.days = eventDaysOf_(e); }
    o.mapped = lg.rows.filter(function (r) { return r[C.ev] === e.code && r[C.id]; }).length; o.pending = pend[e.code] || 0; return o; }) };
}
/** 網站上新增場次／匯入時可用的雲端硬碟資料夾：Script Property ALLOWED_FOLDER_IDS（逗號分隔），未設定＝目前整理中場次整理表所在資料夾。 */
function allowedFolders_() {
  var p = prop_('ALLOWED_FOLDER_IDS', ''); if (p) return p.split(/[,\s]+/).filter(Boolean);
  var out = []; activeEvents_().forEach(function (e) { try { var it = DriveApp.getFileById(e.sheetId).getParents(); while (it.hasNext()) { var id = it.next().getId(); if (out.indexOf(id) < 0) out.push(id); } } catch (x) { } }); return out;
}
/** 只允許擁有者站長、且試算表在允許的資料夾內；否則拒絕（不透露該檔案的任何內容）。 */
function assertDriveScope_(ctx, ids) {
  if (ctx.admin.role !== 'owner') throw new Error('只有擁有者站長可以在網站上新增場次或匯入名單（其他站長請請擁有者操作）');
  var allow = allowedFolders_(); if (!allow.length) throw new Error('尚未設定允許的資料夾（指令碼屬性 ALLOWED_FOLDER_IDS）');
  ids.forEach(function (id) {
    var ok = false; try { var it = DriveApp.getFileById(id).getParents(); while (it.hasNext()) if (allow.indexOf(it.next().getId()) >= 0) ok = true; } catch (e) { ok = false; }
    if (!ok) throw new Error('這份試算表不在允許的雲端硬碟資料夾內（或無法存取）。請把檔案移到整理表所在的資料夾，或請擁有者設定 ALLOWED_FOLDER_IDS');
  });
}
function adminEventAdd_(ctx, b) {
  var code = str_(b.code).trim().toUpperCase(), sid = sheetIdFromUrl_(b.sheetUrl); if (!/^[A-Z0-9_-]{2,16}$/.test(code) || !sid) throw new Error('場次代碼或整理表網址不正確');
  assertDriveScope_(ctx, [sid]);
  var ev = { code: code, name: str_(b.name).slice(0, 80) || code, start: /^\d{4}-\d{2}-\d{2}$/.test(str_(b.start)) ? b.start : '', sheetId: sid, tab: str_(b.tab), status: '整理中' };
  var E = readEvent_(ev); if (str_(E.hdr[0]).trim() !== '攤位名稱') throw new Error('整理表第 1 列 A 欄必須是「攤位名稱」');
  ev.days = clampDays_(b.days) || eventDaysOf_(ev, E);
  var list = activeEvents_().filter(function (e) { return e.code !== code; }); list.push(ev); setActiveEvents_(list);
  alog_(ctx.uid, '新增整理中場次', code, '', '', ev.name + '｜' + sid + '｜' + ev.days + '天', 'ACTIVE_EVENTS', '', '', ''); return { ok: true, booths: E.rows.length, days: ev.days };
}
function adminEventRemove_(ctx, b) { var code = str_(b.code); setActiveEvents_(activeEvents_().filter(function (e) { return e.code !== code; })); alog_(ctx.uid, '移除整理中場次', code, '', '', '', 'ACTIVE_EVENTS', '', '', '只移出清單，不刪任何檔案'); return { ok: true }; }
function adminEventSetDays_(ctx, b) {
  var code = str_(b.code).trim().toUpperCase(), days = clampDays_(b.days); if (!days) throw new Error('天數請選 1、2 或 3');
  var ev = findEvent_(code); if (!ev) throw new Error('非整理中場次：' + code);
  var old = ev.days || '';
  var list = activeEvents_().map(function (e) { if (e.code === code) { e = { code: e.code, name: e.name, start: e.start, sheetId: e.sheetId, tab: e.tab, status: e.status, created: e.created, days: days }; } return e; });
  setActiveEvents_(list); alog_(ctx.uid, '設定場次天數', code, 'days', str_(old), String(days), 'ACTIVE_EVENTS', '', '', '');
  return { ok: true, code: code, days: days };
}
function adminImport_(ctx, b, a) {
  var dry = a === 'admin.importPreview'; if (!dry) needFresh_(ctx, '匯入新場次');
  var src = sheetIdFromUrl_(b.srcUrl), tpl = b.templateCode ? (findEvent_(b.templateCode) || {}).sheetId : sheetIdFromUrl_(b.templateUrl);
  if (!src || !tpl) throw new Error('請提供主辦名單與範本整理表');
  assertDriveScope_(ctx, [src, tpl]);
  var r = importEvent_({ code: str_(b.code).trim().toUpperCase(), name: str_(b.name), start: str_(b.start), srcId: src, templateId: tpl, prefill: b.prefill !== false, dryRun: dry, days: clampDays_(b.days) || undefined });
  if (!dry) alog_(ctx.uid, '匯入新場次', b.code, '', '', JSON.stringify({ booths: r.booths, matched: r.matched }), r.sheetId || '', '', '', '');
  return r;
}
function adminMergeEvent_(ctx, b) { needFresh_(ctx, '場次併入主資料庫'); var s = mergeEventToDb_(str_(b.code), b.policy === 'db_wins' ? 'db_wins' : 'event_wins'); alog_(ctx.uid, '場次併入主資料庫', b.code, '', '', JSON.stringify(s), SH.DB, '', '', b.policy || 'event_wins'); return s; }
function adminRemove_(ctx, b) {
  var u = str_(b.u), l = admins_(), x = adminOf_(u); if (!x) throw new Error('找不到此站長');
  if (u !== ctx.uid && ctx.admin.role !== 'owner') throw new Error('只有擁有者站長可以移除其他站長（自己可以退出）');
  if (x.role === 'owner' && u !== ctx.uid) throw new Error('不能移除擁有者站長');
  needFresh_(ctx, '移除站長');
  setAdmins_(l.filter(function (y) { return y.u !== u; })); alog_(ctx.uid, '移除站長', u, '', x.label, '', 'ADMIN_UIDS', '', '', ''); return { ok: true };
}
function adminSetLabel_(ctx, b) { var l = admins_(), lb = str_(b.label).replace(/[<>]/g, '').trim().slice(0, 20); if (!lb) throw new Error('暱稱不可空白'); l.forEach(function (x) { if (x.u === ctx.uid) x.label = lb; }); setAdmins_(l); alog_(ctx.uid, '修改暱稱', ctx.uid, '', ctx.admin.label, lb, 'ADMIN_UIDS', '', '', ''); return { ok: true }; }
function adminAudit_(ctx, b) {
  var sh = ss_().getSheetByName(SH.ALOG), rows = []; if (!sh || sh.getLastRow() < 2) return { rows: [], total: 0 };
  var v = sh.getRange(2, 1, sh.getLastRow() - 1, ALOG_HDR.length).getDisplayValues(), st = {}, es = ss_().getSheetByName(SH.EDIT), en = es ? es.getLastRow() : 0;
  if (en > 1) { var ei = es.getRange(2, 1, en - 1, 1).getDisplayValues(), est = es.getRange(2, 13, en - 1, 1).getDisplayValues(); for (var k = 0; k < ei.length; k++) st[ei[k][0]] = est[k][0]; }
  var q = normName_(b.q), act = str_(b.kind), from = str_(b.from);
  for (var i = v.length - 1; i >= 0; i--) { var r = v[i];
    if (act && r[3].indexOf(act) < 0) continue; if (from && r[0] < from) continue; if (q && normName_(r.join('|')).indexOf(q) < 0) continue;
    rows.push({ at: r[0], admin: r[2], adminUid: str_(r[1]).slice(0, 8), action: r[3], target: r[4], field: r[5], old: r[6], val: r[7], where: r[8], batch: r[9], ref: r[10], note: r[11], revertable: st[r[10]] === '已套用' && !/^MG/.test(r[10]), batchRevertable: /^RM/.test(r[9]) && /合併/.test(r[3]) });
    if (rows.length >= (b.all ? 5000 : 300)) break; }
  return { rows: rows, total: v.length };
}

/* ============================== 自我檢查（不寫入） ============================== */
function selfTest_() {
  var out = [], t = function (name, cond) { out.push((cond ? '✅ ' : '❌ ') + name); };
  t('HMAC_SECRET 已設定', !!prop_('HMAC_SECRET', '')); t('OAUTH_CLIENT_ID 已設定', !!prop_('OAUTH_CLIENT_ID', ''));
  try { var db = readDb_(); t('新攤位資料庫有攤主ID欄（' + db.rows.length + ' 列）', db.idc !== undefined); } catch (e) { t('新攤位資料庫：' + e.message, false); }
  [SH.LOG, SH.CLAIM, SH.EDIT].forEach(function (n) { t('工作表存在：' + n, !!ss_().getSheetByName(n)); });
  t('複選欄位：「R18, 一般」可正規化、亂填被拒', validateField_('商品年齡分類', 'r-18 全年齡', '').value === '一般, R18' && !validateField_('作品類型 (原創、二創)', '亂寫', '').ok);
  [SH.ALOG, SH.REL, SH.MAP].forEach(function (n) { t('站長分頁：' + n + (ss_().getSheetByName(n) ? '' : '（尚未建立：請執行「🧱 初始化站長功能」）'), !!ss_().getSheetByName(n)); });
  t('站長人數：' + admins_().length + (admins_().length >= 2 ? '（身分欄位需第二位站長確認）' : ''), admins_().length > 0);
  t('twitter.com 與 x.com 視為同一帳號', snsKey_('https://twitter.com/Abc') === snsKey_('https://x.com/abc'));
  t('販售資訊格式檢查（單品＋套組）', salesFormat_('💠新刊【畫冊】').ok && !salesFormat_('新刊 畫冊').ok && salesFormat_('💠套組1\n1. 商品A\n2. 商品B\n💠單品【x】').ok && !salesFormat_('💠套組1').ok);
  try {
    var p3 = parseBoothList_([['攤位編號', '社團名稱', '參加日期'], ['A01', '甲', '三天'], ['B02', '乙', '第三天'], ['C03', '丙', '兩天']], 3);
    var a = p3.booths.filter(function (x) { return x.name === '甲'; })[0], be = p3.booths.filter(function (x) { return x.name === '乙'; })[0], c = p3.booths.filter(function (x) { return x.name === '丙'; })[0];
    t('三天名單：全天進三欄、第三天只進第三天、兩天不含第三天', p3.days === 3 && a.d1.join() === 'A01' && a.d2.join() === 'A01' && a.d3.join() === 'A01' && be.d3.join() === 'B02' && !be.d1.length && c.d1.join() === 'C03' && c.d2.join() === 'C03' && !c.d3.length);
  } catch (e) { t('三天名單解析：' + e.message, false); }
  t('縮網址被拒', !validateField_('IG', 'https://bit.ly/abc', '').ok); t('javascript: 被拒', !validateField_('官方網站', 'javascript:alert(1)', '').ok);
  t('IG 欄位只收 instagram', !validateField_('IG', 'https://evil.example/x', '').ok); t('追蹤參數移除', validateField_('IG', 'https://www.instagram.com/abc/?igsh=xyz', '').value === 'https://www.instagram.com/abc/');
  t('取代身分欄位＝敏感', !!validateField_('TWITTER (1)', 'https://x.com/b', 'https://x.com/a').sensitive); t('公式注入防護', safeCell_('=IMPORTXML("x")').charAt(0) === "'");
  t('變形欄位名稱被拒（twitter(1)）', !validateField_('twitter(1)', 'https://evil.example/', '').ok); t('反斜線網址被拒', !validateField_('FB (1)', 'https://evil.example\\.facebook.com/login', '').ok);
  t('官方網站取代＝身分欄位', !!validateField_('官方網站', 'https://b.example.com/', 'https://a.example.com/').sensitive); t('只接受貼文網址', isPostUrl_('https://x.com/abc/status/1234567890') && !isPostUrl_('https://x.com/abc'));
  try { var ow = ss_().getOwner(); t('試算表擁有者可辨識（站長配對需要）', !!(ow && ow.getEmail())); } catch (e) { t('試算表擁有者可辨識', false); }
  try { var ed = ss_().getEditors().length; t('試算表編輯者 ' + ed + ' 人' + (ed > 1 ? '（⚠ 編輯者可以讀取 HMAC_SECRET、改程式；只在網站審核的站長不要給編輯權）' : ''), true); } catch (e) { }
  t('Drive ID 擷取', driveId_('https://drive.google.com/file/d/1CIfg3f9rdhtmuVLoYaPfCk2gkbBRLy2f/view?usp=drive_link') === '1CIfg3f9rdhtmuVLoYaPfCk2gkbBRLy2f');
  t('寄攤格式：只有寄攤', formatConsignCell_('', 'A01') === 'A01 [寄]');
  t('寄攤格式：既有攤＋寄攤', formatConsignCell_('巳01,巳02', 'A01') === '巳01,巳02、A01 [寄]');
  t('寄攤取消只清 [寄]', clearConsignCell_('巳01,巳02、A01 [寄]') === '巳01,巳02' && clearConsignCell_('A01 [寄]') === '' && clearConsignCell_('巳01,巳02') === '巳01,巳02');
  t('寄攤第三天格式', formatConsignCell_('N38', 'A01') === 'N38、A01 [寄]');
  activeEvents_().forEach(function (ev) { try { var E = readEvent_(ev); t('整理中場次 ' + ev.code + '：' + E.rows.length + ' 列，可填欄位 ' + E.hdr.filter(function (h) { return h && !isLockedHeader_(h, false); }).length, true); } catch (e) { t('整理中場次 ' + ev.code + '：' + e.message, false); } });
  return out;
}
function menuSelfTest() { ui_().alert(selfTest_().join('\n')); }

/**
 * 攤位擺設 — 後端草稿（尚未套用）
 * ------------------------------------------------------------------
 * 說明：這是已合併好的完整 code.gs。攤位擺設的程式已接在最後，doPost 與 doGet 的呼叫也已加好。
 *       在 Apps Script 編輯器把 code.gs 全部內容換成這整份即可。
 * 不會改動既有函式的內容；只新增動作：
 *   POST layout.context  登入攤主：可模擬的場次與攤位、讀取自己的草稿
 *   POST layout.save     登入攤主：匯出（儲存草稿）或 公開
 *   POST layout.upload   登入攤主：把擺設用的圖片存到 Drive，回傳檔案 ID
 *   GET  action=layoutPublic  任何人：讀取某攤位「已公開」的擺設（給之後的 3D 場地導覽用）
 *
 * 儲存位置：同一份「攤位資料庫」試算表，新分頁「攤位擺設」。
 *   一列＝一個場次裡的一個攤位；鍵＝場次代碼＋攤主ID＋攤位號。
 *   草稿與公開分開存：按「匯出」只寫草稿欄；按「公開」同時更新公開欄。
 * 圖片：不把圖片內容寫進儲存格。圖片存到 Drive 資料夾，JSON 裡只記 Drive 檔案 ID。
 * 金鑰：本檔不含任何金鑰。圖片資料夾可用 Script Properties 的 LAYOUT_FOLDER_ID 指定（選填）。
 */

var LAYOUT_SH = '攤位擺設';
var LAYOUT_HDR = ['場次代碼', '攤主ID', '攤位號', '草稿JSON', '草稿更新時間', '公開JSON', '公開時間', '狀態', '最後操作者', '更新時間'];
var LAYOUT_MAX_JSON = 45000;      // 單一儲存格上限 50000 字元，留一點空間
var LAYOUT_MAX_IMG_BYTES = 1500000; // 單張圖片上傳上限約 1.5MB（前端會先縮小）

function layoutSheet_(create) {
  var ss = ss_(), sh = ss.getSheetByName(LAYOUT_SH);
  if (!sh && create) {
    sh = ss.insertSheet(LAYOUT_SH);
    sh.getRange(1, 1, 1, LAYOUT_HDR.length).setValues([LAYOUT_HDR]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
function layoutKey_(ev, owner, booth) { return str_(ev) + '｜' + str_(owner) + '｜' + str_(booth); }
function layoutFindRow_(sh, ev, owner, booth) {
  var n = sh.getLastRow(); if (n < 2) return -1;
  var v = sh.getRange(2, 1, n - 1, 3).getDisplayValues(), k = layoutKey_(ev, owner, booth);
  for (var i = 0; i < v.length; i++) if (layoutKey_(v[i][0], v[i][1], v[i][2]) === k) return i + 2;
  return -1;
}
/** 攤位號：把第一天／第二天／第三天的攤位號合起來，例如「E24」或「E24／F10」。 */
function layoutBoothNo_(b) {
  var a = [b.day1, b.day2, b.day3].map(function (x) { return str_(x).trim(); }).filter(function (x, i, arr) { return x && x !== '—' && arr.indexOf(x) === i; });
  return a.join('／');
}
/** 擁有者檢查：登入者必須是已核准管理這個攤主ID的帳號；而且這個攤主必須在該場次有攤位，攤位號要對得上。 */
function layoutCheckOwner_(uid, ownerId, evCode, boothNo) {
  ownerId = resolveId_(str_(ownerId), mergeMap_());
  if (!/^C\d{5,}$/.test(ownerId)) throw new Error('攤主ID 格式錯誤');
  var me = meInfo_(uid);
  if (me.owned.indexOf(ownerId) < 0) throw new Error('只能編輯自己的攤位');
  if (ownerSuspended_(ownerId)) throw new Error('此攤主目前鎖定中，請聯絡站長');
  var ev = findEvent_(str_(evCode)); if (!ev) throw new Error('這個場次目前不在整理中');
  var d = eventData_(ev.code), hit = null;
  d.booths.forEach(function (b) { if (b.id === ownerId && (!boothNo || layoutBoothNo_(b) === str_(boothNo))) hit = b; });
  if (!hit) throw new Error('這個場次找不到你的攤位，或攤位號不符');
  return { ownerId: ownerId, ev: ev, booth: hit, boothNo: layoutBoothNo_(hit) };
}
/** 登入攤主可以模擬的場次：整理中場次裡有自己攤位的。 */
function layoutMyBooths_(uid) {
  var me = meInfo_(uid), out = [];
  activeEvents_().forEach(function (ev) {
    var d; try { d = eventData_(ev.code); } catch (e) { return; }
    d.booths.forEach(function (b) {
      if (b.id && me.owned.indexOf(b.id) >= 0) out.push({ event: ev.code, eventName: ev.name || ev.code, ownerId: b.id, boothNo: layoutBoothNo_(b), name: b.name });
    });
  });
  return out;
}
function layoutRead_(ev, owner, booth) {
  var sh = layoutSheet_(false); if (!sh) return null;
  var r = layoutFindRow_(sh, ev, owner, booth); if (r < 0) return null;
  var v = sh.getRange(r, 1, 1, LAYOUT_HDR.length).getDisplayValues()[0];
  function pj(s) { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } }
  return { draft: pj(v[3]), draftAt: v[4], pub: pj(v[5]), pubAt: v[6], status: v[7] };
}
/** 檢查送來的擺設資料：格式、大小；圖片不可以是直接塞在 JSON 裡的 data: 內容。 */
function layoutValidate_(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.items)) throw new Error('擺設資料格式錯誤');
  var s = JSON.stringify(data);
  if (s.length > LAYOUT_MAX_JSON) throw new Error('擺設資料太大，請減少物品或圖片');
  if (/data:image\//.test(s)) throw new Error('圖片必須先上傳到雲端硬碟，不能直接存在資料裡');
  if (data.items.length > 300) throw new Error('物品數量太多');
  return s;
}
function layoutFolder_() {
  var id = prop_('LAYOUT_FOLDER_ID', '');
  if (id) return DriveApp.getFolderById(id);
  var ssFile = DriveApp.getFileById(ss_().getId()), p = ssFile.getParents();
  var parent = p.hasNext() ? p.next() : DriveApp.getRootFolder();
  var it = parent.getFoldersByName('攤位擺設圖片');
  return it.hasNext() ? it.next() : parent.createFolder('攤位擺設圖片');
}

/** POST 入口（由 doPost 呼叫）。uid 是已驗證 session 的使用者。 */
function layoutApi_(a, uid, body, lock) {
  rate_(uid, 'layout');
  if (a === 'layout.context') {
    var list = layoutMyBooths_(uid);
    var out = { booths: list, current: null };
    if (body.event && body.ownerId) {
      var c = layoutCheckOwner_(uid, body.ownerId, body.event, body.boothNo);
      var saved = layoutRead_(c.ev.code, c.ownerId, c.boothNo);
      out.current = { event: c.ev.code, eventName: c.ev.name || c.ev.code, ownerId: c.ownerId, boothNo: c.boothNo, name: c.booth.name,
        draft: saved && saved.draft, draftAt: saved ? saved.draftAt : '', pub: saved && saved.pub, pubAt: saved ? saved.pubAt : '', status: saved ? saved.status : '' };
    }
    return { ok: true, data: out };
  }
  if (a === 'layout.upload') {
    layoutCheckOwner_(uid, body.ownerId, body.event, body.boothNo);
    var m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+\/=]+)$/.exec(str_(body.dataUrl));
    if (!m) throw new Error('只接受 PNG／JPEG／WebP 圖片');
    var bytes = Utilities.base64Decode(m[2]);
    if (bytes.length > LAYOUT_MAX_IMG_BYTES) throw new Error('圖片太大');
    var ext = m[1] === 'image/png' ? 'png' : m[1] === 'image/webp' ? 'webp' : 'jpg';
    var blob = Utilities.newBlob(bytes, m[1], 'layout_' + str_(body.ownerId) + '_' + Date.now() + '.' + ext);
    var f = layoutFolder_().createFile(blob);
    // 之後公開攤位時，3D 場地導覽要能直接顯示圖片，所以設成「知道連結的人可檢視」。
    try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
    return { ok: true, data: { fileId: f.getId(), url: 'https://drive.google.com/thumbnail?id=' + f.getId() + '&sz=w1000' } };
  }
  if (a === 'layout.save') {
    var mode = str_(body.mode); if (mode !== 'draft' && mode !== 'public') throw new Error('mode 必須是 draft 或 public');
    var ck = layoutCheckOwner_(uid, body.ownerId, body.event, body.boothNo);
    var json = layoutValidate_(body.data);
    lock.waitLock(20000);
    try {
      var sh = layoutSheet_(true), r = layoutFindRow_(sh, ck.ev.code, ck.ownerId, ck.boothNo), now = now_();
      if (r < 0) { r = sh.getLastRow() + 1; sh.getRange(r, 1, 1, 3).setValues([[ck.ev.code, ck.ownerId, ck.boothNo]]); }
      sh.getRange(r, 4, 1, 2).setValues([[json, now]]);                 // 匯出、公開都會更新草稿
      if (mode === 'public') sh.getRange(r, 6, 1, 2).setValues([[json, now]]); // 公開才更新公開欄
      var st = mode === 'public' ? '已公開' : (sh.getRange(r, 6).getDisplayValue() ? '已公開（有新草稿）' : '草稿');
      sh.getRange(r, 8, 1, 3).setValues([[st, uid.slice(0, 8) + '…', now]]);
      SpreadsheetApp.flush();
      return { ok: true, data: { mode: mode, status: st, at: now, boothNo: ck.boothNo } };
    } finally { lock.releaseLock(); }
  }
  throw new Error('unknown layout action');
}

/** GET 入口（由 doGet 呼叫）：只回傳已公開的擺設。 */
function layoutPublic_(p) {
  var ev = str_(p.event), owner = resolveId_(str_(p.ownerId), mergeMap_()), booth = str_(p.boothNo);
  if (!ev || !owner) throw new Error('缺少場次或攤主ID');
  var saved = booth ? layoutRead_(ev, owner, booth) : null;
  if (!saved) { // 沒給攤位號時，找這個場次這個攤主的第一筆
    var sh = layoutSheet_(false);
    if (sh && sh.getLastRow() >= 2) {
      var v = sh.getRange(2, 1, sh.getLastRow() - 1, 3).getDisplayValues();
      for (var i = 0; i < v.length; i++) if (v[i][0] === ev && v[i][1] === owner) { saved = layoutRead_(ev, owner, v[i][2]); booth = v[i][2]; break; }
    }
  }
  return { event: ev, ownerId: owner, boothNo: booth, layout: saved ? saved.pub : null, pubAt: saved ? saved.pubAt : '' };
}

/* ============================== 使用回饋（3D 導覽試行版） ============================== */
var FEEDBACK_SH = '使用回饋';
var FEEDBACK_HDR = ['時間', '場次代碼', '類型', '內容', '聯絡方式', '版本', '裝置', '狀態'];
/** 公開動作 feedback.submit：把 3D 導覽的使用回饋寫入「使用回饋」分頁（不存在就自動建立）。 */
function feedbackSubmit_(body, lock) {
  var msg = str_(body.message).trim(), contact = str_(body.contact).trim();
  if (!msg) return { ok: false, error: '請填寫內容' };
  if (msg.length > 1000) return { ok: false, error: '內容最多 1000 字' };
  if (contact.length > 100) return { ok: false, error: '聯絡方式最多 100 字' };
  var cats = ['Bug 回報', '功能許願', '操作問題', '其他'], cat = str_(body.category);
  if (cats.indexOf(cat) < 0) cat = '其他';
  lock.waitLock(20000);
  try {
    var ss = ss_(), sh = ss.getSheetByName(FEEDBACK_SH);
    if (!sh) {
      sh = ss.insertSheet(FEEDBACK_SH);
      sh.getRange(1, 1, 1, FEEDBACK_HDR.length).setValues([FEEDBACK_HDR]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
    sh.appendRow([now_(), safeCell_(str_(body.eventCode).slice(0, 20) || 'BA7'), safeCell_(cat), safeCell_(msg),
      safeCell_(contact), safeCell_(str_(body.version).slice(0, 50)), safeCell_(str_(body.device).slice(0, 300)), '待處理']);
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  return { ok: true };
}
