import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Math.round(Number(n) || 0).toLocaleString('en-US');
const MONTHS = ['հունվարի','փետրվարի','մարտի','ապրիլի','մայիսի','հունիսի','հուլիսի','օգոստոսի','սեպտեմբերի','հոկտեմբերի','նոյեմբերի','դեկտեմբերի'];
const fdate = d => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? `${+m[3]} ${MONTHS[+m[2] - 1]}, ${m[1]}` : '' };
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const DEF_TITLE = 'Գաղտնի Ձմեռ Պապ';
const KEY = 'santa_key';
const getKey = () => { try { return localStorage.getItem(KEY) || '' } catch (e) { return '' } };
const setKey = k => { try { k ? localStorage.setItem(KEY, k) : localStorage.removeItem(KEY) } catch (e) {} };
{ const m = /^#k=([0-9a-f]{20,80})$/i.exec(location.hash); if (m) { setKey(m[1]); history.replaceState(null, '', location.pathname) } }
const ERR = {
  name_taken: 'Այս անունն արդեն ընտրված է։',
  already_claimed: 'Այս սարքից արդեն ընտրվել է այլ անուն։',
  no_participant: 'Այս մասնակիցն այլևս ցուցակում չէ։',
  no_free_name: 'Ազատ անուն չմնաց վիճակահանության համար։ Դիմիր ադմինին։',
  no_claim: 'Նախ ընտրիր քո անունը։'
};
const errText = e => { const m = String(e?.message || ''); for (const k in ERR) if (m.includes(k)) return ERR[k]; return 'Չհաջողվեց։ Ստուգիր կապը և փորձիր կրկին։' };

const S = { settings: null, participants: [], photos: {}, photosDirty: true, claims: {}, loaded: false, uid: null, admin: false, status: {},
  recv: null, recvFor: null, wishes: {}, sel: null, q: '', view: '', reveal: null, busy: false, err: '', fatal: '', adminFilled: false };
let sb = null;

/* snow */
{ let h = ''; for (let i = 0; i < 46; i++) { const s = 2 + Math.random() * 4; h += `<b style="left:${Math.random() * 100}%;width:${s}px;height:${s}px;animation-duration:${7 + Math.random() * 8}s;animation-delay:${-Math.random() * 14}s"></b>` } $('#snow').innerHTML = h }

/* dialogs */
const ask = (t, p, yes = 'Այո', no = 'Ոչ') => new Promise(res => {
  $('#dlgT').textContent = t; $('#dlgP').textContent = p; $('#dlgYes').textContent = yes; $('#dlgNo').textContent = no;
  const d = $('#dlg'); d.hidden = false; $('#dlgYes').focus();
  const done = v => { d.hidden = true; $('#dlgYes').onclick = $('#dlgNo').onclick = null; res(v) };
  $('#dlgYes').onclick = () => done(true); $('#dlgNo').onclick = () => done(false);
});
const askText = (t, v) => new Promise(res => {
  $('#txtT').textContent = t; const i = $('#txtI'); i.value = v || ''; const d = $('#txtD'); d.hidden = false; i.focus(); i.select();
  const done = r => { d.hidden = true; $('#txtF').onsubmit = $('#txtNo').onclick = null; res(r) };
  $('#txtF').onsubmit = e => { e.preventDefault(); done(i.value.trim().replace(/\s+/g, ' ').slice(0, 60)) }; $('#txtNo').onclick = () => done(null);
});
$('#lb').onclick = () => { $('#lb').hidden = true };
document.addEventListener('keydown', e => { if (e.key === 'Escape') { $('#lb').hidden = true; $('#login').hidden = true; if (!$('#txtD').hidden) $('#txtNo').click(); if (!$('#dlg').hidden) $('#dlgNo').click() } });
const zoom = src => { $('#lbImg').src = src; $('#lb').hidden = false };

/* derived */
const parts = () => S.participants;
const nameOf = id => parts().find(p => p.id === id)?.name || '';
const myPid = () => { for (const [pid, u] of Object.entries(S.claims)) if (u === S.uid && parts().some(p => p.id === pid)) return pid; return null };
const initials = n => String(n || '').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase();
const av = (id, cls = 'av') => { const ph = S.photos[id]; return imgOk(ph) ? `<img class="${cls}" src="${esc(ph)}" alt="">` : `<span class="${cls} ini">${esc(initials(nameOf(id)))}</span>` };
const imgOk = v => typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v);

/* ---------- data ---------- */
async function loadBase() {
  const [st, ps, cl] = await Promise.all([
    sb.from('settings').select('title,amount,exchange_date').eq('id', 1).maybeSingle(),
    sb.from('participants').select('id,name').order('name'),
    sb.from('claims').select('participant_id,user_id')
  ]);
  const e = st.error || ps.error || cl.error;
  if (e) throw e;
  S.settings = st.data || {}; S.participants = ps.data || [];
  S.claims = Object.fromEntries((cl.data || []).map(r => [r.participant_id, r.user_id]));
  if (S.admin) {
    const { data } = await sb.rpc('admin_status');
    S.status = Object.fromEntries((data || []).map(r => [r.participant_id, r]));
  }
  S.loaded = true;
}
async function loadPhotos() {
  const { data, error } = await sb.from('participants').select('id,photo').neq('photo', '');
  if (error) return;
  S.photos = Object.fromEntries((data || []).map(r => [r.id, r.photo])); S.photosDirty = false;
}
async function loadRecv(me) {
  const { data, error } = await sb.from('draws').select('receiver_id').eq('giver_id', me).maybeSingle();
  if (error) throw error;
  S.recv = data?.receiver_id || null; S.recvFor = me;
}
async function loadWishes() {
  const me = myPid(); const ids = [me, S.recv].filter(Boolean);
  if (!ids.length) { S.wishes = {}; return }
  const { data, error } = await sb.from('wishes').select('id,participant_id,text,url,img,created_at').in('participant_id', ids).order('created_at');
  if (error) throw error;
  const w = {}; for (const r of data || []) (w[r.participant_id] ||= []).push(r); S.wishes = w;
}
let reloading = null, again = false;
async function reload() {
  if (reloading) { again = true; return reloading }
  reloading = (async () => {
    try {
      await loadBase();
      if (!myPid() && getKey() && !S.triedRestore) {
        S.triedRestore = true;
        const { error } = await sb.rpc('restore_claim', { k: getKey() });
        if (error) { if (String(error.message).includes('bad_key')) setKey('') } else { S.recvFor = null; await loadBase() }
      }
      if (myPid() && !getKey() && !S.keyAsked) { S.keyAsked = true; const { data } = await sb.rpc('new_key'); if (typeof data === 'string') setKey(data) }
      if (S.photosDirty) await loadPhotos();
      const me = myPid();
      if (me) await loadRecv(me);
      if (!me) { S.recv = null; S.recvFor = null }
      await loadWishes();
    } catch (e) { if (!S.loaded) S.fatal = 'Չհաջողվեց միանալ տվյալների բազային։ Ստուգիր config.js-ը և այն, որ supabase.sql-ը գործարկված է։' }
    render();
  })();
  await reloading; reloading = null;
  if (again) { again = false; reload() }
}
let tmr = null; const soon = () => { clearTimeout(tmr); tmr = setTimeout(reload, 300) };
const soonP = () => { S.photosDirty = true; soon() };

/* ---------- render ---------- */
function setView(v, html) { if (S.view !== v) { S.view = v; $('#app').innerHTML = html; return true } return false }
const msg = (t, p, img = 'mark-gray') => `<div class="card msg"><img src="img/${img}.png" alt=""><h2>${esc(t)}</h2>${p ? `<p class="muted">${esc(p)}</p>` : ''}</div>`;
const plain = html => { S.view = ''; $('#app').innerHTML = html };

function render() {
  $('#title').textContent = S.settings?.title || DEF_TITLE;
  $('#sub').hidden = !!S.reveal || !!(S.loaded && myPid());
  $('#adminBtn').hidden = !S.admin;
  $('#admin').hidden = !S.admin;
  if (S.admin) renderAdmin();
  if (S.fatal) return plain(msg('Էջը կարգավորված չէ', S.fatal));
  if (!S.loaded) return plain(msg('Բեռնվում է…', ''));
  if (parts().length < 2) return plain(S.admin ? msg('Ավելացրու մասնակիցներին', 'Ներքևում՝ ադմինի վահանակում, գրիր մասնակիցների անունները։ Առնվազն 2 հոգի։', 'mark-orange') : msg('Խաղը դեռ չի սկսվել', 'Ադմինը շուտով կավելացնի մասնակիցներին։ Բացիր էջը մի փոքր ուշ։'));
  if (S.reveal) return renderReveal();
  const me = myPid();
  if (!me) return renderPick();
  if (S.recvFor !== me) return plain(msg('Բեռնվում է…', ''));
  if (!S.recv) return renderDraw(me);
  renderHome(me);
}

/* ---------- pick ---------- */
function renderPick() {
  setView('pick', `<section class="card"><h2>Ընտրիր քո անունը</h2><p class="muted" style="margin:8px 0 0">Գտիր անունդ ցուցակում և սեղմիր «Հաստատել»։</p>
   <input class="search" id="q" type="search" placeholder="Որոնել անունը…" autocomplete="off"><div class="names" id="names"></div>
   <div class="bar"><span class="status" id="pickSt"></span><button class="btn" id="pickGo" disabled>Հաստատել</button></div></section>`) && bindPick();
  const q = S.q.trim().toLowerCase();
  const list = parts().filter(p => !q || p.name.toLowerCase().includes(q)).slice().sort((a, b) => a.name.localeCompare(b.name, 'hy'));
  if (S.sel && S.claims[S.sel]) S.sel = null;
  $('#names').innerHTML = list.length ? list.map(p => { const tk = !!S.claims[p.id]; return `<button class="nm" data-id="${esc(p.id)}" aria-pressed="${S.sel === p.id}" ${tk ? 'disabled' : ''}><span class="dot"></span><span>${esc(p.name)}${tk ? '<small>արդեն ընտրված է</small>' : ''}</span></button>` }).join('') : '<p class="muted">Այդպիսի անուն չկա։</p>';
  $('#pickGo').disabled = !S.sel || S.busy;
  $('#pickSt').textContent = S.err; $('#pickSt').classList.toggle('err', !!S.err);
}
function bindPick() {
  $('#q').oninput = e => { S.q = e.target.value; renderPick() };
  $('#names').onclick = e => { const b = e.target.closest('.nm'); if (!b || b.disabled) return; S.sel = b.dataset.id; S.err = ''; renderPick() };
  $('#pickGo').onclick = async () => {
    const pid = S.sel; if (!pid) return;
    if (!await ask(`Դու ${nameOf(pid)}-ն ես՞`, 'Հաստատելուց հետո անմիջապես կիմանաս քո թոռնիկին։', 'Այո', 'Ոչ')) return;
    S.busy = true; S.err = ''; render();
    const { data: key, error } = await sb.rpc('claim_name', { p: pid });
    if (!error && typeof key === 'string') setKey(key);
    S.busy = false;
    if (error) { S.err = errText(error); await reload(); return }
    S.claims = { ...S.claims, [pid]: S.uid }; S.recvFor = pid; S.recv = null;
    await doDraw(pid);
  };
  return true;
}

/* ---------- draw ---------- */
function renderDraw(me) {
  setView('draw', `<section class="card"><div class="tagwrap"><div class="gifttag"><img class="bg" src="img/ball-white.png" alt="">
    <div class="lbl">Բարև, ${esc(nameOf(me))}</div><div class="reel"><img src="img/mark-orange.png" width="56" height="56" alt=""></div><p style="margin:0;color:#dfe8f4">Սեղմիր կոճակը՝ իմանալու, թե ում համար ես նվեր պատրաստելու։</p>
    <p style="margin-top:22px"><button class="btn" id="drawGo">Իմանալ իմ թոռնիկին</button></p><p class="status" id="drawSt" style="color:#ffd2ad"></p></div></div></section>`);
  $('#drawGo').onclick = () => doDraw(me);
  $('#drawGo').disabled = S.busy; $('#drawSt').textContent = S.err;
}
async function doDraw(me) {
  if (S.busy) return; S.busy = true; S.err = '';
  const others = parts().filter(p => p.id !== me).map(p => p.name);
  S.reveal = { me, name: '', spinning: true, others }; S.view = ''; render();
  const t0 = Date.now();
  const { data, error } = await sb.rpc('draw_my');
  const row = Array.isArray(data) ? data[0] : data;
  if (error || !row?.receiver_id) { S.reveal = null; S.err = error ? errText(error) : ERR.no_free_name }
  else {
    S.recv = row.receiver_id; S.recvFor = me;
    if (!reduce) await sleep(Math.max(0, 2600 - (Date.now() - t0)));
    S.reveal = { me, rid: row.receiver_id, name: row.receiver_name || nameOf(row.receiver_id), spinning: false };
    loadWishes().then(render).catch(() => {});
  }
  S.busy = false; S.view = ''; render();
}
let spinT = null;
function renderReveal() {
  const r = S.reveal;
  if (setView(r.spinning ? 'spin' : 'revealed', `<section class="card"><div class="tagwrap"><div class="gifttag"><img class="bg" src="img/ball-white.png" alt="">
    <div class="lbl">${r.spinning ? 'Վիճակահանություն…' : 'Քո թոռնիկն է'}</div>${r.spinning ? '' : `<div class="revav">${av(r.rid, 'avbig')}</div>`}<div class="reel ${r.spinning ? 'spin' : 'done'}" id="reel">${esc(r.name)}</div>
    ${r.spinning ? '<p style="margin:0;color:#dfe8f4">Մի պահ…</p>' : '<p style="margin:0;color:#dfe8f4">Պահիր գաղտնիքը։ Նա չի իմանա, որ դու ես իր Ձմեռ Պապը։</p><p style="margin-top:22px"><button class="btn" id="goHome">Անցնել իմ էջ</button></p>'}</div></div></section>`)) {
    clearInterval(spinT);
    if (r.spinning) { const reel = $('#reel'); let i = 0; const o = shuffle(r.others.length ? r.others : ['…']); reel.textContent = o[0]; if (!reduce) spinT = setInterval(() => { reel.textContent = o[++i % o.length] }, 90) }
    else { $('#goHome').onclick = () => { S.reveal = null; S.view = ''; render() }; $('#goHome').focus() }
  }
}

/* ---------- home ---------- */
function wishHTML(items, mine) {
  return `<ul class="wl">${items.map(it => {
    const img = imgOk(it.img) ? it.img : ''; const link = typeof it.url === 'string' && /^https:\/\//i.test(it.url) ? it.url : '';
    return `<li class="wi">${img ? `<img class="ph" src="${esc(img)}" alt="" data-zoom="1">` : '<div class="noph"><img src="img/mark-gray.png" alt=""></div>'}
    <div><div class="t">${esc(it.text)}</div>${link ? `<a href="${esc(link)}" target="_blank" rel="noopener">${esc(link.replace(/^https:\/\//i, '').slice(0, 60))}</a>` : ''}</div>
    ${mine ? `<span class="acts"><button class="btn ghost sm" data-edit="${esc(it.id)}">Խմբագրել</button><button class="btn danger sm" data-del="${esc(it.id)}">Ջնջել</button></span>` : '<span></span>'}</li>`
  }).join('')}</ul>`;
}
function renderHome(me) {
  if (setView('home', `<div class="hello"><h2 id="hi"></h2><span class="muted" id="hiDate"></span></div>
    <section class="grid"><article class="card recip" id="recip"></article>
     <aside><div class="card amount"><div class="lbl">Նվերի գումարը</div><div class="big" id="amt"></div><div style="font-size:14px">Մոտավորապես այսքան արժողությամբ նվեր</div></div>
      <div class="card" style="margin-top:22px"><div class="facts">
       <div class="fact"><img src="img/mark-orange.png" alt=""><div><b>Գաղտնի պահիր</b><span class="muted">Ոչ ոքի մի ասա, թե ով է քո թոռնիկը։</span></div></div>
       <div class="fact"><img src="img/mark-blue.png" alt=""><div><b>Նայիր ցանկությունները</b><span class="muted">Թոռնիկիդ ցանկը թարմանում է ինքնաբերաբար։</span></div></div>
       <div class="fact"><img src="img/mark-navy.png" alt=""><div><b>Փոխանակման օրը</b><span class="muted" id="dayV">Ադմինը շուտով կհայտնի։</span></div></div>
      </div></div>
      <div class="card" style="margin-top:22px"><b style="color:var(--head)">Քո անձնական հղումը</b>
       <p class="muted" style="margin:6px 0 12px;font-size:14px">Այս հղումով կբացես քո էջը ցանկացած սարքից։ Մի՛ կիսվիր ուրիշների հետ։</p>
       <button class="btn navy sm" id="copyLink" type="button">Պատճենել հղումը</button> <span class="status" id="copySt"></span>
       <input id="linkBox" class="search" style="margin:10px 0 0;font-size:13px" readonly hidden></div></aside></section>
    <section class="card" id="mine"><h2>Իմ ցանկությունները</h2><p class="muted" style="margin:8px 0 0">Գրիր, թե ինչ կուզենայիր ստանալ։ Քո Ձմեռ Պապը կտեսնի սա, բայց դու չես իմանա, թե ով է նա։</p>
     <form class="form" id="wf"><input type="text" id="wt" maxlength="140" placeholder="Օրինակ՝ գիրք, սուրճի բաժակ, տաք շարֆ…">
      <input type="url" id="wu" maxlength="300" placeholder="Հղում (ոչ պարտադիր)՝ https://…">
      <div class="frow"><label class="file"><input type="file" id="wi" accept="image/*"><span id="wfl">+ Կցել նկար</span></label><img class="prev" id="wprev" hidden alt="">
       <button type="button" class="btn danger sm" id="wrmimg" hidden>Հեռացնել նկարը</button>
       <span style="flex:1"></span><button type="button" class="btn ghost" id="wcancel" hidden>Չեղարկել</button><button class="btn" id="wadd">Ավելացնել</button></div><span class="status" id="wst"></span></form>
     <div id="mylist"></div></section>`)) bindHome(me);
  const r = S.recv;
  $('#hi').textContent = 'Բարև, ' + nameOf(me);
  $('#amt').innerHTML = `${fmt(S.settings?.amount ?? 5000)}<small>AMD</small>`;
  const d = fdate(S.settings?.exchange_date); $('#dayV').textContent = d || 'Ադմինը շուտով կհայտնի։'; $('#hiDate').textContent = d ? 'Փոխանակում՝ ' + d : '';
  const items = S.wishes[r] || [];
  $('#recip').innerHTML = `<div class="who">${av(r, 'avrec')}<div><div class="lbl">Քո թոռնիկը</div><h2>${esc(nameOf(r))}</h2></div></div>
    <h3 style="margin-bottom:12px">Նրա ցանկությունների ցանկը</h3>${items.length ? wishHTML(items, false) : `<div class="empty">${S.claims[r] ? 'Ցանկը դեռ դատարկ է։ Ստուգիր ավելի ուշ։' : 'Թոռնիկդ դեռ չի միացել խաղին։ Ցանկությունները կհայտնվեն, երբ նա գրի։'}</div>`}`;
  const mine = S.wishes[me] || [];
  $('#mylist').innerHTML = mine.length ? wishHTML(mine, true) : '<div class="empty">Դեռ ոչինչ չես ավելացրել։</div>';
}
let pendingImg = null, editId = null, keepImg = '';
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  for (const [max, q] of [[800, .8], [640, .7], [480, .6]]) {
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', q); if (url.length < 380000) return url;
  }
  throw new Error('big');
}
function resetForm() {
  editId = null; keepImg = ''; pendingImg = null;
  $('#wt').value = ''; $('#wu').value = ''; $('#wi').value = ''; $('#wprev').hidden = true; $('#wrmimg').hidden = true;
  $('#wadd').textContent = 'Ավելացնել'; $('#wcancel').hidden = true; $('#wfl').textContent = '+ Կցել նկար'; $('#wf').classList.remove('editing');
}
function startEdit(me, id) {
  const it = (S.wishes[me] || []).find(w => w.id === id); if (!it) return;
  resetForm(); editId = id; keepImg = imgOk(it.img) ? it.img : '';
  $('#wt').value = it.text || ''; $('#wu').value = it.url || '';
  if (keepImg) { const p = $('#wprev'); p.src = keepImg; p.hidden = false; $('#wrmimg').hidden = false; $('#wfl').textContent = 'Փոխել նկարը' }
  $('#wadd').textContent = 'Պահպանել'; $('#wcancel').hidden = false; $('#wf').classList.add('editing');
  $('#wst').classList.remove('err'); $('#wst').textContent = 'Խմբագրում ես ցանկությունը';
  $('#wf').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' }); $('#wt').focus();
}
function myLink() { const k = getKey(); return k ? location.origin + location.pathname + '#k=' + k : '' }
function bindHome(me) {
  $('#copyLink').onclick = async () => {
    const l = myLink(); if (!l) { $('#copySt').textContent = 'Հղումը դեռ պատրաստ չէ, թարմացրու էջը։'; return }
    try { await navigator.clipboard.writeText(l); $('#copySt').textContent = 'Պատճենված է ✓' }
    catch (e) { const b = $('#linkBox'); b.value = l; b.hidden = false; b.select(); $('#copySt').textContent = 'Պատճենիր հղումը ներքևից' }
  };
  editId = null; keepImg = ''; pendingImg = null;
  $('#app').onclick = e => {
    const z = e.target.closest('[data-zoom]'); if (z) zoom(z.src);
    const d = e.target.closest('[data-del]'); if (d) delWish(d.dataset.del);
    const ed = e.target.closest('[data-edit]'); if (ed) startEdit(me, ed.dataset.edit);
  };
  $('#wcancel').onclick = () => { resetForm(); $('#wst').textContent = '' };
  $('#wrmimg').onclick = () => { keepImg = ''; pendingImg = null; $('#wi').value = ''; $('#wprev').hidden = true; $('#wrmimg').hidden = true; $('#wfl').textContent = '+ Կցել նկար' };
  $('#wi').onchange = e => { const f = e.target.files[0]; if (!f) return; if (!f.type.startsWith('image/')) { $('#wst').textContent = 'Ընտրիր նկար։'; return } pendingImg = f; const p = $('#wprev'); p.src = URL.createObjectURL(f); p.hidden = false; $('#wrmimg').hidden = false };
  $('#wf').onsubmit = async e => {
    e.preventDefault(); const t = $('#wt').value.trim(); let u = $('#wu').value.trim(); const st = $('#wst'); st.classList.remove('err');
    if (!t) { st.textContent = 'Գրիր ցանկությունը։'; return }
    if (u && !/^https:\/\//i.test(u)) u = /^http:\/\//i.test(u) ? u.replace(/^http:/i, 'https:') : 'https://' + u;
    if (!editId && (S.wishes[me] || []).length >= 15) { st.textContent = 'Առավելագույնը 15 ցանկություն։'; return }
    $('#wadd').disabled = true; st.textContent = 'Պահպանվում է…';
    try {
      const img = pendingImg ? await shrink(pendingImg) : (editId ? keepImg : '');
      if (editId) {
        const { data, error } = await sb.from('wishes').update({ text: t, url: u, img }).eq('id', editId).select('id');
        if (error) throw error;
        if (!data || !data.length) throw new Error('noupdate');
      } else {
        const { error } = await sb.from('wishes').insert({ participant_id: me, text: t, url: u, img });
        if (error) throw error;
      }
      resetForm(); st.textContent = 'Պահպանված է ✓';
      await reload();
    } catch (err) { st.classList.add('err'); st.textContent = err?.message === 'big' ? 'Նկարը շատ մեծ է։ Փորձիր այլ նկար։' : err?.message === 'noupdate' ? 'Խմբագրումը դեռ միացված չէ բազայում (տես README)։' : 'Չհաջողվեց պահպանել։ Փորձիր կրկին։' }
    $('#wadd').disabled = false;
  };
}
async function delWish(id) {
  if (!await ask('Ջնջե՞լ ցանկությունը', (Object.values(S.wishes).flat().find(w => w.id === id)?.text) || '')) return;
  if (editId === id) resetForm();
  const { error } = await sb.from('wishes').delete().eq('id', id);
  if (error) $('#wst').textContent = 'Չհաջողվեց ջնջել։'; else reload();
}

/* ---------- admin ---------- */
const amtIn = $('#aAmount');
amtIn.oninput = () => { const d = amtIn.value.replace(/\D/g, '').slice(0, 10); amtIn.value = d ? fmt(+d) : '' };
$('#adminBtn').onclick = () => $('#admin').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
const aSay = t => { $('#aAddSt').textContent = t };
function renderAdmin() {
  if (!S.loaded) return;
  if (!S.adminFilled) { S.adminFilled = true; const c = S.settings || {}; $('#aTitle').value = c.title || DEF_TITLE; amtIn.value = fmt(c.amount ?? 5000); $('#aDate').value = c.exchange_date || '' }
  const P = parts(), drew = P.filter(p => S.status[p.id]?.drew).length;
  $('#aProg').style.width = (P.length ? drew / P.length * 100 : 0) + '%';
  $('#aCount').textContent = `Վիճակահանել են՝ ${drew} / ${P.length}`;
  const html = P.length ? P.map(p => {
    const s = S.status[p.id] || {}; const claimed = !!S.claims[p.id];
    const st = s.drew ? '<span class="pill p2">Վիճակահանել է</span>' : claimed ? '<span class="pill p1">Ընտրել է անունը</span>' : '<span class="pill p0">Սպասում է</span>';
    return `<li>${av(p.id)}<span class="n">${esc(p.name)}</span>${st}
      <label class="btn ghost sm" title="Ավելացնել կամ փոխել նկարը">${S.photos[p.id] ? 'Փոխել նկարը' : '+ Նկար'}<input type="file" accept="image/*" data-photo="${esc(p.id)}" hidden></label>
      ${S.photos[p.id] ? `<button class="btn ghost sm" data-unphoto="${esc(p.id)}">Հանել նկարը</button>` : ''}
      <button class="btn ghost sm" data-ren="${esc(p.id)}">Անուն</button>
      ${claimed ? `<button class="btn ghost sm" data-dev="${esc(p.id)}" title="Անունն ազատվում է, թոռնիկը մնում է նույնը">Նոր սարք</button>` : ''}
      ${s.drew ? `<button class="btn ghost sm" data-undraw="${esc(p.id)}">Չեղարկել վիճակահանությունը</button>` : ''}
      <button class="btn danger sm" data-rm="${esc(p.id)}" ${claimed || s.drew ? 'disabled title="Նախ զրոյացրու"' : ''}>Հեռացնել</button></li>`
  }).join('') : '<li class="muted">Մասնակիցներ դեռ չկան։</li>';
  if (html !== lastAdminHtml) { lastAdminHtml = html; $('#aList').innerHTML = html }
}
let lastAdminHtml = '';
$('#aSave').onclick = async () => {
  const st = $('#aSaveSt'); const amount = +amtIn.value.replace(/\D/g, '');
  if (!amount) { st.textContent = 'Նշիր գումարը։'; return }
  const { error } = await sb.from('settings').update({ title: $('#aTitle').value.trim() || DEF_TITLE, amount, exchange_date: $('#aDate').value || null }).eq('id', 1);
  st.textContent = error ? 'Չհաջողվեց պահպանել։' : 'Պահպանված է ✓'; reload();
};
$('#aAdd').onclick = async () => {
  const have = new Set(parts().map(p => p.name.toLowerCase()));
  const add = [...new Set($('#aNames').value.split('\n').map(s => s.trim().replace(/\s+/g, ' ')).filter(Boolean))].filter(n => n.length <= 60 && !have.has(n.toLowerCase()));
  if (!add.length) { aSay('Նոր անուններ չկան։'); return }
  const { error } = await sb.from('participants').insert(add.map(name => ({ name })));
  if (error) aSay('Չհաջողվեց։ ' + error.message); else { $('#aNames').value = ''; aSay(`Ավելացվեց՝ ${add.length}`) }
  reload();
};
async function squarePhoto(file) {
  const bmp = await createImageBitmap(file); const m = Math.min(bmp.width, bmp.height);
  for (const [sz, q] of [[360, .85], [300, .78], [240, .7]]) {
    const c = document.createElement('canvas'); c.width = c.height = sz; const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, sz, sz);
    x.drawImage(bmp, (bmp.width - m) / 2, Math.max(0, (bmp.height - m) / 2 - (bmp.height > bmp.width ? (bmp.height - m) * 0.3 : 0)), m, m, 0, 0, sz, sz);
    const url = c.toDataURL('image/jpeg', q); if (url.length < 280000) return url;
  }
  throw new Error('big');
}
$('#aList').onchange = async e => {
  const inp = e.target.closest('[data-photo]'); if (!inp || !inp.files[0]) return;
  const id = inp.dataset.photo; aSay('Նկարը բեռնվում է…');
  try {
    const photo = await squarePhoto(inp.files[0]);
    const { data, error } = await sb.from('participants').update({ photo }).eq('id', id).select('id');
    if (error || !data?.length) throw error || new Error('x');
    S.photos[id] = photo; aSay(`${nameOf(id)}՝ նկարը պահպանված է ✓`);
  } catch (err) { aSay(err?.message === 'big' ? 'Նկարը շատ մեծ է։' : 'Չհաջողվեց պահպանել նկարը։ Ստուգիր, որ SQL-ի թարմացումը գործարկված է։') }
  S.photosDirty = true; reload();
};
$('#aList').onclick = async e => {
  const up = e.target.closest('[data-unphoto]'), ren = e.target.closest('[data-ren]');
  if (up) {
    const id = up.dataset.unphoto; if (!await ask(`Հանե՞լ ${nameOf(id)}-ի նկարը`, '')) return;
    const { error } = await sb.from('participants').update({ photo: '' }).eq('id', id);
    aSay(error ? 'Չհաջողվեց։' : 'Նկարը հանված է ✓'); delete S.photos[id]; S.photosDirty = true; reload(); return;
  }
  if (ren) {
    const id = ren.dataset.ren; const nn = await askText('Փոխել անունը', nameOf(id)); if (!nn || nn === nameOf(id)) return;
    const { error } = await sb.from('participants').update({ name: nn }).eq('id', id);
    aSay(error ? 'Չհաջողվեց։ Միգուցե այդ անունն արդեն կա։' : 'Անունը փոխված է ✓'); reload(); return;
  }
  const rm = e.target.closest('[data-rm]'), dev = e.target.closest('[data-dev]'), un = e.target.closest('[data-undraw]');
  if (!rm && !dev && !un) return;
  let error = null;
  if (rm && !rm.disabled) {
    const id = rm.dataset.rm; if (!await ask('Հեռացնե՞լ մասնակցին', nameOf(id))) return;
    ({ error } = await sb.from('participants').delete().eq('id', id));
    aSay(error ? 'Չհաջողվեց։ Եթե նրան արդեն վիճակահանել են, նախ զրոյացրու խաղը։' : 'Հեռացված է ✓');
  }
  if (dev) {
    const id = dev.dataset.dev;
    if (!await ask(`Ազատե՞լ ${nameOf(id)}-ի անունը`, 'Օգտակար է, երբ մասնակիցը բացում է էջը նոր սարքից։ Նա նորից կընտրի իր անունը և կտեսնի նույն թոռնիկին։')) return;
    ({ error } = await sb.from('claims').delete().eq('participant_id', id));
    aSay(error ? 'Չհաջողվեց։' : 'Անունն ազատված է ✓');
  }
  if (un) {
    const id = un.dataset.undraw;
    if (!await ask(`Չեղարկե՞լ ${nameOf(id)}-ի վիճակահանությունը`, 'Նրա թոռնիկը նորից կազատվի, և նա կվիճակահանի նորից։')) return;
    ({ error } = await sb.from('draws').delete().eq('giver_id', id));
    aSay(error ? 'Չհաջողվեց։' : 'Վիճակահանությունը չեղարկված է ✓');
  }
  reload();
};
$('#aReset').onclick = async () => {
  if (!await ask('Զրոյացնե՞լ ամբողջ խաղը', 'Բոլոր ընտրությունները և վիճակահանությունը կջնջվեն։ Մասնակիցներն ու ցանկությունները կմնան։', 'Զրոյացնել', 'Չեղարկել')) return;
  const { error } = await sb.rpc('admin_reset_all');
  aSay(error ? 'Չհաջողվեց։' : 'Խաղը զրոյացվեց ✓'); reload();
};
$('#aOut').onclick = async () => { await sb.rpc('admin_logout'); S.admin = false; S.status = {}; render() };

/* ---------- admin login ---------- */
const openLogin = () => { if (S.admin) { $('#adminBtn').click(); return } $('#login').hidden = false; $('#lP').focus() };
$('#admLink').onclick = e => { e.preventDefault(); openLogin() };
$('#lNo').onclick = () => { $('#login').hidden = true; if (location.hash === '#admin') history.replaceState(null, '', location.pathname) };
$('#loginF').onsubmit = async e => {
  e.preventDefault(); $('#lSt').textContent = ''; $('#lGo').disabled = true;
  const { data, error } = await sb.rpc('admin_login', { pw: $('#lP').value });
  $('#lGo').disabled = false;
  if (error || data !== true) { $('#lSt').textContent = String(error?.message || '').includes('too_many') ? 'Շատ սխալ փորձեր։ Փորձիր 10 րոպեից։' : 'Սխալ գաղտնաբառ։'; return }
  $('#lP').value = ''; $('#login').hidden = true; history.replaceState(null, '', location.pathname);
  S.admin = true; S.adminFilled = false; await reload();
  $('#admin').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
};

/* ---------- boot ---------- */
(async () => {
  if (String(SUPABASE_URL).includes('PASTE') || String(SUPABASE_ANON_KEY).includes('PASTE')) { S.fatal = 'Լրացրու Supabase-ի կարգավորումները config.js ֆայլում (տես README)։'; return render() }
  try { sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY) } catch (e) { S.fatal = 'Supabase-ի կարգավորումները սխալ են config.js-ում։'; return render() }
  let { data: { session } } = await sb.auth.getSession();
  if (!session) {
    const r = await sb.auth.signInAnonymously();
    if (r.error) { S.fatal = 'Անանուն մուտքը (Anonymous sign-ins) միացված չէ Supabase-ում, կամ գերազանցվել է մուտքերի սահմանը։ Փորձիր մի քանի րոպեից։'; return render() }
    session = r.data.session;
  }
  S.uid = session.user.id;
  sb.auth.onAuthStateChange((ev, sess) => {
    if (sess?.user?.id && sess.user.id !== S.uid) { S.uid = sess.user.id; S.triedRestore = false; S.keyAsked = false; S.recvFor = null; setTimeout(reload, 0) }
    if (ev === 'SIGNED_OUT') setTimeout(() => sb.auth.signInAnonymously(), 0);
  });
  { const { data } = await sb.rpc('is_admin'); S.admin = data === true }
  render();
  await reload();
  sb.channel('santa')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'settings' }, soon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'participants' }, soonP)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'claims' }, soon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'wishes' }, soon)
    .subscribe();
  setInterval(() => { if (!document.hidden) reload() }, 30000);
  if (location.hash === '#admin') openLogin();
})();
