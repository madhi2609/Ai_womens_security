package com.anonymous.womenssecurity

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/** Runs location/SIM SMS updates while an SOS is active. Android force-stop still terminates it. */
class SOSLocationService : Service(), LocationListener {
  private data class SegmentState(
    val deliveryId: String,
    val updatedAt: String?,
    val segmentCount: Int,
    var sentSegments: Int = 0,
    var responses: Int = 0,
    var failed: Boolean = false,
    var errorCode: String? = null,
    var emitted: Boolean = false,
  )

  private val handler = Handler(Looper.getMainLooper())
  private val requestCodes = AtomicInteger(50000)
  private val segments = ConcurrentHashMap<Int, SegmentState>()
  private var alertId = -1
  private var userId = ""
  private var recipients = JSONArray()
  private var latestLocation: Location? = null
  private var active = false
  private var isForeground = false
  private lateinit var locationManager: LocationManager

  private val sentReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      val requestCode = intent.getIntExtra("requestCode", -1)
      val state = segments[requestCode]
      if (state == null) {
        val id = intent.getStringExtra("deliveryId") ?: return
        val status = if (resultCode == Activity.RESULT_OK) "sent" else "failed"
        val code = if (status == "failed") SmsHelper.resultCodeToReason(resultCode) else null
        sendStatus(id, status, code, intent.getStringExtra("updatedAt"))
        if (status == "failed") updateNotification("A location SMS failed. Open SafeSteps to retry.")
        return
      }
      synchronized(state) {
        state.responses += 1
        if (resultCode == Activity.RESULT_OK) {
          state.sentSegments += 1
        } else {
          state.failed = true
          if (state.errorCode == null) state.errorCode = SmsHelper.resultCodeToReason(resultCode)
        }
        if (state.failed && !state.emitted) {
          state.emitted = true
          sendStatus(state.deliveryId, "failed", state.errorCode, state.updatedAt)
          updateNotification("A location SMS failed. Open SafeSteps to retry.")
        } else if (state.sentSegments == state.segmentCount && !state.emitted) {
          state.emitted = true
          sendStatus(state.deliveryId, "sent", null, state.updatedAt)
        }
        if (state.responses >= state.segmentCount) {
          segments.entries.removeIf { it.value === state }
        }
      }
    }
  }

  private val periodicUpdate = object : Runnable {
    override fun run() {
      if (!active) return
      val location = latestLocation
      if (location != null && System.currentTimeMillis() - location.time < 300_000) sendLocationUpdate(location)
      else updateNotification("Waiting for a fresh GPS location; no SMS sent.")
      handler.postDelayed(this, 120_000)
    }
  }

  override fun onCreate() {
    super.onCreate()
    locationManager = getSystemService(LOCATION_SERVICE) as LocationManager
    val filter = IntentFilter("$packageName.SOS_LOCATION_SMS_SENT")
    if (Build.VERSION.SDK_INT >= 33) registerReceiver(sentReceiver, filter, RECEIVER_NOT_EXPORTED) else @Suppress("DEPRECATION") registerReceiver(sentReceiver, filter)
    createChannel()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      if (!active || alertId < 0 || intent.getIntExtra(EXTRA_ALERT_ID, alertId) == alertId) stopSharing()
      return START_NOT_STICKY
    }
    alertId = intent?.getIntExtra(EXTRA_ALERT_ID, -1) ?: -1
    userId = intent?.getStringExtra(EXTRA_USER_ID).orEmpty()
    recipients = try { JSONArray(intent?.getStringExtra(EXTRA_RECIPIENTS) ?: "[]") } catch (_: Exception) { JSONArray() }
    if (alertId < 0 || userId.isBlank()) { stopSelf(); return START_NOT_STICKY }
    if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED &&
      checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
      stopSelf()
      return START_NOT_STICKY
    }
    if (checkSelfPermission(Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
      stopSelf()
      return START_NOT_STICKY
    }
    try {
      val notif = notification("SOS #$alertId active. Sharing location every 2 minutes.")
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(NOTIFICATION_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
      } else {
        startForeground(NOTIFICATION_ID, notif)
      }
      isForeground = true
    } catch (_: Exception) {
      stopSelf()
      return START_NOT_STICKY
    }
    active = true
    try { locationManager.removeUpdates(this) } catch (_: Exception) {}
    try { latestLocation = locationManager.getLastKnownLocation(LocationManager.GPS_PROVIDER) } catch (_: Exception) {}
    try {
      val networkLocation = locationManager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER)
      if (networkLocation != null && (latestLocation == null || networkLocation.time > latestLocation!!.time)) latestLocation = networkLocation
    } catch (_: Exception) {}
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      try {
        val fusedLocation = locationManager.getLastKnownLocation(LocationManager.FUSED_PROVIDER)
        if (fusedLocation != null && (latestLocation == null || fusedLocation.time > latestLocation!!.time)) latestLocation = fusedLocation
      } catch (_: Exception) {}
    }
    var providerStarted = false
    try { locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 10_000L, 0f, this, Looper.getMainLooper()); providerStarted = true } catch (_: Exception) {}
    try { locationManager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 10_000L, 0f, this, Looper.getMainLooper()); providerStarted = true } catch (_: Exception) {}
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      try { locationManager.requestLocationUpdates(LocationManager.FUSED_PROVIDER, 10_000L, 0f, this, Looper.getMainLooper()); providerStarted = true } catch (_: Exception) {}
    }
    if (!providerStarted) updateNotification("GPS and network location are unavailable. No location SMS sent.")
    handler.removeCallbacks(periodicUpdate)
    handler.postDelayed(periodicUpdate, 120_000)
    return START_NOT_STICKY
  }

  override fun onLocationChanged(location: Location) {
    if (location.latitude.isFinite() && location.longitude.isFinite() && location.latitude in -90.0..90.0 && location.longitude in -180.0..180.0) latestLocation = location
  }

  private fun normalizePhone(raw: String): String? {
    val cleaned = raw.trim().replace(Regex("[\\s()-]"), "")
    return when {
      cleaned.matches(Regex("^\\+91[6-9][0-9]{9}$")) -> cleaned
      cleaned.matches(Regex("^91[6-9][0-9]{9}$")) -> "+$cleaned"
      cleaned.matches(Regex("^[6-9][0-9]{9}$")) -> "+91$cleaned"
      else -> null
    }
  }

  private fun sendLocationUpdate(location: Location) {
    val now = Date()
    val stamp = SimpleDateFormat("yyyy-MM-dd HH:mm:ss z", Locale.getDefault()).format(now)
    val updatedAt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
      timeZone = TimeZone.getTimeZone("UTC")
    }.format(now)
    val message = "SafeSteps SOS #$alertId location update ($stamp): https://www.google.com/maps?q=${location.latitude},${location.longitude}"
    for (index in 0 until recipients.length()) {
      val contact = recipients.optJSONObject(index) ?: continue
      val phone = normalizePhone(contact.optString("phone"))
      val contactId = contact.optString("id", index.toString())
      val deliveryId = "$userId:$alertId:$contactId:location:${System.currentTimeMillis()}"
      if (phone == null) { sendStatus(deliveryId, "failed", "INVALID_NUMBER", updatedAt); continue }
      val addedCodes = ArrayList<Int>()
      try {
        if (!SmsHelper.hasActiveSimOrFallback(this)) {
          sendStatus(deliveryId, "failed", "SMS_NO_SIM", updatedAt)
          continue
        }
        val sms = SmsHelper.resolveSmsManager(this)
        val rawParts = sms.divideMessage(message)
        val parts = if (rawParts.isNotEmpty()) rawParts else arrayListOf(message)
        val state = SegmentState(deliveryId, updatedAt, parts.size)
        val sentIntents = ArrayList<PendingIntent>(parts.size)
        parts.forEach { _ ->
          val code = requestCodes.incrementAndGet()
          segments[code] = state
          addedCodes.add(code)
          val pending = PendingIntent.getBroadcast(
            this,
            code,
            Intent("$packageName.SOS_LOCATION_SMS_SENT")
              .setPackage(packageName)
              .putExtra("requestCode", code)
              .putExtra("deliveryId", deliveryId)
              .putExtra("updatedAt", updatedAt),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
          )
          sentIntents.add(pending)
        }
        SmsHelper.sendSmsText(sms, phone, message, sentIntents, null, parts)
        sendStatus(deliveryId, "sending", null, updatedAt)
      } catch (error: Exception) {
        addedCodes.forEach { segments.remove(it) }
        sendStatus(deliveryId, "failed", error.message ?: "SMS_SEND_FAILED", updatedAt)
      }
    }
    updateNotification("Location SMS update attempted at $stamp. Check SafeSteps for per-contact results.")
  }

  private fun sendStatus(id: String, status: String, code: String?, updatedAt: String? = null) {
    sendBroadcast(Intent("$packageName.SOS_SMS_STATUS").setPackage(packageName).putExtra("deliveryId", id).putExtra("status", status).putExtra("errorCode", code).putExtra("updatedAt", updatedAt))
  }

  private fun stopSharing() {
    active = false
    handler.removeCallbacks(periodicUpdate)
    try { locationManager.removeUpdates(this) } catch (_: Exception) {}
    if (isForeground) {
      isForeground = false
      stopForeground(STOP_FOREGROUND_REMOVE)
    }
    stopSelf()
  }

  private fun createChannel() {
    if (Build.VERSION.SDK_INT >= 26) getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL_ID, "Active SOS location sharing", NotificationManager.IMPORTANCE_LOW))
  }

  private fun notification(text: String): Notification {
    val launch = packageManager.getLaunchIntentForPackage(packageName)
    val pending = launch?.let { PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE) }
    return NotificationCompat.Builder(this, CHANNEL_ID).setSmallIcon(android.R.drawable.ic_dialog_alert).setContentTitle("SafeSteps SOS active").setContentText(text).setOngoing(true).setCategory(NotificationCompat.CATEGORY_SERVICE).setContentIntent(pending).build()
  }

  private fun updateNotification(text: String) {
    if (!isForeground) return
    getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(text))
  }

  override fun onDestroy() {
    active = false
    handler.removeCallbacks(periodicUpdate)
    segments.clear()
    try { locationManager.removeUpdates(this) } catch (_: Exception) {}
    try { unregisterReceiver(sentReceiver) } catch (_: Exception) {}
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  companion object {
    const val EXTRA_ALERT_ID = "alertId"
    const val EXTRA_USER_ID = "userId"
    const val EXTRA_RECIPIENTS = "recipients"
    const val ACTION_STOP = "com.anonymous.womenssecurity.STOP_SOS_LOCATION"
    private const val CHANNEL_ID = "sos_location_sharing"
    private const val NOTIFICATION_ID = 7721
  }
}
