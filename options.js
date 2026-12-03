// Sip's settings, and the first-run setup (options.html?first=1). Every change goes through the
// background, which validates it; the page shows the stored value back and follows changes made
// elsewhere (the popup, Astrelle), without touching a field while it's being edited.
import { MSG } from './lib/messages.js';
import { plural, t } from './lib/i18n.js';
import { formatSigned, isolate } from './lib/format.js';
import { applyLevel } from './lib/savers.js';
import { normalizeHost, YOUTUBE_CHOICES } from './lib/settings.js';
import { dayKey } from './lib/store.js';
import { localize } from './ui/i18n-dom.js';
import { $, $$, el, fill, formatter, PHONE, radioKeys, send, setRadio, setSwitch, size } from './ui/components.js';

const api = globalThis.browser ?? globalThis.chrome;
const SAVERS = ['autoplay', 'trackers', 'images', 'fonts', 'saveData'];
const RULE_SAVERS = ['trackers', 'autoplay', 'images', 'fonts'];
const LEVELS = ['off', 'light', 'balanced', 'max'];
const FIRST_SIZES = [5, 10, 20, 50, 100];
const ADD_PRESETS = {
  all: { autoplay: false, trackers: false, images: false, fonts: false },
  images: { images: false },
  autoplay: { autoplay: false },
  'block-images': { images: true },
};

let view = null;
const first = new URLSearchParams(location.search).get('first') === '1';

// A field the person is typing in keeps what they typed until they're done.
function show(input, value) {
  if (document.activeElement === input && input.dataset.dirty) return;
  input.value = value;
  delete input.dataset.dirty;
}
const gbText = gb => (gb ? new Intl.NumberFormat(formatter().locale, { maximumFractionDigits: 2, useGrouping: false }).format(gb) : '');
const toBytes = text => {
  const n = Number(String(text).trim().replace(/[٠-٩]/g, c => c.charCodeAt(0) - 0x660).replace(/[٫,]/g, '.'));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e9) : null;
};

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

async function act(message) {
  const reply = await send(message);
  await refresh();
  return reply;
}
const set = patch => act({ type: MSG.SETTINGS_SET, patch });
const percent = n => `+${formatter().number(n, n % 1 ? 1 : 0)}${formatter().lang === 'ar' ? '٪' : '%'}`;

// ----- Building the parts that repeat -----------------------------------------------------------

function ytChoices(group) {
  group.replaceChildren(...YOUTUBE_CHOICES.map(q => el('button', { class: 'choice', role: 'radio', dataset: { q: String(q) } },
    el('b', { class: 'num' }, t(`yt_choice_${q}`)), el('span', {}, t(`yt_cost_${q}`)))));
  for (const radio of $$('[role="radio"]', group)) radio.addEventListener('click', () => set({ youtube: Number(radio.dataset.q) }));
  radioKeys(group);
}

function levelCards(group, levels, onPick) {
  group.replaceChildren(...levels.map(level => el('button', { class: 'level', role: 'radio', dataset: { level } },
    el('b', {}, t(`level_${level}`)), el('span', {}, t(`level_${level}_desc`)))));
  for (const card of $$('.level', group)) card.addEventListener('click', () => onPick(card.dataset.level));
  radioKeys(group);
}

function buildLevels() {
  levelCards($('#levels'), LEVELS, level => act({ type: MSG.LEVEL_SET, level }));
}

// Each saver: its name, one line, and what it may break behind its ⓘ.
function buildSavers() {
  $('#saver-rows').replaceChildren(...SAVERS.map(saver => {
    const name = t(`saver_${saver}_name`);
    const breaks = el('p', { class: 'd breaks', id: `saver-${saver}-breaks`, hidden: true }, el('b', {}, t('opt_may_break')), ' ', t(`saver_${saver}_breaks`));
    const info = el('button', { class: 'info', 'aria-expanded': 'false', 'aria-controls': breaks.id, 'aria-label': t('opt_more_info', [name]), title: t('opt_more_info', [name]) }, 'i');
    info.addEventListener('click', () => {
      const open = breaks.hidden;
      breaks.hidden = !open;
      info.setAttribute('aria-expanded', String(open));
    });
    return el('div', { class: 'row saver top', dataset: { saver } },
      el('div', { class: 'txt' },
        el('span', { class: 't', id: `saver-${saver}-label` }, name),
        el('span', { class: 'd' }, t(`saver_${saver}_saves`)),
        saver === 'autoplay' ? el('span', { class: 'd astrelle-note', hidden: true }, t('opt_astrelle_autoplay')) : null,
        breaks),
      saver === 'trackers' ? el('span', { class: 'tag veil-tag', hidden: true }, t('opt_veil_does')) : null,
      info,
      el('button', { class: 'switch', role: 'switch', 'aria-labelledby': `saver-${saver}-label`, dataset: { saver } }));
  }));
  for (const toggle of $$('#saver-rows .switch')) {
    toggle.addEventListener('click', () => {
      if (!view?.settings.saver || toggle.getAttribute('aria-disabled') === 'true') return;
      set({ [toggle.dataset.saver]: toggle.getAttribute('aria-checked') !== 'true' });
    });
  }
}

// ----- Showing the settings ---------------------------------------------------------------------

function renderPlan() {
  const { settings, summary } = view;
  show($('#budget'), gbText(settings.budgetGB));
  setRadio($('#period-kind'), 'kind', settings.period.kind);
  $('#monthly-fields').hidden = settings.period.kind !== 'monthly';
  $('#days-fields').hidden = settings.period.kind !== 'days';
  if (settings.period.kind === 'monthly') show($('#period-day'), String(settings.period.day));
  else {
    show($('#period-every'), String(settings.period.every));
    show($('#period-from'), settings.period.from);
  }
  fill($('#plan-lead'), 'opt_plan_lead', [summary.text.renews, summary.text.days]);
  $('#other-line').hidden = !view.otherBytes;
  fill($('#other'), 'opt_counted_elsewhere', [formatSigned(view.otherBytes, formatter())]);
  $('#left-now').disabled = !summary.hasBudget;
  $('#left-set').disabled = !summary.hasBudget;
}

function renderLevel() {
  setRadio($('#levels'), 'level', view.savingLevel);
  $('#custom-note').hidden = view.savingLevel !== 'custom';
}

function renderSavers() {
  const { settings } = view;
  for (const toggle of $$('#saver-rows .switch')) {
    // In Astrelle with Veil on, Veil blocks ads; Sip's own list steps aside, the setting kept.
    const veil = toggle.dataset.saver === 'trackers' && view.veil;
    setSwitch(toggle, settings[toggle.dataset.saver], !settings.saver || veil);
  }
  for (const tag of $$('.veil-tag')) tag.hidden = !view.veil;
  for (const note of $$('.astrelle-note')) note.hidden = !view.astrelle;
  setRadio($('#yt'), 'q', settings.youtube);
}

function ruleLabel(saver, on) {
  return t(`opt_rule_${saver}_${on ? 'on' : 'off'}`);
}

function renderRules() {
  const { settings } = view;
  const hosts = Object.keys(settings.sites);
  $('#no-rules').hidden = hosts.length > 0;
  $('#site-rules').replaceChildren(...hosts.map(host => {
    const rule = settings.sites[host];
    return el('li', {},
      el('span', { class: 'h' }, el('bdi', {}, host)),
      el('span', { class: 'rules' }, ...RULE_SAVERS.map(saver => {
        const on = typeof rule[saver] === 'boolean' ? rule[saver] : settings[saver];
        const button = el('button', { class: `rule${saver in rule ? ' set' : ''}`, role: 'switch', 'aria-checked': String(on), title: ruleLabel(saver, on) }, t(`opt_chip_${saver}`));
        button.addEventListener('click', () => act({ type: MSG.SITE_SET, host, overrides: { ...rule, [saver]: !on } }));
        return button;
      })),
      el('button', { class: 'x', 'aria-label': t('opt_remove_site', [host]), onclick: () => act({ type: MSG.SITE_SET, host, overrides: null }) }, '✕'));
  }));
}

function renderMore() {
  const { settings, summary } = view;
  show($('#overhead'), String(settings.overhead));
  $('#overhead-value').textContent = percent(settings.overhead);
  setSwitch($('#notify-switch'), settings.notify);
  setSwitch($('#pace-switch'), settings.notifyPace);
  $('#sample-title').textContent = t('notif_level_title', [formatter().number(75)]);
  const left = summary.hasBudget ? Math.max(0, summary.left) : 12.5e9;
  const days = plural('sum_days', summary.daysLeft, [isolate(formatter().number(summary.daysLeft))]);
  $('#sample-body').textContent = summary.topSite
    ? t('notif_level_body', [isolate(size(left)), days, isolate(summary.topSite.host), isolate(size(summary.topSite.bytes))])
    : t('notif_level_body_plain', [isolate(size(left)), days]);
  $('#private-status').textContent = t(view.privateAllowed ? 'opt_private_on' : PHONE ? 'opt_private_off_android' : 'opt_private_off');
  setRadio($('#lang'), 'lang', settings.lang);
}

function render() {
  renderPlan();
  renderLevel();
  renderSavers();
  renderRules();
  renderMore();
}

async function refresh() {
  const reply = await send({ type: MSG.VIEW });
  if (!reply?.ok) return;
  view = reply.view;
  if (!$('#page').hidden) render();
}

// The section list marks the section in view.
function followSections() {
  const links = new Map($$('nav.toc a').map(a => [a.getAttribute('href').slice(1), a]));
  const seen = new Map();
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) seen.set(entry.target.id, entry.isIntersecting ? entry.intersectionRatio : 0);
    const current = [...links.keys()].find(id => seen.get(id) > 0);
    for (const [id, a] of links) a.setAttribute('aria-current', String(id === current));
  }, { rootMargin: '-10% 0px -55% 0px', threshold: [0, 0.01] });
  for (const id of links.keys()) observer.observe(document.getElementById(id));
}

// ----- First run: three steps (plan size; renewal; how hard to save) ----------------------------

let step = 1;
let firstSize = null;     // GB, 0 for no plan, 'other' while typing one
let firstLevel = 'balanced';
let firstYoutube = 480;

function renderFirst() {
  for (const node of $$('.step')) node.hidden = Number(node.dataset.step) !== step;
  $$('.steps i').forEach((bar, i) => bar.classList.toggle('done', i < step));
  $('#f-step').textContent = t('first_step', [formatter().number(step), formatter().number(3)]);
  setRadio($('#f-sizes'), 'size', firstSize === null ? '' : String(firstSize));
  $('#f-other').hidden = firstSize !== 'other';
  setRadio($('#f-level'), 'level', firstLevel);
  $('#f-yt').value = String(firstYoutube);
  $('#f-back').hidden = step === 1;
  $('#f-next').textContent = t(step === 3 ? 'first_done' : 'first_next');
}

function goStep(next) {
  step = next;
  renderFirst();
  const shown = $(`.step[data-step="${step}"]`);
  shown.classList.remove('enter');
  void shown.offsetWidth;
  shown.classList.add('enter');
  shown.querySelector('input, [role="radio"]')?.focus({ preventScroll: true });
}

async function finishFirst() {
  const typed = firstSize === 'other' ? $('#f-budget').value : '';
  const budgetGB = firstSize === 'other' ? (typed || 0) : (firstSize ?? 0);
  const day = Math.round(Number($('#f-day').value)) || 1;
  const patch = { ...applyLevel(firstLevel), youtube: firstYoutube, budgetGB, period: { kind: 'monthly', day }, firstRunDone: true };
  await send({ type: MSG.SETTINGS_SET, patch });
  const used = toBytes($('#f-used').value);
  if ($('#f-used').value.trim() && used !== null) await send({ type: MSG.CARRIER_SET, usedSoFar: used });
  history.replaceState(null, '', 'options.html');
  $('#first-run').hidden = true;
  $('#page').hidden = false;
  await refresh();
  followSections();
}

function wireFirst() {
  const gb = n => t('fmt_size', [formatter().number(n), t('unit_GB')]);
  $('#f-sizes').replaceChildren(
    ...FIRST_SIZES.map(n => el('button', { class: 'chip num', role: 'radio', dataset: { size: String(n) } }, gb(n))),
    el('button', { class: 'chip', role: 'radio', dataset: { size: 'other' } }, t('first_other')),
    el('button', { class: 'chip', role: 'radio', dataset: { size: '0' } }, t('first_no_plan')));
  for (const chip of $$('#f-sizes [role="radio"]')) {
    chip.addEventListener('click', () => {
      firstSize = chip.dataset.size === 'other' ? 'other' : Number(chip.dataset.size);
      renderFirst();
      if (firstSize === 'other') $('#f-budget').focus();
    });
  }
  radioKeys($('#f-sizes'));
  levelCards($('#f-level'), ['light', 'balanced', 'max'], level => { firstLevel = level; renderFirst(); });
  $('#f-yt').replaceChildren(...YOUTUBE_CHOICES.map(q => el('option', { value: String(q) }, `${t(`yt_choice_${q}`)} · ${t(`yt_cost_${q}`)}`)));
  $('#f-yt').addEventListener('change', () => { firstYoutube = Number($('#f-yt').value); });
  $('#f-next').addEventListener('click', () => (step < 3 ? goStep(step + 1) : finishFirst()));
  $('#f-back').addEventListener('click', () => goStep(step - 1));
  $('#f-skip').addEventListener('click', finishFirst);
  for (const input of $$('#first-run input')) input.addEventListener('keydown', event => { if (event.key === 'Enter') $('#f-next').click(); });
}

// ----- Wiring -----------------------------------------------------------------------------------

function wire() {
  buildLevels();
  buildSavers();
  ytChoices($('#yt'));
  for (const input of $$('input')) input.addEventListener('input', () => { input.dataset.dirty = '1'; });

  const commit = (input, run) => input.addEventListener('change', async () => {
    const value = input.value;
    await run(value);
    if (input.value !== value) return;   // typed on meanwhile: that stays theirs, and in focus
    delete input.dataset.dirty;
    input.blur?.();
    await refresh();
  });
  commit($('#budget'), value => send({ type: MSG.SETTINGS_SET, patch: { budgetGB: value || 0 } }));
  commit($('#period-day'), value => send({ type: MSG.SETTINGS_SET, patch: { period: { kind: 'monthly', day: value } } }));
  const daysPeriod = () => ({ kind: 'days', every: $('#period-every').value, from: $('#period-from').value });
  commit($('#period-every'), () => send({ type: MSG.SETTINGS_SET, patch: { period: daysPeriod() } }));
  commit($('#period-from'), () => send({ type: MSG.SETTINGS_SET, patch: { period: daysPeriod() } }));
  for (const radio of $$('#period-kind [role="radio"]')) {
    radio.addEventListener('click', () => {
      if (radio.dataset.kind === view?.settings.period.kind) return;
      const period = radio.dataset.kind === 'days'
        ? { kind: 'days', every: 30, from: dayKey(new Date()) }
        : { kind: 'monthly', day: new Date().getDate() };
      set({ period });
    });
  }
  radioKeys($('#period-kind'));

  const carrier = async (input, key) => {
    const bytes = toBytes(input.value);
    if (bytes === null) return;
    await act({ type: MSG.CARRIER_SET, [key]: bytes });
    input.value = '';
    delete input.dataset.dirty;
  };
  $('#used-set').addEventListener('click', () => carrier($('#used-so-far'), 'usedSoFar'));
  $('#left-set').addEventListener('click', () => carrier($('#left-now'), 'leftNow'));
  $('#other-clear').addEventListener('click', () => act({ type: MSG.CARRIER_SET, clear: true }));
  confirmTwice($('#renew'), () => act({ type: MSG.RENEW_TODAY }));

  $('#add-site').addEventListener('submit', event => {
    event.preventDefault();
    const host = normalizeHost($('#add-host').value);
    $('#add-error').hidden = !!host;
    if (!host) return;
    $('#add-host').value = '';
    act({ type: MSG.SITE_SET, host, overrides: { ...(view.settings.sites[host] ?? {}), ...ADD_PRESETS[$('#add-what').value] } });
  });

  $('#overhead').addEventListener('input', () => {
    $('#overhead-value').textContent = percent(Number($('#overhead').value));
  });
  commit($('#overhead'), value => send({ type: MSG.SETTINGS_SET, patch: { overhead: value } }));
  $('#notify-switch').addEventListener('click', () => set({ notify: !view.settings.notify }));
  $('#pace-switch').addEventListener('click', () => set({ notifyPace: !view.settings.notifyPace }));
  for (const radio of $$('#lang [role="radio"]')) radio.addEventListener('click', () => set({ lang: radio.dataset.lang }));
  radioKeys($('#lang'));
  confirmTwice($('#clear-history'), () => act({ type: MSG.HISTORY_CLEAR }));

  let pending = null;
  api.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local') return;
    if ('opt.lang' in changes) {
      await localize();
      buildLevels();
      buildSavers();
      ytChoices($('#yt'));
    }
    if (!Object.keys(changes).some(key => key === 'summary' || key === 'veil' || key.startsWith('opt.'))) return;
    clearTimeout(pending);
    pending = setTimeout(refresh, 150);
  });
}

async function start() {
  // Firefox for Android has no toolbar and no Add-ons page: Sip is under Extensions in its menu.
  if (PHONE) for (const node of $$('[data-i18n="first_button"]')) node.dataset.i18n = 'first_button_android';
  await localize();
  wire();
  wireFirst();
  const reply = await send({ type: MSG.VIEW });
  view = reply?.view ?? null;
  const showFirst = first && view && !view.settings.firstRunDone;
  $('#first-run').hidden = !showFirst;
  $('#page').hidden = showFirst;
  if (showFirst) {
    renderFirst();
    $('#f-sizes [role="radio"]')?.focus();
  } else if (view) {
    render();
    followSections();
    const target = location.hash && document.querySelector(location.hash);
    if (target) {
      target.closest('details')?.setAttribute('open', '');
      target.scrollIntoView();
    }
  }
}

start();
