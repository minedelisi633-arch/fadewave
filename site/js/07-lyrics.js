/* FadeWave — 07-lyrics.js
   şarkı sözleri sağlayıcıları, senkron, tam ekran sözler
   app.js'ten bölündü; dosya sırası index.html'deki script sırasıdır (paylaşılan global kapsam). */

/* --------------------------- 10. Şarkı sözleri -------------------------- */
const lyrics = { lines: [], plain: '', active: -1, req: 0, cache: new Map(), userToggled: false, provider: 'auto', follow: true, offset: 0, offKey: '' };
const LY_SOURCES = ['auto', 'lrclib', 'netease', 'megalobiz', 'ytcc'];
const NETEASE_API = 'https://netease-cloud-music-api-delta.vercel.app';
const MEGALOBIZ_API = 'https://api.megalobiz.com/api/public/v1';   // resmi ücretsiz LRC API (anahtarsız)
const srcLabel = p => p === 'netease' ? 'netease.com' : p === 'lrclib' ? 'lrclib.net' : p === 'megalobiz' ? 'megalobiz.com' : p === 'ytcc' ? 'YouTube CC' : (p || 'lrclib.net');

function setLyProvider(v) {
  lyrics.provider = LY_SOURCES.includes(v) ? v : 'auto';
  store.set('lyProvider', lyrics.provider);
  syncLyProviderUi();
}
/* Kaynak çipleri iki yerde: yan panel (#lyrics-src) ve tam ekran söz
   paneli (#fp-lyr-src). İkisi tek noktadan senkronlanır. */
function syncLyProviderUi() {
  const p = lyrics.provider || 'auto';
  $$('#lyrics-src button').forEach(b => b.classList.toggle('is-active', b.dataset.src === p));
  $$('#fp-lyr-src button').forEach(b => b.classList.toggle('is-active', b.dataset.lsrc === p));
}
/* önbelleği anahtar bazlı temizle (farklı kaynak farklı önbellek anahtarı kullanır) */
function clearLyricsCache(key) {
  if (!key) { lyrics.cache.clear(); return; }
  for (const k of Array.from(lyrics.cache.keys())) {
    if (k === key || k.startsWith(key + '#')) lyrics.cache.delete(k);
  }
}

function parseLRC(text) {
  const out = [];
  String(text || '').split(/\r?\n/).forEach(raw => {
    const tags = raw.match(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g);
    if (!tags) return;
    const body = raw.replace(/\[[^\]]*\]/g, '').trim();
    tags.forEach(tag => {
      const m = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/.exec(tag);
      if (!m) return;
      const t = (+m[1]) * 60 + (+m[2]) + (m[3] ? +('0.' + m[3]) : 0);
      out.push({ t, text: body });
    });
  });
  return out.sort((a, b) => a.t - b.t);
}

/* Noktalama sözcükleri birleştirmesin: "don't" → "don t", "lo-fi" → "lo fi"
   (eskiden "lofi" oluyordu ve aday adıyla eşleşmiyordu). */
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9çğıöşü]+/gi, ' ').replace(/\s+/g, ' ').trim();

/* Söz aramada kullanılacak temiz başlık/sanatçı. Yerel dosyalar ve eski
   kayıtlar için sorgu ANINDA da temizlenir (başlık hâlâ gürültülü olabilir). */
const LYR_ARTIST_UNKNOWN = /^(bilinmeyen sanatçı|bilinmeyen|unknown(?: artist)?|various artists)$/i;
function lyricsLookup(track) {
  track = track || {};
  const title = cleanTitle(track.title) || String(track.title || '').trim();
  let artist = cleanTitle(track.artist) || String(track.artist || '').trim();
  artist = String(artist).replace(/\s*-\s*Topic$/i, '').trim();
  if (!artist || LYR_ARTIST_UNKNOWN.test(artist)) artist = '';
  /* sanatçı başlığın başında kalmışsa ayır (“The Kid LAROI SAME THING”) */
  const title2 = artist ? (stripArtistPrefix(title, artist) || title) : title;
  return { title: title2, artist, duration: +track.duration || 0 };
}

const SIM_STOP = new Set(['the', 'a', 'an', 'and', 'of', 'in', 'to', 'feat', 'ft', 'with', 've']);
function tokenSet(s) {
  const out = new Set();
  norm(s).split(' ').forEach(w => { if (w && w.length > 1 && !SIM_STOP.has(w)) out.add(w); });
  return out;
}
/* 0..1 sözcük örtüşmesi: "comfort song 4 u" ↔ "comfort song 4 u (live)" → 1,
   "comfort song" ↔ "comfort song 4 u" → 0.67, alakasız adlar → 0 */
function simScore(a, b) {
  const A = tokenSet(a), B = tokenSet(b);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  A.forEach(w => { if (B.has(w)) hit++; });
  return hit / Math.max(A.size, B.size);
}

/* Aday bu parçaya yeterince yakın mı? Değilse ilk sonucu zorla göstermeyiz. */
function candidateFits(c, q) {
  const a = norm(c.trackName), b = norm(q.title);
  if (!a || !b) return true;
  const ts = simScore(a, b);
  if (a === b || a.includes(b) || b.includes(a)) return true;
  if (ts < 0.34 && a.slice(0, 8) !== b.slice(0, 8)) return false;
  const x = norm(c.artistName), y = norm(q.artist);
  if (x && y && ts < 0.7 && simScore(x, y) === 0 && !x.includes(y) && !y.includes(x)) return false;
  return true;
}

function scoreCandidate(c, q) {
  let s = 0;
  const a = norm(c.trackName), b = norm(q.title);
  if (a && b) {
    const ts = simScore(a, b);
    if (a === b) s += 55;
    else if (ts >= 0.8) s += 44;
    else if (a.includes(b) || b.includes(a)) s += 34;
    else s += Math.round(ts * 30);
  }
  const x = norm(c.artistName), y = norm(q.artist);
  if (x && y) {
    if (x === y) s += 40;
    else if (x.includes(y) || y.includes(x)) s += 26;
    else { const as = simScore(x, y); s += as >= 0.5 ? 14 : as > 0 ? 5 : -12; }
  }
  if (c.duration && q.duration) {
    const d = Math.abs(c.duration - q.duration);
    if (d <= 2) s += 40; else if (d <= 5) s += 22; else if (d <= 10) s += 6; else if (d <= 25) s -= 10; else s -= 30;
  }
  if (!c.syncedLyrics) s -= 8;
  return s;
}
/* Aday listesinden en iyi eşleşme; hiçbiri yakın değilse null */
function pickCandidate(list, q, minScore = 30) {
  let best = null, bestScore = minScore;
  (Array.isArray(list) ? list : []).forEach(c => {
    if (!candidateFits(c, q)) return;
    const s = scoreCandidate(c, q);
    if (s > bestScore) { bestScore = s; best = c; }
  });
  return best;
}

async function lrclibSearch(url) {
  try { const r = await fetch(url); return r.ok ? await r.json() : []; } catch (e) { return []; }
}

/* Temizlenmiş başlık/sanatçıyla arar; sonuç yoksa sorgu daraltılır:
   "sanatçı + şarkı" → "şarkı" (sanatçısı bilinmeyen yerel dosyalar için). */
async function fetchLyricsLRCLIB(track) {
  const q = lyricsLookup(track);
  if (!q.title) return null;
  const p = new URLSearchParams();
  if (q.artist) p.set('artist_name', q.artist);
  p.set('track_name', q.title);
  const urls = ['https://lrclib.net/api/search?' + p.toString()];
  if (q.artist) urls.push('https://lrclib.net/api/search?q=' + encodeURIComponent(q.artist + ' ' + q.title));
  urls.push('https://lrclib.net/api/search?track_name=' + encodeURIComponent(q.title));
  let best = null;
  for (const url of urls) {
    best = pickCandidate(await lrclibSearch(url), q);   // yakın aday yoksa hiç göstermeyiz
    if (best) break;
  }
  if (!best) return null;
  const res = { synced: best.syncedLyrics || '', plain: best.plainLyrics || '', by: `${best.artistName} – ${best.trackName}`, provider: 'lrclib' };
  return (res.synced || res.plain) ? res : null;
}

/* --- İkinci sağlayıcı: Netease Cloud Music (search + lyric) --- */
async function fetchJson(url, ms = 9000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch (e) { return null; }
  finally { clearTimeout(timer); }
}

/* Netease gibi kaynaklar LRC'ye kredi/başlık satırları serpiştirir
   (ör. "作词 : sanatçı", "şarkı adı - sanatçı") — bunları sözün içinden ayıkla */
function stripMetaLines(synced, track) {
  if (!synced) return synced;
  const t = norm(track && track.title), a = norm(track && track.artist);
  const credit = /^\s*(作词|作曲|编曲|出品|发行|监制|制作|制作人|混音|母带|写词|配唱|和声|题词|Lyrics|Composed|Produced|Written|Remixed?)\s*(by)?\s*[:：]/i;
  return synced.split(/\r?\n/).filter(line => {
    const m = /\[[^\]]*\]\s*(.*)$/.exec(line);
    if (!m) return true;                       // zaman damgasız satırı olduğu gibi bırak
    const txt = (m[1] || '').trim();
    if (!txt) return true;
    if (credit.test(txt)) return false;        // kredi satırı
    const n = norm(txt);
    if (!n) return true;
    if (t && n === t) return false;            // şarkı adının tekrarı
    if (a && n === a) return false;            // sanatçı adının tekrarı
    if (t && a && (n === t + ' ' + a || n === a + ' ' + t)) return false;  // "ad - sanatçı"
    return true;
  }).join('\n');
}

async function fetchLyricsNetease(track) {
  const q = lyricsLookup(track);
  if (!q.title) return null;
  const who = q.artist ? `${q.artist} ${q.title}` : q.title;
  const s = await fetchJson(`${NETEASE_API}/search?keywords=${encodeURIComponent(who)}&limit=6`);
  const songs = (s && s.result && s.result.songs) || [];
  if (!songs.length) return null;
  let best = null, bestScore = 30;
  songs.forEach(g => {
    const cand = {
      trackName: g.name || '',
      artistName: (g.artists || []).map(a => a.name).join(', '),
      duration: Math.round((g.duration || 0) / 1000),
      syncedLyrics: ''   // arama sonucunda söz içerik yok; skor yalnızca eşleşmeye bakar
    };
    if (!candidateFits(cand, q)) return;
    const sc = scoreCandidate(cand, q);
    if (sc > bestScore) { bestScore = sc; best = g; }
  });
  if (!best) return null;
  const ly = await fetchJson(`${NETEASE_API}/lyric?id=${best.id}&lv=1&kv=1&tv=-1`);
  const synced = (ly && ly.lrc && ly.lrc.lyric) || '';
  if (!synced || !synced.trim()) return null;
  const artistName = (best.artists || []).map(a => a.name).join(', ');
  return { synced: stripMetaLines(synced, q), plain: '', by: `${artistName} – ${best.name}`, provider: 'netease' };
}

/* --- Üçüncü sağlayıcı: Megalobiz (resmi ücretsiz senkron LRC API) --- */
async function fetchLyricsMegalobiz(track) {
  const q = lyricsLookup(track);
  if (!q.title) return null;
  const p = new URLSearchParams();
  p.set('title', q.title);
  if (q.artist) p.set('artist', q.artist);
  if (q.duration > 0) p.set('duration', Math.round(q.duration));   // süreyi vermek doğru sayfayı seçer
  p.set('limit', '5');
  const s = await fetchJson(`${MEGALOBIZ_API}/search?` + p.toString(), 9000);
  const list = (s && s.results) || [];
  if (!list.length) return null;
  /* API'nin kendi skoru tek başına yetmez: başlık benzemiyorsa ilk sonucu
     göstermeyiz, yakın adayı seçeriz. */
  let best = null, bestScore = 30;
  list.forEach(r => {
    const cand = { trackName: r.title || r.song || '', artistName: r.artist || '', duration: +r.duration || 0, syncedLyrics: '' };
    if (!candidateFits(cand, q)) return;
    const sc = scoreCandidate(cand, q) + Math.min(10, (+r.score || 0) / 10);
    if (sc > bestScore) { bestScore = sc; best = r; }
  });
  if (!best) return null;

  const sheet = await fetchJson(`${MEGALOBIZ_API}/lrc/${best.id}`, 9000);
  if (!sheet) return null;
  let synced = sheet.lrc || '';
  if (!synced && Array.isArray(sheet.lines)) {       // lrc metni yoksa satırlardan kur
    synced = sheet.lines.map(l => {
      const ms = Math.max(0, l.time_ms || 0);
      const m = Math.floor(ms / 60000), sec = Math.floor((ms % 60000) / 1000), cs = Math.floor((ms % 1000) / 10);
      return `[${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}]${l.text || ''}`;
    }).join('\n');
  }
  if (!synced || !synced.trim()) return null;
  synced = stripMetaLines(synced, q);                // [ti:]/[ar:] ve başlık tekrarlarını temizle
  const sTitle = sheet.title || best.title || '', sArtist = sheet.artist || best.artist || '';
  const by = sTitle && sArtist && sTitle.toLowerCase().includes(sArtist.toLowerCase()) ? sTitle
    : [sArtist, sTitle].filter(Boolean).join(' – ');
  return { synced, plain: '', by, provider: 'megalobiz' };
}

/* --- Dördüncü sağlayıcı: YouTube CC (kapalı altyazı / transkript) ----------
   Zincirin son çaresi: LRCLIB → Netease → Megalobiz bulunamazsa videonun
   kendi altyazı (CC) zaman damgaları söz olarak kullanılır. YouTube bu
   içeriği doğrudan tarayıcıya açmadığı için üç yol sırayla denenir
   (hepsi CORS dostu, anahtar istemez):
     A) Invidious topluluk örnekleri → ?lang= ile doğrudan WebVTT
     B) Piped örnekleri → subtitles dizisi → altyazı içeriği
     C) Kapsayıcı sayfa geçidi → captionTracks → imzalı timedtext (son çare)
   Hiçbiri dönmezse panel nazikçe "söz bulunamadı" durumunu gösterir. */
const CC_INVIDIOUS = [
  'yt.chocolatemoo53.com', 'inv.nadeko.net', 'invidious.nerdvpn.de', 'yewtu.be',
  'iv.ggtyler.dev', 'invidious.site', 'invidious.privacyredirect.com', 'yt.artemislena.eu'
];
const CC_PIPED = ['https://api.piped.private.coffee', 'https://pipedapi.adminforge.de', 'https://pipedapi.reallyaweso.me'];

async function fetchText(url, ms = 9000, headers) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: headers || undefined });
    if (!r.ok) return null;
    return await r.text();
  } catch (e) { return null; }
  finally { clearTimeout(timer); }
}

/* Altyazı izlerini keşfet: anahtar varsa Data API, yoksa varsayılan diller.
   Dönüş: tercih sırasına göre benzersiz dil kodları (en fazla 4). */
async function ccLangs(track) {
  const trFirst = /[çğıöşüİĞÜŞÖÇ]/i.test(`${track.title || ''} ${track.artist || ''}`);
  const base = trFirst ? ['tr', 'en'] : ['en', 'tr'];
  const key = getKey();
  if (!key) return base;
  const j = await fetchJson(`https://www.googleapis.com/youtube/v3/captions?part=snippet&videoId=${encodeURIComponent(track.videoId)}&key=${encodeURIComponent(key)}`, 8000);
  const items = (j && j.items) || [];
  if (!items.length) return base;
  const std = [], auto = [];
  items.forEach(it => {
    const c = (it && it.snippet) || {};
    const code = String(c.languageCode || '').slice(0, 2).toLowerCase();
    if (!code) return;
    (c.trackKind === 'standard' ? std : auto).push(code);
  });
  const out = base.slice();
  std.concat(auto).forEach(c => { if (c && !out.includes(c) && out.length < 4) out.push(c); });
  return out;
}

/* Kapalı sayfa (CORS geçidi) içindeki captionTracks dizisini güvenle ayıkla:
   köşeli parantezlerde string/kaçış dengeyi korunur. */
function ytCaptionTracks(html) {
  const mark = '"captionTracks":';
  const i = String(html || '').indexOf(mark);
  if (i < 0) return [];
  const start = i + mark.length;
  if (html[start] !== '[') return [];
  let depth = 0, inStr = false, esc = false;
  for (let j = start; j < html.length; j++) {
    const c = html[j];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') { inStr = true; continue; }
    if (c === '[') depth++;
    else if (c === ']') {
      depth--;
      if (!depth) { try { return JSON.parse(html.slice(start, j + 1)); } catch (e) { return []; } }
    }
  }
  return [];
}

function pickCaptionTrack(tracks, langs) {
  const rank = t => {
    const code = String((t && t.languageCode) || '').toLowerCase();
    const i = langs.indexOf(code.slice(0, 2));
    return (i < 0 ? 50 : i) + ((t && t.kind === 'asr') ? 10 : 0);  // manuel iz önce
  };
  return (tracks || []).slice().sort((a, b) => rank(a) - rank(b))[0] || null;
}

/* --- zaman biçimi yardımcıları --- */
const ccPad = (n, w = 2) => String(Math.max(0, Math.floor(n))).padStart(w, '0');
function ccTime(token) {
  const s = String(token || '').trim();
  let m = /^(\d{1,3}:)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/.exec(s);
  if (m) {
    const frac = m[4].length === 2 ? +('0.' + m[4]) : m[4].length === 1 ? +(m[4] / 10) : +('0.' + m[4]);
    return (m[1] ? +m[1].replace(':', '') * 60 : 0) + (+m[2]) * 60 + (+m[3]) + frac;
  }
  m = /^(\d+(?:\.\d+)?)s?$/.exec(s);
  if (m) return +m[1];
  m = /^(\d{1,3}:)?(\d{1,2}):(\d{2})$/.exec(s);
  if (m) return (m[1] ? +m[1].replace(':', '') * 60 : 0) + (+m[2]) * 60 + (+m[3]);
  return NaN;
}

/* --- HTML varlık çözümü -------------------------------------------------
   YouTube altyazıları (VTT/json3/XML) metni HTML varlığı olarak taşıyabiliyor:
   "&gt;&gt;&gt;", "&amp;", "&quot;", "&#39;", "&#x27;". Bunlar çözülmezse
   panelde düz metin olarak görünür. Çözüm YALNIZ CC ayrıştırıcılarında
   yapılır — LRCLIB / Netease / Megalobiz içeriği olduğu gibi kalır.
   İki geçiş: YouTube bazı yerlerde çift kodluyor ("&amp;gt;") ve tek geçişte
   geriye "&gt;" kalıyor. Tanınmayan varlık olduğu gibi bırakılır. */
const CC_ENTS = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  hellip: '…', mdash: '—', ndash: '–', minus: '−',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»',
  bull: '•', middot: '·', dagger: '†', permil: '‰', prime: '′', Prime: '″',
  deg: '°', times: '×', divide: '÷', plusmn: '±', frac12: '½',
  copy: '©', reg: '®', trade: '™', sect: '§', para: '¶', euro: '€', pound: '£', yen: '¥',
  acute: '´', cedil: '¸', uml: '¨', szlig: 'ß', ntilde: 'ñ', ccedil: 'ç', Ccedil: 'Ç',
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', aelig: 'æ',
  egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë', igrave: 'ì', iacute: 'í', icirc: 'î', iuml: 'ï',
  ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ', ouml: 'ö', oslash: 'ø', ugrave: 'ù', uacute: 'ú',
  ucirc: 'û', uuml: 'ü', yacute: 'ý', yuml: 'ÿ',
  Agrave: 'À', Aacute: 'Á', Acirc: 'Â', Atilde: 'Ã', Auml: 'Ä', Aring: 'Å', AElig: 'Æ',
  Egrave: 'È', Eacute: 'É', Ecirc: 'Ê', Euml: 'Ë', Igrave: 'Ì', Iacute: 'Í', Icirc: 'Î', Iuml: 'Ï',
  Ograve: 'Ò', Oacute: 'Ó', Ocirc: 'Ô', Otilde: 'Õ', Ouml: 'Ö', Oslash: 'Ø', Ugrave: 'Ù', Uacute: 'Ú',
  Ucirc: 'Û', Uuml: 'Ü', Yacute: 'Ý', yuml: 'ÿ',
  lsquor: '‚', sbquo: '‚', bdquo: '„', thinsp: ' ', ensp: ' ', emsp: ' ',
  larr: '←', rarr: '→', uarr: '↑', darr: '↓', harr: '↔',
  ldquor: '„', rdquor: '”', mapsto: '↦', infin: '∞', ne: '≠', le: '≤', ge: '≥'
};
const CC_ENT_RE = /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z][a-zA-Z0-9]{1,31}));/g;
function ccDecode(s, passes = 2) {
  let out = String(s == null ? '' : s);
  for (let p = 0; p < passes; p++) {
    if (out.indexOf('&') < 0) break;
    const next = out.replace(CC_ENT_RE, (m, dec, hex, name) => {
      if (dec) { const cp = +dec; return cp > 0 && cp < 0x110000 ? String.fromCodePoint(cp) : m; }
      if (hex) { const cp = parseInt(hex, 16); return cp > 0 && cp < 0x110000 ? String.fromCodePoint(cp) : m; }
      const v = CC_ENTS[name];
      return v == null ? m : v;
    });
    if (next === out) break;            // çözülecek bir şey kalmadı
    out = next;
  }
  return out.replace(/\u00a0/g, ' ');
}

function parseVtt(text) {
  const rows = [];
  String(text || '').replace(/^\uFEFF/, '').split(/\r?\n\r?\n/).forEach(block => {
    const lines = block.split(/\r?\n/);
    const idx = lines.findIndex(l => l.indexOf('-->') >= 0);
    if (idx < 0) return;
    const arrow = lines[idx];
    const m = /(\S+)\s*-->\s*(\S+)/.exec(arrow);
    if (!m) return;
    const t = ccTime(m[1].replace(',', '.'));
    if (!isFinite(t)) return;
    /* VTT: önce etiketler (<c>, <i>, <00:00:01.000>) atılır, sonra HTML
       varlıkları çözülür ("&gt;&gt;&gt;" → ">>>"). */
    const body = ccDecode(lines.slice(idx + 1).join(' ').replace(/<[^>]+>/g, ' '), 2)
      .replace(/\s+/g, ' ').trim();
    if (body) rows.push({ t, text: body });
  });
  return rows;
}

function parseJson3(text) {
  let d = null;
  try { d = JSON.parse(String(text)); } catch (e) { return []; }
  const rows = [];
  ((d && d.events) || []).forEach(e => {
    if (!e || !e.segs || !e.segs.length) return;
    const txt = ccDecode(e.segs.map(s => (s && s.utf8) || '').join(''), 2);
    const t = (+e.tStartMs || 0) / 1000;
    if (txt.trim() && isFinite(t)) rows.push({ t, text: txt });
  });
  return rows;
}

function parseXmlCaptions(text) {
  const rows = [];
  const decode = s => ccDecode(s, 2);           // &gt; &amp; &quot; + sayısal varlıklar
  const re1 = /<text\b[^>]*\bstart="([^"]+)"[^>]*>([\s\S]*?)<\/text>/g;
  let m;
  while ((m = re1.exec(String(text)))) {
    const t = ccTime(m[1]);
    const body = decode(m[2]).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (isFinite(t) && body) rows.push({ t, text: body });
  }
  if (rows.length) return rows;
  const re2 = /<p\b[^>]*\bbegin="([^"]+)"[^>]*>([\s\S]*?)<\/p>/g;
  while ((m = re2.exec(String(text)))) {
    const t = ccTime(m[1]);
    const body = decode(m[2]).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (isFinite(t) && body) rows.push({ t, text: body });
  }
  return rows;
}

/* Biçim koklayıcı: json3 / VTT / eski XML / TTML → ortak satır listesi */
function parseCaptions(text) {
  const s = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!s) return [];
  if (s[0] === '{') return parseJson3(s);
  if (s.indexOf('-->') >= 0) return parseVtt(s);
  if (/<text\b[^>]*\bstart=/.test(s) || /<p\b[^>]*\bbegin=/.test(s)) return parseXmlCaptions(s);
  return [];
}

/* YouTube CC'de `&gt;` çözüldükten sonra kalan sahne/müzik işaretleri:
   ">> Dergahın içi", "Allahu Ekber! >>", "> > Dergahın içi", tek başına ">>>".
   Yalnız satırın BAŞINDA ve SONUNDA duran `>` dizileri (aralarında boşluk
   olabilir) kırpılır; cümle içindeki `>` karakterine dokunulmaz. Satır
   tümüyle işaretlerden oluşuyorsa boş döner ve satır tamamen düşer. */
function stripCcArrows(s) {
  let out = String(s || '').replace(/\s+/g, ' ').trim();
  out = out.replace(/^(?:>\s*)+/, '').replace(/(?:\s*>)+$/, '').trim();
  return out;
}

/* Satırları LRC'ye çevir: tekrarları ve ASR'nin yuvarlanan pencerelerini ayıkla */
function capToLrc(rows) {
  const lines = [];
  const drop = /^(\[)?(music|musique|música|applause|laughter|crowd|silence|♪|♫|>+)[\])]?$/i;
  (rows || []).forEach(r => {
    /* son güvenlik ağı: ayrıştırıcıya girmiş her satır varlıklardan arınsın,
       ardından >> / >>> kalıntıları kırpılsın */
    const txt = stripCcArrows(ccDecode(r.text, 2));
    if (!txt || !isFinite(r.t) || r.t < 0) return;
    if (drop.test(txt)) return;
    const prev = lines[lines.length - 1];
    if (prev) {
      if (prev.text === txt) return;                                  // aynı satır tekrarı
      if (txt.indexOf(prev.text) === 0) { prev.text = txt; return; }   // yuvarlanan pencere: genişlet
      if (prev.text.indexOf(txt) === 0) return;                       // kısaltılmış kopya
    }
    lines.push({ t: r.t, text: txt });
  });
  if (lines.length < 3) return '';                                   // anlamlı değilse kullanma
  return lines.map(l => {
    const cs = Math.floor((l.t - Math.floor(l.t)) * 100);
    return `[${ccPad(Math.floor(l.t / 60))}:${ccPad(Math.floor(l.t % 60))}.${ccPad(cs)}]${l.text}`;
  }).join('\n');
}

/* CC satırlarından sonuç: 3+ satır varsa senkron LRC, yoksa düz metin.
   Kısa altyazılar da (varlıkları çözülmüş biçimde) gösterilebilsin. */
function ccResult(rows, by) {
  if (!rows || !rows.length) return null;
  const synced = capToLrc(rows);
  if (synced) return { synced, plain: '', by, provider: 'ytcc' };
  const plain = rows.map(r => stripCcArrows(ccDecode(r.text, 2)))
    .filter(Boolean).join('\n');
  return plain ? { synced: '', plain, by: `${by} · düz metin`, provider: 'ytcc' } : null;
}

/* Ana deneme: dört yolu da kapatıp hiçbiri tutmazsa null */
async function fetchLyricsYoutubeCC(track) {
  const vid = track.videoId;
  if (!vid || !/^[\w-]{6,20}$/.test(vid) || !navigator.onLine) return null;
  const langs = await ccLangs(track).catch(() => ['en', 'tr']);

  /* A) Invidious örnekleri — liste gerekmeden ?lang= ile doğrudan WebVTT */
  for (let round = 0; round < Math.min(2, langs.length); round++) {
    const lang = langs[round];
    const hits = await Promise.all(CC_INVIDIOUS.map(host =>
      fetchText(`https://${host}/api/v1/captions/${vid}?lang=${encodeURIComponent(lang)}`, 7000)
        .then(txt => (txt && txt.indexOf('-->') >= 0 ? parseCaptions(txt) : null))
          .catch(() => null)));
    const rows = hits.find(r => r && r.length);
    const hit = rows ? ccResult(rows, `YouTube CC · ${lang}`) : null;
    if (hit && hit.synced) return hit;
  }

  /* B) Piped örnekleri — subtitles dizisindeki altyazı adresleri */
  const subs = await Promise.all(CC_PIPED.map(base =>
    fetchJson(`${base}/streams/${vid}`, 9000)
      .then(d => {
        const list = (d && d.subtitles) || [];
        if (!list.length) return null;
        const pick = list.find(s => langs.indexOf(String((s && s.code) || '').slice(0, 2)) >= 0) || list[0];
        return pick && pick.url ? fetchText(pick.url, 9000) : null;
      }).catch(() => null)));
  for (const body of subs) {
    const hit = ccResult(body ? parseCaptions(body) : [], 'YouTube CC · Piped');
    if (hit && hit.synced) return hit;
  }

  /* C) Son çare: kapsayıcı sayfa geçidinden captionTracks → imzalı timedtext */
  const watch = await fetchText('https://r.jina.ai/https://www.youtube.com/watch?v=' + vid, 13000, { 'x-respond-with': 'html' });
  const tracks = watch ? ytCaptionTracks(watch) : [];
  const best = pickCaptionTrack(tracks, langs);
  if (best && best.baseUrl) {
    const body = await fetchText(best.baseUrl + '&fmt=json3', 9000);
    const hit = ccResult(body ? parseCaptions(body) : [], `YouTube CC · ${best.languageCode || ''}`);
    if (hit && hit.synced) return hit;
  }
  return null;
}

/* --- Koordinatör: Otomatik modda önce LRCLIB, senkronize yoksa Netease --- */
/* Aynı (parça + kaynak) için eşzamanlı istekleri tekilleştirir —
   aksi halde birkaç loadLyrics çağrısı aynı sorguyu art arda atar (API 429) */
const lyricsInflight = new Map();

async function fetchLyrics(track, provider) {
  const mode = LY_SOURCES.includes(provider) ? provider : lyrics.provider;
  const cacheKey = track.key + '#' + mode;
  const cached = lyrics.cache.get(cacheKey);
  if (cached !== undefined) return cached;
  if (lyricsInflight.has(cacheKey)) return lyricsInflight.get(cacheKey);

  const job = (async () => {
    let res = null;
    try {
      if (mode === 'lrclib') res = await fetchLyricsLRCLIB(track);
      else if (mode === 'netease') res = await fetchLyricsNetease(track);
      else if (mode === 'megalobiz') res = await fetchLyricsMegalobiz(track);
      else if (mode === 'ytcc') res = await fetchLyricsYoutubeCC(track);
      else {
        res = await fetchLyricsLRCLIB(track);
        if (!res || !res.synced) {               // senkronize yoksa ikinci kaynağa geç
          const alt = await fetchLyricsNetease(track).catch(() => null);
          if (alt && alt.synced) res = alt;
          else if (!res && alt) res = alt;
        }
        if (!res || !res.synced) {               // hâlâ senkronize yoksa son çare Megalobiz
          const mb = await fetchLyricsMegalobiz(track).catch(() => null);
          if (mb && (mb.synced || !res)) res = mb;
        }
        if (!res || !res.synced) {               // dördüncü basamak: YouTube CC (altyazı)
          const cc = await fetchLyricsYoutubeCC(track).catch(() => null);
          if (cc && (cc.synced || !res)) res = cc;
        }
      }
    } catch (e) { res = null; }

    if (res && !res.synced && !res.plain) res = null;
    lyrics.cache.set(cacheKey, res);
    return res;
  })().finally(() => lyricsInflight.delete(cacheKey));

  lyricsInflight.set(cacheKey, job);
  return job;
}

/* Sonucu panele uygular: zaman damgalı satırlar tıklanabilir, düz metin değil */
function applyLyricsResult(res, label) {
  const synced = (res && res.synced) || '';
  const plain = (res && res.plain) || '';
  const lines = synced ? parseLRC(synced) : [];
  lyrics.rev = (lyrics.rev || 0) + 1;              // pop-out'a yeni içerik imzası (değişince gider)
  if (lines.length) { lyrics.lines = lines; lyrics.plain = ''; }
  else if (plain) { lyrics.lines = []; lyrics.plain = plain; }
  else if (synced) { lyrics.lines = []; lyrics.plain = synced.replace(/\[[^\]]*\]/g, '').replace(/\n{3,}/g, '\n\n').trim(); }
  else { lyrics.lines = []; lyrics.plain = ''; }

  const src = srcLabel(res && res.provider);
  const base = lyrics.lines.length ? `kaynak: ${src} · ${(res && res.by) || ''}`
    : lyrics.plain ? `kaynak: ${src} (düz metin)`
      : 'söz bulunamadı';
  $('#lyrics-source').textContent = label ? `${base} · ${label}` : base;
  renderLyricsState();
  syncOffsetUi();                               // offset alanı yeni satırlara göre güncellensin
  tickLyrics(true);
}

function renderLyricsState() {
  const linesEl = $('#lyrics-lines');
  if (!lyrics.lines.length && !lyrics.plain) {
    const offMsg = !navigator.onLine ? 'Çevrimdışısın ve bu parçanın sözleri önbellekte yok.' : 'Bu parça için söz bulunamadı.';
    linesEl.innerHTML = `<p class="lyrics-hint">${offMsg}<br><br>
      <button class="btn btn-ghost sm" id="btn-lyrics-retry"><i data-lucide="refresh-cw"></i> Tekrar dene</button>
      <button class="btn btn-ghost sm" id="btn-lyrics-manual"><i data-lucide="search"></i> Elle ara</button></p>`;
    icons();
    const retry = $('#btn-lyrics-retry');
    if (retry) retry.addEventListener('click', () => { const g = lyricsTrack(); if (g) { clearLyricsCache(g.key); loadLyrics(g, true); } });
    const man = $('#btn-lyrics-manual');
    if (man) man.addEventListener('click', openLyricsModal);
    return;
  }
  if (lyrics.lines.length) {
    /* zaman damgası olan satırlar tıklanabilir (click-to-seek), düz metin değil */
    linesEl.innerHTML = lyrics.lines.map((l, i) => {
      const seekable = isFinite(l.t);
      return `<div class="lyric-line${seekable ? ' is-seekable' : ' is-plain'}" data-i="${i}"` +
        (seekable ? ` data-t="${l.t}" data-ts="${fmt(l.t)}" role="button" tabindex="0" title="${fmt(l.t)} — tıkla ve buraya atla"` : '') +
        `>${esc(l.text) || '&nbsp;'}</div>`;
    }).join('');
  } else {
    linesEl.innerHTML = lyrics.plain.split(/\r?\n/).map(t => `<div class="lyric-line is-empty is-plain">${esc(t) || '&nbsp;'}</div>`).join('');
  }
  lyrics.active = -1;
  lyEls = null; lyPainted = -1;              // satır elemanları yeniden kuruldu
  lyNextT = Infinity; lyPrevT = -Infinity;   // kare döngüsü eski eşikleri kullanmasın
  lyActCenter = 0;
  lyFastStreak = 0; lyLastLineAt = 0;        // yoğunluk ölçümü sıfırlanır
  markLyricsSorted(lyrics.lines);            // ikili arama güvenli mi
  stopLyricsScroll();                        // eski kaydırma animasyonu iptal
  lyrics.follow = true;                     // yeni sözlerde takip açık
  const fb0 = $('#lyrics-follow'); if (fb0) fb0.hidden = true;
  fpLyRender();                             // tam ekran katman da yeniden kurulsun
}

/* ----------------------- Sözleri kopyala ---------------------------------
   O anki şarkının sözlerini panoya düz metin olarak yazar: senkron sözlerde
   zaman damgaları atılır, boş satırlar kırpılır. Panoya yazma yalnız kullanıcı
   tıklamasıyla olur; güvenli bağlam yoksa (http / eski mobil) gizli textarea +
   execCommand yedeği devreye girer. */
function lyricsPlainText() {
  if (lyrics.lines.length) {
    return lyrics.lines.map(l => String(l.text || '').trim()).filter(Boolean).join('\n');
  }
  return String(lyrics.plain || '').split(/\r?\n/).map(s => s.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
function copyTextFallback(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0;';
  document.body.appendChild(ta);
  let ok = false;
  try {
    ta.select();
    ta.setSelectionRange(0, text.length);            // iOS için
    ok = document.execCommand('copy');
  } catch (e) { ok = false; }
  ta.remove();
  return ok;
}
let copyFeedbackTimer = 0;
function copyFeedback(btn, msg, type) {
  toast(msg, type || 'ok');
  if (!btn || type === 'err') return;
  btn.classList.add('is-active');
  btn.innerHTML = '<i data-lucide="check"></i>';
  btn.title = 'Kopyalandı';
  icons();
  clearTimeout(copyFeedbackTimer);
  copyFeedbackTimer = setTimeout(() => {
    copyFeedbackTimer = 0;
    btn.classList.remove('is-active');
    btn.innerHTML = '<i data-lucide="copy"></i>';
    btn.title = 'Sözleri kopyala';
    icons();
  }, 1600);
}
async function copyLyrics() {
  const btn = $('#btn-lyrics-copy');
  const text = lyricsPlainText();
  if (!text) { copyFeedback(btn, 'Kopyalanacak söz yok', 'err'); return; }
  let ok = false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch (e) { ok = false; }
  if (!ok) ok = copyTextFallback(text);          // kullanıcı hareketi içinde kalır
  if (ok) copyFeedback(btn, `Sözler kopyalandı · ${text.split('\n').length} satır`);
  else copyFeedback(btn, 'Kopyalanamadı — tarayıcı izni yok', 'err');
}

/* Click-to-seek: zaman damgalı satıra tıklayınca oynatıcı o an'a gider */
function seekLyricsTo(t) {
  const wasGuest = connRole === 'guest';
  seekTo(t);                                  // ana cihaza komut (kumandada) veya yerel seek
  if (wasGuest && guestVid) {
    /* 2. cihazda anında hissedilsin (yerel ayna veya senkron YT oynatma) */
    if (guestVid.indexOf('local:') === 0) { try { audio.currentTime = t; } catch (e) {} }
    else if (ytSes.active) { try { ytAudio.currentTime = t; } catch (e) {} }
  }
  lyrics.active = -1;
  lastUserScroll = 0;                         // tıklama sonrası satır takibi devam etsin
  lyrics.follow = true;                       // tıklayınca takip yeniden açılır
  const fbtn = $('#lyrics-follow'); if (fbtn) fbtn.hidden = true;
  tickLyrics(true, t);
}

async function loadLyrics(track, force = false) {
  const req = ++lyrics.req;
  if (force) clearLyricsCache(track.key);
  lyrics.lines = []; lyrics.plain = ''; lyrics.active = -1;
  lyrics.rev = (lyrics.rev || 0) + 1;               // pop-out da boşaldığını görsün
  lyrics.follow = true;
  /* Bu parçanın kayıtlı zamanlama offset'ini geri yükle (yoksa 0) */
  lyrics.offKey = trackFp(track) || track.key || (track.videoId ? 'yt:' + track.videoId : '');
  setLyricsOffset(loadLyOffMap()[lyrics.offKey] || 0, { save: false, attrs: false });
  const fbLoad = $('#lyrics-follow'); if (fbLoad) fbLoad.hidden = true;
  $('#lyrics-meta').innerHTML = `<div class="lyrics-meta-title">${esc(track.title)}</div><div class="lyrics-meta-artist">${esc(track.artist)}</div>`;
  $('#lyrics-lines').innerHTML = `<p class="lyrics-hint"><span class="spinner"></span> Sözler aranıyor…</p>`;
  $('#lyrics-source').textContent = 'kaynak: aranıyor…';
  fpLyLoading(track);

  /* 1) Yerel dosyalarda önce kayıtlı söz (IndexedDB) — çevrimdışı da çalışır */
  const fp = trackFp(track);
  if (fp && !force) {
    const saved = await DB.lyrGet(fp);
    if (req !== lyrics.req) return;
    if (saved && (saved.synced || saved.plain)) {
      applyLyricsResult(saved, 'kayıtlı');
      return;
    }
  }

  /* 2) Ağdan getir (seçili sağlayıcı / Otomatik fallback) */
  let res = null;
  try { res = await fetchLyrics(track); } catch (e) {}
  if (req !== lyrics.req) return;
  applyLyricsResult(res);
}

let programmaticScroll = false, lastUserScroll = 0;
/* Satır elemanları ve ekranda gerçekten boyalı satır: vurgu güncellemesi
   yalnız değişen aralıkta döner (uzun sözlerde tam tarama ~2000 classList
   işlemi demekti ve her satır değişiminde tekrarlanıyordu). */
let lyEls = null, lyPainted = -1;
/* Kare döngüsü için önbellek: kareler arasında dizi/nesne erişimi ve satır
   taraması yok — yalnız iki sayı karşılaştırılır. */
let lyNextT = Infinity, lyPrevT = -Infinity;   // bir sonraki / mevcut satır eşiği
let lyActCenter = 0;                           // aktif satırın merkezi (içerik koordinatı)

/* --- Otomatik kaydırma: yalnız YAZMA (scrollTop), okuma tek seferde ---
   Hızlı şarkılarda satırlar 120–250 ms arayla geçebiliyor. Eski sürüm her
   satırda animasyonu iptal edip 240 ms'lik yeni bir ease-out kuruyordu; hedef
   sürekli değiştiği için konum neredeyse hiç ilerlemiyor, sonra tek karede
   sıçrıyordu ("donuyor ve atlıyor"). Yeni motor:
     • tek bir rAF döngüsü vardır; yeni hedef gelince döngü yeniden kurulmaz,
       yalnız hedef güncellenir (animasyon yeni hedefe bağlanır),
     • hareket üstel yaklaşımdır: hedef değiştikçe hız korunur, yön değişir,
     • satır aralığı kısalınca zaman sabiti kısalır (daha çabuk yetişir),
     • satırlar çok sık değişiyorsa yumuşatma tümden atlanır (ani konumlanma),
     • prefers-reduced-motion'da her zaman ani konumlanır. */
let lyScrollRaf = 0, lyScrollTimer = 0;
let lyScrollTarget = -1, lyScrollTau = 70, lyScrollPrevT = 0;
let lyLastLineAt = 0, lyFastStreak = 0;   // satır geçiş yoğunluğu ölçümü
const LY_LEAD = 0.12;                     // satır, zamanından bu kadar önce aktifleşir (sn)
const LY_FAST_GAP = 320;                  // bu aralıktan sık geçiş = yoğun bölüm (ms)

function stopLyricsScroll() {
  if (lyScrollRaf) { cancelAnimationFrame(lyScrollRaf); lyScrollRaf = 0; }
  if (lyScrollTimer) { clearTimeout(lyScrollTimer); lyScrollTimer = 0; }
  programmaticScroll = false;
  lyScrollTarget = -1;
}
function reducedMotion() {
  try { return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches; }
  catch (e) { return false; }
}
function lyScrollStep(now) {
  const el = $('#lyrics-lines');
  if (!el || lyScrollTarget < 0) { lyScrollRaf = 0; programmaticScroll = false; return; }
  const dt = Math.min(64, Math.max(1, now - lyScrollPrevT));   // kare atlamaları sınırlanır
  lyScrollPrevT = now;
  const from = el.scrollTop;                                   // kare başına tek okuma
  const k = 1 - Math.exp(-dt / lyScrollTau);                   // üstel yaklaşım (hız sürekliliği)
  const next = from + (lyScrollTarget - from) * k;
  if (Math.abs(lyScrollTarget - next) < 0.7) {
    el.scrollTop = lyScrollTarget;
    lyScrollRaf = 0; lyScrollTarget = -1; programmaticScroll = false;
    return;
  }
  el.scrollTop = next;
  lyScrollRaf = requestAnimationFrame(lyScrollStep);
}
function scrollLyricsTo(target, lineGap) {
  const el = $('#lyrics-lines');
  if (!el) return;
  const to = target < 0 ? 0 : Math.round(target);
  const delta = Math.abs(to - el.scrollTop);
  if (delta < 1) return;
  /* büyük sıçrama (seek / geri sarma): animasyonsuz anında git */
  if (delta > el.clientHeight * 1.4 || reducedMotion()) {
    stopLyricsScroll();
    el.scrollTop = to;
    return;
  }
  /* Yoğun bölüm: satırlar LY_FAST_GAP'ten sık değişiyorsa yumuşatmayı atla.
     Üç üst üste hızlı geçişten sonra animasyon tamamen kapanır. */
  if (lyFastStreak >= 3) { stopLyricsScroll(); el.scrollTop = to; return; }

  /* Zaman sabiti: normal 70 ms; satır aralığı kısaldıkça 34 ms'e iner.
     Böylece animasyon satır değişimine yetişir, yine de sıçrama olmaz. */
  const gap = isFinite(lineGap) && lineGap > 0 ? lineGap : 1.5;
  lyScrollTau = gap <= 0.45 ? 34 : gap <= 0.9 ? 48 : 70;
  lyScrollTarget = to;
  programmaticScroll = true;
  if (!lyScrollRaf) {
    lyScrollPrevT = performance.now();
    lyScrollRaf = requestAnimationFrame(lyScrollStep);
  }
  /* rAF durursa (gizli sekme) kaydırma yarım kalmasın */
  if (lyScrollTimer) clearTimeout(lyScrollTimer);
  lyScrollTimer = setTimeout(() => {
    lyScrollTimer = 0;
    if (lyScrollRaf) { cancelAnimationFrame(lyScrollRaf); lyScrollRaf = 0; }
    if (lyScrollTarget >= 0) el.scrollTop = lyScrollTarget;
    lyScrollTarget = -1; programmaticScroll = false;
  }, 420);
}

/* Serbest kaydırma + takip: kullanıcı sözleri özgürce kaydırabilir; aktif
   satırdan uzaklaşınca "Takibe geri dön" düğmesi çıkar, basınca takip
   geri açılır ve aktif satıra dönülür. */
/* ------------------ Söz offset'i (zamanlama düzeltmesi) ------------------
   Sözler vokalden önce/geç geliyorsa ±10 sn arasında kaydırılır. Parça başına
   kaydedilir (fw.lyOff) ve aynı parça yeniden çalındığında otomatik geri yüklenir. */
const LY_OFF_MIN = -10, LY_OFF_MAX = 10;
function clampOff(v) { const n = +v || 0; return Math.max(LY_OFF_MIN, Math.min(LY_OFF_MAX, Math.round(n * 10) / 10)); }
function loadLyOffMap() { const m = store.get('lyOff', null); return m && typeof m === 'object' ? m : {}; }
function saveLyOffFor(key, v) {
  if (!key) return;
  const m = loadLyOffMap();
  if (v) m[key] = v; else delete m[key];
  const keys = Object.keys(m);
  if (keys.length > 200) keys.slice(0, keys.length - 200).forEach(k => delete m[k]);   // eski kayıtları budar
  store.set('lyOff', m);
}
function syncOffsetUi() {
  const off = lyrics.offset || 0;
  const r = $('#lyoff-range'), v = $('#lyoff-val'), b = $('#btn-lyrics-offset');
  const hasSync = lyrics.lines.some(l => isFinite(l.t));
  if (r) {
    if (+r.value !== off) r.value = off;
    r.disabled = !hasSync;                       // düz metin sözde offset anlamsız
    r.title = r.disabled ? 'Senkron (zaman damgalı) söz yok' : 'Sözleri ±10 sn kaydır';
  }
  if (v) v.textContent = (off > 0 ? '+' : '') + off.toFixed(1) + 's';
  if (b) {
    b.classList.toggle('is-on', off !== 0);
    b.title = off ? `Söz zamanlaması: ${off > 0 ? '+' : ''}${off.toFixed(1)}s` : 'Söz zamanlaması (offset)';
  }
  /* tam ekrandaki aynı kontroller (yoksa sessiz geç) */
  const fr = $('#fp-lyoff-range'), fv = $('#fp-lyoff-val'), fb = $('#fp-lyr-tune-btn');
  if (fr) {
    if (+fr.value !== off) fr.value = off;
    fr.disabled = !hasSync;
  }
  if (fv) fv.textContent = (off > 0 ? '+' : '') + off.toFixed(1) + 's';
  if (fb) fb.classList.toggle('is-active', off !== 0);
}
/* tıklanabilir satırların data-t / ipuçları offset'le eşitlensin (yalnız bitişte) */
function refreshLyricSeekTimes() {
  const off = lyrics.offset || 0;
  $$('#lyrics-lines .lyric-line.is-seekable').forEach(el => {
    const l = lyrics.lines[+el.dataset.i];
    if (!l || !isFinite(l.t)) return;
    const t = Math.max(0, l.t + off);
    el.dataset.t = t; el.dataset.ts = fmt(t);
    el.title = fmt(t) + ' — tıkla ve buraya atla';
  });
}
/* Satırın oynatılacak anı: ham zaman + güncel offset (tıklama/Enter için) */
function lyricSeekTime(el) {
  const l = lyrics.lines[+el.dataset.i];
  if (l && isFinite(l.t)) return Math.max(0, l.t + (lyrics.offset || 0));
  return parseFloat(el.dataset.t);
}

function setLyricsOffset(v, opts) {
  opts = opts || {};
  const val = clampOff(v);
  const changed = val !== lyrics.offset;
  lyrics.offset = val;
  if (changed) {
    lyrics.active = -1;
    lyNextT = Infinity; lyPrevT = -Infinity;     // eşikler offset'le yeniden kurulsun
    stopLyricsScroll();
    tickLyrics(true);                            // anında yeniden konumlan (takip dahil)
    broadcastPoLyrics(true);                     // pop-out yeni zamanlamayla güncellensin
    if (opts.attrs !== false) refreshLyricSeekTimes();
  }
  if (opts.save) {
    if (lyrics.offKey) saveLyOffFor(lyrics.offKey, val);
    refreshLyricSeekTimes();
  }
  syncOffsetUi();
}

function setLyricsFollow(on) {
  const fb = $('#lyrics-follow');
  const wantHidden = on || !lyrics.lines.length;
  if (lyrics.follow === on) {                  // tekerlek fırtınasında gereksiz yazım yok
    if (fb && fb.hidden !== wantHidden) fb.hidden = wantHidden;
    return;
  }
  lyrics.follow = on;
  if (fb) fb.hidden = wantHidden;
  if (!on) stopLyricsScroll();                 // kullanıcı kaydırırken animasyon devralmasın
  if (on) { lastUserScroll = 0; tickLyrics(true); }   // aktif satıra anında dön
}
/* Merkez uzaklığı: getBoundingClientRect yok — önbellekteki merkez + scrollTop */
function lyricsActiveNearCenter() {
  const linesEl = $('#lyrics-lines');
  if (!linesEl || !lyrics.lines.length) return false;
  const cH = linesEl.clientHeight;
  if (!cH) return false;
  return Math.abs((linesEl.scrollTop + cH / 2) - lyActCenter) <= cH * 0.3;
}

let lySorted = true;   // satırlar zaman sıralı mı (ikili arama yalnız o zaman güvenli)
function markLyricsSorted(lines) {
  lySorted = true;
  for (let i = 1; i < lines.length; i++) { if (lines[i].t < lines[i - 1].t) { lySorted = false; return; } }
}

/* Zamanı `t`'den küçük/eşit son satırın indeksi.
   Satırlar zaman sıralıysa ikili arama (yoğun LRC'lerde binlerce satır),
   değilse eski doğrusal tarama. `lySorted` bir kez hesaplanır. */
function lyricIndexAt(t) {
  const L = lyrics.lines, n = L.length;
  if (!n) return -1;
  if (lySorted) {
    let lo = 0, hi = n - 1, res = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (L[mid].t <= t) { res = mid; lo = mid + 1; } else { hi = mid - 1; }
    }
    return res;
  }
  let idx = -1;
  for (let i = 0; i < n; i++) { if (L[i].t <= t) idx = i; else break; }
  return idx;
}

/* Söz saati: kumandada ana cihazın saati, oynatıcıda yerel konum */
function lyricsNow() { return !iAmMaster() ? guestLyricsNow() : getPosition(); }

function tickLyrics(force = false, nowOverride) {
  if (!lyrics.lines.length) return;
  const now = nowOverride != null ? nowOverride : lyricsNow();
  /* Eşik kapısı: kare döngüsü yalnız iki sayı okur; buraya yalnız satır
     sınırı aşıldığında (veya zorlandığında) girilir. */
  if (!force && now >= lyPrevT && now < lyNextT) return;
  const off = lyrics.offset || 0;                 // parça başına offset (-10..+10 sn)
  const idx = lyricIndexAt(now + LY_LEAD - off);
  if (idx === lyrics.active && !force) return;
  const prev = lyPainted;                   // ekranda son boyanan satır
  /* satır geçiş yoğunluğu: hızlı şarkıda art arda sık geçiş → yumuşatma kapanır */
  const nowMs = performance.now();
  if (idx !== lyrics.active && lyrics.active >= 0) {
    if (lyLastLineAt && nowMs - lyLastLineAt < LY_FAST_GAP) lyFastStreak++;
    else lyFastStreak = 0;
    lyLastLineAt = nowMs;
  }
  lyrics.active = idx;
  /* eşikleri tazele — sonraki karelerde dizi/nesne erişimi olmasın */
  const nx = lyrics.lines[idx + 1];
  lyNextT = nx ? nx.t + off - LY_LEAD : Infinity;
  lyPrevT = idx >= 0 ? lyrics.lines[idx].t + off - LY_LEAD : -Infinity;

  /* Hiçbir söz yüzeyi açık değilse DOM'a dokunma — açılınca tek seferde boyanır.
     Tam ekran katman (fp-lyrole) kendi kaydırma durumunu kullanır. */
  const panel = $('#lyrics-panel');
  const sideOpen = !!panel && panel.dataset.open === 'true';
  if (fpLyr.open) fpLyPaint(idx, force);
  if (!sideOpen) { lyPainted = -1; return; }

  const linesEl = $('#lyrics-lines');
  if (!lyEls || lyEls.length !== linesEl.children.length) lyEls = Array.from(linesEl.children);

  /* 1) OKUMA fazı — yazımdan ÖNCE: offset/clientHeight tek seferde okunur,
        böylece kare içinde zorlanan layout (forced reflow) oluşmaz. */
  const act = idx >= 0 ? lyEls[idx] : null;
  let center = 0, target = -1;
  if (act) {
    const cH = linesEl.clientHeight;
    center = act.offsetTop + act.offsetHeight / 2;
    target = center - cH / 2;
  }

  /* 2) YAZMA fazı: yalnız değişen aralık döner — prev bilinmiyorsa (taze DOM /
        panel yeniden açıldı) tam tarama, değilse min→max arası birkaç satır */
  const lo = prev < 0 ? 0 : Math.min(idx, prev);
  const hi = prev < 0 ? lyEls.length - 1 : Math.max(idx, prev);
  for (let i = lo; i <= hi; i++) {
    const el = lyEls[i]; if (!el) continue;
    el.classList.toggle('is-active', i === idx);
    el.classList.toggle('is-past', i < idx);
  }
  lyPainted = idx;
  lyActCenter = center;                      // "merkeze yakın mı" sorusu önbellekten

  /* 3) kaydırma: hedef değiştiyse tek yazım (okuma yok, satır başına bir kez).
        Satır aralığı animasyonun zaman sabitini belirler. */
  if (act && lyrics.follow && target >= 0) {
    const cur = lyrics.lines[idx], nxt = lyrics.lines[idx + 1];
    const gap = nxt && cur ? nxt.t - cur.t : NaN;
    scrollLyricsTo(target, gap);
  }
}

/* Söz paneli otomatik açılışı yalnız geniş ekranlarda: telefonda panel
   sayfanın üstünü kapatıyordu. Kullanıcı "Sözler" düğmesiyle her zaman
   açabilir (toggleLyrics doğrudan çağrılır). */
function lyricsAutoOpenAllowed() { return window.innerWidth > 768; }

function toggleLyrics(force) {
  if (force === undefined) lyrics.userToggled = true;
  const shell = $('#shell');
  const open = force !== undefined ? force : !shell.classList.contains('lyrics-open');
  shell.classList.toggle('lyrics-open', open);
  $('#lyrics-panel').dataset.open = String(open);
  $('#btn-lyrics').classList.toggle('is-active', open);
  if (open) { lyPainted = -1; tickLyrics(true); }   // açılınca tek seferde boy (rAF'e bağlı değil)
}

/* ---------- Tam ekran şarkı sözleri (fp-lyrole) --------------------------
   Yan paneldeki söz motoruyla AYNI veriyi kullanır (lyrics.lines + offset +
   kumanda saati), ama kendi kaydırma durumu vardır: iki yüzey aynı anda
   açıkken biri diğerinin kaydırmasını bozmaz.
   Akış: aktif satır parlar ve yumuşak bir vurgu arka planı alır; geçiş
   yalnız CSS (opacity/transform) ile yapılır, kare başına metin boyama YOK.
   Liste aktif satırı ekran ortasında tutacak şekilde üstel yaklaşımla kayar;
   kullanıcı kaydırırsa takip durur, "Takibe dön" ile sürer. */
const fpLyr = { open: false, els: null, offs: null, painted: -1, follow: true,
                target: -1, raf: 0, tau: 62, prevT: 0 };

function fpLyEl() { return $('#fp-lyrole'); }

function fpLyMeta() {
  const t = current();
  const tb = $('#fp-lyr-title'), ab = $('#fp-lyr-artist');
  if (tb) tb.textContent = t ? t.title : 'Şarkı sözleri';
  if (ab) ab.textContent = t ? t.artist : '—';
}

/* Kaydırma motoru: tek rAF, hedef değişince yeniden kurulmaz (hedef güncellenir) */
function fpLyScrollStep(now) {
  const body = $('#fp-lyr-list');
  if (!body || fpLyr.target < 0) { fpLyr.raf = 0; return; }
  const dt = Math.min(64, Math.max(1, now - fpLyr.prevT));
  fpLyr.prevT = now;
  const from = body.scrollTop;
  const k = 1 - Math.exp(-dt / fpLyr.tau);
  const next = from + (fpLyr.target - from) * k;
  if (Math.abs(fpLyr.target - next) < 0.8) {
    body.scrollTop = fpLyr.target;
    fpLyr.target = -1; fpLyr.raf = 0;
    return;
  }
  body.scrollTop = next;
  fpLyr.raf = requestAnimationFrame(fpLyScrollStep);
}

/* Satır merkezlerini BİR kez ölç (offsetTop/offsetHeight okuması layout
   zorlar). Önceden her satır değişiminde sınıf yazımından hemen sonra
   ölçüm yapılıyordu → gereksiz senkron yeniden düzenleme. */
function fpLyMeasure() {
  const body = $('#fp-lyr-list');
  if (!body) return;
  const els = body.children;
  const offs = fpLyr.offs = new Float64Array(els.length);
  for (let i = 0; i < els.length; i++) offs[i] = els[i].offsetTop + els[i].offsetHeight / 2;
  fpLyr.half = body.clientHeight / 2;
}

function fpLyScrollTo(idx) {
  const body = $('#fp-lyr-list');
  const el = fpLyr.els && fpLyr.els[idx];
  if (!body || !el) return;
  /* Ölçüm önbelleği kendini onarır: satır sayısı VEYA panel yüksekliği
     (döndürme, adres çubuğu, klavye) değiştiyse yeniden ölç. clientHeight
     okuması satır değişiminde bir kez — önceden her seferinde 3 okuma vardı. */
  const half = body.clientHeight / 2;
  if (!fpLyr.offs || fpLyr.offs.length !== body.children.length || Math.abs(half - (fpLyr.half || 0)) > 2) fpLyMeasure();
  const o = fpLyr.offs && fpLyr.offs[idx];
  if (o == null) return;
  const to = Math.max(0, Math.round(o - (fpLyr.half || body.clientHeight / 2)));
  const delta = Math.abs(to - body.scrollTop);
  if (delta < 1) return;
  /* Büyük sıçrama (seek / geri sarma) veya hareket azaltma: animasyonsuz */
  if (delta > body.clientHeight * 1.5 || reducedMotion()) {
    fpLyr.target = -1;
    if (fpLyr.raf) { cancelAnimationFrame(fpLyr.raf); fpLyr.raf = 0; }
    body.scrollTop = to;
    return;
  }
  fpLyr.tau = 58;
  fpLyr.target = to;
  if (!fpLyr.raf) {
    fpLyr.prevT = performance.now();
    fpLyr.raf = requestAnimationFrame(fpLyScrollStep);
  }
}

/* Aktif satırı boya (yalnız değişen aralık) + takip açıksa ortala */
function fpLyPaint(idx, force) {
  if (!fpLyr.open) return;
  const list = $('#fp-lyr-list');
  if (!list) return;
  if (!fpLyr.els || fpLyr.els.length !== list.children.length) fpLyr.els = Array.from(list.children);
  const prev = force ? -1 : fpLyr.painted;
  if (!force && prev === idx) return;
  const lo = prev < 0 ? 0 : Math.min(idx, prev);
  const hi = prev < 0 ? fpLyr.els.length - 1 : Math.max(idx, prev);
  for (let i = lo; i <= hi; i++) {
    const el = fpLyr.els[i];
    if (!el) continue;
    el.classList.toggle('is-active', i === idx);
    el.classList.toggle('is-past', i < idx);
  }
  fpLyr.painted = idx;
  if (fpLyr.follow && idx >= 0) fpLyScrollTo(idx);
}

function fpLyFollow(on) {
  fpLyr.follow = !!on;
  const b = $('#fp-lyr-follow');
  if (b) b.hidden = !!on || !fpLyr.open;
  if (on) {
    lyrics.active = -1;                 // yeniden boyansın
    fpLyPaint(lyrics.active, false);
    tickLyrics(true);
  }
}

function fpLyEmpty(msg, withRetry) {
  const list = $('#fp-lyr-list');
  if (!list) return;
  list.innerHTML = `<div class="fp-lyr-hint">${msg}${withRetry
    ? '<br><br><button class="btn btn-ghost sm" id="fp-lyr-retry"><i data-lucide="refresh-cw"></i> Tekrar dene</button>'
    : ''}</div>`;
  icons();
  const b = $('#fp-lyr-retry');
  if (b) b.addEventListener('click', () => {
    const t = current();
    if (!t) return;
    clearLyricsCache(t.key);
    loadLyrics(t, true);
  });
  fpLyr.els = null; fpLyr.painted = -1;
}

/* Söz verisinden listeyi kur (açılış, parça değişimi, yenileme) */
function fpLyRender() {
  if (!fpLyr.open) return;
  const list = $('#fp-lyr-list');
  if (!list) return;
  fpLyMeta();
  const src = $('#fp-lyr-source');
  const srcTxt = $('#lyrics-source');
  if (src) src.textContent = (srcTxt && srcTxt.textContent) || 'kaynak: —';
  fpLyr.els = null; fpLyr.painted = -1;
  fpLyr.target = -1;
  fpLyr.offs = null;
  if (fpLyr.raf) { cancelAnimationFrame(fpLyr.raf); fpLyr.raf = 0; }
  if (lyrics.lines.length) {
    list.innerHTML = lyrics.lines.map((l, i) => {
      const seekable = isFinite(l.t);
      const txt = esc(l.text) || '';
      return `<div class="fp-lyr-line${seekable ? ' is-seekable' : ' is-plain'}" data-i="${i}"` +
        (seekable ? ` data-t="${l.t}"` : '') +
        `${seekable ? ` role="button" tabindex="0" title="${fmt(l.t)} — buraya atla"` : ''}` +
        `>${txt || '&nbsp;'}</div>`;
    }).join('');
  } else if (lyrics.plain) {
    list.innerHTML = lyrics.plain.split(/\r?\n/)
      .map(t => `<div class="fp-lyr-line is-plain">${esc(t) || '&nbsp;'}</div>`).join('');
  } else {
    const offline = !navigator.onLine;
    fpLyEmpty(offline ? 'Çevrimdışısın ve bu parçanın sözleri önbellekte yok.' : 'Bu parça için söz bulunamadı.',
      !offline);
    return;
  }
  $('#fp-lyr-follow').hidden = true;
  fpLyr.follow = true;
  fpLyr.offs = null;                    // yeni liste: ölçüm önbelleği geçersiz
  tickLyrics(true);                     // aktif satırı hemen boya + ortala
}

function fpLyLoading(track) {
  if (!fpLyr.open) return;
  const list = $('#fp-lyr-list');
  if (!list) return;
  fpLyMeta();
  if (track) {
    const ab = $('#fp-lyr-artist');
    if (ab) ab.textContent = track.artist || '—';
  }
  const src = $('#fp-lyr-source');
  if (src) src.textContent = 'kaynak: aranıyor…';
  list.innerHTML = '<div class="fp-lyr-hint"><span class="spinner"></span> Sözler aranıyor…</div>';
  fpLyr.els = null; fpLyr.painted = -1;
}

function fpLyOpen() {
  const el = fpLyEl();
  if (!el) return;
  fpLyr.open = true;
  el.classList.remove('is-out');
  clearTimeout(el._outTimer);
  el.hidden = false;
  const fp = $('#fullplayer');
  if (fp) fp.classList.add('is-lyrics');
  const b = $('#fp-lyrics');
  if (b) { b.classList.add('is-active'); b.setAttribute('aria-pressed', 'true'); }
  /* Sözler sahneyi devraldı: görselleştirici ve (panel onu tamamen örtüyorsa)
     ambiyans döngüsü durur. Görünmeyen tuvali çizmek saf CPU/pil israfıydı. */
  vizStop();
  if (!fpLyWide()) ambStop();
  fpLyRender();
  const s = $('#fp-lyr-follow');
  if (s) s.hidden = true;
  /* panelin üstündeki oynatıcı döngüsü sözleri boyamaya devam etsin */
  scheduleFrame();
}

/* Geniş düzen mi? (sözler sağ sütunda ve kapak görünür → ambiyans arkada
   hâlâ görünüyor, kapatılmaz). CSS'teki kırılımla aynı olmalı. */
function fpLyWide() {
  return matchMedia('(orientation: landscape) and (min-width: 690px)').matches;
}

function fpLyClose() {
  const el = fpLyEl();
  const wasOpen = fpLyr.open;
  fpLyr.open = false;
  if (fpLyr.raf) { cancelAnimationFrame(fpLyr.raf); fpLyr.raf = 0; }
  fpLyr.target = -1;
  const fp = $('#fullplayer');
  if (fp) fp.classList.remove('is-lyrics');
  if (el) {
    clearTimeout(el._outTimer);
    /* kısa çıkış animasyonu: ekolayzer alttan yumuşakça geri gelir */
    if (wasOpen && !REDUCE_MOTION()) {
      el.classList.add('is-out');
      el._outTimer = setTimeout(() => { el.hidden = true; el.classList.remove('is-out'); }, 160);
    } else { el.hidden = true; el.classList.remove('is-out'); }
  }
  const b = $('#fp-lyrics');
  if (b) { b.classList.remove('is-active'); b.setAttribute('aria-pressed', 'false'); }
  /* sahne yeniden ekolayzere döndü: çizim döngüleri geri gelir */
  if (fpOpen) { vizStart(); if (!fpLyWide()) ambStart(); }
}

function fpLyToggle(force) {
  const open = force === undefined ? !fpLyr.open : !!force;
  if (open) {
    if (!fpOpen) openFullPlayer();
    fpLyOpen();
  } else fpLyClose();
}

function bindFpLyrics() {
  const back = $('#fp-lyr-back');
  if (back) back.addEventListener('click', () => fpLyClose());
  /* --- Tam ekranda söz ayarları: kaynak + zamanlama -------------------- */
  const tuneBtn = $('#fp-lyr-tune-btn'), tune = $('#fp-lyr-tune');
  if (tuneBtn && tune) {
    tuneBtn.addEventListener('click', () => {
      const on = tune.hidden;
      tune.hidden = !on;
      tuneBtn.setAttribute('aria-expanded', String(on));
      tuneBtn.classList.toggle('is-active', on);
      if (on) { syncLyProviderUi(); syncOffsetUi(); }
    });
  }
  const src = $('#fp-lyr-src');
  if (src) src.addEventListener('click', e => {
    const b = e.target.closest('[data-lsrc]');
    if (!b) return;
    const next = b.dataset.lsrc;
    if (next === lyrics.provider) return;
    setLyProvider(next);
    const t = lyricsTrack();
    if (t) { clearLyricsCache(t.key); fpLyLoading(t); loadLyrics(t, true); }
    toast('Söz kaynağı: ' + b.textContent.trim());
  });
  const fr = $('#fp-lyoff-range');
  if (fr) {
    fr.addEventListener('input', e => setLyricsOffset(e.target.value, {}));
    fr.addEventListener('change', e => setLyricsOffset(e.target.value, { save: true }));
  }
  const fd = $('#fp-lyoff-dec');
  if (fd) fd.addEventListener('click', () => setLyricsOffset(lyrics.offset - 0.5, { save: true }));
  const fi = $('#fp-lyoff-inc');
  if (fi) fi.addEventListener('click', () => setLyricsOffset(lyrics.offset + 0.5, { save: true }));
  const fz = $('#fp-lyoff-reset');
  if (fz) fz.addEventListener('click', () => setLyricsOffset(0, { save: true }));
  const ref = $('#fp-lyr-refresh');
  if (ref) ref.addEventListener('click', () => {
    const t = current();
    if (!t) return;
    clearLyricsCache(t.key);
    fpLyLoading(t);
    loadLyrics(t, true);
  });
  const follow = $('#fp-lyr-follow');
  if (follow) follow.addEventListener('click', () => fpLyFollow(true));
  const list = $('#fp-lyr-list');
  if (list) {
    /* satıra dokun → o ana atla */
    list.addEventListener('click', e => {
      const el = e.target.closest('.fp-lyr-line.is-seekable');
      if (!el) return;
      const t = parseFloat(el.dataset.t);
      if (!isFinite(t)) return;
      seekLyricsTo(t);
      fpLyFollow(true);
    });
    list.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const el = e.target.closest('.fp-lyr-line.is-seekable');
      if (!el) return;
      e.preventDefault();
      const t = parseFloat(el.dataset.t);
      if (isFinite(t)) { seekLyricsTo(t); fpLyFollow(true); }
    });
    /* kullanıcı kaydırması → takip durur (scroll olayı yerine niyet: dokunma/tekerlek) */
    const stop = () => {
      if (!fpLyr.follow || !fpLyr.open) return;
      fpLyr.follow = false;
      const b = $('#fp-lyr-follow');
      if (b) b.hidden = false;
    };
    list.addEventListener('wheel', stop, { passive: true });
    list.addEventListener('touchmove', stop, { passive: true });
    list.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse') return;   // fare ile tıklama satır seçimi olabilir
      stop();
    });
  }
}

