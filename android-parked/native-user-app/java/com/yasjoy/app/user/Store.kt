package com.yasjoy.app.user

import android.app.ActivityManager
import android.app.Application
import android.content.Context
import android.os.Build
import android.provider.Settings
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.google.firebase.FirebaseNetworkException
import com.google.firebase.auth.EmailAuthProvider
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseAuthException
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.UserProfileChangeRequest
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import org.json.JSONObject
import java.security.MessageDigest
import java.util.Locale
import java.util.TimeZone

data class Wall(val id: String, val name: String, val url: String, val logo: String, val badge: String, val enabled: Boolean)
data class Tier(val coins: Long, val label: String)
data class Method(val id: String, val name: String, val logo: String, val accountLabel: String, val placeholder: String, val tiers: List<Tier>)

class Store(app: Application) : AndroidViewModel(app) {
    private val auth = FirebaseAuth.getInstance()
    private val db = FirebaseFirestore.getInstance()
    private val ctx: Context = app.applicationContext

    var ready by mutableStateOf(false)
    var gate by mutableStateOf(false)
    var user by mutableStateOf<FirebaseUser?>(null)
    var ud by mutableStateOf<Map<String, Any?>>(emptyMap())
    var walls by mutableStateOf<List<Wall>>(emptyList())
    var wallsError by mutableStateOf(false)
    var methods by mutableStateOf<List<Method>>(emptyList())
    var wdh by mutableStateOf<Map<String, Any?>>(emptyMap())
    var now by mutableStateOf(System.currentTimeMillis())

    private val regs = mutableListOf<ListenerRegistration>()
    private var startedUid: String? = null

    val banned get() = ud["banned"] == true
    val refMode get() = ud["referredBy"] != null
    val balance: Long get() = (ud["balance"] as? Number)?.toLong() ?: 0L
    val earned: Long get() = (ud["forwardedPoints"] as? Number)?.toLong() ?: 0L
    val publicId: String get() = (ud["publicId"] as? String) ?: user?.uid?.take(8)?.uppercase()?.let { "YJ-$it" } ?: ""
    val methodsHidden: Boolean
        get() {
            if (refMode) return false
            val allow = ud["wdAllow"] == true
            val until = (ud["wdLockUntil"] as? Number)?.toLong() ?: 0L
            val offers = (ud["offerCount"] as? Number)?.toLong() ?: 0L
            val need = (wdh["offers"] as? Number)?.toLong() ?: 2L
            val offerHide = wdh["enabled"] == true && offers >= need && !allow
            return (until > now && !allow) || offerHide
        }

    init {
        viewModelScope.launch { while (true) { delay(5000); now = System.currentTimeMillis() } }
        auth.addAuthStateListener { a ->
            val u = a.currentUser
            user = u
            if (u == null) {
                stop()
                a.signInAnonymously().addOnFailureListener { ready = true; gate = true }
                return@addAuthStateListener
            }
            if (u.isAnonymous) {
                db.collection("users").document(u.uid).get()
                    .addOnSuccessListener { s ->
                        if (s.exists() && s.getString("referredBy") != null) { gate = false; begin(u) }
                        else { stop(); gate = true; ready = true }
                    }
                    .addOnFailureListener { stop(); gate = true; ready = true }
                return@addAuthStateListener
            }
            gate = false
            begin(u)
        }
    }

    private fun stop() {
        regs.forEach { it.remove() }; regs.clear(); startedUid = null; ud = emptyMap()
    }

    private fun begin(u: FirebaseUser) {
        if (startedUid == u.uid) return
        stop(); startedUid = u.uid
        viewModelScope.launch {
            try { setupUser(u) } catch (_: Exception) {}
            val ref = db.collection("users").document(u.uid)
            regs += ref.addSnapshotListener { s, _ -> if (s != null) { ud = s.data ?: emptyMap(); ready = true } else ready = true }
            regs += db.collection("offerWalls").addSnapshotListener { s, e ->
                if (s == null) { wallsError = e != null; return@addSnapshotListener }
                wallsError = false
                walls = s.documents.filter { it.get("visible") != false }.map {
                    val url = (it.getString("url") ?: "")
                    Wall(it.id, (it.getString("name") ?: "").trim().ifEmpty { "Offer wall" }, url,
                        it.getString("logo") ?: "", (it.getString("badge") ?: "").trim().take(18),
                        it.get("enabled") == true && Regex("^https://\\S+$").matches(url))
                }.sortedBy { it.name.lowercase() }
            }
            regs += db.collection("withdrawMethods").addSnapshotListener { s, _ ->
                if (s == null) return@addSnapshotListener
                methods = s.documents.filter { it.get("enabled") == true }.map { d ->
                    @Suppress("UNCHECKED_CAST")
                    val raw = d.get("tiers") as? List<Map<String, Any?>> ?: emptyList()
                    val tiers = raw.mapNotNull { t ->
                        val c = (t["coins"] as? Number)?.toLong() ?: return@mapNotNull null
                        if (c <= 0) null else Tier(c, (t["displayLabel"] as? String) ?: "%,d coins".format(Locale.US, c))
                    }.sortedBy { it.coins }
                    Method(d.id, d.getString("name") ?: "Withdrawal", d.getString("logo") ?: "",
                        d.getString("accountLabel") ?: "Payout account details",
                        d.getString("accountPlaceholder") ?: "Enter your payout account details", tiers)
                }.sortedBy { it.name.lowercase() }
            }
            regs += db.collection("settings").document("wdHide").addSnapshotListener { s, _ -> wdh = s?.data ?: emptyMap() }
            launch { while (true) { delay(120000); runCatching { ref.update("lastActiveAt", FieldValue.serverTimestamp()).await() } } }
            launch { while (true) { delay(300000); runCatching { guard(u) } } }
        }
    }

    private suspend fun setupUser(u: FirebaseUser) {
        val ref = db.collection("users").document(u.uid)
        val snap = ref.get().await()
        val pid = "YJ-" + u.uid.take(8).uppercase()
        if (!snap.exists()) ref.set(mapOf("uid" to u.uid, "publicId" to pid, "balance" to 0L,
            "createdAt" to FieldValue.serverTimestamp(), "lastActiveAt" to FieldValue.serverTimestamp())).await()
        else ref.update(mapOf("lastActiveAt" to FieldValue.serverTimestamp(), "publicId" to pid)).await()
        runCatching { geo(u) }
        runCatching { guard(u) }
    }

    private suspend fun geo(u: FirebaseUser) {
        val t = u.getIdToken(false).await().token ?: return
        Api.post("/api/geo", t, JSONObject().put("device", deviceInfo()))
    }

    private suspend fun guard(u: FirebaseUser) {
        val t = u.getIdToken(false).await().token ?: return
        Api.post("/api/guard/scan", t)
    }

    private fun deviceInfo(): JSONObject {
        val m = ctx.resources.displayMetrics
        val aid = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ANDROID_ID) ?: ""
        val fp = MessageDigest.getInstance("SHA-256").digest("$aid|${Build.MODEL}|${Build.BRAND}".toByteArray())
            .take(12).joinToString("") { "%02x".format(it) }
        val mi = ActivityManager.MemoryInfo()
        (ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(mi)
        return JSONObject()
            .put("ua", "YASJOY-Android/3.0 (Android ${Build.VERSION.RELEASE}; ${Build.MODEL})")
            .put("platform", "Android").put("platformVersion", Build.VERSION.RELEASE)
            .put("model", Build.MODEL).put("brand", Build.BRAND)
            .put("lang", Locale.getDefault().toLanguageTag()).put("langs", Locale.getDefault().toLanguageTag())
            .put("tz", TimeZone.getDefault().id).put("screen", "${m.widthPixels}x${m.heightPixels}")
            .put("dpr", m.density).put("cores", Runtime.getRuntime().availableProcessors())
            .put("mem", Math.round(mi.totalMem / 1073741824.0)).put("touch", 5)
            .put("standalone", true).put("vendor", "Android").put("webdriver", false).put("fp", fp)
    }

    fun err(e: Throwable): String {
        val c = (e as? FirebaseAuthException)?.errorCode ?: ""
        return when {
            e is FirebaseNetworkException -> "Network error. Check your connection."
            c == "ERROR_INVALID_EMAIL" -> "Enter a valid email address."
            c == "ERROR_EMAIL_ALREADY_IN_USE" || c == "ERROR_CREDENTIAL_ALREADY_IN_USE" -> "This email is already registered. Please login."
            c == "ERROR_WEAK_PASSWORD" -> "Password must be at least 6 characters."
            c in listOf("ERROR_INVALID_CREDENTIAL", "ERROR_WRONG_PASSWORD", "ERROR_USER_NOT_FOUND") -> "Wrong email or password."
            c == "ERROR_TOO_MANY_REQUESTS" -> "Too many attempts. Try again later."
            c == "ERROR_OPERATION_NOT_ALLOWED" -> "This sign-in method is not enabled yet."
            else -> e.message ?: "Something went wrong."
        }
    }

    suspend fun applyRef(code: String): String? {
        if (!Regex("^\\d{6,12}$").matches(code)) return "Referral code is not valid."
        return try {
            val t = auth.currentUser?.getIdToken(false)?.await()?.token ?: return "Not signed in."
            val (c, j) = Api.post("/api/ref/apply", t, JSONObject().put("code", code))
            if (c in 200..299 && j?.optBoolean("ok") == true) null else (j?.optString("error")?.ifEmpty { null } ?: "Referral code is not valid.")
        } catch (e: Exception) { "Referral code is not valid." }
    }

    suspend fun login(email: String, pw: String): String? = try {
        auth.signInWithEmailAndPassword(email, pw).await(); null
    } catch (e: Exception) { err(e) }

    suspend fun reset(email: String): String? = try {
        auth.sendPasswordResetEmail(email).await(); null
    } catch (e: Exception) { err(e) }

    suspend fun create(name: String, email: String, pw: String, ref: String): String? {
        return try {
            if (ref.isNotEmpty() && name.isEmpty() && email.isEmpty() && pw.isEmpty()) {
                val u = auth.currentUser ?: auth.signInAnonymously().await().user!!
                setupUser(u)
                val r = applyRef(ref)
                if (r == null) { gate = false; begin(u) }
                return r
            }
            val cu = auth.currentUser
            val cred = EmailAuthProvider.getCredential(email, pw)
            val u = if (cu != null && cu.isAnonymous) cu.linkWithCredential(cred).await().user!!
            else auth.createUserWithEmailAndPassword(email, pw).await().user!!
            runCatching { u.updateProfile(UserProfileChangeRequest.Builder().setDisplayName(name).build()).await() }
            gate = false; begin(u)
            if (ref.isNotEmpty()) applyRef(ref)
            null
        } catch (e: Exception) { err(e) }
    }

    fun logout() { stop(); auth.signOut() }

    fun recordEntry(w: Wall) {
        val u = auth.currentUser ?: return
        db.collection("users").document(u.uid).update(
            "wallEntries.${w.id}.name", w.name.take(60),
            "wallEntries.${w.id}.count", FieldValue.increment(1),
            "wallEntries.${w.id}.lastAt", FieldValue.serverTimestamp()
        )
    }

    fun wallUrl(w: Wall): String {
        val uid = auth.currentUser?.uid ?: ""
        return Regex("\\{uid\\}|\\{user_id\\}|\\{userid\\}|\\[uid\\]|\\[user_id\\]|\\[userid\\]", RegexOption.IGNORE_CASE)
            .replace(w.url, java.net.URLEncoder.encode(uid, "UTF-8"))
    }

    suspend fun withdraw(method: Method, coins: Long, account: String): String? {
        val u = auth.currentUser ?: return "Your account is still connecting. Please try again."
        val acc = account.trim()
        if (acc.length < 6 || acc.length > 180) return "Invalid payout account details."
        return try {
            val mRef = db.collection("withdrawMethods").document(method.id)
            val uRef = db.collection("users").document(u.uid)
            val wRef = db.collection("withdrawals").document()
            val tRef = db.collection("transactions").document(wRef.id)
            db.runTransaction { tr ->
                val ms = tr.get(mRef); val us = tr.get(uRef)
                if (!ms.exists()) throw IllegalStateException("This withdrawal method is no longer available.")
                if (!us.exists()) throw IllegalStateException("User account not found.")
                if (ms.get("enabled") != true || ms.getString("name") != method.name) throw IllegalStateException("This withdrawal method is unavailable. Refresh and try again.")
                @Suppress("UNCHECKED_CAST")
                val tiers = ms.get("tiers") as? List<Map<String, Any?>> ?: emptyList()
                val tier = tiers.firstOrNull { (it["coins"] as? Number)?.toLong() == coins }
                    ?: throw IllegalStateException("This withdrawal amount is not available for the selected method.")
                if (us.get("banned") == true) throw IllegalStateException("This account cannot submit withdrawal requests.")
                val bal = (us.get("balance") as? Number)?.toLong() ?: throw IllegalStateException("Your balance is not initialized. Please contact YASJOY administration.")
                if (bal < coins) throw IllegalStateException("Insufficient coins.")
                tr.update(uRef, mapOf("balance" to bal - coins, "lastWithdrawalId" to wRef.id))
                tr.set(wRef, mapOf("uid" to u.uid, "publicId" to "YJ-" + u.uid.take(8).uppercase(), "method" to (ms.getString("name") ?: ""),
                    "methodId" to method.id, "displayLabel" to ((tier["displayLabel"] as? String) ?: ""), "coins" to coins,
                    "walletAddress" to acc, "status" to "pending", "createdAt" to FieldValue.serverTimestamp()))
                tr.set(tRef, mapOf("uid" to u.uid, "type" to "withdrawal", "coins" to -coins, "withdrawalId" to wRef.id, "createdAt" to FieldValue.serverTimestamp()))
                null
            }.await()
            null
        } catch (e: Exception) { e.message ?: "Could not submit the request." }
    }
}
