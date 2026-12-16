package app.redline.remote

import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.spring
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val DOWNLOAD = "github.com/SambuddhaRoy/redline/releases/latest"
private const val TAILSCALE = "com.tailscale.ipn"

// ---------- introduction ----------

/** What the app does, what the PC needs, how the two find each other. [done]: the last page's action. */
@Composable
fun IntroScreen(done: String, onDone: () -> Unit) {
    val ctx = LocalContext.current
    val pages = rememberPagerState { 3 }
    val scope = rememberCoroutineScope()
    BackHandler(pages.currentPage > 0) { scope.launch { pages.animateScrollToPage(pages.currentPage - 1) } }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 28.dp, vertical = 8.dp)) {
            Spacer(Modifier.weight(1f))
            Word("skip", onClick = onDone)
        }
        HorizontalPager(pages, Modifier.weight(1f)) { page ->
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 28.dp)) {
                Spacer(Modifier.height(24.dp))
                when (page) {
                    0 -> {
                        Logo(96.dp)
                        Spacer(Modifier.height(20.dp))
                        Display("redline", 64.sp)
                        Spacer(Modifier.height(20.dp))
                        Body("your coding agents run on your pc, on models that run there too.")
                        Body("start them, watch them work and answer their questions from this phone.")
                    }
                    1 -> {
                        Display("set up the pc", 48.sp)
                        Spacer(Modifier.height(20.dp))
                        Body("install redline for windows on the pc. then open its phone screen. the code you see there pairs this phone.")
                        Spacer(Modifier.height(20.dp))
                        T(DOWNLOAD, 14.sp, 400, Ink2, lineHeight = 20.sp)
                        Word("send the link to the pc", 18.sp, Ink) {
                            val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "https://$DOWNLOAD")
                            ctx.startActivity(Intent.createChooser(send, null))
                        }
                    }
                    else -> {
                        val have = remember { runCatching { ctx.packageManager.getPackageInfo(TAILSCALE, 0) }.isSuccess }
                        Display("connect the two", 48.sp)
                        Spacer(Modifier.height(20.dp))
                        Body("at home, put both on the same wi-fi.")
                        Body("away from home, use tailscale. install it on the pc and this phone, and sign in to the same account.")
                        Spacer(Modifier.height(20.dp))
                        if (have) T("tailscale is installed on this phone.", 15.sp, 400, Ink2)
                        else Word("get tailscale", 18.sp, Ink) {
                            fun view(url: String) = ctx.startActivity(Intent(Intent.ACTION_VIEW, url.toUri()))
                            runCatching { view("market://details?id=$TAILSCALE") }.recoverCatching { view("https://play.google.com/store/apps/details?id=$TAILSCALE") }
                        }
                    }
                }
                Spacer(Modifier.height(24.dp))
            }
        }
        Row(Modifier.padding(horizontal = 28.dp, vertical = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            T("${pages.currentPage + 1} of 3", 14.sp, 400, Ink2, Modifier.weight(1f))
            val last = pages.currentPage == 2
            Word(if (last) done else "next", 28.sp, Lime, weight = 300) {
                if (last) onDone() else scope.launch { pages.animateScrollToPage(pages.currentPage + 1) }
            }
        }
    }
}

@Composable
private fun Body(text: String) = T(text, 19.sp, 300, Ink, Modifier.padding(bottom = 12.dp), lineHeight = 28.sp)

// ---------- pair ----------

/**
 * Finds bridges on the LAN by broadcast and offers them by name; with one PC around it's picked for you, so pairing
 * is typing the code once. An address can still be typed (pairing over Tailscale, or a network that drops broadcasts).
 */
@Composable
fun PairScreen(make: (String, List<String>, String) -> Bridge, onHelp: () -> Unit, onPaired: (Bridge, String) -> Unit) {
    var found by remember { mutableStateOf(listOf<Found>()) }
    var chosen by remember { mutableStateOf<Found?>(null) }
    var manual by remember { mutableStateOf(false) }
    var address by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val codeFocus = remember { FocusRequester() }
    val addressFocus = remember { FocusRequester() }
    // the wordmark arrives fast and loose, then tightens up
    val spacing = remember { androidx.compose.animation.core.Animatable(0.6f) }
    LaunchedEffect(Unit) { spacing.animateTo(-0.04f, spring(0.6f, 120f)) }
    LaunchedEffect(Unit) {
        while (true) {
            val now = Bridge.discover()
            found = (now + found).distinctBy { it.host }
            if (found.size == 1 && chosen == null && !manual) chosen = found[0]
            delay(2500)
        }
    }
    LaunchedEffect(chosen, manual) { if (chosen != null || manual) runCatching { delay(350); (if (manual) addressFocus else codeFocus).requestFocus() } }

    val ready = !busy && code.length >= 6 && (chosen != null || address.isNotBlank())
    fun connect() {
        if (!ready) return
        busy = true
        error = null
        scope.launch {
            try {
                val c = code.trim()
                val probe = make(chosen?.host.orEmpty(), chosen?.addresses ?: listOf(address), c)
                val hello = probe.hello()
                onPaired(make(hello.getString("host"), listOf(probe.address) + probe.addresses, c), c)
            } catch (e: Exception) {
                error = when ((e as? BridgeError)?.status) {
                    401 -> "that's not the code on the pc's phone screen."
                    429 -> "too many wrong codes. wait a minute, then try again."
                    0 -> "${e.message}. check that redline is running on the pc and that both are on the same network."
                    else -> "something other than redline answered there."
                }
            }
            busy = false
        }
    }

    Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 28.dp)) {
        Spacer(Modifier.height(28.dp)) // everything fits above the keyboard, which opens by itself
        Row(verticalAlignment = Alignment.CenterVertically) {
            Logo(44.dp, revving = busy || (chosen == null && !manual))
            Spacer(Modifier.width(12.dp))
            T("redline", 40.sp, 200, spacing = spacing.value.em, lines = 1)
        }
        Spacer(Modifier.height(12.dp))
        T("open redline on the pc and go to its phone screen. the code is there.", 17.sp, 300, Ink2, lineHeight = 25.sp)
        Spacer(Modifier.height(28.dp))
        AnimatedContent(Triple(chosen, manual, found), label = "pair") { (pc, typing, all) ->
            Column {
                when {
                    pc != null -> {
                        T("found", 13.sp, 500, Ink2)
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            T(pc.host.lowercase(), 34.sp, 300, Ink, Modifier.weight(1f), lines = 1)
                            if (all.size > 1) Word("another") { chosen = null }
                        }
                    }
                    typing -> Field("address", address, "192.168.1.20 or my-pc.tailnet.ts.net", modifier = Modifier.focusRequester(addressFocus), onDone = { codeFocus.requestFocus() }) { address = it; error = null }
                    else -> {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            T(if (all.isEmpty()) "looking for your pc on this network" else "pick your pc", 13.sp, 500, Ink2)
                            if (all.isEmpty()) { Spacer(Modifier.width(10.dp)); Spin(12.dp) }
                        }
                        for (f in all) Word(f.host.lowercase(), 30.sp, Ink, Modifier.fillMaxWidth(), 300) { chosen = f }
                    }
                }
            }
        }
        AnimatedVisibility(chosen != null || manual, enter = fadeIn() + expandVertically(), exit = fadeOut() + shrinkVertically()) {
            Column {
                Spacer(Modifier.height(20.dp))
                Field("code", code, "ten letters and digits", caps = true, modifier = Modifier.focusRequester(codeFocus), onDone = ::connect) { code = it.uppercase(); error = null }
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Word(if (busy) "connecting" else "connect", 28.sp, if (ready || busy) Lime else Ink, weight = 300, enabled = ready, onClick = ::connect)
                    if (busy) { Spacer(Modifier.width(14.dp)); Spin(18.dp) }
                }
            }
        }
        AnimatedVisibility(error != null) { T(error.orEmpty(), 14.sp, 400, Hot, Modifier.padding(top = 8.dp), lineHeight = 20.sp) }
        Word(if (manual) "search the network instead" else "type an address instead") {
            manual = !manual
            error = null
            chosen = if (manual) null else found.singleOrNull()
        }
        Word("how to set up the pc", onClick = onHelp)
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
fun Field(label: String, value: String, hint: String, caps: Boolean = false, modifier: Modifier = Modifier, onDone: () -> Unit = {}, onChange: (String) -> Unit) {
    Column {
        T(label, 13.sp, 500, Ink2)
        Spacer(Modifier.height(6.dp))
        Box {
            if (value.isEmpty()) T(hint, 22.sp, 300, Ink3, lines = 1)
            BasicTextField(
                value, onChange, modifier.fillMaxWidth().semantics { contentDescription = label }, singleLine = true,
                textStyle = TextStyle(Ink, 22.sp, FontWeight(300), fontFamily = Inter),
                cursorBrush = SolidColor(Lime),
                keyboardOptions = KeyboardOptions(if (caps) KeyboardCapitalization.Characters else KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { onDone() }),
            )
        }
        Spacer(Modifier.height(8.dp))
        Box(Modifier.fillMaxWidth().height(1.dp).background(if (value.isEmpty()) Line else Ink3))
    }
}
