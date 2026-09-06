// Tiny i18n helper shared by the content script surfaces.
//
// Strings for the onboarding tour, the rating card and the SidePDF promo live
// in _locales/<lang>/messages.json. Chrome falls back to the default locale
// (en) on its own when a key is missing from the user's language, so the only
// failure this guards against is a key that does not exist at all: in that case
// it returns the key itself, which is obvious in testing rather than blank.

function jlText(key, substitutions) {
  try {
    const message = chrome.i18n.getMessage(key, substitutions);
    return message || key;
  } catch (_) {
    return key;
  }
}

if (typeof window !== 'undefined') {
  window.jlText = jlText;
}
