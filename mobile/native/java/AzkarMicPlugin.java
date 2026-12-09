package com.azkar.counter;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * JS name: "AzkarMic" (see web/awake.js).
 *   start({keepScreenOn})        the microphone was opened  -> foreground service + wake lock, optional "screen stays on"
 *   setKeepScreenOn({keepScreenOn})  the switch in Settings changed while the microphone is open
 *   stop()                       the microphone was closed   -> everything is released
 * Event "stopRequested": the user pressed "stop" in the notification.
 */
@CapacitorPlugin(
    name = "AzkarMic",
    permissions = { @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications") }
)
public class AzkarMicPlugin extends Plugin {
    private static AzkarMicPlugin instance;

    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean active = false;
    private boolean keepScreenOn = true;

    @Override
    public void load() {
        instance = this;
    }

    // ---------------------------------------------------------------- JS API

    @PluginMethod
    public void start(PluginCall call) {
        keepScreenOn = call.getBoolean("keepScreenOn", true);
        // Android 13+: without this permission the service still works, but its notification is hidden. Ask once, ever.
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED && !askedForNotifications()) {
            rememberAskedForNotifications();
            requestPermissionForAlias("notifications", call, "afterNotificationPermission");
            return;
        }
        begin(call);
    }

    @PermissionCallback
    private void afterNotificationPermission(PluginCall call) {
        begin(call);          // whatever the answer was: the microphone keeps working either way
    }

    @PluginMethod
    public void setKeepScreenOn(PluginCall call) {
        keepScreenOn = call.getBoolean("keepScreenOn", true);
        if (active) applyScreenFlag();
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        end();
        call.resolve();
    }

    // ---------------------------------------------------------------- work

    private void begin(PluginCall call) {
        active = true;
        applyScreenFlag();
        try {
            Context c = getContext();
            Intent i = new Intent(c, AzkarMicService.class);
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
        } catch (RuntimeException e) {
            call.reject("could not start the microphone service: " + e.getMessage());
            return;
        }
        call.resolve();
    }

    private void end() {
        active = false;
        applyScreenFlag();
        try {
            Context c = getContext();
            c.stopService(new Intent(c, AzkarMicService.class));
        } catch (RuntimeException e) {
            // nothing to stop
        }
    }

    /** FLAG_KEEP_SCREEN_ON only while the microphone is open AND the setting is ON. */
    private void applyScreenFlag() {
        final Activity a = getActivity();
        if (a == null) return;
        final boolean on = active && keepScreenOn;
        a.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Window w = a.getWindow();
                if (on) w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
        });
    }

    // Chromium slows the page down when its window is hidden (screen off). While the microphone is open we tell
    // the WebView that its window is still visible, so audio capture, timers and recognition keep running.
    private void keepWebViewAlive() {
        if (!active) return;
        final long[] delays = { 300, 1000, 2500, 6000 };
        for (long d : delays) {
            main.postDelayed(new Runnable() {
                @Override
                public void run() {
                    if (!active) return;
                    try {
                        View v = getBridge().getWebView();
                        if (v != null) v.dispatchWindowVisibilityChanged(View.VISIBLE);
                    } catch (RuntimeException e) {
                        // the view is gone
                    }
                }
            }, d);
        }
    }

    @Override
    protected void handleOnPause() {
        keepWebViewAlive();
    }

    @Override
    protected void handleOnStop() {
        keepWebViewAlive();
    }

    @Override
    protected void handleOnDestroy() {
        end();                // the page is gone, nobody is listening any more
        if (instance == this) instance = null;
    }

    /** "Stop" pressed in the notification: close everything and tell the page to close the microphone. */
    static void onStopRequestedFromNotification() {
        AzkarMicPlugin p = instance;
        if (p == null) return;
        p.active = false;
        p.applyScreenFlag();
        p.notifyListeners("stopRequested", new JSObject());
    }

    // ---------------------------------------------------------------- "ask only once" memory

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("azkar_mic", Context.MODE_PRIVATE);
    }

    private boolean askedForNotifications() {
        return prefs().getBoolean("asked_notifications", false);
    }

    private void rememberAskedForNotifications() {
        prefs().edit().putBoolean("asked_notifications", true).apply();
    }
}
