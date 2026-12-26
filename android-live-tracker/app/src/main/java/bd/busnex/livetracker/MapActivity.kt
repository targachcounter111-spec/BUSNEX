package bd.busnex.livetracker

import android.app.Activity
import android.os.Bundle
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.view.ViewGroup
import android.graphics.Color
import android.view.Gravity
import android.webkit.WebSettings
import org.json.JSONObject
import java.time.Instant
import java.util.concurrent.Executors

/** Authenticated map viewer. Coordinates are fetched through the user's GPS-protected RPC every 20 seconds. */
class MapActivity : Activity() {
    private lateinit var mapView: WebView
    private lateinit var status: TextView
    private val executor = Executors.newSingleThreadExecutor()
    private val handler = android.os.Handler(android.os.Looper.getMainLooper())
    private var accessToken = ""
    private var refreshToken = ""
    private var tripId = ""
    private var pageReady = false
    private var loading = false

    private val refreshTask = object : Runnable {
        override fun run() {
            refreshLocation()
            handler.postDelayed(this, 20_000L)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        accessToken = intent.getStringExtra(EXTRA_ACCESS_TOKEN).orEmpty()
        refreshToken = intent.getStringExtra(EXTRA_REFRESH_TOKEN).orEmpty()
        tripId = intent.getStringExtra(EXTRA_TRIP_ID).orEmpty()
        if (accessToken.isBlank() || refreshToken.isBlank() || tripId.isBlank()) {
            finish()
            return
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(245, 249, 246))
        }
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(18, 16, 18, 12)
            setBackgroundColor(Color.rgb(20, 75, 48))
        }
        val title = TextView(this).apply {
            text = "BUSNEX · LIVE BUS LOCATION"
            textSize = 17f
            setTextColor(Color.WHITE)
        }
        status = TextView(this).apply {
            text = "Live GPS Location লোড হচ্ছে..."
            textSize = 12f
            setTextColor(Color.rgb(225, 245, 231))
            setPadding(0, 8, 0, 0)
        }
        val refresh = Button(this).apply {
            text = "↻ Refresh"
            setOnClickListener { refreshLocation() }
        }
        header.addView(title)
        header.addView(status)
        header.addView(refresh)
        mapView = WebView(this).apply {
            setBackgroundColor(Color.rgb(237, 243, 239))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            webViewClient = WebViewClient()
        }
        root.addView(header, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        root.addView(mapView, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)
        mapView.loadDataWithBaseURL("https://unpkg.com/", MAP_HTML, "text/html", "UTF-8", null)
        handler.post(refreshTask)
    }

    private fun refreshLocation() {
        if (loading || isFinishing) return
        loading = true
        executor.execute {
            try {
                var rows = try {
                    BusnexApi.listGpsTrips(accessToken)
                } catch (first: Exception) {
                    if (first.message?.contains("401") == true || first.message?.contains("JWT") == true) {
                        val fresh = BusnexApi.refresh(refreshToken)
                        accessToken = fresh.accessToken
                        refreshToken = fresh.refreshToken
                        BusnexSecurePrefs.get(this).edit()
                            .putString(MainActivity.KEY_ACCESS, accessToken)
                            .putString(MainActivity.KEY_REFRESH, refreshToken).apply()
                        BusnexApi.listGpsTrips(accessToken)
                    } else throw first
                }
                var selected: JSONObject? = null
                for (i in 0 until rows.length()) {
                    val row = rows.optJSONObject(i) ?: continue
                    if (row.optString("trip_id") == tripId) {
                        selected = row
                        break
                    }
                }
                val trip = selected
                runOnUiThread {
                    loading = false
                    if (trip == null || !trip.optBoolean("can_view", false)) {
                        status.text = "এই Trip-এর Live View Permission আর চালু নেই।"
                        handler.removeCallbacks(refreshTask)
                        finish()
                        return@runOnUiThread
                    }
                    val lat = trip.optDouble("latitude", Double.NaN)
                    val lon = trip.optDouble("longitude", Double.NaN)
                    if (!lat.isFinite() || !lon.isFinite()) {
                        status.text = "WAITING GPS · বাস থেকে প্রথম Location আসার অপেক্ষায়..."
                        return@runOnUiThread
                    }
                    val captured = trip.optString("captured_at")
                    val age = try {
                        (System.currentTimeMillis() - Instant.parse(captured).toEpochMilli()) / 1000
                    } catch (_: Exception) { Long.MAX_VALUE }
                    val state = when {
                        age <= 60 -> "LIVE"
                        age <= 180 -> "DELAYED"
                        else -> "STALE"
                    }
                    val accuracy = trip.optDouble("accuracy_m", 0.0)
                    status.text = "$state · Last update: $captured · Accuracy: ${accuracy.toInt()} m · Auto refresh 20 sec"
                    val popup = listOf(
                        trip.optString("coach_number").ifBlank { "Coach" },
                        trip.optString("route_name"),
                        state,
                        captured
                    ).filter { it.isNotBlank() }.joinToString(" · ")
                    if (pageReady) {
                        mapView.evaluateJavascript(
                            "window.updateBusMarker($lat,$lon,${JSONObject.quote(popup)});", null)
                    } else {
                        mapView.post {
                            pageReady = true
                            mapView.evaluateJavascript(
                                "window.updateBusMarker($lat,$lon,${JSONObject.quote(popup)});", null)
                        }
                    }
                }
            } catch (error: Exception) {
                runOnUiThread {
                    loading = false
                    status.text = "Location Refresh Error: ${error.message ?: "Network error"}"
                }
            }
        }
    }

    override fun onDestroy() {
        handler.removeCallbacks(refreshTask)
        executor.shutdown()
        if (::mapView.isInitialized) mapView.destroy()
        super.onDestroy()
    }

    companion object {
        const val EXTRA_TRIP_ID = "trip_id"
        const val EXTRA_ACCESS_TOKEN = "access_token"
        const val EXTRA_REFRESH_TOKEN = "refresh_token"
        const val EXTRA_COACH = "coach"
        const val EXTRA_ROUTE = "route"
        private val MAP_HTML = """
            <!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
            <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
            <style>html,body,#map{height:100%;width:100%;margin:0;background:#edf3ef} .leaflet-popup-content{font:13px Arial,sans-serif}</style>
            </head><body><div id="map"></div>
            <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
            <script>
              const map=L.map('map').setView([23.8103,90.4125],7);
              L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap'}).addTo(map);
              let marker=null;
              window.updateBusMarker=function(lat,lon,label){
                const point=[lat,lon];
                if(!marker){marker=L.circleMarker(point,{radius:10,color:'#fff',weight:3,fillColor:'#15803d',fillOpacity:1}).addTo(map);map.setView(point,14);}
                else{marker.setLatLng(point);}
                marker.bindPopup(String(label)).openPopup();
              };
            </script></body></html>
        """.trimIndent()
    }
}
