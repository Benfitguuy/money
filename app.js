'use strict';
// 我們的錢包（Sarah & Ben 的記帳 App）— 從「我們的行事曆」拆出來的獨立 App；v3.0 起畫面上叫「澳洲版」
// 資料存在這支手機（localStorage：our-wallet-v1）；之後接雲端同步時只要換掉 Store。
const APP_VERSION = '1.3.0';
const WEEK = '日一二三四五六';
const NAMES = { ben: '<img class="av" src="icons/boy.svg" alt="">Ben', sarah: '<img class="av" src="icons/girl.svg" alt="">Sarah', both: '♥ 一起' };

const $ = s => document.querySelector(s);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const toTime = m => { m = Math.max(0, Math.min(1439, Math.round(m))); return pad(Math.floor(m / 60)) + ':' + pad(m % 60); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- 資料（存取） ----------
const Store = {
  KEY: 'our-wallet-v1',
  load() { try { return JSON.parse(localStorage.getItem(this.KEY)); } catch (e) { return null; } },
  save(d) { if (window.__bkReloading) return; try { localStorage.setItem(this.KEY, JSON.stringify(d)); } catch (e) { toast('存檔失敗'); } }
};
let db = Store.load() || { expenses: [], accounts: [], cats: [] };
if (!db.expenses) db.expenses = [];
const save = () => Store.save(db);

// ---------- 小工具 ----------
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
}
function openSheet(html) { $('#sheet').innerHTML = html; $('#sheetwrap').hidden = false; }
function closeSheet() { $('#sheetwrap').hidden = true; $('#sheet').innerHTML = ''; }

// ====================================================================
// 記帳核心
//  db.cats      ：分類（含子項目）{ k, name, icon, color, kind: expense|income, subs: [{ k, name }] }
//  db.accounts  ：帳戶 { id, name, type: credit|bank|cash, last4, init, statementDay, plans: [], rebates: [] }
//                 信用卡回饋方案 plans: { id, name, kind: cash|miles, rate(%), per(幾元 1 哩), cap(每期上限，可空), isDefault }
//                 回饋紀錄 rebates: { id, date, kind: cash|miles, value, note }
//  db.expenses  ：每一筆 { type: expense|income|transfer|adjust, amount, cat, sub, acct, toAcct, plan, date, merchant, note }
// ====================================================================
const DEFAULT_CATS = [
  ['food', '🍴', '外食', '#F6E3D6', 'expense', ['早餐', '午餐', '晚餐', '飲料', '點心']],
  ['transport', '🚗', '交通', '#DDE6F5', 'expense', ['加油', '充電', '停車', '大眾運輸', '保養維修', '車貸', '過路費']],
  ['home', '🏠', '家用', '#E7E0F5', 'expense', ['超市', '日用品', '水電瓦斯', '房租']],
  ['fun', '🎮', '娛樂', '#F5DDE5', 'expense', ['電影', '旅遊', '遊戲', '運動']],
  ['health', '➕', '醫療/保險/健身房', '#F4EED8', 'expense', ['看診', '藥品', '保險', '健身房']],
  ['net', '📶', '網路訂閱 / 手機網費', '#DFEEDD', 'expense', ['手機', '網路', '串流訂閱']],
  ['gift', '🎁', '人情', '#F1E0DC', 'expense', ['禮物', '紅包', '請客']],
  ['shopping', '🛍️', '購物', '#F7E7D3', 'expense', ['衣服', '3C', '居家用品']],
  ['work', '💼', '工作', '#E2E8EE', 'expense', []],
  ['other', '📦', '其他', '#E9E9E6', 'expense', []],
  ['salary', '💰', '薪資', '#DCEBDA', 'income', []],
  ['side', '💡', '接案', '#F4EED8', 'income', []],
  ['bonus', '🎉', '獎金', '#F5DDE5', 'income', []],
  ['refund', '↩️', '退款', '#DDE6F5', 'income', []],
  ['rebate', '💳', '信用卡回饋', '#E7E0F5', 'income', []],
  ['interest', '🏦', '利息', '#E2E8EE', 'income', []],
  ['other_in', '📦', '其他收入', '#E9E9E6', 'income', []]
];
const SPECIAL = { transfer: { icon: '⇄', name: '轉帳', color: '#E9E9E6' }, adjust: { icon: '⚖️', name: '餘額校正', color: '#E9E9E6' }, debt: { icon: '🤝', name: '借還款', color: '#F3E7D3' } };
const OLD_CAT = { grocery: ['home', '超市'], bills: ['net', ''], salary: ['salary', ''], other_in: ['other_in', ''] };   // v1.1 以前的分類代號
const ACCT_TYPES = [['credit', '💳', '信用卡'], ['bank', '🏦', '銀行'], ['cash', '💵', '現金']];
const ACCT_T = Object.fromEntries(ACCT_TYPES.map(([k, i, n]) => [k, { icon: i, name: n }]));
const CHART_COLORS = ['#7FAEE0', '#EE8E6B', '#9B86D9', '#E8B44C', '#5DBB8E', '#EE7F9C', '#6C8EAD', '#C9A227', '#A3A3A3', '#B5838D'];
const money = n => (n < 0 ? '-' : '') + 'A$' + Math.abs(Math.round(n * 100) / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num1 = n => (Math.round(n * 10) / 10).toLocaleString('en-AU', { maximumFractionDigits: 1 });
const txType = x => x.type || 'expense';
let moneyMonth = ymd(new Date()).slice(0, 7);
let moneyTab = 'acct', statKind = 'expense', statBy = 'cat', statOwn = 'home';   // v3.27 statOwn：home 家裡／biz 工作室

// ---------- 資料整理（第一次打開、或從舊版升級） ----------
if (!db.accounts) db.accounts = [];
if (!db.catv) {
  const old = db.cats || [];                       // 舊版匯入時建的自訂分類
  db.cats = DEFAULT_CATS.map(([k, icon, name, color, kind, subs]) => ({ k, icon, name, color, kind, subs: subs.map(n => ({ k: uid() + n, name: n })) }));
  for (const c of old) {
    const same = db.cats.find(z => z.name === c.name && z.kind === c.kind);
    if (same) db.expenses.forEach(x => { if (x.cat === c.k) x.cat = same.k; });
    else db.cats.push({ k: c.k, icon: c.icon || '🏷️', name: c.name, color: '#E9E9E6', kind: c.kind, subs: [] });
  }
  db.expenses.forEach(x => {
    if (OLD_CAT[x.cat]) { const [k, subName] = OLD_CAT[x.cat]; x.cat = k; const s = subName && db.cats.find(c => c.k === k).subs.find(z => z.name === subName); if (s) x.sub = s.k; }
    if (!x.cat || (!db.cats.some(c => c.k === x.cat) && !SPECIAL[x.cat])) x.cat = txType(x) === 'income' ? 'other_in' : 'other';
    delete x.payer;
  });
  db.catv = 2; save();
}
const catsOf = kind => db.cats.filter(c => c.kind === kind);
// v3.28：工作室分類的資料整理搬到 extra.js bizMigrate()（只有打開工作室功能的帳號才做）
function catInfo(k) { return SPECIAL[k] || db.cats.find(c => c.k === k) || { icon: '🏷️', name: '其他', color: '#E9E9E6', subs: [] }; }
const subName = (k, s) => { const c = catInfo(k); const z = (c.subs || []).find(q => q.k === s); return z ? z.name : ''; };
const catIcon = (k, cls = 'ci') => { const c = catInfo(k); return `<span class="${cls}" style="background:${c.color}">${c.icon}</span>`; };

// ---------- 帳戶 ----------
function acctBalance(a) {                      // 帳戶餘額：起始金額＋收入－支出±轉帳（未來日期不算）
  let b = a.init || 0;
  const today = ymd(new Date());
  for (const x of db.expenses) { if (x.date <= today) b += fxOn(x, a.id); }   // v3.0：規則在 extra.js fxOn
  return Math.round(b * 100) / 100;
}
const acctOf = id => db.accounts.find(z => z.id === id);
const acctName = id => { const a = acctOf(id); return a ? a.name : ''; };

// 信用卡本期：上一次結算日的隔天 ～ 這一次結算日（沒設結算日就用這個月）
function cardPeriod(a, today = ymd(new Date())) {
  const d = parseYmd(today), sd = Math.min(28, a.statementDay || 0);
  if (!sd) { const s = today.slice(0, 8) + '01'; const e = ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0)); return [s, e]; }
  const end = d.getDate() <= sd ? new Date(d.getFullYear(), d.getMonth(), sd) : new Date(d.getFullYear(), d.getMonth() + 1, sd);
  const start = new Date(end.getFullYear(), end.getMonth() - 1, sd + 1);
  return [ymd(start), ymd(end)];
}
// v2.6 結算日、繳費日
const BANKS = ['CommBank', 'ANZ', 'ING', 'NAB', 'Westpac', 'Amex', 'Bankwest', 'Macquarie', 'ubank', 'Up'];
const stmtOn = (sd, y, m) => ymd(new Date(y, m, Math.min(sd, new Date(y, m + 1, 0).getDate())));     // 某個月的第 sd 號（月底不夠就用最後一天）
function dueOf(a, stmt) {                         // stmt 那天結算的這期，哪天要繳
  const d = parseYmd(stmt);
  if (a.payMode === 'free') return +a.freeDays > 0 && +a.statementDay > 0 ? addDays(stmtOn(+a.statementDay, d.getFullYear(), d.getMonth() - 1), +a.freeDays) : '';
  for (let k = 0; k < 3; k++) { if (!(+a.payDay > 0)) break; const p = stmtOn(+a.payDay, d.getFullYear(), d.getMonth() + k); if (p > stmt) return p; }
  return '';
}
function nextDue(a, from = ymd(new Date())) {      // 今天（含）以後最近一次繳費：{ s: 結算日, due: 繳費日 }
  const d = parseYmd(from);
  if (a.payMode === 'free') {
    if (!(+a.statementDay > 0 && +a.freeDays > 0)) return null;
    for (let k = -3; k <= 2; k++) { const s = stmtOn(+a.statementDay, d.getFullYear(), d.getMonth() + k), due = dueOf(a, s); if (due >= from) return { s, due }; }
    return null;
  }
  if (!(+a.payDay > 0)) return null;
  for (let k = 0; k < 3; k++) { const p = stmtOn(+a.payDay, d.getFullYear(), d.getMonth() + k); if (p >= from) return { s: '', due: p }; }
  return null;
}
const mdFmt = s => { const d = parseYmd(s); return `${d.getMonth() + 1}/${d.getDate()}`; };
function paidSince(a, n) {   // v3.37.2 這一期結算之後繳了多少（轉帳進這張卡）
  let from = n.s; if (!from) { const d = parseYmd(n.due); from = ymd(new Date(d.getFullYear(), d.getMonth() - 1, d.getDate())); }
  const today = ymd(new Date()), L = db.expenses.filter(x => x.type === 'transfer' && x.toAcct === a.id && x.date > from && x.date <= today);
  return { amt: Math.round(L.reduce((t, x) => t + (+(x.toAmt || x.amount) || 0), 0) * 100) / 100, last: L.reduce((m, x) => x.date > m ? x.date : m, '') };
}

function planValue(p, amount) {
  if (p.kind === 'cash') return amount * (p.rate || 0) / 100;
  return p.mode === 'mpd' ? amount * (p.mpd || 0) : (p.per ? amount / p.per : 0);     // mpd：每 1 元 X 哩；per：每 X 元 1 哩
}
function cardRebate(a, per) {                     // 本期預估回饋（依每筆記帳時套用的方案）；v3.41 per＝[s, e] 可指定期間
  const [s, e] = per || cardPeriod(a);
  const today = ymd(new Date());
  const rows = db.expenses.filter(x => txType(x) === 'expense' && x.acct === a.id && x.date >= s && x.date <= e && x.date <= today);
  const by = {}; let none = 0;
  for (const x of rows) {
    const p = (a.plans || []).find(q => q.id === x.plan);
    if (!p) { none += x.amount; continue; }
    (by[p.id] = by[p.id] || { p, spend: 0 }).spend += x.amount;
  }
  let cash = 0, miles = 0;
  const lines = Object.values(by).map(({ p, spend }) => {
    let v = planValue(p, spend); if (p.cap) v = Math.min(v, p.cap);
    if (p.kind === 'cash') cash += v; else miles += v;
    return { p, spend, v };
  });
  return { s, e, spend: rows.reduce((t, x) => t + x.amount, 0), lines, none, cash, miles, n: rows.length };
}
const planLabel = p => p.kind === 'cash' ? `${p.name} ${p.rate}%` : p.mode === 'mpd' ? `${p.name} 每 1 元 ${p.mpd} 哩` : `${p.name} 每 ${p.per} 元 1 哩`;
const rebateText = (cash, miles) => [cash ? money(cash) : '', miles ? num1(miles) + ' 哩' : ''].filter(Boolean).join('＋') || '—';

// ---------- 畫面 ----------
function renderMoney() {
  postLoans();                                  // v3.2 貸款到扣款日自動記一筆
  noteClean37();                                // v3.37 自動記帳的舊備註清掉
  const [y, m] = moneyMonth.split('-').map(Number);
  const td = new Date();
  if (moneyTab === 'acct') $('#money-title').innerHTML = `歡迎回來<svg class="hello-pig" viewBox="0 0 44 36" aria-hidden="true"><g class="coin"><circle cx="24" cy="5" r="4" fill="#F2C14E"/><text x="24" y="7" font-size="5" text-anchor="middle" fill="#B98A1E" font-weight="700">$</text></g>
  <ellipse cx="22" cy="23" rx="14" ry="10" fill="#F7B6C8"/><circle cx="35" cy="21" r="4.5" fill="#F4A3B9"/><circle cx="34" cy="20.5" r=".9" fill="#B5667E"/><circle cx="36.4" cy="20.5" r=".9" fill="#B5667E"/>
  <path d="M14 14 l2 -5 4 4z" fill="#F4A3B9"/><circle cx="29" cy="18" r="1.3" fill="#4A3A3F"/><ellipse cx="27" cy="23" rx="2" ry="1.2" fill="#F28CA8" opacity=".6"/>
  <rect x="20" y="13.2" width="7" height="1.6" rx=".8" fill="#C97A92"/><rect x="13" y="30" width="3.5" height="4" rx="1.5" fill="#F4A3B9"/><rect x="27" y="30" width="3.5" height="4" rx="1.5" fill="#F4A3B9"/>
  <path d="M8 22 q-4 -1 -3 -4" stroke="#F4A3B9" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg><small class="hello-date">今天是 ${td.getMonth() + 1}月${td.getDate()}日（${'日一二三四五六'[td.getDay()]}）</small>`;
  else $('#money-title').textContent = { ins: '保險', pts: '點數', set: '設定' }[moneyTab] || (moneyTab === 'list' ? '明細' : moneyTab === 'stat' && statBy !== 'sub' ? statTitle() : `${y}年${m}月`);   // v3.37
  $('#money-add').hidden = moneyTab !== 'acct';                       // v1.5：只有帳戶頁有右上角「記一筆」
  $('#money-new').hidden = moneyTab !== 'ins' && moneyTab !== 'pts';  // 保險、點數的「新增」放在右上角
  $('#money-new').textContent = moneyTab === 'ins' ? '＋ 新增保單' : '＋ 新增航空公司';
  document.querySelectorAll('.mntabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === moneyTab));
  ['list', 'stat', 'acct', 'ins', 'pts', 'set'].forEach(t => $('#money-' + t).hidden = t !== moneyTab);
  $('#money-monthnav').style.visibility = moneyTab === 'stat' && !(statSpan === '12m' && statBy !== 'sub') ? 'visible' : 'hidden';   // v3.37 明細改一個月一行、近 12 個月不用箭頭
  if (moneyTab === 'ins') return renderIns();
  if (moneyTab === 'pts') return renderPts();
  if (moneyTab === 'set') return renderSet();
  const list = db.expenses.filter(x => moneyTab === 'stat' ? statIn(x.date) : x.date.slice(0, 7) === moneyMonth)   // v3.37 統計可以看一整年／近 12 個月
    .sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : (b.t || 0) - (a.t || 0));
  const out = list.filter(x => txType(x) === 'expense').reduce((s, x) => s + myAmt(x), 0);
  const inc = list.filter(x => txType(x) === 'income').reduce((s, x) => s + myAmt(x), 0);
  const sum = `<div class="mgrid2"><div><span>支出</span><b class="neg">${money(out)}</b></div><div><span>收入</span><b class="pos">${money(inc)}</b></div></div>
    <div class="mbal"><span>結餘</span><b class="${inc - out >= 0 ? 'pos' : 'neg'}">${inc - out >= 0 ? '+' : ''}${money(inc - out)}</b></div>`;
  if (moneyTab === 'list') {
    renderListMonths();   // v3.37 Sarah：明細一個月一行，可以展開／收起
  } else if (moneyTab === 'stat') {
    document.querySelectorAll('.st-kind button').forEach(b => b.classList.toggle('on', b.dataset.k === statKind));
    document.querySelectorAll('.st-by button').forEach(b => b.classList.toggle('on', b.dataset.b === statBy));
    document.querySelectorAll('.st-own button').forEach(b => b.classList.toggle('on', b.dataset.o === statOwn));
    document.querySelectorAll('.st-span button').forEach(b => b.classList.toggle('on', b.dataset.s === statSpan)); document.querySelector('.st-span').style.display = statBy === 'sub' ? 'none' : '';   // v3.37
    const rows = statRows(list, statKind);
    const total = rows.reduce((s, x) => s + x.amount, 0);
    const groups = {};
    rows.forEach(x => {
      const k = statBy === 'cat' ? (x.cat || 'other') : statBy === 'proj' ? x.proj : (x.acct || '_none');
      const g = (groups[k] = groups[k] || { sum: 0, n: 0, subs: {} }); g.sum += x.amount; if (statBy === 'cat' || x.first) g.n++;
      if (statBy === 'cat') { const sn = subName(x.cat, x.sub) || '（沒選子項目）'; g.subs[sn] = (g.subs[sn] || 0) + x.amount; }
    });
    const arr = Object.entries(groups).sort((a, b) => b[1].sum - a[1].sum);
    let off = 0, ring = '';
    const C = 2 * Math.PI * 70;
    arr.forEach(([k, g], i) => {
      const len = total ? g.sum / total * C : 0;
      ring += `<circle r="70" cx="90" cy="90" fill="none" stroke="${CHART_COLORS[i % CHART_COLORS.length]}" stroke-width="26"
        stroke-dasharray="${Math.max(0, len - 1.5)} ${C}" stroke-dashoffset="${-off}" transform="rotate(-90 90 90)"/>`;
      off += len;
    });
    const label = k => statBy === 'cat' ? `${catIcon(k, 'ci sm')} ${esc(catInfo(k).name)}` : statBy === 'proj' ? statLabel(k)
      : (k === '_none' ? '沒有帳戶（別人先付）' : (ACCT_T[(acctOf(k) || {}).type] || { icon: '' }).icon + ' ' + esc(acctName(k) || '（已刪除的帳戶）'));
    const subsOf = g => { const e = Object.entries(g.subs); return e.length > 1 || (e.length === 1 && e[0][0] !== '（沒選子項目）')
      ? `<div class="subsum">${e.sort((a, b) => b[1] - a[1]).map(([n, v]) => `<span>${esc(n)} ${money(v)}</span>`).join('')}</div>` : ''; };
    $('#money-stat-body').innerHTML = ownSum(list) + (arr.length ? `
      <div class="card donut"><svg viewBox="0 0 180 180" width="190" height="190"><circle r="70" cx="90" cy="90" fill="none" stroke="var(--line2)" stroke-width="26"/>${ring}</svg>
        <div class="dc"><span>${statKind === 'expense' ? '支出' : '收入'}</span><b>${money(total)}</b></div></div>
      ${arr.map(([k, g], i) => `<div class="srank" data-k="${esc(String(k))}"><span class="sl">${label(k)}</span><b>${money(g.sum)}</b>
        <div class="bar"><i style="width:${total ? g.sum / total * 100 : 0}%;background:${CHART_COLORS[i % CHART_COLORS.length]}"></i></div>
        <small>${g.n} 筆</small><small class="r">${total ? Math.round(g.sum / total * 100) : 0}%</small>${statBy === 'cat' ? subsOf(g) : ''}</div>`).join('')}`
      : `<p class="empty">這個月沒有${statKind === 'expense' ? '支出' : '收入'}紀錄</p>`);
    statExtras(); statRowsOpen(list);   // v3.37
  } else {
    const net = db.accounts.reduce((s, a) => s + acctHome(a), 0);
    let h = `<div class="card"><div class="mbal" style="border:0;margin:0;padding:0"><span>淨資產（所有帳戶加總）</span><b class="${net >= 0 ? 'pos' : 'neg'}">${money(net)}</b></div></div>`;
    for (const [k, icon, name] of ACCT_TYPES) {
      const as = db.accounts.filter(a => a.type === k);
      if (!as.length) continue;
      const sub = as.reduce((s, a) => s + acctHome(a), 0);
      h += `<div class="sec acc-sec"><span>${icon} ${name}</span><span>${money(sub)}</span></div>` +
        as.map(a => {
          const b = acctBalance(a);
          const due = k === 'credit' ? (() => { const n = nextDue(a); return n ? `・繳款日 ${mdFmt(n.due)}` : ''; })() : '';   // v3.37.3
          const extra = due + (k === 'credit' && (a.plans || []).length ? (() => { const r = cardRebate(a); return `<br>本期預估回饋 ${rebateText(r.cash, r.miles)}`; })() : '');
          return `<button class="arow" data-id="${a.id}"><span class="xt">${esc(a.name)}<small>${name}${a.last4 ? `（${esc(a.last4)}）` : ''}${extra}</small></span>
          <b class="${b < 0 ? 'neg' : ''}">${moneyC(b, a.cur)}${a.cur && a.cur !== HOME ? `<small class="tot">≈ ${money(acctHome(a))}</small>` : ''}</b><span class="chev">›</span></button>`; }).join('');
    }
    h = h.replace('</div></div>', '</div></div>' + homeExtras());
    if (!db.accounts.length) h += '<p class="empty">還沒有帳戶。到最下面「設定」→「資產」（銀行、現金）、「負債」（信用卡）加進來，輸入現在的餘額就好。</p>';
    h += '<p class="tray-hint">銀行、現金在「設定 › 資產」，信用卡在「設定 › 負債」；舊的記帳資料可以在「設定 › 其他 › 匯入」匯進來。</p>';
    $('#money-acct').innerHTML = dashCards() + renderIsland(net) + dashBS() + h;
    startPets();
  }
}

// ====================================================================
// 記一筆（像 DuoPurse：一行一行，點「分類 ›」「帳戶 ›」再選）
// ====================================================================
// openExpense：v3.0 搬到 extra.js 最後一段（多分類、專案、分期、分帳）
const defaultPlan = id => { const a = acctOf(id); if (!a || a.type !== 'credit') return ''; const p = (a.plans || []).find(q => q.isDefault); return p ? p.id : ''; };

// ---------- 選分類（有子項目的會出現 ›，點進去再選） ----------
function pickCategory(kind, cur, curSub, done, back) {
  let open = null;                                // 正在看哪一個分類的子項目
  const draw = () => {
    if (!open) {
      openSheet(`<div class="shead"><button class="txt" id="c-back">‹ 返回</button><b>選擇${kind === 'income' ? '收入' : '支出'}分類</b><span></span></div>
        <div class="list">${catsOf(kind).filter(c => !window.__catOwn || !!c.biz === (window.__catOwn === 'biz')).map(c => `<button class="lrow cat" data-k="${c.k}">${catIcon(c.k)}<span class="lv big">${esc(c.name)}${c.k === cur && curSub ? `<small>${esc(subName(c.k, curSub))}</small>` : ''}</span>
          ${c.subs.length ? '<span class="chev">›</span>' : (c.k === cur ? '<span class="check">✓</span>' : '')}</button>`).join('')}</div>
        <div class="btns"><button id="c-new">＋ 新增分類</button></div>`);
      $('#c-back').onclick = back;
      $('#sheet .list').onclick = e => { const b = e.target.closest('.lrow'); if (!b) return; const c = catInfo(b.dataset.k);
        if (c.subs.length) { open = c; draw(); } else done(c.k, ''); };
      $('#c-new').onclick = () => { const name = prompt('新分類的名稱'); if (!name || !name.trim()) return;
        const icon = (prompt('圖示（貼一個表情符號，可以不填）', '🏷️') || '🏷️').trim().slice(0, 2);
        db.cats.push({ k: 'c_' + uid(), name: name.trim(), icon, color: '#E9E9E6', kind, subs: [], biz: window.__catOwn === 'biz' }); save(); draw(); };
    } else {
      const c = open;
      openSheet(`<div class="shead"><button class="txt" id="c-back">‹ 分類</button><b>${c.icon} ${esc(c.name)}</b><span></span></div>
        <div class="list"><button class="lrow" data-s=""><span class="lv big">只選「${esc(c.name)}」</span>${c.k === cur && !curSub ? '<span class="check">✓</span>' : ''}</button>
        ${c.subs.map(s => `<button class="lrow" data-s="${s.k}"><span class="lv big">${esc(s.name)}</span>${c.k === cur && s.k === curSub ? '<span class="check">✓</span>' : ''}</button>`).join('')}</div>
        <div class="btns"><button id="c-newsub">＋ 新增子項目</button></div>`);
      $('#c-back').onclick = () => { open = null; draw(); };
      $('#sheet .list').onclick = e => { const b = e.target.closest('.lrow'); if (b) done(c.k, b.dataset.s); };
      $('#c-newsub').onclick = () => { const name = prompt(`「${c.name}」底下的新子項目`); if (!name || !name.trim()) return;
        c.subs.push({ k: uid(), name: name.trim() }); save(); draw(); };
    }
  };
  draw();
}

function pickAccount(cur, done, back) {
  openSheet(`<div class="shead"><button class="txt" id="p-back">‹ 返回</button><b>選擇帳戶</b><span></span></div>
    ${ACCT_TYPES.map(([k, icon, n]) => { const as = db.accounts.filter(a => a.type === k); return as.length ? `<div class="sec">${icon} ${n}</div><div class="list">${as.map(a =>
      `<button class="lrow" data-id="${a.id}"><span class="lv big">${esc(a.name)}</span><small class="muted">${moneyC(acctBalance(a), a.cur)}</small>${a.id === cur ? '<span class="check">✓</span>' : ''}</button>`).join('')}</div>` : ''; }).join('')}
    ${db.accounts.length ? '' : '<p class="empty">還沒有帳戶，先到「帳戶」新增。</p>'}`);
  $('#p-back').onclick = back;
  $('#sheet').querySelectorAll('.lrow').forEach(b => b.onclick = () => done(b.dataset.id));
}

function pickPlan(a, cur, done, back) {
  openSheet(`<div class="shead"><button class="txt" id="p-back">‹ 返回</button><b>回饋方案</b><span></span></div>
    <div class="list"><button class="lrow" data-id=""><span class="lv big">不套用</span>${!cur ? '<span class="check">✓</span>' : ''}</button>
    ${(a.plans || []).map(p => `<button class="lrow" data-id="${p.id}"><span class="lv big">${esc(planLabel(p))}${p.isDefault ? '<small>預設</small>' : ''}</span>${p.id === cur ? '<span class="check">✓</span>' : ''}</button>`).join('')}</div>`);
  $('#p-back').onclick = back;
  $('#sheet').querySelectorAll('.lrow').forEach(b => b.onclick = () => done(b.dataset.id));
}

// ====================================================================
// 帳戶：新增／修改；信用卡另有「卡片詳情」（本期預估回饋、回饋方案、回饋紀錄）
// ====================================================================
function openAccount(a) {
  if (a && a.type === 'credit') return openCard(a);
  if (a) return openAcctView(a);
  editAccount(a);
}
function editAccount(a, back, draft) {
  const isNew = !a;
  // draft：去編輯回饋方案再回來時，先把表單填的內容收著（方案也先放 draft，按「儲存」才真的存）
  const v = draft || a || { name: '', type: 'bank', last4: '', statementDay: '', payDay: '', payMode: 'free', freeDays: '' };
  const plans = draft ? draft.plans : (a && a.plans ? a.plans.map(p => ({ ...p })) : []);
  const bal = a ? acctBalance(a) : '';
  const balVal = draft ? draft.bal : (a ? Math.abs(v.type === 'credit' ? Math.min(0, bal) : bal) : '');
  let type = v.type;
  const bank = '__other';                     // v2.7 帳戶名稱改回自己打（不用清單）
  let pm = v.payMode === 'day' || (!v.payMode && v.payDay) ? 'day' : 'free';
  openSheet(`
    <div class="shead"><button class="txt" id="a-cancel">${back ? '‹ 返回' : '取消'}</button><b>${isNew ? '新增帳戶' : '修改帳戶'}</b><button class="txt strong" id="a-save">儲存</button></div>
    <label>種類</label>
    <div class="seg seg3" id="a-type">${ACCT_TYPES.filter(([k]) => !v.only || v.only.includes(k)).map(([k, i, n]) => `<button type="button" data-k="${k}" class="${k === v.type ? 'on' : ''}">${i} ${n}</button>`).join('')}</div>
    <div id="a-namebox"><label>帳戶名稱</label>
      <input id="a-name" value="${v.type === 'cash' ? '' : esc(v.name)}" placeholder="例如：Comm、ANZ、ING、Amex、NAB">
      <p class="hint" id="a-namehint"></p>
      <label>卡號或帳號末四碼 <span class="opt-tag">可不填</span></label><input id="a-last4" inputmode="numeric" maxlength="4" value="${esc(v.last4 || '')}" placeholder="1234"></div>
    <div id="a-cardbox"><label>每月幾號結算</label>
      <input id="a-sd" type="number" inputmode="numeric" min="1" max="28" value="${v.statementDay || ''}" placeholder="例如：18">
      <label>繳費日怎麼算</label>
      <div class="seg seg2" id="a-pm"><button type="button" data-pm="free" class="${pm === 'free' ? 'on' : ''}">最長免息幾天</button><button type="button" data-pm="day" class="${pm === 'day' ? 'on' : ''}">每月固定幾號</button></div>
      <div id="a-fdbox"><div class="fdrow"><input id="a-fd" type="number" inputmode="numeric" min="1" max="90" value="${v.freeDays || ''}" placeholder="例如：55"><span>天</span></div></div>
      <div id="a-pdbox"><input id="a-pd" type="number" inputmode="numeric" min="1" max="31" value="${v.payDay || ''}" placeholder="每月幾號繳，例如：5"></div>
      <p class="hint due-preview" id="a-due"></p>
      <label>扣款帳戶 <span class="opt-tag">可不填</span></label>
      <select id="a-pf"><option value="">不設定</option>${db.accounts.filter(z => z.type !== 'credit' && (!a || z.id !== a.id)).map(z => `<option value="${z.id}"${z.id === v.payFrom ? ' selected' : ''}>${esc(z.name)}${z.last4 ? ` (${esc(z.last4)})` : ''}</option>`).join('')}</select>
      <p class="hint">平常用哪個帳戶繳這張卡。按「💳 繳款」時會從這裡扣。</p>
      <div class="fsec">回饋方案（里程、現金回饋） <button class="txt strong" id="a-addplan" type="button">＋ 新增</button></div>
      <div class="list">${plans.length ? plans.map((p, n) => `<button type="button" class="lrow" data-pn="${n}"><span class="lv big">${esc(planLabel(p))}${p.isDefault ? '<small>預設</small>' : ''}${p.cap ? `<small>每期上限 ${p.kind === 'cash' ? money(p.cap) : p.cap + ' 哩'}</small>` : ''}</span><span class="chev">›</span></button>`).join('')
        : '<p class="empty" style="padding:10px 12px">還沒有回饋方案。例如里程卡：按「＋ 新增」→ 里程回饋 → 每花 A$2.5 累積 1 哩。</p>'}</div></div>
    <label>幣別</label><select id="a-cur">${curOptions(v.cur || HOME)}</select>
    ${!isNew && db.expenses.some(x => x.acct === a.id || x.toAcct === a.id) ? '<p class="hint">已經有紀錄的帳戶最好不要換幣別（以前的金額不會跟著換算）。</p>' : '<p class="hint">例如日本旅遊帶的日圓現金、Wise 日圓帳戶，就選日圓。</p>'}
    <label id="a-bal-l"></label>
    <input id="a-bal" type="number" inputmode="decimal" step="0.01" value="${balVal}" placeholder="0.00">
    <p class="hint">${isNew ? '輸入現在的金額就好，之後每次記錄都會自動加減。' : '如果跟銀行對不起來，直接改成正確金額，App 會自動校正。'}</p>
    <p class="err" id="a-err"></p>
    ${isNew ? '' : '<div class="btns"><button class="danger" id="a-del">刪除帳戶</button></div>'}`);
  const curName = () => type === 'cash' ? (a && a.type === 'cash' ? a.name : '現金') : bank === '__other' ? $('#a-name').value.trim() : bank;
  const tmpAcc = () => ({ statementDay: parseInt($('#a-sd').value, 10) || '', payMode: pm, payDay: parseInt($('#a-pd').value, 10) || '', freeDays: parseInt($('#a-fd').value, 10) || '' });
  const paintDue = () => {
    $('#a-fdbox').hidden = pm !== 'free'; $('#a-pdbox').hidden = pm !== 'day';
    const t = tmpAcc(), n = nextDue(t);
    $('#a-due').innerHTML = pm === 'free' && !t.statementDay ? '要先填結算日，才算得出繳費日。'
      : n ? `${n.s ? `${mdFmt(n.s)} 結算 → ` : ''}<b>${mdFmt(n.due)} 前要繳</b>。行事曆那天會有「💳 繳費」提醒。` : '';
  };
  const paint = () => {
    $('#a-bal-l').textContent = type === 'credit' ? '現在欠多少（未繳的卡費）' : '現在有多少錢';
    $('#a-cardbox').hidden = type !== 'credit'; $('#a-namebox').hidden = type === 'cash';
    $('#a-namehint').textContent = '';
    paintDue();
  };
  paint();
  $('#a-type').onclick = e => { const b = e.target.closest('button'); if (!b) return; type = b.dataset.k;
    $('#a-type').querySelectorAll('button').forEach(z => z.classList.toggle('on', z === b)); paint(); };
  $('#a-pm').onclick = e => { const b = e.target.closest('button'); if (!b) return; pm = b.dataset.pm;
    $('#a-pm').querySelectorAll('button').forEach(z => z.classList.toggle('on', z === b)); paintDue(); };
  ['#a-sd', '#a-fd', '#a-pd'].forEach(s => $(s).oninput = paintDue);
  $('#a-last4').oninput = () => { $('#a-last4').value = $('#a-last4').value.replace(/\D/g, '').slice(0, 4); };
  $('#a-cancel').onclick = back || closeSheet;
  // 去新增／修改回饋方案：先收好表單，方案頁按儲存或取消都回到這裡
  const keep = () => ({ cur: $('#a-cur').value, name: curName(), type, last4: $('#a-last4').value, statementDay: $('#a-sd').value, payDay: $('#a-pd').value, payMode: pm, freeDays: $('#a-fd').value, payFrom: $('#a-pf').value, bal: $('#a-bal').value, plans, only: v.only });
  $('#a-addplan').onclick = () => { const d = keep(); editPlan(d, null, () => editAccount(a, back, d)); };
  $('#sheet').querySelectorAll('[data-pn]').forEach(b => b.onclick = () => { const d = keep(); editPlan(d, plans[+b.dataset.pn], () => editAccount(a, back, d)); });
  $('#a-save').onclick = () => {
    const name = curName();
    if (!name) return $('#a-err').textContent = '請寫帳戶名稱';
    let want = parseFloat($('#a-bal').value) || 0;
    if (type === 'credit') want = -Math.abs(want);
    const sd = parseInt($('#a-sd').value, 10);
    const pd = parseInt($('#a-pd').value, 10);
    const acc = a || { id: uid(), init: 0, plans: [], rebates: [] };
    const fd = parseInt($('#a-fd').value, 10), cr = type === 'credit';
    const cc = $('#a-cur').value; if (cc && cc !== HOME) acc.cur = cc; else delete acc.cur;
    Object.assign(acc, { name, type, last4: type === 'cash' ? '' : $('#a-last4').value, statementDay: cr && sd >= 1 && sd <= 28 ? sd : '',
      payMode: cr ? pm : '', payDay: cr && pm === 'day' && pd >= 1 && pd <= 31 ? pd : '', freeDays: cr && pm === 'free' && fd >= 1 && fd <= 90 ? fd : '', payFrom: cr ? $('#a-pf').value : '' });   // v3.21 扣款帳戶
    if (type === 'credit') {                    // v2.5 方案在這裡存；刪掉的方案，以前套用它的帳改成不套用
      const ids = new Set(plans.map(p => p.id));
      db.expenses.forEach(x => { if (x.acct === acc.id && x.plan && !ids.has(x.plan)) x.plan = ''; });
      acc.plans = plans;
    }
    if (!a) db.accounts.push(acc);
    acc.init = 0; acc.init = Math.round((want - acctBalance(acc)) * 100) / 100;
    save(); toast('已儲存');
    if (type === 'credit' && !isNew) openCard(acc); else { closeSheet(); renderMoney(); }
  };
  if (!isNew) $('#a-del').onclick = () => {
    const n = db.expenses.filter(x => x.acct === a.id || x.toAcct === a.id).length;
    $('#a-del').outerHTML = `<button class="danger" id="a-del2">確定刪除${n ? `（${n} 筆紀錄會變成「未指定帳戶」）` : ''}</button>`;
    $('#a-del2').onclick = () => {
      db.expenses.forEach(x => { if (x.acct === a.id) x.acct = ''; if (x.toAcct === a.id) x.toAcct = ''; });
      db.accounts = db.accounts.filter(z => z !== a); save(); closeSheet(); renderMoney(); toast('已刪除');
    };
  };
}

function openCard(a) {
  a.plans = a.plans || []; a.rebates = a.rebates || [];
  const r = cardRebate(a), bal = acctBalance(a);
  const fmt = s => { const d = parseYmd(s); return `${d.getMonth() + 1}/${d.getDate()}`; };
  const got = a.rebates.slice().sort((p, q) => p.date < q.date ? 1 : -1);
  openSheet(`
    <div class="shead"><button class="txt" id="k-close">關閉</button><b>${esc(a.name)}</b><button class="txt strong" id="k-edit">編輯</button></div>
    <div class="card"><div class="mbal" style="border:0;margin:0;padding:0"><span>目前欠款</span><b class="${bal < 0 ? 'neg' : ''}">${money(Math.min(0, bal))}</b></div>
      <div class="mbal"><span>本期消費（${fmt(r.s)}–${fmt(r.e)}${a.statementDay ? '' : '，沒設結算日先用整個月'}）</span><b>${money(r.spend)}</b></div>
      <p class="hint">${r.n} 筆</p>
      ${(() => { const n = nextDue(a); if (!n) return '<p class="hint">還沒設繳費日（按右上角「編輯」）。</p>'; const left = Math.round((parseYmd(n.due) - parseYmd(ymd(new Date()))) / 864e5);
        const pd = paidSince(a, n); return `<div class="mbal"><span>下次繳費${n.s ? `（${mdFmt(n.s)} 結算那期）` : ''}</span>${pd.amt > 0 ? `<b class="pos">✅ 已繳</b>` : `<b class="${left <= 3 ? 'neg' : ''}">${mdFmt(n.due)}・${left ? `還有 ${left} 天` : '今天'}</b>`}</div>${pd.amt > 0 ? `<p class="hint">${mdFmt(pd.last)} 繳了 ${money(pd.amt)}（繳費日 ${mdFmt(n.due)}）</p>` : ''}`; })()}</div>
    <div class="btns" style="margin:0 0 12px"><button id="k-pay">💳 繳款</button><button id="k-recon">🧾 對帳</button></div>
    <div class="card">
      <div class="mbal" style="border:0;margin:0;padding:0"><span>本期預估回饋</span><b class="pos">${rebateText(r.cash, r.miles)}</b></div>
      ${r.lines.map(l => `<div class="pline"><span>${esc(planLabel(l.p))}<small>消費 ${money(l.spend)}${l.p.cap ? `・上限 ${l.p.kind === 'cash' ? money(l.p.cap) : num1(l.p.cap) + ' 哩'}` : ''}</small></span>
        <b>${l.p.kind === 'cash' ? money(l.v) : num1(l.v) + ' 哩'}</b></div>${l.p.kind === 'miles' && l.v > 0 ? (() => { const nt = `${r.e.slice(5).replace('-', '/')} 期 ${l.p.name}`;
          return a.rebates.some(g => g.note === nt) ? '<p class="hint" style="text-align:right">✓ 這期已存入</p>'
            : `<button class="txt strong tomiles" data-plan2="${l.p.id}" data-v="${Math.floor(l.v)}" data-note="${esc(nt)}">✈️ 存入${progOf(l.p.prog) ? ' ' + esc(progOf(l.p.prog).airline) : '航空點數'}（${num1(Math.floor(l.v))} 點）</button>`; })() : ''}`).join('')}
      ${r.none ? `<div class="pline"><span>未套用方案</span><b class="muted">消費 ${money(r.none)}</b></div>` : ''}
      <p class="hint">依記帳時套用的方案估算，僅供參考；實際回饋以銀行入帳為準。</p></div>
    <div class="sec acc-sec"><span>回饋方案</span><button class="txt strong" id="k-addplan">設定 ›</button></div>
    <div class="list">${a.plans.length ? a.plans.map(p => `<button class="lrow" data-plan="${p.id}"><span class="lv big">${esc(planLabel(p))}${p.isDefault ? '<small>預設</small>' : ''}${p.cap ? `<small>每期上限 ${p.kind === 'cash' ? money(p.cap) : p.cap + ' 哩'}</small>` : ''}</span><span class="chev">›</span></button>`).join('')
      : '<p class="empty" style="padding:10px 12px">還沒有回饋方案，按「設定 ›」（或右上角「編輯」）新增里程、現金回饋。</p>'}</div>
    <div class="sec acc-sec"><span>回饋紀錄（實際拿到的）</span><button class="txt strong" id="k-addreb">＋ 記一筆</button></div>
    <div class="list">${got.length ? got.map(g => `<button class="lrow" data-reb="${g.id}"><span class="lv big">${g.kind === 'cash' ? money(g.value) : num1(g.value) + ' 哩'}<small>${g.date}${g.note ? '・' + esc(g.note) : ''}${g.kind === 'miles' && progOf(g.prog) ? '・已存入 ' + esc(progOf(g.prog).airline) : ''}</small></span><span class="chev">›</span></button>`).join('')
      : '<p class="empty" style="padding:10px 12px">銀行回饋入帳後記在這裡。</p>'}</div>
    ${got.length ? `<p class="hint">累計拿到：${rebateText(got.filter(g => g.kind === 'cash').reduce((s, g) => s + g.value, 0), got.filter(g => g.kind === 'miles').reduce((s, g) => s + g.value, 0))}</p>` : ''}`);
  $('#k-close').onclick = () => { closeSheet(); renderMoney(); };
  $('#k-recon').onclick = () => openRecon(a, () => openCard(a));
  $('#k-pay').onclick = () => openPay(a, () => openCard(a));   // v3.21
  $('#k-edit').onclick = () => editAccount(a, () => openCard(a));
  $('#k-addplan').onclick = () => editAccount(a, () => openCard(a));
  $('#k-addreb').onclick = () => editRebate(a, null);
  $('#sheet').querySelectorAll('.tomiles').forEach(b => b.onclick = () => { const p = a.plans.find(q => q.id === b.dataset.plan2);
    editRebate(a, null, { kind: 'miles', value: +b.dataset.v, prog: p && p.prog, note: b.dataset.note }); });
  $('#sheet').querySelectorAll('[data-plan]').forEach(b => b.onclick = () => editAccount(a, () => openCard(a)));
  $('#sheet').querySelectorAll('[data-reb]').forEach(b => b.onclick = () => editRebate(a, a.rebates.find(g => g.id === b.dataset.reb)));
}

function editPlan(a, p, back) {
  const isNew = !p;
  const v = p || { name: '', kind: 'cash', rate: '', per: '', cap: '', isDefault: !a.plans.some(q => q.isDefault) };
  let kind = v.kind, mode = v.mode || 'per';
  openSheet(`
    <div class="shead"><button class="txt" id="q-cancel">取消</button><b>${isNew ? '新增回饋方案' : '修改回饋方案'}</b><button class="txt strong" id="q-save">儲存</button></div>
    <label>方案名稱</label><input id="q-name" value="${esc(v.name)}" placeholder="例如：一般消費、海外、串流">
    <label>回饋型態</label>
    <div class="seg seg2" id="q-kind"><button type="button" data-k="cash" class="${kind === 'cash' ? 'on' : ''}">現金回饋</button><button type="button" data-k="miles" class="${kind === 'miles' ? 'on' : ''}">里程回饋</button></div>
    <div id="q-cash"><label>回饋比例</label><div class="inl"><input id="q-rate" type="number" inputmode="decimal" step="0.01" value="${v.rate}" placeholder="例如：1.5"><span>%</span></div></div>
    <div id="q-miles"><label>累積算法</label>
      <div class="seg seg2" id="q-mode"><button type="button" data-m="per" class="${mode === 'per' ? 'on' : ''}">每花多少錢 1 哩</button><button type="button" data-m="mpd" class="${mode === 'mpd' ? 'on' : ''}">每 1 元幾哩</button></div>
      <div class="inl" id="q-perbox"><span>每花 A$</span><input id="q-per" type="number" inputmode="decimal" step="0.01" value="${v.per}" placeholder="2.5"><span>累積 1 哩</span></div>
      <div class="inl" id="q-mpdbox"><span>每 A$1 累積</span><input id="q-mpd" type="number" inputmode="decimal" step="0.01" value="${v.mpd || ''}" placeholder="0.4"><span>哩</span></div>
      <p class="hint">例如「每 A$2.5 一哩」選左邊填 2.5；「每 A$1 = 0.4 哩」選右邊填 0.4（兩個其實一樣）。</p>
      <label>里程存到哪個航空點數</label><select id="q-prog">${progOptions(v.prog, PTS().length ? '先不選' : '（還沒有，先到「點數」頁新增）')}</select>
      <p class="hint">選好之後，每次按「💳 繳款」會自動把那一期的預估里程存進去。</p></div>
    <label class="check"><input type="checkbox" id="q-capon"${v.cap ? ' checked' : ''}> 每期回饋上限</label>
    <div id="q-capbox"><div class="inl"><input id="q-cap" type="number" inputmode="decimal" step="0.01" value="${v.cap}" placeholder="上限"><span id="q-capu"></span></div></div>
    <label class="check"><input type="checkbox" id="q-def"${v.isDefault ? ' checked' : ''}> 設為預設方案</label>
    <p class="hint">記帳選這張卡時自動套用預設方案，仍可逐筆改選其他方案。</p>
    <p class="err" id="q-err"></p>
    ${isNew ? '' : '<div class="btns"><button class="danger" id="q-del">刪除這個方案</button></div>'}`);
  const paint = () => { $('#q-cash').hidden = kind !== 'cash'; $('#q-miles').hidden = kind !== 'miles';
    $('#q-perbox').hidden = mode !== 'per'; $('#q-mpdbox').hidden = mode !== 'mpd';
    $('#q-capbox').hidden = !$('#q-capon').checked; $('#q-capu').textContent = kind === 'cash' ? 'A$' : '哩'; };
  paint();
  $('#q-kind').onclick = e => { const b = e.target.closest('button'); if (!b) return; kind = b.dataset.k;
    $('#q-kind').querySelectorAll('button').forEach(z => z.classList.toggle('on', z === b)); paint(); };
  $('#q-capon').onchange = paint;
  $('#q-mode').onclick = e => { const b = e.target.closest('button'); if (!b) return; mode = b.dataset.m;
    $('#q-mode').querySelectorAll('button').forEach(z => z.classList.toggle('on', z === b)); paint(); };
  const done = back || (() => openCard(a));
  $('#q-cancel').onclick = done;
  $('#q-save').onclick = () => {
    const name = $('#q-name').value.trim() || (kind === 'cash' ? '現金回饋' : '里程回饋');
    const rate = parseFloat($('#q-rate').value), per = parseFloat($('#q-per').value), cap = $('#q-capon').checked ? parseFloat($('#q-cap').value) : '';
    if (kind === 'cash' && !(rate > 0)) return $('#q-err').textContent = '請填回饋比例';
    const mpd = parseFloat($('#q-mpd').value);
    if (kind === 'miles' && mode === 'per' && !(per > 0)) return $('#q-err').textContent = '請填每花多少錢累積 1 哩';
    if (kind === 'miles' && mode === 'mpd' && !(mpd > 0)) return $('#q-err').textContent = '請填每 1 元累積幾哩';
    const plan = p || { id: uid() };
    Object.assign(plan, { name, kind, rate: kind === 'cash' ? rate : '', mode, per: kind === 'miles' && mode === 'per' ? per : '', mpd: kind === 'miles' && mode === 'mpd' ? mpd : '', prog: kind === 'miles' ? $('#q-prog').value : '', cap: cap > 0 ? cap : '', isDefault: $('#q-def').checked });
    if (isNew) a.plans.push(plan);
    if (plan.isDefault) a.plans.forEach(q => { if (q !== plan) q.isDefault = false; });
    if (back) { toast('記得按右上角「儲存」帳戶'); return done(); }
    save(); toast('已儲存'); done();
  };
  if (!isNew) $('#q-del').onclick = () => {
    const i = a.plans.indexOf(p); if (i >= 0) a.plans.splice(i, 1);
    if (back) return done();
    db.expenses.forEach(x => { if (x.plan === p.id) x.plan = ''; });
    save(); toast('已刪除'); done();
  };
}

function editRebate(a, g, preset) {
  const isNew = !g;
  const dp = a.plans.find(q => q.isDefault) || a.plans[0] || { kind: 'cash' };
  const v = g || Object.assign({ date: ymd(new Date()), kind: dp.kind, value: '', note: '', prog: dp.prog || '' }, preset || {});
  let kind = v.kind;
  openSheet(`
    <div class="shead"><button class="txt" id="g-cancel">取消</button><b>${isNew ? '記一筆回饋' : '修改回饋'}</b><button class="txt strong" id="g-save">儲存</button></div>
    <div class="seg seg2" id="g-kind"><button type="button" data-k="cash" class="${kind === 'cash' ? 'on' : ''}">現金回饋</button><button type="button" data-k="miles" class="${kind === 'miles' ? 'on' : ''}">里程</button></div>
    <label id="g-vl"></label><input id="g-val" type="number" inputmode="decimal" step="0.01" value="${v.value}" class="big">
    <label>日期</label><input id="g-date" type="date" value="${v.date}">
    <div id="g-progbox"><label>存到哪個航空點數</label><select id="g-prog">${progOptions(v.prog, '不存入（只記在這張卡）')}</select></div>
    <label>備註</label><input id="g-note" value="${esc(v.note || '')}" placeholder="例如：11 月帳單回饋">
    <p class="hint" id="g-hint"></p>
    <p class="err" id="g-err"></p>
    ${isNew ? '' : '<div class="btns"><button class="danger" id="g-del">刪除</button></div>'}`);
  const paint = () => { $('#g-vl').textContent = kind === 'cash' ? '回饋金額（A$）' : '拿到幾哩';
    $('#g-hint').textContent = kind === 'cash' ? '現金回饋會自動記成這張卡的一筆「收入・信用卡回饋」，欠款會跟著減少。' : '里程不影響帳戶餘額；選了航空點數，會自動加到那裡的點數並留紀錄。'; $('#g-progbox').hidden = kind !== 'miles'; };
  paint();
  $('#g-kind').onclick = e => { const b = e.target.closest('button'); if (!b) return; kind = b.dataset.k;
    $('#g-kind').querySelectorAll('button').forEach(z => z.classList.toggle('on', z === b)); paint(); };
  $('#g-cancel').onclick = () => openCard(a);
  $('#g-save').onclick = () => {
    const value = Math.round(parseFloat($('#g-val').value) * 100) / 100;
    if (!(value > 0)) return $('#g-err').textContent = '請填數字';
    const reb = g || { id: uid() };
    if (reb.tx) db.expenses = db.expenses.filter(x => x.id !== reb.tx);          // 修改時先拿掉舊的那筆收入
    Object.assign(reb, { kind, value, date: $('#g-date').value || ymd(new Date()), note: $('#g-note').value.trim(), tx: '', prog: kind === 'miles' ? $('#g-prog').value : '' });
    syncPointLog(['reb', reb.id], kind === 'miles' ? value : 0, reb.prog, { date: reb.date, src: 'card', note: reb.note });
    if (kind === 'cash') { const id = uid(); reb.tx = id;
      db.expenses.push({ id, t: Date.now(), type: 'income', amount: value, cat: 'rebate', sub: '', acct: a.id, date: reb.date, merchant: '', note: reb.note || `${a.name} 回饋` }); }
    if (isNew) a.rebates.push(reb);
    save(); toast('已記錄回饋'); openCard(a);
  };
  if (!isNew) $('#g-del').onclick = () => {
    if (g.tx) db.expenses = db.expenses.filter(x => x.id !== g.tx);
    syncPointLog(['reb', g.id], 0, '', {});
    a.rebates = a.rebates.filter(z => z !== g); save(); toast('已刪除'); openCard(a);
  };
}

// ---------- 餘額校正（匯入時用來對齊帳戶餘額；不算進收支統計） ----------
function openAdjust(x) {
  openSheet(`<div class="shead"><button class="txt" id="j-close">關閉</button><b>⚖️ 餘額校正</b><span></span></div>
    <p class="hint">這筆是用來把「${esc(acctName(x.acct) || '帳戶')}」的餘額對齊用的，不算支出也不算收入，統計裡不會出現。</p>
    <div class="summary"><div><span>金額</span><b>${x.amount >= 0 ? '+' : ''}${money(x.amount)}</b></div><div><span>日期</span><b>${x.date}</b></div></div>
    <div class="btns"><button class="danger" id="j-del">刪除這筆</button></div>`);
  $('#j-close').onclick = closeSheet;
  $('#j-del').onclick = () => { db.expenses = db.expenses.filter(z => z !== x); save(); closeSheet(); renderMoney(); toast('已刪除'); };
}

// ---------- 從 DuoPurse 匯入 CSV ----------
function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim()));
}
const CAT_ALIAS = { '薪水': '薪資', '餐飲': '外食', '居家': '家用', '醫療': '醫療/保險/健身房', '網路訂閱/手機網費': '網路訂閱 / 手機網費', '其他': null };
const CAT_ICON = { '台灣副卡': '💳' };
function guessAcctType(name) { return /現金|cash/i.test(name) ? 'cash' : /結算|繳費|信用卡|卡|visa|master|amex/i.test(name) ? 'credit' : 'bank'; }
function catByName(name, kind) {                  // 用名字找分類，找不到就新增
  if (!name || name === '其他') return kind === 'income' ? 'other_in' : 'other';
  const nm = CAT_ALIAS[name] || name;
  let c = db.cats.find(z => z.name === nm && z.kind === kind);
  if (!c) { c = { k: 'c_' + uid(), name: nm, icon: CAT_ICON[nm] || '🏷️', color: '#E9E9E6', kind, subs: [] }; db.cats.push(c); }
  return c.k;
}
function subByName(catK, name) {
  if (!name) return '';
  const c = catInfo(catK); if (!c.subs) return '';
  let s = c.subs.find(z => z.name === name);
  if (!s) { s = { k: uid(), name }; c.subs.push(s); }
  return s.k;
}

// v3.12.3：讀使用者選的檔案（iPhone 要讀完才能清 input；讀不到要講）
function readPicked(f, then, done) {
  toast('讀取檔案中…');
  const fail = err => { if (done) done(); toast('讀不到這個檔案' + (err && err.name ? '（' + err.name + '）' : '') + '。請先在「檔案」App 把它下載到 iPhone 上，再試一次'); };
  try {
    const r = new FileReader();
    r.onload = () => { if (done) done(); try { then(String(r.result || '')); } catch (e) { console.error(e); toast('匯入時出錯了：' + (e && e.message || e)); } };
    r.onerror = () => fail(r.error);
    r.readAsText(f, 'utf-8');
  } catch (e) { fail(e); }
}
// v3.12.3：每次新做一個檔案選擇器（放進畫面裡，選完、讀完才拿掉）
function pickFile(then) {
  const i = document.createElement('input'); i.type = 'file';
  i.style.cssText = 'position:fixed;left:-1000px;top:0;opacity:0';
  document.body.appendChild(i);
  i.addEventListener('change', () => { const f = i.files && i.files[0]; if (f) readPicked(f, then, () => i.remove()); else i.remove(); });
  i.click();
}
function importAny(text) {   // v3.12：CSV 或備份檔都可以，自己判斷
  const t = String(text || '').replace(/^\uFEFF/, '').trim();
  if (t[0] === '{' && typeof askImport === 'function') return askImport(t, false);
  return importCSV(t);
}
function importCSV(text) {
  const rows = parseCSV(text);
  const head = rows.shift() || [];
  const col = n => head.indexOf(n);
  if (['日期', '類型', '金額', '帳戶'].some(n => col(n) < 0)) { toast('看不懂這個檔案，請確認是記帳 App 匯出的 CSV 檔案'); return; }
  const get = (r, n) => (col(n) >= 0 ? (r[col(n)] || '').trim() : '');
  const seen = {}, keyOf = r => { const k = head.map((h, i) => r[i]).join('|'); seen[k] = (seen[k] || 0) + 1; return k + '#' + seen[k]; };
  const have = new Set(db.expenses.filter(x => x.src).map(x => x.src));
  const acctNames = new Set(), items = [];
  for (const r of rows) {
    const date = get(r, '日期'), amt = parseFloat(get(r, '金額')), local = parseFloat(get(r, '本幣金額'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !(amt >= 0)) continue;
    const src = 'duo:' + keyOf(r);
    const it = { date, time: get(r, '時間'), t: get(r, '類型'), amt, local: isNaN(local) ? amt : local, acct: get(r, '帳戶'), to: get(r, '轉入帳戶'),
      cat: get(r, '分類'), sub: get(r, '子分類'), item: get(r, '品項'), merchant: get(r, '商家'), note: get(r, '備註'), src, dup: have.has(src) };
    if (it.acct) acctNames.add(it.acct); if (it.to) acctNames.add(it.to);
    items.push(it);
  }
  const fresh = items.filter(i => !i.dup);
  const newAccts = [...acctNames].filter(n => !db.accounts.some(a => a.name === n));
  openSheet(`<div class="shead"><button class="txt" id="i-no">取消</button><b>匯入 CSV 檔案</b><span></span></div>
    <div class="summary"><div><span>紀錄</span><b>${items.length} 筆${items.length - fresh.length ? `（${items.length - fresh.length} 筆已經匯入過，會跳過）` : ''}</b></div>
      <div><span>帳戶</span><b>${[...acctNames].map(esc).join('、') || '—'}</b></div>
      ${newAccts.length ? `<div><span>新帳戶</span><b>會自動新增 ${newAccts.length} 個</b></div>` : ''}</div>
    <p class="hint">沒有分類的「支出」（通常是用來調整餘額的）會變成「餘額校正」，不算進收支統計。匯入後會請你確認每個帳戶現在的餘額。</p>
    <div class="btns"><button class="primary" id="i-ok"${fresh.length ? '' : ' disabled'}>匯入 ${fresh.length} 筆</button></div>`);
  $('#i-no').onclick = closeSheet;
  $('#i-ok').onclick = () => {
    const idOf = name => {
      if (!name) return '';
      let a = db.accounts.find(z => z.name === name);
      if (!a) { const sd = (name.match(/(\d{1,2})號/) || [])[1]; a = { id: uid(), name, type: guessAcctType(name), last4: '', init: 0, statementDay: sd && +sd <= 28 ? +sd : '', plans: [], rebates: [] }; db.accounts.push(a); }
      return a.id;
    };
    let n = 0;
    for (const i of fresh) {
      const base = { id: uid(), by: 'import', t: Date.parse(i.date + 'T' + (i.time || '00:00')) || Date.now(), date: i.date, src: i.src,
        acct: idOf(i.acct), merchant: i.merchant, note: [i.item, i.note].filter(Boolean).join('・'), sub: '', plan: '' };
      let x;
      if (i.t === '轉帳') x = { ...base, type: 'transfer', amount: i.amt, cat: 'transfer', toAcct: idOf(i.to) };
      else if (i.t === '收入') { const k = catByName(i.cat, 'income'); x = { ...base, type: 'income', amount: i.amt, cat: k, sub: subByName(k, i.sub) }; }
      else if (i.t === '退款') x = { ...base, type: 'income', amount: i.amt, cat: 'refund', note: base.note || (i.cat ? i.cat + '退款' : '') };
      else if (!i.cat) x = { ...base, type: 'adjust', amount: i.local, cat: 'adjust' };
      else { const k = catByName(i.cat, 'expense'); x = { ...base, type: 'expense', amount: i.amt, cat: k, sub: subByName(k, i.sub) }; }
      db.expenses.push(x); n++;
      if (x.type === 'expense') { const a = db.expenses.findIndex(z => z.auto && Math.abs((+z.amount || 0) - x.amount) < 0.005 && Math.abs((Date.parse(z.date) - Date.parse(x.date)) / 864e5) <= 1); if (a >= 0) db.expenses.splice(a, 1); }   // v3.14
    }
    save(); toast(`匯入了 ${n} 筆`);
    reconcileAccounts();
  };
}

function reconcileAccounts() {
  openSheet(`<div class="shead"><button class="txt" id="r-skip">先不用</button><b>確認帳戶餘額</b><button class="txt strong" id="r-ok">確定</button></div>
    <p class="hint">下面是照紀錄算出來的餘額。請對照原本的記帳 App 或網銀，把不一樣的改成正確金額（信用卡欠款請填負數，例如 -691.84）。</p>
    ${db.accounts.map(a => `<label>${ACCT_T[a.type].icon} ${esc(a.name)}</label><input type="number" inputmode="decimal" step="0.01" data-a="${a.id}" value="${acctBalance(a)}">`).join('')}`);
  $('#r-skip').onclick = () => { closeSheet(); moneyTab = 'acct'; renderMoney(); };
  $('#r-ok').onclick = () => {
    $('#sheet').querySelectorAll('input[data-a]').forEach(inp => {
      const a = acctOf(inp.dataset.a), want = parseFloat(inp.value);
      if (a && !isNaN(want)) a.init = Math.round(((a.init || 0) + want - acctBalance(a)) * 100) / 100;
    });
    save(); closeSheet(); moneyTab = 'acct'; renderMoney(); toast('帳戶餘額已更新');
  };
}

// ---------- 島上的小動物自由走動（布偶貓、卡爾比犬） ----------
let petRaf = 0;
const ISL_INNER = landInner(.78);   // v3.6 從 LAND 算
function inPoly(x, y, poly) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j];
  if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; }
function walkable(x, y) {
  if (!inPoly(x, y, ISL_INNER)) return false;                                         // 島的邊緣（v2.1 不規則形狀）
  if (SHOW_POND && ((x - 271 - POND_D[0]) / 32) ** 2 + ((y - 128 - POND_D[1]) / 21) ** 2 < 1) return false;               // 池塘
  if (x > 148 && x < 184 && y > 74 && y < 94) return false;                           // 花草叢
  if (x > CAR_XY[0] - 28 && x < CAR_XY[0] + 28 && y > CAR_XY[1] - 18 && y < CAR_XY[1] + 16) return false;                          // 車子
  if (x > 168 && x < 224 && y > 64 && y < 103) return false;
  if (x > 170 && x < 258 && y > 124 && y < 154) return false;                         // v3.9 烏魯魯                          // v2.3 健身角（單槓、啞鈴架）
  return true;
}
function randomSpot() { for (let i = 0; i < 60; i++) { const x = 50 + Math.random() * 280, y = 60 + Math.random() * 130; if (walkable(x, y)) return [x, y]; } return [190, 170]; }
function startPets() {         // v2.0：貓、狗、Ben、Sarah 都在島上自由走動；Ben 和 Sarah 偶爾走到彼此旁邊冒愛心
  cancelAnimationFrame(petRaf);
  const cfg = [['pet-cat', 150, 150, 14, .95], ['pet-dog', 230, 160, 22, 1.1], ['p-ben', ...PPL[0], 11, 1, 1], ['p-sarah', ...PPL[1], 11, 1, 1], ...isleCfg()];
  const all = cfg.map(([id, x, y, speed, size, person]) => {
    const el = document.getElementById(id); if (!el) return null;
    return { id, el, x, y, tx: x, ty: y, wait: 800 + Math.random() * 2500, speed, dir: 1, size, person: !!person };
  }).filter(Boolean);
  if (!all.length) return;
  const ben = all.find(p => p.id === 'p-ben'), sarah = all.find(p => p.id === 'p-sarah'), heart = document.getElementById('isl-heart');
  const cat = all.find(p => p.id === 'pet-cat'), gym = document.getElementById('isl-gym'), lift = document.getElementById('isl-lift'), toy = document.getElementById('isl-toy'), air = document.getElementById('isl-air');
  const GYM_SPOT = [176, 114];                // Ben 站在啞鈴架前面
  let act = null, nextAct = performance.now() + 6000 + Math.random() * 6000;     // v2.3：健身、逗貓
  const popHeart = (x, y) => { if (!heart) return; heart.setAttribute('transform', `translate(${x.toFixed(1)},${y.toFixed(1)})`); heart.classList.remove('pop'); void heart.getBBox(); heart.classList.add('pop'); };
  const endAct = () => { if (!act) return; if (act.kind === 'gym') { lift.setAttribute('opacity', 0); lift.classList.remove('on'); gym.classList.remove('busy'); ben.el.classList.remove('lifting'); ben.wait = 600; }
    if (act.kind === 'cat') { toy.setAttribute('opacity', 0); toy.classList.remove('on'); cat.el.classList.remove('play'); cat.wait = 400; sarah.wait = 800; } act = null; };
  let nextMeet = performance.now() + 9000 + Math.random() * 8000, meeting = null;
  let last = performance.now();
  const step = now => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!document.body.contains(all[0].el)) return;          // 換頁後就停
    // 互動：其中一個走去找另一個，碰到就面對面、冒愛心
    // v2.3：偶爾 Ben 去健身角舉啞鈴、Sarah 拿逗貓棒找貓玩
    if (!act && !meeting && now > nextAct && ben && gym) {
      if (!cat || !sarah || Math.random() < .5) { act = { kind: 'gym', t0: now }; ben.tx = GYM_SPOT[0]; ben.ty = GYM_SPOT[1]; ben.wait = 0; }
      else { const side = cat.x > 190 ? -36 : 36;
        if (walkable(cat.x + side, cat.y + 1)) { act = { kind: 'cat', t0: now }; cat.wait = 99999; sarah.tx = cat.x + side; sarah.ty = cat.y + 1; sarah.wait = 0; } }
      nextAct = now + 16000 + Math.random() * 14000;
      if (nextMeet < now + 9000) nextMeet = now + 9000;
    }
    if (act) {
      const p = act.kind === 'gym' ? ben : sarah;
      if (!act.on && Math.hypot(p.x - p.tx, p.y - p.ty) < 1.2) {
        act.on = now; p.wait = 99999;
        if (act.kind === 'gym') { p.dir = 1; gym.classList.add('busy'); ben.el.classList.add('lifting'); lift.classList.add('on'); lift.setAttribute('opacity', 1); }
        else { p.dir = cat.x > p.x ? 1 : -1; cat.dir = -p.dir; cat.el.classList.add('play'); toy.classList.add('on'); toy.setAttribute('opacity', 1); }
      }
      if (act.on) {
        const t = act.kind === 'gym' ? lift : toy;
        t.setAttribute('transform', `translate(${p.x.toFixed(1)},${p.y.toFixed(1)})`);
        if (act.kind === 'cat') t.firstElementChild.setAttribute('transform', `scale(${p.dir},1)`);
        if (now - act.on > (act.kind === 'gym' ? 6500 : 5500)) { if (act.kind === 'cat') popHeart((p.x + cat.x) / 2, Math.min(p.y, cat.y) - 52); endAct(); }
      } else if (now - act.t0 > 14000) endAct();                    // 走太久就算了
    }
    if (ben && sarah && !meeting && !act && now > nextMeet) {
      const [a, b] = Math.random() < .5 ? [sarah, ben] : [ben, sarah];
      const side = b.x > 190 ? -16 : 16;
      if (walkable(b.x + side, b.y + 2)) { meeting = { a, b, t0: now }; a.tx = b.x + side; a.ty = b.y + 2; a.wait = 0; b.wait = 99999; }
      nextMeet = now + 14000 + Math.random() * 12000;
    }
    if (meeting) {
      const { a, b } = meeting;
      if (Math.hypot(a.x - a.tx, a.y - a.ty) < 1.2 && !meeting.met) {
        meeting.met = now; a.wait = b.wait = 2800; a.dir = b.x > a.x ? 1 : -1; b.dir = -a.dir;
        if (heart) { heart.setAttribute('transform', `translate(${((a.x + b.x) / 2).toFixed(1)},${(Math.min(a.y, b.y) - 58).toFixed(1)})`); heart.classList.remove('pop'); void heart.getBBox(); heart.classList.add('pop'); }
      }
      if (meeting.met && now - meeting.met > 2900) meeting = null;
      else if (!meeting.met && now - meeting.t0 > 12000) { b.wait = 500; meeting = null; }     // 走太久就算了
    }
    for (const p of all) {
      if (p.wait > 0) { p.wait -= dt * 1000; p.el.classList.remove('moving'); }
      else {
        const dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy);
        if (d < 1) { if ((!meeting || meeting.a !== p) && !(act && !act.on && (act.kind === 'gym' ? ben : sarah) === p)) { [p.tx, p.ty] = randomSpot(); p.wait = (p.person ? 2500 : 800) + Math.random() * 3000; } }
        else {
          const v = Math.min(d, p.speed * dt), nx = p.x + dx / d * v, ny = p.y + dy / d * v;
          if (walkable(nx, ny) || !walkable(p.x, p.y)) { p.x = nx; p.y = ny; } else { [p.tx, p.ty] = randomSpot(); if (meeting && meeting.a === p) { meeting.b.wait = 500; meeting = null; } if (act && !act.on && (act.kind === 'gym' ? ben : sarah) === p) endAct(); }
          if (Math.abs(dx) > 0.5) p.dir = dx > 0 ? 1 : -1;
          p.el.classList.add('moving');
        }
      }
      p.el.setAttribute('transform', `translate(${p.x.toFixed(1)},${p.y.toFixed(1)})`);
      p.el.firstElementChild.setAttribute('transform', `scale(${p.dir * p.size},${p.size})`);
    }
    // 前後順序：越下面的越靠前
    const svg = all[0].el.ownerSVGElement;
    // 蝴蝶小鳥（#isl-air）不能搬動，搬了 SMIL 動畫會重來 → 其他東西都插在它前面
    const put = n => air ? svg.insertBefore(n, air) : svg.appendChild(n);
    [...svg.querySelectorAll('.pet,.person,.car,.prop')].sort((a, b) => yOf(a) - yOf(b)).forEach(put);
    if (lift && act && act.kind === 'gym') put(lift);
    if (toy && act && act.kind === 'cat') put(toy);
    if (heart) put(heart);
    petRaf = requestAnimationFrame(step);
  };
  petRaf = requestAnimationFrame(step);
}
const yOf = el => { const m = /translate\([^,]+,([\d.]+)\)/.exec(el.getAttribute('transform') || ''); return m ? +m[1] : 0; };

// ---------- 帳戶頁上方的小島（會動的雲、水、兩個人；顯示淨資產） ----------
function renderIsland(net) {
  const XM = xmasParts(net);
  const mon = ymd(new Date()).slice(0, 7);
  const tx = db.expenses.filter(x => x.date.slice(0, 7) === mon);
  const bal = tx.filter(x => txType(x) === 'income').reduce((s, x) => s + myAmt(x), 0) - tx.filter(x => txType(x) === 'expense').reduce((s, x) => s + myAmt(x), 0);
  const status = net < 0 ? ['透支中，加油', 'bad'] : bal >= 0 ? ['穩定累積中', 'good'] : ['這個月花比賺多', 'warn'];
  const trees = net > 10000 ? 5 : net > 3000 ? 4 : net > 0 ? 3 : 2;     // 淨資產越多，島上的樹越多
  const T = [[104, 92], [262, 92], [306, 126], [66, 120], [232, 68]].slice(0, trees)
    .map(([x, y]) => `<g transform="translate(${x},${y})"><g class="tree"><rect x="-2.5" y="0" width="5" height="12" rx="2" fill="#8B6B4A"/><ellipse cx="0" cy="-4" rx="11" ry="14" fill="#7FB07A"/><ellipse cx="-3" cy="-8" rx="4" ry="5" fill="#9CC896" opacity=".8"/></g></g>`).join('');
  return fitMarks(`<div class="island card${isNight() ? ' night' : ''}${XM.on ? ' xmas' : ''}${nyOn() ? ' ny' : ''}"><svg viewBox="0 0 380 230" role="img" aria-label="我們的小島"><defs><radialGradient id="ragmask" cx="50%" cy="58%" r="55%"><stop offset="0" stop-color="#5E4232" stop-opacity=".95"/><stop offset=".6" stop-color="#7A5A48" stop-opacity=".6"/><stop offset="1" stop-color="#8A6A55" stop-opacity="0"/></radialGradient></defs>
    <g class="cloud c1"><ellipse cx="60" cy="34" rx="26" ry="11" fill="#fff"/><ellipse cx="74" cy="27" rx="15" ry="11" fill="#fff"/></g>
    <g class="cloud c2"><ellipse cx="300" cy="26" rx="30" ry="12" fill="#fff"/><ellipse cx="316" cy="18" rx="17" ry="12" fill="#fff"/></g>
    ${isNight() ? MOON() : ''}<g class="isl-sun" transform="translate(${SUN_XY})"${isNight() ? ' display="none"' : ''}><g class="sun-rays">${[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map(a => `<rect x="-1.3" y="-21" width="2.6" height="6" rx="1.3" fill="#FFD36E" transform="rotate(${a})"/>`).join('')}</g>
      <circle r="12" fill="#FFD36E"/><circle r="12" fill="url(#sunshine)"/><circle cx="-4" cy="-1" r="1.2" fill="#8A5A3A"/><circle cx="4" cy="-1" r="1.2" fill="#8A5A3A"/><path d="M-3.5 3 q3.5 3 7 0" stroke="#8A5A3A" stroke-width="1.2" fill="none" stroke-linecap="round"/>
      <ellipse cx="-7" cy="3" rx="2.2" ry="1.3" fill="#F7A8A0" opacity=".7"/><ellipse cx="7" cy="3" rx="2.2" ry="1.3" fill="#F7A8A0" opacity=".7"/></g>
    <defs><radialGradient id="sunshine" cx="40%" cy="35%" r="65%"><stop offset="0" stop-color="#FFF3C4"/><stop offset="1" stop-color="#FFD36E" stop-opacity="0"/></radialGradient></defs>
    <g class="cloud c3"><ellipse cx="170" cy="20" rx="20" ry="8" fill="#fff" opacity=".9"/><ellipse cx="180" cy="15" rx="11" ry="8" fill="#fff" opacity=".9"/></g>
    <g class="cloud c4"><ellipse cx="110" cy="52" rx="16" ry="6" fill="#fff" opacity=".8"/><ellipse cx="118" cy="48" rx="9" ry="6" fill="#fff" opacity=".8"/></g>
    <g class="cloud c5"><ellipse cx="250" cy="44" rx="22" ry="8" fill="#fff" opacity=".85"/><ellipse cx="240" cy="39" rx="12" ry="8" fill="#fff" opacity=".85"/><ellipse cx="258" cy="38" rx="9" ry="7" fill="#fff" opacity=".85"/></g>
    <path d="${landPath(18)}" fill="#E9D8B8"/>
    <path d="${landPath(10)}" fill="#A8C98F"/>
    <path d="${landPath(0)}" fill="#C3DFA8"/>${XM.land}
    <g class="isl-flowers"><g class="ifl" transform="translate(64,118)" style="animation-delay:0.00s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g><g class="ifl" transform="translate(74,124)" style="animation-delay:-0.41s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g><g class="ifl" transform="translate(58,128)" style="animation-delay:-0.82s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#C9B6EA" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#C9B6EA" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#C9B6EA" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#C9B6EA" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#C9B6EA" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g><g class="ifl" transform="translate(110,90)" style="animation-delay:-1.23s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F7A8A0" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F7A8A0" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F7A8A0" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F7A8A0" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F7A8A0" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g><g class="ifl" transform="translate(122,86)" style="animation-delay:-1.64s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F8F0E3" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F8F0E3" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F8F0E3" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F8F0E3" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F8F0E3" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g><g class="ifl" transform="translate(206,66)" style="animation-delay:-2.05s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g><g class="ifl" transform="translate(216,70)" style="animation-delay:-2.46s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#B9DDF2" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#B9DDF2" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#B9DDF2" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#B9DDF2" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#B9DDF2" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g><g class="ifl" transform="translate(300,96)" style="animation-delay:-2.87s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g><g class="ifl" transform="translate(312,100)" style="animation-delay:-3.28s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g><g class="ifl" transform="translate(322,138)" style="animation-delay:-3.69s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#C9B6EA" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#C9B6EA" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#C9B6EA" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#C9B6EA" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#C9B6EA" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g><g class="ifl" transform="translate(332,132)" style="animation-delay:-4.10s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F8F0E3" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F8F0E3" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F8F0E3" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F8F0E3" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F8F0E3" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g><g class="ifl" transform="translate(250,182)" style="animation-delay:-4.51s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g><g class="ifl" transform="translate(260,178)" style="animation-delay:-4.92s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g><g class="ifl" transform="translate(186,196)" style="animation-delay:-5.33s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#C9B6EA" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#C9B6EA" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#C9B6EA" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#C9B6EA" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#C9B6EA" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g><g class="ifl" transform="translate(196,200)" style="animation-delay:-5.74s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F7A8A0" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F7A8A0" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F7A8A0" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F7A8A0" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F7A8A0" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g><g class="ifl" transform="translate(92,166)" style="animation-delay:-6.15s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#F6B6C8" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g><g class="ifl" transform="translate(100,172)" style="animation-delay:-6.56s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#B9DDF2" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#B9DDF2" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#B9DDF2" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#B9DDF2" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#B9DDF2" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g><g class="ifl" transform="translate(150,72)" style="animation-delay:-6.97s"><path d="M0 0 V-6" stroke="#6EA55E" stroke-width="1.2"/><ellipse cx="-2" cy="-3" rx="2" ry="1" fill="#8CC383"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(0 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(72 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(144 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(216 0 -6.6)"/><ellipse cx="0" cy="-9" rx="1.6" ry="2.6" fill="#FBD98A" transform="rotate(288 0 -6.6)"/><circle cx="0" cy="-6.6" r="1.3" fill="#F2C14E"/></g></g>
    <g class="isl-deco"><circle cx="70" cy="128" r="2.2" fill="#F6B6C8"/><circle cx="76" cy="132" r="1.8" fill="#FBD98A"/><circle cx="318" cy="132" r="2" fill="#F8F0E3"/><circle cx="312" cy="138" r="1.6" fill="#F6B6C8"/>
      <circle cx="196" cy="190" r="2" fill="#C9B6EA"/><circle cx="203" cy="194" r="1.7" fill="#FBD98A"/><ellipse cx="128" cy="186" rx="5" ry="3" fill="#B7B0A2"/><ellipse cx="135" cy="188" rx="3" ry="2" fill="#CBC4B6"/></g>
    ${SHOW_POND ? `<g class="pond" transform="translate(${POND_D}) translate(271,128) scale(.65) translate(-271,-128)">
    <defs><clipPath id="pondclip"><path d="M232 120 Q236 104 258 104 L300 112 Q318 118 310 134 L290 150 Q276 160 256 152 L238 140 Q228 132 232 120Z"/></clipPath></defs>
    <path d="M232 120 Q236 104 258 104 L300 112 Q318 118 310 134 L290 150 Q276 160 256 152 L238 140 Q228 132 232 120Z" fill="#8FC2D8" stroke="#D9CDB7" stroke-width="5" stroke-linejoin="round"/>
    <path class="water" d="M232 120 Q236 104 258 104 L300 112 Q318 118 310 134 L290 150 Q276 160 256 152 L238 140 Q228 132 232 120Z" fill="#9CC9DE"/>
    <g clip-path="url(#pondclip)">
      <path d="M240 140 Q262 150 290 146" stroke="#86BBD2" stroke-width="6" fill="none" opacity=".6"/>
      <g><path d="M5 0 Q2 -3 -3 -2.2 L-7 -4 L-6 0 L-7 4 L-3 2.2 Q2 3 5 0Z" fill="#F28C52"/><circle cx="1" cy="-.6" r="1.1" fill="#fff" opacity=".8"/>
        <animateMotion dur="12s" repeatCount="indefinite" rotate="auto" path="M248 126 C258 112 296 114 302 126 C308 140 276 150 258 143 C244 138 242 132 248 126Z"/></g>
      <g><path d="M4.4 0 Q2 -2.6 -2.6 -2 L-6 -3.4 L-5.2 0 L-6 3.4 L-2.6 2 Q2 2.6 4.4 0Z" fill="#FFF4EA"/><circle cx="0" cy="0" r="1.4" fill="#F06E4A"/>
        <animateMotion dur="9s" begin="-4s" repeatCount="indefinite" rotate="auto" path="M296 132 C288 146 258 146 252 134 C248 122 272 116 286 120 C296 123 300 128 296 132Z"/></g>
      <circle cx="270" cy="128" r="3" fill="none" stroke="#E6F4FA" stroke-width="1"><animate attributeName="r" values="1;9" dur="3.5s" repeatCount="indefinite"/><animate attributeName="opacity" values=".9;0" dur="3.5s" repeatCount="indefinite"/></circle>
    </g>
    <path class="shine" d="M250 116 h12 M280 140 h14" stroke="#E6F4FA" stroke-width="2.5" stroke-linecap="round"/>
    <path d="M241 128 a7 4.5 0 1 1 6 3.6 l-5 -2.4z" fill="#86BE7E"/>
    <path d="M296 141 a9 5.5 0 1 1 7 4.4 l-6.5 -3z" fill="#7DB476"/><circle cx="305" cy="139" r="2.2" fill="#F6B6C8"/>
    <g class="frog" transform="translate(290,140)">
      <ellipse cx="0" cy="0" rx="5.5" ry="3.6" fill="#7CC36B"/><ellipse cx="0" cy="1" rx="3.6" ry="2.2" fill="#B9E3A6"/>
      <circle cx="-2.6" cy="-3.2" r="2" fill="#7CC36B"/><circle cx="2.6" cy="-3.2" r="2" fill="#7CC36B"/>
      <circle cx="-2.6" cy="-3.4" r="1" fill="#fff"/><circle cx="2.6" cy="-3.4" r="1" fill="#fff"/>
      <circle cx="-2.5" cy="-3.3" r=".55" fill="#2E2A2A"/><circle cx="2.7" cy="-3.3" r=".55" fill="#2E2A2A"/>
      <path d="M-1.6 -.6 Q0 .6 1.6 -.6" stroke="#3F7A35" stroke-width=".6" fill="none" stroke-linecap="round"/></g></g>` : ''}
    <path d="M150 196 Q170 160 200 150 Q216 146 228 136" stroke="#EADCC0" stroke-width="14" fill="none" stroke-linecap="round"/>
    ${T}${XM.trees}
    <g transform="translate(166,84)"><ellipse cx="0" cy="6" rx="16" ry="5" fill="#9CC48A"/><circle cx="-7" cy="0" r="7" fill="#86BE7E"/><circle cx="5" cy="-2" r="8" fill="#9CCD93"/>
      <circle cx="-6" cy="-3" r="2" fill="#F6B6C8"/><circle cx="6" cy="-6" r="2" fill="#FBD98A"/><circle cx="2" cy="2" r="2" fill="#F6B6C8"/></g>
    <g class="car" transform="translate(${CAR_XY})">
      <ellipse cx="0" cy="13" rx="24" ry="4" fill="#000" opacity=".12"/>
      <path d="M-22 6 Q-22 -2 -14 -3 L-9 -11 Q-6 -15 0 -15 L9 -15 Q14 -15 17 -10 L20 -3 Q24 -2 24 6 L24 9 Q24 11 22 11 L-20 11 Q-22 11 -22 9Z" fill="#6FA8DC"/>
      <path d="M-7 -10 Q-5 -12 -2 -12 L2 -12 L2 -4 L-11 -4Z M5 -12 L9 -12 Q12 -12 14 -9 L16 -4 L5 -4Z" fill="#DDEFFB"/>
      <rect x="-22" y="2" width="5" height="3" rx="1.5" fill="#FBD98A"/><circle cx="-12" cy="11" r="5" fill="#3E3236"/><circle cx="13" cy="11" r="5" fill="#3E3236"/>
      <circle cx="-12" cy="11" r="2" fill="#C9C9C9"/><circle cx="13" cy="11" r="2" fill="#C9C9C9"/></g>
    ${isleMarkup()}
    <g class="person" id="p-ben" transform="translate(${PPL[0]})"><g class="flip"><g class="bob b1">${charOf('ben')}${XM.hat}</g></g></g>
    ${isSolo() ? '' : `<g class="person" id="p-sarah" transform="translate(${PPL[1]})"><g class="flip"><g class="bob b2">${charOf('sarah')}${XM.hat}</g></g></g>`}
    ${isleOf().cat ? `<g id="pet-cat" class="pet"><g class="flip"><g class="walk">${charCat('isl-catmask')}</g></g></g>` : ''}
    ${isleOf().dog ? `<g id="pet-dog" class="pet"><g class="flip"><g class="walk">
${charDog()}</g></g></g>` : ''}
    <g class="uluru${(h => h >= 16 && h < 19 ? ' dusk' : '')(new Date().getHours())}" transform="translate(214,150)">
      <defs><linearGradient id="ulg" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#D9673A"/><stop offset=".55" stop-color="#B9472A"/><stop offset="1" stop-color="#8E3320"/></linearGradient>
        <clipPath id="ulclip"><path d="M-45 0 L-42.5 -17 Q-40.5 -28 -30 -29.5 L30 -29.5 Q40.5 -28 42.5 -17 L45 0Z"/></clipPath></defs>
      <ellipse cx="0" cy="1.5" rx="50" ry="5.5" fill="#B5793F" opacity=".45"/>
      <path d="M-45 0 L-42.5 -17 Q-40.5 -28 -30 -29.5 L30 -29.5 Q40.5 -28 42.5 -17 L45 0Z" fill="url(#ulg)"/>
      <g clip-path="url(#ulclip)">${Array.from({ length: 17 }, (_, k) => -40 + k * 5).map((x, k) => `<path d="M${x} 1 Q${x - 1.4} -16 ${x + 1} -37" stroke="#6E2414" stroke-width="${k % 3 ? 1.5 : 2.4}" fill="none" opacity=".5"/><path d="M${x + 2.2} 1 Q${x + 1} -16 ${x + 3} -37" stroke="#EE8A55" stroke-width=".9" fill="none" opacity="${x < 0 ? .55 : .25}"/>`).join('')}
        <path d="M-40 -20 Q-38 -28 -29 -29 L29 -29" stroke="#F6A46C" stroke-width="2.4" fill="none" opacity=".8"/>
        <rect x="-46" y="-4.5" width="92" height="5" fill="#5E1E10" opacity=".35"/>
        <ellipse cx="-22" cy="-6" rx="2.6" ry="1.6" fill="#4E170C" opacity=".6"/><ellipse cx="9" cy="-9" rx="2" ry="1.3" fill="#4E170C" opacity=".5"/><ellipse cx="26" cy="-5" rx="2.2" ry="1.4" fill="#4E170C" opacity=".5"/></g>
      ${[[-46, 4, 1.2], [-30, 6, .9], [36, 5, 1.1], [48, 3, .8]].map(([x, y, s]) => `<g class="ush" transform="translate(${x},${y}) scale(${s})"><path d="M0 0 L0 -5" stroke="#5A4A30" stroke-width="1"/><ellipse cy="-6.5" rx="5" ry="3.4" fill="#8E9A4E"/><ellipse cx="-1.5" cy="-7.8" rx="2.4" ry="1.6" fill="#AEB868"/></g>`).join('')}
      ${[[-38, 3], [-12, 5], [10, 4], [24, 5]].map(([x, y]) => `<path d="M${x - 3} ${y} l1 -4 M${x} ${y} l0 -5 M${x + 3} ${y} l-1 -4" stroke="#D9B45A" stroke-width="1" stroke-linecap="round"/>`).join('')}</g>
    ${XM.ulu}<g class="prop gym" id="isl-gym" transform="translate(198,98) scale(1.15)">
      <ellipse cx="0" cy="1" rx="24" ry="4.5" fill="#000" opacity=".10"/>
      <rect x="-14" y="-34" width="3" height="34" rx="1.5" fill="#7A8794"/><rect x="11" y="-34" width="3" height="34" rx="1.5" fill="#7A8794"/>
      <rect x="-17" y="-37" width="34" height="3.4" rx="1.7" fill="#5E6B78"/>
      <rect x="-17" y="-1.5" width="9" height="2.6" rx="1.3" fill="#5E6B78"/><rect x="8" y="-1.5" width="9" height="2.6" rx="1.3" fill="#5E6B78"/>
      <g transform="translate(-20,-2)"><rect x="-6" y="-9" width="12" height="2" rx="1" fill="#C9A27A"/><rect x="-5" y="-7" width="1.8" height="7" fill="#B08A64"/><rect x="3.2" y="-7" width="1.8" height="7" fill="#B08A64"/>
        <g class="rack-db"><rect x="-4.6" y="-12" width="3.2" height="3" rx=".8" fill="#E07A7A"/><rect x="1.4" y="-12" width="3.2" height="3" rx=".8" fill="#E07A7A"/><rect x="-2" y="-11" width="4" height="1" fill="#7A8794"/></g></g>
      <circle cx="20" cy="-4" r="4.2" fill="#6E9478"/><rect x="18" y="-10" width="4" height="3" rx="1.5" fill="none" stroke="#6E9478" stroke-width="1.4"/></g>
    <g id="isl-lift" class="isl-act" opacity="0">
      <g class="db db1"><rect x="-16" y="-16" width="3.6" height="6" rx="1" fill="#E07A7A" stroke="#B85858" stroke-width=".5"/><rect x="-5.6" y="-16" width="3.6" height="6" rx="1" fill="#E07A7A" stroke="#B85858" stroke-width=".5"/><rect x="-12.6" y="-13.8" width="7.2" height="1.6" rx=".8" fill="#6B7783"/></g>
      <g class="db db2"><rect x="2" y="-16" width="3.6" height="6" rx="1" fill="#E07A7A" stroke="#B85858" stroke-width=".5"/><rect x="12.4" y="-16" width="3.6" height="6" rx="1" fill="#E07A7A" stroke="#B85858" stroke-width=".5"/><rect x="5.4" y="-13.8" width="7.2" height="1.6" rx=".8" fill="#6B7783"/></g>
      <path class="sweat" d="M-13 -46 q2.4 3.6 0 5.2 q-2.4 -1.6 0 -5.2z" fill="#9FD3F0"/><path class="sweat s2" d="M14 -44 q2 3 0 4.4 q-2 -1.4 0 -4.4z" fill="#9FD3F0"/><text class="flex" x="16" y="-50" font-size="11">💪</text></g>
    <g id="isl-toy" class="isl-act" opacity="0"><g class="toyflip">
      <path d="M9 -14 L30 -36" stroke="#B08A64" stroke-width="2" stroke-linecap="round"/>
      <g class="feather"><animateTransform attributeName="transform" type="rotate" values="-25 30 -36;25 30 -36;-25 30 -36" dur=".9s" repeatCount="indefinite"/><path d="M30 -36 L31 -22" stroke="#8A7A70" stroke-width=".8"/>
        <path d="M31 -22 q-5 4 -2 12 q5 -4 2 -12z" fill="#F28CA8"/><path d="M31 -22 q5 4 2 12 q-5 -4 -2 -12z" fill="#FBD98A"/><circle cx="31" cy="-22" r="1.8" fill="#C9B6EA"/></g></g></g>
    <g id="isl-heart" class="isl-emote" opacity="0"><path d="M0 0 c-3 -5 -10 -3 -9 3 c1 4 9 9 9 9 s8 -5 9 -9 c1 -6 -6 -8 -9 -3z" fill="#F28CA8" transform="translate(0,-8)"/></g>
    <g id="isl-air" pointer-events="none">
      <g class="bfly"><g transform="scale(2)"><ellipse class="w" cx="-2.4" cy="0" rx="2.8" ry="2" fill="#F6B6C8"><animate attributeName="rx" values="2.8;.6;2.8" dur=".32s" repeatCount="indefinite"/></ellipse><ellipse class="w" cx="2.4" cy="0" rx="2.8" ry="2" fill="#F6B6C8"><animate attributeName="rx" values="2.8;.6;2.8" dur=".32s" repeatCount="indefinite"/><animate attributeName="cx" values="2.4;.6;2.4" dur=".32s" repeatCount="indefinite"/></ellipse><ellipse cx="0" cy="0" rx=".7" ry="2.4" fill="#5A4048"/></g>
        <animateMotion dur="19s" repeatCount="indefinite" path="M90 150 C120 110 170 120 180 100 C195 70 240 90 228 120 C215 150 160 140 140 170 C120 195 70 180 90 150Z"/></g>
      <g class="bfly"><g transform="scale(2)"><ellipse cx="-2.2" cy="0" rx="2.6" ry="1.9" fill="#FBD98A"><animate attributeName="rx" values="2.6;.5;2.6" dur=".28s" repeatCount="indefinite"/></ellipse><ellipse cx="2.2" cy="0" rx="2.6" ry="1.9" fill="#FBD98A"><animate attributeName="rx" values="2.6;.5;2.6" dur=".28s" repeatCount="indefinite"/><animate attributeName="cx" values="2.2;.5;2.2" dur=".28s" repeatCount="indefinite"/></ellipse><ellipse cx="0" cy="0" rx=".7" ry="2.2" fill="#5A4048"/></g>
        <animateMotion dur="23s" begin="-9s" repeatCount="indefinite" path="M300 150 C330 130 320 95 290 92 C260 90 250 60 220 75 C190 90 230 130 250 150 C265 168 280 165 300 150Z"/></g>
      <g class="birds"><g transform="scale(1.6)"><path d="M-5 0 Q-2.5 -3 0 0 Q2.5 -3 5 0" stroke="#5A4048" stroke-width="1.2" fill="none" stroke-linecap="round"><animate attributeName="d" values="M-5 0 Q-2.5 -3 0 0 Q2.5 -3 5 0;M-5 1 Q-2.5 2 0 0 Q2.5 2 5 1;M-5 0 Q-2.5 -3 0 0 Q2.5 -3 5 0" dur=".55s" repeatCount="indefinite"/></path>
        <path transform="translate(-11,6) scale(.8)" d="M-5 0 Q-2.5 -3 0 0 Q2.5 -3 5 0" stroke="#5A4048" stroke-width="1.3" fill="none" stroke-linecap="round"><animate attributeName="d" values="M-5 1 Q-2.5 2 0 0 Q2.5 2 5 1;M-5 0 Q-2.5 -3 0 0 Q2.5 -3 5 0;M-5 1 Q-2.5 2 0 0 Q2.5 2 5 1" dur=".55s" repeatCount="indefinite"/></path></g>
        <animateMotion dur="30s" repeatCount="indefinite" keyPoints="0;1;1" keyTimes="0;.6;1" calcMode="linear" path="M-30 52 C60 36 120 62 200 44 C270 30 330 50 420 36"/></g>
    </g>
  ${XM.snow}${nyParts()}</svg>
  <div class="isl-net"><span>${isSolo() ? '我的' : '我們的'}淨資產</span><b class="${net >= 0 ? 'pos' : 'neg'}">${isleOf().hide ? '' : money(net)}${ISL_TAS}</b><em class="${status[1]}">${status[0]}</em></div></div>`);
}


// ---------- 事件綁定 ----------
function bindMoney() {
  $('#money-prev').onclick = () => { const [y, m] = moneyMonth.split('-').map(Number); const st = moneyTab === 'stat' && statSpan === 'year' && statBy !== 'sub' ? 12 : 1; moneyMonth = ymd(new Date(y, m - 1 - st, 1)).slice(0, 7); renderMoney(); };   // v3.37 年＝換一年
  $('#money-next').onclick = () => { const [y, m] = moneyMonth.split('-').map(Number); const st = moneyTab === 'stat' && statSpan === 'year' && statBy !== 'sub' ? 12 : 1; moneyMonth = ymd(new Date(y, m - 1 + st, 1)).slice(0, 7); renderMoney(); };
  $('#money-add').onclick = () => openExpense(null);
  $('#money-new').onclick = () => moneyTab === 'ins' ? editIns(null) : (typeof ptsTab !== 'undefined' && ptsTab === 'promo') ? editPromo(null) : editProg(null);
  $('#money-list').onclick = e => { const b = e.target.closest('.xrow'); if (!b) return; const x = db.expenses.find(z => z.id === b.dataset.id); if (!x) return;
    openTx(x); };
  document.querySelectorAll('.mntabs button').forEach(b => b.onclick = () => { moneyTab = b.dataset.tab; renderMoney(); $('.mscroll').scrollTop = 0; });
  document.querySelectorAll('.st-kind button').forEach(b => b.onclick = () => { statKind = b.dataset.k; renderMoney(); });
  document.querySelectorAll('.st-by button').forEach(b => b.onclick = () => { statBy = b.dataset.b; renderMoney(); });
  document.querySelectorAll('.st-own button').forEach(b => b.onclick = () => { statOwn = b.dataset.o; renderMoney(); });
  document.querySelectorAll('.st-span button').forEach(b => b.onclick = () => { statSpan = b.dataset.s; statOpenK.clear(); renderMoney(); });   // v3.37
  $('#money-acct').onclick = e => { if (homeClick(e)) return; const b = e.target.closest('.arow'); if (b) openAccount(db.accounts.find(a => a.id === b.dataset.id)); };
  $('#csv-file').onchange = e => { const inp = e.target, f = inp.files && inp.files[0]; if (f) readPicked(f, importAny, () => { inp.value = ''; }); };   // v3.12.3 讀完才清
  $('#sheetwrap').addEventListener('click', e => { if (e.target.id === 'sheetwrap') closeSheet(); });
}

bindMoney(); renderMoney();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });


// ---------- 聖誕節小島（12/1～12/26 自動出現；網址加 ?xmas=1 強制開、?xmas=0 強制關） ----------
function xmasOn() { const q = location.search; if (/[?&]xmas=0/.test(q)) return false; if (/[?&]xmas=1/.test(q)) return true;
  const d = new Date(); return d.getMonth() === 11 && d.getDate() <= 26; }
function xmasParts(net) {
  if (typeof cnyOn === 'function' && cnyOn()) return cnyParts(net);
  if (!xmasOn()) return { on: false, land: '', trees: '', ulu: '', hat: '', snow: '' };
  const trees = net > 10000 ? 5 : net > 3000 ? 4 : net > 0 ? 3 : 2;
  const TP = [[104, 92], [262, 92], [306, 126], [66, 120], [232, 68]].slice(0, trees);
  const LC = ['#FF5A5A', '#FFD24D', '#6EC1FF', '#7BE08A', '#FF9ED2'];
  // 地上積雪：沙灘、草地各蓋一層白（草地留一點綠，才看得出是島）
  const land = `<path d="${landPath(18)}" fill="#F3F6FA" opacity=".85"/><path d="${landPath(10)}" fill="#DCE9EE" opacity=".8"/><path d="${landPath(0)}" fill="#F7FBF9" opacity=".7"/>
    <g fill="#fff"><ellipse cx="120" cy="150" rx="9" ry="3"/><ellipse cx="252" cy="120" rx="10" ry="3"/><ellipse cx="300" cy="150" rx="8" ry="2.6"/><ellipse cx="190" cy="124" rx="7" ry="2.4"/></g>`;
  // 每棵樹：頂上積雪＋一圈會閃的小燈
  const trs = TP.map(([x, y], i) => `<g transform="translate(${x},${y})"><ellipse cx="0" cy="-14" rx="9.5" ry="4.2" fill="#fff"/><ellipse cx="-6" cy="-6" rx="4" ry="2" fill="#fff" opacity=".9"/><ellipse cx="6" cy="-3" rx="3.4" ry="1.8" fill="#fff" opacity=".9"/>
    ${[[-8, -9], [-3, -16], [5, -15], [9, -7], [0, -2], [-9, -1]].map(([a, b], k) => `<circle class="xl" style="animation-delay:${((i * 6 + k) % 7) * -0.35}s" cx="${a}" cy="${b}" r="1.5" fill="${LC[(i + k) % 5]}"/>`).join('')}</g>`).join('');

  // 兩個小雪人（一大一小，圍巾不同色）
  const snowmen = `<g transform="translate(284,160)"><ellipse cx="0" cy="1" rx="8" ry="2.2" fill="#000" opacity=".1"/><circle cx="0" cy="-5" r="6.2" fill="#fff" stroke="#DCE6EC" stroke-width=".6"/><circle cx="0" cy="-14.5" r="4.6" fill="#fff" stroke="#DCE6EC" stroke-width=".6"/>
    <path d="M-4.6 -12 Q0 -9.6 4.6 -12 L4.2 -10 Q0 -8 -4.2 -10Z" fill="#E24A4A"/><path d="M2.6 -10.4 L3.6 -6 L1.6 -6.4Z" fill="#E24A4A"/>
    <circle cx="-1.7" cy="-15.5" r=".7" fill="#2E2A2A"/><circle cx="1.7" cy="-15.5" r=".7" fill="#2E2A2A"/><path d="M0 -14.4 L3.6 -13.8 L0 -13.2Z" fill="#F28C28"/><circle cx="0" cy="-5.6" r=".7" fill="#2E2A2A"/><circle cx="0" cy="-3.4" r=".7" fill="#2E2A2A"/>
    <path d="M-5.6 -7 L-10 -10.4 M5.6 -7 L10 -9.6" stroke="#7A5A3A" stroke-width="1" stroke-linecap="round"/><rect x="-3.4" y="-22.2" width="6.8" height="4.4" rx=".8" fill="#2E2E3A"/><rect x="-5.2" y="-18.4" width="10.4" height="1.6" rx=".8" fill="#2E2E3A"/></g>
    <g transform="translate(301,166)"><ellipse cx="0" cy="1" rx="6.4" ry="1.8" fill="#000" opacity=".1"/><circle cx="0" cy="-4" r="5" fill="#fff" stroke="#DCE6EC" stroke-width=".6"/><circle cx="0" cy="-11.6" r="3.8" fill="#fff" stroke="#DCE6EC" stroke-width=".6"/>
    <path d="M-3.8 -9.6 Q0 -7.6 3.8 -9.6 L3.4 -7.8 Q0 -6 -3.4 -7.8Z" fill="#4C8FD6"/><circle cx="-1.4" cy="-12.4" r=".6" fill="#2E2A2A"/><circle cx="1.4" cy="-12.4" r=".6" fill="#2E2A2A"/><path d="M0 -11.6 L3 -11.1 L0 -10.6Z" fill="#F28C28"/><circle cx="0" cy="-4.6" r=".6" fill="#2E2A2A"/>
    <path d="M-4.6 -5.6 L-8.2 -8.4 M4.6 -5.6 L8.2 -7.8" stroke="#7A5A3A" stroke-width=".9" stroke-linecap="round"/><path d="M-3.9 -14 Q0 -20.5 3.9 -14Z" fill="#4C8FD6"/><circle cx="0" cy="-19.6" r="1.3" fill="#fff"/></g>`;
  // 聖誕樹＋禮物
  const tree = `<g transform="translate(140,104)"><ellipse cx="0" cy="12" rx="17" ry="4" fill="#000" opacity=".12"/><rect x="-3" y="4" width="6" height="8" rx="1.5" fill="#8B6B4A"/>
    <path d="M0 -30 L-15 -6 L15 -6Z" fill="#3E8E58"/><path d="M0 -20 L-19 4 L19 4Z" fill="#46A064"/><path d="M0 -10 L-23 12 L23 12Z" fill="#4FB070"/>
    <path d="M-5 -24 Q0 -27 5 -24 L8 -19 Q0 -22 -8 -19Z M-11 -2 Q0 -6 11 -2 L14 2 Q0 -2 -14 2Z M-15 8 Q0 4 15 8 L18 12 Q0 8 -18 12Z" fill="#fff" opacity=".92"/>
    <path d="M-12 -2 Q0 4 12 -2 M-17 8 Q0 15 17 8" stroke="#FFD24D" stroke-width="1.3" fill="none" stroke-dasharray="1.5 3" stroke-linecap="round"/>
    ${[[-5, -10, '#FF5A5A'], [6, -4, '#6EC1FF'], [-10, 6, '#FFD24D'], [3, 8, '#FF9ED2'], [12, 9, '#FF5A5A'], [-1, 0, '#FFD24D']].map(([a, b, c], k) => `<circle class="xl" style="animation-delay:${k * -.4}s" cx="${a}" cy="${b}" r="2" fill="${c}"/>`).join('')}
    <path class="xstar" d="M0 -41 L2.2 -34.8 L8.6 -34.6 L3.5 -30.8 L5.4 -24.6 L0 -28.4 L-5.4 -24.6 L-3.5 -30.8 L-8.6 -34.6 L-2.2 -34.8Z" fill="#FFD84D" stroke="#F2A93B" stroke-width=".6" stroke-linejoin="round"/></g>
    <g transform="translate(120,118)"><rect x="-7" y="-8" width="14" height="10" rx="1.5" fill="#E85D5D"/><rect x="-1.2" y="-8" width="2.4" height="10" fill="#FFE29A"/><rect x="-7" y="-4.2" width="14" height="2.2" fill="#FFE29A"/><path d="M0 -8 q-5 -5 -6 -1 q2 2 6 1 q4 1 6 -1 q-1 -4 -6 1z" fill="#FFE29A"/></g>
    <g transform="translate(160,121)"><rect x="-6" y="-7" width="12" height="9" rx="1.5" fill="#5BA7E8"/><rect x="-1.1" y="-7" width="2.2" height="9" fill="#fff"/><rect x="-6" y="-3.6" width="12" height="2" fill="#fff"/><path d="M0 -7 q-4 -4 -5 -1 q2 2 5 1 q3 1 5 -1 q-1 -3 -5 1z" fill="#fff"/></g>`;
  // 烏魯魯山頂積雪
  const ulu = `<g transform="translate(214,150)"><path d="M-33 -28 Q-22 -36 0 -35 Q22 -36 33 -28 Q27 -25.5 21 -28 Q14 -23 6 -27.5 Q0 -24 -6 -27.5 Q-14 -23 -21 -28 Q-27 -25.5 -33 -28Z" fill="#fff"/></g>`;
  // 兩個人都戴聖誕帽（帽子畫在頭頂）
  const hat = `<g transform="translate(0,-52)"><path d="M-9 1 Q-8 -9 1 -14 Q6 -17 9 -11 Q4 -12 3 -8 Q9 -3 9 1Z" fill="#E24A4A" stroke="#B83232" stroke-width=".5" stroke-linejoin="round"/><ellipse cx="0" cy="1.2" rx="10" ry="2.8" fill="#fff" stroke="#E7ECF0" stroke-width=".4"/><circle cx="9" cy="-11" r="2.8" fill="#fff" stroke="#E7ECF0" stroke-width=".4"/></g>`;
  const SLEIGH = `<g class="xsleigh" pointer-events="none"><animateMotion dur="26s" begin="2s" repeatCount="indefinite" keyPoints="0;1;1" keyTimes="0;.55;1" calcMode="linear" path="M-95 54 C40 22 230 20 475 48"/>
      <g class="xs-bob"><!-- v3.36 羊毛氈風聖誕老人 --><g transform="translate(0,15) scale(.78)">
  <!-- 麋鹿（往右跳） -->
  <g transform="translate(74,-6)"><g class="xdeer">
    <path d="M-10 2 Q-16 6 -20 3" stroke="#9C6B43" stroke-width="3.2" fill="none" stroke-linecap="round"/>
    <path d="M-6 3 Q-10 9 -15 9" stroke="#B07D50" stroke-width="3.2" fill="none" stroke-linecap="round"/>
    <path d="M7 3 Q13 7 17 4" stroke="#9C6B43" stroke-width="3.2" fill="none" stroke-linecap="round"/>
    <path d="M10 2 Q16 3 19 -1" stroke="#B07D50" stroke-width="3.2" fill="none" stroke-linecap="round"/>
    <circle cx="-20.5" cy="3" r="1.9" fill="#6B4A33"/><circle cx="-15.5" cy="9" r="1.9" fill="#6B4A33"/><circle cx="17.5" cy="4" r="1.9" fill="#6B4A33"/><circle cx="19.5" cy="-1.2" r="1.9" fill="#6B4A33"/>
    <ellipse cx="0" cy="-2" rx="14" ry="8" fill="#D2A26F"/>
    <ellipse cx="1" cy="1.5" rx="9" ry="3.6" fill="#F3E2CC"/>
    <path d="M-13 -4 Q-19 -9 -16 -1Z" fill="#fff"/>
    <path d="M-11 -2.5 Q0 -6.5 11 -3" stroke="#E8BC86" stroke-width=".7" stroke-dasharray="1.2 1.4" fill="none"/>
    <path d="M6 -8 L8 -1" stroke="#C8323A" stroke-width="3.2" stroke-linecap="round"/><circle cx="8.4" cy="1" r="1.8" fill="#F2C24E" stroke="#C99A2E" stroke-width=".4"/>
    <path d="M9 -6 Q13 -13 16 -14 L19 -11 Q15 -6 11 -2Z" fill="#D2A26F"/>
    <g transform="translate(19,-16)">
      <path d="M-2 -5 Q-5 -12 -9 -13 M-4.5 -10 Q-8 -9 -9 -6 M2 -5 Q4 -12 9 -14 M5 -11 Q8 -9 10 -10" stroke="#7A5134" stroke-width="2" fill="none" stroke-linecap="round"/>
      <ellipse cx="-5.5" cy="-3" rx="3.2" ry="1.7" fill="#C08E5C" transform="rotate(-25 -5.5 -3)"/>
      <circle cx="0" cy="0" r="6.6" fill="#D9AB78"/>
      <ellipse cx="4" cy="2.4" rx="4" ry="3" fill="#F3E2CC"/>
      <circle cx="7.6" cy="1.6" r="2.3" fill="#E5353B"/><circle cx="7" cy="1" r=".7" fill="#fff" opacity=".8"/>
      <path d="M-1.2 -1.6 Q0 -2.8 1.4 -1.6" stroke="#3A2A22" stroke-width=".9" fill="none" stroke-linecap="round"/>
      <circle cx="-1.6" cy="1.8" r="1.3" fill="#F2A0A0" opacity=".85"/>
    </g>
  </g></g>
  <!-- 韁繩 -->
  <path d="M26 -14 Q44 -4 76 -10" stroke="#E6BD5C" stroke-width="1.3" fill="none" stroke-linecap="round"/>
  <!-- 禮物袋 -->
  <g transform="translate(-30,-16)">
    <path d="M-10 6 Q-13 -8 -4 -12 L6 -12 Q12 -6 9 6Z" fill="#C9965A"/>
    <path d="M-7 3 Q-8 -6 -3 -9" stroke="#E5C08A" stroke-width=".8" stroke-dasharray="1.2 1.4" fill="none"/>
    <rect x="-6" y="-19" width="8" height="8" rx="1.2" fill="#3E9A66"/><path d="M-2 -19 L-2 -11 M-6 -15 L2 -15" stroke="#F4D06F" stroke-width="1.2"/>
    <rect x="1" y="-17" width="7" height="6" rx="1.2" fill="#E8495A"/><path d="M4.5 -17 L4.5 -11" stroke="#fff" stroke-width="1"/>
    <path d="M-6 -12 Q-1 -9 6 -12" stroke="#C8323A" stroke-width="2" fill="none" stroke-linecap="round"/>
  </g>
  <!-- 雪橇 -->
  <g>
    <path d="M-40 -8 Q-44 -22 -34 -24 Q-30 -24 -30 -18 L22 -18 Q32 -18 31 -8 Q30 4 16 6 L-30 6 Q-40 5 -40 -8Z" fill="#D9473F"/>
    <path d="M-36 -8 Q-38 -18 -33 -20 M-30 -14 L20 -14 Q27 -14 27 -8 Q26 1 15 2 L-30 2 Q-35 1 -36 -8" stroke="#F7C2B8" stroke-width=".8" stroke-dasharray="1.6 1.6" fill="none"/>
    <path d="M-34 -22 Q-37 -14 -32 -12 Q-27 -11 -28 -16" stroke="#F0C45A" stroke-width="2" fill="none" stroke-linecap="round"/>
    <path d="M20 -18 Q34 -20 33 -10" stroke="#F0C45A" stroke-width="2" fill="none" stroke-linecap="round"/>
    <path d="M-26 6 L-26 11 M10 6 L10 11" stroke="#E2B04A" stroke-width="2" stroke-linecap="round"/>
    <path d="M-42 11 L28 11 Q38 11 39 4 Q40 -1 36 -1 Q33 0 34 3 Q35 6 31 6" stroke="#E2B04A" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M-42 11 Q-47 11 -46 7" stroke="#E2B04A" stroke-width="2.2" fill="none" stroke-linecap="round"/>
  </g>
  <!-- 聖誕老人 -->
  <g transform="translate(2,-20)">
    <path d="M-14 4 Q-15 -12 -2 -14 Q12 -14 12 4Z" fill="#D9473F"/>
    <path d="M-1 -12 L-1 4" stroke="#fff" stroke-width="2.6"/>
    <path d="M-14 1 L12 1" stroke="#5A3A2A" stroke-width="2.4"/><rect x="-4" y="-1" width="5" height="4" rx=".8" fill="none" stroke="#F2C24E" stroke-width="1"/>
    <path d="M6 -6 Q14 -6 22 4" stroke="#D9473F" stroke-width="4.2" fill="none" stroke-linecap="round"/><circle cx="22.5" cy="5" r="2.6" fill="#6E4A35"/>
    <g transform="translate(0,-22) scale(1.18)">
      <circle cx="0" cy="0" r="7.4" fill="#FAD6C2"/>
      <path d="M-7.6 0 Q-10 8 -5 12 Q-2 15.5 0 14 Q2 15.5 5 12 Q10 8 7.6 0 Q4 4 0 3.5 Q-4 4 -7.6 0Z" fill="#fff"/>
      <circle cx="-6" cy="7" r="3" fill="#fff"/><circle cx="6" cy="7" r="3" fill="#fff"/><circle cx="0" cy="11" r="3.2" fill="#fff"/>
      <path d="M-4.6 2.6 Q-2 1 0 2.6 Q2 1 4.6 2.6 Q2 4.6 0 3.4 Q-2 4.6 -4.6 2.6Z" fill="#F1F1F1" stroke="#E3E3E3" stroke-width=".3"/>
      <ellipse cx="0" cy="1" rx="1.6" ry="1.3" fill="#F2A08F"/>
      <path d="M-3.8 -1.6 Q-2.6 -2.8 -1.4 -1.6 M1.4 -1.6 Q2.6 -2.8 3.8 -1.6" stroke="#3A2A22" stroke-width=".9" fill="none" stroke-linecap="round"/>
      <circle cx="-5" cy="0.6" r="1.4" fill="#F4A3A0" opacity=".8"/><circle cx="5" cy="0.6" r="1.4" fill="#F4A3A0" opacity=".8"/>
      <path d="M-7.4 -6.5 Q-6 -17 4 -17 Q11 -16 13 -8 Q10 -10 8 -8 Q4 -11 -7.4 -6.5Z" fill="#D9473F"/>
      <circle cx="13.2" cy="-7" r="2.8" fill="#fff"/>
      <rect x="-8.6" y="-8.4" width="17.2" height="4.2" rx="2.1" fill="#fff"/>
    </g>
  </g>
</g>
      <g class="xtrail"><circle class="xl" style="animation-delay:-0.0s" cx="-70" cy="-3" r="1.80" fill="#FFE9A8"/><circle class="xl" style="animation-delay:-0.3s" cx="-83" cy="2" r="1.68" fill="#FFE9A8"/><circle class="xl" style="animation-delay:-0.6s" cx="-96" cy="7" r="1.56" fill="#FFE9A8"/><circle class="xl" style="animation-delay:-0.8999999999999999s" cx="-109" cy="-3" r="1.44" fill="#FFE9A8"/><circle class="xl" style="animation-delay:-1.2s" cx="-122" cy="2" r="1.32" fill="#FFE9A8"/><circle class="xl" style="animation-delay:-1.5s" cx="-135" cy="7" r="1.20" fill="#FFE9A8"/><circle class="xl" style="animation-delay:-1.7999999999999998s" cx="-148" cy="-3" r="1.08" fill="#FFE9A8"/></g></g></g>`;
  // 下雪：38 片，大小、速度、搖擺都不一樣（用固定算法排位置，不靠亂數，每次畫面一樣）
  let snow = ''; for (let i = 0; i < 38; i++) {
    const x = (i * 97 % 380) + (i % 3) * 3, r = (0.9 + (i * 37 % 14) / 10).toFixed(1), d = (7 + (i * 53 % 60) / 10).toFixed(1), dl = (-(i * 29 % 100) / 10).toFixed(1), o = (0.55 + (i * 17 % 40) / 100).toFixed(2);
    snow += `<circle class="sf" style="--d:${d}s;--dl:${dl}s;--sw:${i % 2 ? 7 : -7}px" cx="${x}" cy="-6" r="${r}" fill="#fff" opacity="${o}"/>`; }
  return { on: true, land, trees: trs + tree + snowmen, ulu, hat, snow: SLEIGH + `<g class="xsnow" pointer-events="none">${snow}</g>` };
}

// v3.36 聖誕分頁
try { if (xmasOn()) { document.body.classList.add('xmas-on'); const nv = document.querySelector('.mnav'); if (nv && !nv.querySelector('.xm-man')) nv.insertAdjacentHTML('afterbegin', '<span class="xm-man"></span>'); } } catch (e) { }

// ---------- v-cny 過年款（除夕前一週～元宵節自動出現；網址 ?cny=1 強制開、?cny=0 強制關） ----------
function cnyOn() {   // 用 function，不用 const：小島比這段程式先畫
  const CNY_DAYS = { 2027: '2027-02-06', 2028: '2028-01-26', 2029: '2029-02-13', 2030: '2030-02-03', 2031: '2031-01-23' };   // 農曆初一（lunardate 算的）
  const q = location.search; if (/[?&]cny=0/.test(q)) return false; if (/[?&]cny=1/.test(q)) return true;
  const d = new Date(), s = CNY_DAYS[d.getFullYear()]; if (!s) return false;
  const [y, m, dd] = s.split('-').map(Number), ny = new Date(y, m - 1, dd), t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((t - ny) / 864e5); return diff >= -5 && diff <= 9; }   // 12/10 14:29 Sarah：2027 年 2/1～2/15（初一前 5 天～初十）
function cnyLantern(s = 1, dl = 0) {   // 一個會輕輕晃的小紅燈籠（原點＝吊繩頂端）
  return `<g class="cl-sw" style="animation-delay:${dl}s"><g transform="scale(${s})"><path d="M0 0 V4" stroke="#B8862B" stroke-width=".8"/>
    <rect x="-3" y="3.6" width="6" height="1.6" rx=".5" fill="#E2B04A"/><ellipse cx="0" cy="10" rx="6.2" ry="5.4" fill="#E23B3B"/>
    <path d="M-3 5.6 Q-4.6 10 -3 14.4 M0 4.8 V15.2 M3 5.6 Q4.6 10 3 14.4" stroke="#B82828" stroke-width=".6" fill="none"/>
    <ellipse cx="-2.2" cy="8" rx="1.4" ry="2.2" fill="#FF8A80" opacity=".7"/><rect x="-3" y="14.8" width="6" height="1.6" rx=".5" fill="#E2B04A"/>
    <path d="M-1.2 16.4 V20 M0 16.4 V21 M1.2 16.4 V20" stroke="#F2C24E" stroke-width=".7" stroke-linecap="round"/></g></g>`; }
function cnyParts(net) {
  const P = { str: [212,196], fu: [318,142], goat: [282,170], env: [132,182] }, at = ([x, y]) => `translate(${x},${y})`;   // 逗號＝會被 fitMarks 貼到島上
  const trees = net > 10000 ? 5 : net > 3000 ? 4 : net > 0 ? 3 : 2;
  const TP = [[104, 92], [262, 92], [306, 126], [66, 120], [232, 68]].slice(0, trees);
  // 每棵樹掛一個小燈籠（外層座標跟樹一樣，才會跟樹一起被貼到島上）
  const trs = TP.map(([x, y], i) => `<g transform="translate(${x},${y})"><g transform="translate(6 -10)">${cnyLantern(.95, i * -.5)}</g></g>`).join('');
  // 一串燈籠（兩根竹竿中間拉一條繩）
  const string = `<g transform="${at(P.str)}"><g transform="translate(0 -30)"><path d="M0 0 V30 M48 0 V30" stroke="#9C7A52" stroke-width="2" stroke-linecap="round"/>
    <path d="M0 1 Q24 10 48 1" stroke="#B8862B" stroke-width="1" fill="none"/>
    <g transform="translate(10 4.6)">${cnyLantern(.85, 0)}</g><g transform="translate(24 6)">${cnyLantern(.95, -.4)}</g><g transform="translate(38 4.6)">${cnyLantern(.85, -.8)}</g></g></g>`;
  // 倒福斗方（插在竿子上）
  const fu = `<g transform="${at(P.fu)}"><g transform="scale(1.35)"><ellipse cx="0" cy="0" rx="7" ry="2" fill="#000" opacity=".1"/><path d="M0 -14 V0" stroke="#9C7A52" stroke-width="1.4" stroke-linecap="round"/>
    <g class="cl-sw" style="animation-delay:-1.2s"><rect x="-8" y="-30" width="16" height="16" rx="1.6" fill="#E23B3B" stroke="#F2C24E" stroke-width="1" transform="rotate(45 0 -22)"/>
    <text x="0" y="-18" font-size="11" font-weight="900" fill="#FFD84D" text-anchor="middle" transform="rotate(180 0 -22)">福</text></g></g></g>`;
  // 地上兩個紅包
  const gifts = `<g transform="${at(P.env)}"><g transform="scale(1.4)"><rect x="-6" y="-9" width="8" height="10" rx="1.2" fill="#E23B3B"/><path d="M-6 -6 Q-2 -3 2 -6" stroke="#B82828" stroke-width=".6" fill="none"/><circle cx="-2" cy="-4.6" r="1.4" fill="#F2C24E"/>
    <g transform="translate(5 -1) rotate(14)"><rect x="-3.5" y="-8" width="7" height="9" rx="1.1" fill="#F04E4E"/><path d="M-3.5 -5.4 Q0 -2.8 3.5 -5.4" stroke="#B82828" stroke-width=".6" fill="none"/><circle cx="0" cy="-4" r="1.2" fill="#F2C24E"/></g></g></g>`;
  const goat = '';   // 12/10 14:31 Sarah：「那個羊不要」
  // 天空（座標用空格＝不會被貼到島上）：煙火三個輪流開（只有晚上）＋天燈往上飄＋梅花瓣飄落
  const FW = [[96, 44, '#FFD84D', 0], [196, 24, '#FF6B6B', -1.3], [262, 54, '#FF9ED2', -2.6]].map(([x, y, c, dl]) =>
    `<g transform="translate(${x} ${y})"><g class="cfw" style="animation-delay:${dl}s">${Array.from({ length: 12 }, (_, k) => `<path d="M0 -4 L0 -16" transform="rotate(${k * 30})" stroke="${c}" stroke-width="2" stroke-linecap="round"/><circle cx="0" cy="-19" r="1.6" fill="${c}" transform="rotate(${k * 30 + 15})"/>`).join('')}<circle r="2.4" fill="#FFF6C8"/></g></g>`).join('');
  const SKY = [[30, 0, 1.2], [140, -6, 1], [236, -12, 1.3], [350, -3, 1.1]].map(([x, dl, s]) =>
    `<g transform="translate(${x} 250)"><g class="csky" style="animation-delay:${dl}s"><g transform="scale(${s})"><path d="M-6 -10 Q-7 0 -4 6 L4 6 Q7 0 6 -10 Q0 -13 -6 -10Z" fill="#FFB25A"/><path d="M-4 -9 Q-4.6 0 -2.6 5 M4 -9 Q4.6 0 2.6 5" stroke="#F08A2E" stroke-width=".6" fill="none" opacity=".6"/>
      <ellipse cx="0" cy="3" rx="2.6" ry="2" fill="#FFF3B0"/><text x="0" y="-1" font-size="5" font-weight="900" fill="#C8282E" text-anchor="middle">福</text></g></g></g>`).join('');
  let pet = ''; for (let i = 0; i < 18; i++) {
    const x = (i * 83 % 380) + (i % 3) * 4, d = (8 + (i * 53 % 50) / 10).toFixed(1), dl = (-(i * 31 % 100) / 10).toFixed(1), c = ['#F6A6B8', '#FFFFFF', '#F7B9C4', '#FFD84D'][i % 4];
    pet += `<g class="sf" style="--d:${d}s;--dl:${dl}s;--sw:${i % 2 ? 9 : -9}px"><ellipse cx="${x}" cy="-6" rx="2.2" ry="1.4" fill="${c}" opacity=".9" transform="rotate(${i * 40} ${x} -6)"/></g>`; }
  return { on: false, land: '', trees: trs + string + fu + gifts + goat, ulu: '', hat: '', snow: `<g class="cny-sky" pointer-events="none">${SKY}${isNight() ? FW : ''}${pet}</g>` };
}
try { if (cnyOn()) { document.body.classList.add('cny-on'); document.body.classList.remove('xmas-on'); const nv = document.querySelector('.mnav'); if (nv) { nv.querySelectorAll('.xm-man').forEach(e => e.remove()); if (!nv.querySelector('.cny-fu')) nv.insertAdjacentHTML('afterbegin', '<span class="cny-fu"></span>'); } } } catch (e) { }

// ---------- 跨年煙火小島（12/31、1/1 自動出現；網址 ?ny=1 強制開、?ny=0 強制關） ----------
function nyOn() { const q = location.search; if (/[?&]ny=0/.test(q)) return false; if (/[?&]ny=1/.test(q)) return true;
  const d = new Date(); return (d.getMonth() === 11 && d.getDate() === 31) || (d.getMonth() === 0 && d.getDate() === 1); }
function nyParts() {
  if (!nyOn()) return '';
  const d = new Date(), yr = d.getMonth() === 11 ? d.getFullYear() + 1 : d.getFullYear();
  // 注意：外層 g 要先寫 class，不然 fitMarks 會把它搬到陸地上
  // 煙火：位置、大小、顏色、開始時間都固定（不靠亂數）
  const FW = [[86, 58, 17, '#FF5A7A', '#FFD24D', 0], [292, 52, 16, '#6EC1FF', '#FFFFFF', -1.1], [28, 88, 10, '#FFD24D', '#FF9ED2', -2.2], [360, 64, 10, '#B98BFF', '#7BE08A', -0.6]];
  const burst = ([x, y, r, c1, c2, dl], i) => {
    let rays = '';
    for (let k = 0; k < 12; k++) {
      const a = k * Math.PI / 6 + (i % 2) * 0.26, cx = Math.cos(a), sy = Math.sin(a);
      const c = k % 2 ? c2 : c1;
      rays += `<line x1="${(cx * r * .3).toFixed(1)}" y1="${(sy * r * .3).toFixed(1)}" x2="${(cx * r).toFixed(1)}" y2="${(sy * r).toFixed(1)}" stroke="${c}" stroke-width="1.6" stroke-linecap="round"/>`
            + `<circle cx="${(cx * r * 1.15).toFixed(1)}" cy="${(sy * r * 1.15).toFixed(1)}" r="1.5" fill="${c}"/>`;
    }
    return `<g class="ny-b" transform="translate(${x},${y})"><line class="ny-rk" style="--dl:${dl}s" x1="0" y1="0" x2="0" y2="7" stroke="#FFE9A8" stroke-width="1.6" stroke-linecap="round"/>`
         + `<g class="ny-fw" style="--dl:${dl}s"><circle r="${(r * .22).toFixed(1)}" fill="#FFF8DC"/>${rays}</g></g>`;
  };
  // 小亮片（一閃一閃）
  let sp = ''; for (let i = 0; i < 16; i++) {
    const x = 20 + (i * 83 % 340), y = 10 + (i * 47 % 100), c = ['#FFD24D', '#FF9ED2', '#6EC1FF', '#FFFFFF'][i % 4];
    sp += `<circle class="ny-sp" style="animation-delay:${(-(i * 37 % 30) / 10).toFixed(1)}s" cx="${x}" cy="${y}" r="1.2" fill="${c}"/>`; }
  // 中間的字：2027 ＋ Happy New Year 新年快樂
  const txt = `<g class="ny-txt" transform="translate(190,30)">
      <rect x="-74" y="-22" width="148" height="44" rx="14" fill="#FFFFFF" opacity=".82"/>
      <text x="0" y="-1" text-anchor="middle" font-size="21" font-weight="900" fill="#E8A21C" stroke="#B8282B" stroke-width=".6" letter-spacing="1">🎉 ${yr} 🎉</text>
      <text x="0" y="15" text-anchor="middle" font-size="10.5" font-weight="800" fill="#C2413F">Happy New Year 新年快樂</text></g>`;
  return `<g class="ny-sky" pointer-events="none">${sp}${FW.map(burst).join('')}${txt}</g>`;
}
