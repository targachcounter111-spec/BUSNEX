package bd.busnex.livetracker

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import com.google.android.gms.location.*
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors

/**
 * Android foreground GPS service. Location uploads are authenticated and checked
 * again by Supabase for the current Share permission and trip-region access.
 */
class LocationTrackingService : Service() {
    private lateinit var fused: FusedLocationProviderClient
    private lateinit var prefs: SharedPreferences
    private val io = Executors.newSingleThreadExecutor()
    private var requesting = false
    private var sessionId = ""
    private var accessToken = ""
    private var refreshToken = ""
    private val permissionWatch = android.os.Handler(android.os.Looper.getMainLooper())
    private val permissionWatchTask = object : Runnable {
        override fun run() {
            if (sessionId.isBlank() || accessToken.isBlank()) return
            io.execute {
                try {
                    var rows = try { BusnexApi.listGpsTrips(accessToken) }
                    catch (first: Exception) {
                        if (first.message?.contains("401") == true || first.message?.contains("JWT") == true) {
                            val fresh = BusnexApi.refresh(refreshToken)
                            accessToken = fresh.accessToken
                            refreshToken = fresh.refreshToken
                            prefs.edit().putString(MainActivity.KEY_ACCESS, accessToken)
                                .putString(MainActivity.KEY_REFRESH, refreshToken).apply()
                            BusnexApi.listGpsTrips(accessToken)
                        } else throw first
                    }
                    var sessionStillAuthorized = false
                    for (i in 0 until rows.length()) {
                        val trip = rows.optJSONObject(i) ?: continue
                        if (trip.optString("active_session_id") == sessionId &&
                            trip.optBoolean("can_share", false)) {
                            sessionStillAuthorized = true
                            break
                        }
                    }
                    if (!sessionStillAuthorized) {
                        updateNotification("Super Admin Permission / Trip access বন্ধ · GPS থামছে")
                        stopTrackingAndCloseSession()
                    }
                } catch (_: Exception) {
                    // Temporary network loss does not stop the local foreground service.
                }
            }
            permissionWatch.postDelayed(this, 60_000L)
        }
    }

    private val callback = object : LocationCallback() {
        override fun onLocationResult(result: LocationResult) {
            val location = result.lastLocation ?: return
            val captured = isoTime(location.time)
            val point = JSONObject()
                .put("lat", location.latitude)
                .put("lon", location.longitude)
                .put("accuracy", location.accuracy.toDouble())
                .put("speed", location.speed.toDouble())
                .put("heading", location.bearing.toDouble())
                .put("captured_at", captured)
            io.execute {
                try {
                    flushQueuedLocations()
                    uploadPoint(point)
                } catch (error: Exception) {
                    val detail = error.message.orEmpty().lowercase()
                    if (detail.contains("permission") || detail.contains("trip access") ||
                        detail.contains("session is not active") || detail.contains("not found for this user") ||
                        detail.contains("share location") || detail.contains("42501")) {
                        updateNotification("Permission/Trip Access বন্ধ · GPS Sharing থামছে")
                        stopTrackingAndCloseSession()
                    } else {
                        enqueuePoint(point)
                        updateNotification("ইন্টারনেট নেই · Location সাময়িক Queue-তে")
                    }
                }
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        prefs = BusnexSecurePrefs.get(this)
        fused = LocationServices.getFusedLocationProviderClient(this)
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                sessionId = intent.getStringExtra(EXTRA_SESSION_ID).orEmpty().ifBlank { sessionId }
                accessToken = intent.getStringExtra(EXTRA_ACCESS_TOKEN).orEmpty().ifBlank { accessToken }
                refreshToken = intent.getStringExtra(EXTRA_REFRESH_TOKEN).orEmpty().ifBlank { refreshToken }
                stopTrackingAndCloseSession()
                return START_NOT_STICKY
            }
            ACTION_START -> {
                sessionId = intent.getStringExtra(EXTRA_SESSION_ID).orEmpty()
                accessToken = intent.getStringExtra(EXTRA_ACCESS_TOKEN).orEmpty()
                refreshToken = intent.getStringExtra(EXTRA_REFRESH_TOKEN).orEmpty()
                if (sessionId.isBlank() || accessToken.isBlank() || refreshToken.isBlank()) {
                    stopSelf()
                    return START_NOT_STICKY
                }
                prefs.edit().putString(MainActivity.KEY_SESSION, sessionId)
                    .putString(MainActivity.KEY_ACCESS, accessToken)
                    .putString(MainActivity.KEY_REFRESH, refreshToken).apply()
                startTracking()
            }
            else -> {
                // Android may recreate a sticky foreground service after process pressure.
                sessionId = prefs.getString(MainActivity.KEY_SESSION, "").orEmpty()
                accessToken = prefs.getString(MainActivity.KEY_ACCESS, "").orEmpty()
                refreshToken = prefs.getString(MainActivity.KEY_REFRESH, "").orEmpty()
                if (sessionId.isBlank() || accessToken.isBlank() || refreshToken.isBlank()) {
                    stopSelf()
                    return START_NOT_STICKY
                }
                startTracking()
            }
        }
        return START_STICKY
    }

    private fun startTracking() {
        val notification = buildNotification("Trip location sharing is active")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
        } else startForeground(NOTIFICATION_ID, notification)

        permissionWatch.removeCallbacks(permissionWatchTask)
        permissionWatch.postDelayed(permissionWatchTask, 60_000L)
        if (requesting) return
        val request = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 20_000L)
            .setMinUpdateIntervalMillis(10_000L)
            .setMinUpdateDistanceMeters(30f)
            .build()
        try {
            fused.requestLocationUpdates(request, callback, mainLooper)
            requesting = true
        } catch (_: SecurityException) {
            stopTrackingAndCloseSession()
        }
    }

    private fun uploadPoint(point: JSONObject) {
        try {
            BusnexApi.uploadLocation(accessToken, sessionId,
                point.getDouble("lat"), point.getDouble("lon"),
                point.optDouble("accuracy").takeIf { it.isFinite() },
                point.optDouble("speed").takeIf { it.isFinite() && it >= 0 },
                point.optDouble("heading").takeIf { it.isFinite() && it >= 0 },
                point.getString("captured_at"))
            updateNotification("GPS Location আপডেট হচ্ছে")
        } catch (firstError: Exception) {
            if (firstError.message?.contains("401") == true || firstError.message?.contains("JWT") == true) {
                val tokens = BusnexApi.refresh(refreshToken)
                accessToken = tokens.accessToken
                refreshToken = tokens.refreshToken
                prefs.edit().putString(MainActivity.KEY_ACCESS, accessToken)
                    .putString(MainActivity.KEY_REFRESH, refreshToken).apply()
                BusnexApi.uploadLocation(accessToken, sessionId,
                    point.getDouble("lat"), point.getDouble("lon"),
                    point.optDouble("accuracy").takeIf { it.isFinite() },
                    point.optDouble("speed").takeIf { it.isFinite() && it >= 0 },
                    point.optDouble("heading").takeIf { it.isFinite() && it >= 0 },
                    point.getString("captured_at"))
            } else throw firstError
        }
    }

    private fun enqueuePoint(point: JSONObject) {
        val queue = try { JSONArray(prefs.getString(KEY_QUEUE, "[]")) } catch (_: Exception) { JSONArray() }
        queue.put(point)
        val bounded = JSONArray()
        val start = (queue.length() - MAX_QUEUED_POINTS).coerceAtLeast(0)
        for (i in start until queue.length()) bounded.put(queue.getJSONObject(i))
        prefs.edit().putString(KEY_QUEUE, bounded.toString()).apply()
    }

    private fun flushQueuedLocations() {
        val queue = try { JSONArray(prefs.getString(KEY_QUEUE, "[]")) } catch (_: Exception) { JSONArray() }
        if (queue.length() == 0) return
        val now = System.currentTimeMillis()
        val remaining = JSONArray()
        for (i in 0 until queue.length()) {
            val point = queue.getJSONObject(i)
            val captured = try {
                java.time.Instant.parse(point.getString("captured_at")).toEpochMilli()
            } catch (_: Exception) { 0L }
            // Server accepts locations only up to 10 minutes old. Discard older points.
            if (captured == 0L || now - captured > 9 * 60_000L) continue
            try {
                uploadPoint(point)
            } catch (_: Exception) {
                remaining.put(point)
                for (j in i + 1 until queue.length()) remaining.put(queue.getJSONObject(j))
                break
            }
        }
        prefs.edit().putString(KEY_QUEUE, remaining.toString()).apply()
    }

    private fun stopTrackingAndCloseSession() {
        permissionWatch.removeCallbacks(permissionWatchTask)
        stopLocationUpdates()
        val oldSession = sessionId.ifBlank { prefs.getString(MainActivity.KEY_SESSION, "").orEmpty() }
        val oldToken = accessToken.ifBlank { prefs.getString(MainActivity.KEY_ACCESS, "").orEmpty() }
        val oldRefresh = refreshToken.ifBlank { prefs.getString(MainActivity.KEY_REFRESH, "").orEmpty() }
        sessionId = ""; accessToken = ""; refreshToken = ""
        prefs.edit().remove(MainActivity.KEY_SESSION).remove(KEY_QUEUE).apply()
        io.execute {
            try {
                if (oldSession.isNotBlank() && oldToken.isNotBlank()) {
                    try { BusnexApi.stopTrip(oldToken, oldSession) }
                    catch (first: Exception) {
                        if (oldRefresh.isNotBlank()) {
                            val fresh = BusnexApi.refresh(oldRefresh)
                            prefs.edit().putString(MainActivity.KEY_ACCESS, fresh.accessToken)
                                .putString(MainActivity.KEY_REFRESH, fresh.refreshToken).apply()
                            BusnexApi.stopTrip(fresh.accessToken, oldSession)
                        } else throw first
                    }
                }
            } catch (_: Exception) { /* The server will show a stale session for review if offline. */ }
            android.os.Handler(mainLooper).post {
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
        }
    }

    private fun stopLocationUpdates() {
        if (::fused.isInitialized) fused.removeLocationUpdates(callback)
        requesting = false
    }

    private fun isoTime(milliseconds: Long): String {
        val formatter = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
        formatter.timeZone = TimeZone.getTimeZone("UTC")
        return formatter.format(Date(milliseconds))
    }

    private fun buildNotification(message: String): Notification {
        val stopIntent = PendingIntent.getService(this, 10,
            Intent(this, LocationTrackingService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val openIntent = PendingIntent.getActivity(this, 11,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle("BUSNEX Live Tracking")
            .setContentText(message)
            .setContentIntent(openIntent)
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .addAction(android.R.drawable.ic_media_pause, "Stop Trip", stopIntent)
            .build()
    }

    private fun updateNotification(message: String) {
        val manager = getSystemService(NotificationManager::class.java)
        manager.notify(NOTIFICATION_ID, buildNotification(message))
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "BUSNEX Live Tracking", NotificationManager.IMPORTANCE_LOW))
        }
    }

    override fun onDestroy() {
        permissionWatch.removeCallbacks(permissionWatchTask)
        stopLocationUpdates()
        io.shutdown()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val ACTION_START = "bd.busnex.livetracker.START"
        const val ACTION_STOP = "bd.busnex.livetracker.STOP"
        const val EXTRA_SESSION_ID = "session_id"
        const val EXTRA_ACCESS_TOKEN = "access_token"
        const val EXTRA_REFRESH_TOKEN = "refresh_token"
        private const val CHANNEL_ID = "busnex_live_tracking"
        private const val NOTIFICATION_ID = 4201
        private const val KEY_QUEUE = "pending_location_queue"
        private const val MAX_QUEUED_POINTS = 20
    }
}
