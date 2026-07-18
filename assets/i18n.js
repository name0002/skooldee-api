/* ============================================================
   skooldee — lightweight i18n (TH default / EN opt-in)
   ------------------------------------------------------------
   Pattern: SOURCE-STRING-AS-KEY.
   The Thai text already in the code IS the lookup key. English
   lives in I18N.en keyed by that same Thai string. Any string
   that isn't wrapped or isn't translated simply stays Thai — so
   this layer can never break existing behaviour.

   Usage in JSX:
     t('เมนูหลัก')                       → 'Main menu' (en) / 'เมนูหลัก' (th)
     t('เหลือ {n} วัน', { n: 3 })        → 'เหลือ 3 วัน' / '3 days left'
   Toggle:
     setLang('en')  // persists + re-renders the whole app
   ============================================================ */
(function () {
  var STORE_KEY = 'skd-lang';
  var SUPPORTED = ['th', 'en'];

  function initial() {
    try {
      var saved = localStorage.getItem(STORE_KEY);
      if (saved && SUPPORTED.indexOf(saved) !== -1) return saved;
    } catch (e) {}
    return 'th';
  }

  window.I18N = window.I18N || { en: {} };
  window.__LANG = initial();

  try { document.documentElement.lang = window.__LANG; } catch (e) {}

  // interpolate {name} placeholders from a vars object
  function interp(str, vars) {
    if (!vars) return str;
    return str.replace(/\{(\w+)\}/g, function (m, k) {
      return vars[k] != null ? vars[k] : m;
    });
  }

  // t(source, vars?) — returns the translation for the active language,
  // falling back to the (Thai) source string when no translation exists.
  window.t = function (source, vars) {
    var lang = window.__LANG || 'th';
    var out = source;
    if (lang !== 'th') {
      var dict = window.I18N[lang];
      // note: an explicit '' translation is honoured (e.g. the Thai 'น.' o'clock
      // suffix renders as nothing in English). Only a missing key falls back to Thai.
      if (dict && dict[source] != null) out = dict[source];
    }
    return interp(out, vars);
  };

  // setLang(lang) — switch language, persist, and re-render the React tree.
  window.setLang = function (lang) {
    if (SUPPORTED.indexOf(lang) === -1) return;
    window.__LANG = lang;
    try { localStorage.setItem(STORE_KEY, lang); } catch (e) {}
    try { document.documentElement.lang = lang; } catch (e) {}
    // bumpData is defined in components.jsx; it re-renders every component
    // that uses useDataVersion() — which the top-level App does.
    if (typeof window.bumpData === 'function') window.bumpData();
  };

  window.getLang = function () { return window.__LANG || 'th'; };
})();
