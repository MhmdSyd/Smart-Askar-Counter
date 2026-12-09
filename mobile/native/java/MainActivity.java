package com.azkar.counter;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

// Replaces the template MainActivity (copied by mobile/scripts/setup-android.js) to register our own plugin.
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AzkarMicPlugin.class);   // must come before super.onCreate
        super.onCreate(savedInstanceState);
    }
}
