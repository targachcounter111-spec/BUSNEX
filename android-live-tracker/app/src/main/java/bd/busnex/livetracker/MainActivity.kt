package bd.busnex.livetracker

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.widget.*
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private val executor = Executors.newSingleThreadExecutor()
    private lateinit var loginId: EditText
    private lateinit var password: EditText
    private lateinit var tripSpinner: Spinner
    private lateinit var status: TextView
    private lateinit var identity: TextView
    private lateinit var startButton: Button
    private lateinit var stopButton: Button
    private lateinit var viewButton: Button
    private lateinit var refreshButton: Button
    private lateinit var loginButton: Button
    private var accessToken = ""
    private var refreshToken = ""
    private var profile: JSONObject? = null
    private var trips = JSONArray()
    private var canShareGps = false
    private var canViewGps = false
    private val tripLabels = mutableListOf<String>()
    private val refreshHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private val refreshRunnable = object : Runnable {
        override fun run() {
            if (accessToken.isNotBlank()) refreshTrips(silent = true)
            refreshHandler.postDelayed(this, 20_000L)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        buildScreen()
        refreshHandler.postDelayed(refreshRunnable, 20_000L)
    }

    private fun buildScreen() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(24, 28, 24, 24)
            setBackgroundColor(0xFFF4FAF5.toInt())
        }
        val heading = TextView(this).apply {
            text = "BUSNEX LIVE GPS"
            textSize = 23f
            setTextColor(0xFF14532D.toInt())
            setPadding(0, 0, 0, 8)
        }
        val subheading = TextView(this).apply {
            text = "Android Live Location · Authorized BUSNEX ID"
            textSize = 13f
            setTextColor(0xFF52645A.toInt())
            setPadding(0, 0, 0, 18)
        }
        identity = TextView(this).apply { text = "Login করে আপনার GPS Permission যাচাই করুন"; textSize = 14f }
        loginId = EditText(this).apply { hint = "BUSNEX Login ID"; singleLine = true }
        password = EditText(this).apply {
            hint = "Password"
            singleLine = true
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
        }
        loginButton = Button(this).apply {
            text = "BUSNEX Login"
            setOnClickListener { performLogin() }
        }
        tripSpinner = Spinner(this)
        status = TextView(this).apply {
            text = "প্রথমে BUSNEX Login করুন।"
            textSize = 13f
            setTextColor(0xFF334155.toInt())
            setPadding(0, 12, 0, 14)
        }
        refreshButton = Button(this).apply {
            text = "Trip / Location Refresh"
            setOnClickListener { refreshTrips(false) }
        }
        startButton = Button(this).apply {
            text = "▶ Start Trip"
            isEnabled = false
            setOnClickListener { requestPermissionsThenStart() }
        }
        stopButton = Button(this).apply {
            text = "■ Stop Trip"
            isEnabled = false
            setOnClickListener {
                startService(Intent(this@MainActivity, LocationTrackingService::class.java)
                    .setAction(LocationTrackingService.ACTION_STOP))
                status.text = "Stop request পাঠানো হয়েছে।"
                stopButton.isEnabled = false
            }
        }
        viewButton = Button(this).apply {
            text = "◎ View Live Location"
            isEnabled = false
            setOnClickListener { openSelectedLocation() }
        }
        val logoutButton = Button(this).apply {
            text = "Logout"
            setOnClickListener {
                if (BusnexSecurePrefs.get(this).getString(KEY_SESSION, null) != null) {
                    startService(Intent(this@MainActivity, LocationTrackingService::class.java)
                        .setAction(LocationTrackingService.ACTION_STOP)
                        .putExtra(LocationTrackingService.EXTRA_SESSION_ID, BusnexSecurePrefs.get(this).getString(KEY_SESSION, ""))
                        .putExtra(LocationTrackingService.EXTRA_ACCESS_TOKEN, accessToken.ifBlank { BusnexSecurePrefs.get(this).getString(KEY_ACCESS, "") })
                        .putExtra(LocationTrackingService.EXTRA_REFRESH_TOKEN, refreshToken.ifBlank { BusnexSecurePrefs.get(this).getString(KEY_REFRESH, "") }))
                }
                accessToken = ""; refreshToken = ""; profile = null; trips = JSONArray()
                canShareGps = false; canViewGps = false
                BusnexSecurePrefs.get(this).edit().clear().apply()
                identity.text = "Logout হয়েছে।"
                status.text = "আবার Login করতে হবে।"
                startButton.isEnabled = false; stopButton.isEnabled = false; viewButton.isEnabled = false
                tripSpinner.adapter = null
            }
        }
        root.addView(heading); root.addView(subheading); root.addView(identity)
        root.addView(loginId); root.addView(password); root.addView(loginButton)
        root.addView(tripSpinner); root.addView(refreshButton)
        root.addView(startButton); root.addView(stopButton); root.addView(viewButton)
        root.addView(logoutButton); root.addView(status)
        setContentView(ScrollView(this).apply { addView(root) })
    }

    private fun performLogin() {
        val id = loginId.text.toString().trim()
        val pass = password.text.toString()
        if (id.isBlank() || pass.isBlank()) { status.text = "Login ID ও Password লিখুন।"; return }
        setBusy(true, "BUSNEX Login যাচাই হচ্ছে...")
        executor.execute {
            try {
                val (tokens, userProfile) = BusnexApi.login(id, pass)
                if (userProfile.optBoolean("is_active", true).not()) throw IllegalStateException("এই BUSNEX ID বন্ধ রয়েছে।")
                val role = userProfile.optString("role")
                if (role !in listOf("super_admin", "company_manager", "counter_operator", "nb_sub_manager", "dhaka_sub_manager")) {
                    throw IllegalStateException("এই ID-তে Live GPS ব্যবহার অনুমোদিত নয়।")
                }
                accessToken = tokens.accessToken
                refreshToken = tokens.refreshToken
                profile = userProfile
                val prefs = BusnexSecurePrefs.get(this)
                prefs.edit().putString(KEY_ACCESS, accessToken).putString(KEY_REFRESH, refreshToken)
                    .putString(KEY_PROFILE_ID, userProfile.optString("id")).apply()
                val gpsPermissions = BusnexApi.getMyPermissions(accessToken)
                canShareGps = gpsPermissions.optBoolean("can_share_location", false)
                canViewGps = gpsPermissions.optBoolean("can_view_live_location", false)
                val rows = BusnexApi.listGpsTrips(accessToken)
                trips = rows
                runOnUiThread {
                    identity.text = (userProfile.optString("full_name").ifBlank { id }) +
                        " · " + role.replace('_', ' ').uppercase()
                    password.text.clear()
                    renderTrips()
                    status.text = "Share Location: ${if (canShareGps) "ON" else "OFF"} · View Live Location: ${if (canViewGps) "ON" else "OFF"}" +
                        if (rows.length() == 0) "\nএই ID-এর জন্য কোনো অনুমোদিত Trip পাওয়া যায়নি। Company/Region Access যাচাই করুন।"
                        else "\nঅনুমোদিত Trip: ${rows.length()} · GPS Permission সার্ভার থেকে যাচাই হয়েছে।"
                    setBusy(false)
                }
            } catch (error: Exception) {
                runOnUiThread { status.text = "Login হয়নি: ${error.message}"; setBusy(false) }
            }
        }
    }

    private fun refreshTrips(silent: Boolean) {
        if (accessToken.isBlank()) return
        if (!silent) status.text = "অনুমোদিত Trip ও Live Location Refresh হচ্ছে..."
        executor.execute {
            try {
                val gpsPermissions = BusnexApi.getMyPermissions(accessToken)
                canShareGps = gpsPermissions.optBoolean("can_share_location", false)
                canViewGps = gpsPermissions.optBoolean("can_view_live_location", false)
                val rows = BusnexApi.listGpsTrips(accessToken)
                trips = rows
                runOnUiThread {
                    val selected = tripSpinner.selectedItemPosition
                    renderTrips(selected)
                    if (!silent) status.text = "Trip / Location আপডেট হয়েছে।"
                }
            } catch (error: Exception) {
                if (!silent) runOnUiThread { status.text = "Refresh হয়নি: ${error.message}" }
            }
        }
    }

    private fun renderTrips(keepPosition: Int = 0) {
        tripLabels.clear()
        for (i in 0 until trips.length()) {
            val trip = trips.getJSONObject(i)
            val route = trip.optString("route_name").ifBlank {
                trip.optString("starting_point") + " → " + trip.optString("ending_point")
            }
            val coach = trip.optString("coach_number").ifBlank { "Coach" }
            val departure = trip.optString("departure_time").replace("T", " ").take(16)
            val active = if (trip.optString("active_session_id").isNotBlank()) " · TRACKING" else ""
            tripLabels.add("$coach · $route · $departure$active")
        }
        tripSpinner.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, tripLabels)
        if (tripLabels.isNotEmpty()) tripSpinner.setSelection(keepPosition.coerceIn(0, tripLabels.lastIndex))
        updateActionButtons()
        tripSpinner.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: AdapterView<*>?) = updateActionButtons()
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) = updateActionButtons()
        }
    }

    private fun selectedTrip(): JSONObject? {
        val index = tripSpinner.selectedItemPosition
        return if (index >= 0 && index < trips.length()) trips.optJSONObject(index) else null
    }

    private fun updateActionButtons() {
        val trip = selectedTrip()
        val canShare = canShareGps && trip?.optBoolean("can_share", false) == true
        val canView = canViewGps && trip?.optBoolean("can_view", false) == true
        val activeSession = trip?.optString("active_session_id").orEmpty()
        startButton.visibility = if (canShare) View.VISIBLE else View.GONE
        startButton.isEnabled = canShare && activeSession.isBlank()
        val ownSession = activeSession.isNotBlank() &&
            activeSession == BusnexSecurePrefs.get(this).getString(KEY_SESSION, null)
        stopButton.visibility = if (ownSession) View.VISIBLE else View.GONE
        stopButton.isEnabled = ownSession
        viewButton.visibility = if (canView) View.VISIBLE else View.GONE
        viewButton.isEnabled = canView
    }

    private fun requestPermissionsThenStart() {
        val required = mutableListOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        if (Build.VERSION.SDK_INT >= 33) required.add(Manifest.permission.POST_NOTIFICATIONS)
        val missing = required.filter { ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, missing.toTypedArray(), REQUEST_CODE)
            return
        }
        startSelectedTrip()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQUEST_CODE && grantResults.isNotEmpty() &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED &&
            (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)) {
            startSelectedTrip()
        } else if (requestCode == REQUEST_CODE) {
            status.text = "Precise Location Permission না থাকায় Trip শুরু করা যায়নি।"
        }
    }

    private fun startSelectedTrip() {
        val trip = selectedTrip() ?: return
        if (!trip.optBoolean("can_share", false)) { status.text = "এই ID-এর Share Location Permission নেই।"; return }
        val tripId = trip.optString("trip_id")
        if (tripId.isBlank()) return
        startButton.isEnabled = false
        status.text = "Trip Start ও Server Permission যাচাই হচ্ছে..."
        executor.execute {
            try {
                val sessionId = BusnexApi.startTrip(accessToken, tripId)
                BusnexSecurePrefs.get(this).edit().putString(KEY_SESSION, sessionId).apply()
                val intent = Intent(this, LocationTrackingService::class.java)
                    .setAction(LocationTrackingService.ACTION_START)
                    .putExtra(LocationTrackingService.EXTRA_SESSION_ID, sessionId)
                    .putExtra(LocationTrackingService.EXTRA_ACCESS_TOKEN, accessToken)
                    .putExtra(LocationTrackingService.EXTRA_REFRESH_TOKEN, refreshToken)
                runOnUiThread {
                    ContextCompat.startForegroundService(this, intent)
                    status.text = "Trip Started · GPS Sharing চালু। স্ক্রিন Lock করলেও চলবে; Notification থেকে Stop করা যাবে।"
                    stopButton.isEnabled = true
                    refreshTrips(true)
                }
            } catch (error: Exception) {
                runOnUiThread { status.text = "Trip Start হয়নি: ${error.message}"; updateActionButtons() }
            }
        }
    }

    private fun openSelectedLocation() {
        val trip = selectedTrip() ?: return
        if (!trip.optBoolean("can_view", false)) { status.text = "এই ID-এর View Permission নেই।"; return }
        val lat = trip.optDouble("latitude", Double.NaN)
        val lon = trip.optDouble("longitude", Double.NaN)
        if (!lat.isFinite() || !lon.isFinite()) {
            status.text = "এখনো কোনো নতুন GPS Location পাওয়া যায়নি। কিছুক্ষণ পর Refresh করুন।"
            return
        }
        val captured = trip.optString("captured_at")
        val ageSeconds = try { (System.currentTimeMillis() - java.time.Instant.parse(captured).toEpochMilli()) / 1000 } catch (_: Exception) { Long.MAX_VALUE }
        val freshness = when {
            ageSeconds <= 60 -> "LIVE"
            ageSeconds <= 180 -> "DELAYED"
            else -> "STALE"
        }
        status.text = "$freshness · Last update: $captured · Accuracy: ${trip.optDouble("accuracy_m", 0.0)} m"
        val uri = Uri.parse("https://www.google.com/maps/search/?api=1&query=$lat,$lon")
        startActivity(Intent(Intent.ACTION_VIEW, uri))
    }

    private fun setBusy(busy: Boolean, message: String? = null) {
        loginButton.isEnabled = !busy
        if (message != null) status.text = message
    }

    override fun onDestroy() {
        refreshHandler.removeCallbacks(refreshRunnable)
        executor.shutdown()
        super.onDestroy()
    }

    companion object {
        private const val REQUEST_CODE = 501
        const val PREFS = "busnex_live_gps"
        const val KEY_ACCESS = "access_token"
        const val KEY_REFRESH = "refresh_token"
        const val KEY_SESSION = "session_id"
        const val KEY_PROFILE_ID = "profile_id"
    }
}
