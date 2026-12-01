package com.tkreawakened.audiocapture;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.util.AtomicFile;
import android.util.Log;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;

public final class CaptureService extends Service {
    static final String EXTRA_RESULT_CODE = "resultCode";
    static final String EXTRA_RESULT_DATA = "resultData";
    static final String EXTRA_TARGET_PACKAGE = "targetPackage";
    static final String ACTION_STOP = "com.tkreawakened.audiocapture.STOP";
    static final String ACTION_MARK = "com.tkreawakened.audiocapture.MARK";
    private static final String TAG = "TkrAudioCapture";
    private static final String CHANNEL_ID = "tkr-audio-proof";
    private static final int NOTIFICATION_ID = 7041;
    private static final int SAMPLE_RATE = 48_000;
    private static final int CHANNEL_MASK = AudioFormat.CHANNEL_IN_STEREO;
    private static final int CHANNEL_COUNT = 2;
    private static final long MAX_CAPTURE_MS = 120_000;
    private static final int MAX_NONZERO_BLOCK_TIMINGS = 64;
    private final AtomicBoolean stopRequested = new AtomicBoolean(false);
    private final AtomicBoolean markRequested = new AtomicBoolean(false);
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private MediaProjection projection;
    private int targetSdkVersion = -1;
    private int windowGeneration = 0;
    private volatile long readCalls = 0;
    private volatile long zeroReads = 0;
    private volatile int recordingState = -1;
    private final long[] nonzeroBlockFirstSampleOffsets = new long[MAX_NONZERO_BLOCK_TIMINGS];
    private final long[] nonzeroBlockLastSampleOffsets = new long[MAX_NONZERO_BLOCK_TIMINGS];
    private final long[] nonzeroBlockElapsedMs = new long[MAX_NONZERO_BLOCK_TIMINGS];
    private final long[] nonzeroBlockReadSamples = new long[MAX_NONZERO_BLOCK_TIMINGS];
    private final long[] nonzeroBlockSampleCounts = new long[MAX_NONZERO_BLOCK_TIMINGS];
    private int nonzeroBlockTimingCount = 0;
    private boolean nonzeroBlockTimingTruncated = false;
    private Thread captureThread;

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_MARK.equals(intent.getAction())) {
            markRequested.set(true);
            return START_NOT_STICKY;
        }
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopRequested.set(true);
            return START_NOT_STICKY;
        }
        if (captureThread != null) return START_NOT_STICKY;
        try {
            startForeground(NOTIFICATION_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
            int resultCode = intent == null ? 0 : intent.getIntExtra(EXTRA_RESULT_CODE, 0);
            Intent resultData = intent == null ? null : getResultData(intent);
            if (resultData == null) throw new IllegalArgumentException("MediaProjection consent data is absent");
            MediaProjectionManager manager = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            projection = manager.getMediaProjection(resultCode, resultData);
            if (projection == null) throw new IllegalStateException("Android did not return a MediaProjection token");
            projection.registerCallback(new MediaProjection.Callback() {
                @Override
                public void onStop() {
                    stopRequested.set(true);
                }
            }, mainHandler);
            String targetPackage = intent.getStringExtra(EXTRA_TARGET_PACKAGE);
            if (targetPackage == null || targetPackage.isEmpty()) throw new IllegalArgumentException("target package is absent");
            ApplicationInfo targetInfo = getPackageManager().getApplicationInfo(targetPackage, 0);
            if (targetInfo.targetSdkVersion < 29) {
                throw new IllegalStateException("target player must target Android 10+ for default playback capture permission");
            }
            int targetUid = targetInfo.uid;
            targetSdkVersion = targetInfo.targetSdkVersion;
            if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                throw new SecurityException("capture app lacks RECORD_AUDIO permission");
            }
            writeReport("starting", targetPackage, targetUid, 0, 0, 0, 0, 0, 0, 0, 0, null);
            captureThread = new Thread(() -> capture(targetPackage, targetUid), "tkr-playback-capture");
            captureThread.start();
        } catch (Exception error) {
            writeReport("failed", "com.tkreawakened.player", -1, 0, 0, 0, 0, 0, 0, 0, 0, error.toString());
            Log.e(TAG, "could not start native playback capture", error);
            stopSelf(startId);
        }
        return START_NOT_STICKY;
    }

    private static Intent getResultData(Intent intent) {
        if (Build.VERSION.SDK_INT >= 33) return intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent.class);
        //noinspection deprecation
        return intent.getParcelableExtra(EXTRA_RESULT_DATA);
    }

    private void capture(String targetPackage, int targetUid) {
        AudioRecord recorder = null;
        long sampleCount = 0;
        long nonzeroSamples = 0;
        long sumSquares = 0;
        long readBlocks = 0;
        long nonzeroBlocks = 0;
        int peak = 0;
        String errorText = null;
        long startedAt = System.currentTimeMillis();
        long startedElapsed = SystemClock.elapsedRealtime();
        nonzeroBlockTimingCount = 0;
        nonzeroBlockTimingTruncated = false;
        try {
            int minBuffer = AudioRecord.getMinBufferSize(SAMPLE_RATE, CHANNEL_MASK, AudioFormat.ENCODING_PCM_16BIT);
            if (minBuffer <= 0) throw new IllegalStateException("AudioRecord returned invalid buffer size " + minBuffer);
            AudioFormat format = new AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(SAMPLE_RATE)
                    .setChannelMask(CHANNEL_MASK)
                    .build();
            android.media.AudioPlaybackCaptureConfiguration config =
                    new android.media.AudioPlaybackCaptureConfiguration.Builder(projection)
                            .addMatchingUid(targetUid)
                            .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                            .addMatchingUsage(AudioAttributes.USAGE_GAME)
                            .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                            .build();
            recorder = new AudioRecord.Builder()
                    .setAudioFormat(format)
                    .setBufferSizeInBytes(minBuffer * 2)
                    .setAudioPlaybackCaptureConfig(config)
                    .build();
            if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                throw new IllegalStateException("AudioRecord did not initialize");
            }
            recorder.startRecording();
            recordingState = recorder.getRecordingState();
            writeReport("recording", targetPackage, targetUid, sampleCount, nonzeroSamples, sumSquares, peak,
                    readBlocks, nonzeroBlocks, 0, startedAt, null);
            short[] buffer = new short[Math.max(1024, minBuffer / 2)];
            long deadline = startedElapsed + MAX_CAPTURE_MS;
            long lastReport = startedElapsed;
            while (!stopRequested.get() && SystemClock.elapsedRealtime() < deadline) {
                if (markRequested.getAndSet(false)) {
                    recorder.stop();
                    recorder.startRecording();
                    sampleCount = 0;
                    readCalls = 0;
                    zeroReads = 0;
                    readBlocks = 0;
                    nonzeroBlocks = 0;
                    nonzeroBlockTimingCount = 0;
                    nonzeroBlockTimingTruncated = false;
                    nonzeroSamples = 0;
                    sumSquares = 0;
                    peak = 0;
                    startedAt = System.currentTimeMillis();
                    startedElapsed = SystemClock.elapsedRealtime();
                    lastReport = startedElapsed;
                    windowGeneration += 1;
                    writeReport("recording", targetPackage, targetUid, sampleCount, nonzeroSamples,
                            sumSquares, peak, readBlocks, nonzeroBlocks, 0, startedAt, null);
                }
                int read = recorder.read(buffer, 0, buffer.length, AudioRecord.READ_NON_BLOCKING);
                readCalls += 1;
                if (read == 0) zeroReads += 1;
                if (read < 0) throw new IllegalStateException("AudioRecord.read failed with code " + read);
                long blockNonzeroSamples = 0;
                long blockFirstNonzeroSampleOffset = -1;
                long blockLastNonzeroSampleOffset = -1;
                for (int index = 0; index < read; index++) {
                    int value = buffer[index];
                    int absolute = Math.abs(value);
                    if (absolute > peak) peak = absolute;
                    if (value != 0) {
                        if (blockNonzeroSamples == 0) blockFirstNonzeroSampleOffset = sampleCount + index;
                        blockLastNonzeroSampleOffset = sampleCount + index;
                        nonzeroSamples += 1;
                        blockNonzeroSamples += 1;
                    }
                    sumSquares += (long) value * value;
                }
                if (read > 0) {
                    readBlocks += 1;
                    if (blockNonzeroSamples > 0) nonzeroBlocks += 1;
                }
                sampleCount += read;
                long now = SystemClock.elapsedRealtime();
                if (blockNonzeroSamples > 0) {
                    if (nonzeroBlockTimingCount < MAX_NONZERO_BLOCK_TIMINGS) {
                        int timingIndex = nonzeroBlockTimingCount++;
                        nonzeroBlockFirstSampleOffsets[timingIndex] = blockFirstNonzeroSampleOffset;
                        nonzeroBlockLastSampleOffsets[timingIndex] = blockLastNonzeroSampleOffset;
                        nonzeroBlockElapsedMs[timingIndex] = now - startedElapsed;
                        nonzeroBlockReadSamples[timingIndex] = read;
                        nonzeroBlockSampleCounts[timingIndex] = blockNonzeroSamples;
                    } else {
                        nonzeroBlockTimingTruncated = true;
                    }
                }
                if (now - lastReport >= 1_000) {
                    writeReport("recording", targetPackage, targetUid, sampleCount, nonzeroSamples, sumSquares, peak,
                            readBlocks, nonzeroBlocks, now - startedElapsed, startedAt, null);
                    lastReport = now;
                }
                if (read == 0) SystemClock.sleep(10);
            }
        } catch (Exception error) {
            errorText = error.toString();
            Log.e(TAG, "native playback capture failed", error);
        } finally {
            if (recorder != null) {
                try { recorder.stop(); } catch (IllegalStateException ignored) {}
                recorder.release();
            }
            String status = errorText == null ? "complete" : "failed";
            writeReport(status, targetPackage, targetUid, sampleCount, nonzeroSamples, sumSquares, peak,
                    readBlocks, nonzeroBlocks, SystemClock.elapsedRealtime() - startedElapsed, startedAt, errorText);
            if (projection != null) {
                try { projection.stop(); } catch (RuntimeException ignored) {}
                projection = null;
            }
            mainHandler.post(() -> {
                stopForeground(STOP_FOREGROUND_REMOVE);
                stopSelf();
            });
        }
    }

    private void writeReport(String status, String targetPackage, int targetUid, long samples,
                             long nonzeroSamples, long sumSquares, int peak, long blocks, long nonzeroBlocks,
                             long durationMs, long startedAt, String error) {
        try {
            double rms = samples == 0 ? 0 : Math.sqrt((double) sumSquares / samples) / 32768.0;
            JSONObject report = new JSONObject()
                    .put("schema", 2)
                    .put("windowGeneration", windowGeneration)
                    .put("status", status)
                    .put("targetPackage", targetPackage)
                    .put("targetUid", targetUid)
                    .put("targetSdkVersion", targetSdkVersion)
                    .put("captureUsages", new int[]{AudioAttributes.USAGE_MEDIA, AudioAttributes.USAGE_GAME, AudioAttributes.USAGE_UNKNOWN})
                    .put("sampleRate", SAMPLE_RATE)
                    .put("channels", CHANNEL_COUNT)
                    .put("samples", samples)
                    .put("nonzeroSamples", nonzeroSamples)
                    .put("frames", samples / CHANNEL_COUNT)
                    .put("peakNormalized", peak / 32768.0)
                    .put("rmsNormalized", rms)
                    .put("durationMs", durationMs)
                    .put("startedAtEpochMs", startedAt)
                    .put("recordingState", recordingState)
                    .put("readCalls", readCalls)
                    .put("zeroReads", zeroReads)
                    .put("readBlocks", blocks)
                    .put("nonzeroBlocks", nonzeroBlocks);
            org.json.JSONArray nonzeroBlockTimings = new org.json.JSONArray();
            for (int index = 0; index < nonzeroBlockTimingCount; index++) {
                nonzeroBlockTimings.put(new JSONObject()
                        .put("firstNonzeroSampleOffset", nonzeroBlockFirstSampleOffsets[index])
                        .put("lastNonzeroSampleOffset", nonzeroBlockLastSampleOffsets[index])
                        .put("elapsedMsAtRead", nonzeroBlockElapsedMs[index])
                        .put("readSampleCount", nonzeroBlockReadSamples[index])
                        .put("nonzeroSampleCount", nonzeroBlockSampleCounts[index]));
            }
            report.put("nonzeroBlockTimings", nonzeroBlockTimings)
                    .put("nonzeroBlockTimingTruncated", nonzeroBlockTimingTruncated);
            if (error != null) report.put("error", error);
            AtomicFile file = new AtomicFile(new File(getFilesDir(), "capture.json"));
            FileOutputStream stream = file.startWrite();
            try {
                stream.write((report.toString() + "\n").getBytes(StandardCharsets.UTF_8));
                file.finishWrite(stream);
            } catch (Exception writeError) {
                file.failWrite(stream);
                throw writeError;
            }
        } catch (Exception reportError) {
            Log.e(TAG, "could not write capture report", reportError);
        }
    }

    private void createNotificationChannel() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL_ID, "Audio proof capture", NotificationManager.IMPORTANCE_LOW));
    }

    private Notification notification() {
        return new Notification.Builder(this, CHANNEL_ID)
                .setContentTitle("TKR audio proof capture")
                .setContentText("Capturing only the test player app's playback")
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setOngoing(true)
                .build();
    }

    @Override
    public void onDestroy() {
        stopRequested.set(true);
        if (projection != null) {
            try { projection.stop(); } catch (RuntimeException ignored) {}
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
