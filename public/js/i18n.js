// public/js/i18n.js
// One small translator for the whole site. Texts live in locales/bn.js and locales/en.js.
//  - HTML:  data-i18n="key" (text)   data-i18n-placeholder / -title / -aria / -alt (attributes)
//  - JS:    I18N.t('key', { name: 'x' })
// To add a new text: add the key to BOTH locale files, then use it. Everything else is shared.
(function () {
  const SUPPORTED = ['bn', 'en'];
  const STORE_KEY = 'bs_lang';
  const listeners = [];
  let lang = 'bn';

  const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

  function pick() {
    try {
      const q = new URLSearchParams(location.search).get('lang');
      if (SUPPORTED.includes(q)) return q;
    } catch (e) { /* ignore */ }
    try {
      const s = localStorage.getItem(STORE_KEY);
      if (SUPPORTED.includes(s)) return s;
    } catch (e) { /* ignore */ }
    return 'bn'; // Bengali is the default
  }

  function t(key, params) {
    const dict = (window.LOCALES && window.LOCALES[lang]) || {};
    let s = dict[key];
    if (s === undefined) s = (window.LOCALES.bn || {})[key];
    if (s === undefined) return key;
    if (params) s = s.replace(/\{(\w+)\}/g, (m, k) => (params[k] !== undefined ? params[k] : m));
    return s;
  }

  // 12 -> "১২" in Bengali, "12" in English
  function num(n) {
    const s = String(n);
    return lang === 'bn' ? s.replace(/[0-9]/g, d => BN_DIGITS[+d]) : s;
  }

  function apply(root) {
    root = root || document;
    root.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.getAttribute('data-i18n')); });
    root.querySelectorAll('[data-i18n-placeholder]').forEach(el => el.setAttribute('placeholder', t(el.getAttribute('data-i18n-placeholder'))));
    root.querySelectorAll('[data-i18n-title]').forEach(el => el.setAttribute('title', t(el.getAttribute('data-i18n-title'))));
    root.querySelectorAll('[data-i18n-aria]').forEach(el => el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria'))));
    if (root === document) {
      document.documentElement.lang = lang;
      document.title = t('meta.title');
      const d = document.querySelector('meta[name="description"]');
      if (d) d.setAttribute('content', t('meta.desc'));
      document.querySelectorAll('.lang-btn').forEach(b => {
        const on = b.dataset.lang === lang;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
  }

  // persist=true: the player chose it; false: it was forced by a room link (not remembered)
  function setLang(next, persist) {
    if (!SUPPORTED.includes(next)) return;
    const changed = next !== lang;
    lang = next;
    if (persist) { try { localStorage.setItem(STORE_KEY, next); } catch (e) { /* ignore */ } }
    apply(document);
    if (changed) listeners.forEach(fn => { try { fn(lang); } catch (e) { console.error(e); } });
  }

  // keep ?lang= in the address bar in sync (without reloading) so a shared link opens the same language
  function syncUrl() {
    try {
      const u = new URL(location.href);
      u.searchParams.set('lang', lang);
      history.replaceState({}, document.title, u.toString());
    } catch (e) { /* ignore */ }
  }

  lang = pick();
  window.I18N = {
    t, num, apply, setLang, syncUrl,
    get lang() { return lang; },
    onChange(fn) { listeners.push(fn); },
    names() { return t('names').split(','); }
  };
})();
