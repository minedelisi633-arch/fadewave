/* FadeWave — 13-stats.js
   dinleme istatistikleri (Wrapped)
   app.js'ten bölündü; dosya sırası index.html'deki script sırasıdır (paylaşılan global kapsam). */

/* ------------------- 19. FadeWave Wrapped / dinleme stats ---------------- */
/* Dinleme alışkanlıkları yalnızca bu cihazda saklanır (localStorage · fw.stats):
   günlük süre, çalma sayısı ve en çok dinlenen şarkı / sanatçı / tür.
   Sayaç yalnız oynatıcı cihazda işler (iAmMaster) — Connect'te çift sayım yok. */
const stats = { days: {}, lastSave: 0, lastTick: 0, lastKey: '', lastStart: 0 };

const dayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/* Keşfet kategorileri tür etiketine çevrilir (chip metni → tür) */
const GENRE_CHIPS = {
  'türkçe pop': 'Türkçe Pop', 'lo-fi hip hop': 'Lo-fi', 'rock klasikleri': 'Rock',
  'türkçe rap': 'Rap', 'elektronik dans müziği': 'Elektronik', 'akustik cover': 'Akustik',
  'workout mix': 'Workout'
};
const GENRE_HINTS = [
  ['Lo-fi', /\blo-?fi\b|chillhop|study beats/i],
  ['Rap', /\brap\b|hip[- ]?hop|trap\b|drill\b/i],
  ['Rock', /\brock\b|metal\b|punk\b|indie\b/i],
  ['Elektronik', /\bedm\b|electro|techno|house\b|dubstep|remix|\bdj\b/i],
  ['Akustik', /akustik|acoustic|unplugged/i],
  ['Workout', /workout|gym|fitness|motivation/i],
  ['Pop', /\bpop\b/i]
];
function guessGenre(t) {
  const s = `${(t && t.title) || ''} ${(t && t.artist) || ''} ${(t && t.album) || ''}`;
  for (const [g, re] of GENRE_HINTS) if (re.test(s)) return g;
  return 'Diğer';
}
/* Parça açılırken bağlam: o an seçili Keşfet kategorisi tür olarak yazılır */
function genreFromContext(t) {
  const q = String(state.query || '').trim().toLowerCase();
  if (q && GENRE_CHIPS[q]) return GENRE_CHIPS[q];
  return guessGenre(t);
}

function statsLoad() {
  const raw = store.get('stats', null);
  stats.days = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const cut = dayKey(new Date(Date.now() - 120 * 864e5));   // 120 günden eskisini tutma
  Object.keys(stats.days).forEach(k => { if (k < cut) delete stats.days[k]; });
}
function statsDay() {
  const k = dayKey();
  if (!stats.days[k]) stats.days[k] = { sec: 0, plays: 0, songs: {}, artists: {}, genres: {} };
  return stats.days[k];
}
function statsSave(force) {
  const now = Date.now();
  if (!force && now - stats.lastSave < 15000) return;   // yazma sıklığını kıs (art arda yeniden yazma yok)
  stats.lastSave = now;
  store.set('stats', stats.days);
}

/* Parça başladığında: çalma sayısı + şarkı özeti */
function statsPlay(t) {
  if (!t) return;
  const now = Date.now();
  if (stats.lastKey === t.key && now - stats.lastStart < 30000) return;   // 30 sn içinde tekrar sayma
  stats.lastKey = t.key; stats.lastStart = now;
  const d = statsDay();
  d.plays++;
  const s = d.songs[t.key] || (d.songs[t.key] = { p: 0, sec: 0, t: t.title, a: t.artist, src: t.source });
  s.p++;
  statsSave();
}

/* Her tik'te (250 ms) çağrılır; içeride saniyeye göre throttlıdır */
function statsTick() {
  if (!state.playing || !iAmMaster()) return;             // yalnız oynatıcı cihaz
  const t = current();
  if (!t) return;
  const now = Date.now();
  if (!stats.lastTick) { stats.lastTick = now; return; }
  const dt = (now - stats.lastTick) / 1000;
  stats.lastTick = now;
  if (dt <= 0 || dt > 10) return;                         // mola / uyku payı yok
  const d = statsDay();
  d.sec += dt;
  const s = d.songs[t.key] || (d.songs[t.key] = { p: 0, sec: 0, t: t.title, a: t.artist, src: t.source });
  s.sec += dt;
  const artist = t.artist || 'Bilinmeyen sanatçı';
  d.artists[artist] = (d.artists[artist] || 0) + dt;
  const g = t.g || guessGenre(t);
  d.genres[g] = (d.genres[g] || 0) + dt;
  statsSave();
}

/* --- toplulaştırma --- */
function statsSum() {
  const out = { sec: 0, plays: 0, songs: {}, artists: {}, genres: {} };
  Object.values(stats.days).forEach(d => {
    out.sec += +d.sec || 0; out.plays += +d.plays || 0;
    Object.entries(d.songs || {}).forEach(([k, s]) => {
      const g = out.songs[k] || (out.songs[k] = { p: 0, sec: 0, t: s.t, a: s.a, src: s.src });
      g.p += +s.p || 0; g.sec += +s.sec || 0;
    });
    Object.entries(d.artists || {}).forEach(([k, v]) => { out.artists[k] = (out.artists[k] || 0) + (+v || 0); });
    Object.entries(d.genres || {}).forEach(([k, v]) => { out.genres[k] = (out.genres[k] || 0) + (+v || 0); });
  });
  return out;
}
function statsWeekRows() {
  const rows = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i);
    const rec = stats.days[dayKey(d)];
    rows.push({
      label: d.toLocaleDateString('tr-TR', { weekday: 'short' }),
      sec: (rec && rec.sec) || 0, plays: (rec && rec.plays) || 0, isToday: i === 0
    });
  }
  return rows;
}
const topN = (obj, n) => Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, n);
function fmtLong(sec) {
  const s = Math.round(sec || 0);
  if (s < 60) return `${s} sn`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} dk`;
  const h = Math.floor(m / 60), rm = m % 60;
  return rm ? `${h} sa ${rm} dk` : `${h} sa`;
}

function renderStats() {
  const body = $('#stats-body');
  if (!body) return;
  const sum = statsSum();
  const week = statsWeekRows();
  const weekSec = week.reduce((a, r) => a + r.sec, 0);
  const today = stats.days[dayKey()] || { sec: 0, plays: 0 };
  const activeDays = Object.keys(stats.days).length;

  if (!activeDays || (!sum.sec && !sum.plays)) {
    body.innerHTML = `<div class="stats-empty"><i data-lucide="bar-chart-3"></i>
      <b>Henüz veri yok</b>
      <p>Bir parça çalınca günlük ve haftalık özetin, en çok dinlediklerin burada birikmeye başlar.</p></div>`;
    icons();
    return;
  }

  const topSongs = Object.entries(sum.songs).sort((a, b) => b[1].sec - a[1].sec).slice(0, 5);
  const topArtists = topN(sum.artists, 5);
  const topGenres = topN(sum.genres, 5);
  const genreTotal = topGenres.reduce((a, [, v]) => a + v, 0) || 1;
  const maxDay = Math.max(1, ...week.map(r => r.sec));

  const bars = week.map(r => `
    <div class="sw-col${r.isToday ? ' is-today' : ''}" title="${esc(r.label)} · ${fmtLong(r.sec)} · ${r.plays} parça">
      <span class="sw-val">${r.sec >= 60 ? Math.round(r.sec / 60) + '′' : ''}</span>
      <span class="sw-bar" style="height:${Math.max(3, Math.round((r.sec / maxDay) * 100))}%"></span>
      <span class="sw-day">${esc(r.label)}</span>
    </div>`).join('');

  const songRows = topSongs.map(([k, s], i) => `
    <div class="stat-row">
      <b>${i + 1}</b>
      <span class="sr-text"><em>${esc(s.t || 'Parça')}</em><small>${esc(s.a || '—')}${s.src === 'local' ? ' · yerel' : ''} · ${s.p}× çalındı</small></span>
      <span class="sr-val">${fmtLong(s.sec)}</span>
    </div>`).join('');

  const artistRows = topArtists.map(([name, sec], i) => `
    <div class="stat-row">
      <b>${i + 1}</b>
      <span class="sr-text"><em>${esc(name)}</em></span>
      <span class="sr-val">${fmtLong(sec)}</span>
    </div>`).join('');

  const genreRows = topGenres.map(([g, sec]) => `
    <div class="stat-row">
      <span class="sr-text"><em>${esc(g)}</em><span class="sr-meter"><i style="width:${Math.max(3, Math.round((sec / genreTotal) * 100))}%"></i></span></span>
      <span class="sr-val">%${Math.round((sec / genreTotal) * 100)}</span>
    </div>`).join('');

  body.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card"><span>Toplam dinleme</span><strong>${fmtLong(sum.sec)}</strong><small>${activeDays} günlük veri</small></div>
      <div class="stat-card"><span>Bu hafta</span><strong>${fmtLong(weekSec)}</strong><small>son 7 gün</small></div>
      <div class="stat-card"><span>Bugün</span><strong>${fmtLong(today.sec)}</strong><small>${today.plays || 0} parça çalındı</small></div>
      <div class="stat-card"><span>Toplam çalma</span><strong>${sum.plays}</strong><small>parça başlatma</small></div>
    </div>

    <div class="section-title stats-title">Günlük özet <span class="muted">· son 7 gün (dakika)</span></div>
    <div class="sw-chart">${bars}</div>

    <div class="stats-cols">
      <div class="stats-col">
        <div class="section-title">En çok dinlenen şarkılar</div>
        ${songRows || '<p class="hint-text">Kayıt yok</p>'}
      </div>
      <div class="stats-col">
        <div class="section-title">Sık dinlediğin sanatçılar</div>
        ${artistRows || '<p class="hint-text">Kayıt yok</p>'}
      </div>
      <div class="stats-col">
        <div class="section-title">Tür dağılımı</div>
        ${genreRows || '<p class="hint-text">Kayıt yok</p>'}
      </div>
    </div>

    <p class="hint-text mt-3">Özet yalnız bu cihazın <code>localStorage</code>'ında tutulur (fw.stats); bulut yok, paylaşım yok. Sayaçlar oynatıcı cihazda işlenir.</p>`;
  icons();
}

function bindStats() {
  const open = () => { statsLoad(); renderStats(); openModal('stats-modal'); };
  const b = $('#btn-wrapped'); if (b) b.addEventListener('click', () => { closeSidebar(); open(); });
  const tp = $('#btn-stats-top'); if (tp) tp.addEventListener('click', open);
  const rs = $('#btn-stats-reset');
  if (rs) rs.addEventListener('click', async () => {
    if (!Object.keys(stats.days).length) { toast('Silinecek kayıt yok'); return; }
    if (!await confirmDialog({ title: 'İstatistikleri sıfırla', text: 'Dinleme istatistiklerin tamamen silinsin mi? Bu işlem geri alınamaz.' })) return;
    stats.days = {}; stats.lastKey = ''; stats.lastTick = 0;
    store.set('stats', {});
    renderStats();
    toast('İstatistikler temizlendi');
  });
  /* sekme kapanırken / gizlenirken sayaçlar anında yazılsın */
  window.addEventListener('pagehide', () => statsSave(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) statsSave(true); });
}

