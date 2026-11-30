package com.tkreawakened.audiocapture;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.media.projection.MediaProjectionManager;
import android.os.Bundle;
import android.widget.TextView;

public final class CaptureActivity extends Activity {
    private static final int REQUEST_CAPTURE = 1;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        TextView status = new TextView(this);
        status.setText("Requesting Android system consent for target-app playback capture…");
        status.setTextSize(18);
        status.setPadding(32, 32, 32, 32);
        setContentView(status);
        MediaProjectionManager manager = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        startActivityForResult(manager.createScreenCaptureIntent(), REQUEST_CAPTURE);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQUEST_CAPTURE) return;
        if (resultCode != RESULT_OK || data == null) {
            setResult(RESULT_CANCELED);
            finish();
            return;
        }
        Intent service = new Intent(this, CaptureService.class)
                .putExtra(CaptureService.EXTRA_RESULT_CODE, resultCode)
                .putExtra(CaptureService.EXTRA_RESULT_DATA, data)
                .putExtra(CaptureService.EXTRA_TARGET_PACKAGE, "com.tkreawakened.player");
        startForegroundService(service);
        setResult(RESULT_OK);
        finish();
    }
}
