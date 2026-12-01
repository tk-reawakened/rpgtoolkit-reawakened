package com.tkreawakened.audiocapture;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class StopCaptureReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!CaptureService.ACTION_STOP.equals(action) && !CaptureService.ACTION_MARK.equals(action)) return;
        context.startService(new Intent(context, CaptureService.class).setAction(action));
    }
}
