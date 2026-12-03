package com.yasjoy.app.user

import android.app.Application
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions

class YasjoyApp : Application() {
    override fun onCreate() {
        super.onCreate()
        if (FirebaseApp.getApps(this).isEmpty()) {
            FirebaseApp.initializeApp(
                this,
                FirebaseOptions.Builder()
                    .setApiKey("AIzaSyByrXREWC2Or1eosIZ1iL-KoxBkb3_ae2k")
                    .setApplicationId("1:967065409063:android:80b01219bcba5b778a2002")
                    .setProjectId("yasjoy")
                    .setStorageBucket("yasjoy.firebasestorage.app")
                    .setGcmSenderId("967065409063")
                    .build()
            )
        }
    }
}
