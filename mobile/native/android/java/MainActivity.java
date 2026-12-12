package com.azkar.counter;

import android.os.Bundle;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AzkarNativePlugin.class);
        super.onCreate(savedInstanceState);
    }

    // Back button: go back inside the app (Settings -> counter page). Only leave the app from the counter page.
    @Override
    public void onBackPressed() {
        WebView wv = getBridge() != null ? getBridge().getWebView() : null;
        if (wv != null && wv.canGoBack()) wv.goBack();
        else super.onBackPressed();
    }
}
