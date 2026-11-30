package com.tkreawakened.audiocapture;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class StopCaptureReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !CaptureService.ACTION_STOP.equals(intent.getAction())) return;
        context.startService(new Intent(context, CaptureService.class).setAction(CaptureService.ACTION_STOP));
    }
}
