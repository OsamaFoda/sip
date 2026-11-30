import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGUAGES, bcp47, setMessages, substitute, supportedLang, t, uiLocale } from '../lib/i18n.js';
import { LANGS } from '../lib/settings.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const messages = lang => JSON.parse(readFileSync(join(root, '_locales', lang, 'messages.json'), 'utf8'));

test('_locales is up to date with locales/ and both languages agree', () => {
  execFileSync('python3', [join(root, 'tools', 'build.py'), '--check'], { stdio: 'pipe' });
});

test('substitutions work the way browser.i18n does', () => {
  assert.equal(substitute('$1 left of $2', ['5 GB', '50 GB']), '5 GB left of 50 GB');
  assert.equal(substitute('$$1 costs $1', ['x']), '$1 costs x');
  setMessages({ hi: { message: 'Hi $1' } }, 'en');
  assert.equal(t('hi', ['Osama']), 'Hi Osama');
  assert.equal(t('missing_key'), 'missing_key');
});

const translated = LANGUAGES.filter(lang => existsSync(join(root, '_locales', lang, 'messages.json')));

test('plural sets are complete, with the categories Intl gives each language', () => {
  const sets = (dict, base) => Object.keys(dict).filter(k => k.startsWith(base + '__')).map(k => k.split('__')[1]).sort();
  const en = messages('en');
  const bases = new Set(Object.keys(en).filter(k => k.includes('__')).map(k => k.split('__')[0]));
  for (const lang of translated) {
    const dict = messages(lang);
    const wanted = new Intl.PluralRules(bcp47(lang)).resolvedOptions().pluralCategories.slice().sort();
    for (const base of bases) assert.deepEqual(sets(dict, base), wanted, `${lang}: ${base}`);
    assert.equal(supportedLang(dict.locale_code.message), lang, `${lang}: locale_code`);
  }
});

test('every language can be chosen, and browser locales map to one Sip speaks', () => {
  assert.deepEqual(LANGS, ['auto', ...LANGUAGES]);
  const options = readFileSync(join(root, 'options.html'), 'utf8');
  for (const lang of LANGUAGES) assert.match(options, new RegExp(`data-lang="${lang}" lang="${bcp47(lang)}"`), lang);
  const cases = { 'fr-FR': 'fr', 'fr-CA': 'fr', de: 'de', 'pt-BR': 'pt_BR', pt_BR: 'pt_BR', 'pt-PT': 'pt_BR', 'zh-CN': 'zh_CN',
    'zh-Hans': 'zh_CN', zh_CN: 'zh_CN', 'es-MX': 'es', 'es-419': 'es', 'ru-RU': 'ru', ja: 'ja', 'tr-TR': 'tr', 'it-IT': 'it',
    ar: 'ar', 'ar-EG': 'ar', 'en-US': 'en', 'nl-NL': 'en', '': 'en', undefined: 'en' };
  for (const [code, lang] of Object.entries(cases)) assert.equal(supportedLang(code === 'undefined' ? undefined : code), lang, String(code));
  setMessages({ locale_code: { message: 'pt_BR' } });
  assert.equal(uiLocale(), 'pt_BR');
  assert.equal(bcp47(uiLocale()), 'pt-BR');
  setMessages({}, 'en');
});

// Every key the code asks for exists (plural keys by their base).
test('every string the code uses exists', () => {
  const en = messages('en');
  const bases = new Set(Object.keys(en).map(k => k.split('__')[0]));
  const files = [];
  const walk = dir => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (['node_modules', 'dist', 'tests', 'tools', '.git', '_locales', 'locales'].includes(name)) continue;
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(js|html)$/.test(name)) files.push(path);
    }
  };
  walk(root);
  const missing = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const [, key] of text.matchAll(/\b(?:t|plural)\(\s*'([a-zA-Z0-9_]+)'/g)) if (!bases.has(key)) missing.push(`${file}: ${key}`);
    for (const [, key] of text.matchAll(/data-i18n="([a-zA-Z0-9_]+)"/g)) if (!bases.has(key)) missing.push(`${file}: ${key}`);
    for (const [, list] of text.matchAll(/data-i18n-attr="([^"]+)"/g)) {
      for (const pair of list.split(';')) if (!bases.has(pair.split(':')[1])) missing.push(`${file}: ${pair}`);
    }
  }
  assert.deepEqual(missing, []);
});
