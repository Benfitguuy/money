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
const ptsBal = p => Math.round(((p.init || 0) + (p.log || []).reduce((s, l) => s + l.value, 0) + autoEarned(p).total) * 10) / 10;
function expensePointsHint(f) {          // 記一筆時：這筆會累積哪些點數
  const amt = parseFloat(f.amount); if (f.type !== 'expense' || !(amt > 0)) return '';
  const hits = PTS().filter(p => p.rule && p.rule.on && p.rule.rate > 0 && ruleMatch(p.rule, { ...f, type: 'expense' }) && f.date >= (p.rule.since || '0000'))
    .map(p => `${esc(p.airline)} +${num1(earnOf(p.rule, amt))} 點`);
  return hits.length ? '🎯 這筆會累積：' + hits.join('、') : '';
}
const pts = n => num1(n) + ' 點';
const freqName = k => (FREQ.find(f => f[0] === k) || FREQ[2])[1];
const insPer = i => (i.premium || 0) + (i.riders || []).reduce((s, r) => s + (r.premium || 0), 0);   // 每期保費＝主約＋附約
const insYear = i => (FREQ.find(z => z[0] === i.freq) || FREQ[2])[2] * insPer(i);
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
      ${p.rule && p.rule.on ? `<small class="pc-last">🎯 消費自動累積 ${num1(autoEarned(p).total)} 點</small>` : ''}<small class="pc-last">${last ? `最近：${last.date}　${last.value > 0 ? '+' : ''}${num1(last.value)}　${esc(srcName(last))}` : '還沒有紀錄'}</small></button>`;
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
    <p class="hint">改「現在有幾點」不會動到下面的紀錄，只會把起始點數調整到對。</p>
    <p class="err" id="e-err"></p>
    ${isNew ? '' : '<div class="btns"><button class="danger" id="e-del">刪除這個航空公司</button></div>'}`);
  const paintRule = () => $('#e-rule').hidden = !$('#e-on').checked; paintRule(); $('#e-on').onchange = paintRule;
  $('#e-cancel').onclick = () => isNew ? (closeSheet(), renderMoney()) : openProg(p);
  $('#e-save').onclick = () => {
    const airline = $('#e-air').value.trim(), bal = parseFloat($('#e-bal').value) || 0;
    if (!airline) return $('#e-err').textContent = '請寫名稱';
    const prog = p || { id: uid(), init: 0, log: [] };
    prog.airline = airline; prog.member = $('#e-mem').value.trim();
    const [rc, rs] = $('#e-cat').value.split('|');
    prog.rule = { on: $('#e-on').checked, rate: parseFloat($('#e-rate').value) || 0, kw: $('#e-kw').value.trim(), cat: rc || '', sub: rs || '', since: $('#e-since').value || ymd(new Date()) };
    prog.init = Math.round((bal - (ptsBal(prog) - (prog.init || 0))) * 10) / 10;
    if (isNew) PTS().push(prog);
    save(); toast('已儲存'); openProg(prog);
  };
  if (!isNew) $('#e-del').onclick = () => {
    if (!confirmDel('刪除後這個航空公司的點數紀錄都會不見，確定嗎？')) return;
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
function renderIns() {
  const all = INS().slice().sort((a, b) => (a.start || '') < (b.start || '') ? 1 : -1);
  const list = all.filter(i => !i.ended), done = all.filter(i => i.ended);       // v2.5 已結束的不算保費、放最下面
  const year = list.reduce((s, i) => s + insYear(i), 0);
  let h = `<div class="card"><div class="mgrid2"><div><span>每年保費合計</span><b>${money(year)}</b></div><div><span>平均每月</span><b>${money(year / 12)}</b></div></div>
    <p class="hint">${list.length} 張有效保單（主約＋附約一起算）${done.length ? `・${done.length} 張已結束不算` : ''}</p></div>`;
  const card = i => {
    const pr = i.promo || {}, due = pr.points && i.start && pr.months ? addMonths(i.start, +pr.months) : '';
    const promo = pr.points ? (pr.logId ? `<em class="tag ok">✈️ ${num1(pr.points)} 點已存入</em>` : `<em class="tag">✈️ ${due ? due + ' 可得' : '可得'} ${num1(pr.points)} 點</em>`) : '';
    return `<button class="pcard" data-ins="${i.id}"><span class="pc-top"><span class="pc-ic">🛡️</span><span class="pc-n">${esc(i.name)}<small>${[i.company, i.insured && '被保險人 ' + i.insured].filter(Boolean).map(esc).join('・')}</small></span><span class="chev">›</span></span>
      <span class="pc-row"><b>${money(insPer(i))}</b><small>／${freqName(i.freq)}${(i.riders || []).length ? `（含附約 ${i.riders.length} 個）` : ''}</small><span class="sp"></span><small>${i.ended ? `<em class="tag">已結束${i.endDate ? ' ' + i.endDate : ''}</em>` : i.start ? i.start + ' 開始' : ''}</small></span>
      ${promo || pr.weeks ? `<span class="pc-row">${promo}${pr.weeks ? `<em class="tag">🎁 ${pr.weeks} 週免費</em>` : ''}</span>` : ''}</button>`;
  };
  h += list.map(card).join('');
  if (!all.length) h += '<p class="empty">還沒有保單，按右上角「＋ 新增保單」。</p>';
  else if (!list.length) h += '<p class="empty">目前沒有有效的保單。</p>';
  if (done.length) h += `<div class="sec">已結束</div><div class="ins-ended">${done.map(card).join('')}</div>`;
  $('#money-ins').innerHTML = h;
  $('#money-ins').querySelectorAll('[data-ins]').forEach(b => b.onclick = () => editIns(INS().find(z => z.id === b.dataset.ins)));
}
function editIns(src) {
  const isNew = !src;
  const v = JSON.parse(JSON.stringify(src || { name: '', company: '', insured: '', premium: '', freq: 'month', riders: [], start: ymd(new Date()), promo: {}, note: '' }));
  v.promo = v.promo || {}; v.riders = v.riders || [];
  const read = () => {            // 把畫面上填的先收起來（新增附約時要重畫）
    if (!$('#i-name')) return;
    Object.assign(v, { name: $('#i-name').value.trim(), company: $('#i-co').value.trim(), insured: $('#i-who').value.trim(),
      premium: parseFloat($('#i-prem').value) || '', start: $('#i-start').value, note: $('#i-note').value.trim(), endDate: $('#i-end') ? $('#i-end').value : (v.endDate || '') });
    v.riders = [...$('#sheet').querySelectorAll('.rider')].map(r => ({ name: r.querySelector('.r-n').value.trim(), premium: parseFloat(r.querySelector('.r-p').value) || '' }));
    Object.assign(v.promo, { months: parseFloat($('#i-pm').value) || '', points: parseFloat($('#i-pp').value) || '', prog: $('#i-pg').value,
      weeks: parseFloat($('#i-pw').value) || '', text: $('#i-pt').value.trim() });
  };
  const draw = () => {
    const pr = v.promo, due = pr.points && v.start && pr.months ? addMonths(v.start, +pr.months) : '';
    openSheet(`<div class="shead"><button class="txt" id="i-cancel">取消</button><b>${isNew ? '新增保單' : '修改保單'}</b><button class="txt strong" id="i-save">儲存</button></div>
      <div class="fsec">保單狀態</div>
      <div class="seg seg2" id="i-state"><button type="button" data-e="0" class="${v.ended ? '' : 'on'}">✅ 有效中</button><button type="button" data-e="1" class="${v.ended ? 'on' : ''}">⏹ 已結束</button></div>
      ${v.ended ? `<label>結束日期 <span class="opt-tag">可不填</span></label><input id="i-end" type="date" value="${v.endDate || ''}"><p class="hint">已結束的保單不算進每年保費合計，會放在保險頁最下面。</p>` : ''}
      <div class="fsec">基本資料</div>
      <label>保單名字</label><input id="i-name" value="${esc(v.name)}" placeholder="例如：醫療險、車險">
      <label>保險公司</label><input id="i-co" value="${esc(v.company)}" placeholder="例如：Bupa、NRMA">
      <label>被保險人</label><input id="i-who" list="i-whos" value="${esc(v.insured)}" placeholder="例如：Sarah"><datalist id="i-whos"><option value="Ben"><option value="Sarah"><option value="Ben、Sarah"></datalist>
      <div class="fsec">保費</div>
      <div class="row2"><div><label>保費（A$）</label><input id="i-prem" type="number" inputmode="decimal" step="0.01" value="${v.premium}"></div>
        <div><label>開始日期</label><input id="i-start" type="date" value="${v.start || ''}"></div></div>
      <label>繳費方式</label><div class="seg seg4" id="i-freq">${FREQ.filter((f, n) => n < FREQ_SHOW || f[0] === v.freq).map(([k, n]) => `<button type="button" data-f="${k}" class="${v.freq === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="fsec">附約 <button class="txt strong" id="i-addr" type="button">＋ 新增附約</button></div>
      ${v.riders.map((r, n) => `<div class="rider"><input class="r-n" value="${esc(r.name)}" placeholder="附約名稱"><input class="r-p" type="number" inputmode="decimal" step="0.01" value="${r.premium}" placeholder="保費"><button type="button" class="r-x" data-n="${n}" aria-label="刪除附約">✕</button></div>`).join('')
        || '<p class="hint" style="margin-top:0">沒有附約就不用填。附約保費跟主約一樣的繳費方式。</p>'}
      <div class="ptotal"><span>每期保費合計（主約＋附約）</span><b id="i-total">${money(insPer(v))}</b></div>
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
    $('#i-state').onclick = e => { const b = e.target.closest('button'); if (!b) return; read(); v.ended = b.dataset.e === '1'; if (v.ended && !v.endDate) v.endDate = ymd(new Date()); draw(); };
    $('#sheet').oninput = e => { if (e.target.id === 'i-prem' || e.target.classList.contains('r-p')) { read(); $('#i-total').textContent = money(insPer(v)); } };
    $('#sheet').querySelectorAll('.r-x').forEach(b => b.onclick = () => { read(); v.riders.splice(+b.dataset.n, 1); draw(); });
    ['#i-pm', '#i-pp', '#i-pg', '#i-start'].forEach(s => $(s).onchange = () => { read(); draw(); });
    $('#i-cancel').onclick = () => { closeSheet(); renderMoney(); };
    if ($('#i-got')) $('#i-got').onclick = () => { read(); v.promo.logId = v.promo.logId ? '' : 'pending'; draw(); };
    $('#i-save').onclick = () => {
      read();
      if (!v.name) return $('#i-err').textContent = '請寫保單名字';
      v.riders = v.riders.filter(r => r.name || r.premium);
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
    <div class="sec">帳戶</div>
    <div class="list"><button class="lrow" id="set-acct"><span class="ci">➕</span><span class="lv big">新增帳戶<small>信用卡、銀行、現金</small></span><span class="chev">›</span></button>
      <button class="lrow" id="set-csv"><span class="ci">📄</span><span class="lv big">匯入 CSV 檔案<small>從原本的記帳 App 匯出的檔案</small></span><span class="chev">›</span></button></div>
    <div class="sec sec-fl"><span>🌼 分類</span>${FLOWERS(5, 26)}</div>
    <div class="list"><button class="lrow" id="set-inc"><span class="ci" style="background:#DCEBDA">💰</span><span class="lv big">收入分類<small>${n('income')} 個</small></span><span class="chev">›</span></button>
      <button class="lrow" id="set-exp"><span class="ci" style="background:#F6E3D6">🍴</span><span class="lv big">支出分類<small>${n('expense')} 個</small></span><span class="chev">›</span></button></div>
    <div class="sec">專案・預算・借還款</div>
    <div class="list"><button class="lrow" id="set-proj"><span class="ci">📁</span><span class="lv big">專案與預算<small>${PROJS().length} 個專案・日常開銷、旅遊、裝潢…</small></span><span class="chev">›</span></button>
      <button class="lrow" id="set-debt"><span class="ci">🤝</span><span class="lv big">應收／應付<small>${(() => { const d = debtTotals(); return d.recv || d.pay ? `別人欠我 ${money(d.recv)}・我欠別人 ${money(d.pay)}` : '代墊、分帳、借錢'; })()}</small></span><span class="chev">›</span></button></div>
    <div class="sec">其他</div>
    <div class="list"><button class="lrow" id="set-shop"><span class="ci">🏪</span><span class="lv big">商店<small>${SHOPS().length} 家・記一筆時可以選</small></span><span class="chev">›</span></button>
      <button class="lrow" id="set-me"><span class="ci">📱</span><span class="lv big">這支手機是誰的<small>${getMe() ? (getMe() === 'ben' ? 'Ben' : 'Sarah') : '還沒設定'}</small></span><span class="chev">›</span></button></div>
    <div class="sec">備份</div>
    <div class="list"><button class="lrow" id="set-bk"><span class="ci">💾</span><span class="lv big">匯出／匯入備份檔<small>${bkGet(BK.app + '-lastbackup') ? '上次匯出：' + bkDate(bkGet(BK.app + '-lastbackup')) : '還沒匯出過・換手機前一定要做'}</small></span><span class="chev">›</span></button></div>
    <p class="tray-hint">卡號只要記末四碼就好，不要輸入完整卡號或密碼。資料只存在這支手機。</p>`;
  $('#set-acct').onclick = () => openAccount(null);
  $('#set-bk').onclick = () => openBackup(() => { closeSheet(); renderSet(); });
  $('#set-shop').onclick = () => manageStores();
  $('#set-proj').onclick = () => manageProjects(() => { closeSheet(); renderSet(); });
  $('#set-debt').onclick = () => openDebts(() => { closeSheet(); renderSet(); });
  $('#set-me').onclick = () => askMe(() => { closeSheet(); renderSet(); });
  $('#set-csv').onclick = () => $('#csv-file').click();
  $('#set-exp').onclick = () => manageCats('expense');
  $('#set-inc').onclick = () => manageCats('income');
}
function manageCats(kind) {
  const used = k => db.expenses.filter(x => x.cat === k).length;
  const list = catsOf(kind);
  openSheet(`<div class="shead"><button class="txt" id="m-close">完成</button><b>${kind === 'income' ? '收入' : '支出'}分類</b><button class="txt strong" id="m-add">＋ 新增</button></div>
    <div class="flower-strip">${FLOWERS(9, 36)}</div>
    <div class="list">${list.map((c, n) => `<div class="lrow catm"><button class="cm-main" data-k="${c.k}">${catIcon(c.k)}<span class="lv big">${esc(c.name)}<small>${c.subs.length ? c.subs.length + ' 個子項目・' : ''}${used(c.k)} 筆</small></span></button>
      <span class="cm-grip" aria-hidden="true">≡</span></div>`).join('')}</div>
    <p class="hint">🌷 點分類可以改名字、圖示、顏色、子項目。<b>久按一下再上下拖</b>可以排順序（記一筆時照這個順序）。</p>`);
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
  const v = c ? { name: c.name, icon: c.icon, color: c.color, subs: c.subs.map(s => ({ ...s })) } : { name: '', icon: '🏷️', color: CAT_COLORS[0], subs: [] };
  const read = () => { if (!$('#c-name')) return; v.name = $('#c-name').value.trim();
    const ic = $('#c-icon').value.trim(); if (ic) v.icon = [...ic].slice(0, 2).join('');
    v.subs = [...$('#sheet').querySelectorAll('.subr input')].map(i => ({ k: i.dataset.k || uid(), name: i.value.trim() })); };
  const draw = () => {
    openSheet(`<div class="shead"><button class="txt" id="c-cancel">取消</button><b>${isNew ? '新增' : '修改'}${kind === 'income' ? '收入' : '支出'}分類</b><button class="txt strong" id="c-save">儲存</button></div>
      <div class="catprev"><span class="ci big" style="background:${v.color}">${v.icon}</span><b>${esc(v.name) || '（名稱）'}</b></div>
      <label>名稱</label><input id="c-name" value="${esc(v.name)}" placeholder="例如：寵物">
      <label>圖示（點一個，或在右邊貼任何表情符號）</label>
      <div class="icongrid">${CAT_ICONS.map(i => `<button type="button" class="${i === v.icon ? 'on' : ''}">${i}</button>`).join('')}<input id="c-icon" class="iconin" value="" placeholder="貼上"></div>
      <label>顏色</label><div class="colors">${CAT_COLORS.map(col => `<button type="button" data-c="${col}" class="${col === v.color ? 'on' : ''}" style="background:${col}"></button>`).join('')}</div>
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
      if (isNew) db.cats.push({ k: 'c_' + uid(), kind, name: v.name, icon: v.icon, color: v.color, subs });
      else {
        const gone = c.subs.filter(s => !subs.some(z => z.k === s.k)).map(s => s.k);       // 刪掉的子項目：那幾筆只留大分類
        db.expenses.forEach(x => { if (x.cat === c.k && gone.includes(x.sub)) x.sub = ''; });
        Object.assign(c, { name: v.name, icon: v.icon, color: v.color, subs });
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
const BY_NAME = { ben: 'Ben 記', sarah: 'Sarah 記', import: 'CSV 匯入', shortcut: '捷徑記帳' };
const ME_KEY = 'our-wallet-me';
function getMe() { try { const v = localStorage.getItem(ME_KEY); return v === 'ben' || v === 'sarah' ? v : ''; } catch (e) { return ''; } }
function setMe(v) { try { localStorage.setItem(ME_KEY, v); } catch (e) { } }
function byOf(x) { if (!x) return ''; if (BY_NAME[x.by]) return x.by; return x.src ? 'import' : ''; }
function byTag(x) { const k = byOf(x); return k ? `<em class="bytag by-${k}">${BY_NAME[k]}</em>` : ''; }
const whoSvg = who => `<svg viewBox="-18 -58 36 62" aria-hidden="true">${who === 'ben' ? charBen() : charSarah()}</svg>`;
function askMe(next, back) {
  const cur = getMe();
  openSheet(`<div class="shead"><button class="txt" id="me-back">${back ? '‹ 返回' : '取消'}</button><b>這支手機是誰的？</b><span></span></div>
    <p class="hint">選一次就好，之後在這支手機記的帳都會標上名字。之後可以在「設定」改。</p>
    <div class="who2"><button data-me="ben" class="${cur === 'ben' ? 'on' : ''}">${whoSvg('ben')}Ben</button><button data-me="sarah" class="${cur === 'sarah' ? 'on' : ''}">${whoSvg('sarah')}Sarah</button></div>`);
  $('#me-back').onclick = () => back ? back() : closeSheet();
  $('#sheet').querySelectorAll('[data-me]').forEach(b => b.onclick = () => { setMe(b.dataset.me); toast(`這支手機是 ${b.dataset.me === 'ben' ? 'Ben' : 'Sarah'} 的`); next ? next() : closeSheet(); });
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
    <p class="hint">記一筆時「商家」可以直接打字，打了新的商店會自動加進來。</p>`);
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
function openBackup(back) {
  if (typeof back === 'function') bkBack = back; else if (back !== undefined) bkBack = null;
  const last = bkGet(BK.app + '-lastbackup'), undo = bkGet(BK.app + '-before-import');
  let undoAt = ''; try { undoAt = undo ? JSON.parse(undo).exported : ''; } catch (e) { }
  openSheet(`<h3>💾 備份</h3>
    <p class="hint bk-hint">資料只存在這支手機，換手機、刪掉 App 就會不見。建議每個月匯出一次，存到「檔案」App（iCloud 雲碟）。換手機時，在新手機打開這個 App →「匯入備份檔」。${BK.hint || ''}</p>
    <div class="btns bkbtns">
      <button class="primary" id="bk-out">📤 匯出備份檔<small>${last ? '上次匯出：' + bkDate(last) : '還沒匯出過'}</small></button>
      <button id="bk-in">📥 匯入備份檔<small>會取代這支手機上現在的資料</small></button>
      ${undo ? `<button id="bk-undo">↩️ 救回匯入前的資料<small>${undoAt ? bkDate(undoAt) + ' 那時候的資料' : ''}</small></button>` : ''}
      <button id="bk-close">${bkBack ? '‹ 返回' : '關閉'}</button>
    </div>`);
  $('#bk-close').onclick = () => bkBack ? bkBack() : closeSheet();
  $('#bk-out').onclick = exportBackup;
  $('#bk-in').onclick = () => {
    const i = document.createElement('input'); i.type = 'file';      // 不限制副檔名：iPhone 有時會把 .json 變灰選不到
    i.onchange = () => { const f = i.files && i.files[0]; if (f) f.text().then(t => askImport(t, false)); };
    i.click();
  };
  if (undo) $('#bk-undo').onclick = () => { let j = null; try { j = JSON.parse(undo); } catch (e) { } if (j) askImport(j, true); else toast('救不回來，資料壞掉了'); };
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
function askImport(src, isUndo) {
  let j = src;
  if (typeof src === 'string') { try { j = JSON.parse(src); } catch (e) { toast('看不懂這個檔案'); return; } }
  if (!j || j.app !== BK.app || !j.data || typeof j.data !== 'object') { toast(`這不是「${BK.name}」的備份檔`); return; }
  let sum = ''; try { sum = BK.summary(j.data); } catch (e) { }
  openSheet(`<h3>${isUndo ? '↩️ 救回匯入前的資料' : '📥 匯入備份檔'}</h3>
    <p class="bk-info">${j.exported ? `${isUndo ? '資料時間' : '備份時間'}：<b>${bkDate(j.exported)}</b><br>` : ''}${esc(sum)}</p>
    <p class="hint">這支手機上現在的資料會被<b>取代</b>（不會合併）。現在的資料會先自動留一份，之後可以在「備份」救回來。</p>
    <div class="btns"><button class="primary" id="bk-ok">確定${isUndo ? '救回' : '匯入'}</button><button id="bk-no">‹ 返回</button></div>`);
  $('#bk-no').onclick = () => openBackup();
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
  if (t === 'transfer') return (x.acct === id ? -x.amount : 0) + (x.toAcct === id ? x.amount : 0);
  if (t === 'debt') return x.acct === id ? (x.dir === 'lend' || x.dir === 'payback' ? -x.amount : x.amount) : 0;
  return 0;
}
// ---- 我自己的支出（扣掉別人要還的） ----
const shareSum = x => r2(sumOf(x.share || [], s => +s.amt || 0));
const myAmt = x => txType(x) === 'expense' ? r2(x.amount - shareSum(x)) : x.amount;
function expParts(x) {                       // 我的支出攤到各分類（有分帳時照比例）
  const mine = myAmt(x);
  if (!(x.splits && x.splits.length > 1)) return [{ cat: x.cat, sub: x.sub, amount: mine }];
  const tot = sumOf(x.splits, s => +s.amt) || 1;
  return x.splits.map(s => ({ cat: s.cat, sub: s.sub, amount: r2(mine * s.amt / tot) }));
}

// ---- 專案 ----
const PROJ_DAILY = 'daily';
const PROJ_ICONS = ['🏠', '✈️', '🔨', '🏋️', '🎓', '👶', '🎁', '🚗', '💍', '🐾', '🎄', '📁'];
function PROJS() { if (!Array.isArray(db.projects) || !db.projects.length) db.projects = [{ id: PROJ_DAILY, name: '日常開銷', icon: '🏠', budget: 0, per: 'month' }]; return db.projects; }
const projInfo = id => PROJS().find(p => p.id === id) || PROJS().find(p => p.id === PROJ_DAILY) || PROJS()[0];
const projOf = x => x.proj && PROJS().some(p => p.id === x.proj) ? x.proj : PROJ_DAILY;
let statProj = '';
function statRows(list, kind) {               // 統計用：每一筆攤成 { cat, sub, acct, proj, amount }
  const out = [];
  for (const x of list) {
    if (txType(x) !== kind || (statProj && projOf(x) !== statProj)) continue;
    if (kind === 'expense') { let first = true; for (const p of expParts(x)) if (p.amount > 0) { out.push({ ...p, acct: x.acct || '_none', proj: projOf(x), first }); first = false; } }
    else out.push({ cat: x.cat, sub: x.sub, acct: x.acct, proj: projOf(x), amount: x.amount, first: true });
  }
  return out;
}
const inProj = (p, x, month) => txType(x) === 'expense' && projOf(x) === p.id && (p.per === 'month' ? x.date.slice(0, 7) === month : (!p.start || x.date >= p.start) && (!p.end || x.date <= p.end));
const projSpent = (p, month) => r2(sumOf(db.expenses.filter(x => inProj(p, x, month)), myAmt));
function budgetBar(p, month) {
  const s = projSpent(p, month), b = +p.budget || 0, pc = b ? Math.min(100, s / b * 100) : 0, over = b && s > b;
  return `<span class="bud-h"><span>${p.icon || '📁'} ${esc(p.name)}<small>${p.per === 'month' ? `${+month.slice(5)}月預算` : '整個專案'}</small></span><b class="${over ? 'neg' : ''}">${money(s)}${b ? `<small> / ${money(b)}</small>` : ''}</b></span>
    ${b ? `<span class="bar"><i style="width:${pc}%;background:${over ? '#E0796B' : pc > 80 ? '#E8B44C' : '#6FAE5A'}"></i></span><small class="${over ? 'neg' : 'muted'}">${over ? `超過 ${money(s - b)}` : `還剩 ${money(b - s)}`}</small>` : '<small class="muted">沒設預算（點進去可以設）</small>'}`;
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
      if (x.owedTo) { const p = g(x.owedTo); p.pay += x.amount; p.rows.push(x); }
    } else if (t === 'debt' && x.who) {
      const p = g(x.who); p.rows.push(x);
      if (x.dir === 'lend') p.recv += x.amount; else if (x.dir === 'collect') p.recv -= x.amount;
      else if (x.dir === 'borrow') p.pay += x.amount; else if (x.dir === 'payback') p.pay -= x.amount;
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
    : [multi ? x.splits.map(s => catInfo(s.cat).name + ' ' + money(s.amt)).join('・') : sn ? c.name + '・' + sn : '',
      x.owedTo ? x.owedTo + ' 先付' : acctName(x.acct), x.note && x.merchant ? x.merchant : ''].filter(Boolean).map(esc).join('・');
  const tags = [];
  if (x.inst) tags.push(`分期 ${x.inst.k}/${x.inst.n}`);
  if (x.share && x.share.length) tags.push(myAmt(x) > 0 ? '分帳' : '代墊');
  if (x.owedTo) tags.push('應付');
  if (t === 'expense' && projOf(x) !== PROJ_DAILY) { const p = projInfo(projOf(x)); tags.push(p.icon + ' ' + p.name); }
  const mine = myAmt(x), full = t === 'expense' && x.share && x.share.length;
  const amt = t === 'expense' && full && mine <= 0 ? `<b>${money(x.amount)}</b>`
    : `<b class="${t === 'income' ? 'pos' : t === 'expense' ? 'neg' : ''}">${t === 'income' ? '+' : t === 'expense' ? '-' : t === 'adjust' ? (x.amount >= 0 ? '+' : '-') : ''}${money(t === 'expense' ? mine : x.amount).replace('-', '')}${full && mine > 0 ? `<small class="tot">總額 ${money(x.amount)}</small>` : ''}</b>`;
  return `<button class="xrow${t === 'adjust' ? ' adj' : ''}${x.date > today ? ' future' : ''}" data-id="${x.id}">${multi ? '<span class="ci" style="background:#EFE9DD">🧩</span>' : catIcon(t === 'transfer' || t === 'adjust' ? t : x.cat)}
    <span class="xt"><span class="xtn">${esc(x.note || x.merchant || sn || c.name)}${byTag(x)}${tags.map(g => `<em class="xtag">${esc(g)}</em>`).join('')}${x.rc ? '<em class="xtag rc">✓ 已對帳</em>' : ''}</span>${sub ? `<small>${sub}</small>` : ''}</span>
    ${amt}</button>`;
}
function openTx(x) { const t = txType(x); if (t === 'adjust') openAdjust(x); else if (t === 'debt') openDebt(x); else openExpense(x); }

// ====================================================================
// 記一筆（v3.0 重寫：多分類、專案、分期、分帳／代墊、已對帳鎖住）
// ====================================================================
function openExpense(x) {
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
  if (grp) f.amount = first.inst.total;
  if (isNew) { f.cat = (catsOf('expense')[0] || {}).k; f.plan = defaultPlan(f.acct); }
  let locked = !isNew && (grp ? grp.some(z => z.rc) : !!x.rc);
  const oldIds = new Set(grp ? grp.map(z => z.id) : x ? [x.id] : []);

  const draw = () => {
    const isExp = f.type === 'expense', other = isExp && f.mode === 'other';
    const a = other ? null : acctOf(f.acct), c = catInfo(f.cat), sn = subName(f.cat, f.sub);
    const plans = a && a.type === 'credit' ? (a.plans || []) : [];
    const p = plans.find(q => q.id === f.plan);
    const amt = parseFloat(f.amount) || 0;
    const est = p && amt > 0 ? (() => { const v = planValue(p, amt); return p.kind === 'cash' ? `約 ${money(v)}` : `約 ${num1(v)} 哩`; })() : '';
    const multi = isExp && f.splits.length > 1;
    const canInst = isExp && !other && f.mode !== 'split' && a && a.type === 'credit';
    const pj = projInfo(f.proj || PROJ_DAILY);
    const fee = +f.inst.fee || 0;
    openSheet(`
      <div class="shead"><button class="txt" id="x-cancel">取消</button><b>${isNew ? '記一筆' : '修改這筆'}</b>${locked ? '<span class="muted">🔒</span>' : '<button class="txt strong" id="x-save">儲存</button>'}</div>
      ${locked ? `<div class="lockbar">🔒 這筆已經對帳，先鎖住了。<button class="txt strong" id="x-unlock">解除鎖定</button></div>` : ''}
      <div class="seg seg3 ttype">${[['expense', '支出'], ['income', '收入'], ['transfer', '轉帳']].map(([k, n]) =>
        `<button type="button" data-t="${k}" class="${k === f.type ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="amtbox"><span>${CUR.sym}</span><input id="x-amt" type="number" ${amtAttrs()} min="0" value="${f.amount}" placeholder="${CUR.dec ? '0.00' : '0'}"></div>
      <div class="list">
        ${f.type === 'transfer' ? '' : multi
          ? `<button class="lrow" id="r-split"><span class="lk">分類</span><span class="lv">🧩 ${f.splits.length} 個分類<small>${f.splits.map(s => esc(catInfo(s.cat).name) + ' ' + money(+s.amt || 0)).join('・')}</small></span><span class="chev">›</span></button>`
          : `<div class="lrow"><span class="lk">分類</span><button type="button" class="lv lvbtn" id="r-cat">${catIcon(f.cat, 'ci sm')} ${esc(c.name)}${sn ? ' › ' + esc(sn) : ''}</button>${isExp ? '<button type="button" class="pickbtn" id="r-split">🧩 拆</button>' : '<span class="chev">›</span>'}</div>`}
        ${isExp ? `<button class="lrow" id="r-proj"><span class="lk">專案</span><span class="lv">${pj.icon} ${esc(pj.name)}</span><span class="chev">›</span></button>` : ''}
        ${other ? `<div class="lrow"><span class="lk">帳戶</span><span class="lv muted">${esc(f.owedTo)} 先付，不扣我的帳戶</span></div>`
          : `<button class="lrow" id="r-acct"><span class="lk">${f.type === 'income' ? '存進' : f.type === 'transfer' ? '轉出' : '帳戶'}</span><span class="lv">${a ? ACCT_T[a.type].icon + ' ' + esc(a.name) : '<em>選擇帳戶</em>'}</span><span class="chev">›</span></button>`}
        ${f.type === 'transfer' ? `<button class="lrow" id="r-to"><span class="lk">轉進</span><span class="lv">${acctOf(f.toAcct) ? ACCT_T[acctOf(f.toAcct).type].icon + ' ' + esc(acctName(f.toAcct)) : '<em>選擇帳戶</em>'}</span><span class="chev">›</span></button>` : ''}
        ${isExp && !(f.inst.n > 1) ? `<button class="lrow" id="r-share"><span class="lk">分帳</span><span class="lv">${f.mode === 'split' ? `別人要還 ${money(shareSum(f))}<small>我自己的支出 ${money(r2(amt - shareSum(f)))}</small>` : f.mode === 'other' ? `${esc(f.owedTo)} 先幫我付<small>我要還 ${money(amt)}</small>` : '<em>只有我（沒有分帳、代墊）</em>'}</span><span class="chev">›</span></button>` : ''}
        ${canInst ? `<button class="lrow" id="r-inst"><span class="lk">分期</span><span class="lv">${f.inst.n > 1 ? `${f.inst.n} 期<small>每期約 ${money(r2((amt + fee) / f.inst.n))}${fee ? `・含手續費 ${money(fee)}` : ''}</small>` : '<em>不分期</em>'}</span><span class="chev">›</span></button>` : ''}
        ${isExp && plans.length ? `<button class="lrow" id="r-plan"><span class="lk">回饋方案</span><span class="lv">${p ? esc(planLabel(p)) : '<em>不套用</em>'}${est ? `<small class="pos">${est}</small>` : ''}</span><span class="chev">›</span></button>` : ''}
        <label class="lrow"><span class="lk">${f.inst.n > 1 ? '第一期' : '日期'}</span><input id="x-date" type="date" value="${f.date}"></label>
        ${f.type === 'transfer' ? '' : `<div class="lrow"><span class="lk">商家</span><input id="x-merchant" list="x-shops" value="${esc(f.merchant || '')}" placeholder="選或自己打"><datalist id="x-shops">${SHOPS().map(s => `<option value="${esc(s.name)}">`).join('')}</datalist><button type="button" class="pickbtn" id="r-shop" aria-label="選商店">🏪 ›</button></div>`}
        <label class="lrow"><span class="lk">備註</span><input id="x-note" value="${esc(f.note || '')}" placeholder="可以不填"></label>
      </div>
      <p class="hint pos" id="x-pts">${expensePointsHint(f)}</p>
      ${db.accounts.length ? '' : '<p class="hint">還沒有帳戶的話，先到「帳戶」新增，餘額才會自動加減。</p>'}
      <p class="err" id="x-err"></p>
      ${isNew ? '' : `<p class="hint">${byOf(first) ? '📝 ' + BY_NAME[byOf(first)] : '📝 以前記的（沒有標是誰）'}${grp ? `・分期第 ${x.inst.k}/${x.inst.n} 期（改的是整組）` : ''}</p>${locked ? '' : `<div class="btns"><button class="danger" id="x-del">${grp ? `刪除全部 ${grp.length} 期` : '刪除這筆'}</button></div>`}`}`);
    const keep = () => { f.amount = $('#x-amt').value; f.date = $('#x-date').value; f.note = $('#x-note').value; if ($('#x-merchant')) f.merchant = $('#x-merchant').value; };
    const go = fn => () => { keep(); fn(); };
    ['#x-amt', '#x-merchant', '#x-date', '#x-note'].forEach(s => { if ($(s)) $(s).addEventListener('input', () => { keep(); $('#x-pts').innerHTML = expensePointsHint(f); }); });
    $('#x-amt').oninput = () => { $('#x-err').textContent = ''; };
    $('#x-amt').onchange = () => { keep(); if (p || f.mode !== 'none' || f.inst.n > 1) draw(); };
    if (isNew && !f.amount) setTimeout(() => { const i = $('#x-amt'); if (i) i.focus(); }, 60);
    $('#sheet .ttype').onclick = e => { const b = e.target.closest('button'); if (!b) return; keep(); f.type = b.dataset.t;
      if (f.type !== 'transfer' && catInfo(f.cat).kind !== f.type) { f.cat = (catsOf(f.type)[0] || {}).k; f.sub = ''; }
      if (f.type !== 'expense') { f.splits = []; f.mode = 'none'; f.share = []; f.owedTo = ''; f.inst = { n: 0, fee: 0 }; } draw(); };
    if ($('#r-cat')) $('#r-cat').onclick = go(() => pickCategory(f.type, f.cat, f.sub, (k, s) => { f.cat = k; f.sub = s; draw(); }, draw));
    if ($('#r-split')) $('#r-split').onclick = go(() => { if (!(parseFloat(f.amount) > 0)) { $('#x-err').textContent = '先輸入總金額，再拆分類'; return; } pickSplits(f, draw); });
    if ($('#r-proj')) $('#r-proj').onclick = go(() => pickProject(f.proj || PROJ_DAILY, id => { f.proj = id; draw(); }, draw));
    if ($('#r-acct')) $('#r-acct').onclick = go(() => pickAccount(f.acct, id => { f.acct = id; f.plan = defaultPlan(id); if ((acctOf(id) || {}).type !== 'credit') f.inst = { n: 0, fee: 0 }; draw(); }, draw));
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
      const amount = r2(parseFloat(f.amount));
      if (!(amount > 0)) return err('請輸入金額');
      if (!f.date) return err('請選日期');
      if (f.type === 'transfer' && (!f.acct || !f.toAcct)) return err('轉帳要選轉出和轉進的帳戶');
      if (f.type === 'transfer' && f.acct === f.toAcct) return err('轉出和轉進不能是同一個帳戶');
      const isExp = f.type === 'expense', other = isExp && f.mode === 'other', multi = isExp && f.splits.length > 1;
      if (multi && Math.abs(sumOf(f.splits, s => +s.amt || 0) - amount) > 0.009) return err(`拆分類的金額加起來（${money(sumOf(f.splits, s => +s.amt || 0))}）要等於總額，點「分類」改`);
      if (isExp && f.mode === 'split' && shareSum(f) > amount + 0.001) return err('別人要還的金額比總額還多，點「分帳」改');
      if (other && !f.owedTo.trim()) return err('請在「分帳」填誰先幫你付');
      const acc = acctOf(f.acct);
      const data = { type: f.type, amount, cat: f.type === 'transfer' ? 'transfer' : multi ? f.splits[0].cat : f.cat, sub: f.type === 'transfer' ? '' : multi ? (f.splits[0].sub || '') : f.sub,
        acct: other ? '' : f.acct, toAcct: f.type === 'transfer' ? f.toAcct : '', plan: isExp && !other && acc && acc.type === 'credit' ? f.plan : '',
        date: f.date, merchant: f.type === 'transfer' ? '' : (f.merchant || '').trim(), note: (f.note || '').trim() };
      if (multi) data.splits = f.splits.map(s => ({ cat: s.cat, sub: s.sub || '', amt: r2(+s.amt || 0) }));
      if (isExp && f.proj && f.proj !== PROJ_DAILY) data.proj = f.proj;
      if (isExp && f.mode === 'split') { const sh = f.share.filter(s => (s.who || '').trim() && +s.amt > 0).map(s => ({ who: s.who.trim(), amt: r2(+s.amt) })); if (sh.length) data.share = sh; }
      if (other) data.owedTo = f.owedTo.trim();
      const n = isExp && !other && f.mode !== 'split' && acc && acc.type === 'credit' ? (+f.inst.n || 0) : 0;
      const MANAGED = ['splits', 'share', 'owedTo', 'proj', 'inst', 'rc', 'id'];
      const keepOld = first ? Object.fromEntries(Object.entries(first).filter(([k]) => !MANAGED.includes(k) && !(k in data))) : { t: Date.now(), by: getMe() };
      db.expenses = db.expenses.filter(z => !oldIds.has(z.id));
      if (n > 1) {
        const g = (first && first.inst && first.inst.g) || uid(), fe = r2(+f.inst.fee || 0), tot = r2(amount + fe), per = r2(tot / n);
        for (let k = 0; k < n; k++) db.expenses.push({ ...keepOld, ...data, id: k === 0 && first ? first.id : uid(), amount: k < n - 1 ? per : r2(tot - per * (n - 1)), date: addMonthC(f.date, k), inst: { g, k: k + 1, n, total: amount, fee: fe } });
      } else db.expenses.push({ ...keepOld, ...data, id: first ? first.id : uid() });
      if (data.merchant && !SHOPS().some(s => s.name.toLowerCase() === data.merchant.toLowerCase())) SHOPS().push({ id: uid(), name: data.merchant });   // 自己打的新商店加進清單
      save(); closeSheet(); moneyMonth = data.date.slice(0, 7); renderMoney(); toast(n > 1 ? `記好了，分 ${n} 期` : '記好了');
    };
    if ($('#x-del')) $('#x-del').onclick = () => {
      $('#x-del').outerHTML = `<button class="danger" id="x-del2">確定刪除${grp ? `（${grp.length} 期全部）` : ''}</button>`;
      $('#x-del2').onclick = () => { db.expenses = db.expenses.filter(z => !oldIds.has(z.id)); save(); closeSheet(); renderMoney(); toast('已刪除'); };
    };
  };
  draw();
}

// ---- 拆成多個分類 ----
function pickSplits(f, back) {
  const total = r2(parseFloat(f.amount) || 0);
  if (f.splits.length < 2) f.splits = [{ cat: f.cat, sub: f.sub, amt: total }, { cat: (catsOf('expense').find(c => c.k !== f.cat) || {}).k || f.cat, sub: '', amt: 0 }];
  const draw = () => {
    const used = r2(sumOf(f.splits, s => +s.amt || 0)), left = r2(total - used);
    openSheet(`<div class="shead"><button class="txt" id="sp-back">‹ 返回</button><b>拆成多個分類</b><button class="txt strong" id="sp-ok">完成</button></div>
      <p class="hint">同一張發票、同一個時間，只是金額分到不同分類。例如大賣場 ${money(total)}：生鮮食品一部分、日用品一部分。</p>
      <div class="list">${f.splits.map((s, i) => `<div class="lrow sprow"><button type="button" class="lv lvbtn" data-c="${i}">${catIcon(s.cat, 'ci sm')} ${esc(catInfo(s.cat).name)}${subName(s.cat, s.sub) ? ' › ' + esc(subName(s.cat, s.sub)) : ''}</button>
        <input class="sp-amt" data-i="${i}" type="number" ${amtAttrs()} min="0" value="${s.amt || ''}" placeholder="0"><button type="button" class="sp-del" data-d="${i}" aria-label="拿掉">✕</button></div>`).join('')}</div>
      <div class="btns"><button id="sp-add">＋ 再加一個分類</button></div>
      <div class="card"><div class="mbal" style="border:0;margin:0;padding:0"><span>總額</span><b>${money(total)}</b></div>
        <div class="mbal"><span>${left === 0 ? '剛好分完 ✓' : left > 0 ? '還沒分到的' : '分太多了'}</span><b class="${left === 0 ? 'pos' : 'neg'}" id="sp-left">${money(Math.abs(left))}</b></div></div>
      <p class="hint">只剩一個分類時按「完成」就會變回一般的一筆。</p><p class="err" id="sp-err"></p>`);
    const keep = () => $('#sheet').querySelectorAll('.sp-amt').forEach(i => { f.splits[+i.dataset.i].amt = parseFloat(i.value) || 0; });
    $('#sheet').querySelectorAll('.sp-amt').forEach(i => i.oninput = () => { keep(); const l = r2(total - sumOf(f.splits, s => +s.amt || 0)); const e = $('#sp-left'); e.textContent = money(Math.abs(l)); e.className = l === 0 ? 'pos' : 'neg'; e.previousElementSibling.textContent = l === 0 ? '剛好分完 ✓' : l > 0 ? '還沒分到的' : '分太多了'; });
    $('#sheet').querySelectorAll('[data-c]').forEach(b => b.onclick = () => { keep(); const s = f.splits[+b.dataset.c]; pickCategory('expense', s.cat, s.sub, (k, sb) => { s.cat = k; s.sub = sb; draw(); }, draw); });
    $('#sheet').querySelectorAll('[data-d]').forEach(b => b.onclick = () => { keep(); f.splits.splice(+b.dataset.d, 1); draw(); });
    $('#sp-add').onclick = () => { keep(); const l = r2(total - sumOf(f.splits, s => +s.amt || 0)); f.splits.push({ cat: (catsOf('expense')[0] || {}).k, sub: '', amt: l > 0 ? l : 0 }); draw(); };
    $('#sp-back').onclick = () => { keep(); if (f.splits.length < 2) { const s = f.splits[0]; if (s) { f.cat = s.cat; f.sub = s.sub; } f.splits = []; } back(); };
    $('#sp-ok').onclick = () => {
      keep(); f.splits = f.splits.filter(s => +s.amt > 0 || f.splits.length === 1);
      if (f.splits.length < 2) { const s = f.splits[0]; if (s) { f.cat = s.cat; f.sub = s.sub; } f.splits = []; return back(); }
      const l = r2(total - sumOf(f.splits, s => +s.amt || 0));
      if (l !== 0) { $('#sp-err').textContent = `加起來要等於總額（${l > 0 ? '還差' : '多了'} ${money(Math.abs(l))}）`; return; }
      f.cat = f.splits[0].cat; f.sub = f.splits[0].sub; back();
    };
  };
  draw();
}

// ---- 分帳／代墊／別人先付 ----
function pickShare(f, back) {
  const total = r2(parseFloat(f.amount) || 0);
  const draw = () => {
    const others = shareSum(f), mine = r2(total - others);
    openSheet(`<div class="shead"><button class="txt" id="sh-back">‹ 返回</button><b>分帳／代墊</b><button class="txt strong" id="sh-ok">完成</button></div>
      <div class="seg seg3 shmode">${[['none', '只有我'], ['split', '我先付'], ['other', '別人先付']].map(([k, n]) => `<button type="button" data-m="${k}" class="${f.mode === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      ${f.mode === 'none' ? '<p class="hint">整筆都是你自己的支出。</p>'
      : f.mode === 'split' ? `<p class="hint">你先付了 ${money(total)}，有人要還你。別人要還的部分記成「應收」，<b>不算你的支出</b>；對方還錢時到「應收／應付」按「收到還款」沖銷。</p>
        <div class="list">${f.share.map((s, i) => `<div class="lrow sprow"><input class="sh-who" data-i="${i}" list="sh-people" value="${esc(s.who || '')}" placeholder="誰要還你"><input class="sh-amt" data-i="${i}" type="number" ${amtAttrs()} min="0" value="${s.amt || ''}" placeholder="金額"><button type="button" class="sp-del" data-d="${i}" aria-label="拿掉">✕</button></div>`).join('')}</div>
        <datalist id="sh-people">${peopleOpts()}</datalist>
        <div class="btns"><button id="sh-add">＋ 再加一個人</button><button id="sh-even">平分（我也算一份）</button><button id="sh-all">全部都是別人的（幫人代墊）</button></div>
        <div class="card"><div class="mbal" style="border:0;margin:0;padding:0"><span>總額（從你的帳戶付出去）</span><b>${money(total)}</b></div>
          <div class="mbal"><span>別人要還你（應收）</span><b class="pos" id="sh-o">${money(others)}</b></div>
          <div class="mbal"><span>你自己的支出</span><b class="${mine < 0 ? 'neg' : ''}" id="sh-m">${money(mine)}</b></div></div>`
      : `<p class="hint">別人先幫你付了這筆。算你的支出，但<b>不會從你的帳戶扣錢</b>，會記成「應付」；你還錢時到「應收／應付」按「我還錢」。</p>
        <label>誰先幫你付的</label><input id="sh-ow" list="sh-people" value="${esc(f.owedTo || '')}" placeholder="例如：媽媽"><datalist id="sh-people">${peopleOpts()}</datalist>`}
      <p class="err" id="sh-err"></p>`);
    const keep = () => {
      $('#sheet').querySelectorAll('.sh-who').forEach(i => { f.share[+i.dataset.i].who = i.value; });
      $('#sheet').querySelectorAll('.sh-amt').forEach(i => { f.share[+i.dataset.i].amt = parseFloat(i.value) || 0; });
      if ($('#sh-ow')) f.owedTo = $('#sh-ow').value;
    };
    const live = () => { keep(); const o = shareSum(f); $('#sh-o').textContent = money(o); $('#sh-m').textContent = money(r2(total - o)); };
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
    <div class="list">${PROJS().filter(p => !p.done || p.id === cur).map(p => `<button class="lrow" data-id="${p.id}"><span class="ci" style="background:#F1EEE6">${p.icon || '📁'}</span><span class="lv big">${esc(p.name)}${+p.budget ? `<small>${p.per === 'month' ? '每月' : '總'}預算 ${money(+p.budget)}</small>` : ''}</span>${p.id === cur ? '<span class="check">✓</span>' : ''}</button>`).join('')}</div>
    <p class="hint">例如「日本旅遊」：一樣記在「外食」分類，但會分開算，不會混進平常的生活費。</p>`);
  $('#pj-back').onclick = back;
  $('#pj-new').onclick = () => editProject(null, p => done(p.id), () => pickProject(cur, done, back));
  $('#sheet').querySelectorAll('[data-id]').forEach(b => b.onclick = () => done(b.dataset.id));
}
function manageProjects(back) {
  const mon = ymd(new Date()).slice(0, 7);
  const act = PROJS().filter(p => !p.done), old = PROJS().filter(p => p.done);
  openSheet(`<div class="shead"><button class="txt" id="pm-close">完成</button><b>專案與預算</b><button class="txt strong" id="pm-add">＋ 新增</button></div>
    <p class="hint">記一筆時選專案，就能分開看「平常生活費」和「旅遊、裝潢」各花多少。每個專案可以設預算：每個月一次，或整個專案一個總額。</p>
    <div class="buds">${act.map(p => `<button class="bud" data-id="${p.id}">${budgetBar(p, mon)}</button>`).join('')}</div>
    ${old.length ? `<div class="sec">已結束</div><div class="list">${old.map(p => `<button class="lrow" data-id="${p.id}"><span class="ci" style="background:#F1EEE6">${p.icon || '📁'}</span><span class="lv big">${esc(p.name)}<small>花了 ${money(projSpent({ ...p, per: 'total' }, mon))}</small></span><span class="chev">›</span></button>`).join('')}</div>` : ''}`);
  $('#pm-close').onclick = () => { closeSheet(); if (back) back(); else renderMoney(); };
  $('#pm-add').onclick = () => editProject(null, () => manageProjects(back), () => manageProjects(back));
  $('#sheet').querySelectorAll('[data-id]').forEach(b => b.onclick = () => openProject(PROJS().find(p => p.id === b.dataset.id), mon, () => manageProjects(back)));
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
  const v = { name: '', icon: '✈️', budget: '', per: 'total', start: '', end: '', done: false, ...(p || {}) };
  const draw = () => {
    openSheet(`<div class="shead"><button class="txt" id="pe-back">‹ 返回</button><b>${isNew ? '新增專案' : '修改專案'}</b><button class="txt strong" id="pe-save">儲存</button></div>
      <label>名字</label><input id="pe-name" value="${esc(v.name)}" placeholder="例如：日本旅遊、裝潢、健身房與健康">
      <label>圖示</label><div class="iconpick">${PROJ_ICONS.map(i => `<button type="button" data-i="${i}" class="${v.icon === i ? 'on' : ''}">${i}</button>`).join('')}</div>
      <label>預算怎麼算</label><div class="seg seg2 peper">${[['month', '每個月'], ['total', '整個專案一個總額']].map(([k, n]) => `<button type="button" data-p="${k}" class="${v.per === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <label>預算（${CUR.sym}，不填＝不設預算）</label><input id="pe-bud" type="number" ${amtAttrs()} min="0" value="${v.budget || ''}" placeholder="例如：${CUR.dec ? '3000' : '50000'}">
      ${v.per === 'total' ? `<div class="row2"><div><label>開始（可以不填）</label><input id="pe-s" type="date" value="${v.start || ''}"></div><div><label>結束（可以不填）</label><input id="pe-e" type="date" value="${v.end || ''}"></div></div>
        <p class="hint">有填日期的話，只算這段期間的支出。</p>` : '<p class="hint">每個月 1 號重新算。</p>'}
      ${!isNew && p.id !== PROJ_DAILY ? `<label class="check"><input type="checkbox" id="pe-done"${v.done ? ' checked' : ''}> 這個專案已經結束（記一筆時不再出現）</label>
        <div class="btns"><button class="danger" id="pe-del">刪除這個專案</button></div><p class="hint">刪除後，記在這個專案的帳會回到「日常開銷」，帳不會被刪。</p>` : ''}
      <p class="err" id="pe-err"></p>`);
    const keep = () => { v.name = $('#pe-name').value; v.budget = $('#pe-bud').value; if ($('#pe-s')) { v.start = $('#pe-s').value; v.end = $('#pe-e').value; } if ($('#pe-done')) v.done = $('#pe-done').checked; };
    $('#sheet .iconpick').onclick = e => { const b = e.target.closest('button'); if (!b) return; keep(); v.icon = b.dataset.i; draw(); };
    $('#sheet .peper').onclick = e => { const b = e.target.closest('button'); if (!b) return; keep(); v.per = b.dataset.p; draw(); };
    $('#pe-back').onclick = back;
    $('#pe-save').onclick = () => {
      keep(); const name = v.name.trim(); if (!name) return $('#pe-err').textContent = '請填名字';
      if (v.per === 'total' && v.start && v.end && v.end < v.start) return $('#pe-err').textContent = '結束日期要在開始之後';
      const data = { name, icon: v.icon, budget: r2(parseFloat(v.budget) || 0), per: v.per, start: v.per === 'total' ? v.start : '', end: v.per === 'total' ? v.end : '', done: !!v.done };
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
  if (statProj && !PROJS().some(p => p.id === statProj)) statProj = '';
  sel.innerHTML = `<option value="">全部專案</option>` + PROJS().map(p => `<option value="${p.id}"${p.id === statProj ? ' selected' : ''}>${p.icon || '📁'} ${esc(p.name)}</option>`).join('');
  sel.onchange = () => { statProj = sel.value; renderMoney(); };
  if (statBy === 'proj' && statKind === 'expense') {
    const act = PROJS().filter(p => !p.done && (!statProj || p.id === statProj));
    $('#money-stat-body').insertAdjacentHTML('beforeend', `<div class="sec">預算</div><div class="buds">${act.map(p => `<button class="bud" data-pj="${p.id}">${budgetBar(p, moneyMonth)}</button>`).join('')}</div>
      <div class="btns"><button id="st-pm">📁 管理專案與預算</button></div>`);
    $('#money-stat-body').querySelectorAll('[data-pj]').forEach(b => b.onclick = () => openProject(PROJS().find(p => p.id === b.dataset.pj), moneyMonth, () => { closeSheet(); renderMoney(); }));
    $('#st-pm').onclick = () => manageProjects();
  }
}
const statLabel = k => { const p = projInfo(k); return `<span class="ci sm" style="background:#F1EEE6">${p.icon || '📁'}</span> ${esc(p.name)}`; };

// ---- 帳戶頁：預算、應收應付的小卡 ----
function homeExtras() {
  const mon = ymd(new Date()).slice(0, 7);
  const buds = PROJS().filter(p => !p.done && +p.budget > 0);
  const d = debtTotals();
  let h = '';
  if (buds.length) h += `<div class="sec acc-sec"><span>📁 預算</span><button class="txt strong hx" data-hx="proj">全部 ›</button></div><div class="buds">${buds.map(p => `<button class="bud hx" data-hx="pj" data-id="${p.id}">${budgetBar(p, mon)}</button>`).join('')}</div>`;
  if (d.recv || d.pay) h += `<button class="card hx debtcard" data-hx="debt"><span>🤝 應收／應付</span><span>${d.recv ? `別人欠我 <b class="pos">${money(d.recv)}</b>` : ''}${d.recv && d.pay ? '　' : ''}${d.pay ? `我欠別人 <b class="neg">${money(d.pay)}</b>` : ''}</span><span class="chev">›</span></button>`;
  return h;
}
function homeClick(e) {
  const b = e.target.closest('.hx'); if (!b) return false;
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
function openDebt(x, preset, back) {
  const isNew = !x;
  const f = Object.assign({ dir: 'lend', who: '', amount: '', acct: (db.accounts.find(a => a.type === 'bank') || db.accounts[0] || {}).id || '', date: ymd(new Date()), note: '' }, preset || {}, x || {});
  let locked = !isNew && !!x.rc;
  const done = back || (() => { closeSheet(); renderMoney(); });
  const draw = () => {
    const a = acctOf(f.acct), outflow = f.dir === 'lend' || f.dir === 'payback';
    openSheet(`<div class="shead"><button class="txt" id="d-cancel">${back ? '‹ 返回' : '取消'}</button><b>${isNew ? '借還款' : '修改借還款'}</b>${locked ? '<span class="muted">🔒</span>' : '<button class="txt strong" id="d-save">儲存</button>'}</div>
      ${locked ? '<div class="lockbar">🔒 這筆已經對帳，先鎖住了。<button class="txt strong" id="d-unlock">解除鎖定</button></div>' : ''}
      <div class="seg ddir">${Object.entries(DEBT_DIR).map(([k, n]) => `<button type="button" data-d="${k}" class="${f.dir === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <p class="hint">${{ lend: '我借錢給別人 → 應收', collect: '別人還我錢 → 沖銷應收', borrow: '我跟別人借錢 → 應付', payback: '我還別人錢 → 沖銷應付' }[f.dir]}。不算收入也不算支出。</p>
      <div class="amtbox"><span>${CUR.sym}</span><input id="d-amt" type="number" ${amtAttrs()} min="0" value="${f.amount}" placeholder="${CUR.dec ? '0.00' : '0'}"></div>
      <div class="list">
        <div class="lrow"><span class="lk">${f.dir === 'lend' ? '借給' : f.dir === 'collect' ? '誰還的' : f.dir === 'borrow' ? '跟誰借' : '還給'}</span><input id="d-who" list="d-people" value="${esc(f.who)}" placeholder="名字"><datalist id="d-people">${peopleOpts()}</datalist></div>
        <button class="lrow" id="d-acct"><span class="lk">${outflow ? '從哪付' : '存進'}</span><span class="lv">${a ? ACCT_T[a.type].icon + ' ' + esc(a.name) : '<em>不經過帳戶（例如直接抵掉）</em>'}</span><span class="chev">›</span></button>
        <label class="lrow"><span class="lk">日期</span><input id="d-date" type="date" value="${f.date}"></label>
        <label class="lrow"><span class="lk">備註</span><input id="d-note" value="${esc(f.note || '')}" placeholder="可以不填"></label>
      </div><p class="err" id="d-err"></p>
      ${isNew || locked ? '' : '<div class="btns"><button class="danger" id="d-del">刪除這筆</button></div>'}`);
    const keep = () => { f.amount = $('#d-amt').value; f.who = $('#d-who').value; f.date = $('#d-date').value; f.note = $('#d-note').value; };
    $('#sheet .ddir').onclick = e => { const b = e.target.closest('button'); if (!b) return; keep(); f.dir = b.dataset.d; draw(); };
    $('#d-acct').onclick = () => { keep(); pickAccount(f.acct, id => { f.acct = f.acct === id ? '' : id; draw(); }, draw); };
    $('#d-cancel').onclick = () => back ? back() : closeSheet();
    if ($('#d-unlock')) $('#d-unlock').onclick = () => { keep(); delete x.rc; save(); locked = false; draw(); };
    if ($('#d-save')) $('#d-save').onclick = () => {
      keep(); const amount = r2(parseFloat(f.amount));
      if (!(amount > 0)) return $('#d-err').textContent = '請輸入金額';
      if (!f.who.trim()) return $('#d-err').textContent = '請填名字';
      if (!f.date) return $('#d-err').textContent = '請選日期';
      const data = { type: 'debt', cat: 'debt', dir: f.dir, who: f.who.trim(), amount, acct: f.acct || '', date: f.date, note: (f.note || '').trim() };
      if (isNew) db.expenses.push({ id: uid(), t: Date.now(), by: getMe(), ...data }); else Object.assign(x, data);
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
  const today = ymd(new Date());
  let actual = '';
  let tick = null;
  const draw = () => {
    const rows = db.expenses.filter(x => x.date <= today && fxOn(x, a.id) !== 0).sort((p, q) => p.date < q.date ? 1 : p.date > q.date ? -1 : (q.t || 0) - (p.t || 0));
    const pend = rows.filter(x => !x.rc);
    if (!tick) tick = new Set(pend.map(x => x.id));
    const base = r2((a.init || 0) + sumOf(rows.filter(x => x.rc), x => fxOn(x, a.id)));
    const cur = r2(base + sumOf(pend.filter(x => tick.has(x.id)), x => fxOn(x, a.id)));
    const act = parseFloat(actual), has = !isNaN(act), diff = has ? r2(act - cur) : 0;
    openSheet(`<div class="shead"><button class="txt" id="rc-back">‹ 返回</button><b>🧾 對帳・${esc(a.name)}</b><span></span></div>
      <p class="hint">打開網銀或信用卡帳單，把上面的餘額打進來${a.type === 'credit' ? '（信用卡欠款打負數，例如 -520）' : ''}。下面有勾的是帳單上也有的紀錄；差額變成 0 就能完成對帳，打勾的會鎖住。</p>
      ${a.rcDate ? `<p class="hint">上次對帳：${a.rcDate}・${money(a.rcBal || 0)}</p>` : ''}
      <label>銀行／卡片上的實際餘額</label><input id="rc-act" type="number" ${amtAttrs()} value="${actual}" placeholder="${money(acctBalance(a))}" class="big">
      <div class="card"><div class="mbal" style="border:0;margin:0;padding:0"><span>App 算的餘額（全部）</span><b>${money(acctBalance(a))}</b></div>
        <div class="mbal"><span>有勾的算起來</span><b>${money(cur)}</b></div>
        <div class="mbal"><span>差額</span><b class="${has && diff === 0 ? 'pos' : has ? 'neg' : 'muted'}">${has ? (diff === 0 ? '0 ✓ 對上了' : (diff > 0 ? '+' : '') + money(diff)) : '先打實際餘額'}</b></div></div>
      <div class="btns"><button class="primary" id="rc-ok"${has && diff === 0 ? '' : ' disabled'}>✓ 完成對帳（鎖住 ${pend.filter(x => tick.has(x.id)).length} 筆）</button>
        ${has && diff !== 0 ? `<button id="rc-fix">補一筆差額 ${(diff > 0 ? '+' : '') + money(diff)}（餘額校正）</button>` : ''}</div>
      <div class="sec acc-sec"><span>還沒對帳的（${pend.length} 筆）</span><button class="txt strong" id="rc-all">${pend.every(x => tick.has(x.id)) ? '全部取消' : '全部勾'}</button></div>
      ${pend.length ? `<div class="list">${pend.map(x => { const v = fxOn(x, a.id); return `<label class="lrow rcrow"><input type="checkbox" data-id="${x.id}"${tick.has(x.id) ? ' checked' : ''}><span class="lv big">${esc(txType(x) === 'debt' ? debtTitle(x) : x.note || x.merchant || (txType(x) === 'transfer' ? '轉帳' : txType(x) === 'adjust' ? '餘額校正' : catInfo(x.cat).name))}<small>${x.date}${x.inst ? `・分期 ${x.inst.k}/${x.inst.n}` : ''}</small></span><b class="${v >= 0 ? 'pos' : 'neg'}">${v >= 0 ? '+' : ''}${money(v)}</b></label>`; }).join('')}</div>` : '<p class="empty">全部都對帳過了</p>'}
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
  const bal = acctBalance(a), today = ymd(new Date());
  const rows = db.expenses.filter(x => fxOn(x, a.id) !== 0).sort((p, q) => p.date < q.date ? 1 : p.date > q.date ? -1 : (q.t || 0) - (p.t || 0)).slice(0, 40);
  const pend = db.expenses.filter(x => x.date <= today && fxOn(x, a.id) !== 0 && !x.rc).length;
  openSheet(`<div class="shead"><button class="txt" id="av-close">關閉</button><b>${ACCT_T[a.type].icon} ${esc(a.name)}</b><button class="txt strong" id="av-edit">編輯</button></div>
    <div class="card"><div class="mbal" style="border:0;margin:0;padding:0"><span>目前餘額</span><b class="${bal < 0 ? 'neg' : ''}">${money(bal)}</b></div>
      <p class="hint">${a.rcDate ? `上次對帳 ${a.rcDate}・${money(a.rcBal || 0)}` : '還沒對帳過'}・還沒對帳 ${pend} 筆</p></div>
    <div class="btns"><button id="av-recon">🧾 對帳</button></div>
    <div class="sec">最近的紀錄</div>${rows.map(xrowHtml).join('') || '<p class="empty">還沒有紀錄</p>'}`);
  $('#av-close').onclick = () => { closeSheet(); renderMoney(); };
  $('#av-edit').onclick = () => editAccount(a, () => openAcctView(a));
  $('#av-recon').onclick = () => openRecon(a, () => openAcctView(a));
  $('#sheet').querySelectorAll('.xrow').forEach(b => b.onclick = () => { const x = db.expenses.find(z => z.id === b.dataset.id); if (x) openTx(x); });
}
