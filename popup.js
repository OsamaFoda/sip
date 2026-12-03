// The popup: what's left of the plan, and this site (its use and its savers, and on YouTube the
// video quality). Top sites, the saving level and the quality choices open as panels inside it.
// It paints first from the stored summary, then from the background's view, and follows changes
// while it's open. Every change goes through the background.
import { MSG } from './lib/messages.js';
import { plural, t } from './lib/i18n.js';
import { formatCount, formatDate } from './lib/format.js';
import { YOUTUBE_CHOICES } from './lib/settings.js';
import { localize } from './ui/i18n-dom.js';
import { $, $$, budget, drawMeter, el, fill, formatter, radioKeys, send, setRadio, setSwitch, siteLabel, size, tile } from './ui/components.js';

const api = globalThis.browser ?? globalThis.chrome;
const TOP_SITES = 8;

let view = null;
let tab = null;
let span = 'today';
let changedHere = false;    // a saver changed for this site since the popup opened: offer a reload
let ytNote = '';            // "Applied now" / "From the next video", after a change here

const b = text => el('b', {}, text);
const count = n => formatCount(n, formatter());
const date = key => formatDate(key, formatter());

async function activeTab() {
  try {
    const id = Number(new URLSearchParams(location.search).get('tabId'));
    if (id) return await api.tabs.get(id);
    const [current] = await api.tabs.query({ active: true, currentWindow: true });
    return current ?? null;
  } catch {
    return null;
  }
}

// ----- The main view --------------------------------------------------------------------------

function renderHero(summary) {
  const has = summary.hasBudget;
  const over = has && summary.left < 0;
  const big = $('#big');
  big.textContent = size(has ? Math.abs(summary.left) : summary.used);
  big.classList.toggle('danger', over);
  $('#word').textContent = t(!has ? 'popup_word_used' : over ? 'popup_word_over' : 'popup_word_left');
  if (has) fill($('#sub'), 'popup_sub_budget', [budget(summary.budget), plural('popup_renews_in', summary.daysLeft, [count(summary.daysLeft)])]);
  else $('#sub').textContent = summary.text.renews + t('sum_join') + summary.text.days;

  $('#meter').hidden = !has;
  if (has) drawMeter($('#meter'), summary);
  // Only when it matters: on pace to run out early, or run out.
  const fast = has && !over && summary.pace === 'fast' && summary.runOut;
  $('#pace').hidden = !fast;
  if (fast) fill($('#pace'), 'popup_runs_out_on', [date(summary.runOut)]);
  $('#over').hidden = summary.level !== 'over';
  $('#set-budget').hidden = has;
}

function renderLevelLink() {
  $('#level-now').textContent = t(`level_${view.savingLevel}`);
}

function renderSite() {
  const site = view.site;
  $('#site').hidden = !site;
  if (!site) return;
  const { settings } = view;
  const paused = !settings.saver;
  $('#site-tile').replaceChildren(tile(site.host));
  $('#site-host').textContent = site.host;
  if (site.private) $('#site-use').replaceChildren();
  else fill($('#site-use'), 'popup_site_use', [b(size(site.period))]);
  $('#site-private').hidden = !site.private;

  $('#yt-open').hidden = !site.isYoutube;
  $('#yt-now').textContent = settings.youtube ? `${settings.youtube}p` : t('yt_choice_0');
  for (const node of $$('.tile')) {
    const saver = node.dataset.saver;
    // In Astrelle with Veil on, Veil blocks ads; Sip's own list steps aside.
    const veil = saver === 'trackers' && view.veil;
    setSwitch(node, !veil && site.effective[saver], paused || veil);
    node.classList.toggle('veil', veil);
    node.querySelector('.veil-note')?.toggleAttribute('hidden', !veil);
    node.classList.toggle('rule', !veil && !!site.overrides && saver in site.overrides);
  }
  $('#site-actions').hidden = !site.overridden && !changedHere;
  $('#site-rule').hidden = !site.overridden;
  $('#site-reset').hidden = !site.overridden || paused;
  $('#site-reload').hidden = !changedHere;
}

// ----- The panels -----------------------------------------------------------------------------

function renderSites() {
  const list = $('#site-list');
  const rows = (span === 'today' ? view.todaySites : view.periodSites).slice(0, TOP_SITES);
  const top = rows[0]?.[1] || 1;
  list.replaceChildren(...rows.map(([site, bytes]) => el('li', { class: site === view.site?.host ? 'cur' : '' },
    tile(site),
    el('span', { class: 'h' }, el('bdi', {}, siteLabel(site))),
    el('span', { class: 'share', 'aria-hidden': 'true' }, el('i', { style: `width:${(bytes / top) * 100}%` })),
    el('span', { class: 'v num' }, size(bytes)))));
  $('#no-sites').hidden = rows.length > 0;
  for (const button of $$('#span button')) button.setAttribute('aria-pressed', String(button.dataset.span === span));
}

// What Sip saved, the estimate first: "≈ 420 MB saved · 1,204 blocked · 38 videos stopped".
function renderSaved(saved) {
  const parts = [];
  if (saved.est) parts.push(b(t('sum_saved_est', [size(saved.est)])));
  if (saved.req) parts.push(plural('popup_blocked', saved.req, [count(saved.req)]));
  if (saved.media) parts.push(plural('sum_saved_media', saved.media, [count(saved.media)]));
  const line = $('#saved');
  line.hidden = !parts.length;
  line.replaceChildren(...parts.flatMap((part, i) => (i ? [t('sum_join'), part] : [part])));
}

function renderLevel() {
  const level = view.savingLevel;
  setRadio($('#level'), 'level', level);
  $('#custom').hidden = level !== 'custom';
}

function renderYoutube() {
  setRadio($('#yt-choices'), 'q', view.settings.youtube);
  $('#yt-applied').textContent = ytNote;
  $('#yt-applied').hidden = !ytNote;
}

function buildYoutube() {
  $('#yt-choices').replaceChildren(...YOUTUBE_CHOICES.map(q => el('button', { class: 'choice', role: 'radio', dataset: { q: String(q) } },
    el('b', { class: 'num' }, t(`yt_choice_${q}`)), el('span', {}, t(`yt_cost_${q}`)))));
}

function render() {
  const { summary } = view;
  renderHero(summary);
  renderLevelLink();
  renderSite();
  renderSites();
  renderSaved(summary.saved);
  renderLevel();
  renderYoutube();
  $('#hint-access').hidden = view.hostAccess;
  $('#hint-setup').hidden = !view.firstRun;
  $('#hint-private').hidden = view.privateAllowed;
}

// One view at a time: the main one, or a panel sliding in over it. Back (or Escape) returns.
function showView(id) {
  for (const node of $$('.view')) node.hidden = node.id !== id;
  const shown = $(`#${id}`);
  shown.classList.remove('enter', 'leave');
  void shown.offsetWidth;
  shown.classList.add(id === 'main' ? 'leave' : 'enter');
  shown.querySelector(id === 'main' ? '#open-sites' : '[data-back]')?.focus({ preventScroll: true });
}

async function refresh() {
  const reply = await send({ type: MSG.VIEW, tabUrl: tab?.url, tabIncognito: tab?.incognito });
  if (!reply?.ok) return;
  view = reply.view;
  render();
}

async function act(message) {
  const reply = await send(message);
  await refresh();
  return reply;
}

function openPage(path) {
  api.tabs.create({ url: api.runtime.getURL(path) });
  window.close();
}

// A button that does something hard to undo asks for a second click.
function confirmTwice(button, run) {
  button.addEventListener('click', async () => {
    if (!button.dataset.armed) {
      button.dataset.armed = button.textContent;
      button.textContent = t('popup_confirm_again');
      setTimeout(() => {
        if (button.dataset.armed) button.textContent = button.dataset.armed;
        delete button.dataset.armed;
      }, 4000);
      return;
    }
    button.textContent = button.dataset.armed;
    delete button.dataset.armed;
    await run();
  });
}

function wire() {
  $('#open-sites').addEventListener('click', () => showView('panel-sites'));
  $('#open-level').addEventListener('click', () => showView('panel-level'));
  $('#yt-open').addEventListener('click', () => showView('panel-yt'));
  for (const back of $$('[data-back]')) back.addEventListener('click', () => showView('main'));
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !$('#main').hidden) return;
    event.preventDefault();
    showView('main');
  });

  for (const radio of $$('#level [role="radio"]')) {
    radio.addEventListener('click', () => act({ type: MSG.LEVEL_SET, level: radio.dataset.level }));
  }
  radioKeys($('#level'));
  confirmTwice($('#renewed'), () => act({ type: MSG.RENEW_TODAY }));
  $('#set-budget').addEventListener('click', () => openPage('options.html#plan'));
  $('#setup').addEventListener('click', () => openPage('options.html?first=1'));
  $('#all-savers').addEventListener('click', () => openPage('options.html#saving'));
  $('#grant').addEventListener('click', async () => {
    await api.permissions.request({ origins: ['<all_urls>'] }).catch(() => false);
    await refresh();
  });
  for (const node of $$('.tile')) {
    node.addEventListener('click', () => {
      const site = view?.site;
      if (!site || !view.settings.saver || node.getAttribute('aria-disabled') === 'true') return;
      const saver = node.dataset.saver;
      changedHere = true;
      act({ type: MSG.SITE_SET, host: site.overrideHost ?? site.host, overrides: { ...(site.overrides ?? {}), [saver]: !site.effective[saver] } });
    });
  }
  $('#site-reset').addEventListener('click', () => {
    changedHere = true;
    act({ type: MSG.SITE_SET, host: view.site.overrideHost, overrides: null });
  });
  $('#site-reload').addEventListener('click', () => {
    if (tab?.id !== undefined) api.tabs.reload(tab.id);
    changedHere = false;
    renderSite();
  });
  buildYoutube();
  for (const choice of $$('#yt-choices [role="radio"]')) {
    choice.addEventListener('click', () => {
      const next = Number(choice.dataset.q);
      const before = view.settings.youtube;
      if (next === before) return;
      const lower = next !== 0 && (before === 0 || next < before);
      ytNote = t(lower ? 'yt_applied_now' : 'yt_from_next');
      act({ type: MSG.SETTINGS_SET, patch: { youtube: next } });
    });
  }
  radioKeys($('#yt-choices'));
  for (const button of $$('#span button')) {
    button.addEventListener('click', () => {
      span = button.dataset.span;
      renderSites();
    });
  }
  $('#private-how').addEventListener('click', () => openPage('options.html#private'));
  $('#settings').addEventListener('click', () => {
    api.runtime.openOptionsPage();
    window.close();
  });

  let pending = null;
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !Object.keys(changes).some(key => key === 'summary' || key === 'veil' || key.startsWith('opt.'))) return;
    clearTimeout(pending);
    pending = setTimeout(refresh, 150);
  });
}

async function start() {
  await localize();
  wire();
  const { summary } = await api.storage.local.get('summary');
  if (summary) renderHero(summary);
  tab = await activeTab();
  await refresh();
}

start();
