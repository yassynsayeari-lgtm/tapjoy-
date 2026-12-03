package com.yasjoy.app.user

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.viewmodel.compose.viewModel
import coil.compose.AsyncImage
import com.yasjoy.app.R
import kotlinx.coroutines.launch

private val Sky = Color(0xFF0B8FD1)
private val Navy = Color(0xFF062B5B)
private val Gold = Color(0xFFFFB800)

@Composable
fun YasjoyTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = lightColorScheme(primary = Sky, onPrimary = Color.White, secondary = Gold, background = Color(0xFFEAF6FF), surface = Color.White, onSurface = Navy),
        content = content
    )
}

private fun toast(c: Context, s: String) = Toast.makeText(c, s, Toast.LENGTH_LONG).show()

@Composable
fun Card2(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(Color.White).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp), content = content
    )
}

@Composable
fun BigButton(text: String, enabled: Boolean = true, onClick: () -> Unit) {
    Button(onClick, enabled = enabled, modifier = Modifier.fillMaxWidth().height(52.dp), shape = RoundedCornerShape(16.dp)) {
        Text(text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
    }
}

@Composable
fun AppRoot() {
    val st: Store = viewModel()
    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color(0xFFDFF4FF), Color(0xFFF7FCFF))))) {
        when {
            !st.ready -> Splash()
            st.gate -> AuthGate(st)
            st.banned -> Banned(st)
            else -> MainScreen(st)
        }
    }
}

@Composable
fun Splash() {
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        androidx.compose.foundation.Image(painterResource(R.drawable.app_icon), null, Modifier.size(120.dp).clip(RoundedCornerShape(28.dp)))
        Spacer(Modifier.height(16.dp))
        CircularProgressIndicator(color = Sky)
    }
}

/* ------------------------------ sign in ------------------------------ */
@Composable
fun AuthGate(st: Store) {
    var pane by remember { mutableStateOf("welcome") }
    Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(22.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Spacer(Modifier.height(24.dp))
        androidx.compose.foundation.Image(painterResource(R.drawable.app_icon), null, Modifier.size(110.dp).clip(RoundedCornerShape(26.dp)))
        Text("YASJOY", fontSize = 30.sp, fontWeight = FontWeight.ExtraBold, color = Navy)
        when (pane) {
            "welcome" -> {
                Text("Earn rewards by completing offers", color = Navy.copy(alpha = .7f), textAlign = TextAlign.Center)
                Spacer(Modifier.height(10.dp))
                BigButton("Login") { pane = "login" }
                OutlinedButton({ pane = "create" }, Modifier.fillMaxWidth().height(52.dp), shape = RoundedCornerShape(16.dp)) { Text("Create Account", fontWeight = FontWeight.Bold) }
            }
            "login" -> LoginPane(st) { pane = "welcome" }
            else -> CreatePane(st) { pane = "welcome" }
        }
    }
}

@Composable
fun Msg(text: String, ok: Boolean) {
    if (text.isNotEmpty()) Text(text, color = if (ok) Color(0xFF1B8A3C) else Color(0xFFD32F2F), fontSize = 14.sp, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
}

@Composable
fun Field(value: String, onChange: (String) -> Unit, label: String, pw: Boolean = false, kb: KeyboardType = KeyboardType.Text) {
    OutlinedTextField(value, onChange, label = { Text(label) }, singleLine = true, modifier = Modifier.fillMaxWidth(),
        visualTransformation = if (pw) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
        keyboardOptions = KeyboardOptions(keyboardType = if (pw) KeyboardType.Password else kb), shape = RoundedCornerShape(14.dp))
}

@Composable
fun LoginPane(st: Store, back: () -> Unit) {
    var email by remember { mutableStateOf("") }; var pw by remember { mutableStateOf("") }
    var msg by remember { mutableStateOf("") }; var ok by remember { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    Text("Welcome back", fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Navy)
    Field(email, { email = it }, "Email", kb = KeyboardType.Email)
    Field(pw, { pw = it }, "Password", pw = true)
    Msg(msg, ok)
    BigButton(if (busy) "Signing in…" else "Login", !busy) {
        if (email.isBlank() || pw.isEmpty()) { msg = "Enter your email and password."; ok = false; return@BigButton }
        busy = true; msg = ""; scope.launch { val e = st.login(email.trim(), pw); busy = false; if (e != null) { msg = e; ok = false } }
    }
    TextButton({
        if (!Regex("^\\S+@\\S+\\.\\S+$").matches(email.trim())) { msg = "Enter your email above first."; ok = false }
        else scope.launch { val e = st.reset(email.trim()); if (e == null) { msg = "Password reset email sent."; ok = true } else { msg = e; ok = false } }
    }) { Text("Forgot password?") }
    TextButton(back) { Text("← Back") }
}

@Composable
fun CreatePane(st: Store, back: () -> Unit) {
    var name by remember { mutableStateOf("") }; var email by remember { mutableStateOf("") }
    var pw by remember { mutableStateOf("") }; var pw2 by remember { mutableStateOf("") }; var ref by remember { mutableStateOf("") }
    var msg by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    Text("Create your account", fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Navy)
    Field(name, { name = it }, "Full name")
    Field(email, { email = it }, "Email", kb = KeyboardType.Email)
    Field(pw, { pw = it }, "Password", pw = true)
    Field(pw2, { pw2 = it }, "Confirm password", pw = true)
    Field(ref, { ref = it.filter(Char::isDigit).take(12) }, "Referral Code (Optional)", kb = KeyboardType.Number)
    Msg(msg, false)
    BigButton(if (busy) "Creating…" else "Create Account", !busy) {
        val n = name.trim(); val e = email.trim(); val r = ref.trim()
        val refOnly = r.isNotEmpty() && n.isEmpty() && e.isEmpty() && pw.isEmpty() && pw2.isEmpty()
        msg = when {
            r.isNotEmpty() && !Regex("^\\d{6,12}$").matches(r) -> "Referral code is not valid."
            refOnly -> ""
            n.length < 2 -> "Enter your full name."
            !Regex("^\\S+@\\S+\\.\\S+$").matches(e) -> "Enter a valid email address."
            pw.length < 6 -> "Password must be at least 6 characters."
            pw != pw2 -> "Passwords do not match."
            else -> ""
        }
        if (msg.isNotEmpty()) return@BigButton
        busy = true
        scope.launch { val res = st.create(n, e, pw, r); busy = false; if (res != null) msg = res }
    }
    TextButton(back) { Text("← Back") }
}

/* ------------------------------ banned ------------------------------ */
@Composable
fun Banned(st: Store) {
    val clip = LocalClipboardManager.current; val c = LocalContext.current
    Column(Modifier.fillMaxSize().statusBarsPadding().padding(26.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        Text("🚫", fontSize = 70.sp)
        Text("Account suspended", fontSize = 24.sp, fontWeight = FontWeight.ExtraBold, color = Color(0xFFD32F2F))
        Spacer(Modifier.height(8.dp))
        Text("This account was suspended for violating the terms of use.", textAlign = TextAlign.Center, color = Navy)
        Spacer(Modifier.height(16.dp))
        Card2 {
            Text("Your ID", color = Navy.copy(alpha = .6f)); Text(st.publicId, fontSize = 22.sp, fontWeight = FontWeight.Bold)
            OutlinedButton({ clip.setText(AnnotatedString(st.publicId)); toast(c, "Copied") }) { Text("Copy ID") }
        }
        TextButton({ st.logout() }) { Text("Log out") }
    }
}

/* ------------------------------ main ------------------------------ */
@Composable
fun MainScreen(st: Store) {
    var tab by remember { mutableStateOf(0) }
    val tabs = buildList { add("🏠" to "Home"); add("🎁" to "Offers"); if (!st.refMode) add("💰" to "Withdraw"); add("👤" to "Profile") }
    if (tab >= tabs.size) tab = 0
    Scaffold(containerColor = Color.Transparent, bottomBar = {
        NavigationBar(containerColor = Color.White) {
            tabs.forEachIndexed { i, (ic, label) ->
                NavigationBarItem(selected = tab == i, onClick = { tab = i }, icon = { Text(ic, fontSize = 22.sp) }, label = { Text(label) })
            }
        }
    }) { pad ->
        Box(Modifier.padding(pad).fillMaxSize()) {
            when (tabs[tab].second) {
                "Home" -> HomeTab(st) { tab = 1 }
                "Offers" -> OffersTab(st)
                "Withdraw" -> WithdrawTab(st)
                else -> ProfileTab(st)
            }
        }
    }
}

@Composable
fun HomeTab(st: Store, goOffers: () -> Unit) {
    Column(Modifier.fillMaxSize().statusBarsPadding().verticalScroll(rememberScrollState()).padding(18.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            androidx.compose.foundation.Image(painterResource(R.drawable.app_icon), null, Modifier.size(44.dp).clip(RoundedCornerShape(12.dp)))
            Text("YASJOY", fontSize = 24.sp, fontWeight = FontWeight.ExtraBold, color = Navy)
        }
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(26.dp)).background(Brush.linearGradient(listOf(Sky, Color(0xFF065FA8)))).padding(22.dp)) {
            Text(if (st.refMode) "Points earned" else "Your balance", color = Color.White.copy(alpha = .85f))
            Text("%,d".format(java.util.Locale.US, if (st.refMode) st.earned else st.balance), fontSize = 46.sp, fontWeight = FontWeight.ExtraBold, color = Color.White)
            Text("coins", color = Color.White.copy(alpha = .85f))
        }
        BigButton("Start earning") { goOffers() }
        Card2 {
            Text("How it works", fontWeight = FontWeight.Bold, fontSize = 18.sp)
            Text("1. Open an offer wall in the Offers tab.\n2. Complete offers and levels.\n3. Coins are added to your balance automatically.", color = Navy.copy(alpha = .8f))
        }
    }
}

@Composable
fun OffersTab(st: Store) {
    val c = LocalContext.current
    var open by remember { mutableStateOf<Wall?>(null) }
    var terms by remember { mutableStateOf<Wall?>(null) }
    val prefs = remember { c.getSharedPreferences("yj", Context.MODE_PRIVATE) }
    fun start(w: Wall) { st.recordEntry(w); open = w }
    LazyColumn(Modifier.fillMaxSize().statusBarsPadding().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp), contentPadding = PaddingValues(vertical = 16.dp)) {
        item { Text("Offer walls", fontSize = 26.sp, fontWeight = FontWeight.ExtraBold, color = Navy) }
        if (st.walls.isEmpty()) item { Text(if (st.wallsError) "Could not load offer walls. Please check your connection." else "No offer walls are currently available.", color = Navy.copy(alpha = .7f)) }
        items(st.walls, key = { it.id }) { w ->
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(Color.White).padding(14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Box(Modifier.size(64.dp).clip(RoundedCornerShape(16.dp)).background(Color(0xFFEAF6FF)), contentAlignment = Alignment.Center) {
                    if (w.logo.isNotEmpty()) AsyncImage(w.logo, w.name, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                    else Text(w.name.take(1).uppercase(), fontSize = 26.sp, fontWeight = FontWeight.Bold, color = Sky)
                }
                Column(Modifier.weight(1f)) {
                    Text(w.name, fontWeight = FontWeight.Bold, fontSize = 18.sp, color = Navy)
                    if (w.badge.isNotEmpty()) Text("★ ${w.badge}", color = Gold, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                }
                Button({ if (prefs.getBoolean("terms_v1", false)) start(w) else terms = w }, enabled = w.enabled, shape = RoundedCornerShape(14.dp)) { Text(if (w.enabled) "View Offers" else "Unavailable") }
            }
        }
    }
    terms?.let { w ->
        var checked by remember { mutableStateOf(false) }
        AlertDialog(onDismissRequest = { terms = null }, title = { Text("Before you start") },
            text = {
                Column {
                    Text("Offers are provided by third parties. Complete every requirement honestly. Fake, duplicate or automated activity leads to a permanent ban.")
                    Row(Modifier.clickable { checked = !checked }, verticalAlignment = Alignment.CenterVertically) { Checkbox(checked, { checked = it }); Text("I understand and agree") }
                }
            },
            confirmButton = { TextButton({ prefs.edit().putBoolean("terms_v1", true).apply(); terms = null; start(w) }, enabled = checked) { Text("Continue") } },
            dismissButton = { TextButton({ terms = null }) { Text("Cancel") } })
    }
    open?.let { WallViewer(st.wallUrl(it), it.name) { open = null } }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun WallViewer(url: String, name: String, close: () -> Unit) {
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
                Row(Modifier.fillMaxWidth().background(Navy).padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
                    TextButton(close) { Text("← Back", color = Color.White) }
                    Text(name, color = Color.White, fontWeight = FontWeight.Bold)
                }
                AndroidView(factory = { ctx ->
                    WebView(ctx).apply {
                        settings.javaScriptEnabled = true; settings.domStorageEnabled = true
                        settings.mediaPlaybackRequiresUserGesture = false
                        CookieManager.getInstance().setAcceptCookie(true); CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
                        webChromeClient = WebChromeClient()
                        webViewClient = object : WebViewClient() {
                            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                                val s = r.url.scheme
                                if (s == "http" || s == "https") return false
                                try { ctx.startActivity(Intent(Intent.ACTION_VIEW, r.url)) } catch (_: Exception) {}
                                return true
                            }
                        }
                        loadUrl(url)
                    }
                }, modifier = Modifier.weight(1f).fillMaxWidth())
            }
        }
    }
}

@Composable
fun WithdrawTab(st: Store) {
    val c = LocalContext.current; val scope = rememberCoroutineScope()
    var sel by remember { mutableStateOf<Method?>(null) }
    var coins by remember { mutableStateOf(0L) }
    var acc by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().statusBarsPadding().verticalScroll(rememberScrollState()).padding(18.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text("Withdraw", fontSize = 26.sp, fontWeight = FontWeight.ExtraBold, color = Navy)
        Text("Balance: %,d coins".format(java.util.Locale.US, st.balance), fontWeight = FontWeight.Bold, color = Sky)
        if (st.methodsHidden) {
            Text("Withdrawal methods are not available right now. Please check back in a few minutes.", color = Navy.copy(alpha = .7f), textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(vertical = 30.dp))
            return@Column
        }
        if (st.methods.isEmpty()) Text("No withdrawal methods are currently available.", color = Navy.copy(alpha = .7f))
        st.methods.forEach { m ->
            val on = sel?.id == m.id
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(if (on) Color(0xFFCFEEFF) else Color.White)
                .clickable { sel = m; coins = 0; acc = "" }.padding(14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(Modifier.size(44.dp).clip(RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
                    if (m.logo.isNotEmpty()) AsyncImage(m.logo, m.name, Modifier.fillMaxSize(), contentScale = ContentScale.Fit) else Text("💳", fontSize = 26.sp)
                }
                Text(m.name, fontWeight = FontWeight.Bold, fontSize = 17.sp, color = Navy)
            }
        }
        sel?.let { m ->
            Card2 {
                Text("Choose amount", fontWeight = FontWeight.Bold)
                if (m.tiers.isEmpty()) Text("No withdrawal amounts have been configured for this method.")
                m.tiers.chunked(2).forEach { row ->
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        row.forEach { t ->
                            val low = t.coins > st.balance; val on = coins == t.coins
                            OutlinedButton({ coins = t.coins }, Modifier.weight(1f), enabled = !low, shape = RoundedCornerShape(14.dp),
                                border = BorderStroke(2.dp, if (on) Sky else Color(0xFFB8D8EE)),
                                colors = ButtonDefaults.outlinedButtonColors(containerColor = if (on) Color(0xFFCFEEFF) else Color.Transparent)) {
                                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                    Text(t.label, fontWeight = FontWeight.Bold); Text("%,d coins".format(java.util.Locale.US, t.coins), fontSize = 11.sp)
                                }
                            }
                        }
                        if (row.size == 1) Spacer(Modifier.weight(1f))
                    }
                }
                OutlinedTextField(acc, { acc = it }, label = { Text(m.accountLabel) }, placeholder = { Text(m.placeholder) }, singleLine = true, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp))
                BigButton(if (busy) "Submitting…" else "Request withdrawal", !busy && coins > 0 && acc.isNotBlank()) {
                    busy = true
                    scope.launch {
                        val e = st.withdraw(m, coins, acc); busy = false
                        if (e == null) { toast(c, "Request submitted. It will be reviewed soon."); coins = 0; acc = ""; sel = null } else toast(c, e)
                    }
                }
            }
        }
    }
}

@Composable
fun ProfileTab(st: Store) {
    val clip = LocalClipboardManager.current; val c = LocalContext.current
    Column(Modifier.fillMaxSize().statusBarsPadding().verticalScroll(rememberScrollState()).padding(18.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text("Profile", fontSize = 26.sp, fontWeight = FontWeight.ExtraBold, color = Navy)
        Card2 {
            Text("Your ID", color = Navy.copy(alpha = .6f)); Text(st.publicId, fontSize = 22.sp, fontWeight = FontWeight.Bold)
            OutlinedButton({ clip.setText(AnnotatedString(st.publicId)); toast(c, "Copied") }) { Text("Copy ID") }
        }
        Card2 {
            Text(st.user?.displayName?.ifEmpty { null } ?: "YASJOY account", fontWeight = FontWeight.Bold, fontSize = 18.sp)
            st.user?.email?.takeIf { it.isNotEmpty() }?.let { Text(it, color = Navy.copy(alpha = .7f)) }
        }
        OutlinedButton({ st.logout() }, Modifier.fillMaxWidth().height(50.dp), shape = RoundedCornerShape(16.dp)) { Text("Log out", color = Color(0xFFD32F2F), fontWeight = FontWeight.Bold) }
    }
}
