// Firefox for Android: the manifest, mobile YouTube, and the fallbacks for what Android lacks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import { androidAgent, listen, managedValue, notify, onAndroid, openSip, privateTabs, quietly, setBadge } from '../lib/compat.js';
import { buildScripts, isWatchPage, isYoutubeHost, YOUTUBE_MATCHES } from '../lib/savers.js';
import { loadSettings } from '../lib/settings.js';
import { siteOf } from '../lib/meter.js';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));

// A match pattern (scheme *, a host with an optional leading *., path /*) against a URL.
function matches(pattern, url) {
  const [, scheme, host, path] = /^(\*|https?):\/\/([^/]+)(\/.*)$/.exec(pattern);
  const u = new URL(url);
  if (scheme === '*' ? !['http:', 'https:'].includes(u.protocol) : u.protocol !== scheme + ':') return false;
  const hostOk = host.startsWith('*.') ? u.hostname === host.slice(2) || u.hostname.endsWith(host.slice(1)) : u.hostname === host;
  return hostOk && path === '/*';
}
const anyMatch = (patterns, url) => patterns.some(p => matches(p, url));

test('the manifest offers Sip on Firefox for Android, from a version with everything it uses', () => {
  const android = manifest.browser_specific_settings.gecko_android;
  assert.ok(android, 'gecko_android is declared');
  // data_collection_permissions needs Android 142; world: "MAIN" scripts 128, DNR 113.
  assert.ok(parseFloat(android.strict_min_version) >= 142, android.strict_min_version);
  assert.equal(manifest.version, '1.1.0');
});

test('the YouTube limit is registered on mobile YouTube too', () => {
  for (const url of ['https://m.youtube.com/watch?v=abc', 'https://www.youtube.com/watch?v=abc', 'https://youtube.com/',
    'https://music.youtube.com/', 'https://www.youtube-nocookie.com/embed/abc', 'https://youtube-nocookie.com/embed/abc']) {
    assert.ok(anyMatch(YOUTUBE_MATCHES, url), url);
  }
  for (const url of ['https://notyoutube.com/', 'https://m.youtube.com.evil.test/', 'https://example.com/youtube.com']) {
    assert.ok(!anyMatch(YOUTUBE_MATCHES, url), url);
  }
  const scripts = buildScripts(loadSettings({}));
  for (const id of ['youtube-quality', 'youtube-player']) {
    const script = scripts.find(s => s.id === id);
    assert.ok(anyMatch(script.matches, 'https://m.youtube.com/shorts/abc'), id);
  }
});

test('mobile YouTube: a chosen video plays, the home feed does not autoplay', () => {
  assert.ok(isYoutubeHost('m.youtube.com'));
  assert.ok(isWatchPage('https://m.youtube.com/watch?v=abc&pp=x'));
  assert.ok(isWatchPage('https://m.youtube.com/shorts/abc'));
  assert.ok(isWatchPage('https://m.youtube.com/live/abc'));
  assert.ok(!isWatchPage('https://m.youtube.com/'));
  assert.ok(!isWatchPage('https://m.youtube.com/feed/subscriptions'));
  assert.ok(!isWatchPage('https://m.youtube.com/results?search_query=watch'));
});

// youtube-player.js runs in the page; here it gets a pretend mobile YouTube page.
function mobileYoutube({ limit = '480', movie = null } = {}) {
  const calls = [];
  const listeners = {};
  const player = { className: 'html5-video-player', setPlaybackQualityRange: (a, b) => calls.push([a, b]) };
  const root = { dataset: { sipYoutube: limit } };
  class MediaCapabilities {
    decodingInfo(config) { return Promise.resolve({ supported: true, smooth: true, powerEfficient: true, configuration: config }); }
  }
  const page = {
    MediaSource: { isTypeSupported: () => true },
    MediaCapabilities,
    document: {
      documentElement: root,
      getElementById: id => (id === 'movie_player' ? movie : null),
      querySelector: selector => (selector === '.html5-video-player' ? player : null),
      addEventListener: (type, fn) => { listeners[type] = fn; },
    },
    MutationObserver: class { observe() {} },
  };
  page.window = page;
  vm.runInNewContext(readFileSync(new URL('../youtube-player.js', import.meta.url), 'utf8'), page);
  return { page, calls, listeners, root };
}

test('mobile YouTube: video above the limit is reported unplayable, upright Shorts by their width', async () => {
  const { page } = mobileYoutube({ limit: '480' });
  const supported = type => page.MediaSource.isTypeSupported(type);
  assert.equal(supported('video/webm; codecs="vp9"; width=854; height=480; framerate=30'), true);
  assert.equal(supported('video/webm; codecs="vp9"; width=1280; height=720; framerate=30'), false);
  assert.equal(supported('video/webm; codecs="vp9"; width=854; height=480; framerate=60'), false);
  assert.equal(supported('video/mp4; codecs="avc1.4d401e"; width=480; height=854'), true, 'a 480p Short');
  assert.equal(supported('video/mp4; codecs="avc1.4d401f"; width=720; height=1280'), false, 'a 720p Short');
  assert.equal(supported('audio/webm; codecs="opus"'), true);
  const caps = new page.MediaCapabilities();
  assert.equal((await caps.decodingInfo({ type: 'media-source', video: { width: 1920, height: 1080, framerate: 30 } })).supported, false);
  assert.equal((await caps.decodingInfo({ type: 'media-source', video: { width: 854, height: 480, framerate: 30 } })).supported, true);
  assert.equal((await caps.decodingInfo({ type: 'media-source', audio: { contentType: 'audio/mp4' } })).supported, true);
});

test('mobile YouTube: the player is found by its class where there is no #movie_player', () => {
  const { calls, listeners } = mobileYoutube({ limit: '360' });
  listeners.loadstart();
  assert.deepEqual(calls, [['medium', 'medium']]);
  const none = mobileYoutube({ limit: '0' });
  none.listeners.loadstart();
  assert.deepEqual(none.calls, [], 'no limit: the player is left alone');
  assert.equal(none.page.MediaSource.isTypeSupported('video/webm; width=3840; height=2160; framerate=60'), true);
});

test('Android has its own words where desktop ones would mislead', () => {
  for (const lang of ['en', 'ar', 'fr', 'de', 'es', 'pt_BR', 'it', 'tr', 'ru', 'zh_CN', 'ja']) {
    const url = new URL(`../_locales/${lang}/messages.json`, import.meta.url);
    if (!existsSync(url)) continue;   // not translated yet
    const messages = JSON.parse(readFileSync(url, 'utf8'));
    for (const key of ['first_button_android', 'opt_private_off_android']) assert.ok(messages[key]?.message, `${lang}: ${key}`);
    assert.doesNotMatch(messages.first_button_android.message, /toolbar|شريط الأدوات/);
  }
  const options = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
  assert.match(options, /PHONE \? 'opt_private_off_android'/);
  assert.match(options, /'first_button_android'/);
});

test('Sip knows when it runs on Android', async () => {
  assert.ok(androidAgent('Mozilla/5.0 (Android 14; Mobile; rv:142.0) Gecko/142.0 Firefox/142.0'));
  assert.ok(!androidAgent('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0'));
  assert.ok(!androidAgent(undefined));
  assert.equal(await onAndroid({ runtime: { getPlatformInfo: async () => ({ os: 'android' }) } }), true);
  assert.equal(await onAndroid({ runtime: { getPlatformInfo: async () => ({ os: 'linux' }) } }), false);
  assert.equal(await onAndroid({ runtime: {} }), false);
});

test('what Android lacks is skipped, never thrown', async () => {
  const android = { storage: { local: {} }, runtime: {}, action: {} };
  assert.equal(await managedValue(android, 'astrelle'), undefined, 'no storage.managed');
  assert.equal(await managedValue({ storage: { managed: { get: async () => { throw new Error('no policy'); } } } }, 'astrelle'), undefined);
  assert.equal(await managedValue({ storage: { managed: { get: async () => ({ astrelle: true }) } } }, 'astrelle'), true);
  assert.equal(await notify(android, 'n', { title: 't', message: 'm' }), false, 'no notifications');
  assert.equal(await notify({ notifications: { create: async () => { throw new Error('denied'); } } }, 'n', {}), false);
  const shown = [];
  assert.equal(await notify({ notifications: { create: async (id, o) => shown.push([id, o.type]) } }, 'n', {}), true);
  assert.deepEqual(shown, [['n', 'basic']]);
  assert.equal(listen(undefined, () => {}), false);
  assert.equal(listen({ addListener() { throw new Error('nope'); } }, () => {}), false);
  assert.equal(await quietly(() => { throw new Error('x'); }), undefined);
  await setBadge(android, { text: '1', color: '#000', title: 'Sip' });
  await setBadge({}, { text: '1', color: '#000', title: 'Sip' });
  const set = [];
  await setBadge({ action: {
    setBadgeText: async () => { throw new Error('no badge on a menu item'); },
    setBadgeBackgroundColor: async () => set.push('color'),
    setTitle: async ({ title }) => set.push(title),
  } }, { text: '1', color: '#000', title: 'Sip' });
  assert.deepEqual(set.sort(), ['Sip', 'color']);
});

test('a warning opens the popup, else the settings, else a settings tab', async () => {
  const opened = [];
  const base = { runtime: { getURL: path => 'moz-extension://x/' + path }, tabs: { create: async ({ url }) => opened.push(url) } };
  assert.equal(await openSip({ ...base, action: { openPopup: async () => {} } }), 'popup');
  const options = { ...base, runtime: { ...base.runtime, openOptionsPage: async () => {} } };
  assert.equal(await openSip({ ...options, action: { openPopup: async () => { throw new Error('needs a user gesture'); } } }), 'options');
  assert.equal(await openSip({ ...options, action: {} }), 'options');
  const broken = { ...base, runtime: { ...base.runtime, openOptionsPage: async () => { throw new Error('x'); } }, action: {} };
  assert.equal(await openSip(broken), 'tab');
  assert.deepEqual(opened, ['moz-extension://x/options.html']);
  assert.equal(await openSip({ runtime: {}, action: {} }), 'none');
});

test('Android: requests from a private tab are counted with no site name', async () => {
  const asked = [];
  const api = { tabs: { get: async id => { asked.push(id); return { id, incognito: id === 7 }; } } };
  const privacy = privateTabs(api);
  const page = { type: 'main_frame', url: 'https://secret.example/', tabId: 7 };
  assert.equal(siteOf(await privacy.mark(page)), '#private');
  assert.equal(siteOf(await privacy.mark({ ...page, url: 'https://secret.example/a.png', type: 'image', documentUrl: page.url })), '#private');
  assert.equal(siteOf(await privacy.mark({ ...page, tabId: 3 })), 'secret.example');
  assert.deepEqual(asked, [7, 3], 'each tab is asked once');
  privacy.forget(7);
  await privacy.mark(page);
  assert.deepEqual(asked, [7, 3, 7], 'a closed tab is forgotten');
  // Desktop says so itself; requests without a tab, or a tab that's gone, pass unchanged.
  assert.equal(siteOf(await privacy.mark({ ...page, incognito: false, tabId: 7 })), 'secret.example');
  assert.equal(siteOf(await privacy.mark({ ...page, tabId: -1 })), 'secret.example');
  const closed = [];
  const listening = privateTabs({ tabs: { get: async id => ({ id, incognito: true }), onRemoved: { addListener: fn => closed.push(fn) } } });
  await listening.mark(page);
  await listening.mark({ ...page, tabId: 8 });
  assert.equal(closed.length, 1, 'closed tabs are listened for once, after the first question');
  closed[0](7);
  assert.equal(listening.size, 1, 'a closed tab is forgotten');
  const gone = privateTabs({ tabs: { get: async () => { throw new Error('no tab'); } } });
  assert.equal(siteOf(await gone.mark(page)), 'secret.example');
  assert.equal(gone.size, 0, 'a tab that could not be found is asked again later');
  assert.equal(siteOf(await privateTabs({}).mark(page)), 'secret.example');
});
