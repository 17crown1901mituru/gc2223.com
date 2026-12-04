package com.gc2223.mail

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import android.util.Base64
import org.json.JSONObject
import java.io.InputStream
import java.io.OutputStream
import java.security.SecureRandom
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

class MailPushService : Service() {
    @Volatile private var running = true

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createChannels()
        val openIntent = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val ongoing = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            android.app.Notification.Builder(this, "gc2223_sync")
                .setContentTitle("GC2223 Mail リアルタイム待機中")
                .setContentText("*@gc2223.com の新着を即時受信します")
                .setSmallIcon(android.R.drawable.ic_dialog_email)
                .setContentIntent(openIntent)
                .setOngoing(true)
                .build()
        } else {
            @Suppress("DEPRECATION")
            android.app.Notification.Builder(this)
                .setContentTitle("GC2223 Mail リアルタイム待機中")
                .setSmallIcon(android.R.drawable.ic_dialog_email)
                .build()
        }
        startForeground(1001, ongoing)

        Thread { connectLoop() }.start()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

    override fun onDestroy() {
        running = false
        super.onDestroy()
    }

    private fun createChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(
                NotificationChannel("gc2223_sync", "リアルタイム接続", NotificationManager.IMPORTANCE_MIN)
            )
            nm.createNotificationChannel(
                NotificationChannel("gc2223_mail", "新着メール通知", NotificationManager.IMPORTANCE_HIGH)
            )
        }
    }

    private fun connectLoop() {
        while (running) {
            var socket: SSLSocket? = null
            try {
                val factory = SSLSocketFactory.getDefault() as SSLSocketFactory
                socket = factory.createSocket("gc2223.com", 443) as SSLSocket
                socket.soTimeout = 65000
                socket.startHandshake()

                val out = socket.outputStream
                val inp = socket.inputStream
                val nonce = ByteArray(16).also { SecureRandom().nextBytes(it) }
                val wsKey = Base64.encodeToString(nonce, Base64.NO_WRAP)

                val req = "GET /ws HTTP/1.1\r\n" +
                    "Host: gc2223.com\r\n" +
                    "Upgrade: websocket\r\n" +
                    "Connection: Upgrade\r\n" +
                    "Sec-WebSocket-Key: $wsKey\r\n" +
                    "Sec-WebSocket-Version: 13\r\n\r\n"
                out.write(req.toByteArray(Charsets.UTF_8))
                out.flush()

                val headerBuf = StringBuilder()
                while (running) {
                    val b = inp.read()
                    if (b == -1) throw Exception("EOF during handshake")
                    headerBuf.append(b.toChar())
                    if (headerBuf.endsWith("\r\n\r\n")) break
                }
                if (!headerBuf.toString().contains("101")) {
                    throw Exception("Handshake failed")
                }

                Thread {
                    try {
                        while (running && !socket.isClosed) {
                            Thread.sleep(30000)
                            sendMaskedText(out, "ping")
                        }
                    } catch (_: Exception) {}
                }.start()

                while (running) {
                    val msg = readTextFrame(inp) ?: break
                    if (msg == "pong") continue
                    handlePushMessage(msg)
                }
            } catch (_: Exception) {
            } finally {
                try { socket?.close() } catch (_: Exception) {}
            }
            if (running) {
                try { Thread.sleep(3000) } catch (_: Exception) {}
            }
        }
    }

    private fun sendMaskedText(out: OutputStream, text: String) {
        val data = text.toByteArray(Charsets.UTF_8)
        val mask = ByteArray(4).also { SecureRandom().nextBytes(it) }
        synchronized(out) {
            out.write(0x81)
            out.write(0x80 or data.size)
            out.write(mask)
            for (i in data.indices) {
                out.write(data[i].toInt() xor mask[i % 4].toInt())
            }
            out.flush()
        }
    }

    private fun readExact(inp: InputStream, len: Int): ByteArray {
        val buf = ByteArray(len)
        var off = 0
        while (off < len) {
            val r = inp.read(buf, off, len - off)
            if (r <= 0) throw Exception("Stream closed")
            off += r
        }
        return buf
    }

    private fun readTextFrame(inp: InputStream): String? {
        val b1 = inp.read()
        if (b1 == -1) return null
        val opcode = b1 and 0x0F
        val b2 = inp.read()
        if (b2 == -1) return null
        var len = (b2 and 0x7F).toLong()
        if (len == 126L) {
            val ext = readExact(inp, 2)
            len = (((ext[0].toInt() and 0xFF) shl 8) or (ext[1].toInt() and 0xFF)).toLong()
        } else if (len == 127L) {
            val ext = readExact(inp, 8)
            len = 0
            for (i in 0 until 8) len = (len shl 8) or (ext[i].toInt() and 0xFF).toLong()
        }
        if (opcode == 0x8) return null
        val payload = readExact(inp, len.toInt())
        return if (opcode == 0x1) String(payload, Charsets.UTF_8) else ""
    }

    private fun handlePushMessage(raw: String) {
        try {
            val json = JSONObject(raw)
            if (json.optString("type") != "new_mail") return

            sendBroadcast(Intent("com.gc2223.mail.NEW_MAIL").setPackage(packageName))

            val to = json.optString("recipient", "*@gc2223.com")
            val subject = json.optString("subject", "(件名なし)")
            val otp = json.optString("otp_code", "")
            val title = if (otp.isNotEmpty()) "🔑 [$otp] $to" else "📬 $to"

            val openIntent = PendingIntent.getActivity(
                this, System.currentTimeMillis().toInt(),
                Intent(this, MainActivity::class.java),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )

            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val notif = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                android.app.Notification.Builder(this, "gc2223_mail")
                    .setContentTitle(title)
                    .setContentText(subject)
                    .setSmallIcon(android.R.drawable.ic_dialog_email)
                    .setContentIntent(openIntent)
                    .setAutoCancel(true)
                    .build()
            } else {
                @Suppress("DEPRECATION")
                android.app.Notification.Builder(this)
                    .setContentTitle(title)
                    .setContentText(subject)
                    .setSmallIcon(android.R.drawable.ic_dialog_email)
                    .setAutoCancel(true)
                    .build()
            }
            nm.notify((System.currentTimeMillis() % 100000).toInt(), notif)
        } catch (_: Exception) {}
    }
}
