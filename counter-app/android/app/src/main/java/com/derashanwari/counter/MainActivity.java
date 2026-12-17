package com.derashanwari.counter;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(RawBtPrintPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
