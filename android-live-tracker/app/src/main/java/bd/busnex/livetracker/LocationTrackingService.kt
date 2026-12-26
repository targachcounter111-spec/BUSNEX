package bd.busnex.livetracker

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import com.google.android.gms.location.*

/**
 * Isolated local GPS prototype only.
 * Backend upload and BUSNEX trip authorization are intentionally not wired yet.
 */
class LocationTrackingService : Service() {
    private lateinit var fused: FusedLocationProviderClient
    private var requesting = false

    private val callback = object : LocationCallback() {
        override fun onLocationResult(result: LocationResult) {
            result.lastLocation?.let { location ->
                // Local prototype hook. A reviewed authenticated uploader will be added later.
                sendBroadcast(Intent(ACTION_LOCATION).apply {
                    setPackage(packageName)
                    putExtra(EXTRA_LATITUDE, location.latitude)
                    putExtra(EXTRA_LONGITUDE, location.longitude)
                    putExtra(EXTRA_ACCURACY, location.accuracy)
                    putExtra(EXTRA_CAPTURED_AT, location.time)
                    putExtra(EXTRA_SPEED, location.speed)
                    putExtra(EXTRA_BEARING, location.bearing)
                })
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        fused = LocationServices.getFusedLocationProviderClient(this)
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopLocationUpdates()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_START -> startTracking()
            else -> stopSelf()
        }
        return START_NOT_STICKY
    }

    private fun startTracking() {
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceCompat.startForeground(
                this, NOTIFICATION_ID, notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        if (requesting) return
        val request = LocationRequest.Builder(
            Priority.PRIORITY_HIGH_ACCURACY, 20_000L
        ).setMinUpdateIntervalMillis(10_000L)
            .setMinUpdateDistanceMeters(30f)
            .build()

        try {
            fused.requestLocationUpdates(request, callback, mainLooper)
            requesting = true
        } catch (_: SecurityException) {
            stopSelf()
        }
    }

    private fun stopLocationUpdates() {
        if (::fused.isInitialized) fused.removeLocationUpdates(callback)
        requesting = false
    }

    private fun buildNotification(): Notification {
        val stopIntent = PendingIntent.getService(
            this, 10,
            Intent(this, LocationTrackingService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle("BUSNEX Live Tracking")
            .setContentText("Trip location sharing is active")
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .addAction(android.R.drawable.ic_media_pause, "Stop Trip", stopIntent)
            .build()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_ID,
                    "BUSNEX Live Tracking",
                    NotificationManager.IMPORTANCE_LOW
                )
            )
        }
    }

    override fun onDestroy() {
        stopLocationUpdates()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val ACTION_START = "bd.busnex.livetracker.START"
        const val ACTION_STOP = "bd.busnex.livetracker.STOP"
        const val ACTION_LOCATION = "bd.busnex.livetracker.LOCATION"
        const val EXTRA_LATITUDE = "latitude"
        const val EXTRA_LONGITUDE = "longitude"
        const val EXTRA_ACCURACY = "accuracy"
        const val EXTRA_CAPTURED_AT = "captured_at"
        const val EXTRA_SPEED = "speed"
        const val EXTRA_BEARING = "bearing"
        private const val CHANNEL_ID = "busnex_live_tracking"
        private const val NOTIFICATION_ID = 4201
    }
}
