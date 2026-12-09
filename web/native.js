/* Bridge to the Android side (AzkarNative plugin). Everything is a safe no-op when it isn't there.
 *   keepScreenOn(bool)  keep the screen lit (Android window flag; Screen Wake Lock in a normal browser)
 *   startMic()/stopMic() microphone foreground service: lets Android keep recording with the screen off */
(function (root) {
  const cap = () => root.Capacitor;
  const isNative = () => { try { return !!(cap() && cap().isNativePlatform && cap().isNativePlatform()); } catch (e) { return false; } };
  // nativePromise() is what the injected native bridge provides (registerPlugin() is not available without Capacitor's JS bundle)
  const plugin = () => ((name) => new Proxy({}, { get: (_, method) => (opts) => cap().nativePromise(name, String(method), opts || {}) }))('AzkarNative');
  let wakeLock = null, wantAwake = false;

  async function keepScreenOn(on) {
    wantAwake = !!on;
    if (isNative()) { try { await plugin().keepScreenOn({ enabled: !!on }); } catch (e) { console.warn('keepScreenOn', e); } return; }
    try {
      if (on && navigator.wakeLock && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!on && wakeLock) { const w = wakeLock; wakeLock = null; await w.release(); }
    } catch (e) { /* not supported / not allowed: ignore */ }
  }
  // browsers drop the wake lock when the tab is hidden; take it again when we are back
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
    if (!document.hidden && wantAwake && !isNative()) keepScreenOn(true);
  });

  async function startMic() { if (!isNative()) return false; try { await plugin().startMic(); return true; } catch (e) { console.warn('startMic', e); return false; } }
  async function stopMic() { if (!isNative()) return; try { await plugin().stopMic(); } catch (e) { /* ignore */ } }

  root.AzkarNative = { isNative, keepScreenOn, startMic, stopMic };
})(typeof self !== 'undefined' ? self : globalThis);
