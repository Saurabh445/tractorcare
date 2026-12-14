package app.tractorcare.customer_app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity

class MainActivity : FlutterActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Push messages from the server name the channel "tractorcare" (backend push.service.ts). Android 8+ only shows
        // messages in a channel that exists, so it is created here; doing it again is harmless.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel("tractorcare", "Jobs and bookings", NotificationManager.IMPORTANCE_HIGH)
            channel.description = "New jobs, booking updates, estimates and payments"
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }
}
