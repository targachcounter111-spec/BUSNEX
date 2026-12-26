package bd.busnex.livetracker

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : Activity() {
    private lateinit var status: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        status = TextView(this).apply {
            text = "BUSNEX Live Tracker — Android prototype\nTracking is not connected to BUSNEX yet."
            textSize = 18f
            setPadding(32, 40, 32, 24)
        }
        val start = Button(this).apply {
            text = "Start Local GPS Test"
            setOnClickListener { requestPermissionsThenStart() }
        }
        val stop = Button(this).apply {
            text = "Stop Trip"
            setOnClickListener {
                startService(Intent(this@MainActivity, LocationTrackingService::class.java)
                    .setAction(LocationTrackingService.ACTION_STOP))
                status.text = "Tracking stopped."
            }
        }
        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(24, 24, 24, 24)
            addView(status)
            addView(start)
            addView(stop)
        })
    }

    private fun requestPermissionsThenStart() {
        val required = mutableListOf(
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION
        )
        if (Build.VERSION.SDK_INT >= 33) required.add(Manifest.permission.POST_NOTIFICATIONS)
        val missing = required.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, missing.toTypedArray(), REQUEST_CODE)
            return
        }
        startLocationService()
    }

    override fun onRequestPermissionsResult(
        requestCode: Int, permissions: Array<out String>, grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQUEST_CODE && grantResults.isNotEmpty() &&
            grantResults.all { it == PackageManager.PERMISSION_GRANTED }) {
            startLocationService()
        } else {
            status.text = "Location and notification permissions are required."
        }
    }

    private fun startLocationService() {
        val intent = Intent(this, LocationTrackingService::class.java)
            .setAction(LocationTrackingService.ACTION_START)
        ContextCompat.startForegroundService(this, intent)
        status.text = "Local GPS test started. Lock screen to test foreground tracking."
    }

    companion object { private const val REQUEST_CODE = 501 }
}
