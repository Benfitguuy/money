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
(() => { const c = closeSheet; window.closeSheet = closeSheet = function () { c.apply(this, arguments); if (SY.again) { SY.again = false; syLater(500); } }; })();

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
