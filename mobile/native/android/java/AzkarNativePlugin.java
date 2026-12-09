package com.azkar.counter;

import android.content.Intent;
import android.os.Build;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.PluginMethod;

/**
 * Native helpers for the web UI:
 *  - keepScreenOn(enabled)  keeps the screen lit while the microphone is listening
 *  - startMic() / stopMic() runs a foreground service so Android lets the app keep
 *    recording (and the WebView keep running) when the screen is off or the app is in the background
 */
@CapacitorPlugin(
    name = "AzkarNative",
    permissions = { @Permission(alias = "notifications", strings = { "android.permission.POST_NOTIFICATIONS" }) }
)
public class AzkarNativePlugin extends Plugin {
    private boolean micActive = false;

    @PluginMethod
    public void keepScreenOn(final PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Window w = getActivity().getWindow();
                if (on) w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
        });
        call.resolve();
    }

    @PluginMethod
    public void startMic(PluginCall call) {
        // Android 13+: the service's notification needs this permission to be visible.
        // The service still runs if the user says no, so we start it either way.
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationsResult");
            return;
        }
        launchService(call);
    }

    @PermissionCallback
    private void notificationsResult(PluginCall call) {
        launchService(call);
    }

    private void launchService(PluginCall call) {
        try {
            Intent i = new Intent(getContext(), MicForegroundService.class);
            if (Build.VERSION.SDK_INT >= 26) getContext().startForegroundService(i);
            else getContext().startService(i);
            micActive = true;
            call.resolve();
        } catch (Exception e) {
            call.reject("could not start the microphone service: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopMic(PluginCall call) {
        micActive = false;
        try { getContext().stopService(new Intent(getContext(), MicForegroundService.class)); } catch (Exception e) { /* already stopped */ }
        call.resolve();
    }

    // While recording, do not let the WebView believe it is hidden (it would throttle / stop JavaScript and audio).
    @Override
    protected void handleOnPause() { keepWebViewAlive(); }

    @Override
    protected void handleOnStop() { keepWebViewAlive(); }

    private void keepWebViewAlive() {
        if (!micActive || getBridge() == null) return;
        final WebView wv = getBridge().getWebView();
        if (wv == null) return;
        wv.postDelayed(new Runnable() {
            @Override
            public void run() {
                if (!micActive) return;
                wv.resumeTimers();
                wv.dispatchWindowVisibilityChanged(View.VISIBLE);
            }
        }, 700);
    }

    @Override
    protected void handleOnDestroy() {
        micActive = false;
        try { getContext().stopService(new Intent(getContext(), MicForegroundService.class)); } catch (Exception e) { /* ignore */ }
    }
}
