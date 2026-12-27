package com.anonymous.womenssecurity

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.telephony.SmsManager
import android.telephony.SubscriptionManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

internal object SmsHelper {
  fun hasTelephonySmsSupport(context: Context): Boolean {
    val pm = context.packageManager
    return pm.hasSystemFeature(PackageManager.FEATURE_TELEPHONY) ||
      pm.hasSystemFeature(PackageManager.FEATURE_TELEPHONY_MESSAGING) ||
      pm.hasSystemFeature(PackageManager.FEATURE_TELEPHONY_GSM) ||
      pm.hasSystemFeature(PackageManager.FEATURE_TELEPHONY_CDMA)
  }

  fun hasActiveSimOrFallback(context: Context): Boolean {
    if (!hasTelephonySmsSupport(context)) {
      return false
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP_MR1) {
      val defaultSubId = SubscriptionManager.getDefaultSmsSubscriptionId()
      if (SubscriptionManager.isValidSubscriptionId(defaultSubId)) {
        return true
      }
      val subscriptionManager = context.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as? SubscriptionManager
      if (subscriptionManager != null) {
        try {
          val activeSubs = subscriptionManager.activeSubscriptionInfoList
          if (activeSubs != null && activeSubs.isEmpty()) {
            return false
          }
        } catch (_: SecurityException) {
          // READ_PHONE_STATE may not be granted; allow SmsManager to attempt dispatch.
        }
      }
    }
    return true
  }

  fun resolveSmsManager(context: Context): SmsManager {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP_MR1) {
      var targetSubId = SubscriptionManager.getDefaultSmsSubscriptionId()
      if (!SubscriptionManager.isValidSubscriptionId(targetSubId)) {
        val subscriptionManager = context.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as? SubscriptionManager
        try {
          targetSubId = subscriptionManager?.activeSubscriptionInfoList?.firstOrNull()?.subscriptionId
            ?: SubscriptionManager.INVALID_SUBSCRIPTION_ID
        } catch (_: SecurityException) {
          targetSubId = SubscriptionManager.INVALID_SUBSCRIPTION_ID
        }
      }
      if (SubscriptionManager.isValidSubscriptionId(targetSubId)) {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          context.getSystemService(SmsManager::class.java).createForSubscriptionId(targetSubId)
        } else {
          @Suppress("DEPRECATION")
          SmsManager.getSmsManagerForSubscriptionId(targetSubId)
        }
      }
    }
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      context.getSystemService(SmsManager::class.java)
    } else {
      @Suppress("DEPRECATION")
      SmsManager.getDefault()
    }
  }

  fun sendSmsText(
    smsManager: SmsManager,
    phoneNumber: String,
    message: String,
    sentIntents: ArrayList<PendingIntent>,
    deliveredIntents: ArrayList<PendingIntent>?,
    predividedParts: ArrayList<String>? = null,
  ) {
    val parts = predividedParts ?: smsManager.divideMessage(message)
    if (parts.size <= 1) {
      smsManager.sendTextMessage(
        phoneNumber,
        null,
        parts.firstOrNull() ?: message,
        sentIntents.firstOrNull(),
        deliveredIntents?.firstOrNull(),
      )
    } else {
      smsManager.sendMultipartTextMessage(phoneNumber, null, parts, sentIntents, deliveredIntents)
    }
  }

  fun resultCodeToReason(resultCode: Int): String = when (resultCode) {
    SmsManager.RESULT_ERROR_NO_SERVICE -> "NO_SERVICE"
    SmsManager.RESULT_ERROR_RADIO_OFF -> "RADIO_OFF"
    SmsManager.RESULT_ERROR_NULL_PDU -> "NULL_PDU"
    SmsManager.RESULT_ERROR_GENERIC_FAILURE -> "GENERIC_FAILURE"
    SmsManager.RESULT_ERROR_LIMIT_EXCEEDED -> "LIMIT_EXCEEDED"
    SmsManager.RESULT_ERROR_SHORT_CODE_NOT_ALLOWED -> "SHORT_CODE_NOT_ALLOWED"
    SmsManager.RESULT_ERROR_SHORT_CODE_NEVER_ALLOWED -> "SHORT_CODE_NEVER_ALLOWED"
    else -> "SMS_SEND_FAILED_$resultCode"
  }
}

class DirectSmsModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private data class SmsDispatch(
    val deliveryId: String,
    val promise: Promise,
    val segmentCount: Int,
    var sentSegments: Int = 0,
    var sentResponses: Int = 0,
    var deliveredSegments: Int = 0,
    var deliveryResponses: Int = 0,
    var sentFailed: Boolean = false,
    var firstErrorReason: String? = null,
    var deliveryFailed: Boolean = false,
    var promiseSettled: Boolean = false,
  )
  private val dispatches = ConcurrentHashMap<Int, SmsDispatch>()
  private val requestCodes = AtomicInteger(1000)
  private val sentAction = "${context.packageName}.DIRECT_SMS_SENT"
  private val deliveredAction = "${context.packageName}.DIRECT_SMS_DELIVERED"
  private val receiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action == "${context.packageName}.SOS_SMS_STATUS") {
        emitStatus(intent.getStringExtra("deliveryId") ?: return, intent.getStringExtra("status") ?: "failed", intent.getStringExtra("errorCode"), intent.getStringExtra("updatedAt"))
        return
      }
      val requestCode = intent.getIntExtra("requestCode", -1)
      val dispatch = dispatches[requestCode] ?: return
      if (intent.action == sentAction) {
        synchronized(dispatch) {
          dispatch.sentResponses += 1
          if (resultCode == Activity.RESULT_OK) {
            dispatch.sentSegments += 1
          } else {
            dispatch.sentFailed = true
            if (dispatch.firstErrorReason == null) {
              dispatch.firstErrorReason = SmsHelper.resultCodeToReason(resultCode)
            }
          }
          if (dispatch.sentFailed && !dispatch.promiseSettled) {
            val reason = dispatch.firstErrorReason ?: "SMS_SEND_FAILED_$resultCode"
            dispatch.promiseSettled = true
            dispatch.promise.reject(reason, "Android could not send this SMS (result $resultCode).")
            emitStatus(dispatch.deliveryId, "failed", reason)
          } else if (dispatch.sentSegments == dispatch.segmentCount && !dispatch.promiseSettled) {
            dispatch.promiseSettled = true
            dispatch.promise.resolve("sent")
            emitStatus(dispatch.deliveryId, "sent")
          }
          if (dispatch.sentFailed && dispatch.sentResponses >= dispatch.segmentCount) {
            dispatches.entries.removeIf { it.value === dispatch }
          }
        }
      } else if (intent.action == deliveredAction) {
        synchronized(dispatch) {
          if (dispatch.sentFailed) return
          dispatch.deliveryResponses += 1
          if (resultCode == Activity.RESULT_OK) dispatch.deliveredSegments += 1 else dispatch.deliveryFailed = true
          if (dispatch.deliveryResponses >= dispatch.segmentCount) {
            val status = if (dispatch.deliveryFailed) "failed" else "delivered"
            emitStatus(dispatch.deliveryId, status, if (dispatch.deliveryFailed) "DELIVERY_FAILED" else null)
            dispatches.entries.removeIf { it.value === dispatch }
          }
        }
      }
    }
  }

  init {
    val filter = IntentFilter().apply {
      addAction(sentAction)
      addAction(deliveredAction)
      addAction("${context.packageName}.SOS_SMS_STATUS")
    }
    if (Build.VERSION.SDK_INT >= 33) {
      context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
    } else {
      @Suppress("DEPRECATION")
      context.registerReceiver(receiver, filter)
    }
  }

  override fun getName() = "DirectSms"

  @ReactMethod
  fun sendSms(phoneNumber: String, message: String, deliveryId: String, promise: Promise) {
    val addedCodes = ArrayList<Int>()
    try {
      if (phoneNumber.isBlank() || message.isBlank() || deliveryId.isBlank()) {
        promise.reject("SMS_INVALID_ARGUMENT", "A phone number and message are required.")
        return
      }
      if (!SmsHelper.hasTelephonySmsSupport(reactApplicationContext)) {
        promise.reject("SMS_NO_SIM", "This device does not support SIM-based SMS messaging.")
        return
      }
      if (!SmsHelper.hasActiveSimOrFallback(reactApplicationContext)) {
        promise.reject("SMS_NO_SIM", "No active SIM is selected for SMS on this device.")
        return
      }
      val smsManager = SmsHelper.resolveSmsManager(reactApplicationContext)
      val rawParts = smsManager.divideMessage(message)
      val parts = if (rawParts.isNotEmpty()) rawParts else arrayListOf(message)
      val dispatch = SmsDispatch(deliveryId, promise, parts.size)
      val sentIntents = ArrayList<PendingIntent>(parts.size)
      val deliveredIntents = ArrayList<PendingIntent>(parts.size)
      parts.forEach { _ ->
        val requestCode = requestCodes.incrementAndGet()
        dispatches[requestCode] = dispatch
        addedCodes.add(requestCode)
        sentIntents.add(
          PendingIntent.getBroadcast(
            reactApplicationContext, requestCode,
            Intent(sentAction).setPackage(reactApplicationContext.packageName).putExtra("requestCode", requestCode),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
          )
        )
        deliveredIntents.add(
          PendingIntent.getBroadcast(
            reactApplicationContext, requestCode + 100000,
            Intent(deliveredAction).setPackage(reactApplicationContext.packageName).putExtra("requestCode", requestCode),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
          )
        )
      }
      SmsHelper.sendSmsText(smsManager, phoneNumber, message, sentIntents, deliveredIntents, parts)
      emitStatus(deliveryId, "sending")
    } catch (error: SecurityException) {
      addedCodes.forEach { dispatches.remove(it) }
      emitStatus(deliveryId, "failed", "SMS_PERMISSION_DENIED")
      promise.reject("SMS_PERMISSION_DENIED", "Android denied SIM SMS permission.", error)
    } catch (error: Exception) {
      addedCodes.forEach { dispatches.remove(it) }
      emitStatus(deliveryId, "failed", "SMS_SEND_FAILED")
      promise.reject("SMS_SEND_FAILED", error.message ?: "Android could not send this SMS.", error)
    }
  }

  @ReactMethod fun addListener(eventName: String) {}
  @ReactMethod fun removeListeners(count: Int) {}

  @ReactMethod
  fun startLiveLocationSharing(alertId: Int, userId: String, recipientsJson: String, promise: Promise) {
    try {
      val intent = Intent(reactApplicationContext, SOSLocationService::class.java)
        .putExtra(SOSLocationService.EXTRA_ALERT_ID, alertId)
        .putExtra(SOSLocationService.EXTRA_USER_ID, userId)
        .putExtra(SOSLocationService.EXTRA_RECIPIENTS, recipientsJson)
      if (Build.VERSION.SDK_INT >= 26) reactApplicationContext.startForegroundService(intent)
      else reactApplicationContext.startService(intent)
      promise.resolve(true)
    } catch (error: Exception) {
      promise.reject("LOCATION_SERVICE_START_FAILED", error.message ?: "Could not start background location sharing.", error)
    }
  }

  @ReactMethod
  fun stopLiveLocationSharing(alertId: Int, promise: Promise) {
    try {
      val intent = Intent(reactApplicationContext, SOSLocationService::class.java)
        .setAction(SOSLocationService.ACTION_STOP)
        .putExtra(SOSLocationService.EXTRA_ALERT_ID, alertId)
      reactApplicationContext.startService(intent)
    } catch (_: Exception) {
      try {
        reactApplicationContext.stopService(Intent(reactApplicationContext, SOSLocationService::class.java))
      } catch (_: Exception) {}
    }
    promise.resolve(true)
  }

  private fun emitStatus(deliveryId: String, status: String, errorCode: String? = null, updatedAt: String? = null) {
    if (!reactApplicationContext.hasActiveReactInstance()) return
    val event = Arguments.createMap().apply {
      putString("deliveryId", deliveryId)
      putString("status", status)
      if (errorCode != null) putString("errorCode", errorCode)
      if (updatedAt != null) putString("updatedAt", updatedAt)
    }
    reactApplicationContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit("DirectSmsStatus", event)
  }

  override fun invalidate() {
    try { reactApplicationContext.unregisterReceiver(receiver) } catch (_: Exception) {}
    dispatches.clear()
    super.invalidate()
  }
}
