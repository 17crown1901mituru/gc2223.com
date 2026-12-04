package com.gc2223.mail

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobParameters
import android.app.job.JobService
import android.content.Context
import android.content.Intent
import android.os.Build
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

class MailCheckJobService : JobService() {
    override fun onStartJob(params: JobParameters?): Boolean {
        thread {
            try {
                val conn = URL("https://gc2223.com/api/emails?to=ALL").openConnection() as HttpURLConnection
                conn.connectTimeout = 8000
                conn.readTimeout = 8000
                val text = conn.inputStream.bufferedReader().use { it.readText() }
                val emails = JSONObject(text).optJSONArray("emails")
                if (emails != null && emails.length() > 0) {
                    val latest = emails.getJSONObject(0)
                    val latestId = latest.optString("id")
                    val prefs = getSharedPreferences("gc2223_mail", Context.MODE_PRIVATE)
                    val lastSeenId = prefs.getString("last_seen_id", "")
                    if (latestId.isNotEmpty() && latestId != lastSeenId) {
                        prefs.edit().putString("last_seen_id", latestId).apply()
                        if (!lastSeenId.isNullOrEmpty()) {
                            showNotification(
                                "To: ${latest.optString("recipient")}",
                                "${latest.optString("subject")} (${latest.optString("sender")})"
                            )
                        }
                    }
                }
            } catch (_: Exception) {
            } finally {
                jobFinished(params, false)
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters?): Boolean = true

    private fun showNotification(title: String, content: String) {
        val channelId = "gc2223_inbound_mail"
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(channelId, "GC2223 新着メール", NotificationManager.IMPORTANCE_HIGH)
            nm.createNotificationChannel(ch)
        }
        val intent = Intent(this, MainActivity::class.java)
        val pi = PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE)
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            android.app.Notification.Builder(this, channelId)
        } else {
            @Suppress("DEPRECATION")
            android.app.Notification.Builder(this)
        }
        val notif = builder
            .setSmallIcon(android.R.drawable.ic_dialog_email)
            .setContentTitle(title)
            .setContentText(content)
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()
        nm.notify(System.currentTimeMillis().toInt(), notif)
    }
}
