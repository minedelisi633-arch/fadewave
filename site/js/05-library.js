/* FadeWave — 05-library.js
   yerel dosyalar, kapak ve etiket okuma
   app.js'ten bölündü; dosya sırası index.html'deki script sırasıdır (paylaşılan global kapsam). */

/* ---------------------------- 6. Yerel dosyalar ------------------------- */
/* Yerel dosya adı → sanatçı/şarkı. Söz araması ve listede görünen ad aynı
   temizlikten geçer:
     "01 - Ariana Grande - positions (official audio).mp3" → positions / Ariana Grande
     "comfort song 4 u (official visualizer).m4a"          → comfort song 4 u / bilinmiyor
     "SAME THING - The Kid LAROI.mp3"                     → SAME THING / The Kid LAROI */
function parseName(fileName) {
  let base = String(fileName || '').replace(/\.[^.]+$/, '').replace(/\s{2,}/g, ' ').trim();
  /* "The Weeknd_Blinding Lights" → alt çizgi tek başına ayraç yerine geçsin
     (birden fazla alt çizgi grubu varsa boşluk sayılır) */
  if (!/\s[-–—|·]\s/.test(base) && (base.match(/_+/g) || []).length === 1) {
    base = base.replace(/_+/, ' - ');
  }
  base = base.replace(/_/g, ' ');
  /* track numarası: "01. ", "01 - ", "[01] ", "(01) " */
  const noTrack = base.replace(LEAD_TRACKNO, ' ').trim();
  base = noTrack || base;
  if (/^\d{1,3}\s+/.test(base) && /\s[-–—]\s/.test(base)) base = base.replace(/^\d{1,3}\s+/, '');
  base = cleanTitle(base) || base;
  /* ayraçlı parçalara böl: " - ", " – ", " | ", " · " */
  const parts = base.split(/\s+[-–—|·]\s+/).map(s => s.trim()).filter(Boolean);
  const noisyArtist = s => /official|visuali[sz]er|lyric|audio|video|topic|vevo/i.test(String(s || ''));
  if (parts.length >= 2) {
    let artist = parts[0], title = parts.slice(1).join(' - ').trim();
    if (noisyArtist(artist) || !titleKey(artist)) { title = parts.join(' - ').trim(); artist = ''; }
    /* "Şarkı - Sanatçı" dosya adlarında sağ taraf kısa ve tek sözcüklüyse
       ters çevirmek yerine olduğu gibi bırak: ayırt edici bir sinyal yok. */
    return { artist: artist || 'Bilinmeyen sanatçı', title: title || base };
  }
  return { artist: 'Bilinmeyen sanatçı', title: base };
}

function readMeta(file) {
  return new Promise(res => {
    const url = URL.createObjectURL(file);
    const a = new Audio();
    let done = false;
    const finish = dur => { if (done) return; done = true; URL.revokeObjectURL(url); res({ duration: Math.round(dur) || 0 }); };
    a.preload = 'metadata';
    a.onloadedmetadata = () => finish(a.duration);
    a.onerror = () => finish(0);
    setTimeout(() => finish(0), 9000);
    a.src = url;
  });
}

/* ------------------- Gömülü kapak fotoğrafı (album art) ------------------
   Kapak, etiketin içinde durur ve dosyadan YALNIZ gerekli aralıklar okunarak
   çıkarılır (10 MB'lık parça belleğe alınmaz):
     • MP3/AAC+ID3v2 → APIC (v2.2'de PIC)
     • FLAC → PICTURE meta bloğu
     • M4A/MP4 → moov/udta/meta/ilst/covr
     • OGG/Opus → Vorbis yorumunda METADATA_BLOCK_PICTURE (base64)
   Bulunan kapak 640 px'e küçültülüp IndexedDB'ye blob olarak yazılır; liste,
   mini çubuk, tam ekran oynatıcı ve kilit ekranı aynı görseli kullanır. */
const coverUrls = new Map();          // track.key → object URL (oturum)

function coverUrl(t) {
  if (!t) return '';
  if (t.thumb) return t.thumb;                       // YouTube kapağı vb.
  if (t.source !== 'local') return '';
  const key = t.key || ('local:' + t.id);
  const cached = coverUrls.get(key);
  if (cached) return cached;
  const rec = t.cover ? t : state.library.find(r => r.id === t.id);
  if (!rec || !rec.cover) return '';
  const u = URL.createObjectURL(rec.cover);
  coverUrls.set(key, u);
  return u;
}
function dropCoverUrl(key) {
  const u = coverUrls.get(key);
  if (u) { URL.revokeObjectURL(u); coverUrls.delete(key); }
}

/* Kapaksız parçalar için şık yer tutucu: parçaya göre tonlanan yumuşak
gradyan + nota ikonu (aynı parça her zaman aynı rengi alır). */
function artHue(t) {
  const s = ((t && t.title) || 'fadewave') + ((t && t.artist) || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h) % 360;
}
function artPh(t) {
  return `<span class="art-ph" style="--ph:${artHue(t)}" aria-hidden="true">` +
    `<i data-lucide="${t && t.source === 'local' ? 'disc-3' : 'music-2'}"></i></span>`;
}

const bAscii = (b, off, len) => {
  let s = '';
  const end = Math.min(b.length, off + len);
  for (let i = Math.max(0, off); i < end; i++) s += String.fromCharCode(b[i]);
  return s;
};
const b32 = (b, o) => (((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0);
const bSync = (b, o) => (((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f));

async function fileBytes(file, off, len) {
  const end = Math.min(file.size, off + Math.max(0, len));
  if (end <= off) return new Uint8Array(0);
  return new Uint8Array(await file.slice(off, end).arrayBuffer());
}
function sniffMime(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57) return 'image/webp';
  return 'image/jpeg';
}
const imageBlob = b => new Blob([b], { type: sniffMime(b) });

/* ID3v2: APIC (v2.3/2.4) veya PIC (v2.2) çerçevesi */
async function coverId3(file) {
  const h = await fileBytes(file, 0, 10);
  if (h.length < 10 || bAscii(h, 0, 3) !== 'ID3') return null;
  const ver = h[3];
  if (ver < 2 || ver > 4) return null;
  const size = bSync(h, 6);
  if (size < 20) return null;
  const tag = await fileBytes(file, 10, Math.min(size, 4 << 20));
  const idLen = ver === 2 ? 3 : 4;
  const headLen = ver === 2 ? 6 : 10;
  const okId = ver === 2 ? /^[A-Z0-9]{3}$/ : /^[A-Z0-9]{4}$/;
  let p = 0;
  if (ver >= 3 && (h[5] & 0x40)) {                    // genişletilmiş başlık
    const ext = ver === 4 ? bSync(tag, 0) : b32(tag, 0);
    if (ext > 0 && ext < tag.length) p = ext;
  }
  for (let guard = 0; guard < 256 && p + headLen <= tag.length; guard++) {
    const id = bAscii(tag, p, idLen);
    if (!okId.test(id)) break;
    const fs = ver === 2 ? ((tag[p + 3] << 16) | (tag[p + 4] << 8) | tag[p + 5])
      : ver === 4 ? bSync(tag, p + 4) : b32(tag, p + 4);
    const body = p + headLen, bend = body + fs;
    if (fs <= 0 || bend > tag.length) break;
    if (id === 'APIC' || id === 'PIC') {
      const enc = tag[body];
      let q = body + 1;
      if (id === 'APIC') {                             // mime + resim türü
        let z = q;
        while (z < bend && tag[z] !== 0) z++;
        q = z + 2;
      } else q += 4;                                   // 'JPG' + tür baytı
      /* açıklama: UTF-16 kodlamada çift, diğerlerinde tek bayt sonlandırıcı */
      if (enc === 1 || enc === 2) {
        while (q + 1 < bend && !(tag[q] === 0 && tag[q + 1] === 0)) q += 2;
        q += 2;
      } else {
        while (q < bend && tag[q] !== 0) q++;
        q += 1;
      }
      if (q < bend - 8) return imageBlob(tag.subarray(q, bend));
    }
    p = bend;
  }
  return null;
}

/* FLAC PICTURE / Vorbis METADATA_BLOCK_PICTURE ortak yapısı */
function flacPicture(b) {
  if (b.length < 8) return null;
  let p = 4;                                           // resim türü
  const mimeLen = b32(b, p); p += 4;
  if (mimeLen < 0 || p + mimeLen > b.length) return null;
  p += mimeLen;
  const descLen = b32(b, p); p += 4;
  if (descLen < 0 || p + descLen + 20 > b.length) return null;
  p += descLen + 16;                                   // genişlik/yükseklik/derinlik/renk
  const dataLen = b32(b, p); p += 4;
  if (dataLen <= 8 || p + dataLen > b.length) return null;
  return imageBlob(b.subarray(p, p + dataLen));
}

async function coverFlac(file) {
  let off = 4;                                         // 'fLaC' doğrulandı
  for (let guard = 0; guard < 512; guard++) {
    const bh = await fileBytes(file, off, 4);
    if (bh.length < 4) break;
    const last = !!(bh[0] & 0x80), type = bh[0] & 0x7f;
    const len = (bh[1] << 16) | (bh[2] << 8) | bh[3];
    if (type === 6) return flacPicture(await fileBytes(file, off + 4, Math.min(len, 8 << 20)));
    if (last || len <= 0) break;
    off += 4 + len;
  }
  return null;
}

/* MP4 atom yürüyücüsü: (başlangıç, bitiş) aralığındaki kardeş atomlar */
function mp4Atoms(b, off, end) {
  const out = [];
  while (off + 8 <= end) {
    let size = b32(b, off), hdr = 8;
    const type = bAscii(b, off + 4, 4);
    if (size === 1) {
      if (off + 16 > end) break;
      size = b32(b, off + 8) * 4294967296 + b32(b, off + 12);
      hdr = 16;
    } else if (size === 0) size = end - off;
    if (size < hdr || off + size > end) break;
    out.push({ type, start: off + hdr, end: off + size });
    off += size;
  }
  return out;
}

async function coverMp4(file) {
  let off = 0, moov = null;
  for (let guard = 0; guard < 4096 && off + 8 <= file.size; guard++) {
    const h = await fileBytes(file, off, 16);
    if (h.length < 8) break;
    let size = b32(h, 0);
    const type = bAscii(h, 4, 4);
    if (size === 1 && h.length >= 16) size = b32(h, 8) * 4294967296 + b32(h, 12);
    else if (size === 0) size = file.size - off;
    if (size < 8) break;
    if (type === 'moov') { moov = { off, size }; break; }
    off += size;
  }
  if (!moov || moov.size > (12 << 20)) return null;
  const b = await fileBytes(file, moov.off, moov.size);
  const pick = (list, type) => list.find(a => a.type === type) || null;
  const mv = pick(mp4Atoms(b, 0, b.length), 'moov');
  if (!mv) return null;
  const kids = mp4Atoms(b, mv.start, mv.end);
  let meta = pick(kids, 'meta');
  const udta = pick(kids, 'udta');
  if (!meta && udta) meta = pick(mp4Atoms(b, udta.start, udta.end), 'meta');
  if (!meta) return null;
  /* meta bir 'full box': ilk 4 bayt sürüm + bayraklar */
  const ilst = pick(mp4Atoms(b, meta.start + 4, meta.end), 'ilst');
  if (!ilst) return null;
  const covr = pick(mp4Atoms(b, ilst.start, ilst.end), 'covr');
  if (!covr) return null;
  const data = mp4Atoms(b, covr.start, covr.end).find(a => a.type === 'data');
  if (!data || data.end - data.start < 12) return null;
  return imageBlob(b.subarray(data.start + 8, data.end));
}

async function coverOgg(file) {
  const b = await fileBytes(file, 0, Math.min(file.size, 512 << 10));
  const KEY = 'METADATA_BLOCK_PICTURE=';
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  const at = s.indexOf(KEY);
  if (at < 0) return null;
  let e = at + KEY.length;
  while (e < s.length && /[A-Za-z0-9+/=]/.test(s[e])) e++;
  try {
    const bin = atob(s.slice(at + KEY.length, e));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return flacPicture(bytes);
  } catch (e2) { return null; }
}

/* Kapak 640 px'e küçültülür (bellek/DB şişmesin); çözülemezse ham blob kalır */
async function shrinkCover(blob) {
  try {
    if (!blob || blob.size < 12) return null;
    if (blob.size < 24 * 1024) return blob;             // zaten küçük
    const bmp = await createImageBitmap(blob);
    const max = 640;
    const sc = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * sc)), h = Math.max(1, Math.round(bmp.height * sc));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    cv.getContext('2d').drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    const out = await new Promise(r => cv.toBlob(r, 'image/webp', 0.86));
    return out && out.size ? out : blob;
  } catch (e) { return blob; }
}

async function readCover(file) {
  try {
    if (!file || !file.size) return null;
    const h = await fileBytes(file, 0, 12);
    const magic = bAscii(h, 0, 4);
    /* MP4'te tür 4. bayttan başlar (ilk 4 bayt atom boyutu) */
    const box = bAscii(h, 4, 4);
    let blob = null;
    if (magic.slice(0, 3) === 'ID3') blob = await coverId3(file);
    else if (magic === 'fLaC') blob = await coverFlac(file);
    else if (magic === 'OggS') blob = await coverOgg(file);
    else if (/^(ftyp|moov|mdat|free|wide|skip|uuid)$/.test(box)) blob = await coverMp4(file);
    return blob ? await shrinkCover(blob) : null;
  } catch (e) { return null; }
}

/* ------------------ Gömülü metin etiketleri (sanatçı/şarkı) ---------------
   Dosya adı tek başına belirsiz kaldığında ("SAME THING - The Kid LAROI.mp3"
   hangisi sanatçı?) doğru yanıtı etiket verir. Desteklenen:
     • MP3/ID3v2 → TIT2 / TPE1 (v2.2: TT2 / TP1)
     • M4A/MP4  → moov/udta/meta/ilst: ©nam, ©ART, aART
     • FLAC/OGG → Vorbis yorumu: TITLE, ARTIST
   Yalnız dosyanın başındaki sınırlı bölüm okunur. */
function tagText(bytes, enc) {
  try {
    let b = bytes;
    if (enc === 1 || enc === 2) {
      let be = enc === 2;
      if (enc === 1 && b.length >= 2) {              // BOM yönü belirler
        if (b[0] === 0xff && b[1] === 0xfe) { be = false; b = b.subarray(2); }
        else if (b[0] === 0xfe && b[1] === 0xff) { be = true; b = b.subarray(2); }
      }
      let s = '';
      for (let i = 0; i + 1 < b.length; i += 2) {
        const c = be ? ((b[i] << 8) | b[i + 1]) : ((b[i + 1] << 8) | b[i]);
        if (!c) break;
        s += String.fromCharCode(c);
      }
      return s;
    }
    let end = b.indexOf(0);
    if (end < 0) end = b.length;
    return new TextDecoder(enc === 3 ? 'utf-8' : 'iso-8859-1').decode(b.subarray(0, end));
  } catch (e) { return ''; }
}

async function tagsId3(file) {
  const h = await fileBytes(file, 0, 10);
  if (h.length < 10 || bAscii(h, 0, 3) !== 'ID3') return null;
  const ver = h[3];
  if (ver < 2 || ver > 4) return null;
  const tag = await fileBytes(file, 10, Math.min(bSync(h, 6), 1 << 20));
  const idLen = ver === 2 ? 3 : 4, headLen = ver === 2 ? 6 : 10;
  const slots = { TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TPE2: 'albumArtist', TP2: 'albumArtist' };
  const out = {};
  let p = 0;
  if (ver >= 3 && (h[5] & 0x40)) { const ext = ver === 4 ? bSync(tag, 0) : b32(tag, 0); if (ext > 0 && ext < tag.length) p = ext; }
  for (let guard = 0; guard < 512 && p + headLen <= tag.length; guard++) {
    const id = bAscii(tag, p, idLen);
    if (!/^[A-Z0-9]+$/.test(id)) break;
    const fs = ver === 2 ? ((tag[p + 3] << 16) | (tag[p + 4] << 8) | tag[p + 5])
      : ver === 4 ? bSync(tag, p + 4) : b32(tag, p + 4);
    const body = p + headLen, bend = body + fs;
    if (fs <= 0 || bend > tag.length) break;
    const slot = slots[id];
    if (slot && !out[slot]) out[slot] = tagText(tag.subarray(body + 1, bend), tag[body]).trim();
    p = bend;
  }
  return out;
}

async function tagsMp4(file) {
  let off = 0, moov = null;
  for (let guard = 0; guard < 4096 && off + 8 <= file.size; guard++) {
    const h = await fileBytes(file, off, 16);
    if (h.length < 8) break;
    let size = b32(h, 0);
    const type = bAscii(h, 4, 4);
    if (size === 1 && h.length >= 16) size = b32(h, 8) * 4294967296 + b32(h, 12);
    else if (size === 0) size = file.size - off;
    if (size < 8) break;
    if (type === 'moov') { moov = { off, size }; break; }
    off += size;
  }
  if (!moov || moov.size > (12 << 20)) return null;
  const b = await fileBytes(file, moov.off, moov.size);
  const pick = (list, type) => list.find(a => a.type === type) || null;
  const kids = mp4Atoms(b, 0, b.length);
  let meta = pick(kids, 'meta');
  const udta = pick(kids, 'udta');
  if (!meta && udta) meta = pick(mp4Atoms(b, udta.start, udta.end), 'meta');
  if (!meta) return null;
  const ilst = pick(mp4Atoms(b, meta.start + 4, meta.end), 'ilst');   // meta: sürüm+bayrak
  if (!ilst) return null;
  const items = mp4Atoms(b, ilst.start, ilst.end);
  const read = name => {
    const item = pick(items, name);
    if (!item) return '';
    const data = mp4Atoms(b, item.start, item.end).find(a => a.type === 'data');
    if (!data || data.end - data.start < 9) return '';
    const kind = b[data.start + 3];                  // 1 = UTF-8, 2 = UTF-16
    return tagText(b.subarray(data.start + 8, data.end), kind === 2 ? 1 : 3).trim();
  };
  return { title: read('\u00a9nam'), artist: read('\u00a9ART'), albumArtist: read('aART') };
}

async function tagsVorbis(file) {
  const b = await fileBytes(file, 0, Math.min(file.size, 512 << 10));
  const find = key => {
    const k = key + '=';
    for (let i = 0; i + k.length < b.length; i++) {
      let hit = true;
      for (let j = 0; j < k.length; j++) if (b[i + j] !== k.charCodeAt(j)) { hit = false; break; }
      if (!hit) continue;
      let e = i + k.length;
      while (e < b.length && b[e] !== 0 && b[e] !== 0x0a && b[e] !== 0x0d && e < i + k.length + 200) e++;
      try {
        const s = new TextDecoder('utf-8').decode(b.subarray(i + k.length, e)).replace(/[\u0000-\u001f]/g, '').trim();
        if (s) return s;
      } catch (err) { return ''; }
    }
    return '';
  };
  return { title: find('TITLE'), artist: find('ARTIST') };
}

async function readTags(file) {
  try {
    if (!file || !file.size) return null;
    const h = await fileBytes(file, 0, 12);
    const magic = bAscii(h, 0, 4), box = bAscii(h, 4, 4);
    let tags = null;
    if (magic.slice(0, 3) === 'ID3') tags = await tagsId3(file);
    else if (magic === 'fLaC' || magic === 'OggS') tags = await tagsVorbis(file);
    else if (/^(ftyp|moov|mdat|free|wide|skip|uuid)$/.test(box)) tags = await tagsMp4(file);
    if (!tags) return null;
    const title = cleanTitle(tags.title), artist = cleanTitle(tags.artist);
    return (title || artist) ? { title, artist, albumArtist: cleanTitle(tags.albumArtist) } : null;
  } catch (e) { return null; }
}

async function addFiles(files, opts) {
  opts = opts || {};
  const arr = Array.from(files || []);
  const ok = arr.filter(f => /^audio\//.test(f.type) || /\.(mp3|m4a|wav|ogg|flac|aac|opus)$/i.test(f.name));
  if (!ok.length) { toast('Desteklenmeyen dosya türü', 'err'); return; }
  let added = 0;
  const addedRecs = [];
  for (const f of ok) {
    /* süre ve kapak paralel okunur: 20 dosyalık toplu eklemede fark eder */
    const [{ duration }, cover, tags] = await Promise.all([readMeta(f), readCover(f), readTags(f)]);
    const parsed = parseName(f.name);
    /* etiket varsa dosya adından üstündür; sanatçı etikette yoksa ada döneriz */
    let artist = (tags && (tags.artist || tags.albumArtist)) || '';
    if (!artist) artist = parsed.artist;              // ada dön (gerekirse "Bilinmeyen sanatçı")
    let title = (tags && tags.title) || parsed.title;
    title = stripArtistPrefix(title, artist) || title;
    if (!title) title = parsed.title;
    const rec = {
      id: 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      title, artist, duration,
      type: f.type || 'audio/mpeg', size: f.size, name: f.name,
      source: 'local', key: '', addedAt: Date.now(), blob: f,
      cover: cover || null, coverScanned: true
    };
    rec.key = 'local:' + rec.id;
    rec.fp = fileFp({ name: f.name, size: f.size });   // söz eşleştirme parmak izi
    try {
      /* Aynı dosya daha önce eklendiyse kayıtlı sözleri hemen geri getir */
      const saved = await DB.lyrGet(rec.fp);
      if (saved && (saved.synced || saved.plain)) rec.lyrSaved = true;
      await DB.put(rec); state.library.unshift(rec); added++; addedRecs.push(rec);
      if (!saved || !(saved.synced || saved.plain)) autoMatchLyrics(rec);
    }
    catch (err) { console.error(err); toast('Dosya kaydedilemedi: ' + f.name, 'err'); }
  }
  renderLibrary();
  /* Liste detayından eklenen dosyalar aynı çağrıda o listeye de yazılır. */
  let target = null;
  if (opts.playlistId && addedRecs.length) {
    target = findPlaylist(opts.playlistId);
    if (target) {
      repairPlaylist(target);
      const have = new Set(target.items.map(x => x && x.key).filter(Boolean));
      addedRecs.forEach(rec => {
        const t = cleanTrack(Object.assign({ source: 'local' }, rec));
        if (t && t.key && !have.has(t.key)) { target.items.push(t); have.add(t.key); }
      });
      store.set('lastPl', target.id);
      savePlaylists();
      renderPlaylists();
    }
  }
  if (added) toast(target
    ? `${added} dosya “${target.name}” listesine eklendi`
    : `${added} dosya çevrimdışı kütüphaneye eklendi`);
  if (!opts.stay) setView('library');
}

/* Bu özellikten önce eklenmiş dosyalar: kapakları arka planda bir kez tara.
   Sonuç IndexedDB'ye yazılır, bir daha taranmaz (coverScanned). */
async function backfillCovers() {
  const todo = state.library.filter(r => r.blob && !r.coverScanned);
  if (!todo.length) return;
  let got = 0;
  for (const rec of todo) {
    rec.coverScanned = true;
    const cover = await readCover(rec.blob);
    if (cover) { rec.cover = cover; got++; }
    try { await DB.put(rec); } catch (e) {}
  }
  if (!got) return;
  renderLibrary();
  renderAllLists();
  const t = current();
  if (t && t.source === 'local') { renderNow(); if (fpOpen) syncFullPlayer(); }
}

/* Yüklenen yerel dosya için sözleri arka planda otomatik eşleştir ve kaydet */
async function autoMatchLyrics(rec) {
  if (!rec || rec.lyrTried) return;
  rec.lyrTried = true;
  const fp = rec.fp || fileFp(rec);
  if (!fp) return;
  const t = { key: 'ly:' + fp, source: 'local', title: rec.title, artist: rec.artist, duration: rec.duration || 0 };
  try {
    const res = await fetchLyrics(t, 'auto');   // Otomatik: LRCLIB → Netease
    if (res && (res.synced || res.plain)) {
      await DB.lyrPut(fp, {
        synced: res.synced || '', plain: res.plain || '', by: res.by || '',
        provider: res.provider || '', title: rec.title, artist: rec.artist
      });
      rec.lyrSaved = true;
      /* şu an bu dosya çalıyorsa sözleri anında göster */
      const cur = current();
      if (cur && cur.key === rec.key) loadLyrics(cur, true);
      toast(`Sözler bulundu ve eşlendi: “${rec.title}”`);
    }
  } catch (e) { /* sessiz: söz bulunamaması hata değildir */ }
}

async function deleteLocal(id) {
  const i = state.library.findIndex(r => r.id === id);
  if (i < 0) return;
  const rec = state.library[i];
  if (objUrls.has(rec.id)) { URL.revokeObjectURL(objUrls.get(rec.id)); objUrls.delete(rec.id); }
  dropCoverUrl('local:' + rec.id);
  dropCoverUrl(rec.key || '');
  state.library.splice(i, 1);
  await DB.del(id).catch(() => {});
  const qi = state.queue.findIndex(t => t.id === id);
  if (qi >= 0) {
    state.queue.splice(qi, 1);
    if (qi <= state.index) state.index = Math.max(-1, state.index - 1);
    saveQueue();
  }
  let dropped = 0;
  state.playlists.forEach(p => {
    const before = p.items.length;
    p.items = p.items.filter(t => t.key !== 'local:' + id);
    if (p.items.length !== before) dropped++;
  });
  if (dropped) savePlaylists();
  renderLibrary(); renderPlaylists();         // renderPlaylists → renderPlaylist + detay
  toast(dropped ? 'Dosya silindi (ilgili listelerden de çıkarıldı)' : 'Dosya silindi');
}

