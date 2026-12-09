package com.azkar.counter;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * Foreground service (type "microphone") that runs while the app's microphone is open.
 *
 * Without it Android silences the microphone of an app that is not on screen, so counting would stop as soon
 * as the screen turns off. While it runs:
 *   - the app keeps the right to use the microphone in the background (this needs the visible notification);
 *   - a partial wake lock keeps the CPU awake so recognition and counting continue with the screen off.
 * The notification has a "stop" button, so the microphone can be closed with the screen off / from the shade.
 */
public class AzkarMicService extends Service {
    static final String ACTION_STOP = "com.azkar.counter.STOP_MIC";
    private static final String CHANNEL_ID = "azkar_mic";
    private static final int NOTIFICATION_ID = 4107;
    private static final long WAKE_LOCK_MAX_MS = 4L * 60 * 60 * 1000;   // safety net: never hold the CPU forever

    private PowerManager.WakeLock wakeLock;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            AzkarMicPlugin.onStopRequestedFromNotification();   // tells the page to close the microphone
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            Notification n = buildNotification();
            if (Build.VERSION.SDK_INT >= 30) {            // typed foreground services: Android 11+
                startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            } else {
                startForeground(NOTIFICATION_ID, n);
            }
        } catch (RuntimeException e) {          // e.g. start not allowed: do not crash the app, just give up
            stopSelf();
            return START_NOT_STICKY;
        }
        acquireWakeLock();
        return START_NOT_STICKY;                 // if Android kills it, do not restart: the page would not be listening
    }

    @Override
    public void onDestroy() {
        releaseWakeLock();
        super.onDestroy();
    }

    private void acquireWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) return;
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm == null) return;
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "azkar:mic");
        wakeLock.setReferenceCounted(false);
        wakeLock.acquire(WAKE_LOCK_MAX_MS);
    }

    private void releaseWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        wakeLock = null;
    }

    @SuppressWarnings("deprecation")
    private void stopForegroundCompat() {
        stopForeground(true);
    }

    @SuppressWarnings("deprecation")
    private Notification buildNotification() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) {
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL_ID, getString(R.string.azkar_mic_channel), NotificationManager.IMPORTANCE_LOW);
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
            b = new Notification.Builder(this, CHANNEL_ID);
        } else {
            b = new Notification.Builder(this);
        }

        int immutable = Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0;
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (open != null) {
            open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            b.setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | immutable));
        }
        Intent stop = new Intent(this, AzkarMicService.class).setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(this, 1, stop, PendingIntent.FLAG_UPDATE_CURRENT | immutable);

        b.setSmallIcon(R.drawable.ic_stat_mic)
         .setContentTitle(getString(R.string.azkar_mic_title))
         .setContentText(getString(R.string.azkar_mic_text))
         .setOngoing(true)
         .setOnlyAlertOnce(true)
         .addAction(android.R.drawable.ic_menu_close_clear_cancel, getString(R.string.azkar_mic_stop), stopPi);
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return b.build();
    }
}
