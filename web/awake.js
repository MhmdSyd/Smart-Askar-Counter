/* Keeps the phone working while the microphone is open.
 *
 *  Android app : talks to the native plugin `AzkarMic` (mobile/native/AzkarMicPlugin.java):
 *                  - a foreground service + wake lock, so the mic keeps capturing and counting even when the
 *                    screen turns off (always on while the mic is open);
 *                  - "keep screen on" flag, only when the setting is ON.
 *  Browser     : uses the Screen Wake Lock API when the setting is ON (nothing else is possible there).
 *
 * begin(keepScreenOn) when the mic opens · setKeepScreenOn(bool) when the setting changes · end() when it closes.
 * Every call is safe: if the native plugin is missing or fails, the mic itself keeps working. */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AzkarAwake = api;
})(typeof self !== 'undefined' ? self : globalThis, function (root) {
  const cap = () => root.Capacitor;
  const isNative = () => { try { return !!(cap() && cap().isNativePlatform && cap().isNativePlatform()); } catch (e) { return false; } };
  let native = null;
  const plugin = () => (native = native || cap().registerPlugin('AzkarMic'));

  let active = false;         // the mic is open
  let wantScreen = false;     // the setting is ON
  let sentinel = null;        // web only: the Screen Wake Lock

  const warn = (what, e) => { try { console.warn('AzkarAwake ' + what + ':', (e && e.message) || e); } catch (_) { /* no console */ } };

  async function webLock() {
    const wl = root.navigator && root.navigator.wakeLock;
    if (!wl) return;
    if (active && wantScreen && !sentinel) {
      try {
        const s = await wl.request('screen');
        if (active && wantScreen) { sentinel = s; s.addEventListener('release', () => { if (sentinel === s) sentinel = null; }); }
        else await s.release();
      } catch (e) { warn('wakeLock', e); }
    } else if (!(active && wantScreen) && sentinel) {
      const s = sentinel; sentinel = null;
      try { await s.release(); } catch (e) { warn('wakeLock release', e); }
    }
  }

  async function begin(keepScreenOn) {
    active = true; wantScreen = !!keepScreenOn;
    if (isNative()) { try { await plugin().start({ keepScreenOn: wantScreen }); } catch (e) { warn('start', e); } }
    else await webLock();
  }

  async function setKeepScreenOn(on) {
    wantScreen = !!on;
    if (!active) return;
    if (isNative()) { try { await plugin().setKeepScreenOn({ keepScreenOn: wantScreen }); } catch (e) { warn('setKeepScreenOn', e); } }
    else await webLock();
  }

  async function end() {
    active = false; wantScreen = false;
    if (isNative()) { try { await plugin().stop(); } catch (e) { warn('stop', e); } }
    else await webLock();
  }

  // Android: the "stop" button of the notification asks the page to close the microphone.
  function onStopRequested(cb) {
    if (!isNative()) return;
    try { Promise.resolve(plugin().addListener('stopRequested', cb)).catch((e) => warn('addListener', e)); } catch (e) { warn('addListener', e); }
  }

  // The browser drops the Screen Wake Lock when the tab is hidden: take it again when the tab is shown.
  if (root.document && root.document.addEventListener) {
    root.document.addEventListener('visibilitychange', () => { if (!root.document.hidden && !isNative()) webLock(); });
  }

  return { begin, setKeepScreenOn, end, onStopRequested, isNative, _state: () => ({ active, wantScreen, hasLock: !!sentinel }) };
});
