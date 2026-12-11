// 我們的錢包 v1.4：保險、航空點數（v1.5：使用紀錄、週繳／雙週繳、每期保費含附約、分類設定）（在 app.js 之前載入；裡面的函式只在畫面需要時才被呼叫）
//  db.points：航空點數 [{ id, airline, member, init, log: [{ id, date, value(+/-), src, note, reb?, ins? }] }]
//             src：manual 手動、card 信用卡回饋（reb＝回饋紀錄 id）、ins 保險活動（ins＝保單 id）
//  db.ins   ：保單 [{ id, name, company, insured, premium, freq, riders: [{ name, premium }], start,
//                    promo: { months, points, prog, weeks, text, logId }, note }]
const FREQ = [['week', '週繳', 52], ['fortnight', '雙週繳', 26], ['month', '月繳', 12], ['year', '年繳', 1],
  ['quarter', '季繳', 4], ['half', '半年繳', 2], ['once', '躉繳', 0]];          // 畫面只給前四個選（v1.5 Sarah 指定），後三個是舊資料相容
const FREQ_SHOW = 4;
const USES = ['換機票', '升等', '換購物／禮品卡', '轉點', '點數過期'];
const AIRLINES = ['Everyday Rewards', 'Flybuys', 'Qantas Frequent Flyer', 'Virgin Australia Velocity', '長榮航空 無限萬哩遊', '中華航空 華夏會員', 'Singapore KrisFlyer', 'Cathay Asia Miles'];
const PTS = () => db.points || (db.points = []);
const INS = () => db.ins || (db.ins = []);
const progOf = id => PTS().find(p => p.id === id);
// v1.8 消費自動累積：p.rule = { on, rate(每 A$1 幾點), kw, cat, sub, since }；從記帳紀錄算，不另存
function ruleMatch(rule, x) {
  if (txType(x) !== 'expense') return false;
  const text = ((x.merchant || '') + ' ' + (x.note || '')).toLowerCase();
  if ((rule.kw || '').split(/[,，、]/).map(k => k.trim().toLowerCase()).filter(Boolean).some(k => text.includes(k))) return true;
  return !!rule.cat && x.cat === rule.cat && (!rule.sub || x.sub === rule.sub);
}
const earnOf = (rule, amount) => Math.floor(amount * (rule.rate || 0));
function autoEarned(p) {
  const r = p.rule; if (!r || !r.on || !(r.rate > 0)) return { rows: [], total: 0 };
  const today = ymd(new Date());
  const rows = db.expenses.filter(x => x.date >= (r.since || '0000') && x.date <= today && ruleMatch(r, x)).map(x => ({ x, pts: earnOf(r, x.amount) }))
    .sort((a, b) => a.x.date < b.x.date ? 1 : -1);
  return { rows, total: rows.reduce((t, z) => t + z.pts, 0) };
}
const ptsBase = p => (p.init || 0) + (p.log || []).reduce((s, l) => s + l.value, 0) + autoEarned(p).total;
// v3.23 自動轉換：p.conv = { on, to, from, get, since }。從 since 那天起，點數一到 from 就扣 from、對方加 get（照日期順序算）
function convRows(p) {
  const c = p.conv; if (!c || !c.on || !(c.from > 0) || !(c.get > 0) || c.to === p.id || !progOf(c.to)) return [];
  const today = ymd(new Date()), since = c.since || today;
  let bal = p.init || 0; const later = [], rows = [];
  (p.log || []).map(l => ({ d: l.date, v: l.value, c: l.src === 'conv' })).concat(autoEarned(p).rows.map(z => ({ d: z.x.date, v: z.pts })))
    .forEach(e => e.d < since || e.c ? bal += e.v : later.push(e));
  const take = d => { while (bal >= c.from - 1e-9) { bal -= c.from; rows.push({ date: d, out: c.from, inn: c.get }); } };
  take(since);
  later.sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0).forEach(e => { if (e.d > today) return; bal += e.v; take(e.d); });
  return rows;
}
const convIn = p => PTS().reduce((t, s) => t + (s.conv && s.conv.to === p.id ? convRows(s).length * s.conv.get : 0), 0);
const ptsBal = p => Math.round((ptsBase(p) - convRows(p).reduce((t, r) => t + r.out, 0) + convIn(p)) * 10) / 10;
function freezeConv(p) {          // 關掉／改設定前：把已經換過的寫成真的紀錄（兩邊各一筆），之後重新從今天算
  const t = progOf((p.conv || {}).to);
  convRows(p).forEach(r => {
    p.log.push({ id: uid(), date: r.date, value: -r.out, src: 'conv', note: '自動轉換 → ' + (t ? t.airline : '') });
    if (t) (t.log || (t.log = [])).push({ id: uid(), date: r.date, value: r.inn, src: 'conv', note: '自動轉換 ← ' + p.airline });
  });
}
function convSec(p) {
  const c = p.conv && p.conv.on && progOf(p.conv.to) ? p.conv : null, t = c && progOf(c.to);
  const rows = convRows(p).map(r => ({ date: r.date, v: -r.out, t: '自動轉換 → ' + t.airline }))
    .concat(PTS().filter(s => s.conv && s.conv.to === p.id).flatMap(s => convRows(s).map(r => ({ date: r.date, v: r.inn, t: '自動轉換 ← ' + s.airline }))))
    .sort((a, b) => a.date < b.date ? 1 : -1);
  if (!c && !rows.length) return '';
  return `<div class="sec acc-sec"><span>🔁 自動轉換${c ? `（每 ${num1(c.from)} 點換 ${esc(t.airline)} ${num1(c.get)} 點）` : ''}</span></div>
    <div class="list">${rows.length ? rows.map(z => `<div class="lrow"><span class="lv big">${esc(z.t)}<small>${z.date}</small></span><b class="${z.v < 0 ? 'neg' : 'pos'}">${z.v > 0 ? '+' : ''}${num1(z.v)}</b></div>`).join('')
      : `<p class="empty" style="padding:10px 12px">還沒累積到 ${num1(c.from)} 點，到了就會自動換。</p>`}</div>`;
}
function expensePointsHint(f) {          // 記錄時：這筆會累積哪些點數
  const amt = parseFloat(f.amount); if (f.type !== 'expense' || !(amt > 0)) return '';
  const hits = PTS().filter(p => p.rule && p.rule.on && p.rule.rate > 0 && ruleMatch(p.rule, { ...f, type: 'expense' }) && f.date >= (p.rule.since || '0000'))
    .map(p => `${esc(p.airline)} +${num1(earnOf(p.rule, amt))} 點`);
  return hits.length ? '🎯 這筆會累積：' + hits.join('、') : '';
}
const pts = n => num1(n) + ' 點';
const freqName = k => (FREQ.find(f => f[0] === k) || FREQ[2])[1];
const insPer = i => (i.premium || 0) + (i.riders || []).reduce((s, r) => s + (r.premium || 0), 0);   // 每期保費＝主約＋附約
// v3.40 澳洲政府 Rebate：reb＝{ pct, mode: 'before'（填的是原價，App 扣）| 'after'（填的已經扣好） }
const REB_TIERS = [['24.118', 'Base'], ['16.079', 'Tier 1'], ['8.038', 'Tier 2']];
const insReb = i => { const r = i.reb || {}, pct = parseFloat(r.pct) || 0, per = insPer(i);
  if (!(pct > 0 && pct < 100)) return { full: per, save: 0, pay: per, pct: 0 };
  const full = r.mode === 'after' ? per / (1 - pct / 100) : per, pay = r.mode === 'after' ? per : per * (1 - pct / 100);
  return { full, save: full - pay, pay, pct }; };
const insPay = i => insReb(i).pay;                       // 每期實際要繳（扣完 Rebate）
const insYear = i => (FREQ.find(z => z[0] === i.freq) || FREQ[2])[2] * insPay(i);
const addMonths = (s, m) => { const d = parseYmd(s); return ymd(new Date(d.getFullYear(), d.getMonth() + m, d.getDate())); };
const progOptions = (cur, none = '不存入') => `<option value="">${none}</option>` +
  PTS().map(p => `<option value="${p.id}"${p.id === cur ? ' selected' : ''}>${esc(p.airline)}</option>`).join('');

// 從別的地方（信用卡回饋、保險活動）存點數進來：同一個來源只會有一筆，改了就更新
function syncPointLog(key, val, progId, entry) {   // key: ['reb', id] 或 ['ins', id]
  PTS().forEach(p => p.log = (p.log || []).filter(l => l[key[0]] !== key[1]));
  const p = progOf(progId); if (!p || !(val > 0)) return '';
  const l = Object.assign({ id: uid(), value: val, [key[0]]: key[1] }, entry); p.log.push(l); return l.id;
}

// ---------- 航空點數頁 ----------
let ptsTab = 'prog';
function renderPts() {
  const seg = `<div class="mtabs ptabs"><button data-pt="prog" class="${ptsTab === 'prog' ? 'on' : ''}">✈️ 點數</button><button data-pt="promo" class="${ptsTab === 'promo' ? 'on' : ''}">🛒 超市活動</button></div>`;
  $('#money-new').textContent = ptsTab === 'promo' ? '＋ 新增活動' : '＋ 新增點數帳戶';
  if (ptsTab === 'promo') { renderPromos(seg); bindPtTabs(); return; }
  const list = PTS();
  let h = list.map(p => {
    const last = (p.log || []).slice().sort((a, b) => a.date < b.date ? 1 : -1)[0];
    return `<button class="pcard" data-prog="${p.id}"><span class="pc-top"><span class="pc-ic">${/rewards|flybuys|超市|woolworths|coles/i.test(p.airline) ? '🛒' : '✈️'}</span><span class="pc-n">${esc(p.airline)}${p.member ? `<small>會員 ${esc(p.member)}</small>` : ''}</span><span class="chev">›</span></span>
      <b class="pc-bal">${num1(ptsBal(p))}<small> 點</small></b>
      ${p.rule && p.rule.on ? `<small class="pc-last">🎯 消費自動累積 ${num1(autoEarned(p).total)} 點</small>` : ''}${p.conv && p.conv.on && progOf(p.conv.to) ? `<small class="pc-last">🔁 自動換 ${esc(progOf(p.conv.to).airline)}・已換 ${num1(convRows(p).reduce((t, r) => t + r.out, 0))} 點</small>` : ''}<small class="pc-last">${last ? `最近：${last.date}　${last.value > 0 ? '+' : ''}${num1(last.value)}　${esc(srcName(last))}` : '還沒有紀錄'}</small></button>`;
  }).join('');
  if (!list.length) h = '<div class="card"><p class="empty" style="margin:0">還沒有點數帳戶。按右上角「＋ 新增點數帳戶」，輸入現在有幾點就好。<br>信用卡的里程回饋、保險活動送的點數，都可以直接存進來。</p></div>';
  const uses = list.flatMap(p => (p.log || []).filter(l => l.value < 0).map(l => ({ p, l }))).sort((a, b) => a.l.date < b.l.date ? 1 : -1);
  if (list.length) h += `<div class="sec acc-sec"><span>使用紀錄</span><button class="txt strong" id="use-add">－ 記一筆使用</button></div>
    <div class="list">${uses.length ? uses.map(({ p, l }) => `<button class="lrow" data-use="${p.id}|${l.id}"><span class="lv big">${esc(l.use || l.note || '使用點數')}<small>${l.date}・${esc(p.airline)}${l.use && l.note ? '・' + esc(l.note) : ''}</small></span><b class="neg">${num1(l.value)}</b><span class="chev">›</span></button>`).join('')
      : '<p class="empty" style="padding:10px 12px">換機票、升等、兌換用掉的點數記在這裡。</p>'}</div>`;
  $('#money-pts').innerHTML = seg + h; bindPtTabs();
  if ($('#use-add')) $('#use-add').onclick = () => list.length === 1 ? editLog(list[0], null, -1, true) : pickProg(p => editLog(p, null, -1, true));
  $('#money-pts').querySelectorAll('[data-use]').forEach(b => b.onclick = () => { const [pid, lid] = b.dataset.use.split('|'); const p = progOf(pid); editLog(p, p.log.find(z => z.id === lid), -1, true); });
  $('#money-pts').querySelectorAll('[data-prog]').forEach(b => b.onclick = () => openProg(progOf(b.dataset.prog)));
}
function bindPtTabs() { $('#money-pts').querySelectorAll('[data-pt]').forEach(b => b.onclick = () => { ptsTab = b.dataset.pt; renderPts(); }); }
function pickProg(done) {
  openSheet(`<div class="shead"><button class="txt" id="pp-back">取消</button><b>用哪一家的點數？</b><span></span></div>
    <div class="list">${PTS().map(p => `<button class="lrow" data-id="${p.id}"><span class="lv big">${esc(p.airline)}</span><small class="muted">${pts(ptsBal(p))}</small></button>`).join('')}</div>`);
  $('#pp-back').onclick = () => { closeSheet(); renderMoney(); };
  $('#sheet').querySelectorAll('[data-id]').forEach(b => b.onclick = () => done(progOf(b.dataset.id)));
}
function srcName(l) {
  if (l.src === 'card') { const a = db.accounts.find(z => (z.rebates || []).some(r => r.id === l.reb)); return (a ? a.name + ' ' : '') + '信用卡回饋' + (l.note ? '・' + l.note : ''); }
  if (l.src === 'ins') { const i = INS().find(z => z.id === l.ins); return '保險活動' + (i ? '・' + i.name : ''); }
  if (l.src === 'promo') { const pr = PROMOS().find(z => z.id === l.promo); return '超市活動' + (pr ? '・' + pr.title : ''); }
  if (l.src === 'conv') return l.note || '自動轉換';
  if (l.value < 0) return l.use || l.note || '使用點數';
  return l.note || '手動加點';
}
function openProg(p) {
  const log = (p.log || []).slice().sort((a, b) => a.date < b.date ? 1 : -1);
  const earn = log.filter(l => l.value > 0), used = log.filter(l => l.value < 0);
  const row = l => `<button class="lrow" data-log="${l.id}"><span class="lv big">${esc(srcName(l))}<small>${l.date}${l.use && l.note ? '・' + esc(l.note) : ''}</small></span><b class="${l.value < 0 ? 'neg' : 'pos'}">${l.value > 0 ? '+' : ''}${num1(l.value)}</b>${l.src === 'manual' || !l.src ? '<span class="chev">›</span>' : ''}</button>`;
  openSheet(`<div class="shead"><button class="txt" id="p-close">關閉</button><b>${esc(p.airline)}</b><button class="txt strong" id="p-edit">編輯</button></div>
    <div class="card"><div class="mbal" style="border:0;margin:0;padding:0"><span>目前點數</span><b class="pos">${pts(ptsBal(p))}</b></div>
      ${p.member ? `<p class="hint">會員編號 ${esc(p.member)}</p>` : ''}
      <div class="row2" style="margin-top:10px"><button class="pill2" id="p-earn">＋ 賺到點數</button><button class="pill2" id="p-use">－ 使用點數</button></div></div>
    <div class="sec acc-sec"><span>使用紀錄（已用 ${num1(Math.abs(used.reduce((s, l) => s + l.value, 0)))} 點）</span></div>
    <div class="list">${used.length ? used.map(row).join('') : '<p class="empty" style="padding:10px 12px">換機票、升等等用掉的點數記在這裡。</p>'}</div>
    ${(() => { const a = autoEarned(p); if (!p.rule || !p.rule.on) return ''; const mon = ymd(new Date()).slice(0, 7), m = a.rows.filter(z => z.x.date.slice(0, 7) === mon);
      return `<div class="sec acc-sec"><span>🎯 消費自動累積（共 ${num1(a.total)} 點・本月 ${num1(m.reduce((t, z) => t + z.pts, 0))} 點）</span></div>
      <div class="list">${a.rows.length ? a.rows.slice(0, 30).map(z => `<div class="lrow"><span class="lv big">${esc(z.x.merchant || catInfo(z.x.cat).name)}<small>${z.x.date}・消費 ${money(z.x.amount)}</small></span><b class="pos">+${num1(z.pts)}</b></div>`).join('')
        : `<p class="empty" style="padding:10px 12px">${p.rule.since} 之後還沒有符合的消費。記帳時商家寫「${esc((p.rule.kw || '').split(/[,，]/)[0] || '…')}」就會算進來。</p>`}</div>`; })()}
    ${convSec(p)}
    <div class="sec acc-sec"><span>累積紀錄</span></div>
    <div class="list">${earn.length ? earn.map(row).join('') : '<p class="empty" style="padding:10px 12px">賺到的點數記在這裡。信用卡回饋和保險活動存進來的也會出現。</p>'}</div>
    <p class="hint">從信用卡或保險存進來的紀錄，要到那張卡或那張保單裡修改。</p>`);
  $('#p-close').onclick = () => { closeSheet(); renderMoney(); };
  $('#p-edit').onclick = () => editProg(p);
  $('#p-earn').onclick = () => editLog(p, null, 1);
  $('#p-use').onclick = () => editLog(p, null, -1);
  $('#sheet').querySelectorAll('[data-log]').forEach(b => b.onclick = () => { const l = p.log.find(z => z.id === b.dataset.log); if (l && (l.src === 'manual' || !l.src)) editLog(p, l); });
}
function editProg(p) {
  const isNew = !p, v = p || { airline: '', member: '' };
  openSheet(`<div class="shead"><button class="txt" id="e-cancel">取消</button><b>${isNew ? '新增點數帳戶' : '修改'}</b><button class="txt strong" id="e-save">儲存</button></div>
    <label>航空公司／會員計畫（超市點數像 Everyday Rewards、Flybuys 也可以）</label><input id="e-air" list="e-airs" value="${esc(v.airline)}" placeholder="例如：Qantas Frequent Flyer">
    <datalist id="e-airs">${AIRLINES.map(a => `<option value="${esc(a)}">`).join('')}</datalist>
    <label>現在有幾點</label><input id="e-bal" type="number" inputmode="decimal" step="any" value="${isNew ? '' : ptsBal(p)}" class="big" placeholder="0">
    <label>會員編號（可不填，只記末幾碼也行）</label><input id="e-mem" value="${esc(v.member || '')}">
    <div class="fsec">從消費自動累積點數</div>
    <label class="check"><input type="checkbox" id="e-on"${v.rule && v.rule.on ? ' checked' : ''}> 記帳時自動算點數（例如 Everyday Rewards 每 A$1 得 1 點）</label>
    <div id="e-rule">
      <div class="inl"><span>每花 A$1 得</span><input id="e-rate" type="number" inputmode="decimal" step="any" value="${(v.rule && v.rule.rate) || 1}"><span>點</span></div>
      <label>商家或備註包含（用逗號分開）</label><input id="e-kw" value="${esc((v.rule && v.rule.kw) || '')}" placeholder="例如：Woolworths, Woolies, BIG W">
      <label>或是這個分類</label><select id="e-cat">${ruleCatOpts(v.rule || {})}</select>
      <label>從哪一天開始算</label><input id="e-since" type="date" value="${(v.rule && v.rule.since) || ymd(new Date())}">
      <p class="hint">記帳時商家寫對，點數就會自動加上（每筆照金額無條件捨去）。只是估算，實際以會員 App 為準。</p></div>
    ${(() => { const cv = v.conv || {}, others = PTS().filter(z => z !== p), cur = cv.to || (others.find(z => /qantas/i.test(z.airline)) || others[0] || {}).id;
      return `<div class="fsec">自動換成其他點數</div>
    <label class="check"><input type="checkbox" id="e-cv"${cv.on ? ' checked' : ''}> 🔁 自動換成其他點數（例如 Everyday Rewards 每 2000 點換 Qantas 1000 點）</label>
    <div id="e-conv">${others.length ? `<label>換到哪個帳戶</label><select id="e-cvto">${others.map(z => `<option value="${z.id}"${z.id === cur ? ' selected' : ''}>${esc(z.airline)}</option>`).join('')}</select>`
      : '<p class="hint">先新增要換過去的點數帳戶（例如 Qantas），再回來打開這個。</p>'}
      <div class="inl"><span>每</span><input id="e-cvf" type="number" inputmode="numeric" value="${cv.from || 2000}"><span>點換</span><input id="e-cvg" type="number" inputmode="numeric" value="${cv.get || 1000}"><span>點</span></div>
      <p class="hint">點數一累積到這個數字，就自動扣掉、加到另一個帳戶，兩邊都會有一筆「自動轉換」。從打開這天開始算，以前的不會回頭換。</p></div>`; })()}
    <p class="hint">改「現在有幾點」不會動到下面的紀錄，只會把起始點數調整到對。</p>
    <p class="err" id="e-err"></p>
    ${isNew ? '' : '<div class="btns"><button class="danger" id="e-del">刪除這個航空公司</button></div>'}`);
  const paintRule = () => $('#e-rule').hidden = !$('#e-on').checked; paintRule(); $('#e-on').onchange = paintRule;
  const paintCv = () => $('#e-conv').hidden = !$('#e-cv').checked; paintCv(); $('#e-cv').onchange = paintCv;
  $('#e-cancel').onclick = () => isNew ? (closeSheet(), renderMoney()) : openProg(p);
  $('#e-save').onclick = () => {
    const airline = $('#e-air').value.trim(), bal = parseFloat($('#e-bal').value) || 0;
    if (!airline) return $('#e-err').textContent = '請寫名稱';
    const prog = p || { id: uid(), init: 0, log: [] };
    prog.airline = airline; prog.member = $('#e-mem').value.trim();
    const [rc, rs] = $('#e-cat').value.split('|');
    prog.rule = { on: $('#e-on').checked, rate: parseFloat($('#e-rate').value) || 0, kw: $('#e-kw').value.trim(), cat: rc || '', sub: rs || '', since: $('#e-since').value || ymd(new Date()) };
    { const old = prog.conv || {}, to = $('#e-cvto') ? $('#e-cvto').value : '', on = $('#e-cv').checked && !!to,
        from = parseFloat($('#e-cvf').value) || 2000, get = parseFloat($('#e-cvg').value) || 1000;
      const same = old.on && on && old.to === to && old.from === from && old.get === get;
      if (old.on && !same) freezeConv(prog);
      prog.conv = { on, to: on ? to : (old.to || ''), from, get, since: same ? old.since : (on ? ymd(new Date()) : '') }; }
    prog.init = Math.round((bal - (ptsBal(prog) - (prog.init || 0))) * 10) / 10;
    if (isNew) PTS().push(prog);
    save(); toast('已儲存'); openProg(prog);
  };
  if (!isNew) $('#e-del').onclick = () => {
    if (!confirmDel('刪除後這個航空公司的點數紀錄都會不見，確定嗎？')) return;
    PTS().filter(z => z !== p && z.conv && z.conv.on && z.conv.to === p.id).forEach(z => { freezeConv(z); z.conv.on = false; });
    db.points = PTS().filter(z => z !== p);
    db.accounts.forEach(a => (a.plans || []).forEach(q => { if (q.prog === p.id) q.prog = ''; }));
    save(); closeSheet(); renderMoney(); toast('已刪除');
  };
}
const ruleCatOpts = r => `<option value="">不用分類比對</option>` + catsOf('expense').map(c => `<option value="${c.k}|"${r.cat === c.k && !r.sub ? ' selected' : ''}>${esc(c.icon + ' ' + c.name)}</option>` +
  c.subs.map(sb => `<option value="${c.k}|${sb.k}"${r.cat === c.k && r.sub === sb.k ? ' selected' : ''}>　${esc(c.name)} › ${esc(sb.name)}</option>`).join('')).join('');
function confirmDel(msg) { const b = $('#sheet .danger'); if (b && b.dataset.sure) return true; if (b) { b.dataset.sure = 1; b.textContent = '再按一次確定刪除'; } toast(msg); return false; }
function editLog(p, l, sign0 = 1, fromList = false) {
  const isNew = !l, v = l || { value: '', date: ymd(new Date()), note: '', use: '' };
  let sign = l ? (v.value < 0 ? -1 : 1) : sign0;
  const back = () => fromList ? (closeSheet(), renderMoney()) : openProg(p);
  openSheet(`<div class="shead"><button class="txt" id="l-cancel">取消</button><b>${isNew ? (sign < 0 ? '記一筆使用' : '記一筆點數') : '修改紀錄'}</b><button class="txt strong" id="l-save">儲存</button></div>
    <p class="hint" style="margin-top:0">${esc(p.airline)}・現在 ${pts(ptsBal(p))}</p>
    <div class="seg seg2" id="l-sign"><button type="button" data-s="1" class="${sign > 0 ? 'on' : ''}">賺到</button><button type="button" data-s="-1" class="${sign < 0 ? 'on' : ''}">使用</button></div>
    <div id="l-usebox"><label>用途</label><input id="l-use" list="l-uses" value="${esc(v.use || '')}" placeholder="例如：換機票"><datalist id="l-uses">${USES.map(u => `<option value="${u}">`).join('')}</datalist></div>
    <label>幾點</label><input id="l-val" type="number" inputmode="decimal" step="any" value="${v.value ? Math.abs(v.value) : ''}" class="big">
    <label>日期</label><input id="l-date" type="date" value="${v.date}">
    <label>備註</label><input id="l-note" value="${esc(v.note || '')}" placeholder="例如：墨爾本→台北 經濟艙">
    <p class="err" id="l-err"></p>${isNew ? '' : '<div class="btns"><button class="danger" id="l-del">刪除</button></div>'}`);
  const paint = () => $('#l-usebox').hidden = sign > 0; paint();
  $('#l-sign').onclick = e => { const b = e.target.closest('button'); if (!b) return; sign = +b.dataset.s;
    $('#l-sign').querySelectorAll('button').forEach(z => z.classList.toggle('on', z === b)); paint(); };
  $('#l-cancel').onclick = back;
  $('#l-save').onclick = () => {
    const n = parseFloat($('#l-val').value); if (!(n > 0)) return $('#l-err').textContent = '請填點數';
    const row = l || { id: uid(), src: 'manual' };
    if (sign < 0 && n > ptsBal(p) + (l && l.value < 0 ? -l.value : 0) && !$('#l-err').dataset.warned) { $('#l-err').dataset.warned = 1; return $('#l-err').textContent = '用的比現在的點數多，確定的話再按一次儲存'; }
    Object.assign(row, { value: sign * n, date: $('#l-date').value || ymd(new Date()), note: $('#l-note').value.trim(), use: sign < 0 ? $('#l-use').value.trim() : '' });
    if (isNew) p.log.push(row); save(); toast('已記錄'); back();
  };
  if (!isNew) $('#l-del').onclick = () => { p.log = p.log.filter(z => z !== l); save(); toast('已刪除'); back(); };
}

// ---------- 保險頁 ----------
const rebBox = v => { const r = insReb(v); if (!r.pct) return '';
  return `<div class="ptotal"><span>原價</span><b>${money(r.full)}</b></div><div class="ptotal"><span>Rebate ${r.pct}% 省</span><b class="pos">－${money(r.save)}</b></div><div class="ptotal"><span>每期實際要繳</span><b>${money(r.pay)}</b></div>`; };
function renderIns() {
  const all = INS().slice().sort((a, b) => (a.start || '') < (b.start || '') ? 1 : -1);
  const list = all.filter(i => !i.ended), done = all.filter(i => i.ended);       // v2.5 已結束的不算保費、放最下面
  const year = list.reduce((s, i) => s + insYear(i), 0);
  let h = `<div class="card"><div class="mgrid2"><div><span>每年保費合計</span><b>${money(year)}</b></div><div><span>平均每月</span><b>${money(year / 12)}</b></div></div>
    <p class="hint">${list.length} 張有效保單（主約＋附約一起算，有 Rebate 的算扣完的）${done.length ? `・${done.length} 張已結束不算` : ''}</p></div>`;
  const card = i => {
    const pr = i.promo || {}, due = pr.points && i.start && pr.months ? addMonths(i.start, +pr.months) : '';
    const promo = pr.points ? (pr.logId ? `<em class="tag ok">✈️ ${num1(pr.points)} 點已存入</em>` : `<em class="tag">✈️ ${due ? due + ' 可得' : '可得'} ${num1(pr.points)} 點</em>`) : '';
    return `<button class="pcard" data-ins="${i.id}"><span class="pc-top"><span class="pc-ic">🛡️</span><span class="pc-n">${esc(i.name)}<small>${[i.company, i.insured && '被保險人 ' + i.insured].filter(Boolean).map(esc).join('・')}</small></span><span class="chev">›</span></span>
      <span class="pc-row"><b>${money(insPay(i))}</b><small>／${freqName(i.freq)}${(i.riders || []).length ? `（含附約 ${i.riders.length} 個）` : ''}</small><span class="sp"></span><small>${i.ended ? `<em class="tag">已結束${i.endDate ? ' ' + i.endDate : ''}</em>` : i.start ? i.start + ' 開始' : ''}</small></span>
      ${insReb(i).pct ? `<span class="pc-row"><small>原價 ${money(insReb(i).full)}・Rebate ${insReb(i).pct}% 省 ${money(insReb(i).save)}</small></span>` : ''}
      ${promo || pr.weeks ? `<span class="pc-row">${promo}${pr.weeks ? `<em class="tag">🎁 ${pr.weeks} 週免費</em>` : ''}</span>` : ''}</button>`;
  };
  h += list.map(card).join('');
  if (!all.length) h += '<p class="empty">還沒有保單，按右上角「＋ 新增保單」。</p>';
  else if (!list.length) h += '<p class="empty">目前沒有有效的保單。</p>';
  if (done.length) h += `<div class="sec">已結束</div><div class="ins-ended">${done.map(card).join('')}</div>`;
  $('#money-ins').innerHTML = h;
  $('#money-ins').querySelectorAll('[data-ins]').forEach(b => {          // v3.40 點＝編輯；久按 0.5 秒＝選單（編輯／複製／刪除）
    const ins = () => INS().find(z => z.id === b.dataset.ins); let tm = null, sx = 0, sy = 0, held = false;
    const cancel = () => { clearTimeout(tm); tm = null; b.classList.remove('pressing'); };
    b.addEventListener('touchstart', e => { held = false; sx = e.touches[0].clientX; sy = e.touches[0].clientY; b.classList.add('pressing');
      tm = setTimeout(() => { held = true; cancel(); if (navigator.vibrate) navigator.vibrate(15); insMenu(ins()); }, 500); }, { passive: true });
    b.addEventListener('touchmove', e => { if (Math.abs(e.touches[0].clientX - sx) > 8 || Math.abs(e.touches[0].clientY - sy) > 8) cancel(); }, { passive: true });
    b.addEventListener('touchend', e => { if (held) e.preventDefault(); cancel(); }); b.addEventListener('touchcancel', cancel);   // 久按放開不要再「點」到選單後面
    b.addEventListener('contextmenu', e => { e.preventDefault(); if (!held) { held = true; cancel(); insMenu(ins()); } });
    b.onclick = e => { if (held) { held = false; e.preventDefault(); return; } editIns(ins()); };
  });
}
function insMenu(i) {                    // v3.40 久按保單跳出的選單
  if (!i) return;
  openSheet(`<div class="shead"><span></span><b>${esc(i.name)}</b><span></span></div>
    <p class="hint" style="text-align:center">${[i.company, i.insured && '被保險人 ' + i.insured].filter(Boolean).map(esc).join('・')}</p>
    <div class="btns"><button id="im-edit" type="button">✏️ 編輯</button></div>
    <div class="btns"><button id="im-copy" type="button">📋 複製</button></div>
    <div class="btns"><button class="danger" id="im-del" type="button">🗑 刪除</button></div>
    <div class="btns"><button id="im-x" type="button">取消</button></div>`);
  $('#im-x').onclick = () => closeSheet();
  $('#im-edit').onclick = () => { closeSheet(); editIns(i); };
  $('#im-copy').onclick = () => { const c = JSON.parse(JSON.stringify(i)); delete c.id; c.promo = Object.assign({}, c.promo, { logId: '' });
    closeSheet(); editIns(null, c); toast('複製好了，改完按「儲存」'); };
  $('#im-del').onclick = () => { if (!confirmDel('刪除保單（存入的點數紀錄也會一起拿掉），確定嗎？')) return;
    syncPointLog(['ins', i.id], 0, '', {}); db.ins = INS().filter(z => z !== i); save(); closeSheet(); renderMoney(); toast('已刪除'); };
}
function editIns(src, preset) {
  const isNew = !src;
  const v = JSON.parse(JSON.stringify(src || preset || { name: '', company: '', insured: '', premium: '', freq: 'month', riders: [], start: ymd(new Date()), promo: {}, note: '' }));
  v.promo = v.promo || {}; v.riders = v.riders || []; v.reb = v.reb || { pct: '', mode: 'before' };
  const read = () => {            // 把畫面上填的先收起來（新增附約時要重畫）
    if (!$('#i-name')) return;
    Object.assign(v, { name: $('#i-name').value.trim(), company: $('#i-co').value.trim(), insured: $('#i-who').value.trim(),
      premium: parseFloat($('#i-prem').value) || '', start: $('#i-start').value, note: $('#i-note').value.trim(), endDate: $('#i-end') ? $('#i-end').value : (v.endDate || '') });
    v.riders = [...$('#sheet').querySelectorAll('.rider')].map(r => ({ name: r.querySelector('.r-n').value.trim(), premium: parseFloat(r.querySelector('.r-p').value) || '' }));
    Object.assign(v.promo, { months: parseFloat($('#i-pm').value) || '', points: parseFloat($('#i-pp').value) || '', prog: $('#i-pg').value,
      weeks: parseFloat($('#i-pw').value) || '', text: $('#i-pt').value.trim() });
    if ($('#i-rpct')) v.reb.pct = parseFloat($('#i-rpct').value) || '';
  };
  const draw = () => {
    const pr = v.promo, due = pr.points && v.start && pr.months ? addMonths(v.start, +pr.months) : '';
    openSheet(`<div class="shead"><button class="txt" id="i-cancel">取消</button><b>${isNew ? (preset ? '複製保單' : '新增保單') : '修改保單'}</b><button class="txt strong" id="i-save">儲存</button></div>
      <div class="fsec">保單狀態</div>
      <div class="seg seg2" id="i-state"><button type="button" data-e="0" class="${v.ended ? '' : 'on'}">✅ 有效中</button><button type="button" data-e="1" class="${v.ended ? 'on' : ''}">⏹ 已結束</button></div>
      ${v.ended ? `<label>結束日期 <span class="opt-tag">可不填</span></label><input id="i-end" type="date" value="${v.endDate || ''}"><p class="hint">已結束的保單不算進每年保費合計，會放在保險頁最下面。</p>` : ''}
      <div class="fsec">基本資料</div>
      <label>保單名字</label><input id="i-name" value="${esc(v.name)}" placeholder="例如：醫療險、車險">
      <label>保險公司</label><input id="i-co" value="${esc(v.company)}" placeholder="例如：Bupa、NRMA">
      <label>被保險人</label><input id="i-who" list="i-whos" value="${esc(v.insured)}" placeholder="例如：${esc(nm('sarah'))}"><datalist id="i-whos"><option value="${esc(nm('ben'))}"><option value="${esc(nm('sarah'))}"><option value="${esc(nm('ben'))}、${esc(nm('sarah'))}"></datalist>
      <div class="fsec">保費</div>
      <div class="row2"><div><label>保費（A$）</label><input id="i-prem" type="number" inputmode="decimal" step="0.01" value="${v.premium}"></div>
        <div><label>開始日期</label><input id="i-start" type="date" value="${v.start || ''}"></div></div>
      <label>繳費方式</label><div class="seg seg4" id="i-freq">${FREQ.filter((f, n) => n < FREQ_SHOW || f[0] === v.freq).map(([k, n]) => `<button type="button" data-f="${k}" class="${v.freq === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="fsec">附約 <button class="txt strong" id="i-addr" type="button">＋ 新增附約</button></div>
      ${v.riders.map((r, n) => `<div class="rider"><input class="r-n" value="${esc(r.name)}" placeholder="附約名稱"><input class="r-p" type="number" inputmode="decimal" step="0.01" value="${r.premium}" placeholder="保費"><button type="button" class="r-x" data-n="${n}" aria-label="刪除附約">✕</button></div>`).join('')
        || '<p class="hint" style="margin-top:0">沒有附約就不用填。附約保費跟主約一樣的繳費方式。</p>'}
      <div class="ptotal"><span>每期保費合計（主約＋附約）</span><b id="i-total">${money(insPer(v))}</b></div>
      <div class="fsec">澳洲政府 Rebate</div>
      <div class="seg" id="i-rtier"><button type="button" data-p="" class="${v.reb.pct ? '' : 'on'}">不用</button>${REB_TIERS.map(([p, n]) => `<button type="button" data-p="${p}" class="${String(v.reb.pct) === p ? 'on' : ''}">${n}<br><small>${p}%</small></button>`).join('')}<button type="button" data-p="custom" class="${v.reb.pct && !REB_TIERS.some(t => t[0] === String(v.reb.pct)) ? 'on' : ''}">自己填</button></div>
      ${v.reb.pct !== '' || v.reb.custom ? `<div class="inl"><span>Rebate</span><input id="i-rpct" type="number" inputmode="decimal" step="0.001" value="${v.reb.pct}"><span>%</span></div>
      <label>上面填的保費是</label><div class="seg seg2" id="i-rmode"><button type="button" data-m="before" class="${v.reb.mode !== 'after' ? 'on' : ''}">還沒扣 Rebate（原價）</button><button type="button" data-m="after" class="${v.reb.mode === 'after' ? 'on' : ''}">已經扣好了</button></div>
      <div id="i-rbox">${rebBox(v)}</div>` : ''}
      <p class="hint">65 歲以下的 Rebate（2026/4/1～2027/3/31）：Base＝單身年收 $105,000 以下／家庭 $210,000 以下；Tier 1＝單身 $105,001～123,000／家庭 $210,001～246,000；Tier 2＝單身 $123,001～164,000／家庭 $246,001～328,000；再高就沒有。</p>
      <div class="fsec">保險活動</div>
      <div class="inl"><span>保滿</span><input id="i-pm" type="number" inputmode="decimal" value="${pr.months || ''}" placeholder="12"><span>個月，可得</span><input id="i-pp" type="number" inputmode="decimal" value="${pr.points || ''}" placeholder="點數"><span>點</span></div>
      <label>點數存到</label><select id="i-pg">${progOptions(pr.prog, PTS().length ? '先不選' : '（還沒有航空點數，先到「點數」頁新增）')}</select>
      <div class="inl"><span>前</span><input id="i-pw" type="number" inputmode="decimal" value="${pr.weeks || ''}" placeholder="0"><span>週免費</span></div>
      <label>活動說明</label><input id="i-pt" value="${esc(pr.text || '')}" placeholder="例如：新保單保滿一年送 10,000 Qantas 點">
      ${pr.points ? `<p class="hint">${due ? `預計 ${due} 可以拿到點數。` : ''}${pr.logId ? '✅ 點數已存入航空點數。' : ''}</p>
        ${pr.prog ? `<div class="btns"><button id="i-got" type="button">${pr.logId ? '取消「已存入」' : '✈️ 點數拿到了，存入航空點數'}</button></div>` : ''}` : ''}
      <div class="fsec">備註</div><textarea id="i-note" rows="3" placeholder="例如：理賠電話、保單號碼末幾碼">${esc(v.note || '')}</textarea>
      <p class="err" id="i-err"></p>
      ${isNew ? '' : '<div class="btns"><button class="danger" id="i-del">刪除這張保單</button></div>'}`);
    $('#i-freq').onclick = e => { const b = e.target.closest('button'); if (!b) return; v.freq = b.dataset.f;
      $('#i-freq').querySelectorAll('button').forEach(z => z.classList.toggle('on', z === b)); };
    $('#i-addr').onclick = () => { read(); v.riders.push({ name: '', premium: '' }); draw(); };
    $('#i-rtier').onclick = e => { const b = e.target.closest('button'); if (!b) return; read();
      if (b.dataset.p === 'custom') { v.reb.custom = 1; if (REB_TIERS.some(t => t[0] === String(v.reb.pct))) v.reb.pct = ''; }
      else { v.reb.custom = 0; v.reb.pct = b.dataset.p ? +b.dataset.p : ''; } draw(); };
    if ($('#i-rmode')) $('#i-rmode').onclick = e => { const b = e.target.closest('button'); if (!b) return; read(); v.reb.mode = b.dataset.m; draw(); };

    $('#i-state').onclick = e => { const b = e.target.closest('button'); if (!b) return; read(); v.ended = b.dataset.e === '1'; if (v.ended && !v.endDate) v.endDate = ymd(new Date()); draw(); };
    $('#sheet').oninput = e => { if (e.target.id === 'i-prem' || e.target.classList.contains('r-p')) { read(); $('#i-total').textContent = money(insPer(v)); }
      if (['i-prem', 'i-rpct'].includes(e.target.id) || e.target.classList.contains('r-p')) { read(); if ($('#i-rbox')) $('#i-rbox').innerHTML = rebBox(v); } };
    $('#sheet').querySelectorAll('.r-x').forEach(b => b.onclick = () => { read(); v.riders.splice(+b.dataset.n, 1); draw(); });
    ['#i-pm', '#i-pp', '#i-pg', '#i-start'].forEach(s => $(s).onchange = () => { read(); draw(); });
    $('#i-cancel').onclick = () => { closeSheet(); renderMoney(); };
    if ($('#i-got')) $('#i-got').onclick = () => { read(); v.promo.logId = v.promo.logId ? '' : 'pending'; draw(); };
    $('#i-save').onclick = () => {
      read();
      if (!v.name) return $('#i-err').textContent = '請寫保單名字';
      v.riders = v.riders.filter(r => r.name || r.premium); delete v.reb.custom; if (!v.reb.pct) v.reb = { pct: '', mode: v.reb.mode || 'before' };
      const ins = src || { id: uid() };
      Object.assign(ins, v);
      // 保險活動的點數：勾了「已存入」就在航空點數記一筆（改了點數或航空公司會跟著更新）
      ins.promo.logId = ins.promo.logId ? syncPointLog(['ins', ins.id], ins.promo.points, ins.promo.prog,
        { date: ins.start && ins.promo.months ? addMonths(ins.start, +ins.promo.months) : ymd(new Date()), src: 'ins', note: ins.promo.text || '' }) : syncPointLog(['ins', ins.id], 0, '', {});
      if (isNew) INS().push(ins);
      save(); closeSheet(); renderMoney(); toast('已儲存');
    };
    if (!isNew) $('#i-del').onclick = () => {
      if (!confirmDel('刪除保單（存入的點數紀錄也會一起拿掉），確定嗎？')) return;
      syncPointLog(['ins', src.id], 0, '', {}); db.ins = INS().filter(z => z !== src);
      save(); closeSheet(); renderMoney(); toast('已刪除');
    };
  };
  draw();
}

// ---------- 設定頁（v1.5）：帳戶（新增、匯入 CSV）、收入分類、支出分類（v2.1 改名＋小花） ----------
const FLOWERS = (n = 7, h = 34) => `<svg class="flowers" viewBox="0 0 ${n * 30} ${h}" preserveAspectRatio="xMidYMax meet" aria-hidden="true">${Array.from({ length: n }, (_, i) => {
  const x = 15 + i * 30, c = ['#F6B6C8', '#FBD98A', '#C9B6EA', '#F8F0E3', '#F7A8A0', '#B9DDF2'][i % 6], t = 6 + (i * 7) % 10;
  return `<g class="sway" style="animation-delay:${-i * .37}s;transform-origin:${x}px ${h}px"><path d="M${x} ${h} Q${x - 2} ${h - 10} ${x} ${t + 6}" stroke="#7DB476" stroke-width="1.6" fill="none"/>
    <ellipse cx="${x - 4}" cy="${h - 8}" rx="3.5" ry="1.6" fill="#8CC383" transform="rotate(-30 ${x - 4} ${h - 8})"/>
    ${[0, 72, 144, 216, 288].map(a => `<ellipse cx="${x}" cy="${t}" rx="2.6" ry="4.2" fill="${c}" transform="rotate(${a} ${x} ${t + 4}) translate(0 0)"/>`).join('')}<circle cx="${x}" cy="${t + 4}" r="2.2" fill="#F2C14E"/></g>`; }).join('')}</svg>`;
const CAT_ICONS = ['🍴', '☕', '🛒', '🏠', '🚗', '⛽', '🚌', '✈️', '🎮', '🎬', '🏋️', '➕', '💊', '📶', '📱', '🎁', '🛍️', '👗', '💼', '🐱', '🐶', '👶', '📚', '💡', '💰', '🎉', '↩️', '💳', '🏦', '📦', '🏷️'];
const CAT_COLORS = ['#F6E3D6', '#DDE6F5', '#E7E0F5', '#F5DDE5', '#F4EED8', '#DFEEDD', '#F1E0DC', '#F7E7D3', '#E2E8EE', '#E9E9E6', '#DCEBDA'];
const LOCKED = ['other', 'other_in', 'rebate'];          // 系統會用到，不能刪（可以改名）
function renderSet() {
  const n = kind => catsOf(kind).length;
  $('#money-set').innerHTML = `
    ${typeof openSync === 'function' ? `<div class="sec">帳號同步</div>
    <div class="list"><button class="lrow" id="set-sync"><span class="ci" style="background:#DDE6F5">☁️</span><span class="lv big">${syOn() ? '已登入' : '登入帳號'}<small>${syStatus()}</small></span><span class="chev">›</span></button>
      <button class="lrow" id="set-auto"><span class="ci" style="background:#FFF0C9">⚡</span><span class="lv big">Apple Pay 自動記帳<small>${(() => { try { return localStorage.getItem(BK.app + '-autotoken') ? '這支手機已經設定通行碼' : '付款時自動記一筆（要設定捷徑）'; } catch (e) { return ''; } })()}</small></span><span class="chev">›</span></button></div>` : ''}
    <div class="sec">帳戶</div>
    <div class="list"><button class="lrow" id="set-acct"><span class="ci">➕</span><span class="lv big">資產<small>銀行、現金</small></span><span class="chev">›</span></button>
      <button class="lrow" id="set-asset"><span class="ci">🏦</span><span class="lv big">負債<small>信用卡、房貸、車貸、信貸（可以連房子、車子一起記）</small></span><span class="chev">›</span></button>
      <button class="lrow" id="set-oasset"><span class="ci">📈</span><span class="lv big">其他資產<small>股票、基金、其他資產</small></span><span class="chev">›</span></button></div>
    <div class="sec">專案・預算・借還款</div>
    <div class="list"><button class="lrow" id="set-proj"><span class="ci">📁</span><span class="lv big">專案與預算<small>${BUDS().length} 個預算・${PROJS().filter(p => p.id !== PROJ_DAILY && !p.done).length} 個專案・可以分配預算</small></span><span class="chev">›</span></button>
      <button class="lrow" id="set-plan"><span class="ci">🌟</span><span class="lv big">儲蓄計劃<small>夢想儲蓄、緊急備用金</small></span><span class="chev">›</span></button>
      <button class="lrow" id="set-debt"><span class="ci">🤝</span><span class="lv big">應收／應付<small>${(() => { const d = debtTotals(); return d.recv || d.pay ? `別人欠我 ${money(d.recv)}・我欠別人 ${money(d.pay)}` : '代墊、分帳、借錢'; })()}</small></span><span class="chev">›</span></button></div>
    <div class="sec sec-fl"><span>🌼 分類</span>${FLOWERS(5, 26)}</div>
    <div class="list"><button class="lrow" id="set-inc"><span class="ci" style="background:#DCEBDA">💰</span><span class="lv big">收入分類<small>${n('income')} 個</small></span><span class="chev">›</span></button>
      <button class="lrow" id="set-exp"><span class="ci" style="background:#F6E3D6">🍴</span><span class="lv big">支出分類<small>${n('expense')} 個</small></span><span class="chev">›</span></button></div>
    <div class="sec">小島</div>
    <div class="list"><button class="lrow" id="set-isle"><span class="ci" style="background:#DFEEDD">🏝️</span><span class="lv big">動態小島<small>${isleText()}</small></span><span class="chev">›</span></button></div>
    <div class="sec">其他</div>
    <div class="list"><button class="lrow" id="set-shop"><span class="ci">🏪</span><span class="lv big">商店<small>${SHOPS().length} 家・記錄時可以選</small></span><span class="chev">›</span></button>
      <button class="lrow" id="set-font"><span class="ci" style="background:#EDE7F6">🔤</span><span class="lv big">字體<small>${fontOf() === 'jason' ? '清松手寫體' : '甜圓體'}・只改這支手機</small></span><span class="chev">›</span></button>
      <button class="lrow" id="set-me"><span class="ci">👥</span><span class="lv big">人物設定<small>${getMe() ? '這支手機是 ' + esc(nm(getMe())) + '・' : ''}${peopleName()}・名字、造型</small></span><span class="chev">›</span></button>
      <button class="lrow" id="set-bkout"><span class="ci">📤</span><span class="lv big">匯出<small>備份檔・${bkGet(BK.app + '-lastbackup') ? '上次匯出：' + bkDate(bkGet(BK.app + '-lastbackup')) : '還沒匯出過・換手機前一定要做'}</small></span><span class="chev">›</span></button>
      <button class="lrow" id="set-bkin"><span class="ci">📥</span><span class="lv big">匯入<small>備份檔、從其他記帳 App 匯入 CSV</small></span><span class="chev">›</span></button>
      <button class="lrow" id="set-ai"><span class="ci">📷</span><span class="lv big">收據 AI（Gemini）<small>${aiKey() ? '已設定金鑰' : RCPT_MODE === 'qr' ? '電子發票用 QR 就好；國外收據才需要' : '還沒設定・拍收據自動拆分類要用'}</small></span><span class="chev">›</span></button>
      <button class="lrow" id="set-guide"><span class="ci" style="background:#FFE3EA">🐷</span><span class="lv big">新手使用說明<small>第一次用看這裡・一步一步教你</small></span><span class="chev">›</span></button></div>
    <p class="tray-hint">卡號只要記末四碼就好，不要輸入完整卡號或密碼。${typeof syOn === 'function' && syOn() ? '資料會自動同步到帳號。' : '資料只存在這支手機。'}</p>`;
  $('#set-acct').onclick = () => editAccount(null, null, { name: '', type: 'bank', last4: '', statementDay: '', payDay: '', payMode: 'free', freeDays: '', plans: [], bal: '', only: ['bank', 'cash'] });   // v3.36b 資產＝銀行、現金
  if ($('#set-sync')) $('#set-sync').onclick = () => openSync(() => { closeSheet(); renderSet(); });   // v3.13
  if ($('#set-auto')) $('#set-auto').onclick = () => openAuto(() => { closeSheet(); renderSet(); });   // v3.14
  $('#set-asset').onclick = () => openAssets(() => { closeSheet(); renderSet(); }, 'debt');
  $('#set-oasset').onclick = () => openAssets(() => { closeSheet(); renderSet(); }, 'other');
  $('#set-plan').onclick = () => openPlan(() => { closeSheet(); renderSet(); });
  $('#set-bkout').onclick = () => openBackup(() => { closeSheet(); renderSet(); }, 'out');   // 2026-12-04 匯出、匯入分成兩行
  $('#set-bkin').onclick = () => openBackup(() => { closeSheet(); renderSet(); }, 'in');
  $('#set-shop').onclick = () => manageStores();
  $('#set-font').onclick = () => pickFont(() => { closeSheet(); renderSet(); });   // v3.36 Sarah：選字體
  $('#set-guide').onclick = () => { location.href = 'guide.html'; };   // 2026-12-04 Sarah：新手使用說明放在 設定 › 其他
  $('#set-isle').onclick = () => pickIsle(() => { closeSheet(); renderSet(); });
  $('#set-proj').onclick = () => manageProjects(() => { closeSheet(); renderSet(); });
  $('#set-debt').onclick = () => openDebts(() => { closeSheet(); renderSet(); });
  $('#set-ai').onclick = () => editAI(() => { closeSheet(); renderSet(); });
  $('#set-me').onclick = () => askMe(() => { closeSheet(); renderSet(); });
  $('#set-exp').onclick = () => manageCats('expense');
  $('#set-inc').onclick = () => manageCats('income');
}
function manageCats(kind) {
  const used = k => db.expenses.filter(x => x.cat === k).length;
  const list = catsOf(kind);
  openSheet(`<div class="shead"><button class="txt" id="m-close">完成</button><b>${kind === 'income' ? '收入' : '支出'}分類</b><button class="txt strong" id="m-add">＋ 新增</button></div>
    <div class="flower-strip">${FLOWERS(9, 36)}</div>
    <div class="list">${list.map((c, n) => `<div class="lrow catm"><button class="cm-main" data-k="${c.k}">${catIcon(c.k)}<span class="lv big">${esc(c.name)}<small>${c.subs.length ? c.subs.length + ' 個子項目・' : ''}${used(c.k)} 筆${bizOn && c.biz ? '・💼 公司' : ''}</small></span></button>
      <span class="cm-grip" aria-hidden="true">≡</span></div>`).join('')}</div>
    <p class="hint">🌷 點分類可以改名字、圖示、顏色、子項目。<b>久按一下再上下拖</b>可以排順序（記錄時照這個順序）。</p>`);
  $('#m-close').onclick = () => { closeSheet(); renderMoney(); };
  $('#m-add').onclick = () => editCat(kind, null);
  let justDragged = 0;
  $('#sheet').querySelectorAll('.cm-main').forEach(b => b.onclick = () => { if (Date.now() < justDragged) return; editCat(kind, catInfo(b.dataset.k)); });
  // 久按 0.4 秒 → 浮起來 → 上下拖 → 放開存順序（跟行事曆久按移動行程一樣的手勢）
  const box = $('#sheet .list'); let pend = null, drag = null;
  const xy = e => e.touches ? e.touches[0] : e;
  const start = e => { const row = e.target.closest('.catm'); if (!row) return; const p = xy(e);
    pend = { row, x: p.clientX, y: p.clientY, t: setTimeout(() => { drag = { row }; row.classList.add('lift'); box.classList.add('dragging'); if (navigator.vibrate) navigator.vibrate(10); }, 400) }; };
  const move = e => { if (!pend) return; const p = xy(e);
    if (!drag) { if (Math.hypot(p.clientX - pend.x, p.clientY - pend.y) > 8) { clearTimeout(pend.t); pend = null; } return; }
    e.preventDefault();
    const rows = [...box.querySelectorAll('.catm')], t = rows.find(r => { if (r === drag.row) return false; const b = r.getBoundingClientRect(); return p.clientY > b.top && p.clientY < b.bottom; });
    if (t) { const b = t.getBoundingClientRect(); box.insertBefore(drag.row, p.clientY < b.top + b.height / 2 ? t : t.nextSibling); } };
  const end = () => { if (!pend) return; clearTimeout(pend.t); pend = null; if (!drag) return;
    drag.row.classList.remove('lift'); box.classList.remove('dragging'); drag = null; justDragged = Date.now() + 400;
    const keys = [...box.querySelectorAll('.cm-main')].map(b => b.dataset.k); let i = 0;
    db.cats = db.cats.map(c => c.kind === kind ? catInfo(keys[i++]) : c); save(); toast('已排好順序'); };
  box.addEventListener('touchstart', start, { passive: true }); box.addEventListener('touchmove', move, { passive: false }); box.addEventListener('touchend', end); box.addEventListener('touchcancel', end);
  box.addEventListener('mousedown', start); window.addEventListener('mousemove', move); window.addEventListener('mouseup', end);
  box.addEventListener('contextmenu', e => e.preventDefault());
}
function editCat(kind, c) {
  const isNew = !c;
  const v = c ? { name: c.name, icon: c.icon, color: c.color, biz: !!c.biz, subs: c.subs.map(s => ({ ...s })) } : { name: '', icon: '🏷️', color: CAT_COLORS[0], biz: false, subs: [] };
  const read = () => { if (!$('#c-name')) return; v.name = $('#c-name').value.trim(); if ($('#c-biz')) v.biz = $('#c-biz').checked;
    const ic = $('#c-icon').value.trim(); if (ic) v.icon = [...ic].slice(0, 2).join('');
    v.subs = [...$('#sheet').querySelectorAll('.subr input')].map(i => ({ k: i.dataset.k || uid(), name: i.value.trim() })); };
  const draw = () => {
    openSheet(`<div class="shead"><button class="txt" id="c-cancel">取消</button><b>${isNew ? '新增' : '修改'}${kind === 'income' ? '收入' : '支出'}分類</b><button class="txt strong" id="c-save">儲存</button></div>
      <div class="catprev"><span class="ci big" style="background:${v.color}">${v.icon}</span><b>${esc(v.name) || '（名稱）'}</b></div>
      <label>名稱</label><input id="c-name" value="${esc(v.name)}" placeholder="例如：寵物">
      <label>圖示（點一個，或在右邊貼任何表情符號）</label>
      <div class="icongrid">${CAT_ICONS.map(i => `<button type="button" class="${i === v.icon ? 'on' : ''}">${i}</button>`).join('')}<input id="c-icon" class="iconin" value="" placeholder="貼上"></div>
      <label>顏色</label><div class="colors">${CAT_COLORS.map(col => `<button type="button" data-c="${col}" class="${col === v.color ? 'on' : ''}" style="background:${col}"></button>`).join('')}</div>
      ${bizOn ? `<label class="check"><input type="checkbox" id="c-biz"${v.biz ? ' checked' : ''}> 💼 公司的分類（統計時算在公司，不算家裡）</label>` : ''}
      <div class="fsec">子項目 <button class="txt strong" id="c-addsub" type="button">＋ 新增子項目</button></div>
      ${v.subs.map((s, n) => `<div class="rider subr"><input data-k="${s.k}" value="${esc(s.name)}" placeholder="子項目名稱"><span></span><button type="button" class="r-x" data-n="${n}" aria-label="刪除">✕</button></div>`).join('')
        || '<p class="hint" style="margin-top:0">沒有子項目也可以。</p>'}
      <p class="err" id="c-err"></p>
      ${isNew || LOCKED.includes(c.k) ? '' : `<div class="btns"><button class="danger" id="c-del">刪除這個分類</button></div><p class="hint">刪除後，用這個分類記的 ${db.expenses.filter(x => x.cat === c.k).length} 筆會改成「${kind === 'income' ? '其他收入' : '其他'}」。</p>`}`);
    $('#sheet .icongrid').onclick = e => { const b = e.target.closest('button'); if (!b) return; read(); v.icon = b.textContent; draw(); };
    $('#sheet .colors').onclick = e => { const b = e.target.closest('button'); if (!b) return; read(); v.color = b.dataset.c; draw(); };
    $('#c-addsub').onclick = () => { read(); v.subs.push({ k: uid(), name: '' }); draw(); const ins = $('#sheet').querySelectorAll('.subr input'); ins[ins.length - 1].focus(); };
    $('#sheet').querySelectorAll('.subr .r-x').forEach(b => b.onclick = () => { read(); v.subs.splice(+b.dataset.n, 1); draw(); });
    $('#c-cancel').onclick = () => manageCats(kind);
    $('#c-save').onclick = () => {
      read(); if (!v.name) return $('#c-err').textContent = '請寫名稱';
      if (catsOf(kind).some(z => z.name === v.name && z !== c)) return $('#c-err').textContent = '已經有同名的分類';
      const subs = v.subs.filter(s => s.name);
      if (isNew) db.cats.push({ k: 'c_' + uid(), kind, name: v.name, icon: v.icon, color: v.color, subs, biz: v.biz });
      else {
        const gone = c.subs.filter(s => !subs.some(z => z.k === s.k)).map(s => s.k);       // 刪掉的子項目：那幾筆只留大分類
        db.expenses.forEach(x => { if (x.cat === c.k && gone.includes(x.sub)) x.sub = ''; });
        Object.assign(c, { name: v.name, icon: v.icon, color: v.color, subs, biz: v.biz });
      }
      save(); toast('已儲存'); manageCats(kind);
    };
    if ($('#c-del')) $('#c-del').onclick = () => {
      if (!confirmDel('確定刪除這個分類嗎？')) return;
      const to = kind === 'income' ? 'other_in' : 'other';
      db.expenses.forEach(x => { if (x.cat === c.k) { x.cat = to; x.sub = ''; } });
      db.cats = db.cats.filter(z => z !== c); save(); toast('已刪除'); manageCats(kind);
    };
  };
  draw();
}

// ---------- 超市活動（v1.6）：每週都要花滿／期間累積花滿／買指定商品 → 得點數；從記帳紀錄自動算進度 ----------
//  db.promos：[{ id, title, store, kind: weekly|total|item, start, weeks, target, points, prog, kw, cat, sub, items, done, logId, note }]
const STORES = ['Woolworths', 'Coles', 'ALDI', 'IGA', 'Costco'];
const PROMOS = () => db.promos || (db.promos = []);
const PKIND = { weekly: '每週都要花滿', total: '期間內累積花滿', item: '買指定商品' };
const daysBetween = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 864e5);
const md = s => { const d = parseYmd(s); return `${d.getMonth() + 1}/${d.getDate()}`; };
function promoMatch(pr, x) {                       // 這筆消費算不算這個活動的？
  if (txType(x) !== 'expense') return false;
  const text = ((x.merchant || '') + ' ' + (x.note || '')).toLowerCase();
  const kws = (pr.kw || '').split(/[,，、]/).map(k => k.trim().toLowerCase()).filter(Boolean);
  if (kws.some(k => text.includes(k))) return true;
  return !!pr.cat && x.cat === pr.cat && (!pr.sub || x.sub === pr.sub);
}
function promoStatus(pr) {
  const today = ymd(new Date()), weeks = Math.max(1, +pr.weeks || 1), end = addDays(pr.start, weeks * 7 - 1);
  const spentIn = (s, e) => { const rows = db.expenses.filter(x => x.date >= s && x.date <= e && promoMatch(pr, x)); return { rows, sum: rows.reduce((t, x) => t + x.amount, 0) }; };
  if (pr.kind === 'item') return { end, done: !!pr.done, failed: !pr.done && today > end, weeksInfo: [] };
  if (pr.kind === 'total') {
    const { rows, sum } = spentIn(pr.start, end), left = Math.max(0, (pr.target || 0) - sum);
    return { end, rows, sum, left, done: left <= 0 && sum > 0, failed: left > 0 && today > end, daysLeft: daysBetween(today, end) + 1 };
  }
  const weeksInfo = [];
  for (let w = 0; w < weeks; w++) {
    const s = addDays(pr.start, w * 7), e = addDays(s, 6), { rows, sum } = spentIn(s, e), left = Math.max(0, (pr.target || 0) - sum);
    const state = left <= 0 && sum > 0 ? 'done' : today > e ? 'fail' : today >= s ? 'now' : 'later';
    weeksInfo.push({ n: w + 1, s, e, rows, sum, left, state, daysLeft: daysBetween(today, e) + 1 });
  }
  return { end, weeksInfo, done: weeksInfo.every(w => w.state === 'done'), failed: weeksInfo.some(w => w.state === 'fail') };
}
function ring(pct, size = 54) {
  const r = size / 2 - 5, c = 2 * Math.PI * r;
  return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#E4E8E2" stroke-width="7"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#6E9478" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(c * Math.min(1, pct)).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg>`;
}
function promoBody(pr, st, detail) {
  if (pr.kind === 'item') return `<div class="pr-item">${pr.items ? `<p>要買：${esc(pr.items)}</p>` : ''}<p class="hint" style="margin:0">${md(pr.start)}–${md(st.end)}</p>
    <button class="pill2 pr-check" data-done="${pr.id}">${pr.done ? '✅ 已經買了' : '⬜ 買了就點這裡'}</button></div>`;
  if (pr.kind === 'total') return `<div class="pr-now">${ring(pr.target ? st.sum / pr.target : 0)}<div><b>${st.done ? '達成了！' : st.failed ? '沒有達成' : money(st.left)}</b>
    <small>${st.done || st.failed ? `共花 ${money(st.sum)}` : `還差多少（已花 ${money(st.sum)}／${money(pr.target)}）・剩 ${st.daysLeft} 天`}</small></div></div>
    ${detail ? rowsList(st.rows) : ''}`;
  return st.weeksInfo.map(w => {
    const icon = w.state === 'done' ? '<span class="wk ok">✓</span>' : w.state === 'fail' ? '<span class="wk no">✕</span>' : w.state === 'now' ? '<span class="wk wk-now"></span>' : '<span class="wk"></span>';
    const right = w.state === 'done' ? `完成・花 ${money(w.sum)}` : w.state === 'fail' ? `沒達成・花 ${money(w.sum)}` : w.state === 'now' ? `剩 ${w.daysLeft} 天` : `${md(w.s)} 開始`;
    const now = w.state === 'now' ? `<div class="pr-now">${ring(pr.target ? w.sum / pr.target : 0)}<div><b>${money(w.left)}</b><small>還差多少（已花 ${money(w.sum)}／${money(pr.target)}）</small></div></div>` : '';
    return `<div class="wkrow">${icon}<span>第 ${w.n} 週 <small>${md(w.s)}–${md(w.e)}</small></span><em>${right}</em></div>${now}${detail && w.rows.length ? rowsList(w.rows) : ''}`;
  }).join('');
}
const rowsList = rows => rows.length ? `<div class="pr-rows">${rows.map(x => `<div><span>${md(x.date)} ${esc(x.merchant || subName(x.cat, x.sub) || catInfo(x.cat).name)}</span><b>${money(x.amount)}</b></div>`).join('')}</div>` : '';
function promoCard(pr, detail) {
  const st = promoStatus(pr);
  const badge = st.done ? '<em class="tag ok">已達成</em>' : st.failed ? '<em class="tag no">沒達成</em>' : '<em class="tag">進行中</em>';
  const reward = st.done && pr.points ? (pr.logId ? `<p class="hint">✅ ${num1(pr.points)} 點已存入 ${esc((progOf(pr.prog) || {}).airline || '')}</p>`
    : `<button class="txt strong pr-save" data-save="${pr.id}">✈️ 把 ${num1(pr.points)} 點存入${progOf(pr.prog) ? ' ' + esc(progOf(pr.prog).airline) : '點數帳戶'}</button>`) : '';
  return `<div class="pcard prc" data-promo="${pr.id}"><span class="pc-top"><span class="pc-ic">🛒</span><span class="pc-n">${esc(pr.title || '超市活動')}<small>${esc(pr.store || '')}・${PKIND[pr.kind]}${pr.kind !== 'item' ? ' ' + money(pr.target || 0) : ''}${pr.points ? `・得 ${num1(pr.points)} 點` : ''}</small></span>${badge}</span>
    ${promoBody(pr, st, detail)}${reward}</div>`;
}
function renderPromos(seg) {
  const today = ymd(new Date());
  const list = PROMOS().slice().sort((a, b) => a.start < b.start ? 1 : -1);
  const active = list.filter(pr => { const st = promoStatus(pr); return !st.done && !st.failed && today <= st.end; });
  const past = list.filter(pr => !active.includes(pr));
  let h = seg + (list.length ? '' : `<div class="card"><p class="empty" style="margin:0">像「連續 4 週每週在 Woolworths 花滿 $120 送 10,000 點」這種活動，按右上角「＋ 新增活動」記下來。<br>
    App 會從你的記帳紀錄（商家名稱或分類）自動算每週花了多少、還差多少。</p></div>`);
  if (active.length) h += `<div class="sec">進行中</div>` + active.map(pr => promoCard(pr)).join('');
  if (past.length) h += `<div class="sec">已結束</div>` + past.map(pr => promoCard(pr)).join('');
  $('#money-pts').innerHTML = h;
  bindPromoButtons($('#money-pts'), () => renderPts());
  $('#money-pts').querySelectorAll('.prc').forEach(b => b.onclick = e => { if (e.target.closest('button')) return; openPromo(PROMOS().find(z => z.id === b.dataset.promo)); });
}
function bindPromoButtons(root, redraw) {
  root.querySelectorAll('[data-done]').forEach(b => b.onclick = () => { const pr = PROMOS().find(z => z.id === b.dataset.done); pr.done = !pr.done; save(); redraw(); });
  root.querySelectorAll('[data-save]').forEach(b => b.onclick = () => {
    const pr = PROMOS().find(z => z.id === b.dataset.save);
    const go = p => { pr.prog = p.id; pr.logId = syncPointLog(['promo', pr.id], pr.points, p.id, { date: ymd(new Date()), src: 'promo', note: pr.title }); save(); toast('已存入點數'); closeSheet(); renderMoney(); };
    if (progOf(pr.prog)) go(progOf(pr.prog)); else if (PTS().length === 1) go(PTS()[0]); else if (PTS().length) pickProg(go);
    else toast('先在「點數」新增一個點數帳戶（例如 Everyday Rewards）');
  });
}
function openPromo(pr) {
  openSheet(`<div class="shead"><button class="txt" id="o-close">關閉</button><b>${esc(pr.title || '超市活動')}</b><button class="txt strong" id="o-edit">編輯</button></div>
    ${promoCard(pr, true)}
    <p class="hint">算進來的消費：${pr.kw ? `商家或備註有「${esc(pr.kw)}」` : ''}${pr.kw && pr.cat ? '，或' : ''}${pr.cat ? `分類是「${esc(catInfo(pr.cat).name)}${pr.sub ? '›' + esc(subName(pr.cat, pr.sub)) : ''}」` : ''}${!pr.kw && !pr.cat ? '（還沒設定比對方式）' : ''}。記帳時商家寫對，就會自動算進來。</p>
    ${pr.note ? `<p class="hint">備註：${esc(pr.note)}</p>` : ''}`);
  $('#o-close').onclick = () => { closeSheet(); renderMoney(); };
  $('#o-edit').onclick = () => editPromo(pr);
  bindPromoButtons($('#sheet'), () => openPromo(pr));
}
function editPromo(src) {
  const isNew = !src;
  const v = Object.assign({ title: '', store: 'Woolworths', kind: 'weekly', start: ymd(new Date()), weeks: 4, target: '', points: '', prog: '', kw: 'Woolworths, Woolies', cat: '', sub: '', items: '', note: '' }, src || {});
  const read = () => { if (!$('#r-title')) return;
    Object.assign(v, { title: $('#r-title').value.trim(), store: $('#r-store').value.trim(), start: $('#r-start').value || v.start, weeks: parseFloat($('#r-weeks').value) || 1,
      target: parseFloat(($('#r-target') || {}).value) || '', points: parseFloat($('#r-points').value) || '', prog: $('#r-prog').value,
      kw: ($('#r-kw') || {}).value === undefined ? v.kw : $('#r-kw').value.trim(), items: ($('#r-items') || {}).value === undefined ? v.items : $('#r-items').value.trim(), note: $('#r-note').value.trim() });
    if ($('#r-cat')) { const [c, sb] = $('#r-cat').value.split('|'); v.cat = c || ''; v.sub = sb || ''; } };
  const catOpts = () => `<option value="">不用分類比對</option>` + catsOf('expense').map(c => `<option value="${c.k}|"${v.cat === c.k && !v.sub ? ' selected' : ''}>${esc(c.icon + ' ' + c.name)}</option>` +
    c.subs.map(sb => `<option value="${c.k}|${sb.k}"${v.cat === c.k && v.sub === sb.k ? ' selected' : ''}>　${esc(c.name)} › ${esc(sb.name)}</option>`).join('')).join('');
  const draw = () => {
    openSheet(`<div class="shead"><button class="txt" id="r-cancel">取消</button><b>${isNew ? '新增超市活動' : '修改活動'}</b><button class="txt strong" id="r-save">儲存</button></div>
      <label>活動名稱</label><input id="r-title" value="${esc(v.title)}" placeholder="例如：Boosted 4 週拿 10,000 點">
      <label>超市</label><input id="r-store" list="r-stores" value="${esc(v.store)}"><datalist id="r-stores">${STORES.map(x => `<option value="${x}">`).join('')}</datalist>
      <label>活動類型</label><div class="seg seg3" id="r-kind">${Object.entries(PKIND).map(([k, n]) => `<button type="button" data-k="${k}" class="${v.kind === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="row2"><div><label>開始日期</label><input id="r-start" type="date" value="${v.start}"></div><div><label>活動幾週</label><input id="r-weeks" type="number" inputmode="numeric" min="1" value="${v.weeks}"></div></div>
      ${v.kind === 'item' ? `<label>要買的商品</label><input id="r-items" value="${esc(v.items)}" placeholder="例如：任 2 件 Cadbury 巧克力">`
        : `<label>${v.kind === 'weekly' ? '每週要花滿（A$）' : '期間內總共要花滿（A$）'}</label><input id="r-target" type="number" inputmode="decimal" step="0.01" value="${v.target}" placeholder="120">`}
      <div class="row2"><div><label>可得點數</label><input id="r-points" type="number" inputmode="numeric" value="${v.points}" placeholder="10000"></div>
        <div><label>點數存到</label><select id="r-prog">${progOptions(v.prog, '先不選')}</select></div></div>
      ${v.kind === 'item' ? '' : `<div class="fsec">從記帳紀錄抓哪些消費</div>
        <label>商家或備註包含（用逗號分開）</label><input id="r-kw" value="${esc(v.kw)}" placeholder="Woolworths, Woolies">
        <label>或是這個分類</label><select id="r-cat">${catOpts()}</select>
        <p class="hint">兩個條件有一個符合就算。例如記帳時商家寫「Woolworths」，或分類選「家用 › 超市」。</p>`}
      <label>備註</label><input id="r-note" value="${esc(v.note)}" placeholder="例如：要先在 App 按 Boost">
      <p class="err" id="r-err"></p>${isNew ? '' : '<div class="btns"><button class="danger" id="r-del">刪除這個活動</button></div>'}`);
    $('#r-kind').onclick = e => { const b = e.target.closest('button'); if (!b) return; read(); v.kind = b.dataset.k; draw(); };
    $('#r-store').onchange = () => { const old = v.store; read(); if (!v.kw || v.kw.toLowerCase().startsWith((old || '').toLowerCase())) { v.kw = v.store + (v.store === 'Woolworths' ? ', Woolies' : ''); draw(); } };
    $('#r-cancel').onclick = () => isNew ? (closeSheet(), renderMoney()) : openPromo(src);
    $('#r-save').onclick = () => {
      read();
      if (v.kind !== 'item' && !(v.target > 0)) return $('#r-err').textContent = '請填要花滿多少錢';
      if (v.kind !== 'item' && !v.kw && !v.cat) return $('#r-err').textContent = '請設定要抓哪些消費（商家關鍵字或分類）';
      const pr = src || { id: uid(), done: false, logId: '' };
      Object.assign(pr, v, { title: v.title || `${v.store} ${PKIND[v.kind]}` });
      if (pr.logId) pr.logId = syncPointLog(['promo', pr.id], pr.points, pr.prog, { date: ymd(new Date()), src: 'promo', note: pr.title });
      if (isNew) PROMOS().push(pr);
      save(); toast('已儲存'); isNew ? (closeSheet(), renderMoney()) : openPromo(pr);
    };
    if (!isNew) $('#r-del').onclick = () => { if (!confirmDel('刪除活動（存入的點數紀錄也會拿掉），確定嗎？')) return;
      syncPointLog(['promo', src.id], 0, '', {}); db.promos = PROMOS().filter(z => z !== src); save(); closeSheet(); renderMoney(); toast('已刪除'); };
  };
  draw();
}

// ====================================================================
// v2.4：誰記的、這支手機是誰的、商店（v2.2 的 app.js 已經在用，這裡補上）
//  每筆記帳 x.by：ben | sarah | import | shortcut（之後 iPhone 捷徑記帳寫入時要帶 by:'shortcut'）
//  「這支手機是誰的」存在 localStorage our-wallet-me（只在這支手機，不同步）
//  db.stores：[{ id, name }]
// ====================================================================
// 朋友版：兩個人的名字存在 db.names（ben／sarah 只是內部代號）
const defName = k => isSolo() ? '我' : (k === 'ben' ? '第一位' : '第二位');
const NAME_DEF = { get ben() { return defName('ben'); }, get sarah() { return defName('sarah'); } };
const nm = k => { const v = db.names && db.names[k]; return v && v !== '男生' && v !== '女生' ? v : NAME_DEF[k]; };   // 舊版預設的「男生／女生」不顯示
const slots = () => isSolo() ? ['ben'] : ['ben', 'sarah'];
const peopleName = () => isSolo() ? '只有我' : '兩個人';
function pickPeople(back) {
  const opts = [[false, '兩個人', ['ben', 'sarah']], [true, '只有我', ['ben']]];
  openSheet(`<div class="shead"><button class="txt" id="pp-back">‹ 返回</button><b>誰在用這個錢包？</b><span></span></div>
    <div class="list">${opts.map(([solo, n, ks], i) => `<button class="lrow" data-pp="${i}"><span class="lv big">${n}</span>${isSolo() === solo ? '<span class="check">✓</span>' : ''}</button>`).join('')}</div>
    <div class="card"><b>想要怎麼稱呼你？</b>${slots().map(k => { const v = (db.names || {})[k]; return `<label>${isSolo() ? '你的名字' : k === 'ben' ? '第一位' : '第二位'}</label><input id="pp-n-${k}" value="${esc(v && v !== '男生' && v !== '女生' ? v : '')}" placeholder="例如：${k === 'ben' ? 'Ben' : 'Sarah'}">`; }).join('')}
      <div class="btns"><button id="pp-save">儲存名字</button></div></div>
    <p class="hint">之後可以在 設定 › 其他 › 人物設定 改。改了不會影響記過的帳。</p>`);
  $('#pp-back').onclick = back;
  $('#pp-save').onclick = () => { db.names = db.names || {}; slots().forEach(k => { db.names[k] = $('#pp-n-' + k).value.trim(); }); save(); renderMoney(); toast('名字存好了'); };
  $('#sheet').querySelectorAll('[data-pp]').forEach(b => b.onclick = () => {
    db.solo = opts[+b.dataset.pp][0]; if (db.solo && getMe() === 'sarah') setMe('ben');
    save(); renderMoney(); toast('改好了'); pickPeople(back);
  });
}
const BY_NAME = { import: 'CSV 匯入', shortcut: '捷徑記帳' };
Object.defineProperty(BY_NAME, 'ben', { get: () => nm('ben') + ' 記', enumerable: true });
Object.defineProperty(BY_NAME, 'sarah', { get: () => nm('sarah') + ' 記', enumerable: true });
const ME_KEY = 'our-wallet-me';
function getMe() { try { const v = localStorage.getItem(ME_KEY); return v === 'ben' || v === 'sarah' ? v : ''; } catch (e) { return ''; } }
function setMe(v) { try { localStorage.setItem(ME_KEY, v); } catch (e) { } }
function byOf(x) { if (!x) return ''; if (BY_NAME[x.by]) return x.by; return x.src ? 'import' : ''; }
function byTag(x) { const k = byOf(x); return (x && x.auto ? '<em class="bytag by-auto">⚡待確認</em>' : '') + (k ? `<em class="bytag by-${k}">${BY_NAME[k] || ''}</em>` : ''); }
// v3.14 防重複：前後一天、同金額，而且是「自動記的」或「另一個人記的（店名對得上）」
function findDup(d) {
  const me = getMe(), gap = (a, b) => Math.abs((Date.parse(a) - Date.parse(b)) / 864e5);
  const shop = (a, b) => { a = String(a || '').toLowerCase().trim(); b = String(b || '').toLowerCase().trim(); if (!a || !b) return true; const w = s => s.split(/\s+/)[0]; return a.includes(w(b)) || b.includes(w(a)); };
  return db.expenses.find(z => z.type === 'expense' && Math.abs((+z.amount || 0) - d.amount) < 0.005 && gap(z.date, d.date) <= 1 && (z.auto || (z.by && z.by !== me && z.by !== 'import' && z.by !== 'shortcut' && shop(z.merchant, d.merchant))));
}
function askDup(z) {
  const who = z.auto ? '⚡ Apple Pay 自動記的' : esc(nm(z.by)) + ' 記的';
  $('#x-err').innerHTML = `<div class="dupbox">這筆看起來已經記過了：<br><b>${who}・${esc(z.merchant || '')} ${money(z.amount)}（${z.date}）</b>
    <div class="btns"><button type="button" class="primary" id="dp-same">${z.auto ? '是同一筆（用這次填的取代它）' : '是同一筆（不用再記）'}</button><button type="button" id="dp-diff">不是，另外記一筆</button></div></div>`;
  $('#x-err').scrollIntoView({ block: 'center', behavior: 'smooth' });
  $('#dp-same').onclick = () => { if (z.auto) { window.__dupReplace = z.id; window.__dupOK = true; $('#x-save').click(); } else { closeSheet(); toast('好，沒有重複記'); } };
  $('#dp-diff').onclick = () => { window.__dupOK = true; $('#x-save').click(); };
}
const whoSvg = who => `<svg viewBox="-18 -58 36 62" aria-hidden="true">${charOf(who)}</svg>`;
function askMe(next, back) {
  const cur = getMe();
  openSheet(`<div class="shead"><button class="txt" id="me-back">${back ? '‹ 返回' : '取消'}</button><b>這支手機是誰的？</b><span></span></div>
    <p class="hint">在人像下面填想要怎麼稱呼你們，再點這支手機主人的人像。之後在這支手機記的帳都會標上名字，設定裡可以再改。</p>
    <button class="lrow ppbtn" id="me-pp" type="button"><span class="lv big">誰在用：${peopleName()}</span><span class="chev">›</span></button>
    <div class="who2${isSolo() ? ' solo' : ''}">${slots().map(k => `<div class="whocol"><button data-me="${k}" class="${cur === k ? 'on' : ''}">${whoSvg(k)}<span class="whonm">${esc(nm(k))}</span></button>
      <input class="who-name" data-k="${k}" value="${esc((db.names && db.names[k]) || '')}" maxlength="12" placeholder="想要怎麼稱呼你？"></div>`).join('')}</div>
    <div class="btns">${slots().map(k => `<button data-hairk="${k}" type="button">換${esc(nm(k))}的造型</button>`).join('')}</div>`);
  const keepNames = () => { db.names = db.names || {}; $('#sheet').querySelectorAll('.who-name').forEach(i => { const v = i.value.trim(); if (v) db.names[i.dataset.k] = v; else delete db.names[i.dataset.k]; }); save(); };
  $('#sheet').querySelectorAll('.who-name').forEach(i => i.oninput = () => { const s = i.parentNode.querySelector('.whonm'); if (s) s.textContent = i.value.trim() || NAME_DEF[i.dataset.k]; });
  $('#me-back').onclick = () => { keepNames(); back ? back() : closeSheet(); };
  $('#sheet').querySelectorAll('[data-hairk]').forEach(b => b.onclick = () => { keepNames(); pickHair(() => askMe(next, back), b.dataset.hairk); });
  $('#me-pp').onclick = () => { keepNames(); pickPeople(() => askMe(next, back)); };
  $('#sheet').querySelectorAll('[data-me]').forEach(b => b.onclick = () => { keepNames(); setMe(b.dataset.me); toast(`這支手機是 ${nm(b.dataset.me)} 的`); renderMoney(); next ? next() : closeSheet(); });
}
// 朋友版：髮型（v1.5 男生、女生的髮型放在同一個清單；選了哪一種，身體、衣服就跟著那一種）
const ALL_HAIRS = () => [...Object.keys(GHAIRS).map(k => [k, 'f', GHAIRS[k].name]), ...Object.keys(HAIRS).map(k => [k, 'm', HAIRS[k].name])];
const hairName = k => { const p = pOf(k); return (p.g === 'm' ? HAIRS : GHAIRS)[p.hair].name; };
function pickHair(back, who = 'ben') {
  const p = pOf(who);
  openSheet(`<div class="shead"><button class="txt" id="h-back">‹ 返回</button><b>${esc(nm(who))}的造型</b><span></span></div>
    <div class="hair4">${ALL_HAIRS().map(([k, g, n]) => `<button data-h="${k}" data-g="${g}" class="${p.hair === k && p.g === g ? 'on' : ''}"><svg viewBox="-18 -58 36 62" aria-hidden="true">${g === 'm' ? charBen(k) : charSarah(k)}</svg>${n}</button>`).join('')}</div>`);
  $('#h-back').onclick = back;
  $('#sheet').querySelectorAll('[data-h]').forEach(b => b.onclick = () => { db.people = db.people || {}; db.people[who] = { g: b.dataset.g, hair: b.dataset.h }; save(); renderMoney(); toast('換好了'); pickHair(back, who); });
}
const DEFAULT_SHOPS = ['Woolworths', 'Coles', 'ALDI', 'IGA', 'Costco', 'Kmart', 'Bunnings', 'Chemist Warehouse', 'Big W', 'Target'];
function SHOPS() { if (!Array.isArray(db.stores)) db.stores = DEFAULT_SHOPS.map(name => ({ id: uid(), name })); return db.stores; }
const shopUse = () => { const m = {}; db.expenses.forEach(x => { if (x.merchant) { const k = x.merchant.toLowerCase(); m[k] = (m[k] || 0) + 1; } }); return m; };
// 選商店：常去的排前面；done(名字)，done(null)＝自己打
function pickStore(cur, done, back) {
  const use = shopUse(), list = SHOPS().slice().sort((a, b) => (use[b.name.toLowerCase()] || 0) - (use[a.name.toLowerCase()] || 0));
  openSheet(`<div class="shead"><button class="txt" id="s-back">‹ 返回</button><b>選擇商店</b><span></span></div>
    <div class="list"><button class="lrow" data-i="-1"><span class="ci">✏️</span><span class="lv big">自己打</span></button>
    ${list.map((s, i) => `<button class="lrow" data-i="${i}"><span class="ci">🏪</span><span class="lv big">${esc(s.name)}${use[s.name.toLowerCase()] ? `<small>${use[s.name.toLowerCase()]} 筆</small>` : ''}</span>${cur && cur.toLowerCase() === s.name.toLowerCase() ? '<span class="check">✓</span>' : ''}</button>`).join('')}</div>`);
  $('#s-back').onclick = back;
  $('#sheet').querySelectorAll('[data-i]').forEach(b => b.onclick = () => { const i = +b.dataset.i; done(i < 0 ? null : list[i].name); });
}
// 設定 › 商店：新增、改名（可連以前的帳一起改）、刪除
function manageStores() {
  const use = shopUse();
  openSheet(`<div class="shead"><button class="txt" id="st-close">完成</button><b>商店</b><button class="txt strong" id="st-add">＋ 新增</button></div>
    <div class="list">${SHOPS().map(s => `<button class="lrow" data-id="${s.id}"><span class="ci">🏪</span><span class="lv big">${esc(s.name)}<small>${use[s.name.toLowerCase()] || 0} 筆</small></span><span class="chev">›</span></button>`).join('')}</div>
    <p class="hint">記錄時「商家」可以直接打字，打了新的商店會自動加進來。</p>`);
  $('#st-close').onclick = () => { closeSheet(); renderMoney(); };
  $('#st-add').onclick = () => { const n = (prompt('新商店的名字') || '').trim(); if (!n) return;
    if (SHOPS().some(s => s.name.toLowerCase() === n.toLowerCase())) return toast('已經有這家了');
    SHOPS().push({ id: uid(), name: n }); save(); manageStores(); };
  $('#sheet .list').onclick = e => { const b = e.target.closest('.lrow'); if (!b) return; const s = SHOPS().find(z => z.id === b.dataset.id); if (s) editStore(s); };
}
function editStore(s) {
  const n = db.expenses.filter(x => x.merchant && x.merchant.toLowerCase() === s.name.toLowerCase()).length;
  openSheet(`<div class="shead"><button class="txt" id="st-back">‹ 商店</button><b>修改商店</b><button class="txt strong" id="st-save">儲存</button></div>
    <label>名字</label><input id="st-name" value="${esc(s.name)}">
    ${n ? `<label class="lrow"><input type="checkbox" id="st-old" checked style="width:auto;margin:0"> 以前的 ${n} 筆帳也一起改名</label>` : ''}
    <div class="btns"><button class="danger" id="st-del">刪除這家商店</button></div><p class="hint">刪除只會從清單拿掉，以前的帳不會被刪。</p>`);
  $('#st-back').onclick = manageStores;
  $('#st-save').onclick = () => { const v = $('#st-name').value.trim(); if (!v) return;
    if ($('#st-old') && $('#st-old').checked) db.expenses.forEach(x => { if (x.merchant && x.merchant.toLowerCase() === s.name.toLowerCase()) x.merchant = v; });
    s.name = v; save(); toast('已儲存'); manageStores(); };
  $('#st-del').onclick = () => { $('#st-del').outerHTML = '<button class="danger" id="st-del2">確定刪除</button>';
    $('#st-del2').onclick = () => { db.stores = SHOPS().filter(z => z !== s); save(); toast('已刪除'); manageStores(); }; };
}

// ====================================================================
// 備份檔（2026-11-28 加；錢包 v2.9／行事曆 v0.34／朋友版 v1.5 共用同一段，只有 BK 那行不一樣）
//  匯出：做成 .json 檔 → iPhone 跳出分享選單 →「儲存到檔案」（iCloud 雲碟）
//  匯入：選備份檔 → 取代這支手機上的資料（不合併）。匯入前的資料自動留一份在 <app>-before-import，可以「救回」
// ====================================================================
const BK = { app: 'our-wallet', name: '我們的錢包', get keys() { return [Store.KEY]; }, hint: '兩支手機的資料是分開的，要各自備份。',
  summary: d => { const w = d[Store.KEY] || {}; return `${(w.accounts || []).length} 個帳戶、${(w.expenses || []).length} 筆紀錄、${(w.ins || []).length} 張保單`; } };
const bkGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const bkSet = (k, v) => { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } };
const bkDate = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
function bkCollect() {
  const data = {};
  BK.keys.forEach(k => { const v = bkGet(k); if (v != null) { try { data[k] = JSON.parse(v); } catch (e) { } } });
  return data;
}
let bkBack = null;
let bkMode = '';
function openBackup(back, mode) {
  if (typeof back === 'function') bkBack = back; else if (back !== undefined) bkBack = null;
  if (mode !== undefined) bkMode = mode || '';
  const sO = bkMode !== 'in', sI = bkMode !== 'out';
  const last = bkGet(BK.app + '-lastbackup'), undo = bkGet(BK.app + '-before-import');
  let undoAt = ''; try { undoAt = undo ? JSON.parse(undo).exported : ''; } catch (e) { }
  openSheet(`<h3>${bkMode === 'out' ? '📤 匯出' : bkMode === 'in' ? '📥 匯入' : '💾 匯入／匯出'}</h3>
    <p class="hint bk-hint">${typeof syOn === 'function' && syOn() ? '已經登入帳號，資料會自動同步；備份檔是多留一份保險，偶爾匯出一次就好。' : '資料只存在這支手機，換手機、刪掉 App 就會不見。建議登入帳號（設定最上面），或每個月匯出一次備份檔，存到「檔案」App（iCloud 雲碟）。' + (BK.hint || '')}</p>
    <div class="btns bkbtns">
      ${sO ? `<button class="primary" id="bk-out">📤 匯出備份檔<small>${last ? '上次匯出：' + bkDate(last) : '還沒匯出過'}</small></button>` : ''}
      ${sI ? `<button id="bk-in">📥 匯入備份檔<small>會取代這支手機上現在的資料</small></button>` : ''}
      ${sI && typeof importAny === 'function' ? '<button id="bk-csv">📄 從其他記帳 App 匯入<small>CSV 檔案（例如 DuoPurse 匯出的），會加進現在的資料</small></button>' : ''}
      ${sI && undo ? `<button id="bk-undo">↩️ 救回匯入前的資料<small>${undoAt ? bkDate(undoAt) + ' 那時候的資料' : ''}</small></button>` : ''}
      <button id="bk-close">${bkBack ? '‹ 返回' : '關閉'}</button>
    </div>`);
  $('#bk-close').onclick = () => bkBack ? bkBack() : closeSheet();
  if ($('#bk-out')) $('#bk-out').onclick = exportBackup;
  if ($('#bk-csv')) $('#bk-csv').onclick = () => pickFile(importAny);   // v3.13.1
  if ($('#bk-in')) $('#bk-in').onclick = () => {
    if (typeof pickFile === 'function') return pickFile(t => (/^\uFEFF?\s*\{/.test(t) || typeof importAny !== 'function') ? askImport(t, false) : importAny(t));   // v3.12.3
    const i = document.createElement('input'); i.type = 'file';      // 不限制副檔名：iPhone 有時會把 .json 變灰選不到
    i.onchange = () => { const f = i.files && i.files[0]; if (f) f.text().then(t => askImport(t, false)); };
    i.click();
  };
  if ($('#bk-undo')) $('#bk-undo').onclick = () => { let j = null; try { j = JSON.parse(undo); } catch (e) { } if (j) askImport(j, true); else toast('救不回來，資料壞掉了'); };
}
async function exportBackup() {
  const now = new Date(), out = { app: BK.app, name: BK.name, format: 1, exported: now.toISOString(), data: bkCollect() };
  const fname = `${BK.name}備份_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;
  const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
  let shared = false;
  try {
    const f = new File([blob], fname, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); shared = true; }
  } catch (e) { if (e && e.name === 'AbortError') { toast('沒有匯出'); return; } }
  if (!shared) {                                    // 電腦或不支援分享 → 直接下載
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fname;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 3000);
  }
  bkSet(BK.app + '-lastbackup', now.toISOString());
  toast('備份檔做好了'); openBackup();
}
// v3.35.6：把備份裡「現在沒有的」帳加回來，現在的全部留著（照 id／k 比對；不是陣列的設定照現在的）
function bkAddMissing(cur, bak) {
  const out = JSON.parse(JSON.stringify(cur || {})), add = {};
  const kf = v => v && typeof v === 'object' ? (v.id != null ? 'i:' + v.id : v.k != null ? 'k:' + v.k : null) : null;
  for (const k of Object.keys(bak || {})) {
    const b = bak[k];
    if (!(k in out)) { out[k] = b; if (Array.isArray(b)) add[k] = b.length; continue; }
    if (!Array.isArray(b) || !Array.isArray(out[k])) continue;
    const have = new Set(out[k].map(kf).filter(Boolean));
    for (const v of b) { const kk = kf(v); if (kk && !have.has(kk)) { out[k].push(v); have.add(kk); add[k] = (add[k] || 0) + 1; } }
  }
  return { out, add };
}
function bkSaveBefore() { bkSet(BK.app + '-before-import', JSON.stringify({ app: BK.app, name: BK.name, format: 1, exported: new Date().toISOString(), data: bkCollect() })); }
function askImport(src, isUndo, step) {
  let j = src;
  if (typeof src === 'string') { try { j = JSON.parse(src); } catch (e) { toast('看不懂這個檔案'); return; } }
  if (!j || j.app !== BK.app || !j.data || typeof j.data !== 'object') { toast(`這不是「${BK.name}」的備份檔`); return; }
  let sum = ''; try { sum = BK.summary(j.data); } catch (e) { }
  openSheet(`<h3>${isUndo ? '↩️ 救回匯入前的資料' : '📥 匯入備份檔'}</h3>
    <p class="bk-info">${j.exported ? `${isUndo ? '資料時間' : '備份時間'}：<b>${bkDate(j.exported)}</b><br>` : ''}${esc(sum)}</p>
    <p class="hint">這支手機上現在的資料會被<b>取代</b>（不會合併）。現在的資料會先自動留一份，匯錯了可以到「設定 › 其他 › 匯入」按「↩️ 救回匯入前的資料」。</p>
    <div class="btns"><button class="primary" id="bk-ok">確定${isUndo ? '救回' : '匯入'}</button><button id="bk-no">‹ 返回</button></div>`);
  if (!isUndo && typeof syOn === 'function' && syOn() && step !== 'replace') {   // v3.35.6 有登入：先警告，預設「加回來」
    $('#sheet').querySelector('p.hint').outerHTML = `<p class="hint bk-warn">⚠️ 你<b>有登入帳號</b>：這裡改了，<b>同一個帳號的另一支手機也會一起改</b>。</p>`;
    $('#sheet').querySelector('.btns').outerHTML = `<div class="btns bkbtns">
      <button class="primary" id="bk-add">➕ 把備份裡的帳加回來<small>現在的帳全部留著，只加回備份裡有、現在沒有的</small></button>
      <button id="bk-rep">整個換成備份<small>備份之後記的帳會不見，另一支手機也一樣</small></button>
      <button id="bk-no">‹ 返回</button></div>`;
    $('#bk-no').onclick = () => openBackup();
    $('#bk-rep').onclick = () => askImport(j, false, 'replace');
    $('#bk-add').onclick = () => {
      const r = bkAddMissing(bkCollect()[Store.KEY], j.data[Store.KEY]), a = r.add;
      const n = (a.expenses || 0), m = (a.accounts || 0), o = Object.keys(a).filter(k => k !== 'expenses' && k !== 'accounts').reduce((t, k) => t + a[k], 0);
      if (!n && !m && !o) { toast('備份裡的帳現在都有了，不用加'); return; }
      bkSaveBefore();
      if (!bkSet(Store.KEY, JSON.stringify(r.out))) { toast('匯入失敗：手機空間不夠'); return; }
      window.__bkReloading = true;
      toast('加回 ' + [n ? n + ' 筆紀錄' : '', m ? m + ' 個帳戶' : '', o ? o + ' 個其他項目' : ''].filter(Boolean).join('、'));
      setTimeout(() => location.reload(), 900);
    };
    return;
  }
  if (step === 'replace') {
    $('#sheet').querySelector('h3').textContent = '⚠️ 確定要整個換成備份？';
    $('#sheet').querySelector('p.hint').outerHTML = `<p class="hint bk-warn">備份之後記的帳會<b>不見</b>，<b>另一支手機也會一起不見</b>。<br>換錯了可以到「設定 › 其他 › 匯入」按「↩️ 救回匯入前的資料」。</p>`;
    $('#bk-ok').textContent = '確定整個換掉'; $('#bk-ok').classList.add('danger');
  }
  if (isUndo && typeof syOn === 'function' && syOn()) $('#sheet').querySelector('p.hint').insertAdjacentHTML('beforeend', '<br>⚠️ 你有登入帳號，另一支手機也會一起變回去。');
  $('#bk-no').onclick = () => step === 'replace' ? askImport(j, false) : openBackup();
  $('#bk-ok').onclick = () => {
    bkSet(BK.app + '-before-import', JSON.stringify({ app: BK.app, name: BK.name, format: 1, exported: new Date().toISOString(), data: bkCollect() }));
    let ok = true;
    BK.keys.forEach(k => { if (k in j.data) ok = bkSet(k, JSON.stringify(j.data[k])) && ok; });
    if (!ok) { toast('匯入失敗：手機空間不夠'); return; }
    window.__bkReloading = true;
    toast(isUndo ? '救回來了' : '匯入好了'); setTimeout(() => location.reload(), 400);
  };
}

// ====================================================================
// v3.0（2026-11-29，Ben）參考 MOZE：單筆多類別、分期、代墊／分帳／借還款（應收應付）、對帳、專案＋預算
//  x.splits：[{ cat, sub, amt }]  一筆支出拆成多個分類（加起來＝總額）
//  x.proj  ：專案 id（沒有＝日常開銷 'daily'）
//  x.share ：[{ who, amt }]  我先付、別人要還我的部分。x.amount＝我付出去的總額；「我的支出」＝總額－share
//  x.owedTo：別人先幫我付（x.acct 空白，不扣我的帳戶），我欠他 x.amount
//  x.inst  ：{ g, k, n, total, fee }  分期：存檔時一次產生 n 筆，每個月一筆（未來月份還不算進帳戶餘額）
//  x.rc    ：已對帳（鎖住，要先解除鎖定才能改）
//  type 'debt'：{ dir: lend 借出｜collect 收回｜borrow 借入｜payback 還錢, who, amount, acct } — 不算收入也不算支出
//  db.projects：[{ id, name, icon, budget, per: month｜total, start, end, done }]
// ====================================================================
const CUR = { sym: 'A$', dec: 2 };
const r2 = n => CUR.dec ? Math.round(n * 100) / 100 : Math.round(n);
const sumOf = (arr, f) => arr.reduce((s, v) => s + (f ? f(v) : v), 0);
const amtAttrs = () => CUR.dec ? 'inputmode="decimal" step="0.01"' : 'inputmode="numeric" step="1"';
const addMonthC = (s, k) => { const d = parseYmd(s), day = d.getDate(), t = new Date(d.getFullYear(), d.getMonth() + k, 1);
  t.setDate(Math.min(day, new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate())); return ymd(t); };

// ---- 帳戶餘額：每一筆對某個帳戶的影響 ----
function fxOn(x, id) {
  const t = txType(x);
  if (t === 'adjust' || t === 'income') return x.acct === id ? x.amount : 0;
  if (t === 'expense') return x.acct === id ? -x.amount : 0;
  if (t === 'transfer') return (x.acct === id ? -x.amount : 0) + (x.toAcct === id ? (x.toAmt || x.amount) : 0);
  if (t === 'debt') return x.acct === id ? (x.dir === 'lend' || x.dir === 'payback' ? -x.amount : x.amount) : 0;
  return 0;
}
// ---- 我自己的支出（扣掉別人要還的） ----
const shareSum = x => r2(sumOf(x.share || [], s => +s.amt || 0));
const myAmt = x => txType(x) === 'expense' ? r2(hv(x) - shareSum(x)) : hv(x);     // v3.1：先換成主要貨幣
function expParts(x) {                       // 我的支出攤到各分類（有分帳時照比例）
  const mine = myAmt(x);
  if (!(x.splits && x.splits.length > 1)) return [{ cat: x.cat, sub: x.sub, amount: mine, own: x.own }];
  const tot = sumOf(x.splits, s => +s.amt) || 1;
  return x.splits.map(s => ({ cat: s.cat, sub: s.sub, amount: r2(mine * s.amt / tot), own: s.own || x.own }));
}

// ---- 專案 ----
const PROJ_DAILY = 'daily';
const PROJ_ICONS = ['🏠', '✈️', '🔨', '🏋️', '🎓', '👶', '🎁', '🚗', '💍', '🐾', '🎄', '📁'];
function PROJS() { if (!Array.isArray(db.projects) || !db.projects.length) db.projects = [{ id: PROJ_DAILY, name: '日常開銷', icon: '🏠', budget: 0, per: 'month' }]; return db.projects; }
const projInfo = id => PROJS().find(p => p.id === id) || PROJS().find(p => p.id === PROJ_DAILY) || PROJS()[0];
const projOf = x => x.proj && PROJS().some(p => p.id === x.proj) ? x.proj : PROJ_DAILY;
let statProj = '';
function statRows(list, kind) {               // 統計用：每一筆攤成 { cat, sub, acct, proj, amount }
  const out = [], ob = statOwn === 'biz', own = (c, o) => !bizOn || (o ? o === 'biz' : catBiz(c)) === ob;   // v3.33 每筆自己選（沒選的舊記錄看分類）
     // v3.27 只算家裡或工作室的分類（v3.28 沒打開就全部算）
  for (const x of list) {
    if (txType(x) !== kind || (statProj && projOf(x) !== statProj)) continue;
    if (kind !== 'expense' && !own(x.cat, x.own)) continue;
    if (kind === 'expense') { let first = true; for (const p of expParts(x)) if (p.amount > 0 && own(p.cat, p.own)) { out.push({ ...p, acct: x.acct || '_none', proj: projOf(x), first }); first = false; } }
    else if (hv(x) > 0) out.push({ cat: x.cat, sub: x.sub, acct: x.acct, proj: projOf(x), amount: hv(x), first: true });
  }
  return out;
}
const inProj = (p, x, month) => txType(x) === 'expense' && projOf(x) === p.id && (p.per === 'month' ? x.date.slice(0, 7) === month : (!p.start || x.date >= p.start) && (!p.end || x.date <= p.end));
const projSpent = (p, month) => { const c = projBC(p); return rC(sumOf(db.expenses.filter(x => inProj(p, x, month)), x => valIn(x, c)), c); };
function budgetBar(p, month) {
  const c = projBC(p), mf = n => moneyC(n, c);
  const s = projSpent(p, month), b = +p.budget || 0, pc = b ? Math.min(100, s / b * 100) : 0, over = b && s > b;
  return `<span class="bud-h"><span>${p.icon || '📁'} ${esc(p.name)}<small>${p.per === 'month' ? `${+month.slice(5)}月預算` : '整個專案'}${p.cur && p.cur !== HOME ? '・' + curInfo(p.cur).name : ''}</small></span><b class="${over ? 'neg' : ''}">${mf(s)}${b ? `<small> / ${mf(b)}</small>` : ''}</b></span>
    ${b ? `<span class="bar"><i style="width:${pc}%;background:${over ? '#E0796B' : pc > 80 ? '#E8B44C' : '#6FAE5A'}"></i></span><small class="${over ? 'neg' : 'muted'}">${over ? `超過 ${mf(s - b)}` : `還剩 ${mf(b - s)}`}</small>` : '<small class="muted">沒設預算（點進去可以設）</small>'}`;
}

// ---- 應收／應付 ----
const DEBT_DIR = { lend: '借出', collect: '收回', borrow: '借入', payback: '還錢' };
const debtTitle = x => ({ lend: `借給 ${x.who}`, collect: `${x.who} 還我`, borrow: `跟 ${x.who} 借`, payback: `還給 ${x.who}` }[x.dir] || x.who);
function ledger() {                           // 每個人：recv＝別人欠我、pay＝我欠別人
  const m = {}, g = w => (m[w] = m[w] || { who: w, recv: 0, pay: 0, rows: [] });
  for (const x of db.expenses) {
    const t = txType(x);
    if (t === 'expense') {
      (x.share || []).forEach(s => { if (s.who && +s.amt) { const p = g(s.who); p.recv += +s.amt; p.rows.push(x); } });
      if (x.owedTo) { const p = g(x.owedTo); p.pay += hv(x); p.rows.push(x); }
    } else if (t === 'debt' && x.who) {
      const p = g(x.who); p.rows.push(x);
      if (x.dir === 'lend') p.recv += hv(x); else if (x.dir === 'collect') p.recv -= hv(x);
      else if (x.dir === 'borrow') p.pay += hv(x); else if (x.dir === 'payback') p.pay -= hv(x);
    }
  }
  Object.values(m).forEach(p => { p.recv = r2(p.recv); p.pay = r2(p.pay); });
  return m;
}
const debtTotals = () => { const l = Object.values(ledger()); return { recv: r2(sumOf(l, p => Math.max(0, p.recv))), pay: r2(sumOf(l, p => Math.max(0, p.pay))) }; };
const peopleOpts = () => Object.keys(ledger()).map(w => `<option value="${esc(w)}">`).join('');

// ---- 明細的一行 ----
function xrowHtml(x) {
  const t = txType(x), today = ymd(new Date());
  if (t === 'debt') {
    const sg = x.dir === 'collect' || x.dir === 'borrow' ? '+' : '-';
    const sub = [acctName(x.acct) || '沒有經過帳戶', x.note].filter(Boolean).map(esc).join('・');
    return `<button class="xrow debt${x.date > today ? ' future' : ''}" data-id="${x.id}">${catIcon('debt')}
      <span class="xt"><span class="xtn">${esc(debtTitle(x))}${byTag(x)}<em class="xtag">${x.dir === 'lend' || x.dir === 'collect' ? '應收' : '應付'}</em>${x.rc ? '<em class="xtag rc">✓</em>' : ''}</span><small>${sub}</small></span>
      <b>${sg}${money(x.amount).replace('-', '')}</b></button>`;
  }
  const c = catInfo(t === 'transfer' || t === 'adjust' ? t : x.cat), sn = subName(x.cat, x.sub);
  const multi = t === 'expense' && x.splits && x.splits.length > 1;
  const sub = t === 'transfer' ? `${esc(acctName(x.acct) || '?')} → ${esc(acctName(x.toAcct) || '?')}`
    : [multi ? x.splits.map(s => catInfo(s.cat).name + (subName(s.cat, s.sub) ? '・' + subName(s.cat, s.sub) : '') + ' ' + moneyC(s.amt, x.cur || HOME)).join('・') : sn ? c.name + '・' + sn : '',
      x.owedTo ? x.owedTo + ' 先付' : acctName(x.acct), x.note && x.merchant ? x.merchant : ''].filter(Boolean).map(esc).join('・');
  const plain = (t === 'expense' || t === 'income') && !multi;   // v3.25
  let sub2 = plain ? [x.merchant, x.owedTo ? x.owedTo + ' 先付' : acctName(x.acct), x.note].filter(Boolean).map(esc).join('　') : sub;
  let ttl = plain ? c.name + (sn ? '・' + sn : '') : (x.note || x.merchant || sn || c.name);
  if (plain && (x.merchant || x.auto)) { ttl = x.merchant || '（沒有店名）'; sub2 = [c.name + (sn ? '・' + sn : ''), x.owedTo ? x.owedTo + ' 先付' : (acctName(x.acct) || x.card || ''), x.note && !x.auto ? x.note : ''].filter(Boolean).map(esc).join('　'); }   // 2026-12-04 Sarah 選 B：全部的帳＝大字店名、小字 大分類　卡（沒店名的一般帳照舊大字分類）
  const tags = [];
  if (x.inst) tags.push(`分期 ${x.inst.k}/${x.inst.n}`);
  if (x.share && x.share.length) tags.push(myAmt(x) > 0 ? '分帳' : '代墊');
  if (x.owedTo) tags.push('應付');
  if (t === 'expense' && projOf(x) !== PROJ_DAILY) { const p = projInfo(projOf(x)); tags.push(p.icon + ' ' + p.name); }
  const mine = myAmt(x), full = t === 'expense' && x.share && x.share.length;
  const amt = t === 'expense' && full && mine <= 0 ? `<b>${money(x.amount)}</b>`
    : `<b class="${t === 'income' ? 'pos' : t === 'expense' ? 'neg' : ''}">${t === 'income' ? '+' : t === 'expense' ? '-' : t === 'adjust' ? (x.amount >= 0 ? '+' : '-') : ''}${money(t === 'expense' ? mine : x.amount).replace('-', '')}${full && mine > 0 ? `<small class="tot">總額 ${money(x.amount)}</small>` : ''}</b>`;
  return `<button class="xrow${t === 'adjust' ? ' adj' : ''}${x.date > today ? ' future' : ''}" data-id="${x.id}">${multi ? '<span class="ci" style="background:#EFE9DD">🧩</span>' : catIcon(t === 'transfer' || t === 'adjust' ? t : x.cat)}
    <span class="xt"><span class="xtn">${esc(ttl)}${byTag(x)}${tags.map(g => `<em class="xtag">${esc(g)}</em>`).join('')}${x.rc ? '<em class="xtag rc">✓ 已對帳</em>' : ''}</span>${sub2 ? `<small>${sub2}</small>` : ''}</span>
    ${fxAmt(x, amt)}</button>`;
}
function openTx(x) { const t = txType(x); if (t === 'adjust') openAdjust(x); else if (t === 'debt') openDebt(x); else openExpense(x); }

// ====================================================================
// 記一筆（v3.0 重寫：多分類、專案、分期、分帳／代墊、已對帳鎖住）
// ====================================================================
function openExpense(x, pre) {
  if (!x && !getMe()) return askMe(() => openExpense(null));
  const isNew = !x;
  const grp = x && x.inst ? db.expenses.filter(z => z.inst && z.inst.g === x.inst.g).sort((a, b) => a.inst.k - b.inst.k) : null;
  const first = grp ? grp[0] : x;
  const f = Object.assign({ type: 'expense', amount: '', cat: '', sub: '', acct: (db.accounts.find(a => a.type === 'credit') || db.accounts[0] || {}).id || '',
    toAcct: '', plan: '', date: ymd(new Date()), merchant: '', note: '', proj: '' }, first || {});
  f.type = txType(f);
  f.splits = (first && first.splits || []).map(s => ({ ...s }));
  f.share = (first && first.share || []).map(s => ({ ...s }));
  f.owedTo = (first && first.owedTo) || '';
  f.mode = f.owedTo ? 'other' : f.share.length ? 'split' : 'none';
  f.inst = first && first.inst ? { n: first.inst.n, fee: first.inst.fee || 0 } : { n: 0, fee: 0 };
  // v3.1 幣別：f.amount 一律是「這筆用的幣別」的金額
  f.cur = first ? (first.cur || acur(first.acct)) : HOME;
  if (first && first.famt != null) f.amount = first.famt;
  f.rate = (first && first.rate) || 0;
  f.fxMode = first ? (first.nocv ? 'none' : first.fxm || 'auto') : 'auto';
  f.toAmt = (first && first.toAmt) || '';
  if (first && f.cur !== HOME && f.rate && f.share.length) f.share = f.share.map(s => ({ ...s, amt: rC(s.amt / f.rate, f.cur) }));
  f.items = first && first.items ? first.items.map(i => ({ ...i })) : [];
  f.photo = null;
  const hadPhoto = !!(first && first.photo);
  if (grp) f.amount = first.inst.total;
  if (isNew) { f.cat = (catsOf('expense')[0] || {}).k; f.plan = defaultPlan(f.acct); f.cur = acur(f.acct); }
  if (!isNew && first && first.auto && f.type === 'expense' && !f.plan) f.plan = defaultPlan(f.acct);   // v3.37.1 Sarah：待確認的自動記帳也帶預設回饋方案
  if (isNew) { f.own = 'home'; f.cat = catFor('home'); } else if (!f.own) f.own = catBiz(f.cat) ? 'biz' : 'home';
  f.splits.forEach(s => { if (!s.own) s.own = catBiz(s.cat) ? 'biz' : 'home'; });
  if (pre) { ['amount', 'date', 'note', 'acct'].forEach(k => { if (pre[k] != null && pre[k] !== '') f[k] = pre[k]; });   // v3.35.8 從「還款」切回來
    if (pre.type && pre.type !== f.type) { f.type = pre.type; if (f.type !== 'transfer' && catInfo(f.cat).kind !== f.type) { f.cat = (catsOf(f.type)[0] || {}).k; f.sub = ''; }
      if (f.type !== 'expense') { f.splits = []; f.mode = 'none'; f.share = []; f.owedTo = ''; f.inst = { n: 0, fee: 0 }; f.items = []; } if (f.type === 'transfer') f.cur = acur(f.acct); } }
  let locked = !isNew && (grp ? grp.some(z => z.rc) : !!x.rc);
  const oldIds = new Set(grp ? grp.map(z => z.id) : x ? [x.id] : []);
  const projApply = id => { const p = projInfo(id); if (p.cur && p.cur !== HOME && acur(f.acct) === HOME) { f.cur = p.cur; f.fxMode = p.fx === 'manual' ? 'manual' : 'auto'; f.rate = p.fx === 'manual' && p.rate ? p.rate : 0; } };

  const draw = () => {
    const isExp = f.type === 'expense', other = isExp && f.mode === 'other';
    const a = other ? null : acctOf(f.acct), c = catInfo(f.cat), sn = subName(f.cat, f.sub);
    const ac = other ? HOME : acur(f.acct), tc = f.type === 'transfer' ? ac : f.cur, foreign = tc !== HOME && f.type !== 'transfer';
    const canNone = foreign && ac === tc && f.mode !== 'split';
    if (f.fxMode === 'none' && !canNone) f.fxMode = 'auto';
    if (foreign && f.fxMode === 'auto') { const r = fxToday(tc); if (r) f.rate = r; else fetchRates().then(ok => { if (ok && fxToday(tc) && $('#x-amt')) { keep(); draw(); } }); }
    const mf = n => moneyC(n, tc);
    const plans = a && a.type === 'credit' ? (a.plans || []) : [];
    const p = plans.find(q => q.id === f.plan);
    const amt = parseFloat(f.amount) || 0, amtH = foreign ? (f.fxMode === 'none' ? 0 : amt * (f.rate || 0)) : amt;
    const est = p && amtH > 0 ? (() => { const v = planValue(p, amtH); return p.kind === 'cash' ? `約 ${money(v)}` : `約 ${num1(v)} 哩`; })() : '';
    const multi = isExp && f.splits.length > 1;
    const dateInRow = false;   // v3.35.2e 日期改到「日期｜專案」那行
    const dl = f.inst.n > 1 ? '第一期' : '日期';
    const canInst = isExp && !other && f.mode !== 'split' && a && a.type === 'credit' && tc === HOME;
    const duo = isExp && !(f.inst.n > 1) && canInst;   // v3.35.2c 分帳、分期都有 → 同一行
    if (!canInst && f.inst.n > 1 && tc !== HOME) f.inst = { n: 0, fee: 0 };
    const pj = projInfo(f.proj || PROJ_DAILY);
    const fee = +f.inst.fee || 0;
    const tac = f.type === 'transfer' && f.toAcct ? acur(f.toAcct) : '';
    const canDebt = !grp && !locked;   // v3.35.8
    openSheet(`
      <div class="shead"><button class="txt" id="x-cancel">取消</button><b>${isNew ? '新增一筆記錄' : '修改這筆'}</b>${locked ? '<span class="muted">🔒</span>' : isNew ? '<button class="txt strong" id="x-save">儲存</button>' : '<button class="txt deltxt" id="x-del">刪除</button>'}</div>
      ${locked ? `<div class="lockbar">🔒 這筆已經對帳，先鎖住了。<button class="txt strong" id="x-unlock">解除鎖定</button></div>` : ''}
      <div class="seg ${canDebt ? 'ttype4' : 'seg3'} ttype">${[['expense', '支出'], ['income', '收入'], ['transfer', '轉帳']].concat(canDebt ? [['debt', '🤝 還款']] : []).map(([k, n]) =>
        `<button type="button" data-t="${k}" class="${k === f.type ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="amtbox">${f.type === 'transfer' ? `<span>${curInfo(tc).sym}</span>` : `<button type="button" class="curbtn" id="x-cur" aria-label="換幣別">${curInfo(tc).sym}<small>▾</small></button>`}<input id="x-amt" type="number" ${amtAttrsC(tc)} min="0" value="${f.amount}" placeholder="${curInfo(tc).dec ? '0.00' : '0'}"></div>
      ${isExp && !locked ? `<div class="scanrow"><button type="button" class="pill scanbtn" id="x-scan">📷 ${RCPT_MODE === 'qr' ? '掃發票自動拆' : '拍收據自動拆'}</button>${hadPhoto ? '<button type="button" class="pill scanbtn" id="x-photo">🧾 看照片</button>' : ''}${f.photo ? '<span class="muted">📎 照片會存</span>' : ''}</div>` : ''}
      <div class="list">
        ${foreign ? `<button class="lrow" id="r-fx"><span class="lk">匯率</span><span class="lv">${f.fxMode === 'none' ? `<em>不轉換（只用${curInfo(tc).name}記）</em>` : f.rate ? `${rateTxt(tc, f.rate)}<small>${f.fxMode === 'auto' ? '自動・今天' : '自己打'}${amt ? `・約 ${money(amtH)}` : ''}</small>` : '<em>抓匯率中…（點這裡可以自己打）</em>'}</span><span class="chev">›</span></button>` : ''}
        ${bizOn && f.type !== 'transfer' && !multi ? `<div class="lrow"><span class="lk">算誰的</span>${ownSeg('x-own', f.own)}</div>` : ''}
        ${f.type === 'transfer' ? '' : multi
          ? `<button class="lrow" id="r-split"><span class="lk">分類</span><span class="lv">🧩 ${f.splits.length} 個分類<small>${f.splits.map(s => (bizOn ? (s.own === 'biz' ? '💼' : '🏠') : '') + esc(catInfo(s.cat).name + (subName(s.cat, s.sub) ? '・' + subName(s.cat, s.sub) : '')) + ' ' + mf(+s.amt || 0)).join('　')}</small></span><span class="chev">›</span></button>`
          : `<div class="lrow catrow"><span class="lk">分類</span><button type="button" class="lv lvbtn" id="r-cat">${catIcon(f.cat, 'ci sm')}<span class="cnm">${dateInRow && sn ? `${esc(c.name)}<small>${esc(sn)}</small>` : esc(c.name) + (sn ? ' › ' + esc(sn) : '')}</span></button>${isExp ? '<button type="button" class="pickbtn" id="r-split">🧩 拆</button>' : ''}</div>`}
        ${f.items.length ? `<button class="lrow" id="r-items"><span class="lk">品項</span><span class="lv">${f.items.length} 項<small>${esc(f.items.slice(0, 3).map(i => i.name).join('、'))}${f.items.length > 3 ? '…' : ''}</small></span><span class="chev">›</span></button>` : ''}
        ${isExp ? '<div class="duo pjac">' : ''}
        ${isExp ? `<label class="lrow dcell"><span class="lk">${dl}</span><input id="x-date" type="date" value="${f.date}"></label>` : ''}
        ${isExp ? `<button class="lrow" id="r-proj"><span class="lk">專案</span><span class="lv">${f.proj && f.proj !== PROJ_DAILY ? `${pj.icon} ${esc(pj.name)}` : '<em>平常不用選</em>'}</span><span class="chev">›</span></button>` : ''}
        ${isExp ? '</div>' : ''}
        ${!isExp && f.type !== 'transfer' ? `<label class="lrow"><span class="lk">${dl}</span><input id="x-date" type="date" value="${f.date}"></label>` : ''}
        ${f.type !== 'transfer' ? '<div class="duo acme">' : ''}
        ${other ? `<div class="lrow"><span class="lk">帳戶</span><span class="lv muted">${esc(f.owedTo)} 先付，不扣我的帳戶</span></div>`
          : `<button class="lrow" id="r-acct"><span class="lk">${f.type === 'income' ? '存進' : f.type === 'transfer' ? '轉出' : '帳戶'}</span><span class="lv">${a ? ACCT_T[a.type].icon + ' ' + esc(a.name) + (ac !== HOME ? `<small>${curInfo(ac).name}帳戶</small>` : '') : '<em>選擇帳戶</em>'}</span><span class="chev">›</span></button>`}
        ${f.type === 'transfer' ? '' : `<div class="lrow mcell"><span class="lk">商家</span><span class="mrow"><input id="x-merchant" list="x-shops" value="${esc(f.merchant || '')}" placeholder="選或自己打"><datalist id="x-shops">${SHOPS().map(s => `<option value="${esc(s.name)}">`).join('')}</datalist><button type="button" class="pickbtn" id="r-shop" aria-label="選商店">🏪 ›</button></span></div>`}
        ${f.type !== 'transfer' ? '</div>' : ''}
        ${f.type === 'transfer' ? `<button class="lrow" id="r-to"><span class="lk">轉進</span><span class="lv">${acctOf(f.toAcct) ? ACCT_T[acctOf(f.toAcct).type].icon + ' ' + esc(acctName(f.toAcct)) : '<em>選擇帳戶</em>'}</span><span class="chev">›</span></button>` : ''}
        ${tac && tac !== ac ? `<label class="lrow"><span class="lk">轉進金額</span><input id="x-toamt" type="number" ${amtAttrsC(tac)} min="0" value="${f.toAmt}" placeholder="${curInfo(tac).name}（換到多少）"></label>` : ''}
        ${isExp && plans.length ? `<button class="lrow" id="r-plan"><span class="lk">回饋方案</span><span class="lv">${p ? esc(planLabel(p)) : '<em>不套用</em>'}${est ? `<small class="pos">${est}</small>` : ''}</span><span class="chev">›</span></button>` : ''}
        ${f.type === 'transfer' ? `<label class="lrow"><span class="lk">${dl}</span><input id="x-date" type="date" value="${f.date}"></label>` : ''}
        ${duo ? '<div class="duo">' : ''}
        ${isExp && !(f.inst.n > 1) ? `<button class="lrow" id="r-share"><span class="lk">分帳</span><span class="lv">${f.mode === 'split' ? `別人要還 ${mf(shareSum(f))}<small>我自己的支出 ${mf(r2(amt - shareSum(f)))}</small>` : f.mode === 'other' ? `${esc(f.owedTo)} 先幫我付<small>我要還 ${mf(amt)}</small>` : (duo ? '<em>只有我</em>' : '<em>只有我（沒有分帳、代墊）</em>')}</span><span class="chev">›</span></button>` : ''}
        ${canInst ? `<button class="lrow" id="r-inst"><span class="lk">分期</span><span class="lv">${f.inst.n > 1 ? `${f.inst.n} 期<small>每期約 ${money(r2((amt + fee) / f.inst.n))}${fee ? `・含手續費 ${money(fee)}` : ''}</small>` : '<em>不分期</em>'}</span><span class="chev">›</span></button>` : ''}
        ${duo ? '</div>' : ''}
        <label class="lrow"><span class="lk">備註</span><input id="x-note" value="${esc(f.note || '')}" placeholder="可以不填"></label>
      </div>
      <p class="hint pos" id="x-pts">${expensePointsHint(f)}</p>
      ${db.accounts.length ? '' : '<p class="hint">還沒有帳戶的話，先到「帳戶」新增，餘額才會自動加減。</p>'}
      <p class="err" id="x-err"></p>
      ${isNew ? '' : `<p class="hint">${byOf(first) ? '📝 ' + BY_NAME[byOf(first)] : '📝 以前記的（沒有標是誰）'}${grp ? `・分期第 ${x.inst.k}/${x.inst.n} 期（改的是整組）` : ''}</p>${locked ? '' : `<div class="btns"><button class="savebig" id="x-save">儲存</button></div>`}`}`);
    const keep = () => { if (!$('#x-amt')) return; f.amount = $('#x-amt').value; f.date = $('#x-date').value; f.note = $('#x-note').value; if ($('#x-merchant')) f.merchant = $('#x-merchant').value; if ($('#x-toamt')) f.toAmt = $('#x-toamt').value; };
    const go = fn => () => { keep(); fn(); };
    ['#x-amt', '#x-merchant', '#x-date', '#x-note'].forEach(s => { if ($(s)) $(s).addEventListener('input', () => { keep(); $('#x-pts').innerHTML = expensePointsHint(f); }); });
    $('#x-amt').oninput = () => { $('#x-err').textContent = ''; };
    $('#x-amt').onchange = () => { keep(); if (p || f.mode !== 'none' || f.inst.n > 1 || foreign) draw(); };
    if (isNew && !f.amount) setTimeout(() => { const i = $('#x-amt'); if (i) i.focus(); }, 60);
    $('#sheet .ttype').onclick = e => { const b = e.target.closest('button'); if (!b) return; keep();
      if (b.dataset.t === 'debt') return openDebt(null, { dir: 'collect', amount: f.cur === HOME ? f.amount : '', acct: f.acct || '', date: f.date, note: f.note }, null, { orig: first || null, ids: [...oldIds] });   // v3.35.8
      f.type = b.dataset.t;
      if (f.type !== 'transfer' && catInfo(f.cat).kind !== f.type) { f.cat = (catsOf(f.type)[0] || {}).k; f.sub = ''; }
      if (f.type !== 'expense') { f.splits = []; f.mode = 'none'; f.share = []; f.owedTo = ''; f.inst = { n: 0, fee: 0 }; f.items = []; }
      if (f.type === 'transfer') f.cur = acur(f.acct); draw(); };
    if ($('#x-cur')) $('#x-cur').onclick = go(() => pickCurrency(tc, cc => {
      if (ac !== HOME && cc !== ac) { toast(`這個帳戶是${curInfo(ac).name}，要用別的幣別請先換帳戶`); return draw(); }
      if (cc !== f.cur) { f.cur = cc; f.rate = 0; f.fxMode = 'auto'; } draw(); }, draw));
    if ($('#r-fx')) $('#r-fx').onclick = go(() => pickRate(f, tc, canNone, draw));
    if ($('#x-scan')) $('#x-scan').onclick = go(() => scanReceipt(f, draw));
    if ($('#x-photo')) $('#x-photo').onclick = go(() => showPhoto(first.id, draw));
    if ($('#r-items')) $('#r-items').onclick = go(() => viewItems(f, draw));
    if ($('#x-own')) $('#x-own').onclick = e => { const b = e.target.closest('button'); if (!b || b.dataset.o === f.own) return; keep(); f.own = b.dataset.o;
      if (f.type === 'expense' && catBiz(f.cat) !== (f.own === 'biz')) { f.cat = catFor(f.own); f.sub = ''; } draw(); };
    if ($('#r-cat')) $('#r-cat').onclick = go(() => pickCatOwn(f.own, f.type, f.cat, f.sub, (k, s) => { f.cat = k; f.sub = s; draw(); }, draw));
    if ($('#r-split')) $('#r-split').onclick = go(() => { if (!(parseFloat(f.amount) > 0)) { $('#x-err').textContent = '先輸入總金額，再拆分類（或按上面 📷 用發票自動拆）'; return; } pickSplits(f, draw); });
    if ($('#r-proj-add')) $('#r-proj-add').onclick = () => { f.showProj = true; draw(); };   // v3.18
    if ($('#r-proj')) $('#r-proj').onclick = go(() => pickProject(f.proj || PROJ_DAILY, id => { f.proj = id; if (isNew || f.cur === HOME) projApply(id); draw(); }, draw));
    if ($('#r-acct')) $('#r-acct').onclick = go(() => pickAccount(f.acct, id => {
      const was = acur(f.acct), now = acur(id); f.acct = id; f.plan = defaultPlan(id);
      if ((acctOf(id) || {}).type !== 'credit') f.inst = { n: 0, fee: 0 };
      if (now !== HOME) { if (f.cur !== now) { f.cur = now; f.rate = 0; f.fxMode = 'auto'; } } else if (was !== HOME && f.type === 'transfer') f.cur = HOME;
      draw(); }, draw));
    if ($('#r-share')) $('#r-share').onclick = go(() => { if (!(parseFloat(f.amount) > 0)) { $('#x-err').textContent = '先輸入總金額'; return; } pickShare(f, draw); });
    if ($('#r-inst')) $('#r-inst').onclick = go(() => { if (!(parseFloat(f.amount) > 0)) { $('#x-err').textContent = '先輸入總金額'; return; } pickInst(f, draw); });
    if ($('#r-shop')) $('#r-shop').onclick = go(() => pickStore(f.merchant, name => { if (name !== null) f.merchant = name; draw(); if (name === null) setTimeout(() => { const i = $('#x-merchant'); if (i) { i.value = ''; f.merchant = ''; i.focus(); } }, 60); }, draw));
    if ($('#r-to')) $('#r-to').onclick = go(() => pickAccount(f.toAcct, id => { f.toAcct = id; draw(); }, draw));
    if ($('#r-plan')) $('#r-plan').onclick = go(() => pickPlan(a, f.plan, id => { f.plan = id; draw(); }, draw));
    if ($('#x-unlock')) $('#x-unlock').onclick = go(() => { (grp || [x]).forEach(z => { delete z.rc; }); save(); locked = false; toast('已解除鎖定'); draw(); });
    $('#x-cancel').onclick = closeSheet;
    if ($('#x-save')) $('#x-save').onclick = () => {
      keep();
      const err = m => { $('#x-err').textContent = m; };
      const famt = rC(parseFloat(f.amount), tc);
      if (!(famt > 0)) return err('請輸入金額');
      if (!f.date) return err('請選日期');
      if (f.type === 'transfer' && (!f.acct || !f.toAcct)) return err('轉帳要選轉出和轉進的帳戶');
      if (f.type === 'transfer' && f.acct === f.toAcct) return err('轉出和轉進不能是同一個帳戶');
      if (tac && tac !== ac && !(parseFloat(f.toAmt) > 0)) return err(`請填轉進去的${curInfo(tac).name}金額`);
      const isExp = f.type === 'expense', other = isExp && f.mode === 'other', multi = isExp && f.splits.length > 1;
      if (ac !== HOME && tc !== ac) return err(`這個帳戶是${curInfo(ac).name}，幣別要一樣（或換一個帳戶）`);
      const none = foreign && f.fxMode === 'none' && ac === tc;
      if (foreign && !none && !(f.rate > 0)) return err('還沒有匯率：點「匯率」抓一下或自己打');
      if (none && f.mode === 'split') return err('不轉換的外幣帳不能分帳，請把匯率改成自動或自己打');
      if (multi && Math.abs(sumOf(f.splits, s => +s.amt || 0) - famt) > 0.009) return err(`拆分類的金額加起來（${mf(sumOf(f.splits, s => +s.amt || 0))}）要等於總額，點「分類」改`);
      if (isExp && f.mode === 'split' && shareSum(f) > famt + 0.001) return err('別人要還的金額比總額還多，點「分帳」改');
      if (other && !f.owedTo.trim()) return err('請在「分帳」填誰先幫你付');
      const amount = foreign && ac === HOME ? r2(famt * f.rate) : famt;      // 存的是帳戶幣別的金額
      const acc = acctOf(f.acct);
      const data = { type: f.type, amount, cat: f.type === 'transfer' ? 'transfer' : multi ? f.splits[0].cat : f.cat, sub: f.type === 'transfer' ? '' : multi ? (f.splits[0].sub || '') : f.sub,
        acct: other ? '' : f.acct, toAcct: f.type === 'transfer' ? f.toAcct : '', plan: isExp && !other && acc && acc.type === 'credit' ? f.plan : '',
        date: f.date, merchant: f.type === 'transfer' ? '' : (f.merchant || '').trim(), note: (f.note || '').trim() };
      if (tac && tac !== ac) data.toAmt = rC(parseFloat(f.toAmt), tac);
      if (foreign) { data.cur = tc; if (ac === HOME) data.famt = famt; if (none) data.nocv = true; else { data.rate = +f.rate; data.fxm = f.fxMode; } }
      if (multi) data.splits = f.splits.map(s => ({ cat: s.cat, sub: s.sub || '', amt: rC(+s.amt || 0, tc), ...(bizOn ? { own: s.own || f.own } : {}) }));
      if (bizOn && f.type !== 'transfer') data.own = multi ? (f.splits[0].own || f.own) : f.own;
      if (isExp && f.proj && f.proj !== PROJ_DAILY) data.proj = f.proj;
      const toH = v => foreign && !none ? r2(v * f.rate) : r2(v);          // 分帳一律存主要貨幣（應收應付才加得起來）
      if (isExp && f.mode === 'split') { const sh = f.share.filter(s => (s.who || '').trim() && +s.amt > 0).map(s => ({ who: s.who.trim(), amt: toH(+s.amt) })); if (sh.length) data.share = sh; }
      if (other) data.owedTo = f.owedTo.trim();
      if (isExp && f.items.length) data.items = f.items;
      if (f.photo || hadPhoto) data.photo = true;
      const n = isExp && !other && f.mode !== 'split' && acc && acc.type === 'credit' && tc === HOME ? (+f.inst.n || 0) : 0;
      const MANAGED = ['splits', 'share', 'owedTo', 'proj', 'inst', 'rc', 'id', 'cur', 'famt', 'rate', 'nocv', 'fxm', 'toAmt', 'items', 'photo', 'auto'];   // v3.14 auto：存檔就算確認
      const keepOld = first ? Object.fromEntries(Object.entries(first).filter(([k]) => !MANAGED.includes(k) && !(k in data))) : { t: Date.now(), by: getMe() };
      if (!first && isExp && n <= 1 && !window.__dupOK && typeof findDup === 'function') { const dup = findDup(data); if (dup) { askDup(dup); return; } }   // v3.14 防重複
      const rp = window.__dupReplace || ''; window.__dupOK = false; window.__dupReplace = '';
      if (rp) db.expenses = db.expenses.filter(z => z.id !== rp);
      const id0 = first ? first.id : (rp || uid());
      db.expenses = db.expenses.filter(z => !oldIds.has(z.id));
      if (n > 1) {
        const g = (first && first.inst && first.inst.g) || uid(), fe = r2(+f.inst.fee || 0), tot = r2(amount + fe), per = r2(tot / n);
        for (let k = 0; k < n; k++) db.expenses.push({ ...keepOld, ...data, id: k === 0 ? id0 : uid(), amount: k < n - 1 ? per : r2(tot - per * (n - 1)), date: addMonthC(f.date, k), inst: { g, k: k + 1, n, total: amount, fee: fe } });
      } else db.expenses.push({ ...keepOld, ...data, id: id0 });
      if (first && first.auto && first.card && data.acct) (db.cardMap = db.cardMap || {})[first.card] = data.acct;   // v3.14.1 記住這張卡是哪個帳戶
      if (f.photo) photoPut(id0, f.photo);
      if (data.merchant && !SHOPS().some(s => s.name.toLowerCase() === data.merchant.toLowerCase())) SHOPS().push({ id: uid(), name: data.merchant });   // 自己打的新商店加進清單
      save(); closeSheet(); moneyMonth = data.date.slice(0, 7); renderMoney(); toast(n > 1 ? `記好了，分 ${n} 期` : '記好了');
    };
    if ($('#x-del')) $('#x-del').onclick = () => {
      $('#x-del').outerHTML = `<button class="txt deltxt" id="x-del2">確定刪除${grp ? `（${grp.length} 期）` : ''}</button>`;
      $('#x-del2').onclick = () => { db.expenses = db.expenses.filter(z => !oldIds.has(z.id)); if (hadPhoto) photoDel(first.id); save(); closeSheet(); renderMoney(); toast('已刪除'); };
    };
  };
  draw();
}


// ---- 拆成多個分類 ----
function pickSplits(f, back) {
  const mf = n => moneyC(n, f.cur || HOME);
  const total = r2(parseFloat(f.amount) || 0);
  if (f.splits.length < 2) f.splits = [{ cat: f.cat, sub: f.sub, amt: total, own: f.own }, { cat: catFor(f.own, f.cat) || f.cat, sub: '', amt: 0, own: f.own }];
  const draw = () => {
    const used = r2(sumOf(f.splits, s => +s.amt || 0)), left = r2(total - used);
    openSheet(`<div class="shead"><button class="txt" id="sp-back">‹ 返回</button><b>拆成多個分類</b><button class="txt strong" id="sp-ok">完成</button></div>
      <p class="hint">同一張發票、同一個時間，只是金額分到不同分類。例如大賣場 ${mf(total)}：生鮮食品一部分、日用品一部分。</p>
      <div class="list">${f.splits.map((s, i) => `<div class="lrow sprow"><button type="button" class="lv lvbtn" data-c="${i}">${catIcon(s.cat, 'ci sm')} ${esc(catInfo(s.cat).name)}${subName(s.cat, s.sub) ? ' › ' + esc(subName(s.cat, s.sub)) : ''}</button>
        <input class="sp-amt" data-i="${i}" type="number" ${amtAttrsC(f.cur || HOME)} min="0" value="${s.amt || ''}" placeholder="0">${bizOn ? `<button type="button" class="pickbtn sp-own" data-w="${i}">${s.own === 'biz' ? '💼 公司' : '🏠 家裡'}</button>` : ''}<button type="button" class="sp-del" data-d="${i}" aria-label="拿掉">✕</button></div>`).join('')}</div>
      <div class="btns"><button id="sp-add">＋ 再加一個分類</button></div>
      <div class="card"><div class="mbal" style="border:0;margin:0;padding:0"><span>總額</span><b>${mf(total)}</b></div>
        <div class="mbal"><span>${left === 0 ? '剛好分完 ✓' : left > 0 ? '還沒分到的' : '分太多了'}</span><b class="${left === 0 ? 'pos' : 'neg'}" id="sp-left">${mf(Math.abs(left))}</b></div></div>
      <p class="hint">只剩一個分類時按「完成」就會變回一般的一筆。</p><p class="err" id="sp-err"></p>`);
    const keep = () => $('#sheet').querySelectorAll('.sp-amt').forEach(i => { f.splits[+i.dataset.i].amt = parseFloat(i.value) || 0; });
    $('#sheet').querySelectorAll('.sp-amt').forEach(i => i.oninput = () => { keep(); const l = r2(total - sumOf(f.splits, s => +s.amt || 0)); const e = $('#sp-left'); e.textContent = mf(Math.abs(l)); e.className = l === 0 ? 'pos' : 'neg'; e.previousElementSibling.textContent = l === 0 ? '剛好分完 ✓' : l > 0 ? '還沒分到的' : '分太多了'; });
    $('#sheet').querySelectorAll('[data-c]').forEach(b => b.onclick = () => { keep(); const s = f.splits[+b.dataset.c]; pickCatOwn(s.own, 'expense', s.cat, s.sub, (k, sb) => { s.cat = k; s.sub = sb; draw(); }, draw); });
    $('#sheet').querySelectorAll('[data-w]').forEach(b => b.onclick = () => { keep(); const s = f.splits[+b.dataset.w]; s.own = s.own === 'biz' ? 'home' : 'biz'; if (catBiz(s.cat) !== (s.own === 'biz')) { s.cat = catFor(s.own); s.sub = ''; } draw(); });
    $('#sheet').querySelectorAll('[data-d]').forEach(b => b.onclick = () => { keep(); f.splits.splice(+b.dataset.d, 1); draw(); });
    $('#sp-add').onclick = () => { keep(); const l = r2(total - sumOf(f.splits, s => +s.amt || 0)); f.splits.push({ cat: catFor(f.own), sub: '', amt: l > 0 ? l : 0, own: f.own }); draw(); };
    $('#sp-back').onclick = () => { keep(); if (f.splits.length < 2) { const s = f.splits[0]; if (s) { f.cat = s.cat; f.sub = s.sub; } f.splits = []; } back(); };
    $('#sp-ok').onclick = () => {
      keep(); f.splits = f.splits.filter(s => +s.amt > 0 || f.splits.length === 1);
      if (f.splits.length < 2) { const s = f.splits[0]; if (s) { f.cat = s.cat; f.sub = s.sub; } f.splits = []; return back(); }
      const l = r2(total - sumOf(f.splits, s => +s.amt || 0));
      if (l !== 0) { $('#sp-err').textContent = `加起來要等於總額（${l > 0 ? '還差' : '多了'} ${mf(Math.abs(l))}）`; return; }
      f.cat = f.splits[0].cat; f.sub = f.splits[0].sub; back();
    };
  };
  draw();
}

// ---- 分帳／代墊／別人先付 ----
function pickShare(f, back) {
  const mf = n => moneyC(n, f.cur || HOME);
  const total = r2(parseFloat(f.amount) || 0);
  const draw = () => {
    const others = shareSum(f), mine = r2(total - others);
    openSheet(`<div class="shead"><button class="txt" id="sh-back">‹ 返回</button><b>分帳／代墊</b><button class="txt strong" id="sh-ok">完成</button></div>
      <div class="seg seg3 shmode">${[['none', '只有我'], ['split', '我先付'], ['other', '別人先付']].map(([k, n]) => `<button type="button" data-m="${k}" class="${f.mode === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      ${f.mode === 'none' ? '<p class="hint">整筆都是你自己的支出。</p>'
      : f.mode === 'split' ? `<p class="hint">你先付了 ${mf(total)}，有人要還你。別人要還的部分記成「應收」，<b>不算你的支出</b>；對方還錢時到「應收／應付」按「收到還款」沖銷。</p>
        <div class="list">${f.share.map((s, i) => `<div class="lrow sprow"><input class="sh-who" data-i="${i}" list="sh-people" value="${esc(s.who || '')}" placeholder="誰要還你"><input class="sh-amt" data-i="${i}" type="number" ${amtAttrsC(f.cur || HOME)} min="0" value="${s.amt || ''}" placeholder="金額"><button type="button" class="sp-del" data-d="${i}" aria-label="拿掉">✕</button></div>`).join('')}</div>
        <datalist id="sh-people">${peopleOpts()}</datalist>
        <div class="btns"><button id="sh-add">＋ 再加一個人</button><button id="sh-even">平分（我也算一份）</button><button id="sh-all">全部都是別人的（幫人代墊）</button></div>
        <div class="card"><div class="mbal" style="border:0;margin:0;padding:0"><span>總額（從你的帳戶付出去）</span><b>${mf(total)}</b></div>
          <div class="mbal"><span>別人要還你（應收）</span><b class="pos" id="sh-o">${mf(others)}</b></div>
          <div class="mbal"><span>你自己的支出</span><b class="${mine < 0 ? 'neg' : ''}" id="sh-m">${mf(mine)}</b></div></div>`
      : `<p class="hint">別人先幫你付了這筆。算你的支出，但<b>不會從你的帳戶扣錢</b>，會記成「應付」；你還錢時到「應收／應付」按「我還錢」。</p>
        <label>誰先幫你付的</label><input id="sh-ow" list="sh-people" value="${esc(f.owedTo || '')}" placeholder="例如：媽媽"><datalist id="sh-people">${peopleOpts()}</datalist>`}
      <p class="err" id="sh-err"></p>`);
    const keep = () => {
      $('#sheet').querySelectorAll('.sh-who').forEach(i => { f.share[+i.dataset.i].who = i.value; });
      $('#sheet').querySelectorAll('.sh-amt').forEach(i => { f.share[+i.dataset.i].amt = parseFloat(i.value) || 0; });
      if ($('#sh-ow')) f.owedTo = $('#sh-ow').value;
    };
    const live = () => { keep(); const o = shareSum(f); $('#sh-o').textContent = mf(o); $('#sh-m').textContent = mf(r2(total - o)); };
    $('#sheet').querySelectorAll('.sh-amt').forEach(i => i.oninput = live);
    $('#sheet .shmode').onclick = e => { const b = e.target.closest('button'); if (!b) return; keep(); f.mode = b.dataset.m; if (f.mode === 'split' && !f.share.length) f.share = [{ who: '', amt: '' }]; draw(); };
    if ($('#sh-add')) $('#sh-add').onclick = () => { keep(); f.share.push({ who: '', amt: '' }); draw(); };
    if ($('#sh-even')) $('#sh-even').onclick = () => { keep(); const n = f.share.length + 1, each = r2(total / n); f.share.forEach(s => { s.amt = each; }); draw(); };
    if ($('#sh-all')) $('#sh-all').onclick = () => { keep(); if (f.share.length === 1) f.share[0].amt = total; else { const each = r2(total / f.share.length); f.share.forEach((s, i) => { s.amt = i < f.share.length - 1 ? each : r2(total - each * (f.share.length - 1)); }); } draw(); };
    $('#sheet').querySelectorAll('[data-d]').forEach(b => b.onclick = () => { keep(); f.share.splice(+b.dataset.d, 1); if (!f.share.length) f.mode = 'none'; draw(); });
    $('#sh-back').onclick = () => { keep(); back(); };
    $('#sh-ok').onclick = () => {
      keep();
      if (f.mode === 'split') {
        f.share = f.share.filter(s => (s.who || '').trim() || +s.amt > 0);
        if (f.share.some(s => !(s.who || '').trim())) return $('#sh-err').textContent = '每一行都要填名字';
        if (f.share.some(s => !(+s.amt > 0))) return $('#sh-err').textContent = '每一行都要填金額';
        if (shareSum(f) > total + 0.001) return $('#sh-err').textContent = '別人要還的加起來比總額還多';
        if (!f.share.length) f.mode = 'none';
        f.owedTo = '';
      } else if (f.mode === 'other') { if (!f.owedTo.trim()) return $('#sh-err').textContent = '請填是誰先幫你付的'; f.share = []; f.inst = { n: 0, fee: 0 }; }
      else { f.share = []; f.owedTo = ''; }
      if (f.mode === 'split') f.inst = { n: 0, fee: 0 };
      back();
    };
  };
  draw();
}

// ---- 分期 ----
function pickInst(f, back) {
  const total = r2(parseFloat(f.amount) || 0);
  const draw = () => {
    const n = +f.inst.n || 0, fee = +f.inst.fee || 0, tot = r2(total + fee), per = n > 1 ? r2(tot / n) : 0;
    openSheet(`<div class="shead"><button class="txt" id="in-back">‹ 返回</button><b>分期付款</b><button class="txt strong" id="in-ok">完成</button></div>
      <p class="hint">信用卡分期：存檔時會一次排好每個月一期，信用卡欠款每個月增加一期，統計也是每個月算一期。</p>
      <label>分幾期</label>
      <div class="instgrid">${[0, 3, 6, 10, 12, 18, 24, 36].map(k => `<button type="button" data-n="${k}" class="${n === k || (!n && !k) ? 'on' : ''}">${k ? k + ' 期' : '不分期'}</button>`).join('')}</div>
      <div class="inl"><span>或自己打</span><input id="in-n" type="number" inputmode="numeric" min="2" max="120" value="${n > 1 && ![3, 6, 10, 12, 18, 24, 36].includes(n) ? n : ''}" placeholder="期數"><span>期</span></div>
      ${n > 1 ? `<label>手續費／利息（全部加起來，沒有就不填）</label><input id="in-fee" type="number" ${amtAttrs()} min="0" value="${fee || ''}" placeholder="0">
      <div class="card"><div class="mbal" style="border:0;margin:0;padding:0"><span>消費金額</span><b>${money(total)}</b></div>
        ${fee ? `<div class="mbal"><span>總共要付</span><b>${money(tot)}</b></div>` : ''}
        <div class="mbal"><span>每期</span><b>${money(per)}${r2(tot - per * (n - 1)) !== per ? `<small>（最後一期 ${money(r2(tot - per * (n - 1)))}）</small>` : ''}</b></div>
        <div class="mbal"><span>第一期 → 最後一期</span><b>${mdFmt(f.date)} → ${addMonthC(f.date, n - 1).slice(0, 7).replace('-', '/')}</b></div></div>` : ''}
      <p class="err" id="in-err"></p>`);
    const keep = () => { if ($('#in-fee')) f.inst.fee = parseFloat($('#in-fee').value) || 0; };
    $('#sheet .instgrid').onclick = e => { const b = e.target.closest('button'); if (!b) return; keep(); f.inst.n = +b.dataset.n; draw(); };
    $('#in-n').onchange = () => { keep(); const v = Math.round(+$('#in-n').value); if (v >= 2 && v <= 120) { f.inst.n = v; draw(); } };
    if ($('#in-fee')) $('#in-fee').onchange = () => { keep(); draw(); };
    $('#in-back').onclick = () => { keep(); back(); };
    $('#in-ok').onclick = () => { keep(); const v = Math.round(+$('#in-n').value); if (v >= 2 && v <= 120) f.inst.n = v; if (!(f.inst.n > 1)) f.inst = { n: 0, fee: 0 }; back(); };
  };
  draw();
}

// ---- 選專案、專案管理 ----
function pickProject(cur, done, back) {
  openSheet(`<div class="shead"><button class="txt" id="pj-back">‹ 返回</button><b>選擇專案</b><button class="txt strong" id="pj-new">＋ 新增</button></div>
    <div class="list"><button class="lrow" data-id="${PROJ_DAILY}"><span class="ci" style="background:#F1EEE6">➖</span><span class="lv big">沒有專案<small>平常的支出</small></span>${cur === PROJ_DAILY ? '<span class="check">✓</span>' : ''}</button>${PROJS().filter(p => p.id !== PROJ_DAILY && (!p.done || p.id === cur)).map(p => `<button class="lrow" data-id="${p.id}"><span class="ci" style="background:#F1EEE6">${p.icon || '📁'}</span><span class="lv big">${esc(p.name)}${+p.budget ? `<small>${p.per === 'month' ? '每月' : '總'}預算 ${money(+p.budget)}</small>` : ''}</span>${p.id === cur ? '<span class="check">✓</span>' : ''}</button>`).join('')}</div>
    <p class="hint">例如「日本旅遊」：一樣記在「外食」分類，但會分開算，不會混進平常的生活費。</p>`);
  $('#pj-back').onclick = back;
  $('#pj-new').onclick = () => editProject(null, p => done(p.id), () => pickProject(cur, done, back));
  $('#sheet').querySelectorAll('[data-id]').forEach(b => b.onclick = () => done(b.dataset.id));
}
function manageProjects(back) {
  const mon = ymd(new Date()).slice(0, 7), cache = {}, again = () => manageProjects(back);
  const act = PROJS().filter(p => !p.done && p.id !== PROJ_DAILY), old = PROJS().filter(p => p.done && p.id !== PROJ_DAILY);   // v3.20 上面預算、下面專案
  openSheet(`<div class="shead"><button class="txt" id="pm-close">完成</button><b>專案與預算</b><button class="txt strong" id="pm-add">＋ 新增</button></div>
    <div class="btns"><button class="primary" id="pm-alloc">💰 分配預算</button></div>
    <div class="sec">預算（${+mon.slice(5, 7)}月）</div>
    <div class="buds">${BUDS().map(b => `<button class="bud" data-bid="${b.id}">${budRow(b, mon, cache)}</button>`).join('')}</div>
    <p class="hint">每個預算綁幾個支出分類；沒綁到、也沒選專案的支出都算「日常開銷」。點一個預算可以改。</p>
    <div class="sec">專案</div>
    ${act.length ? `<div class="buds">${act.map(p => `<button class="bud" data-id="${p.id}">${budgetBar(p, mon)}</button>`).join('')}</div>` : '<p class="empty">還沒有專案。旅遊、裝潢這種要分開算的，按右上角「＋ 新增」。</p>'}
    ${old.length ? `<div class="sec">已結束</div><div class="list">${old.map(p => `<button class="lrow" data-id="${p.id}"><span class="ci" style="background:#F1EEE6">${p.icon || '📁'}</span><span class="lv big">${esc(p.name)}<small>花了 ${money(projSpent({ ...p, per: 'total' }, mon))}</small></span><span class="chev">›</span></button>`).join('')}</div>` : ''}`);
  $('#pm-close').onclick = () => { closeSheet(); if (back) back(); else renderMoney(); };
  $('#pm-alloc').onclick = () => openAlloc(again);
  $('#pm-add').onclick = () => {
    openSheet(`<div class="shead"><button class="txt" id="pa-back">‹ 返回</button><b>新增</b><span style="width:52px"></span></div>
      <div class="list"><button class="lrow" id="pa-b"><span class="ci">💰</span><span class="lv big">預算<small>每個月要用的錢，例如帳單／水電、房租、儲蓄</small></span><span class="chev">›</span></button>
        <button class="lrow" id="pa-p"><span class="ci">📁</span><span class="lv big">專案<small>旅遊、裝潢這種要分開算的</small></span><span class="chev">›</span></button></div>`);
    $('#pa-back').onclick = again; $('#pa-b').onclick = () => editBudget(null, again); $('#pa-p').onclick = () => editProject(null, again, again);
  };
  $('#sheet').querySelectorAll('[data-bid]').forEach(x => x.onclick = () => editBudget(BUDS().find(z => z.id === x.dataset.bid), again));
  $('#sheet').querySelectorAll('[data-id]').forEach(b => b.onclick = () => openProject(PROJS().find(p => p.id === b.dataset.id), mon, again));
}
function openProject(p, month, back) {
  month = month || ymd(new Date()).slice(0, 7);
  const rows = db.expenses.filter(x => inProj(p, x, month)).sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : (b.t || 0) - (a.t || 0));
  const by = {}; rows.forEach(x => expParts(x).forEach(q => { if (q.amount > 0) by[q.cat] = (by[q.cat] || 0) + q.amount; }));
  const tot = sumOf(Object.values(by));
  const [y, m] = month.split('-').map(Number);
  openSheet(`<div class="shead"><button class="txt" id="po-back">‹ 返回</button><b>${p.icon || '📁'} ${esc(p.name)}</b><button class="txt strong" id="po-edit">編輯</button></div>
    ${p.per === 'month' ? `<div class="monnav"><button class="arrow" id="po-prev">‹</button><b>${y}年${m}月</b><button class="arrow" id="po-next">›</button></div>` : `<p class="hint" style="text-align:center">${p.start || '一開始'} ～ ${p.end || '現在'}</p>`}
    <div class="bud solo">${budgetBar(p, month)}</div>
    <div class="sec">依分類</div>
    ${Object.keys(by).length ? Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, v], i) => `<div class="srank"><span class="sl">${catIcon(k, 'ci sm')} ${esc(catInfo(k).name)}</span><b>${money(v)}</b>
      <div class="bar"><i style="width:${tot ? v / tot * 100 : 0}%;background:${CHART_COLORS[i % CHART_COLORS.length]}"></i></div></div>`).join('') : '<p class="empty">還沒有記在這個專案的支出</p>'}
    ${rows.length ? `<div class="sec">明細（${rows.length} 筆）</div>${rows.slice(0, 80).map(xrowHtml).join('')}` : ''}`);
  $('#po-back').onclick = back;
  $('#po-edit').onclick = () => editProject(p, () => openProject(p, month, back), () => openProject(p, month, back));
  if ($('#po-prev')) { $('#po-prev').onclick = () => openProject(p, ymd(new Date(y, m - 2, 1)).slice(0, 7), back); $('#po-next').onclick = () => openProject(p, ymd(new Date(y, m, 1)).slice(0, 7), back); }
  $('#sheet').querySelectorAll('.xrow').forEach(b => b.onclick = () => { const x = db.expenses.find(z => z.id === b.dataset.id); if (x) openTx(x); });
}
function editProject(p, saved, back) {
  const isNew = !p;
  const v = { name: '', icon: '✈️', budget: '', per: 'total', start: '', end: '', done: false, cur: HOME, fx: 'auto', rate: '', ...(p || {}) };
  if (!v.cur) v.cur = HOME;
  const draw = () => {
    const foreign = v.cur !== HOME, bc = foreign && v.fx === 'none' ? v.cur : HOME;
    openSheet(`<div class="shead"><button class="txt" id="pe-back">‹ 返回</button><b>${isNew ? '新增專案' : '修改專案'}</b><button class="txt strong" id="pe-save">儲存</button></div>
      <label>名字</label><input id="pe-name" value="${esc(v.name)}" placeholder="例如：日本旅遊、裝潢、健身房與健康">
      <label>圖示</label><div class="iconpick">${PROJ_ICONS.map(i => `<button type="button" data-i="${i}" class="${v.icon === i ? 'on' : ''}">${i}</button>`).join('')}</div>
      <label>這個專案通常用什麼錢</label><select id="pe-cur">${curOptions(v.cur)}</select>
      ${foreign ? `<label>換算成${curInfo(HOME).name}</label><div class="seg seg3 pefx">${[['auto', '自動匯率'], ['manual', '自己打'], ['none', '不轉換']].map(([k, n]) => `<button type="button" data-f="${k}" class="${v.fx === k ? 'on' : ''}">${n}</button>`).join('')}</div>
        ${v.fx === 'manual' ? `<label>1 ${v.cur} ＝ 幾 ${HOME}</label><input id="pe-rate" type="number" inputmode="decimal" step="any" value="${v.rate || ''}" placeholder="${fxToday(v.cur) ? +fxToday(v.cur).toPrecision(4) : ''}">` : ''}
        <p class="hint">${v.fx === 'none' ? `記帳只用${curInfo(v.cur).name}，預算也用${curInfo(v.cur).name}算；要用${curInfo(v.cur).name}帳戶（例如${curInfo(v.cur).name}現金）付。刷${curInfo(HOME).name}卡的還是會換算。` : `記這個專案時預設用${curInfo(v.cur).name}，自動換成${curInfo(HOME).name}算預算和報表；每一筆都可以改匯率（例如照信用卡帳單）。`}</p>` : ''}
      <label>預算怎麼算</label><div class="seg seg2 peper">${[['month', '每個月'], ['total', '整個專案一個總額']].map(([k, n]) => `<button type="button" data-p="${k}" class="${v.per === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <label>預算（${curInfo(bc).sym}，不填＝不設預算）</label><input id="pe-bud" type="number" ${amtAttrsC(bc)} min="0" value="${v.budget || ''}" placeholder="例如：${curInfo(bc).dec ? '3000' : '50000'}">
      ${v.per === 'total' ? `<div class="row2"><div><label>開始（可以不填）</label><input id="pe-s" type="date" value="${v.start || ''}"></div><div><label>結束（可以不填）</label><input id="pe-e" type="date" value="${v.end || ''}"></div></div>
        <p class="hint">有填日期的話，只算這段期間的支出。</p>` : '<p class="hint">每個月 1 號重新算。</p>'}
      ${!isNew && p.id !== PROJ_DAILY ? `<label class="check"><input type="checkbox" id="pe-done"${v.done ? ' checked' : ''}> 這個專案已經結束（記錄時不再出現）</label>
        <div class="btns"><button class="danger" id="pe-del">刪除這個專案</button></div><p class="hint">刪除後，記在這個專案的帳會回到「日常開銷」，帳不會被刪。</p>` : ''}
      <p class="err" id="pe-err"></p>`);
    const keep = () => { v.name = $('#pe-name').value; v.budget = $('#pe-bud').value; v.cur = $('#pe-cur').value; if ($('#pe-rate')) v.rate = $('#pe-rate').value; if ($('#pe-s')) { v.start = $('#pe-s').value; v.end = $('#pe-e').value; } if ($('#pe-done')) v.done = $('#pe-done').checked; };
    $('#sheet .iconpick').onclick = e => { const b = e.target.closest('button'); if (!b) return; keep(); v.icon = b.dataset.i; draw(); };
    $('#sheet .peper').onclick = e => { const b = e.target.closest('button'); if (!b) return; keep(); v.per = b.dataset.p; draw(); };
    if ($('#sheet .pefx')) $('#sheet .pefx').onclick = e => { const b = e.target.closest('button'); if (!b) return; keep(); v.fx = b.dataset.f; draw(); };
    $('#pe-cur').onchange = () => { keep(); if (v.cur !== HOME && !fxToday(v.cur)) fetchRates(); draw(); };
    $('#pe-back').onclick = back;
    $('#pe-save').onclick = () => {
      keep(); const name = v.name.trim(); if (!name) return $('#pe-err').textContent = '請填名字';
      if (v.per === 'total' && v.start && v.end && v.end < v.start) return $('#pe-err').textContent = '結束日期要在開始之後';
      const foreign = v.cur !== HOME;
      if (foreign && v.fx === 'manual' && !(parseFloat(v.rate) > 0)) return $('#pe-err').textContent = '請打匯率';
      const data = { name, icon: v.icon, budget: parseFloat(v.budget) || 0, per: v.per, start: v.per === 'total' ? v.start : '', end: v.per === 'total' ? v.end : '', done: !!v.done,
        cur: foreign ? v.cur : '', fx: foreign ? v.fx : '', rate: foreign && v.fx === 'manual' ? parseFloat(v.rate) : '' };
      let obj = p; if (isNew) { obj = { id: uid(), ...data }; PROJS().push(obj); } else Object.assign(p, data);
      save(); toast('已儲存'); saved(obj);
    };
    if ($('#pe-del')) $('#pe-del').onclick = () => { $('#pe-del').outerHTML = '<button class="danger" id="pe-del2">確定刪除</button>';
      $('#pe-del2').onclick = () => { db.expenses.forEach(x => { if (x.proj === p.id) delete x.proj; }); db.projects = PROJS().filter(z => z !== p); if (statProj === p.id) statProj = ''; save(); toast('已刪除'); manageProjects(); }; };
  };
  draw();
}

// ---- 統計頁：專案篩選、依專案＋預算 ----
function statExtras() {
  const sel = $('#st-proj'); if (!sel) return;
  const subMode = statBy === 'sub';   // v3.26 訂閱：不用支出／收入和專案篩選
  document.querySelector('.st-own').style.display = bizOn ? '' : 'none';   // v3.28
  document.querySelector('.st-kind').style.display = subMode ? 'none' : ''; document.querySelector('.projbar').style.display = subMode ? 'none' : '';
  if (subMode) return renderSubs();
  if (statProj && !PROJS().some(p => p.id === statProj)) statProj = '';
  sel.innerHTML = `<option value="">全部專案</option>` + PROJS().map(p => `<option value="${p.id}"${p.id === statProj ? ' selected' : ''}>${p.icon || '📁'} ${esc(p.name)}</option>`).join('');
  sel.onchange = () => { statProj = sel.value; renderMoney(); };
  statFxCard();
  if (statBy === 'proj' && statKind === 'expense') {
    const act = PROJS().filter(p => !p.done && p.id !== PROJ_DAILY && (!statProj || p.id === statProj));
    $('#money-stat-body').insertAdjacentHTML('beforeend', `<div class="sec">預算</div><div class="buds">${act.map(p => `<button class="bud" data-pj="${p.id}">${budgetBar(p, moneyMonth)}</button>`).join('')}</div>
      <div class="btns"><button id="st-pm">📁 管理專案與預算</button></div>`);
    $('#money-stat-body').querySelectorAll('[data-pj]').forEach(b => b.onclick = () => openProject(PROJS().find(p => p.id === b.dataset.pj), moneyMonth, () => { closeSheet(); renderMoney(); }));
    $('#st-pm').onclick = () => manageProjects();
  }
}
const statLabel = k => { if (k === PROJ_DAILY) return `<span class="ci sm" style="background:#F1EEE6">➖</span> 沒有專案`; const p = projInfo(k); return `<span class="ci sm" style="background:#F1EEE6">${p.icon || '📁'}</span> ${esc(p.name)}`; };

// ---- 帳戶頁：預算、應收應付的小卡 ----
function homeExtras() {
  const mon = ymd(new Date()).slice(0, 7);
  const buds = PROJS().filter(p => !p.done && p.id !== PROJ_DAILY && +p.budget > 0), bb = BUDS().filter(b => +b.target > 0 || budAlloc(b.id, mon) > 0), bc = {};   // v3.20
  const d = debtTotals();
  let h = '';
  if (buds.length || bb.length) h += `<div class="sec acc-sec"><span>📁 預算</span><button class="txt strong hx" data-hx="proj">全部 ›</button></div><div class="buds">${bb.map(b => `<button class="bud hx" data-hx="proj">${budRow(b, mon, bc)}</button>`).join('')}${buds.map(p => `<button class="bud hx" data-hx="pj" data-id="${p.id}">${budgetBar(p, mon)}</button>`).join('')}</div>`;
  if (d.recv || d.pay) h += `<button class="card hx debtcard" data-hx="debt"><span>🤝 應收／應付</span><span>${d.recv ? `別人欠我 <b class="pos">${money(d.recv)}</b>` : ''}${d.recv && d.pay ? '　' : ''}${d.pay ? `我欠別人 <b class="neg">${money(d.pay)}</b>` : ''}</span><span class="chev">›</span></button>`;
  return h;
}
function homeClick(e) {
  const b = e.target.closest('.hx'); if (!b) return false;
  if (dashClick(b)) return true;
  const back = () => { closeSheet(); renderMoney(); };
  if (b.dataset.hx === 'proj') manageProjects();
  else if (b.dataset.hx === 'pj') openProject(PROJS().find(p => p.id === b.dataset.id), null, back);
  else if (b.dataset.hx === 'debt') openDebts();
  return true;
}

// ---- 應收／應付清單 ----
function openDebts(back) {
  const L = Object.values(ledger()), d = debtTotals();
  const open = L.filter(p => p.recv || p.pay).sort((a, b) => (b.recv + b.pay) - (a.recv + a.pay)), clear = L.filter(p => !p.recv && !p.pay);
  const line = p => `<button class="lrow" data-who="${esc(p.who)}"><span class="ci" style="background:#F3E7D3">🤝</span><span class="lv big">${esc(p.who)}<small>${[p.recv > 0 ? `欠我 ${money(p.recv)}` : '', p.pay > 0 ? `我欠 ${money(p.pay)}` : '', p.recv < 0 ? `多還了我 ${money(-p.recv)}` : '', p.pay < 0 ? `我多還了 ${money(-p.pay)}` : ''].filter(Boolean).join('・') || '已結清'}</small></span><span class="chev">›</span></button>`;
  openSheet(`<div class="shead"><button class="txt" id="db-close">完成</button><b>應收／應付</b><button class="txt strong" id="db-add">＋ 新增</button></div>
    <div class="card"><div class="mbal" style="border:0;margin:0;padding:0"><span>別人欠我（應收）</span><b class="pos">${money(d.recv)}</b></div><div class="mbal"><span>我欠別人（應付）</span><b class="neg">${money(d.pay)}</b></div></div>
    <p class="hint">幫人代墊、分帳、借錢都記在這裡，<b>不算收入也不算支出</b>，月報表不會被扭曲。對方還錢時點他的名字 →「收到還款」沖銷。</p>
    ${open.length ? `<div class="list">${open.map(line).join('')}</div>` : '<p class="empty">目前沒有人欠你、你也沒欠別人</p>'}
    ${clear.length ? `<div class="sec">已結清</div><div class="list">${clear.map(line).join('')}</div>` : ''}`);
  $('#db-close').onclick = () => { closeSheet(); if (back) back(); else renderMoney(); };
  $('#db-add').onclick = () => openDebt(null, { dir: 'lend' }, () => openDebts(back));
  $('#sheet').querySelectorAll('[data-who]').forEach(b => b.onclick = () => openPerson(b.dataset.who, () => openDebts(back)));
}
function openPerson(who, back) {
  const p = ledger()[who] || { who, recv: 0, pay: 0, rows: [] };
  const rows = p.rows.slice().sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : (b.t || 0) - (a.t || 0));
  const me = () => openPerson(who, back);
  openSheet(`<div class="shead"><button class="txt" id="pp2-back">‹ 返回</button><b>${esc(who)}</b><span></span></div>
    <div class="card"><div class="mbal" style="border:0;margin:0;padding:0"><span>${esc(who)} 欠我</span><b class="${p.recv > 0 ? 'pos' : ''}">${money(Math.max(0, p.recv))}</b></div><div class="mbal"><span>我欠 ${esc(who)}</span><b class="${p.pay > 0 ? 'neg' : ''}">${money(Math.max(0, p.pay))}</b></div></div>
    <div class="btns">${p.recv > 0 ? `<button class="primary" id="pp2-col">✓ 收到還款（沖銷 ${money(p.recv)}）</button>` : ''}${p.pay > 0 ? `<button class="primary" id="pp2-pay">我還錢（${money(p.pay)}）</button>` : ''}
      <button id="pp2-lend">借錢給 ${esc(who)}</button><button id="pp2-bor">跟 ${esc(who)} 借錢</button></div>
    <div class="sec">紀錄</div>${rows.map(xrowHtml).join('') || '<p class="empty">沒有紀錄</p>'}`);
  $('#pp2-back').onclick = back;
  if ($('#pp2-col')) $('#pp2-col').onclick = () => openDebt(null, { dir: 'collect', who, amount: p.recv }, me);
  if ($('#pp2-pay')) $('#pp2-pay').onclick = () => openDebt(null, { dir: 'payback', who, amount: p.pay }, me);
  $('#pp2-lend').onclick = () => openDebt(null, { dir: 'lend', who }, me);
  $('#pp2-bor').onclick = () => openDebt(null, { dir: 'borrow', who }, me);
  $('#sheet').querySelectorAll('.xrow').forEach(b => b.onclick = () => { const x = db.expenses.find(z => z.id === b.dataset.id); if (!x) return; if (txType(x) === 'debt') openDebt(x, null, me); else openExpense(x); });
}
// ---- 借出／收回／借入／還錢（一筆） ----
function openDebt(x, preset, back, conv) {
  const isNew = !x;
  const f = Object.assign({ dir: 'lend', who: '', amount: '', acct: (db.accounts.find(a => a.type === 'bank') || db.accounts[0] || {}).id || '', date: ymd(new Date()), note: '' }, preset || {}, x || {});
  let locked = !isNew && !!x.rc;
  const done = back || (() => { closeSheet(); renderMoney(); });
  const draw = () => {
    const a = acctOf(f.acct), outflow = f.dir === 'lend' || f.dir === 'payback';
    const CONV_DIR = { collect: '別人還我', payback: '我還別人' };   // v3.35.8 從「記一筆」切過來
    const TT4 = conv ? `<div class="seg ttype4 ttype">${[['expense', '支出'], ['income', '收入'], ['transfer', '轉帳'], ['debt', '🤝 還款']].map(([k, n]) => `<button type="button" data-t="${k}" class="${k === 'debt' ? 'on' : ''}">${n}</button>`).join('')}</div>` : '';
    const owe = conv ? Object.values(ledger()).filter(p => f.dir === 'collect' ? p.recv > 0 : p.pay > 0) : [];
    const CHIPS = owe.length ? `<div class="whochips">${owe.map(p => `<button type="button" class="pill${p.who === f.who ? ' on' : ''}" data-w="${esc(p.who)}">${esc(p.who)}<small>${f.dir === 'collect' ? '欠你' : '你欠'} ${money(f.dir === 'collect' ? p.recv : p.pay)}</small></button>`).join('')}</div>` : '';
    openSheet(`<div class="shead"><button class="txt" id="d-cancel">${back ? '‹ 返回' : '取消'}</button><b>${conv ? (conv.orig ? '修改這筆' : '新增一筆記錄') : isNew ? '借還款' : '修改借還款'}</b>${locked ? '<span class="muted">🔒</span>' : '<button class="txt strong" id="d-save">儲存</button>'}</div>
      ${locked ? '<div class="lockbar">🔒 這筆已經對帳，先鎖住了。<button class="txt strong" id="d-unlock">解除鎖定</button></div>' : ''}
      ${TT4}<div class="seg ddir${conv ? ' seg2' : ''}">${Object.entries(conv ? CONV_DIR : DEBT_DIR).map(([k, n]) => `<button type="button" data-d="${k}" class="${f.dir === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <p class="hint">${{ lend: '我借錢給別人 → 應收', collect: '別人還我錢 → 沖銷應收', borrow: '我跟別人借錢 → 應付', payback: '我還別人錢 → 沖銷應付' }[f.dir]}。不算收入也不算支出。</p>${conv ? CHIPS : ''}
      <div class="amtbox"><span>${CUR.sym}</span><input id="d-amt" type="number" ${amtAttrs()} min="0" value="${f.amount}" placeholder="${CUR.dec ? '0.00' : '0'}"></div>
      <div class="list">
        <div class="lrow"><span class="lk">${f.dir === 'lend' ? '借給' : f.dir === 'collect' ? '誰還的' : f.dir === 'borrow' ? '跟誰借' : '還給'}</span><input id="d-who" list="d-people" value="${esc(f.who)}" placeholder="名字"><datalist id="d-people">${peopleOpts()}</datalist></div>
        <button class="lrow" id="d-acct"><span class="lk">${outflow ? '從哪付' : '存進'}</span><span class="lv">${a ? ACCT_T[a.type].icon + ' ' + esc(a.name) : conv ? '<em>選擇帳戶</em>' : '<em>不經過帳戶（例如直接抵掉）</em>'}</span><span class="chev">›</span></button>
        <label class="lrow"><span class="lk">日期</span><input id="d-date" type="date" value="${f.date}"></label>
        <label class="lrow"><span class="lk">備註</span><input id="d-note" value="${esc(f.note || '')}" placeholder="可以不填"></label>
      </div><p class="err" id="d-err"></p>
      ${isNew || locked ? '' : '<div class="btns"><button class="danger" id="d-del">刪除這筆</button></div>'}`);
    const keep = () => { f.amount = $('#d-amt').value; f.who = $('#d-who').value; f.date = $('#d-date').value; f.note = $('#d-note').value; };
    $('#sheet .ddir').onclick = e => { const b = e.target.closest('button'); if (!b) return; keep(); f.dir = b.dataset.d; draw(); };
    $('#d-acct').onclick = () => { keep(); pickAccount(f.acct, id => { f.acct = f.acct === id ? '' : id; draw(); }, draw); };
    $('#d-cancel').onclick = () => back ? back() : closeSheet();
    if (conv) { $('#sheet .ttype').onclick = e => { const b = e.target.closest('button'); if (!b || b.dataset.t === 'debt') return; keep(); openExpense(conv.orig, { type: b.dataset.t, amount: f.amount, date: f.date, note: f.note, acct: f.acct }); };   // v3.35.8
      $('#sheet').querySelectorAll('[data-w]').forEach(b => b.onclick = () => { keep(); f.who = b.dataset.w; draw(); }); }
    if ($('#d-unlock')) $('#d-unlock').onclick = () => { keep(); delete x.rc; save(); locked = false; draw(); };
    if ($('#d-save')) $('#d-save').onclick = () => {
      keep(); const amount = r2(parseFloat(f.amount));
      if (!(amount > 0)) return $('#d-err').textContent = '請輸入金額';
      if (!f.who.trim()) return $('#d-err').textContent = '請填名字';
      if (!f.date) return $('#d-err').textContent = '請選日期';
      if (conv && !f.acct) return $('#d-err').textContent = f.dir === 'collect' ? '請選錢存進哪個帳戶' : '請選從哪個帳戶付';   // v3.35.8
      const data = { type: 'debt', cat: 'debt', dir: f.dir, who: f.who.trim(), amount, acct: f.acct || '', date: f.date, note: (f.note || '').trim() };
      if (conv && conv.orig) { const o = conv.orig; db.expenses = db.expenses.filter(z => !conv.ids.includes(z.id)); db.expenses.push({ id: o.id, t: o.t || Date.now(), by: o.by || getMe(), ...data }); }   // v3.35.8 原本那筆（例如 Apple Pay 自動記的收入）直接變成還款
      else if (isNew) db.expenses.push({ id: uid(), t: Date.now(), by: getMe(), ...data }); else Object.assign(x, data);
      save(); toast(f.dir === 'collect' ? '已沖銷' : '記好了'); if (!back) moneyMonth = f.date.slice(0, 7); done();
    };
    if ($('#d-del')) $('#d-del').onclick = () => { $('#d-del').outerHTML = '<button class="danger" id="d-del2">確定刪除</button>';
      $('#d-del2').onclick = () => { db.expenses = db.expenses.filter(z => z !== x); save(); toast('已刪除'); done(); }; };
  };
  draw();
}

// ====================================================================
// 對帳：輸入銀行／卡片上的實際餘額 → 逐筆打勾 → 差額 0 就完成，打勾的鎖住
// ====================================================================
function openRecon(a, back) {
  const mA = n => moneyC(n, a.cur);
  const today = ymd(new Date());
  let actual = '';
  const cc = a.type === 'credit', sg = n => cc ? -n : n;   // v3.41.2 信用卡：畫面上欠款用正數
  let tick = null;
  const draw = () => {
    const rows = db.expenses.filter(x => x.date <= today && fxOn(x, a.id) !== 0).sort((p, q) => p.date < q.date ? 1 : p.date > q.date ? -1 : (q.t || 0) - (p.t || 0));
    const pend = rows.filter(x => !x.rc);
    if (!tick) tick = new Set(pend.map(x => x.id));
    const base = r2((a.init || 0) + sumOf(rows.filter(x => x.rc), x => fxOn(x, a.id)));
    const cur = r2(base + sumOf(pend.filter(x => tick.has(x.id)), x => fxOn(x, a.id)));
    const act0 = parseFloat(actual), act = isNaN(act0) ? NaN : sg(act0), has = !isNaN(act), diff = has ? r2(act - cur) : 0;
    openSheet(`<div class="shead"><button class="txt" id="rc-back">‹ 返回</button><b>🧾 對帳・${esc(a.name)}</b><span></span></div>
      <p class="hint">打開網銀或信用卡帳單，${cc ? '把帳單上「欠多少錢」直接打進來（打正數就好，例如 520）' : '把上面的餘額打進來'}。下面有勾的是帳單上也有的紀錄；差額變成 0 就能完成對帳，打勾的會鎖住。</p>
      ${a.rcDate ? `<p class="hint">上次對帳：${a.rcDate}・${cc ? '欠款 ' : ''}${mA(sg(a.rcBal || 0))}</p>` : ''}
      <label>${cc ? '帳單上的欠款' : '銀行／卡片上的實際餘額'}</label><input id="rc-act" type="number" ${amtAttrs()} value="${actual}" placeholder="${mA(sg(acctBalance(a)))}" class="big">
      <div class="card"><div class="mbal" style="border:0;margin:0;padding:0"><span>App 算的${cc ? '欠款' : '餘額'}（全部）</span><b>${mA(sg(acctBalance(a)))}</b></div>
        <div class="mbal"><span>有勾的算起來</span><b>${mA(sg(cur))}</b></div>
        <div class="mbal"><span>差額</span><b class="${has && diff === 0 ? 'pos' : has ? 'neg' : 'muted'}">${has ? (diff === 0 ? '0 ✓ 對上了' : (sg(diff) > 0 ? '+' : '') + mA(sg(diff))) : (cc ? '先打帳單上的欠款' : '先打實際餘額')}</b></div></div>
      <div class="btns"><button class="primary" id="rc-ok"${has && diff === 0 ? '' : ' disabled'}>✓ 完成對帳（鎖住 ${pend.filter(x => tick.has(x.id)).length} 筆）</button>
        ${has && diff !== 0 ? `<button id="rc-fix">補一筆差額 ${(sg(diff) > 0 ? '+' : '') + mA(sg(diff))}（餘額校正）</button>` : ''}</div>
      <div class="sec acc-sec"><span>還沒對帳的（${pend.length} 筆）</span><button class="txt strong" id="rc-all">${pend.every(x => tick.has(x.id)) ? '全部取消' : '全部勾'}</button></div>
      ${pend.length ? `<div class="list">${pend.map(x => { const v = fxOn(x, a.id); return `<label class="lrow rcrow"><input type="checkbox" data-id="${x.id}"${tick.has(x.id) ? ' checked' : ''}><span class="lv big">${esc(txType(x) === 'debt' ? debtTitle(x) : x.note || x.merchant || (txType(x) === 'transfer' ? '轉帳' : txType(x) === 'adjust' ? '餘額校正' : catInfo(x.cat).name))}<small>${x.date}${x.inst ? `・分期 ${x.inst.k}/${x.inst.n}` : ''}</small></span><b class="${v >= 0 ? 'pos' : 'neg'}">${v >= 0 ? '+' : ''}${mA(v)}</b></label>`; }).join('')}</div>` : '<p class="empty">全部都對帳過了</p>'}
      ${rows.length > pend.length ? `<p class="hint">已經對帳鎖住的有 ${rows.length - pend.length} 筆（要改的話打開那筆按「解除鎖定」）。</p>` : ''}`);
    $('#rc-act').onchange = () => { actual = $('#rc-act').value; draw(); };
    $('#rc-back').onclick = back;
    $('#rc-all').onclick = () => { if (pend.every(x => tick.has(x.id))) tick.clear(); else pend.forEach(x => tick.add(x.id)); draw(); };
    $('#sheet').querySelectorAll('input[data-id]').forEach(i => i.onchange = () => { if (i.checked) tick.add(i.dataset.id); else tick.delete(i.dataset.id); draw(); });
    if ($('#rc-fix')) $('#rc-fix').onclick = () => { const id = uid(); db.expenses.push({ id, t: Date.now(), by: getMe(), type: 'adjust', cat: 'adjust', amount: diff, acct: a.id, date: today, note: '對帳差額' }); tick.add(id); save(); draw(); };
    $('#rc-ok').onclick = () => { if (!(has && diff === 0)) return; pend.forEach(x => { if (tick.has(x.id)) x.rc = true; }); a.rcDate = today; a.rcBal = act; save(); toast('對帳完成 ✓'); back(); };
  };
  draw();
}
// 銀行、現金帳戶的詳情頁（信用卡用 openCard）
function openAcctView(a) {
  const mA = n => moneyC(n, a.cur);
  const bal = acctBalance(a), today = ymd(new Date());
  const rows = db.expenses.filter(x => fxOn(x, a.id) !== 0).sort((p, q) => p.date < q.date ? 1 : p.date > q.date ? -1 : (q.t || 0) - (p.t || 0)).slice(0, 40);
  const pend = db.expenses.filter(x => x.date <= today && fxOn(x, a.id) !== 0 && !x.rc).length;
  openSheet(`<div class="shead"><button class="txt" id="av-close">關閉</button><b>${ACCT_T[a.type].icon} ${esc(a.name)}</b><button class="txt strong" id="av-edit">編輯</button></div>
    <div class="card"><div class="mbal" style="border:0;margin:0;padding:0"><span>目前餘額</span><b class="${bal < 0 ? 'neg' : ''}">${mA(bal)}</b></div>
      <p class="hint">${a.rcDate ? `上次對帳 ${a.rcDate}・${mA(a.rcBal || 0)}` : '還沒對帳過'}・還沒對帳 ${pend} 筆</p></div>
    <div class="btns"><button id="av-recon">🧾 對帳</button></div>
    <div class="sec">最近的紀錄</div>${rows.map(xrowHtml).join('') || '<p class="empty">還沒有紀錄</p>'}`);
  $('#av-close').onclick = () => { closeSheet(); renderMoney(); };
  $('#av-edit').onclick = () => editAccount(a, () => openAcctView(a));
  $('#av-recon').onclick = () => openRecon(a, () => openAcctView(a));
  $('#sheet').querySelectorAll('.xrow').forEach(b => b.onclick = () => { const x = db.expenses.find(z => z.id === b.dataset.id); if (x) openTx(x); });
}

// ====================================================================
// v3.1（2026-11-29，Ben）多幣別＋匯率、發票照片（台灣版掃電子發票 QR／澳洲版 AI 看收據）、照片可以選擇存起來
//  帳戶 a.cur：帳戶的幣別（沒有＝主要貨幣 HOME）。x.amount 一律是「帳戶的幣別」（帳戶餘額照舊算）
//  x.cur：這筆是用什麼錢付的（外幣才有）；x.famt：外幣金額（主要貨幣帳戶刷外幣時才有，x.amount 是換算後）
//  x.rate：1 外幣 ＝ 幾元主要貨幣；x.fxm：auto｜manual；x.nocv：不轉換（只在外幣帳戶，不算進主要貨幣的報表）
//  x.toAmt：不同幣別帳戶之間轉帳，轉進去的金額（例如澳幣換日圓）
//  x.items：發票品項 [{ name, qty, price, cat, sub }]；x.photo：有存照片（照片在 IndexedDB，不在備份檔裡）
//  專案 p.cur、p.fx（auto｜manual｜none）、p.rate；p.fx＝none 時預算用那個幣別算
//  db.fxCache：{ base, date, rates }（ExchangeRate-API，一天抓一次）；db.itemCats：品項 → 分類（你改過的會記住）
// ====================================================================
const HOME = 'AUD';                 // 主要貨幣（台灣版補丁改成 TWD）
const RCPT_MODE = 'ai';             // 收據辨識：ai＝Gemini 看照片（台灣版補丁改成 qr＝掃電子發票）
const CURS = [['AUD', 'A' + '$', 2, '澳幣'], ['TWD', 'NT$', 0, '台幣'], ['JPY', '¥', 0, '日圓'], ['USD', 'US$', 2, '美金'], ['EUR', '€', 2, '歐元'], ['GBP', '£', 2, '英鎊'],
  ['NZD', 'NZ$', 2, '紐幣'], ['HKD', 'HK$', 2, '港幣'], ['SGD', 'S$', 2, '新幣'], ['KRW', '₩', 0, '韓元'], ['CNY', 'CN¥', 2, '人民幣'], ['THB', '฿', 2, '泰銖'],
  ['MYR', 'RM', 2, '馬幣'], ['CAD', 'C$', 2, '加幣'], ['VND', '₫', 0, '越南盾'], ['PHP', '₱', 2, '菲律賓披索'], ['IDR', 'Rp', 0, '印尼盾']];
const curInfo = c => { const z = CURS.find(q => q[0] === c) || [c, c + ' ', 2, c]; return { code: z[0], sym: z[1], dec: z[2], name: z[3] }; };
const rC = (n, c) => curInfo(c).dec ? Math.round(n * 100) / 100 : Math.round(n);
const moneyC = (n, c) => { if (!c || c === HOME) return money(n); const i = curInfo(c);
  return (n < 0 ? '-' : '') + i.sym + Math.abs(rC(n, c)).toLocaleString('en-US', { minimumFractionDigits: i.dec, maximumFractionDigits: i.dec }); };
const curOptions = sel => CURS.map(([c, s, d, n]) => `<option value="${c}"${c === sel ? ' selected' : ''}>${n} ${c}（${s}）</option>`).join('');
const acur = id => ((acctOf(id) || {}).cur) || HOME;
const amtAttrsC = c => curInfo(c).dec ? 'inputmode="decimal" step="0.01"' : 'inputmode="numeric" step="1"';
const rateTxt = (c, r) => `1 ${c} ＝ ${+(+r).toPrecision(4)} ${HOME}`;

// ---- 匯率 ----
let fxLoading = null, fxFailAt = 0;
const fxToday = c => { const f = db.fxCache; return f && f.base === HOME && f.date === ymd(new Date()) && f.rates && f.rates[c] ? 1 / f.rates[c] : 0; };
function fxRateOf(c) {                        // 1 單位 c ＝ 幾元主要貨幣（最近一次知道的；不知道＝0）
  if (!c || c === HOME) return 1;
  const f = db.fxCache; if (f && f.base === HOME && f.rates && f.rates[c]) return 1 / f.rates[c];
  const x = db.expenses.filter(z => z.rate && (z.cur === c || acur(z.acct) === c)).sort((a, b) => (b.t || 0) - (a.t || 0))[0];
  return x ? x.rate : 0;
}
function fetchRates() {                       // 一天抓一次，抓不到 1 分鐘內不重試
  const today = ymd(new Date());
  if (db.fxCache && db.fxCache.base === HOME && db.fxCache.date === today) return Promise.resolve(true);
  if (Date.now() - fxFailAt < 60000) return Promise.resolve(false);
  if (fxLoading) return fxLoading;
  fxLoading = fetch('https://open.er-api.com/v6/latest/' + HOME).then(r => r.json())
    .then(j => { fxLoading = null; if (j.result !== 'success' || !j.rates) { fxFailAt = Date.now(); return false; } db.fxCache = { base: HOME, date: today, rates: j.rates }; save(); return true; })
    .catch(() => { fxLoading = null; fxFailAt = Date.now(); return false; });
  return fxLoading;
}
// ---- 換算成主要貨幣 ----
function hv(x) {                              // 這筆換成主要貨幣是多少（不轉換的外幣＝0，不算進報表）
  const ac = acur(x.acct); if (ac === HOME) return x.amount;
  if (x.nocv) return 0;
  return r2(x.amount * (x.rate || fxRateOf(ac)));
}
const isNocv = x => !!x.nocv && acur(x.acct) !== HOME;
const acctHome = a => { const b = acctBalance(a), c = a.cur || HOME; return c === HOME ? b : r2(b * fxRateOf(c)); };
function fxAmt(x, html) {                     // 明細右邊的金額：外幣顯示原幣＋約多少主要貨幣
  const t = txType(x), c = x.cur || acur(x.acct);
  if (c === HOME || t === 'transfer' || t === 'adjust' || t === 'debt') return html;
  const orig = x.famt != null ? x.famt : x.amount, h = hv(x);
  const show = t === 'expense' && h ? orig * myAmt(x) / h : orig;
  return `<b class="${t === 'income' ? 'pos' : 'neg'}">${t === 'income' ? '+' : '-'}${moneyC(show, c)}<small class="tot">${isNocv(x) ? '沒換算' : '≈ ' + money(t === 'expense' ? myAmt(x) : h)}</small></b>`;
}
const projBC = p => p.fx === 'none' && p.cur && p.cur !== HOME ? p.cur : HOME;      // 專案預算用哪個幣別算
function valIn(x, c) {                        // 我的支出換成 c 幣別
  if (c === HOME) return myAmt(x);
  const tc = x.cur || acur(x.acct), orig = x.famt != null ? x.famt : x.amount, h = hv(x);
  if (tc === c) return h ? orig * myAmt(x) / h : orig;
  const r = fxRateOf(c); return r ? myAmt(x) / r : 0;
}

// ---- 選幣別、匯率 ----
function pickCurrency(cur, done, back) {
  openSheet(`<div class="shead"><button class="txt" id="cu-back">‹ 返回</button><b>幣別</b><span></span></div>
    <div class="list">${CURS.map(([c, s, d, n]) => `<button class="lrow" data-c="${c}"><span class="ci" style="background:#F1EEE6;font-size:15px">${s}</span><span class="lv big">${n}<small>${c}${c === HOME ? '・主要貨幣' : ''}</small></span>${c === cur ? '<span class="check">✓</span>' : ''}</button>`).join('')}</div>`);
  $('#cu-back').onclick = back;
  $('#sheet').querySelectorAll('[data-c]').forEach(b => b.onclick = () => done(b.dataset.c));
}
function pickRate(f, c, canNone, back) {
  const amt = parseFloat(f.amount) || 0;
  const draw = () => {
    const today = fxToday(c);
    openSheet(`<div class="shead"><button class="txt" id="fx-back">‹ 返回</button><b>匯率・${curInfo(c).name}</b><button class="txt strong" id="fx-ok">完成</button></div>
      <div class="seg seg3 fxm">${[['auto', '自動'], ['manual', '自己打'], ['none', '不轉換']].map(([k, n]) => `<button type="button" data-m="${k}" class="${f.fxMode === k ? 'on' : ''}"${k === 'none' && !canNone ? ' disabled' : ''}>${n}</button>`).join('')}</div>
      ${f.fxMode === 'auto' ? `<div class="card"><div class="mbal" style="border:0;margin:0;padding:0"><span>今天的匯率</span><b>${today ? rateTxt(c, today) : '還沒抓到'}</b></div>
          ${today && amt ? `<div class="mbal"><span>${moneyC(amt, c)} 約</span><b>${money(amt * today)}</b></div>` : ''}</div>
          ${today ? '' : '<div class="btns"><button id="fx-get">🔄 抓今天的匯率</button></div><p class="hint">要有網路。抓不到的話，按上面「自己打」。</p>'}`
      : f.fxMode === 'manual' ? `<label>1 ${c} ＝ 幾 ${HOME}</label><input id="fx-r" type="number" inputmode="decimal" step="any" value="${f.rate || today || ''}" placeholder="${today ? +today.toPrecision(4) : ''}">
          ${amt ? `<label>或打信用卡帳單上實際扣的 ${curInfo(HOME).name}</label><input id="fx-paid" type="number" ${amtAttrs()} placeholder="${f.rate ? r2(amt * f.rate) : ''}"><p class="hint">打了會自動算出匯率（${moneyC(amt, c)} ÷ 實際扣款）。</p>` : ''}`
      : `<p class="hint">這筆只用${curInfo(c).name}記，扣的是${curInfo(c).name}帳戶，<b>不算進${curInfo(HOME).name}的月報表和淨資產</b>；統計頁會另外列「沒換算的外幣」。</p>`}
      <p class="hint">匯率來源：<a href="https://www.exchangerate-api.com" target="_blank" rel="noopener">Rates By Exchange Rate API</a>（每天更新一次）</p><p class="err" id="fx-err"></p>`);
    const keep = () => { if ($('#fx-r')) { const v = parseFloat($('#fx-r').value); if (v > 0) f.rate = v; } if ($('#fx-paid')) { const p = parseFloat($('#fx-paid').value); if (p > 0 && amt) f.rate = p / amt; } };
    $('#sheet .fxm').onclick = e => { const b = e.target.closest('button'); if (!b || b.disabled) return; keep(); f.fxMode = b.dataset.m; if (f.fxMode === 'auto') f.rate = fxToday(c) || f.rate; draw(); };
    if ($('#fx-get')) $('#fx-get').onclick = () => { $('#fx-get').textContent = '抓取中…'; fxFailAt = 0; fetchRates().then(ok => { if (ok) { f.rate = fxToday(c); draw(); } else $('#fx-err').textContent = '抓不到匯率（沒網路？），請按「自己打」'; }); };
    if ($('#fx-paid')) $('#fx-paid').oninput = () => { const p = parseFloat($('#fx-paid').value); if (p > 0 && amt) $('#fx-r').value = +(p / amt).toPrecision(6); };
    $('#fx-back').onclick = () => { keep(); back(); };
    $('#fx-ok').onclick = () => { keep(); if (f.fxMode !== 'none' && !(f.rate > 0)) return $('#fx-err').textContent = '請打匯率'; back(); };
  };
  draw();
}

// ---- 照片（存在這支手機的 IndexedDB；不在備份檔裡） ----
const PHOTO_DB = () => new Promise((ok, no) => { const r = indexedDB.open(Store.KEY + '-photos', 1); r.onupgradeneeded = () => r.result.createObjectStore('p'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const photoPut = (id, data) => PHOTO_DB().then(d => new Promise(ok => { const t = d.transaction('p', 'readwrite'); t.objectStore('p').put(data, id); t.oncomplete = ok; t.onerror = ok; })).catch(() => { });
const photoGet = id => PHOTO_DB().then(d => new Promise(ok => { const q = d.transaction('p').objectStore('p').get(id); q.onsuccess = () => ok(q.result || null); q.onerror = () => ok(null); })).catch(() => null);
const photoDel = id => PHOTO_DB().then(d => { d.transaction('p', 'readwrite').objectStore('p').delete(id); }).catch(() => { });
function showPhoto(id, back) {
  photoGet(id).then(src => {
    openSheet(`<div class="shead"><button class="txt" id="ph-back">‹ 返回</button><b>🧾 發票照片</b><span></span></div>
      ${src ? `<img class="rcimg" src="${src}" alt="發票照片">` : '<p class="empty">找不到照片（可能換過手機或清過 Safari 資料）</p>'}<p class="hint">照片只存在這支手機，不會放進備份檔。</p>`);
    $('#ph-back').onclick = back;
  });
}
function loadImg(file) { return new Promise((ok, no) => { const u = URL.createObjectURL(file), im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = u; }); }
function toCanvas(im, max) {
  const s = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
  c.width = Math.round(im.naturalWidth * s); c.height = Math.round(im.naturalHeight * s); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return c;
}

// ---- 台灣電子發票 QR（左邊：發票資訊＋品項；右邊：** 開頭，接著的品項） ----
function loadJsQR() { return window.jsQR ? Promise.resolve() : new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'jsqr.js'; s.onload = ok; s.onerror = no; document.head.appendChild(s); }); }
function findQRs(im) {
  const out = [], seen = new Set();
  for (const max of [1600, 1100, 2400]) {
    const c = toCanvas(im, max), g = c.getContext('2d'), W = c.width, H = c.height, h = Math.round(W * .55);
    for (const [x, w] of [[0, W], [0, h], [W - h, h]]) {
      const r = window.jsQR(g.getImageData(x, 0, w, H).data, w, H, { inversionAttempts: 'attemptBoth' });
      const k = r && r.binaryData ? r.binaryData.join(',') : '';
      if (k && !seen.has(k)) { seen.add(k); out.push(r); }
    }
    if (out.length >= 2) break;
  }
  return out;
}
function parseTwInvoice(codes) {
  const latin = b => String.fromCharCode(...b);
  const dec = (b, enc) => { try { return new TextDecoder(enc === '0' ? 'big5' : 'utf-8').decode(new Uint8Array(b)); } catch (e) { return latin(b); } };
  const L = codes.find(c => /^[A-Z]{2}\d{15}/.test(latin(c.binaryData)));
  if (!L) return null;
  const enc = (latin(L.binaryData).slice(77).split(':')[4] || '1').trim();
  const t = dec(L.binaryData, enc);
  const d = t.slice(10, 17), total = parseInt(t.slice(29, 37), 16);
  let parts = t.slice(77).split(':').slice(5);
  const R = codes.find(c => latin(c.binaryData).startsWith('**'));
  if (R) parts = parts.concat(dec(R.binaryData, enc).replace(/^\*\*:?/, '').split(':'));
  parts = parts.map(s => s.trim()).filter(s => s !== '');
  const items = [];
  for (let i = 0; i + 2 < parts.length; i += 3) {
    let name = parts[i]; const q = parseFloat(parts[i + 1]), pr = parseFloat(parts[i + 2]);
    if (!name || isNaN(q) || isNaN(pr)) continue;
    if (enc === '2') { try { name = new TextDecoder().decode(Uint8Array.from(atob(name), ch => ch.charCodeAt(0))); } catch (e) { /* 不是 Base64 就照原樣 */ } }
    items.push({ name, qty: q, price: r2(q * pr) });
  }
  return { inv: t.slice(0, 10), date: `${+d.slice(0, 3) + 1911}-${d.slice(3, 5)}-${d.slice(5, 7)}`, total: isNaN(total) ? null : total, items, cur: 'TWD' };
}

// ---- AI 看收據（Gemini；金鑰只存在這支手機） ----
const AI_KEY = 'wallet-gemini-key', AI_MODEL = 'wallet-gemini-model', AI_DEF_MODEL = 'gemini-3.5-flash-lite';
const aiKey = () => { try { return localStorage.getItem(AI_KEY) || ''; } catch (e) { return ''; } };
function aiReceipt(b64, mime) {   // v3.13.3 mime：預設 image/jpeg，PDF＝application/pdf
  const key = aiKey(); if (!key) return Promise.reject(new Error('nokey'));
  let model = AI_DEF_MODEL; try { model = localStorage.getItem(AI_MODEL) || AI_DEF_MODEL; } catch (e) { /* 用預設 */ }
  const cats = catsOf('expense').map(c => `${c.k}＝${c.name}${c.subs.length ? '（子項目：' + c.subs.map(s => s.name).join('、') + '）' : ''}`).join('\n');
  const prompt = `這是一張購物收據或發票（照片、截圖或 PDF）。請讀出每一個品項，只回傳 JSON：
{"merchant":"店名","date":"YYYY-MM-DD","currency":"ISO 幣別代碼，例如 AUD、TWD、JPY","total":總金額,"items":[{"name":"品名（照收據寫）","qty":數量,"price":這一行的總價,"cat":"分類代碼","sub":"子項目名稱或空字串"}]}
折扣、優惠請當成一個價格是負數的品項。看不清楚的欄位用 null。分類只能從下面選（生鮮、食品雜貨通常是家用的超市；衛生紙、清潔用品是日用品）：
${cats}`;
  return fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ inline_data: { mime_type: mime || 'image/jpeg', data: b64 } }, { text: prompt }] }], generationConfig: { responseMimeType: 'application/json' } })
  }).then(r => r.json().then(j => { if (!r.ok) throw new Error((j.error && j.error.message) || ('HTTP ' + r.status)); return j; }))
    .then(j => {
      const txt = ((((j.candidates || [])[0] || {}).content || {}).parts || []).map(p => p.text || '').join('');
      const o = JSON.parse(txt.replace(/^\s*```(json)?/, '').replace(/```\s*$/, ''));
      const items = (o.items || []).filter(i => i && i.name && !isNaN(parseFloat(i.price))).map(i => {
        const c = catsOf('expense').find(z => z.k === i.cat), s = c && i.sub ? (c.subs.find(z => z.name === i.sub) || {}).k : '';
        return { name: String(i.name), qty: parseFloat(i.qty) || 1, price: parseFloat(i.price), aiCat: c ? c.k : '', aiSub: s || '' };
      });
      return { merchant: o.merchant || '', date: /^\d{4}-\d{2}-\d{2}$/.test(o.date || '') ? o.date : '', total: parseFloat(o.total) || null, items, cur: CURS.some(z => z[0] === o.currency) ? o.currency : '' };
    });
}
function editAI(back) {
  let model = AI_DEF_MODEL; try { model = localStorage.getItem(AI_MODEL) || AI_DEF_MODEL; } catch (e) { /* 預設 */ }
  openSheet(`<div class="shead"><button class="txt" id="ai-back">‹ 返回</button><b>收據 AI（Gemini）</b><button class="txt strong" id="ai-save">儲存</button></div>
    <p class="hint">${RCPT_MODE === 'qr' ? '台灣版平常用掃電子發票 QR，不用金鑰。掃不到 QR 的收據（例如國外、手寫）才會用 AI 看照片。' : '拍收據時用 Google 的 Gemini AI 讀出品項、自動分類。'}</p>
    <div class="card"><b>怎麼拿金鑰（免費額度）</b><p class="hint">1. 用電腦打開 aistudio.google.com，用 Google 帳號登入<br>2. 左邊「Get API key」→「Create API key」<br>3. 複製那串字，貼到下面<br>金鑰只存在這支手機，不會放進備份檔，也不會傳給別人（只會送去 Google）。超過免費額度才會計費。</p></div>
    <label>Gemini API 金鑰</label><input id="ai-key" type="password" autocomplete="off" value="${esc(aiKey())}" placeholder="貼上金鑰">
    <label>模型（不懂就不用改）</label><input id="ai-model" value="${esc(model)}">
    ${aiKey() ? '<div class="btns"><button class="danger" id="ai-del">刪除金鑰</button></div>' : ''}`);
  $('#ai-back').onclick = back;
  $('#ai-save').onclick = () => { try { localStorage.setItem(AI_KEY, $('#ai-key').value.trim()); localStorage.setItem(AI_MODEL, $('#ai-model').value.trim() || AI_DEF_MODEL); } catch (e) { /* 存不了 */ } toast('已儲存'); back(); };
  if ($('#ai-del')) $('#ai-del').onclick = () => { try { localStorage.removeItem(AI_KEY); } catch (e) { /* */ } toast('已刪除'); back(); };
}

// ---- 品項自動分類（你改過的會記住：db.itemCats） ----
const ITEM_RULES = [
  [/衛生紙|面紙|紙巾|廚房紙|洗衣|洗碗|清潔|漂白|垃圾袋|牙膏|牙刷|牙線|洗髮|潤髮|沐浴|香皂|肥皂|洗手|保鮮|鋁箔|電池|燈泡|拖把|抹布|菜瓜布|衣架|toilet|tissue|detergent|dishwash|soap|shampoo|conditioner|toothpaste|toothbrush|bin bag|garbage|cleaner|paper towel|foil|cling|wrap|sponge|battery/i, '家用', '日用品'],
  [/藥|口罩|ok繃|繃帶|維他命|維生素|酸痛|貼布|vitamin|panadol|nurofen|bandage|ibuprofen|paracetamol|band-aid/i, '醫療/保險/健身房', '藥品'],
  [/咖啡|拿鐵|奶茶|紅茶|綠茶|可樂|汽水|果汁|飲料|coffee|latte|cappuccino|flat white|coke|soft drink|juice/i, '外食', '飲料'],
  [/餅乾|洋芋片|巧克力|糖果|零食|冰淇淋|chips|chocolate|lolly|lollies|biscuit|snack|ice cream/i, '外食', '點心']
];
const itemKey = n => String(n).toLowerCase().replace(/[\d.]+\s*(g|kg|ml|l|入|包|瓶|個|片|顆|盒|罐)?/gi, '').replace(/[\s\-_/()（）\[\]【】*#]+/g, '').slice(0, 30);
function guessItem(it) {
  const m = db.itemCats && db.itemCats[itemKey(it.name)];
  if (m && db.cats.some(c => c.k === m.cat)) return { ...m };
  if (it.aiCat) return { cat: it.aiCat, sub: it.aiSub || '' };
  const byName = (cn, sn) => { const c = catsOf('expense').find(z => z.name === cn); if (!c) return null; const s = c.subs.find(z => z.name === sn); return { cat: c.k, sub: s ? s.k : '' }; };
  for (const [re, cn, sn] of ITEM_RULES) if (re.test(it.name)) { const g = byName(cn, sn); if (g) return g; }
  return byName('家用', '超市') || { cat: (catsOf('expense')[0] || {}).k, sub: '' };
}

// ---- 拍照／選照片 → 辨識 → 確認品項分類 ----
function scanReceipt(f, back) {
  const mode = RCPT_MODE;
  openSheet(`<div class="shead"><button class="txt" id="sc-back">‹ 返回</button><b>📷 ${mode === 'qr' ? '掃電子發票' : '拍收據'}</b><span></span></div>
    <p class="hint">${mode === 'qr' ? '把發票左右兩個 QR code 都拍進去（拍清楚、不要反光）。會自動讀出品項和金額，幫你分好類。' : '把整張收據拍清楚。AI 會讀出品項和金額，幫你分好類，你再確認。'}</p>
    <input type="file" id="sc-cam" accept="image/*" capture="environment" hidden><input type="file" id="sc-lib" accept="image/*" hidden><input type="file" id="sc-file" accept="application/pdf,.pdf,image/*" hidden>
    <div class="btns"><button class="primary" id="sc-shot">📷 拍照</button><button id="sc-pick">🖼️ 從相簿選</button><button id="sc-pdf">📄 從檔案選<small>電子收據的 PDF（例如 Woolworths 分享 › 儲存到檔案）</small></button></div>
    <p class="hint" id="sc-st"></p>`);
  $('#sc-back').onclick = back;
  $('#sc-shot').onclick = () => $('#sc-cam').click();
  $('#sc-pick').onclick = () => $('#sc-lib').click();
  $('#sc-pdf').onclick = () => $('#sc-file').click();
  const st = m => { const e = $('#sc-st'); if (e) e.innerHTML = m; };
  const go = e => {
    const file = e.target.files[0]; if (!file) return;
    st('讀取照片中…');
    loadImg(file).then(im => {
      const photo = toCanvas(im, 1100).toDataURL('image/jpeg', .6);
      const viaAI = () => { if (!aiKey()) { st(mode === 'qr' ? '找不到電子發票的 QR code。<br>可以再拍一次（QR 要清楚），或到「設定 › 其他 › 收據 AI」貼 Gemini 金鑰，用 AI 看照片。' : '還沒有 Gemini 金鑰：到「設定 › 其他 › 收據 AI」貼上就能用。'); return; }
        st('AI 讀取中…（大約幾秒）');
        aiReceipt(toCanvas(im, 1600).toDataURL('image/jpeg', .8).split(',')[1]).then(r => { if (!r.items.length) return st('AI 看不出品項，再拍清楚一點試試。'); reviewItems(f, r, photo, back); })
          .catch(err => st('AI 讀不出來：' + esc(err.message === 'nokey' ? '沒有金鑰' : err.message)));
      };
      if (mode !== 'qr') return viaAI();
      st('找 QR code 中…');
      loadJsQR().then(() => {
        const r = parseTwInvoice(findQRs(im));
        if (r && r.items.length) reviewItems(f, r, photo, back);
        else if (r) st(`讀到發票 ${esc(r.inv)}（${money(r.total || 0)}），但這張的 QR 沒有品項明細。<br><button class="txt strong" id="sc-total">只用總金額和日期</button>`) || ($('#sc-total').onclick = () => { f.amount = r.total || f.amount; f.date = r.date || f.date; back(); });
        else viaAI();
      }).catch(() => st('掃描程式載入失敗（沒網路？）'));
    }).catch(() => st('照片讀不出來，換一張試試'));
  };
  $('#sc-cam').onchange = go; $('#sc-lib').onchange = go;
  // v3.13.3：PDF 直接給 AI 讀（圖片的話照原本流程）
  $('#sc-file').onchange = e => {
    const file = e.target.files && e.target.files[0]; if (!file) return;
    if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) return go(e);
    if (!aiKey()) return st('讀 PDF 要用 AI：先到「設定 › 其他 › 收據 AI」貼 Gemini 金鑰。');
    if (file.size > 15e6) return st('這個 PDF 太大了（超過 15MB），截圖再用「從相簿選」比較快。');
    st('讀取 PDF 中…');
    const r = new FileReader();
    r.onerror = () => st('讀不到這個檔案，請先在「檔案」App 把它下載到 iPhone 上再試一次。');
    r.onload = () => {
      st('AI 讀取中…（大約幾秒）');
      aiReceipt(String(r.result).split(',')[1], 'application/pdf').then(res => { if (!res.items.length) return st('AI 看不出品項，換截圖試試。'); reviewItems(f, res, null, back); })
        .catch(err => st('AI 讀不出來：' + esc(err.message === 'nokey' ? '沒有金鑰' : err.message)));
    };
    r.readAsDataURL(file);
  };
}
function reviewItems(f, r, photo, back) {
  const c = r.cur || f.cur || HOME;
  const items = r.items.map(i => ({ ...i, ...(i.cat ? { cat: i.cat, sub: i.sub || '' } : guessItem(i)) }));
  let keepPhoto = !!photo && (() => { try { return localStorage.getItem('wallet-keep-photo') === '1'; } catch (e) { return false; } })();
  const draw = () => {
    const sum = r2(sumOf(items, i => i.price)), total = r.total != null ? r.total : sum, diff = rC(total - sum, c);
    const groups = {}; items.forEach(i => { const k = i.cat + '|' + (i.sub || ''); groups[k] = (groups[k] || 0) + i.price; });
    openSheet(`<div class="shead"><button class="txt" id="ri-back">‹ 返回</button><b>確認品項分類</b><button class="txt strong" id="ri-ok">套用</button></div>
      <p class="hint">${r.merchant ? esc(r.merchant) + '・' : ''}${r.date || ''}${r.inv ? '・發票 ' + esc(r.inv) : ''}。點分類可以改，<b>改過的下次會記住</b>。</p>
      <div class="list">${items.map((i, n) => `<div class="lrow itrow"><span class="lv big">${esc(i.name)}<small>${i.qty !== 1 ? i.qty + ' 個・' : ''}${moneyC(i.price, c)}</small></span>
        <button type="button" class="itcat" data-n="${n}">${catIcon(i.cat, 'ci sm')} ${esc(catInfo(i.cat).name)}${subName(i.cat, i.sub) ? '・' + esc(subName(i.cat, i.sub)) : ''}</button></div>`).join('')}</div>
      <div class="sec">會拆成</div>
      <div class="card">${Object.entries(groups).map(([k, v]) => { const [ck, sk] = k.split('|'); return `<div class="grow">${catIcon(ck, 'ci sm')}<span>${esc(catInfo(ck).name)}${subName(ck, sk) ? '・' + esc(subName(ck, sk)) : ''}</span><b>${moneyC(v, c)}</b></div>`; }).join('')}
        <div class="mbal"><span>總額</span><b>${moneyC(total, c)}</b></div>
        ${diff ? `<p class="hint">品項加起來 ${moneyC(sum, c)}，跟總額差 ${moneyC(diff, c)}（折扣或沒列出的），會照比例分到各分類。</p>` : ''}</div>
      ${photo ? `<label class="check"><input type="checkbox" id="ri-keep"${keepPhoto ? ' checked' : ''}> 把照片存在這筆帳裡（只存在這支手機）</label>` : ''}`);
    $('#ri-back').onclick = back;
    if ($('#ri-keep')) $('#ri-keep').onchange = () => { keepPhoto = $('#ri-keep').checked; try { localStorage.setItem('wallet-keep-photo', keepPhoto ? '1' : '0'); } catch (e) { /* */ } };
    $('#sheet').querySelectorAll('.itcat').forEach(b => b.onclick = () => {
      const it = items[+b.dataset.n];
      pickCategory('expense', it.cat, it.sub, (k, s) => {
        it.cat = k; it.sub = s; db.itemCats = db.itemCats || {}; db.itemCats[itemKey(it.name)] = { cat: k, sub: s };
        items.forEach(o => { if (o !== it && itemKey(o.name) === itemKey(it.name)) { o.cat = k; o.sub = s; } }); save(); draw();
      }, draw);
    });
    $('#ri-ok').onclick = () => {
      const ent = Object.entries(groups).filter(([, v]) => v > 0);
      const pos = sumOf(ent, ([, v]) => v) || 1;
      let left = total;
      const splits = ent.sort((a, b) => b[1] - a[1]).map(([k, v], n) => { const [ck, sk] = k.split('|'); const amt = n < ent.length - 1 ? rC(v * total / pos, c) : rC(left, c); left -= amt; return { cat: ck, sub: sk, amt }; });
      f.amount = total; if (r.date) f.date = r.date; if (r.merchant && !f.merchant) f.merchant = r.merchant;
      if (c !== f.cur) { f.cur = c; f.rate = 0; f.fxMode = 'auto'; }
      if (splits.length > 1) { f.splits = splits; f.cat = splits[0].cat; f.sub = splits[0].sub; } else if (splits.length) { f.splits = []; f.cat = splits[0].cat; f.sub = splits[0].sub; }
      f.items = items.map(i => ({ name: i.name, qty: i.qty, price: i.price, cat: i.cat, sub: i.sub || '' }));
      f.photo = keepPhoto ? photo : null;
      back();
    };
  };
  draw();
}
function viewItems(f, back) {
  reviewItems(f, { items: f.items.map(i => ({ ...i })), total: parseFloat(f.amount) || null, date: '', merchant: '' }, null, back);
}

// ---- 統計：沒換算的外幣 ----
function statFxCard() {
  if (statKind !== 'expense') return;
  const by = {}; db.expenses.filter(x => x.date.slice(0, 7) === moneyMonth && txType(x) === 'expense' && isNocv(x) && (!statProj || projOf(x) === statProj))
    .forEach(x => { const c = acur(x.acct); by[c] = (by[c] || 0) + x.amount; });
  const e = Object.entries(by); if (!e.length) return;
  $('#money-stat-body').insertAdjacentHTML('beforeend', `<div class="sec">沒換算的外幣支出（不在上面的總數裡）</div><div class="card">${e.map(([c, v]) => `<div class="mbal" style="border:0;margin:0 0 4px;padding:0"><span>${curInfo(c).name}</span><b>${moneyC(v, c)}</b></div>`).join('')}</div>`);
}

// ====================================================================
// v3.2（2026-11-29，Ben）預算與儲蓄計劃、帳戶頁儀表（可支配餘額、資產負債概覽）、資產（房子、車子）＋貸款自動扣款
//  db.plan = { dailyOn, dailyLimit, goal: { amt, acct }, emg: { mode: pct|amt, pct, amt, acct } }
//  v3.34：kind 多 stock|fund；股票另外有 mkt（tw|au|us）、sym（代號）、qty（股數）、price（成交價）、cost（成本金額）、tdate（交易日期）
//  v3.34：股票／基金 nw===false＝不算進淨資產（總資產也不算）；v3.35 房子、車子也有；v3.35b 不算的資產，它的貸款也不算進總負債（每月扣款照常記帳）
//  db.assets = [{ id, kind: house|car|stock|fund|other|none, name, value, mkt, sym, qty, loans: [{ id, kind, amount, rate, pay, terms, acct, day, start, posted }] }]
//  v3.3：terms＝共幾期（有填就只排這麼多期，最後一期把剩下的還清）
//  貸款：每個月扣款日自動記一筆支出（x.loan、x.lk＝第幾期）；l.posted＝已經記到第幾期（刪掉的那筆不會再補）
// ====================================================================
const PLAN = () => { const P = db.plan || (db.plan = {}); P.goal = P.goal || { amt: '', acct: '' }; P.emg = P.emg || { mode: 'pct', pct: 0, amt: '', acct: '' }; return P; };
const ASSETS = () => db.assets || (db.assets = []);
const ASSET_K = { house: ['🏠', '房子'], car: ['🚗', '車子'], stock: ['📈', '股票'], fund: ['📊', '基金'], other: ['💎', '其他資產'], none: ['📄', '只有貸款'] };
const STK_M = { tw: '台股', au: '澳股', us: '美股' };
const noLoan = k => k === 'stock' || k === 'fund';
const AGRP = { debt: { t: '負債', k: ['house', 'car', 'none'], e: '還沒有負債。按右上角「＋ 新增」加房貸、車貸（可以連房子、車子一起記），或只加一筆貸款（信貸、個人貸款）。' },
  other: { t: '其他資產', k: ['stock', 'fund', 'other'], e: '還沒有其他資產。按右上角「＋ 新增」加股票、基金或其他資產（例如黃金）。' } };   // v3.36 設定裡分兩邊
const LOAN_K = { mortgage: ['房貸', '家用', '房貸'], car: ['車貸', '交通', '車貸'], credit: ['信貸', '其他', ''], personal: ['個人貸款', '其他', ''] };
const allLoans = () => ASSETS().flatMap(a => (a.loans || []).map(l => ({ a, l })));
function loanCat(l) {
  const [, cn, sn] = LOAN_K[l.kind] || LOAN_K.personal, ex = catsOf('expense');
  const c = ex.find(z => z.name === cn) || ex.find(z => z.k === 'other') || ex[0]; if (!c) return { cat: 'other', sub: '' };
  let s = sn ? c.subs.find(z => z.name === sn) : null; if (sn && !s) { s = { k: uid() + sn, name: sn }; c.subs.push(s); }
  return { cat: c.k, sub: s ? s.k : '' };
}
const loanDue = (l, k) => { const d = parseYmd(l.start), t = new Date(d.getFullYear(), d.getMonth() + k, 1);
  t.setDate(Math.min(+l.day || 1, new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate())); return ymd(t); };
function loanSched(l) {                       // 每一期：扣款日、金額、利息、本金、剩下多少（本息平均攤還）
  const out = []; let bal = +l.amount || 0; const r = (+l.rate || 0) / 1200, pay = +l.pay || 0;
  if (!l.start || !(pay > 0)) return out;
  const n = Math.round(+l.terms || 0);
  for (let k = 0; bal > 0.005 && k < 720 && !(n && out.length >= n); k++) {
    const due = loanDue(l, k); if (due < l.start) continue;
    const int = r2(bal * r); let pr = r2(pay - int); if (pr <= 0) break; if (pr > bal || (n && out.length === n - 1)) pr = bal;
    bal = r2(bal - pr); out.push({ due, amt: r2(pr + int), int, pr, bal });
  }
  return out;
}
function loanInfo(l) {
  const s = loanSched(l), today = ymd(new Date()), paid = s.filter(z => z.due <= today).length;
  return { s, paid, total: s.length, left: paid ? s[paid - 1].bal : +l.amount || 0, end: s.length ? s[s.length - 1].due : '', ok: !!s.length && s[s.length - 1].bal <= 0.005, int: r2(sumOf(s, z => z.int)) };
}
function postLoans() {                        // 到扣款日的自動記一筆
  const today = ymd(new Date()); let n = 0;
  for (const { l } of allLoans()) loanSched(l).forEach((s, i) => {
    if (s.due > today || i + 1 <= (l.posted || 0)) return;
    const c = loanCat(l);
    db.expenses.push({ id: uid(), t: Date.now(), by: '', type: 'expense', amount: s.amt, cat: c.cat, sub: c.sub, acct: l.acct || '', date: s.due, merchant: '', note: `${LOAN_K[l.kind][0]} 第 ${i + 1} 期`, loan: l.id, lk: i + 1 });
    l.posted = i + 1; n++;
  });
  if (n) save();
}
function balanceSheet() {
  let as = 0, li = 0;
  db.accounts.forEach(a => { const v = acctHome(a); if (v >= 0) as += v; else li -= v; });
  ASSETS().forEach(a => { if (a.nw === false) return; as += +a.value || 0; (a.loans || []).forEach(l => { li += loanInfo(l).left; }); });   // v3.35b 不算的資產，貸款也不算
  return { as: r2(as), li: r2(li), net: r2(as - li) };
}
function dispo(month) {
  const tx = db.expenses.filter(x => x.date.slice(0, 7) === month);
  const inc = sumOf(tx.filter(x => txType(x) === 'income'), myAmt), out = sumOf(tx.filter(x => txType(x) === 'expense'), myAmt), e = PLAN().emg;
  const emg = e.mode === 'amt' ? +e.amt || 0 : inc * (+e.pct || 0) / 100;
  return { inc: r2(inc), out: r2(out), emg: r2(emg), left: r2(inc - out - emg) };
}
let dashMon = 0;
function dashCards() {
  const AUTO = typeof autoCard === 'function' ? autoCard() : '';   // v3.14
  const d = new Date(), m = ymd(new Date(d.getFullYear(), d.getMonth() - dashMon, 1)).slice(0, 7), v = dispo(m), b = balanceSheet(), g = PLAN().goal;
  const ga = g.acct && acctOf(g.acct), gh = ga ? acctHome(ga) : 0, gp = +g.amt ? Math.min(100, Math.max(0, gh / g.amt * 100)) : 0;
  return AUTO + `<div class="card dash"><div class="dash-h"><b>${dashMon ? '上月' : '本月'}可支配餘額</b><span class="dseg"><button class="hx${dashMon ? '' : ' on'}" data-hx="m0">本月</button><button class="hx${dashMon ? ' on' : ''}" data-hx="m1">上月</button></span></div>
    <div class="dash-row"><div><b class="dbig ${v.left < 0 ? 'neg' : 'pos'}">${money(v.left)}</b>${v.left < 0 ? '<em class="dtag">透支</em>' : ''}</div>
      <div class="r"><small>收入</small><b class="pos">${money(v.inc)}</b><small>支出 ${money(v.out)}${v.emg ? `・備用金 ${money(v.emg)}` : ''}</small></div></div>
    ${+g.amt ? `<button class="hx dgoal" data-hx="plan"><span>🌟 夢想儲蓄 ${money(gh)} / ${money(+g.amt)}</span><span class="bar"><i style="width:${gp}%"></i></span></button>` : ''}</div>`;
}
function dashBS() {                           // v3.3 資產負債概覽（放在小島下面）；隱藏金額時顯示小豬
  const b = balanceSheet(), H = isleOf().hide;
  return `<div class="card dash"><div class="dash-h"><b>資產負債概覽</b><button class="txt strong hx" data-hx="assets">查看詳情 ›</button></div>
      <div class="nw"><small>📈 淨資產</small><b class="${b.net < 0 ? 'neg' : 'pos'}">${H ? pigs(7) : money(b.net)}</b></div>
      <div class="nw2"><div class="as"><small>總資產</small><b>${H ? pigs(5) : money(b.as)}</b></div><div class="li"><small>總負債</small><b>${H ? pigs(3) : money(b.li)}</b></div></div></div>`;
}
function dashClick(b) {
  const k = b.dataset.hx;
  if (k === 'm0' || k === 'm1') { dashMon = k === 'm1' ? 1 : 0; renderMoney(); return true; }
  if (k === 'assets') { openAssets(); return true; }
  if (k === 'plan') { openPlan(() => { closeSheet(); renderMoney(); }); return true; }
  return false;
}
const acctSel = (id, sel) => `<select id="${id}"><option value="">不指定</option>${db.accounts.map(a => `<option value="${a.id}"${a.id === sel ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`;

// ---- 預算與儲蓄計劃 ----
function openPlan(back) {
  const P = PLAN(), mon = ymd(new Date()).slice(0, 7), v = JSON.parse(JSON.stringify(P));
  const draw = () => {
    const inc = dispo(mon).inc, emgV = v.emg.mode === 'amt' ? +v.emg.amt || 0 : r2(inc * (+v.emg.pct || 0) / 100);
    const ga = v.goal.acct && acctOf(v.goal.acct), gh = ga ? acctHome(ga) : 0;
    openSheet(`<div class="shead"><button class="txt" id="pl-back">‹ 返回</button><b>儲蓄計劃</b><button class="txt strong" id="pl-save">儲存</button></div>
      <div class="card"><b>🌟 夢想儲蓄目標</b><label>目標金額（${CUR.sym}）</label><input id="pl-g" type="number" ${amtAttrs()} value="${v.goal.amt || ''}" placeholder="0">
        <label>指定帳戶（這個帳戶的餘額＝已經存到的錢）</label>${acctSel('pl-ga', v.goal.acct)}
        ${+v.goal.amt && ga ? `<div class="mbal"><span>已經存到</span><b class="pos">${money(gh)}（${Math.round(gh / v.goal.amt * 100)}%）</b></div>` : ''}</div>
      <div class="card"><div class="acc-sec"><b>緊急備用金</b><b class="pos">${money(emgV)}／月</b></div>
        <div class="seg seg2 emgm">${[['pct', '百分比 (%)'], ['amt', `固定金額 (${CUR.sym})`]].map(([k, n]) => `<button type="button" data-m="${k}" class="${v.emg.mode === k ? 'on' : ''}">${n}</button>`).join('')}</div>
        ${v.emg.mode === 'pct' ? `<input id="pl-ep" type="range" min="0" max="20" step="1" value="${+v.emg.pct || 0}"><p class="hint" id="pl-epv">本月收入的 ${+v.emg.pct || 0}%</p>`
          : `<label>每個月存多少</label><input id="pl-ea" type="number" ${amtAttrs()} value="${v.emg.amt || ''}">`}
        <label>存放帳戶</label>${acctSel('pl-eac', v.emg.acct)}
        <p class="hint">每個月從「可支配餘額」先扣掉這筆，當作要存起來的錢。</p></div>`);
    const keep = () => { v.goal.amt = $('#pl-g').value; v.goal.acct = $('#pl-ga').value;
      if ($('#pl-ep')) v.emg.pct = +$('#pl-ep').value; if ($('#pl-ea')) v.emg.amt = $('#pl-ea').value; v.emg.acct = $('#pl-eac').value; };
    $('#sheet .emgm').onclick = e => { const b = e.target.closest('button'); if (!b) return; keep(); v.emg.mode = b.dataset.m; draw(); };
    if ($('#pl-ep')) $('#pl-ep').oninput = () => { $('#pl-epv').textContent = `本月收入的 ${$('#pl-ep').value}%`; };
    if ($('#pl-ep')) $('#pl-ep').onchange = () => { keep(); draw(); };
    $('#pl-back').onclick = back;
    $('#pl-save').onclick = () => {
      keep(); db.plan = v;
      save(); toast('已儲存'); back();
    };
  };
  draw();
}

// ---- 資產與貸款 ----
function openAssets(back, grp) {
  const b = balanceSheet(), done = back || (() => { closeSheet(); renderMoney(); }), G = AGRP[grp], LIST = G ? ASSETS().filter(a => G.k.includes(a.kind)) : ASSETS();
  openSheet(`<div class="shead"><button class="txt" id="as-close">${back ? '‹ 返回' : '完成'}</button><b>${G ? G.t : '資產與負債'}</b><button class="txt strong" id="as-add">${G ? '＋ 新增' : '＋ 新增資產'}</button></div>
    <div class="card"><div class="mbal" style="border:0;margin:0;padding:0"><span>淨資產</span><b class="${b.net < 0 ? 'neg' : 'pos'}">${money(b.net)}</b></div>
      <div class="mbal"><span>總資產（帳戶＋房子車子股票基金）</span><b>${money(b.as)}</b></div><div class="mbal"><span>總負債（卡費＋貸款）</span><b class="neg">${money(b.li)}</b></div></div>
    ${grp === 'debt' ? `<div class="sec acc-sec"><span>💳 信用卡</span><button class="txt strong" id="as-addcc" type="button">＋ 新增信用卡</button></div>
      ${db.accounts.filter(z => z.type === 'credit').map(z => `<button class="bud" data-cc="${z.id}"><span class="bud-h"><span>💳 ${esc(z.name)}${z.last4 ? ` (${esc(z.last4)})` : ''}</span><b class="${acctBalance(z) < 0 ? 'neg' : ''}">${money(acctBalance(z))}</b></span></button>`).join('') || '<p class="hint">還沒有信用卡。</p>'}
      <div class="sec acc-sec"><span>🏠 房貸、車貸、貸款</span></div>` : ''}
    ${LIST.length ? LIST.map(a => `<button class="bud" data-id="${a.id}"><span class="bud-h"><span>${ASSET_K[a.kind][0]} ${esc(a.name)}</span><b>${a.kind === 'none' ? '' : money(+a.value || 0)}</b></span>
      ${a.kind === 'stock' && (a.sym || +a.qty) ? `<small>${STK_M[a.mkt] || ''} ${esc(a.sym || '')}${+a.qty ? `・${+a.qty} 股` : ''}${+a.cost ? `・成本 ${money(+a.cost)}` : ''}</small>` : ''}${a.nw === false ? '<small class="muted">不算進淨資產</small>' : ''}
      ${(a.loans || []).map(l => { const i = loanInfo(l); return `<small>${LOAN_K[l.kind][0]}：還剩 ${money(i.left)}・${i.paid}/${i.total} 期</small><span class="bar"><i style="width:${i.total ? i.paid / i.total * 100 : 0}%"></i></span>`; }).join('')}</button>`).join('')
      : `<p class="empty">${G ? G.e : '還沒有資產。按右上角「＋ 新增資產」加房子、車子、股票、基金，或只加一筆貸款（信貸、個人貸款）。'}</p>`}`);
  $('#as-close').onclick = done;
  $('#as-add').onclick = () => editAsset(null, () => openAssets(back, grp), grp);
  if ($('#as-addcc')) $('#as-addcc').onclick = () => editAccount(null, () => openAssets(back, grp), { name: '', type: 'credit', last4: '', statementDay: '', payDay: '', payMode: 'free', freeDays: '', plans: [], bal: '', only: ['credit'] });
  $('#sheet').querySelectorAll('[data-cc]').forEach(z => z.onclick = () => openAccount(acctOf(z.dataset.cc)));
  $('#sheet').querySelectorAll('[data-id]').forEach(e => e.onclick = () => editAsset(ASSETS().find(a => a.id === e.dataset.id), () => openAssets(back, grp), grp));
}
function editAsset(a, back, grp) {
  const KS = AGRP[grp] ? AGRP[grp].k : Object.keys(ASSET_K);
  const isNew = !a, v = a ? { ...a } : { kind: KS[0], name: '', value: '', loans: [] };
  const draw = () => {
    openSheet(`<div class="shead"><button class="txt" id="ae-back">‹ 返回</button><b>${isNew ? '新增資產' : '修改資產'}</b><button class="txt strong" id="ae-save">儲存</button></div>
      <div class="seg seg3 aek">${KS.map(k => [k, ASSET_K[k]]).map(([k, [i, n]]) => `<button type="button" data-k="${k}" class="${v.kind === k ? 'on' : ''}">${i} ${n}</button>`).join('')}</div>
      ${v.kind === 'stock' ? `<label>交易日期（可不填）</label><input id="ae-tdate" type="date" class="aedate" value="${v.tdate || ''}">
        <label>哪裡的股票</label><div class="seg seg3 aem">${Object.entries(STK_M).map(([k, n]) => `<button type="button" data-m="${k}" class="${(v.mkt || 'tw') === k ? 'on' : ''}">${n}</button>`).join('')}</div>
        <div class="aerow"><div><label>名字</label><input id="ae-name" value="${esc(v.name)}" placeholder="${{ house: '例如：家、投資房', car: '例如：Toyota', stock: '例如：台積電', fund: '例如：某某全球基金', other: '例如：黃金', none: '例如：銀行信貸' }[v.kind]}"></div><div><label>股票代號</label><input id="ae-sym" value="${esc(v.sym || '')}" placeholder="${{ tw: '例如：2330', au: '例如：CBA', us: '例如：AAPL' }[v.mkt || 'tw']}"></div></div>
        <div class="aerow"><div><label>幾股</label><input id="ae-qty" type="number" inputmode="decimal" step="any" value="${v.qty || ''}" placeholder="0"></div><div><label>成交價（每股 ${CUR.sym}）</label><input id="ae-price" type="number" inputmode="decimal" step="any" value="${v.price || ''}" placeholder="0"></div></div>
        <label>成本金額（${CUR.sym}）</label><input id="ae-cost" type="number" ${amtAttrs()} value="${v.cost || ''}" placeholder="0">` : `<label>名字</label><input id="ae-name" value="${esc(v.name)}" placeholder="${{ house: '例如：家、投資房', car: '例如：Toyota', stock: '例如：台積電', fund: '例如：某某全球基金', other: '例如：黃金', none: '例如：銀行信貸' }[v.kind]}">${v.kind === 'fund' ? `<label>購買日期（可不填）</label><input id="ae-tdate" type="date" class="aedate" value="${v.tdate || ''}">` : ''}`}
      ${v.kind === 'none' ? '' : `<label>${noLoan(v.kind) ? '現在總共值多少' : '現在大概值多少'}（${CUR.sym}）</label><input id="ae-val" type="number" ${amtAttrs()} value="${v.value || ''}">`}
      ${noLoan(v.kind) ? `<p class="hint">先自己填總值，想更新的時候再改。${v.kind === 'stock' ? '股價自動更新還在測試，之後會用代號＋股數自動算。' : ''}外國的請先換成 ${CUR.sym} 再填。</p>
        <label class="check"><input type="checkbox" id="ae-nw"${v.nw === false ? '' : ' checked'}> 算進淨資產</label>` : `${v.kind === 'house' || v.kind === 'car' ? `<label class="check"><input type="checkbox" id="ae-nw"${v.nw === false ? '' : ' checked'}> 算進淨資產</label>` : ''}<div class="sec acc-sec"><span>貸款</span><button class="txt strong" id="ae-loan" type="button">＋ 新增貸款</button></div>
      ${(v.loans || []).map((l, n) => { const i = loanInfo(l); return `<button class="bud" data-n="${n}"><span class="bud-h"><span>${LOAN_K[l.kind][0]}<small>${+l.rate || 0}%・每月 ${money(+l.pay || 0)}${+l.terms ? `・共 ${+l.terms} 期` : ''}・${+l.day} 號扣</small></span><b class="neg">${money(i.left)}</b></span>
        <span class="bar"><i style="width:${i.total ? i.paid / i.total * 100 : 0}%"></i></span><small class="muted">已還 ${i.paid}/${i.total} 期${i.end ? `・預計 ${i.end.slice(0, 7).replace('-', '/')} 還清` : ''}</small></button>`; }).join('') || '<p class="hint">沒有貸款就不用加。</p>'}`}
      <p class="err" id="ae-err"></p>${isNew ? '' : '<div class="btns"><button class="danger" id="ae-del">刪除這個資產</button></div><p class="hint">刪除後貸款不再自動扣款；已經記的帳會留著。</p>'}`);
    const keep = () => { v.name = $('#ae-name').value.trim(); v.value = $('#ae-val') ? parseFloat($('#ae-val').value) || 0 : 0;
      if (v.kind === 'stock') { v.mkt = v.mkt || 'tw'; v.sym = $('#ae-sym').value.trim().toUpperCase(); v.qty = parseFloat($('#ae-qty').value) || 0;
        v.price = parseFloat($('#ae-price').value) || 0; v.cost = parseFloat($('#ae-cost').value) || 0; }
      if ($('#ae-tdate')) v.tdate = $('#ae-tdate').value || '';
      if ($('#ae-nw')) v.nw = $('#ae-nw').checked; else v.nw = true; };
    const commit = () => { keep(); if (!v.name) v.name = ASSET_K[v.kind][1]; if (isNew && !a) { a = { id: uid(), ...v }; ASSETS().push(a); } else Object.assign(a, v); v.loans = a.loans = a.loans || []; save(); };
    $('#sheet .aek').onclick = e => { const b = e.target.closest('button'); if (!b) return; keep(); v.kind = b.dataset.k; draw(); };
    if ($('#sheet .aem')) $('#sheet .aem').onclick = e => { const b = e.target.closest('button'); if (!b) return; keep(); v.mkt = b.dataset.m; draw(); };
    $('#ae-back').onclick = back;
    $('#ae-save').onclick = () => { commit(); toast('已儲存'); back(); };
    if ($('#ae-loan')) $('#ae-loan').onclick = () => { commit(); editLoan(a, null, () => editAsset(a, back)); };
    $('#sheet').querySelectorAll('[data-n]').forEach(b => b.onclick = () => { commit(); editLoan(a, a.loans[+b.dataset.n], () => editAsset(a, back)); });
    if ($('#ae-del')) $('#ae-del').onclick = () => { $('#ae-del').outerHTML = '<button class="danger" id="ae-del2">確定刪除</button>';
      $('#ae-del2').onclick = () => { db.assets = ASSETS().filter(z => z !== a); save(); toast('已刪除'); back(); }; };
  };
  draw();
}
function editLoan(asset, l, back) {
  const isNew = !l;
  const v = l ? { ...l } : { kind: { house: 'mortgage', car: 'car' }[asset.kind] || 'credit', amount: '', rate: '', pay: '', terms: '', acct: (db.accounts.find(z => z.type === 'bank') || {}).id || '', day: 1, start: ymd(new Date()) };
  const draw = () => {
    openSheet(`<div class="shead"><button class="txt" id="lo-back">‹ 返回</button><b>${isNew ? '新增貸款' : '修改貸款'}</b><button class="txt strong" id="lo-save">儲存</button></div>
      <div class="seg lok">${Object.entries(LOAN_K).map(([k, [n]]) => `<button type="button" data-k="${k}" class="${v.kind === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="row2"><div><label>貸了多少（${CUR.sym}）</label><input id="lo-amt" type="number" ${amtAttrs()} value="${v.amount}"></div><div><label>年利率（%）</label><input id="lo-rate" type="number" inputmode="decimal" step="0.01" value="${v.rate}" placeholder="例如：6.2"></div></div>
      <div class="row2"><div><label>期數（共幾期）</label><input id="lo-terms" type="number" inputmode="numeric" min="1" step="1" value="${v.terms || ''}" placeholder="例如：360"></div><div><label>每月付多少（${CUR.sym}）</label><input id="lo-pay" type="number" ${amtAttrs()} value="${v.pay}"></div></div>
      <p class="hint">填期數會自動算每月付多少；或直接填每月付多少，期數會自動算（兩個都可以改）。</p>
      <label>從哪個帳戶扣款</label>${acctSel('lo-acct', v.acct)}
      <div class="row2"><div><label>每月幾號扣</label><input id="lo-day" type="number" inputmode="numeric" min="1" max="31" value="${v.day}"></div><div><label>開始日期</label><input id="lo-start" type="date" value="${v.start}"></div></div>
      <div id="lo-prev"></div>
      <p class="hint">到了每月扣款日，會自動在扣款帳戶記下這筆支出（${LOAN_K[v.kind][0]}）。開始日期在以前的話，以前的每一期也會補記。</p>
      <p class="err" id="lo-err"></p>${isNew ? '' : '<div class="btns"><button class="danger" id="lo-del">刪除這筆貸款</button></div>'}`);
    const keep = () => { v.amount = $('#lo-amt').value; v.rate = $('#lo-rate').value; v.pay = $('#lo-pay').value; v.terms = $('#lo-terms').value; v.acct = $('#lo-acct').value; v.day = $('#lo-day').value; v.start = $('#lo-start').value; };
    const paint = () => { keep(); const i = loanInfo(v); $('#lo-prev').innerHTML = `${i.total ? `<div class="card"><div class="mbal" style="border:0;margin:0;padding:0"><span>還款進度</span><b>${i.paid}/${i.total} 期</b></div><span class="bar" style="display:block"><i style="width:${i.paid / i.total * 100}%"></i></span>
        <div class="mbal"><span>還剩本金</span><b class="neg">${money(i.left)}</b></div><div class="mbal"><span>預計還清</span><b>${i.end.slice(0, 7).replace('-', '/')}</b></div><div class="mbal"><span>總利息約</span><b>${money(i.int)}</b></div></div>`
        : +v.pay && +v.amount ? '<p class="err">每月付的錢比利息還少，永遠還不完，請檢查金額和利率。</p>' : ''}`; };
    paint();
    $('#sheet .lok').onclick = e => { const b = e.target.closest('button'); if (!b) return; keep(); v.kind = b.dataset.k; draw(); };
    let drive = +v.terms ? 'terms' : 'pay';       // 最後改的是哪一個：期數→算月付；月付→算期數
    const sync = () => { const a = $('#lo-amt').value, r = $('#lo-rate').value;
      if (drive === 'terms') { const p = loanPay(a, r, $('#lo-terms').value); if (p) $('#lo-pay').value = p; }
      else { const t = loanTerms(a, r, $('#lo-pay').value); $('#lo-terms').value = t || ''; } paint(); };
    $('#lo-terms').oninput = () => { drive = 'terms'; sync(); };
    $('#lo-pay').oninput = () => { drive = 'pay'; sync(); };
    ['#lo-amt', '#lo-rate'].forEach(s => { $(s).oninput = sync; });
    ['#lo-day', '#lo-start'].forEach(s => { $(s).oninput = paint; });
    $('#lo-back').onclick = back;
    $('#lo-save').onclick = () => {
      keep(); const err = m => { $('#lo-err').textContent = m; };
      if (!(+v.amount > 0)) return err('請填貸了多少'); if (!(+v.pay > 0) && +v.terms > 0) v.pay = loanPay(v.amount, v.rate, v.terms); if (!(+v.pay > 0)) return err('請填期數或每月付多少'); if (!v.start) return err('請選開始日期');
      if (!(+v.day >= 1 && +v.day <= 31)) return err('扣款日要是 1–31');
      const data = { kind: v.kind, amount: +v.amount, rate: +v.rate || 0, pay: +v.pay, terms: Math.round(+v.terms) || 0, acct: v.acct, day: +v.day, start: v.start };
      if (!loanSched(data).length) return err('每月付的錢比利息還少，請檢查');
      if (isNew) asset.loans.push({ id: uid(), posted: 0, ...data }); else Object.assign(l, data);
      save(); postLoans(); toast('已儲存'); back();
    };
    if ($('#lo-del')) $('#lo-del').onclick = () => { $('#lo-del').outerHTML = '<button class="danger" id="lo-del2">確定刪除（已記的帳會留著）</button>';
      $('#lo-del2').onclick = () => { asset.loans = asset.loans.filter(z => z !== l); save(); toast('已刪除'); back(); }; };
  };
  draw();
}

// ====================================================================
// v3.3（2026-11-29，Ben）動態小島設定（設定 › 動態小島）＋ 隱藏資產金額（顯示小豬）
//  db.isle = { dog: 0–2, cat: 0–2, kid: 0–5, hide: true/false }；沒設定＝ISLE_DEF
//  澳洲版 ISLE_MAIN＝true：第一隻狗、貓用原本的 pet-dog／pet-cat（有逗貓棒）；第二隻起用 tw-dog2、tw-cat2
//  台灣版（friend_patch）改成 ISLE_DEF 全 0、ISLE_MAIN＝false（全部用 tw-*）
//  hide＝true：帳戶頁小島的淨資產、資產負債概覽的三個金額改成小豬
// ====================================================================
const ISLE_DEF = { dog: 1, cat: 1, kid: 0 }, ISLE_MAIN = true;
const ISLE_MAX = { dog: 2, cat: 2, kid: 5 };
const isleOf = () => { const v = db.isle || {}, n = (k, m) => Math.max(0, Math.min(m, v[k] === undefined ? ISLE_DEF[k] : +v[k] || 0));
  return { dog: n('dog', 2), cat: n('cat', 2), kid: n('kid', 5), hide: !!v.hide }; };
const isleText = () => { const v = isleOf(); return ([v.dog ? `狗 ${v.dog}` : '', v.cat ? `貓 ${v.cat}` : '', v.kid ? `小孩 ${v.kid}` : ''].filter(Boolean).join('・') || '只有人') + (v.hide ? '・金額隱藏 🐷' : ''); };
const KID_LOOK = [['f', 'twin'], ['m', 'd'], ['f', 'pony'], ['m', 'a'], ['f', 'bun']];
const kidSvg = i => { const [g, h] = KID_LOOK[i % KID_LOOK.length]; return g === 'm' ? charBen(h) : charSarah(h); };
const ISLE_SPOTS = { dog: [[230, 160], [262, 172]], cat: [[150, 150], [118, 160]], kid: [[120, 176], [196, 182], [222, 170], [100, 160], [250, 186]] };
const isleFrom = () => ISLE_MAIN ? 1 : 0;      // 澳洲版第一隻用原本的 pet-*
function isleMarkup() {
  const v = isleOf(); let h = '';
  for (let i = isleFrom(); i < v.dog; i++) h += `<g id="tw-dog${i + 1}" class="pet"><g class="flip"><g class="walk">${charDog()}</g></g></g>`;
  for (let i = isleFrom(); i < v.cat; i++) h += `<g id="tw-cat${i + 1}" class="pet"><g class="flip"><g class="walk">${charCat('tw-catmask' + i)}</g></g></g>`;
  for (let i = 0; i < v.kid; i++) h += `<g class="person kid" id="tw-kid${i + 1}"><g class="flip"><g class="bob b${1 + i % 2}">${kidSvg(i)}</g></g></g>`;
  return h;
}
function isleCfg() {
  const v = isleOf(), out = [];
  for (let i = isleFrom(); i < v.dog; i++) out.push([`tw-dog${i + 1}`, ...ISLE_SPOTS.dog[i], 22, i ? .95 : 1.1]);
  for (let i = isleFrom(); i < v.cat; i++) out.push([`tw-cat${i + 1}`, ...ISLE_SPOTS.cat[i], 14, i ? .85 : .95]);
  for (let i = 0; i < v.kid; i++) out.push([`tw-kid${i + 1}`, ...ISLE_SPOTS.kid[i], 13, .62, 1]);
  return out;
}
const PIG = '<svg class="mpig" viewBox="0 0 32 30" aria-hidden="true"><path d="M5 9 L3 1 L12 5Z M27 9 L29 1 L20 5Z" fill="#F4A3B9"/><path d="M6 7 L5 3 L10 5Z M26 7 L27 3 L22 5Z" fill="#E98AA5"/><circle cx="16" cy="16" r="13" fill="#F9C3D3"/><circle cx="10.5" cy="13" r="1.8" fill="#4A3A3F"/><circle cx="21.5" cy="13" r="1.8" fill="#4A3A3F"/><circle cx="11.1" cy="12.3" r=".6" fill="#fff"/><circle cx="22.1" cy="12.3" r=".6" fill="#fff"/><ellipse cx="7" cy="19" rx="2.6" ry="1.6" fill="#F28CA8" opacity=".55"/><ellipse cx="25" cy="19" rx="2.6" ry="1.6" fill="#F28CA8" opacity=".55"/><ellipse cx="16" cy="20" rx="6" ry="4.4" fill="#F4A3B9"/><ellipse cx="13.8" cy="20" rx="1.2" ry="1.6" fill="#B5667E"/><ellipse cx="18.2" cy="20" rx="1.2" ry="1.6" fill="#B5667E"/></svg>';
const pigs = n => `<span class="pigs" role="img" aria-label="金額已隱藏">${PIG.repeat(n)}</span>`;
function pickIsle(back) {
  const v = isleOf();
  $('#money-acct').innerHTML = '';            // 帳戶頁的小島先清掉（id 一樣會搶動畫），回到帳戶頁會重畫
  const row = (k, icon, n) => `<div class="lrow islrow"><span class="ci" style="background:#F1EEE6">${icon}</span><span class="lv big">${n}<small>最多 ${ISLE_MAX[k]}</small></span>
    <span class="stepper"><button type="button" data-k="${k}" data-d="-1"${v[k] ? '' : ' disabled'}>−</button><b>${v[k]}</b><button type="button" data-k="${k}" data-d="1"${v[k] < ISLE_MAX[k] ? '' : ' disabled'}>＋</button></span></div>`;
  openSheet(`<div class="shead"><button class="txt" id="is-back">‹ 返回</button><b>動態小島</b><span></span></div>
    <div class="isl-preview">${renderIsland(db.accounts.reduce((s, a) => s + acctBalance(a), 0))}</div>
    <div class="list">${row('dog', '🐶', '狗')}${row('cat', '🐱', '貓')}${row('kid', '🧒', '小孩')}</div>
    <p class="hint">選了之後，小島上就會有牠們（他們）在走來走去。</p>
    <div class="list"><label class="lrow islrow"><span class="ci" style="background:#FBE3EA">🐷</span><span class="lv big">顯示資產金額<small>${v.hide ? '關閉中：資產負債概覽用小豬代替、小島不顯示淨資產' : '開啟中：帳戶頁會顯示淨資產等金額'}</small></span>
      <input type="checkbox" class="sw" id="is-show"${v.hide ? '' : ' checked'}></label></div>
    ${v.hide ? `<div class="card pig-demo"><small>帳戶頁會看到</small><div>${pigs(7)}</div></div>` : ''}`);
  startPets();
  const again = nv => { db.isle = nv; save(); cancelAnimationFrame(petRaf); pickIsle(back); };
  $('#is-back').onclick = () => { cancelAnimationFrame(petRaf); back(); };
  $('#is-show').onchange = () => again({ ...v, hide: !$('#is-show').checked });
  $('#sheet').querySelectorAll('.stepper button').forEach(b => b.onclick = () => {
    const k = b.dataset.k; again({ ...v, [k]: Math.max(0, Math.min(ISLE_MAX[k], v[k] + +b.dataset.d)) });
  });
}

// ---- 貸款期數：填期數自動算每月付多少；填每月付多少自動算期數 ----
function loanPay(amt, rate, n) {
  amt = +amt || 0; n = Math.round(+n || 0); const r = (+rate || 0) / 1200;
  if (!(amt > 0) || !(n > 0)) return 0;
  const p = r ? amt * r / (1 - Math.pow(1 + r, -n)) : amt / n;
  const f = Math.pow(10, CUR.dec); return Math.ceil(p * f - 1e-6) / f;
}
function loanTerms(amt, rate, pay) {
  amt = +amt || 0; pay = +pay || 0; const r = (+rate || 0) / 1200;
  if (!(amt > 0) || !(pay > 0)) return 0;
  if (!r) return Math.ceil(amt / pay - 1e-9);
  const x = 1 - amt * r / pay; if (x <= 0) return 0;
  return Math.ceil(-Math.log(x) / Math.log(1 + r) - 1e-9);
}

// ====================================================================
// v3.6（2026-11-29，Ben）島形資料化＋白天／晚上
//  LAND＝島最上層的點（澳洲大陸）；三層土地、可走範圍、樹花位置都從這裡算。台灣版 friend_patch 換成台灣島。
//  SUN_XY 太陽（晚上是月亮）位置、POND_D 水池位移、CAR_XY 車子位置。晚上＝18:00–5:59。
// ====================================================================
const LAND = [[264, 44], [272, 65], [286, 71], [291, 93], [315, 109], [329, 121], [347, 137], [351, 156], [346, 172], [338, 184], [329, 197], [323, 213], [303, 216], [294, 223], [280, 217], [252, 216], [241, 210], [233, 200], [229, 191], [227, 184], [213, 196], [198, 183], [174, 175], [135, 180], [116, 190], [73, 197], [50, 193], [54, 172], [43, 140], [38, 128], [42, 115], [63, 106], [96, 99], [107, 84], [128, 68], [151, 71], [163, 70], [169, 55], [182, 48], [212, 53], [210, 71], [225, 79], [251, 86], [257, 56]];
const SUN_XY = [338, 30], MOON_XY = [42, 30], POND_D = [3, 42], CAR_XY = [166, 171], PPL = [[72, 136], [98, 142]];   // v3.7b Ben：人往左下、車子到路的盡頭
const SHOW_POND = false;   // v3.12 Ben：澳洲版不要水池（台灣版 friend_patch 改回 true）
// v3.12 Ben：淨資產旁邊的小愛心＝塔斯馬尼亞（台灣版 friend_patch 改成 ''）
const ISL_TAS = `<svg class="isl-tas" viewBox="-14 -14 28 28" aria-label="塔斯馬尼亞"><g transform="rotate(-6)">
  <path d="M0 11 C-6 6 -12 2 -12 -4 C-12 -9 -8 -11.5 -4.5 -11.5 C-2.3 -11.5 -.8 -10.3 0 -8.6 C.8 -10.3 2.3 -11.5 4.5 -11.5 C8 -11.5 12 -9 12 -4 C12 2 6 6 0 11Z" fill="#E9D8B8" transform="translate(0,2)"/>
  <path d="M0 11 C-6 6 -12 2 -12 -4 C-12 -9 -8 -11.5 -4.5 -11.5 C-2.3 -11.5 -.8 -10.3 0 -8.6 C.8 -10.3 2.3 -11.5 4.5 -11.5 C8 -11.5 12 -9 12 -4 C12 2 6 6 0 11Z" fill="#A8C98F" transform="translate(0,1)"/>
  <path d="M0 11 C-6 6 -12 2 -12 -4 C-12 -9 -8 -11.5 -4.5 -11.5 C-2.3 -11.5 -.8 -10.3 0 -8.6 C.8 -10.3 2.3 -11.5 4.5 -11.5 C8 -11.5 12 -9 12 -4 C12 2 6 6 0 11Z" fill="#C3DFA8"/>
  <circle cx="7" cy="-6.4" r="1" fill="#F6B6C8"/><circle cx="-7.6" cy="-7" r=".9" fill="#FBD98A"/><circle cx="1" cy="6.6" r=".9" fill="#F6B6C8"/>
  </g><g class="tas-at" transform="translate(-7.2,1.4)"><g class="tas-hop h1"><g class="tas-wom" transform="scale(-.46,.46)">
    <ellipse cx="0" cy="7.4" rx="9" ry="1.6" fill="#000" opacity=".12"/>
    <rect x="-6.5" y="3.5" width="3" height="4" rx="1.4" fill="#7A5A44"/><rect x="3.5" y="3.5" width="3" height="4" rx="1.4" fill="#7A5A44"/>
    <ellipse cx="0" cy="0" rx="9" ry="6.6" fill="#9A7658"/><ellipse cx="1" cy="2.2" rx="5.5" ry="3.4" fill="#B8977A" opacity=".7"/>
    <circle cx="-6.6" cy="-3.6" r="4.6" fill="#9A7658"/>
    <circle cx="-9" cy="-7.4" r="1.7" fill="#9A7658"/><circle cx="-4.6" cy="-7.8" r="1.7" fill="#9A7658"/><circle cx="-4.6" cy="-7.8" r=".8" fill="#E9B8A8"/>
    <circle cx="-8" cy="-4.4" r=".75" fill="#2E2A2A"/><circle cx="-4.8" cy="-4.4" r=".75" fill="#2E2A2A"/>
    <ellipse cx="-6.5" cy="-1.8" rx="2.1" ry="1.4" fill="#4A3A32"/><ellipse cx="-9.2" cy="-2.6" rx="1" ry=".6" fill="#F3A6A0" opacity=".7"/><ellipse cx="-3.8" cy="-2.6" rx="1" ry=".6" fill="#F3A6A0" opacity=".7"/></g></g></g><g class="tas-at" transform="translate(6.4,.8)"><g class="tas-hop h2"><g class="tas-dev" transform="scale(.46)">
    <ellipse cx="0" cy="7.4" rx="9" ry="1.6" fill="#000" opacity=".12"/>
    <path d="M7 1 Q12 -1 12.5 -4" stroke="#2F2A2C" stroke-width="2.4" fill="none" stroke-linecap="round"/>
    <rect x="-5.5" y="3" width="2.8" height="4.4" rx="1.3" fill="#2F2A2C"/><rect x="3" y="3" width="2.8" height="4.4" rx="1.3" fill="#2F2A2C"/>
    <ellipse cx="1" cy="0" rx="8" ry="5.8" fill="#3A3436"/>
    <path d="M-4.5 -2.2 Q-1 .4 2.6 -1.4 L2.8 .4 Q-1 2.4 -4.2 -.2Z" fill="#F4EEE6"/>
    <circle cx="-5.2" cy="-4" r="4.6" fill="#3A3436"/>
    <ellipse cx="-8.4" cy="-8" rx="1.7" ry="2.2" fill="#3A3436"/><ellipse cx="-8.4" cy="-7.8" rx=".9" ry="1.3" fill="#F2A3B3"/>
    <ellipse cx="-2.2" cy="-8.2" rx="1.7" ry="2.2" fill="#3A3436"/><ellipse cx="-2.2" cy="-8" rx=".9" ry="1.3" fill="#F2A3B3"/>
    <circle cx="-6.8" cy="-4.6" r=".95" fill="#fff"/><circle cx="-3.6" cy="-4.6" r=".95" fill="#fff"/>
    <circle cx="-6.7" cy="-4.5" r=".55" fill="#1E1A1C"/><circle cx="-3.5" cy="-4.5" r=".55" fill="#1E1A1C"/>
    <ellipse cx="-5.2" cy="-2.4" rx="1.1" ry=".7" fill="#F2A3B3"/><path d="M-6.6 -1.3 Q-5.2 -.3 -3.8 -1.3" stroke="#F2A3B3" stroke-width=".6" fill="none" stroke-linecap="round"/></g></g></g><g class="tas-ball"><circle r="1.15" fill="#F28C52"/><path d="M-1.1 0 H1.1" stroke="#FFF4EA" stroke-width=".45"/>
    <animateMotion dur="1.6s" repeatCount="indefinite" path="M-3.2 -.6 Q0 -7.5 3 -.8 Q0 -7.5 -3.2 -.6" keyPoints="0;.5;1" keyTimes="0;.5;1" calcMode="spline" keySplines=".3 0 .7 1;.3 0 .7 1"/></g></svg>`;   // v3.12.2：Wombat（左，面向右）和 Devil（右，面向左）面對面玩球
const landC = () => [LAND.reduce((s, p) => s + p[0], 0) / LAND.length, LAND.reduce((s, p) => s + p[1], 0) / LAND.length];
const landInner = k => { const [cx, cy] = landC(); return LAND.map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k]); };
function landPath(dy) {
  const P = LAND, n = P.length, f = v => v.toFixed(1); let d = `M${P[0][0]} ${P[0][1] + dy}`;
  for (let i = 0; i < n; i++) { const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
    d += `C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6 + dy)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6 + dy)} ${p2[0]} ${p2[1] + dy}`; }
  return d + 'Z';
}
function fitLand(x, y) {                     // 在島外面的就往中心拉，直到進島裡
  const [cx, cy] = landC(), F = landInner(.86);
  for (let t = 1; t > .2; t -= .05) { const px = cx + (x - cx) * t, py = cy + (y - cy) * t; if (inPoly(px, py, F)) return [px, py]; }
  return [cx, cy];
}
const fitMarks = s => s.replace(/(class="ifl" transform="translate\(|<g transform="translate\()([\d.]+),([\d.]+)\)/g, (m, a, x, y) => { const [p, q] = fitLand(+x, +y); return `${a}${p.toFixed(1)},${q.toFixed(1)})`; });
const isNight = () => { const h = new Date().getHours(); return h < 6 || h >= 18; };
const MOON = () => `<g class="isl-moon" transform="translate(${MOON_XY})"><circle r="17" fill="#FFF3C4" opacity=".18"/><path d="M3 -13 A13 13 0 1 0 13 5 A10 10 0 1 1 3 -13Z" fill="#FFE9A8"/></g>
  <g class="isl-stars">${[[30, 18], [78, 10], [128, 30], [196, 12], [236, 30], [282, 14], [112, 56], [262, 52], [20, 60], [356, 66], [170, 44]].map(([x, y], i) => `<path d="M${x} ${y - 4} L${x + 1.1} ${y - 1.1} L${x + 4} ${y} L${x + 1.1} ${y + 1.1} L${x} ${y + 4} L${x - 1.1} ${y + 1.1} L${x - 4} ${y} L${x - 1.1} ${y - 1.1}Z" fill="#FFF6D6" style="animation-delay:${(i * .37) % 2}s"/>`).join('')}</g>`;

// ====================================================================
// v3.20（2026-11-30，Ben）預算＝信封：先分配，再花錢（參考 DuoPurse）
//  db.budgets = [{ id, name, icon, cats: ['分類k' 或 '分類k/子項目k'], target, roll: reset|keep, start: 'YYYY-MM' }]
//    id＝bdaily 是「日常開銷」：沒綁到其他預算、也沒選專案的支出都算它（取代舊的 db.plan.dailyLimit，第一次打開時搬過來當目標）
//  db.allocs = [{ id, t, by, month, total, parts: { 預算id: 金額 } }]　每按一次「確認分配」記一筆（可以撤銷）
//  這個月的額度＝這個月分配到的錢；這個月還沒分配到的話，先用「每月目標」
//  沒花完：reset＝每月歸零；keep＝留著累積（超支也會帶到下個月）
//  有選專案的支出只算專案，不算任何預算
// ====================================================================
var BUD_DAILY = 'bdaily';
var BUD_ICONS = ['🏠', '💡', '🏡', '🛒', '🍽️', '🚗', '💰', '🎁', '🐾', '👶', '🏋️', '📦'];
function BUDS() {
  const mk = t => ({ id: BUD_DAILY, name: '日常開銷', icon: '🏠', cats: [], target: t, roll: 'reset', start: ymd(new Date()).slice(0, 7) });
  if (!Array.isArray(db.budgets)) { const P = db.plan || {}; db.budgets = [mk(P.dailyOn ? (parseFloat(P.dailyLimit) || 0) : 0)]; }
  if (!db.budgets.some(b => b.id === BUD_DAILY)) db.budgets.unshift(mk(0));
  return db.budgets;
}
function ALLOCS() { return Array.isArray(db.allocs) ? db.allocs : (db.allocs = []); }
function monAdd(m, k) { return ymd(new Date(+m.slice(0, 4), +m.slice(5, 7) - 1 + k, 1)).slice(0, 7); }
function budOfPart(q) {                       // 這一份支出算哪個預算：先找綁子項目的，再找綁整個分類的，都沒有＝日常開銷
  const L = BUDS().filter(b => b.id !== BUD_DAILY), k1 = q.cat + '/' + (q.sub || '');
  const b = L.find(z => (z.cats || []).includes(k1)) || L.find(z => (z.cats || []).includes(q.cat));
  return b ? b.id : BUD_DAILY;
}
function budSpentMap(month) {
  const out = {};
  for (const x of db.expenses) {
    if (txType(x) !== 'expense' || !x.date || x.date.slice(0, 7) !== month || projOf(x) !== PROJ_DAILY) continue;
    for (const q of expParts(x)) { if (!(q.amount > 0)) continue; const id = budOfPart(q); out[id] = r2((out[id] || 0) + q.amount); }
  }
  return out;
}
function budAlloc(id, month) { return r2(sumOf(ALLOCS().filter(a => a.month === month), a => +(a.parts || {})[id] || 0)); }
function budState(b, month, cache) {          // { quota 這個月額度, alloc 這個月分配到的, spent, carry 上個月帶來, left 剩多少 }
  cache = cache || {};
  const one = m => { const al = budAlloc(b.id, m), sp = (cache[m] || (cache[m] = budSpentMap(m)))[b.id] || 0; return { quota: al > 0 ? al : +b.target || 0, alloc: al, spent: sp }; };
  let carry = 0;
  if (b.roll === 'keep' && b.start && b.start < month) for (let m = b.start, i = 0; m < month && i < 60; m = monAdd(m, 1), i++) { const o = one(m); carry = r2(carry + o.quota - o.spent); }
  const o = one(month);
  return { ...o, carry, left: r2(carry + o.quota - o.spent) };
}
function budRow(b, month, cache) {
  const s = budState(b, month, cache), cap = r2(s.carry + s.quota), over = s.left < 0;
  if (cap <= 0 && !s.carry && !(s.alloc > 0) && !(+b.target)) return `<span class="bud-h"><span>${b.icon || '📦'} ${esc(b.name)}<small>${b.roll === 'keep' ? '留著累積' : '每月歸零'}</small></span><b>${money(s.spent)}</b></span>
    <small class="muted">${+month.slice(5, 7)}月 已花 ${money(s.spent)}・還沒設目標、也還沒分配</small>`;
  const pc = cap > 0 ? Math.min(100, s.spent / cap * 100) : s.spent ? 100 : 0;
  return `<span class="bud-h"><span>${b.icon || '📦'} ${esc(b.name)}<small>${b.roll === 'keep' ? '留著累積' : '每月歸零'}</small></span><b class="${over ? 'neg' : 'pos'}">${over ? '超過 ' + money(-s.left) : '剩 ' + money(s.left)}</b></span>
    ${cap > 0 || s.spent ? `<span class="bar"><i style="width:${pc}%;background:${over ? '#E0796B' : pc > 80 ? '#E8B44C' : '#6FAE5A'}"></i></span>` : ''}
    <small class="muted">${+month.slice(5, 7)}月 已花 ${money(s.spent)}・額度 ${money(s.quota)}${s.alloc > 0 ? '' : +b.target ? '（還沒分配，先用目標）' : '（還沒分配）'}${s.carry ? `・上個月帶來 ${money(s.carry)}` : ''}</small>`;
}

// ---- 新增／修改預算 ----
function editBudget(b, back) {
  const isNew = !b, daily = !!b && b.id === BUD_DAILY, mon = ymd(new Date()).slice(0, 7);
  const v = { name: '', icon: '💡', cats: [], target: '', roll: 'reset', ...(b ? JSON.parse(JSON.stringify(b)) : {}) };
  v.cats = v.cats || [];
  const others = new Set(BUDS().filter(z => z !== b && z.id !== BUD_DAILY).flatMap(z => z.cats || []));
  const catRow = c => {
    const whole = v.cats.includes(c.k), taken = others.has(c.k);
    return `<div class="bcat"><label class="check"><input type="checkbox" data-c="${c.k}"${whole ? ' checked' : ''}${taken ? ' disabled' : ''}> ${c.icon || ''} ${esc(c.name)}${taken ? '<small class="muted">（已經在別的預算）</small>' : ''}</label>
      ${!whole && !taken && (c.subs || []).length ? `<div class="bsubs">${c.subs.map(s => { const k = c.k + '/' + s.k; return `<button type="button" data-s="${k}" class="${v.cats.includes(k) ? 'on' : ''}"${others.has(k) ? ' disabled' : ''}>${esc(s.name)}</button>`; }).join('')}</div>` : ''}</div>`;
  };
  const draw = () => {
    openSheet(`<div class="shead"><button class="txt" id="be-back">‹ 返回</button><b>${isNew ? '新增預算' : '修改預算'}</b><button class="txt strong" id="be-save">儲存</button></div>
      ${b ? `<div class="bud solo">${budRow(b, mon)}</div>` : ''}
      <label>名字</label><input id="be-name" value="${esc(v.name)}" placeholder="例如：帳單／水電、房租、儲蓄"${daily ? ' readonly' : ''}>
      <label>圖示</label><div class="iconpick">${BUD_ICONS.map(i => `<button type="button" data-i="${i}" class="${v.icon === i ? 'on' : ''}">${i}</button>`).join('')}</div>
      <label>每月目標（${CUR.sym}，可以不填）</label><input id="be-t" type="number" ${amtAttrs()} min="0" value="${v.target || ''}" placeholder="0">
      <p class="hint">分配預算時，「自動分配」會補到這個數字；這個月還沒分配的話，先用它當這個月的額度。</p>
      <label>沒花完的錢</label><div class="seg seg2 beroll">${[['reset', '每月歸零'], ['keep', '留著累積']].map(([k, n]) => `<button type="button" data-r="${k}" class="${v.roll === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <p class="hint">${v.roll === 'keep' ? '這個月沒花完的會留到下個月一起用；超支的話，下個月也會少。' : '每個月 1 號重新算，沒花完的不帶到下個月。'}</p>
      ${daily ? '<p class="hint">「日常開銷」＝沒綁到其他預算、也沒選專案的支出，所以不用選分類。</p>'
        : `<label>算哪些支出分類</label><p class="hint">勾整個分類，或只點裡面的子項目。</p><div class="card bcats">${catsOf('expense').map(catRow).join('')}</div>`}
      <p class="err" id="be-err"></p>${isNew || daily ? '' : '<div class="btns"><button class="danger" id="be-del">刪除這個預算</button></div><p class="hint">刪除後，這些分類的支出回到「日常開銷」；帳不會被刪。</p>'}`);
    const keep = () => { if (!daily) v.name = $('#be-name').value; v.target = $('#be-t').value; };
    $('#be-back').onclick = back;
    $('#sheet .iconpick').onclick = e => { const x = e.target.closest('button'); if (!x) return; keep(); v.icon = x.dataset.i; draw(); };
    $('#sheet .beroll').onclick = e => { const x = e.target.closest('button'); if (!x) return; keep(); v.roll = x.dataset.r; draw(); };
    $('#sheet').querySelectorAll('[data-c]').forEach(i => i.onchange = () => { keep(); const k = i.dataset.c;
      v.cats = v.cats.filter(z => z !== k && !z.startsWith(k + '/')); if (i.checked) v.cats.push(k); draw(); });
    $('#sheet').querySelectorAll('[data-s]').forEach(x => x.onclick = () => { keep(); const k = x.dataset.s; v.cats = v.cats.includes(k) ? v.cats.filter(z => z !== k) : [...v.cats, k]; draw(); });
    $('#be-save').onclick = () => {
      keep(); const name = (v.name || '').trim();
      if (!name) return $('#be-err').textContent = '請填名字';
      if (!daily && !v.cats.length) return $('#be-err').textContent = '請選至少一個分類（勾分類或點子項目）';
      const data = { name, icon: v.icon, cats: daily ? [] : v.cats, target: parseFloat(v.target) || 0, roll: v.roll };
      if (isNew) BUDS().push({ id: uid(), start: mon, ...data });
      else { if (b.roll !== 'keep' && data.roll === 'keep') data.start = mon; Object.assign(b, data); }
      save(); toast('已儲存'); back();
    };
    if ($('#be-del')) $('#be-del').onclick = () => { $('#be-del').outerHTML = '<button class="danger" id="be-del2">確定刪除</button>';
      $('#be-del2').onclick = () => { db.budgets = BUDS().filter(z => z !== b); save(); toast('已刪除'); back(); }; };
  };
  draw();
}

// ---- 分配預算：自己輸入這次要分多少，再分到每個預算 ----
function openAlloc(back) {
  const mon = ymd(new Date()).slice(0, 7), v = { total: '', parts: {} };
  const draw = () => {
    const cache = {}, L = BUDS(), mine = ALLOCS().filter(a => a.month === mon);
    openSheet(`<div class="shead"><button class="txt" id="al-back">‹ 返回</button><b>分配預算</b><span style="width:52px"></span></div>
      <div class="card alc"><small>這次要分配多少（${CUR.sym}）</small><input id="al-tot" type="number" ${amtAttrs()} min="0" value="${v.total}" placeholder="例如：剛領到的薪水">
        <small>待分配金額</small><b id="al-rest">${money(0)}</b>
        <div class="row2"><button type="button" id="al-auto">✨ 自動分配</button><button type="button" id="al-clr">↺ 清除全部</button></div></div>
      ${L.map(b => { const s = budState(b, mon, cache), need = Math.max(0, r2((+b.target || 0) - s.alloc));
        return `<div class="card alrow"><div><b>${b.icon || '📦'} ${esc(b.name)}</b><small>剩 ${money(s.left)}${+b.target ? need ? `・尚需 ${money(need)}` : '・✓ 已滿足目標' : ''}</small></div><input class="al-in" data-id="${b.id}" type="number" ${amtAttrs()} min="0" value="${v.parts[b.id] || ''}" placeholder="0"></div>`; }).join('')}
      <div class="mbal"><span>本次分配</span><b id="al-sum">${money(0)}</b></div>
      <p class="err" id="al-err"></p>
      <div class="btns"><button class="primary" id="al-ok">確認分配</button></div>
      <p class="hint">分到的錢就是這個預算 ${+mon.slice(5, 7)} 月的額度；同一個月可以分好幾次，會加在一起。</p>
      ${mine.length ? `<div class="sec">${+mon.slice(5, 7)}月已經分配</div><div class="list">${mine.slice().reverse().map(a => `<div class="lrow"><span class="lv big">${money(sumOf(Object.values(a.parts || {}), n => +n || 0))}<small>${a.t ? mdFmt(ymd(new Date(a.t))) : ''}${a.by ? '・' + esc(nm(a.by)) : ''}・${Object.entries(a.parts || {}).map(([id, n]) => { const z = L.find(q => q.id === id); return (z ? z.name : '已刪除') + ' ' + money(+n); }).join('、')}</small></span><button type="button" class="txt" data-undo="${a.id}">撤銷</button></div>`).join('')}</div>` : ''}`);
    const keep = () => { v.total = $('#al-tot').value; $('#sheet').querySelectorAll('.al-in').forEach(i => { v.parts[i.dataset.id] = i.value; }); };
    const live = () => { keep(); const sum = r2(sumOf(Object.values(v.parts), n => +n || 0)), rest = r2((parseFloat(v.total) || 0) - sum);
      $('#al-sum').textContent = money(sum); $('#al-rest').textContent = money(rest); $('#al-rest').className = rest < 0 ? 'neg' : 'pos'; $('#al-err').textContent = ''; };
    live();
    $('#al-tot').oninput = live; $('#sheet').querySelectorAll('.al-in').forEach(i => i.oninput = live);
    $('#al-back').onclick = back;
    $('#al-clr').onclick = () => { keep(); v.parts = {}; draw(); };
    $('#al-auto').onclick = () => {
      keep(); let left = parseFloat(v.total) || 0;
      if (!(left > 0)) return $('#al-err').textContent = '先輸入這次要分配多少';
      const c2 = {}; v.parts = {};
      for (const b of L) { const need = Math.max(0, r2((+b.target || 0) - budState(b, mon, c2).alloc)), put = r2(Math.min(need, left)); if (put > 0) { v.parts[b.id] = put; left = r2(left - put); } }
      if (!Object.keys(v.parts).length) { draw(); return $('#al-err').textContent = '每個預算都已經滿足目標了（或還沒設目標），請自己填'; }
      draw();
    };
    $('#al-ok').onclick = () => {
      keep(); const parts = {};
      for (const [id, n] of Object.entries(v.parts)) { const a = r2(parseFloat(n) || 0); if (a < 0) return $('#al-err').textContent = '金額不能是負的'; if (a > 0) parts[id] = a; }
      const sum = r2(sumOf(Object.values(parts))), tot = parseFloat(v.total) || 0;
      if (!sum) return $('#al-err').textContent = '還沒分配任何金額';
      if (tot && sum > tot + 0.001) return $('#al-err').textContent = '分配的比這次要分的錢還多';
      ALLOCS().push({ id: uid(), t: Date.now(), by: getMe() || '', month: mon, total: tot || sum, parts });
      save(); toast(tot && tot > sum ? `已分配，還有 ${money(r2(tot - sum))} 沒分` : '已分配'); back();
    };
    $('#sheet').querySelectorAll('[data-undo]').forEach(x => x.onclick = () => {
      if (!x.dataset.sure) { x.dataset.sure = '1'; x.textContent = '確定撤銷？'; return; }
      keep(); db.allocs = ALLOCS().filter(a => a.id !== x.dataset.undo); save(); toast('已撤銷'); draw();
    });
  };
  draw();
}

// ====================================================================
// v3.21（2026-12-01，Sarah）信用卡繳款：繳費金額（先填好現在欠的全部）＋扣款帳戶 → 記一筆轉帳（扣款帳戶 → 這張卡，日期今天）
// ====================================================================
// v3.41（2026-12-10，Sarah）繳款時自動存入上一期的預估里程（方案有選航空點數的才算；已存過的那期不重複）
function payRebates(a) {
  if (!(a.plans || []).some(p => p.kind === 'miles' && progOf(p.prog))) return [];
  const [s0] = cardPeriod(a), r = cardRebate(a, cardPeriod(a, addDays(s0, -1)));
  return r.lines.filter(l => l.p.kind === 'miles' && progOf(l.p.prog) && Math.floor(l.v) > 0)
    .map(l => ({ p: l.p, v: Math.floor(l.v), note: `${r.e.slice(5).replace('-', '/')} 期 ${l.p.name}`, s: r.s, e: r.e }))
    .filter(z => !(a.rebates || []).some(g => g.note === z.note));
}
function openPay(a, back) {
  const c = a.cur || HOME, debt = rC(Math.max(0, -acctBalance(a)), c);
  const opts = db.accounts.filter(z => z.type !== 'credit' && (z.cur || HOME) === c);
  const pf = opts.some(z => z.id === a.payFrom) ? a.payFrom : '';
  const auto = payRebates(a);   // v3.41
  openSheet(`<div class="shead"><button class="txt" id="py-back">‹ 返回</button><b>💳 繳款・${esc(a.name)}</b><span style="width:52px"></span></div>
    <p class="hint">現在欠款：${moneyC(-debt, c)}</p>
    <label>繳費金額</label>
    <input id="py-amt" type="number" ${amtAttrsC(c)} min="0" value="${debt || ''}" placeholder="0">
    <label>扣款帳戶</label>
    ${opts.length ? `<select id="py-from"><option value="">請選擇</option>${opts.map(z => `<option value="${z.id}"${z.id === pf ? ' selected' : ''}>${esc(z.name)}${z.last4 ? ` (${esc(z.last4)})` : ''}</option>`).join('')}</select>
    <p class="hint">選一次就會記住，下次不用再選。</p>`
      : `<p class="empty">還沒有${curInfo(c).name}的銀行或現金帳戶。先到「帳戶」新增一個，才能繳款。</p>`}
    <p class="hint">會記成一筆「轉帳」（日期今天），不算支出。</p>
    ${auto.length ? `<div class="card" style="margin-top:10px"><b>✈️ 同時自動存入回饋</b>${auto.map(z => `<div class="pline"><span>${esc(progOf(z.p.prog).airline)}<small>${mdFmt(z.s)}–${mdFmt(z.e)} 那期・${esc(z.p.name)}</small></span><b class="pos">+${num1(z.v)} 點</b></div>`).join('')}<p class="hint" style="margin-bottom:0">預估值；之後可在卡片頁「回饋紀錄」修改。</p></div>` : ''}
    <p class="err" id="py-err"></p>
    <div class="btns"><button class="primary" id="py-ok"${opts.length ? '' : ' disabled'}>確定繳款</button></div>`);
  $('#py-back').onclick = back || closeSheet;
  $('#py-ok').onclick = () => {
    const amt = rC(parseFloat($('#py-amt').value) || 0, c), from = $('#py-from') ? $('#py-from').value : '';
    if (!(amt > 0)) return $('#py-err').textContent = '請填繳費金額';
    if (!from) return $('#py-err').textContent = '請選扣款帳戶';
    db.expenses.push({ id: uid(), t: Date.now(), by: getMe(), type: 'transfer', amount: amt, cat: 'transfer', sub: '', acct: from, toAcct: a.id, plan: '', date: ymd(new Date()), merchant: '', note: '' });
    a.payFrom = from;
    const td = ymd(new Date()); a.rebates = a.rebates || [];
    auto.forEach(z => { const reb = { id: uid(), kind: 'miles', value: z.v, date: td, note: z.note, tx: '', prog: z.p.prog, auto: 'pay' };
      syncPointLog(['reb', reb.id], z.v, z.p.prog, { date: td, src: 'card', note: z.note }); a.rebates.push(reb); });
    save(); toast(auto.length ? '已繳款，回饋已存入點數' : '已繳款'); (back || closeSheet)();
  };
}

// ==== v3.26 訂閱（統計頁「訂閱」）：db.subs = [{ id, name, amount, cycle: 'm'|'w'|'y', mon, day, wd(週幾 0=日), acct, biz }]。只是清單：扣款日不記帳、不提醒 ====
const SUBS = () => db.subs || (db.subs = []);
const subMonthly = s => s.cycle === 'y' ? (+s.amount || 0) / 12 : s.cycle === 'w' ? (+s.amount || 0) * 52 / 12 : (+s.amount || 0);   // v3.31 加每週：一年 52 週 ÷ 12 個月
const CYC_RANK = { m: 0, w: 1, y: 2 };
const subWhen = s => s.cycle === 'y' ? `每年 ${s.mon} 月 ${s.day} 號` : s.cycle === 'w' ? `每週${'日一二三四五六'[+s.wd || 0]}` : `每月 ${s.day} 號`;
function renderSubs() {
  const sbz = bizOn && statOwn === 'biz', ck = sbz ? 'biznet' : 'net';   // v3.29 工作室看公司的訂閱和「公司網路訂閱」
  const subs = SUBS().filter(s => !bizOn || !!s.biz === sbz).sort((a, b) => (CYC_RANK[a.cycle] || 0) - (CYC_RANK[b.cycle] || 0) || (a.cycle === 'w' ? (+a.wd || 0) - (+b.wd || 0) : (+a.mon || 0) - (+b.mon || 0) || +a.day - +b.day));
  const tot = subs.reduce((t, s) => t + subMonthly(s), 0);
  const cat = (db.cats || []).find(c => c.k === ck);
  const g = {}; let n = 0;
  const ownOk = !cat || !bizOn || catBiz(ck) === sbz;   // v3.27
  if (cat && ownOk) for (const x of db.expenses) if (x.date.slice(0, 7) === moneyMonth && txType(x) === 'expense')
    for (const p of expParts(x)) if (p.cat === ck && p.amount > 0) { const sn = subName(ck, p.sub) || '（沒選子項目）'; g[sn] = (g[sn] || 0) + p.amount; n += p.amount; }
  const mm = +moneyMonth.slice(5, 7), when = moneyMonth === ymd(new Date()).slice(0, 7) ? '這個月' : mm + ' 月';
  $('#money-stat-body').innerHTML = `<div class="sec">我的訂閱</div>
    ${subs.length ? subs.map(s => `<button class="srow" data-sub="${s.id}"><span class="sl"><b>${esc(s.name)}</b><small>${subWhen(s)}${s.acct && acctName(s.acct) ? '・' + esc(acctName(s.acct)) : ''}</small></span><b>${money(+s.amount || 0)}${s.cycle === 'y' ? '<small>／年</small>' : s.cycle === 'w' ? '<small>／週</small>' : ''}</b></button>`).join('')
      : '<p class="empty">還沒有訂閱，按下面「＋ 新增訂閱」加第一個</p>'}
    ${subs.length ? `<div class="card subtot"><span>每月合計</span><b>${money(tot)}</b></div>${subs.some(s => s.cycle === 'y') ? '<p class="hint">每年扣一次的，用金額 ÷ 12 算進每月合計。</p>' : ''}${subs.some(s => s.cycle === 'w') ? '<p class="hint">每週扣一次的，用金額 × 52 ÷ 12 算進每月合計。</p>' : ''}` : ''}
    <div class="btns"><button id="sb-new">＋ 新增訂閱</button></div>
    <div class="sec">${when}實際花的${cat ? `（${esc(cat.name)}）` : ''}</div>
    ${!cat ? `<p class="empty">找不到「${sbz ? '公司網路訂閱' : '網路訂閱 / 手機網費'}」這個分類</p>` : !ownOk ? `<p class="empty">這個分類算${catBiz('net') ? '💼 公司' : '🏠 家裡'}的，切到那邊才看得到</p>`
      : n ? Object.entries(g).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="srank"><span class="sl">${esc(k)}</span><b>${money(v)}</b></div>`).join('') + `<div class="card subtot"><span>合計</span><b>${money(n)}</b></div>`
      : `<p class="empty">${when}這個分類還沒有記帳</p>`}`;
  $('#money-stat-body').querySelectorAll('[data-sub]').forEach(b => b.onclick = () => editSub(SUBS().find(s => s.id === b.dataset.sub)));
  $('#sb-new').onclick = () => editSub(null);
}
function editSub(s) {
  const isNew = !s, td = new Date(), v = { name: '', amount: '', cycle: 'm', mon: td.getMonth() + 1, day: td.getDate(), wd: td.getDay(), acct: '', ...(s || {}) };
  const nums = (a, b, cur) => Array.from({ length: b - a + 1 }, (_, i) => a + i).map(i => `<option value="${i}"${+cur === i ? ' selected' : ''}>${i}</option>`).join('');
  openSheet(`<div class="shead"><button class="txt" id="sb-cancel">取消</button><b>${isNew ? '新增訂閱' : '修改訂閱'}</b><button class="txt strong" id="sb-save">儲存</button></div>
    <label>名字</label><input id="sb-name" value="${esc(v.name)}" placeholder="例如：Netflix">
    <label>金額（A$）</label><input id="sb-amt" type="number" inputmode="decimal" step="any" class="big" value="${v.amount}" placeholder="0">
    <label>多久扣一次</label><select id="sb-cyc"><option value="m"${v.cycle !== 'y' && v.cycle !== 'w' ? ' selected' : ''}>每月</option><option value="w"${v.cycle === 'w' ? ' selected' : ''}>每週</option><option value="y"${v.cycle === 'y' ? ' selected' : ''}>每年</option></select>
    <div id="sb-monw"><label>幾月扣款</label><select id="sb-mon">${nums(1, 12, v.mon)}</select></div>
    <div id="sb-wdw"><label>星期幾扣款</label><select id="sb-wd">${['日', '一', '二', '三', '四', '五', '六'].map((n, i) => `<option value="${i}"${+v.wd === i ? ' selected' : ''}>週${n}</option>`).join('')}</select></div>
    <div id="sb-dayw"><label>幾號扣款</label><select id="sb-day">${nums(1, 31, v.day)}</select></div>
    ${bizOn ? `<label>算誰的</label><select id="sb-own"><option value="home">🏠 家裡</option><option value="biz"${(s ? s.biz : statOwn === 'biz') ? ' selected' : ''}>💼 公司</option></select>` : ''}
    <label>從哪個帳戶扣（可不填）</label><select id="sb-acct"><option value="">不填</option>${db.accounts.map(a => `<option value="${a.id}"${a.id === v.acct ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
    <p class="err" id="sb-err"></p>
    ${isNew ? '' : '<div class="btns"><button class="danger" id="sb-del">刪除這個訂閱</button></div>'}`);
  const back = () => { closeSheet(); renderMoney(); };
  const paint = () => { const c = $('#sb-cyc').value; $('#sb-monw').hidden = c !== 'y'; $('#sb-wdw').hidden = c !== 'w'; $('#sb-dayw').hidden = c === 'w'; }; paint(); $('#sb-cyc').onchange = paint;
  $('#sb-cancel').onclick = back;
  $('#sb-save').onclick = () => {
    const name = $('#sb-name').value.trim(), amount = parseFloat($('#sb-amt').value);
    if (!name) return $('#sb-err').textContent = '請寫訂閱的名字';
    if (!(amount > 0)) return $('#sb-err').textContent = '請寫金額';
    const o = { name, amount: Math.round(amount * 100) / 100, cycle: $('#sb-cyc').value, mon: +$('#sb-mon').value, day: +$('#sb-day').value, wd: +$('#sb-wd').value, acct: $('#sb-acct').value, biz: $('#sb-own') ? $('#sb-own').value === 'biz' : !!(s && s.biz) };
    if (isNew) SUBS().push({ id: uid(), ...o }); else Object.assign(s, o);
    save(); toast('已儲存'); back();
  };
  if (!isNew) $('#sb-del').onclick = e => {
    if (!e.target.dataset.warned) { e.target.dataset.warned = 1; e.target.textContent = '確定刪除？再按一次'; return; }
    db.subs = SUBS().filter(z => z !== s); save(); toast('已刪除'); back();
  };
}

// ==== v3.27 家裡／工作室：分類的 biz 開關決定這筆算誰的（一筆多分類就每一行各自算） ====
const catBiz = k => !!((db.cats || []).find(c => c.k === k) || {}).biz;
// ==== v3.33 每筆自己選家裡／公司（x.own、splits[i].own = 'home'|'biz'）；選了之後分類只列那一邊的 ====
const catFor = (own, exceptK) => { const l = catsOf('expense').filter(c => c.k !== exceptK && (!bizOn || !!c.biz === (own === 'biz'))); return (l[0] || catsOf('expense').find(c => c.k !== exceptK) || catsOf('expense')[0] || {}).k; };
function pickCatOwn(own, kind, cur, sub, done, back) {
  window.__catOwn = bizOn && kind === 'expense' ? own : '';
  pickCategory(kind, cur, sub, (k, s) => { window.__catOwn = ''; done(k, s); }, () => { window.__catOwn = ''; back(); });
}
const ownSeg = (id, v) => `<div class="seg seg2 ownseg" id="${id}"><button type="button" data-o="home" class="${v !== 'biz' ? 'on' : ''}">🏠 家裡</button><button type="button" data-o="biz" class="${v === 'biz' ? 'on' : ''}">💼 公司</button></div>`;
function ownSum(list) {                         // 統計頁最上面的支出／收入／結餘，只算家裡或工作室（v3.28 沒打開＝跟以前一樣全部算）
  bizCheck();
  const ob = statOwn === 'biz'; let out = 0, inc = 0;
  for (const x of list) {
    const t = txType(x);
    if (t === 'expense') { if (!bizOn) out += myAmt(x); else for (const p of expParts(x)) if ((p.own ? p.own === 'biz' : catBiz(p.cat)) === ob) out += p.amount; }
    else if (t === 'income' && (!bizOn || (x.own ? x.own === 'biz' : catBiz(x.cat)) === ob)) inc += myAmt(x);
  }
  return `<div class="card"><div class="mgrid2"><div><span>${!bizOn ? '' : ob ? '💼 公司' : '🏠 家裡'}支出</span><b class="neg">${money(out)}</b></div><div><span>收入</span><b class="pos">${money(inc)}</b></div></div>
    <div class="mbal"><span>結餘</span><b class="${inc - out >= 0 ? 'pos' : 'neg'}">${inc - out >= 0 ? '+' : ''}${money(inc - out)}</b></div></div>`;
}

// ==== v3.28 工作室功能只給 Sarah＋Ben 的帳號（登入 Email 的 SHA-256；不寫明文） ====
const BIZ_HASH = '87fd7fac185a931ec66d400b50daa8568445421503344b4b60bd637279b346e9';
let bizOn = false, bizEm = null;
function bizCheck() {
  let em = ''; try { em = ((typeof SY !== 'undefined' && SY.st().sess) || {}).email || ''; } catch (e) { }
  em = em.trim().toLowerCase();
  if (em === bizEm) return; bizEm = em;
  if (!em || !(window.crypto && crypto.subtle)) { if (bizOn) { bizOn = false; renderMoney(); } return; }
  crypto.subtle.digest('SHA-256', new TextEncoder().encode(em)).then(b => {
    const on = [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('') === BIZ_HASH;
    if (on) bizMigrate();
    if (on !== bizOn) { bizOn = on; renderMoney(); }
  }).catch(() => { });
}
function bizMigrate() {                           // 工作室分類：「工作」算工作室，新增「員工薪水」「員工教育費」（固定代號，兩支手機都加也不會重複）
  if (!db.cats || db.bizv >= 2) return;
  if (!db.bizv) { const w = db.cats.find(c => c.k === 'work'); if (w) w.biz = true; }
  [['staffpay', '👥', '員工薪水'], ['stafftrain', '🎓', '員工教育費']].forEach(([k, icon, name]) => {
    if (!db.cats.some(c => c.k === k || (c.kind === 'expense' && c.name === name))) db.cats.push({ k, icon, name, color: '#E2E8EE', kind: 'expense', subs: [], biz: true }); });
  if (!db.cats.some(c => c.k === 'biznet'))        // v3.29
    db.cats.push({ k: 'biznet', icon: '💼', name: '公司網路訂閱', color: '#DFEEDD', kind: 'expense', biz: true,
      subs: [{ k: 'biznet_phone', name: '手機' }, { k: 'biznet_net', name: '網路' }, { k: 'biznet_stream', name: '串流訂閱' }] });
  db.bizv = 2; save();
}
setTimeout(bizCheck, 300); setInterval(bizCheck, 5000);   // 登入／登出後幾秒內會跟著變

// ---- v3.36 字體（存在這支手機） ----
function fontOf() { try { return localStorage.getItem('our-wallet-font') === 'jason' ? 'jason' : 'round'; } catch (e) { return 'round'; } }
function pickFont(back) {
  const cur = fontOf();
  const opt = (k, name, fam) => `<button type="button" data-f="${k}" class="${cur === k ? 'on' : ''}"><span class="fp-name">${cur === k ? '✓ ' : ''}${name}</span><span class="fp-demo" style="font-family:${fam}">今天買了咖啡 A$5.50</span></button>`;
  openSheet(`<div class="shead"><button class="txt" id="fp-back">‹ 返回</button><b>字體</b><span></span></div>
    <div class="font-pick">${opt('round', '甜圓體（原本的）', "'Chiron GoRound TC',sans-serif")}${opt('jason', '清松手寫體', "'JasonWriting1','Chiron GoRound TC',sans-serif")}</div>
    <p class="hint">只會改這支手機。第一次選清松手寫體要有網路，下載一下就好。</p>`);
  $('#fp-back').onclick = back;
  $('#sheet').querySelectorAll('.font-pick button').forEach(b => b.onclick = () => {
    const k = b.dataset.f; try { localStorage.setItem('our-wallet-font', k); } catch (e) { }
    document.documentElement.classList.toggle('font-jason', k === 'jason'); pickFont(back);
  });
}

// ---- v3.37 統計：月／年／近 12 個月、每個月展開 ----
let statSpan = 'month';
const statOpenK = new Set(), listOpen = new Set();

function statRange() {               // [開始月, 結束月]（含）
  if (statSpan === 'year') { const y = moneyMonth.slice(0, 4); return [y + '-01', y + '-12']; }
  if (statSpan === '12m') { const d = new Date(); return [ymd(new Date(d.getFullYear(), d.getMonth() - 11, 1)).slice(0, 7), ymd(d).slice(0, 7)]; }
  return [moneyMonth, moneyMonth];
}
function statIn(date) { if (statBy === 'sub') return date.slice(0, 7) === moneyMonth; const [a, b] = statRange(), m = date.slice(0, 7); return m >= a && m <= b; }
function statTitle() { const [a] = statRange(); if (statSpan === 'year') return `${a.slice(0, 4)}年`; if (statSpan === '12m') return '近 12 個月'; return `${+a.slice(0, 4)}年${+a.slice(5)}月`; }
const statKeyOf = r => statBy === 'cat' ? (r.cat || 'other') : statBy === 'proj' ? r.proj : (r.acct || '_none');
const byDaySort = (a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : (b.t || 0) - (a.t || 0);
function dayRows(xs) { let h = '', last = ''; xs.slice().sort(byDaySort).forEach(x => { if (x.date !== last) { last = x.date; const d = parseYmd(x.date); h += `<div class="mday-h">${d.getMonth() + 1}/${d.getDate()}（${WEEK[d.getDay()]}）</div>`; } h += xrowHtml(x); }); return h; }
function noteClean37() {   // Sarah 12/6 選 A：自動記帳填的備註（例如 American Express$176.48）清掉，原文留在 raw
  let n = 0; for (const x of db.expenses) if (String(x.id || '').startsWith('ib_') && x.note && /\$\s?\d/.test(x.note)) { if (!x.raw) x.raw = x.note; x.note = ''; n++; }
  if (n) save();
}
const keepY = () => { const sc = $('.mscroll'), y = sc.scrollTop; renderMoney(); sc.scrollTop = y; };
// ---- 統計：按一行（交通、外食…）直接在下面展開那一項的每一筆 ----
function statRowsOpen(list) {
  if (statBy === 'sub') return;
  const body = $('#money-stat-body'); if (!body) return;
  body.querySelectorAll('.srank[data-k]').forEach(el => {
    const k = el.dataset.k;
    if (statOpenK.has(k)) {
      el.classList.add('open');
      const xs = list.filter(x => statRows([x], statKind).some(r => String(statKeyOf(r)) === k));
      el.insertAdjacentHTML('afterend', `<div class="sdetail">${xs.length ? dayRows(xs) : '<p class="empty">沒有紀錄</p>'}</div>`);
    }
    el.onclick = () => { statOpenK.has(k) ? statOpenK.delete(k) : statOpenK.add(k); keepY(); };
  });
  body.querySelectorAll('.sdetail').forEach(d => d.onclick = e => { const x = e.target.closest('.xrow'); if (!x) return; const t = db.expenses.find(z => z.id === x.dataset.id); if (t) openTx(t); });
}
// ---- 明細：一個月一行，按了展開／收起 ----
function renderListMonths() {
  const by = {};
  for (const x of db.expenses) { const m = x.date.slice(0, 7); (by[m] = by[m] || []).push(x); }
  const ms = Object.keys(by).sort().reverse(), all = ms.length && ms.every(m => listOpen.has(m));
  const rows = ms.map(m => {
    const xs = by[m], out = xs.filter(x => txType(x) === 'expense').reduce((s, x) => s + myAmt(x), 0), inc = xs.filter(x => txType(x) === 'income').reduce((s, x) => s + myAmt(x), 0), op = listOpen.has(m);
    return `<button type="button" class="mrow${op ? ' open' : ''}" data-m="${m}"><span class="mi">🗓️</span><span class="mn">${+m.slice(0, 4)}年${+m.slice(5)}月<small>${xs.length} 筆${inc ? '・收入 ' + money(inc) : ''}</small></span><span class="mv neg">${money(out)}</span><span class="chev2">⌄</span></button>${op ? `<div class="mbody">${dayRows(xs)}</div>` : ''}`;
  }).join('');
  $('#money-list').innerHTML = `<div class="lm-bar"><span></span>${ms.length ? `<button type="button" id="lm-all">${all ? '⌃ 全部收起' : '⌄ 全部展開'}</button>` : ''}</div>`
    + (rows || '<p class="empty">還沒有記帳，到「帳戶」頁按右上角「＋」記第一筆吧</p>');
  if ($('#lm-all')) $('#lm-all').onclick = () => { if (all) listOpen.clear(); else ms.forEach(m => listOpen.add(m)); keepY(); };
  $('#money-list').querySelectorAll('.mrow').forEach(b => b.onclick = () => { const m = b.dataset.m; listOpen.has(m) ? listOpen.delete(m) : listOpen.add(m); keepY(); });
}
