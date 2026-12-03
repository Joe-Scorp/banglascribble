// public/js/announcement.js
// Homepage announcement strip. Content comes from /api/announcements (managed in the admin dashboard).
// Short text is shown still; text too long for the strip scrolls slowly (never if the player prefers reduced motion).
window.AnnouncementBar = (function () {
  const el = document.getElementById('announcement');
  const viewport = el && el.querySelector('.announce-viewport');
  const text = document.getElementById('announce-text');
  const closeBtn = document.getElementById('announce-close');
  let data = null;

  const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dismissKey = () => 'bs_ann_' + data.id + '_' + new Date(data.updated_at).getTime();
  const isDismissed = () => { try { return sessionStorage.getItem(dismissKey()) === '1'; } catch (e) { return false; } };

  function render() {
    if (!el) return;
    if (!data || isDismissed()) { el.classList.add('hidden'); return; }
    const msg = I18N.lang === 'en' ? (data.text_en || data.text_bn) : (data.text_bn || data.text_en);
    if (!msg) { el.classList.add('hidden'); return; }
    text.textContent = msg;               // textContent: announcement text can never run as HTML
    text.className = 'announce-text';
    text.style.removeProperty('--announce-secs');
    el.classList.remove('hidden');
    // measure after the strip is visible
    requestAnimationFrame(() => {
      if (text.scrollWidth <= viewport.clientWidth) return;       // fits: stays still
      if (reduced()) { text.classList.add('wrap'); return; }      // no motion: wrap onto more lines instead
      text.classList.add('scroll');
      text.style.setProperty('--announce-secs', Math.max(14, Math.round(msg.length * 0.22)) + 's');
    });
  }

  async function load() {
    try {
      const r = await fetch('/api/announcements', { cache: 'no-store' });
      const j = await r.json();
      data = j.announcement || null;
    } catch (e) { /* keep what we have */ }
    render();
  }

  if (closeBtn) closeBtn.addEventListener('click', () => {
    if (data) { try { sessionStorage.setItem(dismissKey(), '1'); } catch (e) { /* ignore */ } }
    el.classList.add('hidden');
  });
  window.addEventListener('resize', () => { if (data) render(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  load();
  setInterval(load, 5 * 60 * 1000);

  return { render, load };
})();
