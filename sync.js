// ====================================================================
// 帳號同步（v3.13，2026-11-29，Ben）— Supabase（Email＋密碼）
//  - 整份資料（Store.KEY 那份 db）存在 Supabase 的 wallet_docs 表：一個帳號＋一個 App（BK.app）一列。
//  - 兩支手機同時改：用「上次同步的版本（base）」做三方合併，每筆帳（有 id／k 的）分開合併，不會互相蓋掉。
//  - 「這支手機是誰的」、收據 AI 金鑰、收據照片只存在各自手機，不同步。
//  - 沒網路照樣記帳，有網路時自動補上傳。每 20 秒、回到 App 時、記一筆後 1.5 秒都會同步一次。
//  - 金鑰是 publishable key（本來就是放在網頁裡用的；資料靠資料庫的 RLS 保護，只有登入的本人讀得到）。
// ====================================================================
const SB_URL = 'https://gphzlmznqmrhakoprbtu.supabase.co', SB_KEY = 'sb_publishable_eronaq3w-95k3xOrZ6BGag_aX33C3sr';
const SY = {
  get k() { return BK.app + '-sync'; }, get kb() { return BK.app + '-sync-base'; },
  st() { try { return JSON.parse(localStorage.getItem(this.k)) || {}; } catch (e) { return {}; } },
  set(o) { try { localStorage.setItem(this.k, JSON.stringify({ ...this.st(), ...o })); } catch (e) { } },
  base() { try { return JSON.parse(localStorage.getItem(this.kb)); } catch (e) { return null; } },
  setBase(d) { try { localStorage.setItem(this.kb, JSON.stringify(d)); } catch (e) { } },
  busy: false, again: false, timer: 0, err: ''
};
const syOn = () => !!(SY.st().sess && SY.st().sess.refresh_token);
const syClone = o => JSON.parse(JSON.stringify(o));
const syEq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- Supabase REST ----------
async function sbAuth(path, body) {
  const r = await fetch(SB_URL + '/auth/v1/' + path, { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.msg || j.error_description || j.message || ('HTTP ' + r.status)), { code: j.error_code || j.code || r.status });
  return j;
}
function sySaveSess(j) {
  if (!j || !j.access_token) return;
  SY.set({ sess: { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: (j.expires_at || (Date.now() / 1000 + (j.expires_in || 3600))), email: (j.user && j.user.email) || (SY.st().sess || {}).email || '', uid: (j.user && j.user.id) || (SY.st().sess || {}).uid || '' } });
}
async function syToken(force) {
  const s = SY.st().sess; if (!s) throw new Error('沒有登入');
  if (!force && s.expires_at - 60 > Date.now() / 1000) return s.access_token;
  try { sySaveSess(await sbAuth('token?grant_type=refresh_token', { refresh_token: s.refresh_token })); }
  catch (e) { if (e.code === 400 || e.code === 401 || /refresh|invalid/i.test(e.message)) { SY.set({ sess: null }); toast('登入過期了，請重新登入'); } throw e; }
  return SY.st().sess.access_token;
}
async function sbRest(method, query, body, prefer) {
  for (let i = 0; i < 2; i++) {
    const tok = await syToken(i > 0);
    const r = await fetch(SB_URL + '/rest/v1/wallet_docs' + query, { method, headers: { apikey: SB_KEY, Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', Prefer: prefer || 'return=representation' }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401 && i === 0) continue;
    const j = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error((j && (j.message || j.hint)) || ('HTTP ' + r.status)), { code: r.status, pg: j && j.code });
    return j;
  }
}
const syQ = () => '?app=eq.' + encodeURIComponent(BK.app);
async function syGet(withData) { const j = await sbRest('GET', syQ() + '&select=rev,updated_at,updated_by' + (withData ? ',data' : '')); return j && j[0] || null; }

// ---------- 三方合併：base＝上次同步的版本，loc＝這支手機，rem＝帳號裡 ----------
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const keyOf = v => isObj(v) ? (v.id != null ? 'i:' + v.id : v.k != null ? 'k:' + v.k : null) : null;
function keyedArr(a) { if (!Array.isArray(a)) return false; const s = new Set(); for (const v of a) { const k = keyOf(v); if (k == null || s.has(k)) return false; s.add(k); } return true; }
function merge3(base, loc, rem) {
  if (syEq(loc, rem)) return loc;
  if (syEq(loc, base)) return rem;
  if (syEq(rem, base)) return loc;
  if (loc === undefined || rem === undefined) return loc === undefined ? rem : loc;   // 一邊刪、一邊改 → 留著改過的
  if (isObj(loc) && isObj(rem)) {
    const b = isObj(base) ? base : {}, out = {};
    for (const k of new Set([...Object.keys(rem), ...Object.keys(loc)])) { const v = merge3(b[k], loc[k], rem[k]); if (v !== undefined) out[k] = v; }
    return out;
  }
  if (keyedArr(loc) && keyedArr(rem)) {
    const bm = new Map((keyedArr(base) ? base : []).map(v => [keyOf(v), v])), lm = new Map(loc.map(v => [keyOf(v), v])), rm = new Map(rem.map(v => [keyOf(v), v]));
    const order = [...rem.map(keyOf), ...loc.map(keyOf).filter(k => !rm.has(k))], out = [];
    for (const k of order) { const v = merge3(bm.get(k), lm.get(k), rm.get(k)); if (v !== undefined) out.push(v); }
    return out;
  }
  return loc;                                                                        // 兩邊都改同一個東西 → 這支手機的為準
}

// ---------- 把新資料放進畫面 ----------
let syApplying = false;
function syApply(d) {
  syApplying = true;
  try { for (const k of Object.keys(db)) delete db[k]; Object.assign(db, syClone(d)); if (!db.expenses) db.expenses = []; save(); }
  finally { syApplying = false; }
  try { if (typeof renderMoney === 'function') renderMoney(); } catch (e) { console.error(e); }
}
const syHasData = d => !!(d && ((d.expenses && d.expenses.length) || (d.accounts && d.accounts.length)));

// ---------- 同步一次 ----------
async function syncNow(manual) {
  if (!syOn() || !SB_URL.startsWith('http')) return;
  if (SY.busy) { SY.again = true; return; }
  if (!navigator.onLine) { if (manual) toast('沒有網路，等一下會自動同步'); return; }
  SY.busy = true; SY.again = false;
  try {
    for (let tries = 0; tries < 4; tries++) {
      const st = SY.st(), base = SY.base(), local = syClone(db);
      const head = await syGet(false);
      if (!head) {                                                                   // 帳號裡還沒有資料 → 上傳這支手機的
        const r = await sbRest('POST', '', { app: BK.app, data: local, rev: 1, updated_by: getMe() || '' }).catch(e => { if (e.code === 409) return null; throw e; });
        if (!r) continue;
        SY.setBase(local); SY.set({ rev: 1, at: Date.now() }); break;
      }
      if (head.rev === st.rev && base) {
        if (syEq(local, base)) { SY.set({ at: Date.now() }); break; }                // 兩邊都沒變
        const r = await sbRest('PATCH', syQ() + '&rev=eq.' + head.rev, { data: local, rev: head.rev + 1, updated_at: new Date().toISOString(), updated_by: getMe() || '' });
        if (!r || !r.length) continue;                                               // 剛好被另一支手機搶先 → 再來一次
        SY.setBase(local); SY.set({ rev: head.rev + 1, at: Date.now() }); break;
      }
      // 帳號裡比較新 → 抓下來合併
      if (!$('#sheetwrap').hidden && !manual) { SY.again = true; break; }            // 正在編輯東西，先不動畫面
      const row = await syGet(true); if (!row) continue;
      const merged = merge3(base || {}, local, row.data);
      if (!syEq(merged, local)) syApply(merged);
      if (syEq(merged, row.data)) { SY.setBase(row.data); SY.set({ rev: row.rev, at: Date.now() }); break; }
      const r = await sbRest('PATCH', syQ() + '&rev=eq.' + row.rev, { data: merged, rev: row.rev + 1, updated_at: new Date().toISOString(), updated_by: getMe() || '' });
      if (!r || !r.length) continue;
      SY.setBase(merged); SY.set({ rev: row.rev + 1, at: Date.now() }); break;
    }
    SY.err = '';
  } catch (e) {
    console.error('sync', e); SY.err = e.message || String(e);
    if (manual) toast('同步失敗：' + SY.err);
  } finally {
    SY.busy = false;
    if (SY.again) { SY.again = false; syLater(3000); }
    if (manual) syRefreshSet();
  }
}
function syLater(ms) { clearTimeout(SY.timer); SY.timer = setTimeout(() => syncNow(false), ms); }
function syRefreshSet() { try { if (typeof moneyTab !== 'undefined' && moneyTab === 'set' && typeof renderSet === 'function') renderSet(); } catch (e) { } }

// 每次存檔（記一筆、改東西）→ 1.5 秒後上傳
(() => {
  const orig = Store.save.bind(Store);
  Store.save = d => { orig(d); if (!syApplying && syOn()) syLater(1500); };
})();
setInterval(() => { if (document.visibilityState === 'visible') syncNow(false); }, 20000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(false); });
window.addEventListener('online', () => syncNow(false));
window.addEventListener('focus', () => syncNow(false));
// 關掉編輯視窗後，補做剛剛延後的同步
(() => { const c = closeSheet; window.closeSheet = closeSheet = function () { c.apply(this, arguments); if (SY.again || syOn()) { SY.again = false; syLater(SY.again ? 500 : 800); } }; })();   // v3.14 關掉視窗就同步一次（順便收 Apple Pay）

// ---------- 登入畫面 ----------
function syStatus() {
  if (!syOn()) return '還沒登入・資料只存在這支手機';
  const s = SY.st(), at = s.at ? new Date(s.at) : null;
  return esc(s.sess.email || '') + '・' + (SY.err ? '同步有問題' : at ? '上次同步 ' + at.getHours() + ':' + String(at.getMinutes()).padStart(2, '0') : '同步中…');
}
function openSync(back) {
  const b = typeof back === 'function' ? back : null;
  if (syOn()) {
    const s = SY.st();
    openSheet(`<h3>☁️ 帳號同步</h3>
      <p class="bk-info">已登入：<b>${esc(s.sess.email || '')}</b><br>${syStatus()}${SY.err ? '<br><small>' + esc(SY.err) + '</small>' : ''}</p>
      <p class="hint">${BK.app === 'our-wallet' ? '兩支手機登入同一個帳號，就會看到同一份帳；誰記的照樣看得出來（看「這支手機是誰的」）。' : '換手機時登入同一個帳號，資料就會回來。'}記帳不用網路，有網路時會自動同步。</p>
      <div class="btns bkbtns"><button class="primary" id="sy-now">🔄 現在同步</button><button id="sy-out">登出<small>這支手機上的資料會留著</small></button><button id="sy-close">${b ? '‹ 返回' : '關閉'}</button></div>`);
    $('#sy-now').onclick = async () => { $('#sy-now').disabled = true; await syncNow(true); if (!SY.err) toast('同步好了'); openSync(back); };
    $('#sy-out').onclick = () => { SY.set({ sess: null, rev: 0 }); try { localStorage.removeItem(SY.kb); } catch (e) { } toast('登出了'); b ? b() : closeSheet(); syRefreshSet(); };
    $('#sy-close').onclick = () => b ? b() : closeSheet();
    return;
  }
  openSheet(`<h3>☁️ 登入帳號</h3>
    <p class="hint">登入後，資料會存在網路上：換手機、刪掉 App 都找得回來${BK.app === 'our-wallet' ? '；兩支手機登入同一個帳號就會看到同一份帳' : ''}。</p>
    <label>Email</label><input type="email" id="sy-em" autocomplete="username" autocapitalize="off" value="${esc((SY.st().sess || {}).email || SY.st().lastEmail || '')}">
    <label>密碼（至少 6 個字）</label><input type="password" id="sy-pw" autocomplete="current-password">
    <div class="btns bkbtns"><button class="primary" id="sy-in">登入</button><button id="sy-up">註冊新帳號<small>第一次用；會寄一封確認信</small></button>
      <button id="sy-fg">忘記密碼</button><button id="sy-close">${b ? '‹ 返回' : '先不要'}</button></div>`);
  const em = () => $('#sy-em').value.trim(), pw = () => $('#sy-pw').value;
  const chk = () => { if (!/^\S+@\S+\.\S+$/.test(em())) { toast('Email 好像打錯了'); return false; } if (pw().length < 6) { toast('密碼至少 6 個字'); return false; } SY.set({ lastEmail: em() }); return true; };
  const busy = on => document.querySelectorAll('#sheet button').forEach(x => x.disabled = on);
  $('#sy-close').onclick = () => { SY.set({ skip: 1 }); b ? b() : closeSheet(); };
  $('#sy-in').onclick = async () => {
    if (!chk()) return; busy(true);
    try { sySaveSess(await sbAuth('token?grant_type=password', { email: em(), password: pw() })); SY.set({ rev: 0 }); try { localStorage.removeItem(SY.kb); } catch (e) { } await syFirst(b); }
    catch (e) { busy(false); toast(/confirm/i.test(e.message) ? '還沒按確認信裡的連結，請先到信箱確認' : /invalid/i.test(e.message) ? 'Email 或密碼不對' : '登入失敗：' + e.message); }
  };
  $('#sy-up').onclick = async () => {
    if (!chk()) return; busy(true);
    try {
      const j = await sbAuth('signup?redirect_to=' + encodeURIComponent(location.origin + location.pathname), { email: em(), password: pw() });
      if (j.access_token) { sySaveSess(j); SY.set({ rev: 0 }); await syFirst(b); }
      else { busy(false); openSheet(`<h3>📧 請收信</h3><p class="bk-info">確認信寄到 <b>${esc(em())}</b> 了。<br>打開信、按裡面的連結，就會回到 App 並自動登入。</p><p class="hint">沒收到的話看一下垃圾郵件。按了連結沒有自動登入，就回來用剛剛的 Email、密碼按「登入」。</p><div class="btns"><button class="primary" id="sy-ok">知道了</button></div>`); $('#sy-ok').onclick = () => b ? b() : closeSheet(); }
    } catch (e) { busy(false); toast(/registered|exists/i.test(e.message) ? '這個 Email 已經註冊過了，請直接登入' : '註冊失敗：' + e.message); }
  };
  $('#sy-fg').onclick = async () => {
    if (!/^\S+@\S+\.\S+$/.test(em())) { toast('先在上面打 Email'); return; }
    try { await sbAuth('recover?redirect_to=' + encodeURIComponent(location.origin + location.pathname), { email: em() }); toast('重設密碼的信寄出去了'); } catch (e) { toast('寄不出去：' + e.message); }
  };
}
// 第一次登入：決定帳號裡和這支手機的資料怎麼處理
async function syFirst(back) {
  const done = msg => { toast(msg); syRefreshSet(); back ? back() : closeSheet(); };
  let row; try { row = await syGet(true); } catch (e) { done('登入了，但讀不到帳號資料：' + e.message); return; }
  const local = syClone(db);
  if (!row) {                                                                        // 帳號是空的
    if (!syHasData(local)) { await syncNow(true); done('登入了'); return; }
    openSheet(`<h3>☁️ 上傳這支手機的資料？</h3><p class="bk-info">帳號裡還沒有資料。<br>這支手機有 <b>${(local.accounts || []).length}</b> 個帳戶、<b>${(local.expenses || []).length}</b> 筆紀錄。</p>
      <div class="btns bkbtns"><button class="primary" id="sy-a">上傳到帳號</button><button id="sy-b">先不要（登出）</button></div>`);
    $('#sy-a').onclick = async () => { await syncNow(true); done('上傳好了，之後會自動同步'); };
    $('#sy-b').onclick = () => { SY.set({ sess: null }); done('沒有上傳，也先登出了'); };
    return;
  }
  if (!syHasData(local) || syEq(local, row.data)) { SY.setBase(row.data); SY.set({ rev: row.rev, at: Date.now() }); syApply(row.data); done('登入了，資料已經下載'); return; }
  const n = d => `<b>${(d.accounts || []).length}</b> 個帳戶、<b>${(d.expenses || []).length}</b> 筆紀錄`;
  openSheet(`<h3>☁️ 兩邊都有資料</h3><p class="bk-info">帳號裡：${n(row.data)}<br>這支手機：${n(local)}</p>
    <p class="hint">「合併」會把兩邊的紀錄放在一起（同一筆只留一份）。不確定就選合併。</p>
    <div class="btns bkbtns"><button class="primary" id="sy-m">合併兩邊</button><button id="sy-r">只用帳號裡的<small>這支手機的資料會先留一份，可以在「備份」救回</small></button><button id="sy-x">取消（登出）</button></div>`);
  $('#sy-m').onclick = () => { SY.setBase({}); SY.set({ rev: -1 }); syncNow(true).then(() => done('合併好了')); };
  $('#sy-r').onclick = () => {
    bkSet(BK.app + '-before-import', JSON.stringify({ app: BK.app, name: BK.name, format: 1, exported: new Date().toISOString(), data: bkCollect() }));
    SY.setBase(row.data); SY.set({ rev: row.rev, at: Date.now() }); syApply(row.data); done('已換成帳號裡的資料');
  };
  $('#sy-x').onclick = () => { SY.set({ sess: null }); done('取消了，也先登出了'); };
}
// 從確認信／重設密碼信的連結回來：網址後面帶著登入資訊
async function syFromLink() {
  const h = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (h.get('error_description')) { history.replaceState(null, '', location.pathname); toast('連結失效了：' + h.get('error_description')); return true; }
  if (!h.get('access_token')) return false;
  history.replaceState(null, '', location.pathname);
  const type = h.get('type');
  let email = ''; try { email = JSON.parse(atob(h.get('access_token').split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).email || ''; } catch (e) { }
  sySaveSess({ access_token: h.get('access_token'), refresh_token: h.get('refresh_token'), expires_at: +h.get('expires_at') || 0, expires_in: +h.get('expires_in') || 3600, user: { email } });
  SY.set({ rev: 0 }); try { localStorage.removeItem(SY.kb); } catch (e) { }
  if (type === 'recovery') {
    openSheet(`<h3>🔑 設定新密碼</h3><label>新密碼（至少 6 個字）</label><input type="password" id="sy-np" autocomplete="new-password"><div class="btns"><button class="primary" id="sy-ok">儲存</button></div>`);
    $('#sy-ok').onclick = async () => {
      const p = $('#sy-np').value; if (p.length < 6) { toast('密碼至少 6 個字'); return; }
      try { const r = await fetch(SB_URL + '/auth/v1/user', { method: 'PUT', headers: { apikey: SB_KEY, Authorization: 'Bearer ' + await syToken(), 'Content-Type': 'application/json' }, body: JSON.stringify({ password: p }) }); if (!r.ok) throw new Error('HTTP ' + r.status); toast('密碼改好了'); await syFirst(null); }
      catch (e) { toast('改不了：' + e.message); }
    };
  } else { toast('Email 確認好了，已登入'); await syFirst(null); }
  return true;
}
// App 打開時
setTimeout(async () => {
  if (!SB_URL.startsWith('http')) return;
  if (await syFromLink()) return;
  if (syOn()) syncNow(false);
  else if (!SY.st().skip && $('#sheetwrap').hidden) openSync();
}, 900);

// ====================================================================
// v3.14 Apple Pay 自動記帳（2026-11-29，Ben）
//  iPhone「捷徑」自動化：用 Apple Pay 付款時 → 呼叫 Supabase 的 wallet_inbox_add（帶這支手機的通行碼 token）
//  → 錢包同步時把 wallet_inbox 裡的拿進來，變成「⚡ 自動記・待確認」的支出（id＝ib_<inbox id>，兩支手機拿到同一筆也只會有一筆）
//  token 存在 wallet_tokens（每支手機一個，記著是誰的手機）；SQL：工具/supabase_v314.sql
// ====================================================================
const autoParse = s => { const t = String(s || '').replace(/[^\d.,-]/g, ''); const n = parseFloat(/,\d{2}$/.test(t) && !/\./.test(t) ? t.replace(',', '.') : t.replace(/,/g, '')); return isNaN(n) ? 0 : Math.abs(n); };
const autoKey = () => BK.app + '-autotoken';
function autoAcct(card) {   // v3.14.1：先看記住的對應；對到兩個以上（例如兩張 Amex）就留空，讓人選一次之後記住
  const c = String(card || '').toLowerCase().trim(); if (!c) return '';
  const map = db.cardMap || {}; if (map[card] && acctOf(map[card])) return map[card];
  const exact = db.accounts.filter(z => (z.name || '').toLowerCase().trim() === c); if (exact.length === 1) return exact[0].id;
  const words = c.split(/[^a-z0-9\u4e00-\u9fff]+/).filter(w => w.length > 1);
  const hit = db.accounts.filter(z => { const n = (z.name || '').toLowerCase().trim(); return n && (c === n || c.includes(n) || n.includes(c) || (z.last4 && c.includes(z.last4)) || words.some(w => w.length > 2 && n.includes(w))); });
  return hit.length === 1 ? hit[0].id : '';
}
function autoCat(merchant) {
  const m = String(merchant || '').toLowerCase().trim();
  if (m) { const prev = [...db.expenses].reverse().find(z => z.type === 'expense' && !z.auto && (z.merchant || '').toLowerCase().trim() === m && z.cat); if (prev) return { cat: prev.cat, sub: prev.sub || '' }; }
  return { cat: 'other', sub: '' };
}
const dayGap = (a, b) => Math.abs((Date.parse(a) - Date.parse(b)) / 864e5);
const sameShop = (a, b) => { a = String(a || '').toLowerCase().trim(); b = String(b || '').toLowerCase().trim(); if (!a || !b) return true; const w = s => s.split(/\s+/)[0]; return a.includes(w(b)) || b.includes(w(a)); };
async function syInbox() {
  if (!syOn()) return 0;
  let rows; try { rows = await sbRestT('wallet_inbox', 'GET', '?app=eq.' + encodeURIComponent(BK.app) + '&select=*&order=id'); } catch (e) { return 0; }
  if (!rows || !rows.length) return 0;
  let n = 0;
  for (const r of rows) {
    const id = 'ib_' + r.id, amount = autoParse(r.amount);
    if (!(amount > 0) || db.expenses.some(z => z.id === id)) continue;
    const date = ymd(new Date(r.at)), merchant = String(r.merchant || '').trim();
    // 已經有人手動記過同一筆（同金額、前後一天、店名對得上）→ 不再加
    if (db.expenses.some(z => z.type === 'expense' && !z.auto && Math.abs((+z.amount || 0) - amount) < 0.005 && dayGap(z.date, date) <= 1 && sameShop(z.merchant, merchant))) continue;
    const g = autoCat(merchant);
    db.expenses.push({ id, type: 'expense', amount, cat: g.cat, sub: g.sub, acct: autoAcct(r.card), toAcct: '', plan: '', date, merchant, note: '', card: String(r.card || '').trim(), t: Date.parse(r.at) || Date.now(), by: r.by || 'shortcut', auto: true });
    n++;
  }
  try { await sbRestT('wallet_inbox', 'DELETE', '?id=in.(' + rows.map(r => r.id).join(',') + ')', null, 'return=minimal'); } catch (e) { }
  if (n) { save(); try { if (typeof renderMoney === 'function' && $('#sheetwrap').hidden) renderMoney(); } catch (e) { } toast(`⚡ 自動記了 ${n} 筆 Apple Pay，記得確認分類`); }
  return n;
}
// 通用版 REST（指定表）
async function sbRestT(table, method, query, body, prefer) {
  for (let i = 0; i < 2; i++) {
    const tok = await syToken(i > 0);
    const r = await fetch(SB_URL + '/rest/v1/' + table + query, { method, headers: { apikey: SB_KEY, Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', Prefer: prefer || 'return=representation' }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401 && i === 0) continue;
    const j = r.status === 204 ? null : await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error((j && (j.message || j.hint)) || ('HTTP ' + r.status)), { code: r.status });
    return j;
  }
}
// 同步完順便收件匣
(() => { const s = syncNow; window.syncNow = syncNow = async function (manual) { await s(manual); if (syOn() && $('#sheetwrap').hidden) { const n = await syInbox(); if (n) syLater(1500); } }; })();

// ---- 待確認清單 ----
const autoList = () => db.expenses.filter(z => z.auto).sort((a, b) => (b.t || 0) - (a.t || 0));
function autoCard() {
  const L = autoList(); if (!L.length) return '';
  return `<button class="card autopend" id="auto-pend"><b>⚡ ${L.length} 筆 Apple Pay 自動記的帳待確認</b><small>點一下補分類、帳戶；確認後就不會再顯示</small></button>`;
}
function openPending() {
  const L = autoList();
  if (!L.length) { closeSheet(); renderMoney(); return; }
  openSheet(`<div class="shead"><button class="txt" id="ap-close">完成</button><b>⚡ 待確認</b><span></span></div>
    <p class="hint">Apple Pay 付款時自動記的。點一筆打開，改好分類、帳戶後按「儲存」就算確認了。重複的直接刪掉。</p>
    <div class="list">${L.map(x => `<button class="lrow" data-ap="${x.id}"><span class="ci">${catInfo(x.cat).icon || '⚡'}</span><span class="lv big">${esc(x.merchant || '（沒有店名）')}<small>${x.date}・${x.card ? '刷 ' + esc(x.card) + '・' : ''}${x.acct ? esc((acctOf(x.acct) || {}).name || '') : '<b>還沒選帳戶</b>'}・${esc(catInfo(x.cat).name || '')}</small></span><b>${money(x.amount)}</b></button>`).join('')}</div>
    ${L.length > 1 ? '<div class="btns"><button id="ap-all">全部照現在的分類確認</button></div>' : ''}`);
  $('#ap-close').onclick = () => { closeSheet(); renderMoney(); };
  document.querySelectorAll('[data-ap]').forEach(b => b.onclick = () => { const x = db.expenses.find(z => z.id === b.dataset.ap); if (x) openTx(x); });
  if ($('#ap-all')) $('#ap-all').onclick = () => { L.forEach(x => { if (x.acct) delete x.auto; }); save(); toast(L.some(x => !x.acct) ? '沒選帳戶的還留著，要點進去選' : '都確認了'); openPending(); };
}
document.addEventListener('click', e => { if (e.target.closest && e.target.closest('#auto-pend')) openPending(); });

// ---- 設定：產生這支手機的捷徑通行碼 ----
function openAuto(back) {
  const b = typeof back === 'function' ? back : null;
  if (!syOn()) { openSheet(`<h3>⚡ Apple Pay 自動記帳</h3><p class="hint">要先登入帳號（設定最上面「帳號同步」），捷徑才知道要記到哪裡。</p><div class="btns"><button id="au-x">${b ? '‹ 返回' : '關閉'}</button></div>`); $('#au-x').onclick = () => b ? b() : closeSheet(); return; }
  const tok = (() => { try { return localStorage.getItem(autoKey()) || ''; } catch (e) { return ''; } })();
  const row = (label, val, id) => `<label>${label}</label><div class="cprow"><input readonly id="${id}" value="${esc(val)}"><button class="txt strong" data-cp="${id}">複製</button></div>`;
  openSheet(`<div class="shead"><button class="txt" id="au-x">${b ? '‹ 返回' : '關閉'}</button><b>⚡ Apple Pay 自動記帳</b><span></span></div>
    <p class="hint">用 iPhone／手錶 Apple Pay 付款時，自動在錢包記一筆（⚡ 待確認）。刷實體卡、網購抓不到。<b>每支手機要各自設定一次</b>（${esc(nm(getMe() || 'ben'))}的手機記成「${esc(nm(getMe() || 'ben'))} 記」）。</p>
    ${tok ? `${row('① 網址（URL）', SB_URL + '/rest/v1/rpc/wallet_inbox_add', 'au-url')}${row('② 標頭 apikey 的值', SB_KEY, 'au-key')}${row('③ 這支手機的通行碼 p_token', tok, 'au-tok')}
      <div class="card"><b>在「捷徑」App 設定（約 3 分鐘）</b><p class="hint">1. 捷徑 › 下面「自動化」› 右上 ＋ › 選「<b>交易</b>」（Transaction）<br>2. 卡片：全部勾；類別：全部勾 ›「立即執行」› 下一步<br>3. 新增動作：搜尋「<b>取得 URL 內容</b>」（Get Contents of URL）<br>4. URL 貼 ①<br>5. 點「顯示更多」：方法選 <b>POST</b><br>6. 標頭：新增一個，鍵打 <b>apikey</b>，值貼 ②<br>7. 要求本文選 <b>JSON</b>，新增 4 個「文字」欄位：<br>　p_token → 貼 ③<br>　p_amount → 點值、選變數「<b>金額</b>」（Amount）<br>　p_merchant → 變數「<b>商家</b>」（Merchant）<br>　p_card → 變數「<b>卡片</b>」（Card）<br>8. 完成。下次 Apple Pay 付款後打開錢包，就會看到 ⚡ 待確認。</p></div>
      <div class="card"><b>有兩張很像的卡（例如兩張 Amex）？</b><p class="hint">第一次自動記到某張卡時，在「待確認」裡選一次帳戶，之後同一張卡就會自動記到那個帳戶。<br>如果兩張卡在 Wallet 裡名字一模一樣，就做<b>兩個</b>自動化：第 2 步各只勾一張卡，p_card 不要選變數，直接打字（例如「Amex 商白」「Amex 大白」）。</p></div>
      <div class="btns bkbtns"><button id="au-new">重新產生通行碼<small>舊的捷徑會失效，要把 ③ 換掉</small></button></div>`
      : `<div class="btns"><button class="primary" id="au-make">產生這支手機的通行碼</button></div>`}`);
  $('#au-x').onclick = () => b ? b() : closeSheet();
  document.querySelectorAll('[data-cp]').forEach(x => x.onclick = () => { const i = $('#' + x.dataset.cp); i.select(); try { navigator.clipboard.writeText(i.value).then(() => toast('複製了')); } catch (e) { document.execCommand('copy'); toast('複製了'); } });
  const make = async () => {
    const t = Array.from(crypto.getRandomValues(new Uint8Array(18)), v => v.toString(16).padStart(2, '0')).join('');
    try {
      const old = (() => { try { return localStorage.getItem(autoKey()); } catch (e) { return ''; } })();
      if (old) await sbRestT('wallet_tokens', 'DELETE', '?token=eq.' + old, null, 'return=minimal').catch(() => { });
      await sbRestT('wallet_tokens', 'POST', '', { token: t, app: BK.app, by: getMe() || '' }, 'return=minimal');
      localStorage.setItem(autoKey(), t); toast('通行碼做好了'); openAuto(back);
    } catch (e) { toast('做不出來：' + e.message); }
  };
  if ($('#au-make')) $('#au-make').onclick = make;
  if ($('#au-new')) $('#au-new').onclick = make;
}
