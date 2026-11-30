"""Sip on a phone (Firefox for Android): the popup, which Android opens as a page of its own, the
settings and the first run, at 320, 400 and 480 px wide, in English and Arabic, light and dark.
The browser says it's Firefox for Android with a touch screen. Each page must fit its width (no
sideways scrolling), every control must be at least 44 x 44 px to tap, and the popup must show
all of itself (it isn't cut to 520 px as on desktop). Screenshots go to ~/.cache/sip-shots/phone-*.png."""
import os
import time
from seed import month

TIMEOUT = 600
SHOTS = os.path.expanduser("~/.cache/sip-shots")
ANDROID_UA = "Mozilla/5.0 (Android 14; Mobile; rv:142.0) Gecko/142.0 Firefox/142.0"
PREFS = {
    "general.useragent.override": ANDROID_UA,
    "ui.primaryPointerCapabilities": 1,   # coarse, no hover: a touch screen
    "ui.allPointerCapabilities": 1,
}
WIDTHS = (320, 400, 480)
HEIGHT = 850

# Measures the page: sideways overflow, and controls smaller than 44 x 44 px. A control inside a
# larger tap area (a label, or a field's frame) is measured by that area.
MEASURE = """
  const doc = document.documentElement;
  const visible = e => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && !e.closest('[hidden]'); };
  const small = [];
  const controls = document.querySelectorAll('button, a[href], input, select, textarea, summary, [role="radio"], [role="switch"], [role="tab"], [role="button"], [tabindex="0"]');
  for (const c of controls) {
    if (!visible(c) || (c.type === 'hidden')) continue;
    const area = c.matches('input, select, textarea') ? (c.closest('label, .input, .slider, .switch-row') || c) : c;
    const r = area.getBoundingClientRect();
    if (r.width < 44 || r.height < 44) small.push(`${c.tagName.toLowerCase()}${c.id ? '#' + c.id : ''}${c.className && typeof c.className === 'string' ? '.' + c.className.trim().split(/\\s+/).join('.') : ''} ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  const wide = [...document.querySelectorAll('body *')].filter(e => visible(e) && (e.getBoundingClientRect().right > innerWidth + 1 || e.getBoundingClientRect().left < -1))
    .slice(0, 5).map(e => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}.${String(e.className).trim().split(/\\s+/).join('.')} ${Math.round(e.getBoundingClientRect().left)}..${Math.round(e.getBoundingClientRect().right)}`);
  return { inner: innerWidth, scroll: doc.scrollWidth, phone: doc.hasAttribute('data-phone'), dir: doc.dir,
           small: [...new Set(small)].slice(0, 12), wide, height: document.body.scrollHeight,
           rows: document.querySelectorAll('#site-list li').length, hints: document.querySelectorAll('.hint:not([hidden])').length,
           pending: doc.classList.contains('i18n-pending') };
"""


def size_to(ctx, width, height):
    """Makes the page area exactly width x height: the window first, then the browser element."""
    return ctx.chrome_js(f"""
      const b = gBrowser.selectedBrowser;
      window.resizeTo(Math.max(window.outerWidth, {width} + 400), Math.max(window.outerHeight, {height} + 200));
      await new Promise(r => setTimeout(r, 300));
      for (const prop of ['width', 'min-width', 'max-width']) b.style.setProperty(prop, '{width}px', 'important');
      for (const prop of ['height', 'min-height', 'max-height']) b.style.setProperty(prop, '{height}px', 'important');
      await new Promise(r => setTimeout(r, 300));
      return [b.clientWidth, b.clientHeight];""")


def shoot(ctx, name):
    import base64
    ctx.m.context("content")
    try:
        data = ctx.m.call("WebDriver:TakeScreenshot", {"full": True})["value"]
    finally:
        ctx.m.context("chrome")
    os.makedirs(SHOTS, exist_ok=True)
    with open(os.path.join(SHOTS, f"phone-{name}.png"), "wb") as f:
        f.write(base64.b64decode(data))


def run(ctx):
    from common import html
    ctx.server.route("/", lambda r: html("<link rel=icon href='data:,'><p>page"), host="asuracomic.net")
    month(ctx, early=1.7e9, recent=1.0e9, today=0.6e9)
    ctx.open_tab("http://asuracomic.net/", wait=0.5)
    tid = ctx.chrome_js("""const { ExtensionParent } = ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
      return ExtensionParent.apiManager.global.tabTracker.getId(gBrowser.selectedTab);""")
    problems, seen = {}, {}
    # Every language, as the longest words (German, Portuguese, Russian) are the ones that don't fit;
    # dark too for English and Arabic.
    for lang in ("en", "ar", "fr", "de", "es", "pt_BR", "it", "tr", "ru", "zh_CN", "ja"):
        ctx.set_sip_storage({"opt.lang": lang})
        for dark in ((0, 1) if lang in ("en", "ar") else (0,)):
            ctx.chrome_js(f"Services.prefs.setIntPref('ui.systemUsesDarkTheme', {dark}); return true;")
            for page, query, label in (("popup", f"?tabId={tid}", "popup"), ("options", "", "settings"), ("options", "?first=1", "firstrun")):
                if label == "firstrun":
                    ctx.set_sip_storage({}, remove=["opt.firstRunDone"])
                ctx.open_sip_page(page, query)
                for width in WIDTHS:
                    got = size_to(ctx, width, HEIGHT)
                    time.sleep(0.6)
                    state = ctx.page_js(MEASURE)
                    name = f"{label}-{width}-{lang}-{'dark' if dark else 'light'}"
                    seen[name] = {k: state[k] for k in ("inner", "scroll", "height", "rows", "hints")}
                    issues = []
                    if state["inner"] != width:
                        issues.append(f"page area {state['inner']} px, not {width} ({got})")
                    if state["scroll"] > state["inner"]:
                        issues.append(f"scrolls sideways: {state['scroll']} > {state['inner']} {state['wide']}")
                    if state["small"]:
                        issues.append("under 44 px: " + ", ".join(state["small"]))
                    if state["dir"] != ("rtl" if lang == "ar" else "ltr"):
                        issues.append(f"dir {state['dir']}")
                    if state["pending"]:
                        issues.append("strings never arrived")
                    if label == "popup" and not state["phone"]:
                        issues.append("the popup didn't know it was on a phone")
                    if issues:
                        problems[name] = issues
                    if lang in ("en", "ar") and (width in (320, 400) or lang == "ar"):
                        shoot(ctx, name)
                ctx.close_tab()
                if label == "firstrun":
                    ctx.set_sip_storage({"opt.firstRunDone": True})
    # On a phone the popup shows all its sites, never cut to fit 520 px.
    popup = seen.get("popup-400-en-light", {})
    if popup and popup.get("rows", 0) < 3:
        problems["popup-rows"] = [f"only {popup.get('rows')} sites shown"]
    return {"ok": not problems, "problems": problems, "sizes": {k: v for k, v in seen.items() if k.endswith("-en-light")}}
