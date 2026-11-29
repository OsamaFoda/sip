// Runs in YouTube's own page. YouTube picks its video quality from what the browser says it can
// play, so video taller than the person's limit (and above 30 frames a second) is reported as
// unplayable, and it streams the best quality within the limit instead. Its player is also asked
// for that quality, in case it doesn't ask first. A lower limit applies to the video playing
// now; a higher one from the next video.
// The same holds on mobile YouTube (m.youtube.com, what Firefox for Android gets): its player
// also asks Media Capabilities, and is found by its class where it has no #movie_player.
(() => {
  const root = document.documentElement;
  const limit = () => Number(root.dataset.sipYoutube) || 0;

  // A quality's "p" is its short side, so an upright video (Shorts) is measured by its width.
  const over = (width, height, rate) => {
    const max = limit();
    if (!max) return false;
    const side = width > 0 && height > 0 ? Math.min(width, height) : (height || 0);
    return side > max || rate > 30;
  };
  const param = (type, name) => Number(new RegExp(`\\b${name}=(\\d+)`).exec(type)?.[1]);

  for (const source of [window.MediaSource, window.ManagedMediaSource]) {
    const original = source?.isTypeSupported;
    if (!original) continue;
    source.isTypeSupported = function isTypeSupported(type) {
      if (over(param(type, 'width'), param(type, 'height'), param(type, 'framerate'))) return false;
      return original.call(this, type);
    };
  }

  const capabilities = window.MediaCapabilities?.prototype;
  const decodingInfo = capabilities?.decodingInfo;
  if (decodingInfo) {
    capabilities.decodingInfo = function (config) {
      const video = config?.video;
      if (video && over(Number(video.width), Number(video.height), Number(video.framerate))) {
        return Promise.resolve({ supported: false, smooth: false, powerEfficient: false, configuration: config });
      }
      return decodingInfo.call(this, config);
    };
  }

  const LABELS = { 144: 'tiny', 240: 'small', 360: 'medium', 480: 'large', 720: 'hd720', 1080: 'hd1080' };
  const player = () => {
    const found = document.getElementById('movie_player');
    if (found?.setPlaybackQualityRange || found?.setPlaybackQuality) return found;
    return document.querySelector('.html5-video-player') ?? found;
  };
  const apply = () => {
    const label = LABELS[limit()];
    const p = label ? player() : null;
    if (p?.setPlaybackQualityRange) p.setPlaybackQualityRange(label, label);
    else if (p?.setPlaybackQuality) p.setPlaybackQuality(label);
  };
  document.addEventListener('loadstart', apply, true);

  let last = limit();
  new MutationObserver(() => {
    const now = limit();
    if (now && (!last || now < last)) apply();
    last = now;
  }).observe(root, { attributes: true, attributeFilter: ['data-sip-youtube'] });
})();
