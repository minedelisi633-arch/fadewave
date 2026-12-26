/* FadeWave — açılır oynatıcı (pop-out) penceresi
   Ana pencere (index.html) ile BroadcastChannel üzerinden konuşur:
   - "hello" gönderir → ana pencere anlık durumu yanıtlar (kalp atışı gibi)
   - "cmd" gönderir   → ana pencere çal/dur, sonraki, atla ve "her zaman üstte" komutları
   - "lyrics" alır    → senkronize söz satırları; vurgu burada yerel saatle akar
   Ana pencere kapanırsa yanıtlar kesilir ve uyarı şeridi görünür. */

const $ = s => document.querySelector(s);
const PO_CHANNEL = 'fadewave-popout';
let ch = null;
let lastState = 0;
let lastPlaying = null;

/* Ana paketten gelen konum; arada geçen süre burada yerel olarak eklenir ki
   ilerleme çubuğu ve söz vurgusu paketler arasında da akıcı olsun. */
const clock = { pos: 0, ts: 0, playing: false, dur: 0, has: false };

/* Senkronize sözler */
const lyr = { lines: [], plain: '', active: -1, follow: true, userScroll: 0 };
let progScroll = false;

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtTime = s => {
  const n = Math.max(0, Math.floor(+s || 0));
  const m = Math.floor(n / 60), sec = n % 60;
  return `${m}:${String(sec).padStart(2, '0')}`;
};
const readLS = (k, def) => { try { const v = localStorage.getItem(k); return v === null ? def : JSON.parse(v); } catch (e) { return def; } };
const setLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const diPSupported = () => !!(window.documentPictureInPicture && typeof window.documentPictureInPicture.requestWindow === 'function');
/* Document PiP penceresinde miyiz? Ana pencere bu bayrağı yeni pencereye yazar. */
const inPip = () => window.__fwPip === true;

/* Her zaman üstte: PiP penceresi İSTENİRKEN kullanıcı etkinliği çağıran
   belgede aranır. Bu yüzden istek ana pencereden değil, TIKLAMANIN olduğu
   pop-out belgesinden yapılır; aksi hâlde tarayıcı isteği reddediyor ve
   "her zaman üstte" sessizce klasik pencereye düşüyordu. */
async function enterAlwaysOnTop() {
  if (inPip()) {                      // zaten üstte: kapat
    setLS('fw.poPin', false);
    try { window.close(); } catch (e) {}
    return;
  }
  if (!diPSupported()) {
    showNote('<b>Her zaman üstte:</b> bu tarayıcı Document Picture-in-Picture desteklemiyor; ' +
      'pencere işletim sistemi düzeyinde üstte kalamaz. Chrome/Edge 116+ (Firefox 151+) dene — ' +
      'sayfa HTTPS veya localhost üzerinden açık olmalı.');
    return;
  }
  try {
    const lyricsOn = !!readLS('fw.poLy', false);
    /* 380×140: kapak + şarkı adı + Önceki/Çal/Sonraki sığan mini pencere.
       fwPip, popout.html'e <base> ve ana temanın CSS değişkenlerini taşır. */
    const w = window.fwPip
      ? await window.fwPip.open({ width: 380, height: lyricsOn ? 420 : 140 })
      : null;
    if (!w) {
      showNote('<b>Her zaman üstte açılamadı:</b> bu tarayıcı Document Picture-in-Picture penceresi vermedi. ' +
        'Chrome/Edge 116+ (Firefox 151+) gerekir ve sayfa HTTPS ya da localhost üzerinden açık olmalı.');
      return;
    }
    w.__fwPip = true;
    setLS('fw.poPin', true);
    /* Kullanıcı hangi pencerenin üstte kaldığını bilsin: bu geniş pencere
       kalmaz, pin ile açılan mini pencere kalır. */
    showNote('<b>Her zaman üstte açık.</b> Yeni açılan küçük oynatıcı penceresi ' +
      'başka uygulamalara geçsen de üstte kalır; bu pencere kapanınca o da kapanır.');
    applyPinUi();
    /* ÖNEMLİ: Document PiP penceresi onu AÇAN belge kapanınca kapanır (spec).
       Bu yüzden pop-out penceresi açık kalır — PiP kullanıcı tarafından
       kapatılınca (pagehide) aynı penceredeki kontrollere dönülür. */
    w.addEventListener('pagehide', () => {
      setLS('fw.poPin', false);
      applyPinUi();
    });
  } catch (e) {
    setLS('fw.poPin', false);
    const why = e ? ((e.name ? e.name + ' — ' : '') + (e.message || '')) : 'bilinmeyen hata';
    showNote('<b>Her zaman üstte açılamadı:</b> ' + esc(why) +
      '<br>Bu tarayıcı PiP penceresini reddetti; şu an klasik penceredesin. Chrome/Edge 116+ dene.');
    applyPinUi();
  }
}

/* Yönerge/hata kutusu (tek yerden yazılır, böylece eski mesaj takılı kalmaz) */
function showNote(html) {
  const n = $('#po-topnote');
  if (!n) return;
  n.innerHTML = html;
  n.hidden = false;
}
function hideNote() {
  const n = $('#po-topnote');
  if (n) n.hidden = true;
}

function poIcons() {
  try { if (window.lucide) window.lucide.createIcons(); } catch (e) {}
}

/* Ana pencereyle aynı temayı uygula (fw.theme) */
function applyTheme() {
  let t = null;
  try { t = JSON.parse(localStorage.getItem('fw.theme') || 'null'); } catch (e) {}
  if (typeof t !== 'string' || !t) t = 'neon';
  document.documentElement.setAttribute('data-theme', t);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    if (bg) meta.setAttribute('content', bg);
  }
}

function setOffline(off) {
  $('#po-offline').hidden = !off;
  if (off) {
    $('#po-play').disabled = true;
    $('#po-prev').disabled = true;
    $('#po-next').disabled = true;
    $('#po-artist').textContent = 'Ana pencere kapalı';
  }
}

function render(s) {
  const has = !!s.has;
  $('#po-title').textContent = has && s.title ? s.title : 'Çalan parça yok';
  $('#po-artist').textContent = has ? (s.artist || '—') : "Keşfet'ten bir şey çal";

  /* kapak: yalnız değişince yeniden çiz */
  const art = $('#po-art');
  const src = s.art || '';
  if (art.dataset.src !== src) {
    art.dataset.src = src;
    if (src) {
      const img = document.createElement('img');
      img.src = src; img.alt = '';
      art.replaceChildren(img);
    } else {
      const i = document.createElement('i');
      i.setAttribute('data-lucide', s.icon === 'file-audio' ? 'file-audio' : 'music-2');
      art.replaceChildren(i);
      poIcons();
    }
  }

  /* çal/dur ikonu yalnız değişince yeniden çiz */
  if (lastPlaying !== !!s.playing) {
    lastPlaying = !!s.playing;
    $('#po-play').innerHTML = `<i data-lucide="${lastPlaying ? 'pause' : 'play'}"></i>`;
    poIcons();
  }

  clock.pos = +s.pos || 0;
  clock.ts = +s.ts || Date.now();
  clock.playing = !!s.playing;
  clock.dur = +s.dur || 0;
  clock.has = has;

  $('#po-play').disabled = !has;
  $('#po-prev').disabled = !has;
  $('#po-next').disabled = !has;
  lastState = Date.now();
  setOffline(false);
}

/* --------------------------- söz paneli --------------------------- */
function lyricNow() {
  if (!clock.playing) return clock.pos;
  const age = (Date.now() - clock.ts) / 1000;
  if (age > 5) return clock.pos;                 // ana pencere durmuşsayla ilerlemesin
  return clock.pos + Math.max(0, age);
}

function setFollow(on) {
  lyr.follow = on;
  const b = $('#po-ly-follow');
  if (b) b.hidden = on || !lyr.lines.length;
}

function lyricsNearCenter() {
  const box = $('#po-ly-lines');
  const act = box && box.querySelector(`.po-lyric[data-i="${lyr.active}"]`);
  if (!act) return false;
  const lr = box.getBoundingClientRect(), ar = act.getBoundingClientRect();
  return Math.abs((ar.top + ar.height / 2) - (lr.top + lr.height / 2)) <= lr.height * 0.35;
}

function renderLyrics(m) {
  const box = $('#po-ly-lines');
  lyr.lines = Array.isArray(m.lines) ? m.lines.filter(l => l && isFinite(+l.t)) : [];
  lyr.plain = m.plain || '';
  lyr.active = -1;
  setFollow(true);

  if (lyr.lines.length) {
    box.innerHTML = lyr.lines.map((l, i) =>
      `<div class="po-lyric is-seekable" data-i="${i}" data-t="${+l.t}" title="${esc(fmtTime(+l.t))} — tıkla ve buraya atla">${esc(l.text) || '&nbsp;'}</div>`
    ).join('');
  } else if (lyr.plain) {
    box.innerHTML = lyr.plain.split(/\r?\n/).map(t => `<div class="po-lyric is-plain">${esc(t) || '&nbsp;'}</div>`).join('');
  } else {
    box.innerHTML = '<p class="po-ly-hint">Bu parça için senkron söz bulunamadı.</p>';
  }
  box.scrollTop = 0;
}

function tickLyrics(force) {
  if (!lyr.lines.length) return;
  const now = lyricNow();
  let idx = -1;
  for (let i = 0; i < lyr.lines.length; i++) { if (lyr.lines[i].t <= now + 0.12) idx = i; else break; }
  if (idx === lyr.active && !force) return;
  lyr.active = idx;
  const box = $('#po-ly-lines');
  box.querySelectorAll('.po-lyric').forEach((el, i) => {
    el.classList.toggle('is-active', i === idx);
    el.classList.toggle('is-past', i >= 0 && i < idx);
  });
  const act = box.querySelector(`.po-lyric[data-i="${idx}"]`);
  if (act && lyr.follow) {
    progScroll = true;
    const lr = box.getBoundingClientRect(), ar = act.getBoundingClientRect();
    const delta = Math.round((ar.top + ar.height / 2) - (lr.top + lr.height / 2));
    try { box.scrollTo({ top: box.scrollTop + delta, behavior: 'smooth' }); }
    catch (e) { box.scrollTop += delta; }
    setTimeout(() => { progScroll = false; }, 700);
  }
}

function applyLyUi() {
  const on = !!readLS('fw.poLy', false);
  $('#po-lyrics').hidden = !on;
  $('#po-ly').classList.toggle('is-active', on);
  if (on) tickLyrics(true);            // rAF beklemeden boyayalım (gizli pencerede rAF durabilir)
}

function applyPinUi() {
  const on = inPip() || !!readLS('fw.poPin', false);
  $('#po-pin').classList.toggle('is-active', on);
  const b = $('#po-pin');
  if (b) b.title = on ? 'Her zaman üstte — kapat' : 'Her zaman üstte (PiP penceresi)';
  /* destek yoksa ve kullanıcı açmak istediye yönerge kutusu açık gelsin */
  if (on && !inPip() && !diPSupported()) $('#po-topnote').hidden = false;
}

function send(msg) {
  try { if (ch) ch.postMessage(msg); } catch (e) {}
}

/* PiP'ten çık: açan pop-out penceresi zaten açık duruyor, yalnız PiP kapanır.
   Oynatma durumu ana pencerede kaldığı için kesilmez. */
function leavePip() {
  setLS('fw.poPin', false);
  try { document.exitPictureInPicture && document.exitPictureInPicture(); } catch (e) {}
  try { window.close(); } catch (e) {}
}

function init() {
  applyTheme();
  document.body.classList.toggle('is-pip', inPip());
  applyLyUi();
  applyPinUi();
  /* PiP penceresi tarayıcı tarafından kapatılırsa (pagehide gelmese bile)
     pin durumu bayat kalmasın. */
  if (diPSupported()) {
    try { documentPictureInPicture.addEventListener('enter', () => applyPinUi()); } catch (e) {}
  }

  if (!('BroadcastChannel' in window)) {
    setOffline(true);
    $('#po-artist').textContent = 'Tarayıcı desteklemiyor';
    return;
  }

  ch = new BroadcastChannel(PO_CHANNEL);
  ch.onmessage = e => {
    const m = e.data || {};
    if (m.type === 'state') render(m);
    else if (m.type === 'lyrics') { renderLyrics(m); if (!$('#po-lyrics').hidden) tickLyrics(true); }
  };

  poIcons();

  /* ana pencereye "buradayım" de, durumu + sözleri iste */
  send({ type: 'hello' });
  setInterval(() => {
    send({ type: 'hello' });
    if (lastState && Date.now() - lastState > 5200) setOffline(true);
    tickLyrics();                      // paket gelmese de vurgu yerel saatle akar
  }, 2000);
  setInterval(() => tickLyrics(), 500);
  /* ilk yanıt gelmediyse (ana pencere kapalı) hemen uyar */
  setTimeout(() => { if (!lastState) setOffline(true); }, 1600);

  $('#po-play').addEventListener('click', () => send({ type: 'cmd', cmd: 'playpause' }));
  $('#po-next').addEventListener('click', () => send({ type: 'cmd', cmd: 'next' }));
  $('#po-prev').addEventListener('click', () => send({ type: 'cmd', cmd: 'prev' }));
  $('#po-back').addEventListener('click', () => {
    if (inPip()) { leavePip(); return; }
    try { if (window.opener && !window.opener.closed) window.opener.focus(); } catch (e) {}
    window.close();
  });

  /* sözler paneli: aç/kapat (kalıcı) */
  $('#po-ly').addEventListener('click', () => {
    const on = !readLS('fw.poLy', false);
    setLS('fw.poLy', on);
    applyLyUi();
    try { window.resizeTo(420, on ? 580 : 210); } catch (e) {}
    send({ type: 'hello' });           // sözleri yeniden iste
  });

  /* her zaman üstte: tıklamanın olduğu belgeden PiP istenir */
  $('#po-pin').addEventListener('click', () => { enterAlwaysOnTop(); });

  /* söz satırına tıkla → ana oynatıcı o ana gitsin */
  $('#po-ly-lines').addEventListener('click', e => {
    const line = e.target.closest('.po-lyric[data-t]');
    if (!line) return;
    const t = parseFloat(line.dataset.t);
    if (!isFinite(t)) return;
    send({ type: 'cmd', cmd: 'seek', v: t });
    setFollow(true);
    lyr.active = -1;
    tickLyrics(true);
  });

  /* serbest kaydırma: kullanıcının niyeti takibi bırakır, ortaya dönünce geri açılır */
  const box = $('#po-ly-lines');
  ['wheel', 'touchstart', 'pointerdown'].forEach(ev =>
    box.addEventListener(ev, () => { if (lyr.lines.length) setFollow(false); }, { passive: true }));
  box.addEventListener('scroll', () => {
    if (progScroll) return;
    lyr.userScroll = Date.now();
    if (!lyr.follow && lyricsNearCenter()) setFollow(true);
  });
  $('#po-ly-follow').addEventListener('click', () => { setFollow(true); tickLyrics(true); });

  /* ana pencere'de tema / tercih değişince anında yansısın */
  window.addEventListener('storage', e => {
    if (!e.key || e.key.indexOf('fw.theme') === 0) applyTheme();
    else if (e.key.indexOf('fw.poPin') === 0 || e.key.indexOf('fw.poLy') === 0) { applyPinUi(); applyLyUi(); }
  });

  /* pencere yeniden kullanıldığında pagehide ile durum temizlenmez (ana tarafta poWin.closed yeterli) */
}

document.addEventListener('DOMContentLoaded', init);
