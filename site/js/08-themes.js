/* FadeWave — 08-themes.js
   tema tanımları, tema uygulama, tema vitrini
   app.js'ten bölündü; dosya sırası index.html'deki script sırasıdır (paylaşılan global kapsam). */

/* ------------------------------ 11. Temalar ----------------------------- */
/* Hazır temalar tek listede: koyu–nötr–canlı–açık dengeli bir vitrin.
   Kullanıcının oluşturduğu temalar ayrı anahtarda saklanır ("custom:<id>"). */
const THEMES = [
  { id: 'midnight', name: 'Midnight', sw: 'linear-gradient(135deg,#0b1220,#38bdf8)', hint: 'Gece mavisi, sakin' },
  { id: 'oled', name: 'OLED Black', sw: 'linear-gradient(135deg,#050505,#00e676)', hint: 'Saf siyah, pil dostu' },
  { id: 'neon', name: 'Neon Aura', sw: 'linear-gradient(135deg,#a855f7,#22d3ee)', hint: 'Mor–turkuaz ışıma' },
  { id: 'ocean', name: 'Deep Ocean', sw: 'linear-gradient(135deg,#14c8c8,#6fe3ff)', hint: 'Lacivert–teal' },
  { id: 'forest', name: 'Forest', sw: 'linear-gradient(135deg,#0b1a12,#7ee787)', hint: 'Koyu yeşil, huzurlu' },
  { id: 'mono', name: 'Mono', sw: 'linear-gradient(135deg,#17181c,#f4f4f6)', hint: 'Grafit, nötr' },
  { id: 'spotify', name: 'Spotify Classic', sw: '#1db954', hint: 'Koyu gri, yeşil' },
  { id: 'sunset', name: 'Retro Sunset', sw: 'linear-gradient(135deg,#ff5f9e,#ffb86b)', hint: 'Pembe–turuncu' },
  { id: 'flare', name: 'Neon Orange', sw: 'linear-gradient(135deg,#ff6a00,#ffb020)', hint: 'Sıcak turuncu' },
  { id: 'vaporwave', name: 'Vaporwave', sw: 'linear-gradient(135deg,#ff69b4,#50dcff)', hint: '80’ler neonu' },
  { id: 'cyberpunk', name: 'Cyberpunk', sw: 'linear-gradient(135deg,#ff2ea6,#00b0ff)', hint: 'Magenta ve mavi' },
  { id: 'amethyst', name: 'Amethyst', sw: 'linear-gradient(135deg,#9b6bff,#ffa6d2)', hint: 'Derin mor' },
  { id: 'cyber', name: 'Cyber Yellow', sw: 'linear-gradient(135deg,#ffd600,#ff9100)', hint: 'Amber' },
  { id: 'sakura', name: 'Sakura Pink', sw: 'linear-gradient(135deg,#ff9ec4,#d9b8ff)', hint: 'Açık tema' },
  { id: 'linen', name: 'Linen', sw: 'linear-gradient(135deg,#f4efe6,#c2703f)', hint: 'Açık, sıcak' }
];
const THEME_IDS = THEMES.map(t => t.id);
const DEFAULT_THEME = 'midnight';
const CUSTOM_THEME_KEY = 'customThemes';
/* Özel temanın satır içi yazdığı değişkenler: hazır temaya dönünce silinir */
const CUSTOM_VARS = ['--bg', '--blob-1', '--blob-2', '--surface', '--surface-2', '--surface-3',
  '--border', '--text', '--muted', '--accent', '--accent-2', '--accent-ink', '--glow', '--amb-1'];

function customThemes() {
  const list = store.get(CUSTOM_THEME_KEY, []);
  return (Array.isArray(list) ? list : []).filter(t => t && t.id && hexToRgb(t.bg) && hexToRgb(t.accent));
}
function saveCustomThemes(list) { store.set(CUSTOM_THEME_KEY, list); }
function themeById(id) {
  if (String(id || '').startsWith('custom:')) return customThemes().find(t => 'custom:' + t.id === id) || null;
  return THEMES.find(t => t.id === id) || null;
}

let themeFadeTimer = 0;   /* tema renk geçişi penceresi (tek zamanlayıcı) */
function applyTheme(name, save = true, animate = true) {
  const found = themeById(name);
  const custom = found && String(name).startsWith('custom:') ? found : null;
  state.theme = custom ? 'custom:' + custom.id : (THEME_IDS.includes(name) ? name : DEFAULT_THEME);
  const root = document.documentElement;
  const firstPaint = !animate || root.getAttribute('data-theme') === null;
  if (custom) {
    root.setAttribute('data-theme', 'custom');
    const vars = themeVars(custom);
    Object.keys(vars).forEach(k => root.style.setProperty(k, vars[k]));
  } else {
    CUSTOM_VARS.forEach(k => root.style.removeProperty(k));
    root.setAttribute('data-theme', state.theme);
  }
  /* Kullanıcının kendi vurgu rengi varsa temanın üstünde kalır */
  const acc = store.get('accent', '');
  if (acc && hexToRgb(acc)) applyAccent(acc, false);
  $$('.theme-chip').forEach(c => c.classList.toggle('is-active', c.dataset.theme === state.theme));
  /* Renk geçişi: sınıf yalnız kısa pencere için eklenir (320ms).
     İlk boyamada eklenmez; üst üste tema değişiminde sayaç yenilenir. */
  if (!firstPaint) {
    root.classList.add('theme-fade');
    clearTimeout(themeFadeTimer);
    themeFadeTimer = setTimeout(() => root.classList.remove('theme-fade'), 320);
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
  if (meta && bg) meta.setAttribute('content', bg);
  if (save) store.set('theme', state.theme);
}

function renderThemeGrid() {
  const grid = $('#theme-grid');
  if (!grid) return;
  const chips = THEMES.map(t => `<button class="theme-chip" data-theme="${t.id}" title="${esc(t.hint)}">
      <span class="sw" style="background:${t.sw}"></span>${esc(t.name)}
    </button>`);
  const customs = customThemes().map(t => `<div class="theme-chip custom" data-theme="custom:${t.id}" role="button" tabindex="0" title="${esc(t.hint || 'Kendi teman')}">
      <span class="sw" style="background:linear-gradient(135deg,${t.bg},${t.accent})"></span>${esc(t.name)}
      <button class="tc-del" data-del="${t.id}" title="Temayı sil" aria-label="${esc(t.name)} temasını sil"><i data-lucide="x"></i></button>
    </div>`);
  grid.innerHTML = chips.join('') +
    (customs.length ? `<p class="theme-sub">Kendi temaların</p>${customs.join('')}` : '');
  $$('.theme-chip').forEach(c => c.classList.toggle('is-active', c.dataset.theme === state.theme));
  icons();
}

function deleteCustomTheme(id) {
  saveCustomThemes(customThemes().filter(t => t.id !== id));
  if (state.theme === 'custom:' + id) applyTheme(DEFAULT_THEME);
  renderThemeGrid();
  toast('Tema silindi');
}

function bindThemes() {
  const grid = $('#theme-grid');
  if (!grid) return;
  grid.addEventListener('click', e => {
    const del = e.target.closest('.tc-del');
    if (del) { e.stopPropagation(); deleteCustomTheme(del.dataset.del); return; }
    const chip = e.target.closest('.theme-chip');
    if (!chip) return;
    applyTheme(chip.dataset.theme);
    const t = themeById(chip.dataset.theme);
    toast(`Tema: ${t ? t.name : chip.textContent.trim()}`);
  });
  grid.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const chip = e.target.closest('.theme-chip.custom');
    if (!chip) return;
    e.preventDefault();
    applyTheme(chip.dataset.theme);
  });
}

