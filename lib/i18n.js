// Interface strings. With the language set to "auto" Sip follows the browser through
// browser.i18n; with a language chosen (any in LANGUAGES) it loads that language's _locales file
// itself, so the choice works whatever language the browser is in.
//
// Sip's language codes are the _locales folder names (en, ar, pt_BR, zh_CN…); bcp47() gives the
// form web pages and Intl use (pt-BR, zh-CN).
//
// Messages use positional $1…$9 substitutions, and "$$" for a dollar sign, as browser.i18n does.
// plural(key, n) picks `${key}__${category}` with Intl.PluralRules (Arabic has all six).

const api = () => globalThis.browser ?? globalThis.chrome;

let messages = null;   // { key: { message } } when Sip loaded a language itself, else null
let locale = null;     // a code from LANGUAGES, when known without asking the browser

export const LANGUAGES = ['en', 'ar', 'fr', 'de', 'es', 'pt_BR', 'it', 'tr', 'ru', 'zh_CN', 'ja'];

export const bcp47 = lang => lang.replace('_', '-');

// The supported language for a browser or Intl locale ("fr-FR" -> fr, "pt-BR" -> pt_BR,
// "zh-Hans-CN" -> zh_CN), or English when Sip doesn't speak it.
export function supportedLang(code) {
  const parts = String(code ?? '').replace(/_/g, '-').toLowerCase().split('-');
  const exact = LANGUAGES.find(l => l.toLowerCase() === parts.slice(0, 2).join('_'));
  if (exact) return exact;
  if (parts[0] === 'pt') return 'pt_BR';
  if (parts[0] === 'zh') return 'zh_CN';   // Sip has only Simplified Chinese
  return LANGUAGES.includes(parts[0]) ? parts[0] : 'en';
}

export function substitute(text, subs = []) {
  if (!Array.isArray(subs)) subs = [subs];
  return text.replace(/\$(?:([1-9])|(\$+))/g, (_, index, dollars) => (index ? String(subs[index - 1] ?? '') : dollars));
}

// Tests (and pages that already hold the dictionary) set the messages directly.
export function setMessages(dict, lang = dict?.locale_code?.message ?? 'en') {
  messages = dict;
  locale = supportedLang(lang);
}

export async function initI18n(lang = 'auto') {
  if (!LANGUAGES.includes(lang)) {
    messages = null;
    locale = null;
    return uiLocale();
  }
  const url = api()?.runtime?.getURL ? api().runtime.getURL(`_locales/${lang}/messages.json`) : `/_locales/${lang}/messages.json`;
  try {
    const response = await fetch(url);
    setMessages(await response.json(), lang);
  } catch {
    messages = null;
    locale = null;
  }
  return uiLocale();
}

// The string for a key, or the key itself when there's none (so a missing string shows).
export function t(key, subs) {
  if (messages) {
    const entry = messages[key];
    return entry ? substitute(entry.message, subs) : key;
  }
  const text = api()?.i18n?.getMessage(key, subs === undefined ? undefined : (Array.isArray(subs) ? subs.map(String) : [String(subs)]));
  return text || key;
}

export const has = key => (messages ? key in messages : !!api()?.i18n?.getMessage(key));

const rules = new Map();
export function plural(key, n, subs) {
  const lang = uiLocale();
  if (!rules.has(lang)) rules.set(lang, new Intl.PluralRules(bcp47(lang)));
  const exact = `${key}__${rules.get(lang).select(n)}`;
  return t(has(exact) ? exact : `${key}__other`, subs);
}

export function uiLocale() {
  if (locale) return locale;
  const code = api()?.i18n?.getMessage('locale_code');
  return supportedLang(code || api()?.i18n?.getUILanguage?.());
}

export const uiDir = () => (uiLocale() === 'ar' ? 'rtl' : 'ltr');
