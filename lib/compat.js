// What differs on Firefox for Android, kept in one place so the rest of Sip doesn't have to care.
// Each helper takes the browser's `api` object (tests hand it a fake one) and none of them throws:
// a missing API, or one that rejects, is skipped.
//
// Firefox for Android, from MDN's compatibility data (checked for Sip 1.1, Android 142+):
// - no storage.managed (policies are a desktop thing);
// - webRequest details carry no `incognito`, so a private tab has to be asked about;
// - the toolbar button is a menu item, and the popup opens as a page of its own;
// - action.openPopup() needs a user gesture before Firefox 149;
// - notifications are "basic" only (Sip uses nothing else).
// Everything else Sip uses works the same: webRequest, declarativeNetRequest, scripting (with
// world: "MAIN"), storage.local and .session, alarms, tabs, permissions, i18n, options_ui.

// Calls fn() and gives its result, or undefined if it threw or rejected.
export async function quietly(fn) {
  try {
    return await fn();
  } catch {
    return undefined;
  }
}

// Adds a listener to an event that may not exist here. True if it could.
export function listen(event, listener) {
  if (typeof event?.addListener !== 'function') return false;
  try {
    event.addListener(listener);
    return true;
  } catch {
    return false;
  }
}

// True on Firefox for Android (runtime.getPlatformInfo); false when it can't tell.
export async function onAndroid(api) {
  const info = await quietly(() => api.runtime.getPlatformInfo());
  return info?.os === 'android';
}

// True in a page running on Android: Sip's own pages, which can't wait for getPlatformInfo
// before their first paint.
export const androidAgent = userAgent => /\bAndroid\b/.test(String(userAgent ?? ''));

// A value from managed storage (set by policy, as Astrelle does), or undefined.
export async function managedValue(api, key) {
  if (typeof api.storage?.managed?.get !== 'function') return undefined;
  return (await quietly(() => api.storage.managed.get(key)))?.[key];
}

// Shows a basic notification. False where notifications aren't available or it failed.
export async function notify(api, id, { title, message, iconUrl }) {
  if (typeof api.notifications?.create !== 'function') return false;
  return (await quietly(() => api.notifications.create(id, { type: 'basic', iconUrl, title, message }))) !== undefined;
}

// Opens Sip: the popup, else its settings, else the settings in a new tab. Gives which it was.
// (Android, before Firefox 149, refuses the popup without a tap on it.)
export async function openSip(api) {
  if (typeof api.action?.openPopup === 'function') {
    try {
      await api.action.openPopup();
      return 'popup';
    } catch {
      // no popup here, or not now
    }
  }
  if (typeof api.runtime?.openOptionsPage === 'function') {
    try {
      await api.runtime.openOptionsPage();
      return 'options';
    } catch {
      // fall through to a tab
    }
  }
  const opened = await quietly(() => api.tabs.create({ url: api.runtime.getURL('options.html') }));
  return opened === undefined ? 'none' : 'tab';
}

// The button's badge and title. On Android the button is a menu item; whatever part of this
// isn't there is skipped.
export async function setBadge(api, { text, color, title }) {
  const action = api.action ?? api.browserAction;
  if (!action) return;
  await Promise.all([
    quietly(() => action.setBadgeText({ text })),
    quietly(() => action.setBadgeBackgroundColor({ color })),
    quietly(() => action.setBadgeTextColor?.({ color: '#ffffff' })),
    quietly(() => action.setTitle({ title })),
  ]);
}

// Marks requests from private tabs where the browser doesn't (Firefox for Android): the tab is
// asked once and remembered until it closes. Requests that already say, or have no tab, pass.
// Closed tabs are listened for only once a tab was asked about, so desktop Firefox, which says
// itself, isn't woken by every closed tab.
export function privateTabs(api) {
  const known = new Map();   // tabId -> Promise<boolean>
  const forget = tabId => { known.delete(tabId); };
  let listening = false;
  return {
    async mark(d) {
      if (typeof d?.incognito === 'boolean' || !(d?.tabId >= 0) || typeof api.tabs?.get !== 'function') return d;
      let answer = known.get(d.tabId);
      if (!answer) {
        listening ||= listen(api.tabs.onRemoved, forget);
        answer = quietly(() => api.tabs.get(d.tabId)).then(tab => {
          if (!tab) known.delete(d.tabId);   // not there (yet): ask again next time
          return tab?.incognito === true;
        });
        known.set(d.tabId, answer);
      }
      return (await answer) ? { ...d, incognito: true } : d;
    },
    forget,
    get size() {
      return known.size;
    },
  };
}
