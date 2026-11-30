package com.lczok.code;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(TermuxPlugin.class);
        registerPlugin(TerminalPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
