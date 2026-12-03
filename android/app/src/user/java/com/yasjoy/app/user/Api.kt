package com.yasjoy.app.user

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

object Api {
    const val BASE = "https://tapjoy-elp.pages.dev"

    suspend fun post(path: String, token: String, body: JSONObject = JSONObject()): Pair<Int, JSONObject?> =
        withContext(Dispatchers.IO) {
            val c = URL(BASE + path).openConnection() as HttpURLConnection
            try {
                c.requestMethod = "POST"
                c.connectTimeout = 15000
                c.readTimeout = 20000
                c.setRequestProperty("authorization", "Bearer $token")
                c.setRequestProperty("content-type", "application/json")
                c.doOutput = true
                c.outputStream.use { it.write(body.toString().toByteArray()) }
                val code = c.responseCode
                val txt = (if (code < 400) c.inputStream else c.errorStream)?.bufferedReader()?.readText()
                Pair(code, try { JSONObject(txt ?: "") } catch (e: Exception) { null })
            } finally {
                c.disconnect()
            }
        }
}
