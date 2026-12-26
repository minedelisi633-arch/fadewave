/* FadeWave — Document Picture-in-Picture yardımcıları
   Hem ana pencere (js/04-queue-lists.js) hem de pop-out belgesi (popout.js)
   kullanır. Amaç: popout.html'i PiP penceresine yazarken
   - göreli style.css / popout.js yollarını <base> ile düzeltmek,
   - ana sayfanın o anki tema CSS değişkenlerini PiP belgesine taşımak,
   - pencere boyutunu tek yerden istemek. */
(function () {
  'use strict';

  /* style.css'te tanımlı olmasa bile her temada gereken çekirdek değişkenler */
  const KNOWN_VARS = ['--bg', '--text', '--muted', '--border', '--surface', '--surface-2',
    '--surface-3', '--accent', '--accent-ink', '--font'];

  function supported() {
    return !!(window.documentPictureInPicture &&
      typeof window.documentPictureInPicture.requestWindow === 'function');
  }

  /* style.css'teki tüm --özel değişken adlarını topla (tema blokları dahil) */
  function varNames() {
    const names = new Set(KNOWN_VARS);
    for (const sheet of Array.from(document.styleSheets || [])) {
      let rules = null;
      try { rules = sheet.cssRules; } catch (e) { continue; }   // çapraz kaynak: atla
      const walk = list => {
        for (const r of Array.from(list || [])) {
          if (r.style && r.style.cssText) {
            const found = r.style.cssText.match(/--[A-Za-z0-9_-]+(?=\s*:)/g);
            if (found) found.forEach(n => names.add(n));
          }
          if (r.cssRules) walk(r.cssRules);
        }
      };
      walk(rules);
    }
    return names;
  }

  /* O an yürürlükte olan değerleri (tema dahil) tek bir <style> olarak döndür */
  function varsStyle() {
    const cs = getComputedStyle(document.documentElement);
    const decl = [];
    varNames().forEach(n => {
      const v = cs.getPropertyValue(n).trim();
      if (v) decl.push(n + ':' + v);
    });
    if (!decl.length) return '';
    return '<style id="fw-pip-vars">:root{' + decl.join(';') + '}</style>';
  }

  /* Popup HTML'ini PiP belgesine hazırla: base + PiP bayrağı + tema değişkenleri */
  function prepare(html) {
    const base = new URL('.', location.href).href;
    const inject = '<head><base href="' + base + '">' +
      '<script>window.__fwPip=true;window.__fwBase=' + JSON.stringify(base) + ';<\/script>' +
      varsStyle();
    return html.indexOf('<head>') >= 0 ? html.replace('<head>', inject) : html;
  }

  /* PiP penceresi aç ve içine popout.html'i yaz. Kullanıcı etkinliğiyle çağrılmalı. */
  async function open(opts) {
    const o = opts || {};
    if (!supported()) return null;
    /* Bir belgede tek PiP penceresi olur; yeni istek eskisini kapatır.
       Zaten açıksa onu geri ver — belgeyi yeniden yazmak oynatıcıyı boşaltırdı. */
    const live = window.documentPictureInPicture.window;
    if (live && !live.closed) { try { live.focus(); } catch (e) {} return live; }
    const w = await window.documentPictureInPicture.requestWindow({
      width: Math.max(200, o.width || 380),
      height: Math.max(100, o.height || 140)
    });
    /* Güvenlik: bir tarayıcı kendi penceresini döndürürse ana sayfayı ezmeyelim. */
    if (!w || w === window) return null;
    w.__fwPip = true;
    const url = new URL('popout.html', location.href).href;
    const html = await fetch(url, { cache: 'no-store' }).then(r => r.text());
    try {
      w.document.open();
      w.document.write(prepare(html));
      w.document.close();
    } catch (e) {
      try { w.close(); } catch (e2) {}
      return null;
    }
    const theme = document.documentElement.getAttribute('data-theme');
    if (theme) {
      try { w.document.documentElement.setAttribute('data-theme', theme); } catch (e) {}
    }
    return w;
  }

  window.fwPip = { supported: supported, open: open, prepare: prepare, varsStyle: varsStyle };
})();
