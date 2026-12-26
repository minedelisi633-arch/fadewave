/* FadeWave — 22-blend.js
   Arkadaşla Blend: sunucu yok; iki taraf da kendi müzik zevkini sıkıştırılmış
   bir davet koduna (FWB1.…) çevirir, karşı taraf kodu yapıştırır.
   Karşılaştırma: ortak parçalar + sanatçılar + türler + başlık anahtar
   kelimeleri → %0–100 uyum skoru ve sırayla A/B dizilmiş ortak liste. */

const BLEND_PREFIX = 'FWB1.';
const BLEND_MAX_TRACKS = 60;
const BLEND_MAX_MIX = 40;
const BLEND_STOP = new Set(['the', 'and', 'feat', 'ft', 'official', 'video', 'audio',
  'lyrics', 'music', 'with', 'this', 'that', 'from', 'remix', 'version', 'için', 'bir',
  'ile', 'ama', 'yok', 'var', 'sen', 'ben', 'çok', 'daha']);

let blendMine = null;      // kendi profilim (bellek)
let blendTheir = null;     // arkadaşın profili (bellek)
let blendRes = null;       // karşılaştırma sonucu + karışık liste
let blendCodeStr = '';     // kendi davet kodum (kopyala için)

/* ---------------------------- profil ---------------------------- */
function blendNorm(s) {
  return String(s || '').toLocaleLowerCase('tr-TR').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function blendProfile() {
  const bag = new Map();                     // key → {t, w}
  const add = (t, w) => {
    if (!t || !t.key) return;
    const cur = bag.get(t.key);
    if (cur) cur.w += w;
    else bag.set(t.key, { t: cleanTrack(t), w: w });
  };
  (state.likes || []).forEach(t => add(t, 6));          // favoriler
  (state.saved || []).forEach(t => add(t, 4));          // kütüphaneye kaydedilenler
  (state.recent || []).forEach((t, i) => add(t, Math.max(1, 3 - i * 0.05)));   // dinleme geçmişi
  (state.playlists || []).forEach(p => (p.items || []).forEach(t => add(t, 2)));
  (state.queue || []).forEach(t => add(t, 1));

  const list = Array.from(bag.values()).sort((a, b) => b.w - a.w).slice(0, BLEND_MAX_TRACKS);
  const artists = new Map(), genres = new Map(), words = new Map();
  list.forEach(({ t, w }) => {
    const artist = String(t.artist || '').trim();
    if (artist) artists.set(artist, (artists.get(artist) || 0) + w);
    let g = 'Diğer';
    try { g = t.g || guessGenre(t); } catch (e) {}
    if (g) genres.set(g, (genres.get(g) || 0) + w);
    blendNorm(`${t.title || ''} ${t.artist || ''}`).split(' ').forEach(tok => {
      if (tok.length < 3 || BLEND_STOP.has(tok)) return;
      words.set(tok, (words.get(tok) || 0) + w);
    });
  });

  const top = (m, n) => Array.from(m.entries()).sort((a, b) => b[1] - a[1])
    .slice(0, n).map(([k, v]) => [k, Math.round(v)]);
  let name = 'Sen';
  try { name = (typeof devName === 'function' && devName()) || 'Sen'; } catch (e) {}

  return {
    v: 1,
    n: String(name).slice(0, 24),
    t: list.map(({ t, w }) => [t.key, t.title || '', t.artist || '', Math.round(+t.duration || 0), Math.round(w)]),
    a: top(artists, 30),
    g: top(genres, 10),
    k: top(words, 40)
  };
}

/* ----------------------- kod paketleme / açma ----------------------- */
function blendB64(bytes) {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(s);
}
function blendBytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
async function blendDeflate(text) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const st = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(st).arrayBuffer());
  } catch (e) { return null; }
}
async function blendInflate(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('Tarayıcı sıkıştırılmış kodu açamıyor');
  const st = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return await new Response(st).text();
}
async function blendCode(profile) {
  const raw = JSON.stringify(profile);
  const packed = await blendDeflate(raw);
  return packed
    ? BLEND_PREFIX + 'z' + blendB64(packed)
    : BLEND_PREFIX + 'p' + btoa(unescape(encodeURIComponent(raw)));
}
async function blendRead(code) {
  let s = String(code || '').replace(/\s+/g, '');
  if (s.indexOf(BLEND_PREFIX) === 0) s = s.slice(BLEND_PREFIX.length);
  else throw new Error('Bu bir FadeWave Blend kodu değil');
  const mode = s.charAt(0);
  s = s.slice(1);
  let raw;
  if (mode === 'z') raw = await blendInflate(blendBytes(s));
  else if (mode === 'p') raw = decodeURIComponent(escape(atob(s)));
  else throw new Error('Kod biçimi tanınmadı');
  let obj = null;
  try { obj = JSON.parse(raw); } catch (e) { throw new Error('Kod bozuk görünüyor'); }
  if (!obj || obj.v !== 1 || !Array.isArray(obj.t)) throw new Error('Kod sürümü desteklenmiyor');
  obj.a = Array.isArray(obj.a) ? obj.a : [];
  obj.g = Array.isArray(obj.g) ? obj.g : [];
  obj.k = Array.isArray(obj.k) ? obj.k : [];
  obj.n = String(obj.n || 'Arkadaş').slice(0, 24);
  return obj;
}

/* -------------------------- karşılaştırma -------------------------- */
function blendWeights(pairs) {
  const m = new Map();
  (pairs || []).forEach(x => {
    if (!x || !x[0]) return;
    m.set(String(x[0]), +x[1] || 1);
  });
  return m;
}
/* Ağırlıklı Dice: 2·Σmin / (ΣA + ΣB) — hem benzerliği hem ortak öğeleri verir */
function blendOverlap(aPairs, bPairs) {
  const a = blendWeights(aPairs), b = blendWeights(bPairs);
  let sa = 0, sb = 0, sm = 0;
  const shared = [];
  a.forEach((v, k) => {
    sa += v;
    if (b.has(k)) { const m = Math.min(v, b.get(k)); sm += m; shared.push([k, m]); }
  });
  b.forEach(v => { sb += v; });
  return { dice: (sa && sb) ? (2 * sm) / (sa + sb) : 0, shared: shared.sort((x, y) => y[1] - x[1]) };
}

function blendTrack(row) {
  const key = String((row && row[0]) || '');
  const t = {
    key: key,
    title: (row && row[1]) || 'Bilinmeyen parça',
    artist: (row && row[2]) || '',
    duration: +((row && row[3]) || 0)
  };
  if (key.indexOf('yt:') === 0) {
    t.source = 'youtube';
    t.videoId = key.slice(3);
    t.thumb = `https://i.ytimg.com/vi/${t.videoId}/mqdefault.jpg`;
  } else {
    t.source = 'local';
  }
  return t;
}

/* A → B → A → B dizilimi; iki tarafta da olan parça “İkiniz” etiketi alır */
function blendMix(mine, theirs) {
  const A = mine.t.slice(), B = theirs.t.slice();
  const ak = new Set(A.map(x => x[0])), bk = new Set(B.map(x => x[0]));
  const out = [], seen = new Set();
  const add = (row, by) => {
    if (!row || !row[0] || seen.has(row[0]) || out.length >= BLEND_MAX_MIX) return;
    seen.add(row[0]);
    out.push({ row: row, by: by });
  };
  const n = Math.max(A.length, B.length);
  for (let i = 0; i < n && out.length < BLEND_MAX_MIX; i++) {
    if (A[i]) add(A[i], bk.has(A[i][0]) ? 'both' : 'a');
    if (B[i]) add(B[i], ak.has(B[i][0]) ? 'both' : 'b');
  }
  return out;
}

function blendCompare(mine, theirs) {
  const ta = new Map(mine.t.map(x => [x[0], x]));
  const tb = new Map(theirs.t.map(x => [x[0], x]));
  const sharedTracks = [];
  ta.forEach((row, k) => { if (tb.has(k)) sharedTracks.push(k); });
  const trackDice = (ta.size + tb.size) ? (2 * sharedTracks.length) / (ta.size + tb.size) : 0;
  const art = blendOverlap(mine.a, theirs.a);
  const gen = blendOverlap(mine.g, theirs.g);
  const kw = blendOverlap(mine.k, theirs.k);
  const raw = 0.42 * art.dice + 0.25 * gen.dice + 0.18 * trackDice + 0.15 * kw.dice;
  const score = Math.max(0, Math.min(100, Math.round(6 + 94 * raw)));
  return {
    score: score,
    mineName: mine.n,
    theirName: theirs.n,
    mine: mine,
    theirs: theirs,
    sharedTracks: sharedTracks.length,
    sharedArtists: art.shared,
    sharedGenres: gen.shared.slice(0, 4).map(x => x[0]),
    mix: blendMix(mine, theirs)
  };
}

/* ----------------------------- arayüz ----------------------------- */
function blendCopy(text) {
  const done = () => toast('Blend davet kodu kopyalandı');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => blendCopyFallback(text, done));
  } else blendCopyFallback(text, done);
}
function blendCopyFallback(text, done) {
  const inp = $('#blend-my-code');
  if (!inp) return;
  inp.removeAttribute('readonly');
  inp.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) {}
  inp.setAttribute('readonly', 'readonly');
  window.getSelection().removeAllRanges();
  if (ok) done(); else toast('Kopyalanamadı — kodu elle seçebilirsin', 'err');
}

function blendWhoLabel(by, res) {
  return by === 'both' ? 'İkiniz' : (by === 'a' ? res.mineName : res.theirName);
}

function renderBlendResult(res) {
  const box = $('#blend-result');
  if (!box) return;
  box.hidden = false;
  const pct = $('#blend-score');
  if (pct) pct.textContent = res.score + '%';
  const ring = $('#blend-ring');
  if (ring) ring.style.setProperty('--pct', res.score);
  const head = $('#blend-headline');
  if (head) head.textContent = `Müzik zevkiniz %${res.score} uyumlu`;
  const shared = $('#blend-shared');
  if (shared) {
    shared.textContent = `${res.sharedTracks} ortak parça · ${res.sharedArtists.length} ortak sanatçı` +
      (res.sharedGenres.length ? ` · ${res.sharedGenres.join(', ')}` : '');
  }
  const badges = $('#blend-badges');
  if (badges) {
    badges.innerHTML = res.sharedArtists.slice(0, 5)
      .map(a => `<span class="blend-badge"><i data-lucide="music-2"></i>${esc(a[0])}</span>`).join('')
      || '<span class="muted">Ortak sanatçı bulunamadı — yine de listeler karıştı</span>';
  }
  const meta = $('#blend-list-meta');
  if (meta) meta.textContent = `${res.mix.length} parça · ${res.mineName} + ${res.theirName}`;
  const list = $('#blend-tracks');
  if (list) {
    list.innerHTML = res.mix.map((m, i) => {
      const t = blendTrack(m.row);
      const who = blendWhoLabel(m.by, res);
      return `<button type="button" class="blend-track" data-blend-track="${i}">
        <span class="blend-av ${m.by}" aria-hidden="true">${esc(who.charAt(0).toLocaleUpperCase('tr-TR'))}</span>
        <span class="blend-track-main"><b>${esc(t.title)}</b><span>${esc(t.artist || '—')}</span></span>
        <span class="blend-who ${m.by}">${esc(who)}</span>
      </button>`;
    }).join('');
  }
  icons();
}

async function openBlend() {
  if (!$('#blend-modal')) return;
  blendMine = blendProfile();
  blendTheir = null;
  blendRes = null;
  const result = $('#blend-result');
  if (result) result.hidden = true;
  const meta = $('#blend-my-meta');
  if (meta) meta.textContent = `${blendMine.t.length} parça · ${blendMine.a.length} sanatçı`;
  const status = $('#blend-status');
  const their = $('#blend-their-code');
  if (their) their.value = '';
  const mineInp = $('#blend-my-code');
  if (mineInp) mineInp.value = 'hazırlanıyor…';
  openModal('blend-modal');
  blendCodeStr = await blendCode(blendMine);
  if (mineInp) mineInp.value = blendCodeStr;
  if (status) {
    status.textContent = blendMine.t.length
      ? 'Kod iki cihazda da çalışır; internet ya da hesap gerekmez.'
      : 'Önce birkaç parça beğen ya da çal — kod boş kalmasın.';
  }
}

async function blendGo() {
  const inp = $('#blend-their-code');
  const status = $('#blend-status');
  const code = inp ? inp.value.trim() : '';
  if (!code) { if (status) status.textContent = 'Arkadaşının kodunu yapıştır.'; return; }
  if (!blendMine || !blendMine.t.length) {
    blendMine = blendProfile();
    if (!blendMine.t.length) {
      toast('Blend için önce birkaç parça beğen ya da çal', 'err');
      return;
    }
  }
  try {
    blendTheir = await blendRead(code);
  } catch (e) {
    if (status) status.textContent = e.message || 'Kod okunamadı';
    toast(e.message || 'Kod okunamadı', 'err');
    return;
  }
  blendRes = blendCompare(blendMine, blendTheir);
  renderBlendResult(blendRes);
  if (status) status.textContent = `Kod çözüldü · ${blendTheir.n} · ${blendTheir.t.length} parça, ${blendTheir.a.length} sanatçı`;
  if (inp) inp.blur();
  const box = $('#blend-result');
  if (box) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function blendPlaylistTracks() {
  return (blendRes ? blendRes.mix : []).map(m => blendTrack(m.row)).filter(t => t && t.key);
}

function blendPlayAll() {
  const tracks = blendPlaylistTracks();
  if (!tracks.length) { toast('Blend listesi boş', 'err'); return; }
  playTrack(tracks[0], tracks.slice());
  toast(`Blend listesi oynatılıyor · ${tracks.length} parça`);
}

function blendSave() {
  if (!blendRes) return;
  const tracks = blendPlaylistTracks();
  if (!tracks.length) { toast('Blend listesi boş', 'err'); return; }
  const name = `Blend · ${blendRes.mineName} × ${blendRes.theirName}`.slice(0, 60);
  const p = createPlaylist(name);
  p.items = tracks.map(t => cleanTrack(t));
  savePlaylists();
  renderPlaylists();
  closeModal('blend-modal');
  toast(`“${p.name}” listelerine kaydedildi · ${p.items.length} parça`);
}

function blendPlayAt(i) {
  const tracks = blendPlaylistTracks();
  const t = tracks[i];
  if (!t) return;
  playTrack(t, tracks.slice());
  toast(`“${t.title}” çalınıyor`);
}

function bindBlend() {
  const open = $('#btn-blend');
  if (open) open.addEventListener('click', openBlend);
  const copy = $('#blend-copy');
  if (copy) copy.addEventListener('click', () => {
    if (!blendCodeStr) { toast('Kod henüz hazır değil', 'err'); return; }
    blendCopy(blendCodeStr);
  });
  const go = $('#blend-go');
  if (go) go.addEventListener('click', blendGo);
  const inp = $('#blend-their-code');
  if (inp) inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); blendGo(); } });
  const save = $('#blend-save');
  if (save) save.addEventListener('click', blendSave);
  const play = $('#blend-play');
  if (play) play.addEventListener('click', blendPlayAll);
  const list = $('#blend-tracks');
  if (list) list.addEventListener('click', e => {
    const row = e.target.closest('[data-blend-track]');
    if (row) blendPlayAt(+row.dataset.blendTrack);
  });
}
