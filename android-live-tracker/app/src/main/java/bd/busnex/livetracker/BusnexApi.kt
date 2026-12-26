package bd.busnex.livetracker

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

object BusnexApi {
    const val BASE_URL = BuildConfig.SUPABASE_URL
    const val API_KEY = BuildConfig.SUPABASE_PUBLISHABLE_KEY
    private val jsonType = "application/json; charset=utf-8".toMediaType()
    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()

    data class SessionTokens(val accessToken: String, val refreshToken: String)

    private fun request(path: String, method: String, body: String?, token: String? = null): JSONObject {
        val builder = Request.Builder().url("$BASE_URL/$path")
            .header("apikey", API_KEY)
            .header("Accept", "application/json")
        if (!token.isNullOrBlank()) builder.header("Authorization", "Bearer $token")
        val requestBody = body?.toRequestBody(jsonType)
        when (method) {
            "POST" -> builder.post(requestBody ?: "{}".toRequestBody(jsonType))
            "PATCH" -> builder.patch(requestBody ?: "{}".toRequestBody(jsonType))
            else -> builder.get()
        }
        client.newCall(builder.build()).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IOException("BUSNEX API ${response.code}: ${text.take(400)}")
            return if (text.isBlank()) JSONObject() else JSONObject(text)
        }
    }

    private fun requestArray(path: String, token: String): JSONArray {
        val req = Request.Builder().url("$BASE_URL/$path")
            .header("apikey", API_KEY)
            .header("Authorization", "Bearer $token")
            .header("Accept", "application/json").get().build()
        client.newCall(req).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IOException("BUSNEX API ${response.code}: ${text.take(400)}")
            return JSONArray(text)
        }
    }

    fun login(loginId: String, password: String): Pair<SessionTokens, JSONObject> {
        val payload = JSONObject().put("login_id", loginId).put("password", password)
        val result = request("functions/v1/clever-service", "POST", payload.toString())
        val session = result.optJSONObject("session") ?: result
        val access = session.optString("access_token")
        val refresh = session.optString("refresh_token")
        if (access.isBlank() || refresh.isBlank()) throw IOException(result.optString("error", "Login session পাওয়া যায়নি।"))
        val tokens = SessionTokens(access, refresh)
        val profile = result.optJSONObject("profile") ?: getCurrentProfile(access)
        return Pair(tokens, profile)
    }

    fun getCurrentProfile(token: String): JSONObject {
        val result = request("auth/v1/user", "GET", null, token)
        val userId = result.optString("id")
        if (userId.isBlank()) throw IOException("Authentication user পাওয়া যায়নি।")
        val rows = requestArray("rest/v1/profiles?id=eq.$userId&select=id,login_id,full_name,role,company_id,is_active", token)
        if (rows.length() == 0) throw IOException("BUSNEX Profile পাওয়া যায়নি।")
        return rows.getJSONObject(0)
    }

    fun getMyPermissions(token: String): JSONObject {
        val req = Request.Builder().url("$BASE_URL/rest/v1/rpc/busnex_gps_get_my_permissions")
            .header("apikey", API_KEY)
            .header("Authorization", "Bearer $token")
            .header("Content-Type", "application/json")
            .post("{}".toRequestBody(jsonType)).build()
        client.newCall(req).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IOException("GPS Permission check ${response.code}: ${text.take(400)}")
            val rows = JSONArray(text)
            return rows.optJSONObject(0) ?: JSONObject()
        }
    }

    fun listGpsTrips(token: String): JSONArray {
        val req = Request.Builder().url("$BASE_URL/rest/v1/rpc/busnex_gps_list_my_trips")
            .header("apikey", API_KEY)
            .header("Authorization", "Bearer $token")
            .header("Content-Type", "application/json")
            .post("{}".toRequestBody(jsonType)).build()
        client.newCall(req).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IOException("Trip list error ${response.code}: ${text.take(400)}")
            return JSONArray(text)
        }
    }

    fun startTrip(token: String, tripId: String): String {
        val args = JSONObject().put("p_trip_id", tripId).put("p_platform", "android")
        val result = rpc(token, "busnex_gps_start_session", args)
        val id = result.optString("id").ifBlank { result.optString("value") }
        if (id.isBlank() || id == "null") throw IOException("Tracking Session ID পাওয়া যায়নি।")
        return id
    }

    fun stopTrip(token: String, sessionId: String) {
        rpc(token, "busnex_gps_stop_session", JSONObject().put("p_session_id", sessionId))
    }

    fun uploadLocation(token: String, sessionId: String, lat: Double, lon: Double,
                       accuracy: Double?, speed: Double?, heading: Double?, capturedAt: String) {
        val args = JSONObject().put("p_session_id", sessionId)
            .put("p_latitude", lat).put("p_longitude", lon).put("p_captured_at", capturedAt)
        if (accuracy != null && accuracy.isFinite()) args.put("p_accuracy_m", accuracy)
        if (speed != null && speed.isFinite() && speed >= 0) args.put("p_speed_mps", speed)
        if (heading != null && heading.isFinite() && heading >= 0) args.put("p_heading_deg", heading)
        rpc(token, "busnex_gps_record_location", args)
    }

    private fun rpc(token: String, name: String, args: JSONObject): JSONObject {
        val req = Request.Builder().url("$BASE_URL/rest/v1/rpc/$name")
            .header("apikey", API_KEY)
            .header("Authorization", "Bearer $token")
            .header("Content-Type", "application/json")
            .post(args.toString().toRequestBody(jsonType)).build()
        client.newCall(req).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IOException("GPS request error ${response.code}: ${text.take(400)}")
            return if (text.startsWith("{")) JSONObject(text) else JSONObject().put("value", text.trim('"'))
        }
    }

    fun refresh(refreshToken: String): SessionTokens {
        val args = JSONObject().put("refresh_token", refreshToken)
        val result = request("auth/v1/token?grant_type=refresh_token", "POST", args.toString())
        return SessionTokens(result.getString("access_token"), result.getString("refresh_token"))
    }
}
