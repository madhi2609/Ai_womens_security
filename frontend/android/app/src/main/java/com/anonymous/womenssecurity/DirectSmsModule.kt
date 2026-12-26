package com.anonymous.womenssecurity

import android.telephony.SmsManager
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class DirectSmsModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "DirectSms"

  @ReactMethod
  fun sendSms(phoneNumber: String, message: String, promise: Promise) {
    try {
      if (phoneNumber.isBlank() || message.isBlank()) {
        promise.reject("SMS_INVALID_ARGUMENT", "A phone number and message are required.")
        return
      }
      val smsManager = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
        reactApplicationContext.getSystemService(SmsManager::class.java)
      } else {
        @Suppress("DEPRECATION")
        SmsManager.getDefault()
      }
      val parts = smsManager.divideMessage(message)
      if (parts.size > 1) {
        smsManager.sendMultipartTextMessage(phoneNumber, null, parts, null, null)
      } else {
        smsManager.sendTextMessage(phoneNumber, null, message, null, null)
      }
      // SmsManager accepted the request for dispatch; carrier delivery is not confirmed here.
      promise.resolve(true)
    } catch (error: SecurityException) {
      promise.reject("SMS_PERMISSION_DENIED", "Android denied SIM SMS permission.", error)
    } catch (error: Exception) {
      promise.reject("SMS_SEND_FAILED", error.message ?: "Android could not send this SMS.", error)
    }
  }
}
