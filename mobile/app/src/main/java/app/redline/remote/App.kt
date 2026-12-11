package app.redline.remote

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.animateIntAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.time.Duration
import java.time.Instant

sealed interface Screen {
    data object Pair : Screen
    data object Home : Screen
    data class Session(val id: String) : Screen
    /** The PC's files from [path]; with [pick] it's the folder picker for a new session. */
    data class Files(val path: String?, val pick: Boolean, val back: Screen) : Screen
}

@Composable
fun App() {
    val ctx = LocalContext.current
    val prefs = remember { ctx.getSharedPreferences("pair", Context.MODE_PRIVATE) }
    val scope = rememberCoroutineScope()

    fun bridgeFor(host: String, addresses: List<String>, code: String) = Bridge(host, addresses, code) {
        prefs.edit().putString("addresses", JSONArray(it).toString()).apply()
    }
    var bridge by remember {
        mutableStateOf(prefs.getString("code", null)?.let { code ->
            // "address" is what 0.1 saved: one address, no host
            val saved = prefs.getString("addresses", null)?.let { JSONArray(it).strings() } ?: listOfNotNull(prefs.getString("address", null))
            if (saved.isEmpty()) null else bridgeFor(prefs.getString("host", "").orEmpty(), saved, code)
        })
    }
    var screen by remember { mutableStateOf<Screen>(if (bridge == null) Screen.Pair else Screen.Home) }
    val sessions = remember { mutableStateMapOf<String, AcpSession>() }
    var harness by remember { mutableStateOf("opencode") }

    // the theme: system bars follow it, and every color cross-fades to it
    LaunchedEffect(Theme.dark) {
        val clear = android.graphics.Color.TRANSPARENT
        val bars = if (Theme.dark) SystemBarStyle.dark(clear) else SystemBarStyle.light(clear, clear)
        (ctx as? ComponentActivity)?.enableEdgeToEdge(bars, bars)
        animate(Theme.t, if (Theme.dark) 1f else 0f, animationSpec = tween(520)) { v, _ -> Theme.t = v }
    }

    fun open(summary: JSONObject, fresh: Boolean) {
        val b = bridge ?: return
        val id = summary.getString("id")
        sessions.getOrPut(id) {
            AcpSession(b, id, summary.getString("name"), summary.getString("cwd"), if (fresh) 0 else summary.optInt("events"), scope).also { it.start() }
        }
        screen = Screen.Session(id)
    }

    Box(Modifier.fillMaxSize().background(Paper).windowInsetsPadding(WindowInsets.safeDrawing)) {
        AnimatedContent(
            screen,
            transitionSpec = {
                val forward = targetState is Screen.Session && initialState !is Screen.Files || targetState is Screen.Files || initialState is Screen.Pair
                (slideInHorizontally(spring(0.85f, 380f)) { if (forward) it / 3 else -it / 3 } + fadeIn(tween(220))) togetherWith
                    (slideOutHorizontally(spring(0.85f, 380f)) { if (forward) -it / 4 else it / 4 } + fadeOut(tween(160)))
            },
            label = "screen",
        ) { s ->
            when (s) {
                Screen.Pair -> PairScreen(::bridgeFor) { b, code ->
                    prefs.edit().putString("host", b.host).putString("code", code)
                        .putString("addresses", JSONArray((listOf(b.address) + b.addresses).distinct()).toString()).apply()
                    bridge = b
                    screen = Screen.Home
                }
                Screen.Home -> HomeScreen(bridge!!, sessions, harness, { harness = it }, onOpen = ::open,
                    onBrowse = { home -> screen = Screen.Files(home, true, Screen.Home) },
                    onUnpair = {
                        sessions.values.forEach { it.close() }
                        sessions.clear()
                        prefs.edit().remove("code").apply()
                        bridge = null
                        screen = Screen.Pair
                    })
                is Screen.Session -> sessions[s.id]?.let { acp ->
                    BackHandler { screen = Screen.Home }
                    SessionScreen(bridge!!, acp, onBack = { screen = Screen.Home },
                        onFiles = { path -> screen = Screen.Files(path, false, s) },
                        onEnd = {
                            scope.launch { runCatching { bridge!!.stop(acp.agentId) } }
                            acp.close()
                            sessions.remove(acp.agentId)
                            screen = Screen.Home
                        })
                }
                is Screen.Files -> FilesScreen(bridge!!, s.path, if (s.pick) harness else null, onBack = { screen = s.back }) { folder ->
                    open(bridge!!.start(harness, folder), true)
                }
            }
        }
    }
}

// ---------- pair ----------

/**
 * Finds bridges on the LAN by broadcast and offers them by name; with one PC around it's picked for you, so pairing
 * is typing the code once. An address can still be typed (pairing over Tailscale, or a network that drops broadcasts).
 */
@Composable
fun PairScreen(make: (String, List<String>, String) -> Bridge, onPaired: (Bridge, String) -> Unit) {
    var found by remember { mutableStateOf(listOf<Found>()) }
    var chosen by remember { mutableStateOf<Found?>(null) }
    var manual by remember { mutableStateOf(false) }
    var address by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val codeFocus = remember { FocusRequester() }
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
    LaunchedEffect(chosen) { if (chosen != null) runCatching { delay(350); codeFocus.requestFocus() } }

    fun connect() {
        busy = true
        error = null
        scope.launch {
            try {
                val c = code.trim()
                val probe = make(chosen?.host.orEmpty(), chosen?.addresses ?: listOf(address), c)
                val hello = probe.hello()
                onPaired(make(hello.getString("host"), listOf(probe.address) + probe.addresses, c), c)
            } catch (e: Exception) {
                error = e.message ?: "Can't reach the bridge"
            }
            busy = false
        }
    }

    Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 28.dp)) {
        Spacer(Modifier.height(64.dp))
        Logo(112.dp, revving = busy || (chosen == null && !manual))
        Spacer(Modifier.height(20.dp))
        T("redline", 64.sp, 200, spacing = spacing.value.em)
        T("your pc's coding agents, in your pocket.", 17.sp, 300, Ink2)
        Spacer(Modifier.height(52.dp))
        AnimatedContent(Triple(chosen, manual, found), label = "pair") { (pc, typing, all) ->
            Column {
                when {
                    pc != null -> {
                        T("found", 13.sp, 500, Ink2)
                        Row(verticalAlignment = Alignment.Bottom) {
                            T(pc.host.lowercase(), 34.sp, 300, Lime, Modifier.weight(1f), lines = 1)
                            if (all.size > 1) T("another", 15.sp, 400, Ink2, Modifier.padding(bottom = 6.dp).tap { chosen = null })
                        }
                    }
                    typing -> Field("address", address, "100.85.1.2 or my-pc.tailnet.ts.net") { address = it; error = null }
                    else -> {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            T(if (all.isEmpty()) "looking for your pc" else "pick your pc", 13.sp, 500, Ink2)
                            if (all.isEmpty()) { Spacer(Modifier.width(10.dp)); Spin(12.dp) }
                        }
                        Spacer(Modifier.height(6.dp))
                        for (f in all) Row(Modifier.fillMaxWidth().tap { chosen = f }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                            T(f.host.lowercase(), 30.sp, 300, modifier = Modifier.weight(1f), lines = 1)
                            T("→", 22.sp, 300, Ink3)
                        }
                    }
                }
            }
        }
        AnimatedVisibility(chosen != null || manual, enter = fadeIn() + expandVertically(), exit = fadeOut() + shrinkVertically()) {
            Column {
                Spacer(Modifier.height(28.dp))
                Field("code", code, "shown by the bridge on your pc", caps = true, modifier = Modifier.focusRequester(codeFocus)) { code = it.uppercase(); error = null }
                Spacer(Modifier.height(36.dp))
                val ready = code.length >= 6 && (chosen != null || address.isNotBlank())
                Row(verticalAlignment = Alignment.CenterVertically) {
                    T(if (busy) "connecting" else "connect", 28.sp, 300, if (ready) Lime else Ink3, Modifier.tap(enabled = ready && !busy, onClick = ::connect))
                    if (busy) { Spacer(Modifier.width(14.dp)); Spin(18.dp) }
                }
            }
        }
        AnimatedVisibility(error != null) { T(error.orEmpty(), 14.sp, 400, Hot, Modifier.padding(top = 14.dp)) }
        Spacer(Modifier.height(28.dp))
        T(if (manual) "search the network instead" else "type an address instead", 14.sp, 400, Ink2, Modifier.tap {
            manual = !manual
            chosen = if (manual) null else found.singleOrNull()
        })
        Spacer(Modifier.weight(1f))
        Spacer(Modifier.height(48.dp))
        T("on the pc, run  node remote/bridge.mjs  in the Peregrine folder. it shows the code. away from home, tailscale on both ends connects you.", 13.sp, 400, Ink3, lineHeight = 19.sp)
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
fun Field(label: String, value: String, hint: String, caps: Boolean = false, modifier: Modifier = Modifier, onChange: (String) -> Unit) {
    Column {
        T(label, 13.sp, 500, Ink2)
        Spacer(Modifier.height(6.dp))
        Box {
            if (value.isEmpty()) T(hint, 22.sp, 300, Ink3, lines = 1)
            BasicTextField(
                value, onChange, modifier.fillMaxWidth(), singleLine = true,
                textStyle = TextStyle(Ink, 22.sp, FontWeight(300), fontFamily = Inter),
                cursorBrush = SolidColor(Lime),
                keyboardOptions = KeyboardOptions(capitalization = if (caps) KeyboardCapitalization.Characters else KeyboardCapitalization.None, autoCorrectEnabled = false),
            )
        }
        Spacer(Modifier.height(8.dp))
        Box(Modifier.fillMaxWidth().height(1.dp).background(if (value.isEmpty()) Line else Ink3))
    }
}

/** Auto, light, dark: a circle half lit, empty, or full. Tapping cycles and remembers. */
@Composable
fun ThemeSwitch() {
    val ctx = LocalContext.current
    val ink = Ink
    Canvas(Modifier.size(40.dp).tap {
        Theme.mode = when (Theme.mode) { "auto" -> "light"; "light" -> "dark"; else -> "auto" }
        ctx.getSharedPreferences("pair", Context.MODE_PRIVATE).edit().putString("theme", Theme.mode).apply()
    }.padding(11.dp)) {
        val r = size.minDimension / 2
        drawCircle(ink, r, style = Stroke(1.5.dp.toPx()))
        when (Theme.mode) {
            "dark" -> drawCircle(ink, r)
            "auto" -> drawArc(ink, 90f, 180f, true, Offset.Zero, Size(r * 2, r * 2))
        }
    }
}

// ---------- home ----------

@Composable
fun HomeScreen(
    bridge: Bridge, sessions: Map<String, AcpSession>, harness: String, onHarness: (String) -> Unit,
    onOpen: (JSONObject, Boolean) -> Unit, onBrowse: (String?) -> Unit, onUnpair: () -> Unit,
) {
    var hello by remember { mutableStateOf<JSONObject?>(null) }
    var agents by remember { mutableStateOf(listOf<JSONObject>()) }
    var engine by remember { mutableStateOf<JSONObject?>(null) }
    var online by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var fails by remember { mutableIntStateOf(0) }
    var starting by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(bridge) {
        while (true) {
            try {
                if (hello == null) hello = bridge.hello()
                val a = bridge.agents()
                agents = (0 until a.length()).map { a.getJSONObject(it) }.reversed()
                val r = bridge.redline()
                online = r.optBoolean("online")
                engine = r.optJSONObject("engine")
                error = null
                fails = 0
            } catch (e: Exception) {
                error = e.message ?: "Can't reach the bridge"
                fails++
            }
            delay(if (fails > 0) 4000 else 2000)
        }
    }

    fun start(cwd: String) {
        starting = cwd
        scope.launch {
            try { onOpen(bridge.start(harness, cwd), true) } catch (e: Exception) { error = e.message }
            starting = null
        }
    }

    LazyColumn(Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(horizontal = 24.dp, vertical = 20.dp)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Logo(30.dp, revving = sessions.values.any { it.busy } || fails > 0)
                Spacer(Modifier.width(10.dp))
                T((hello?.optString("host") ?: bridge.host).lowercase().ifEmpty { "…" }, 17.sp, 400)
                Spacer(Modifier.weight(1f))
                ThemeSwitch()
                Spacer(Modifier.width(8.dp))
                T("unpair", 14.sp, 400, Ink2, Modifier.tap(onClick = onUnpair))
            }
            AnimatedVisibility(error != null) {
                Column(Modifier.padding(top = 12.dp)) {
                    T("${error.orEmpty()} · trying again", 14.sp, 400, Hot)
                    if (fails > 2) T("away from home? switch tailscale on on this phone; the app finds the pc through it.", 13.sp, 400, Ink2, Modifier.padding(top = 4.dp), lineHeight = 18.sp)
                }
            }
            Spacer(Modifier.height(40.dp))
            Speedo(engine, online)
            Spacer(Modifier.height(48.dp))
        }
        if (agents.isNotEmpty()) {
            item { T("sessions", 13.sp, 500, Ink2); Spacer(Modifier.height(8.dp)) }
            items(agents, key = { "a" + it.getString("id") }) { a ->
                val acp = sessions[a.getString("id")]
                val waiting = acp?.items?.any { it is Permission && it.answer == null } == true
                val state = when {
                    !a.isNull("exited") || acp?.exited == true -> "stopped"
                    waiting -> "waiting for you"
                    acp?.busy == true -> "working"
                    else -> "open"
                }
                Row(Modifier.fillMaxWidth().animateItem().tap { onOpen(a, false) }.padding(vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        T(leaf(a.getString("cwd")).lowercase(), 24.sp, 300, lines = 1)
                        T(a.getString("name").lowercase() + (acp?.title?.let { " · $it" } ?: ""), 14.sp, 400, Ink2, lines = 1)
                    }
                    T(state, 14.sp, 500, if (state == "waiting for you") Lime else if (state == "stopped") Ink3 else Ink2)
                    if (state == "working") { Spacer(Modifier.width(8.dp)); Spin(12.dp) }
                }
            }
            item { Spacer(Modifier.height(40.dp)) }
        }
        item {
            T("new session", 13.sp, 500, Ink2)
            Spacer(Modifier.height(12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(22.dp)) {
                for (h in hello?.optJSONArray("harnesses").objects()) {
                    val id = h.getString("id")
                    val on = harness == id
                    T(h.getString("name").lowercase(), 22.sp, if (on) 400 else 300, if (!h.optBoolean("available")) Ink3 else if (on) Lime else Ink2,
                        Modifier.tap(enabled = h.optBoolean("available")) { onHarness(id) })
                }
            }
            Spacer(Modifier.height(18.dp))
        }
        val recent = hello?.optJSONArray("recent").strings()
        val projects = hello?.optJSONArray("projects").strings()
        if (recent.isNotEmpty()) item { T("recent", 12.sp, 500, Ink3, Modifier.padding(top = 4.dp, bottom = 2.dp)) }
        items(recent, key = { "r$it" }) { p -> ProjectRow(p, starting) { start(p) } }
        if (recent.isNotEmpty() && projects.isNotEmpty()) item { T("projects", 12.sp, 500, Ink3, Modifier.padding(top = 14.dp, bottom = 2.dp)) }
        items(projects, key = { "p$it" }) { p -> ProjectRow(p, starting) { start(p) } }
        item {
            Row(Modifier.fillMaxWidth().tap { onBrowse(hello?.optString("home")) }.padding(vertical = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                T("somewhere else, or a new folder", 19.sp, 300, Lime, Modifier.weight(1f))
                T("→", 17.sp, 300, Lime)
            }
            Spacer(Modifier.height(40.dp))
        }
    }
}

@Composable
private fun ProjectRow(p: String, starting: String?, onStart: () -> Unit) {
    Row(Modifier.fillMaxWidth().tap(enabled = starting == null, onClick = onStart).padding(vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
        T(leaf(p).lowercase(), 19.sp, 300, if (starting == p) Lime else Ink, Modifier.weight(1f), lines = 1)
        if (starting == p) Spin(14.dp) else T("→", 17.sp, 300, Ink3)
    }
}

fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).map { getJSONObject(it) }

/** The engine's last measured speed, big, counting up to each new value. */
@Composable
fun Speedo(engine: JSONObject?, online: Boolean) {
    val model = engine?.optString("model")?.takeIf { it.isNotEmpty() && it != "null" }
    // the last speed only means something while that model is still loaded
    val tps = engine?.optJSONObject("last_request")?.optDouble("tokens_per_s")?.takeIf { !it.isNaN() && model != null } ?: 0.0
    val shown by animateIntAsState(tps.toInt(), spring(0.8f, 60f), label = "tps")
    val state = engine?.optString("state").orEmpty()
    Row(verticalAlignment = Alignment.Bottom) {
        Display(if (tps > 0) "$shown" else "—", 112.sp, if (tps > 0) Ink else Ink3)
        Spacer(Modifier.width(10.dp))
        T("tok/s", 18.sp, 300, Ink2, Modifier.padding(bottom = 14.dp))
    }
    T(when {
        !online -> "redline isn't running on the pc"
        model == null -> "no model loaded · an agent's first message loads one"
        state == "ready" -> "$model · last answer"
        else -> "$model · $state"
    }, 15.sp, 400, Ink2)
}

// ---------- session ----------

@Composable
fun SessionScreen(bridge: Bridge, acp: AcpSession, onBack: () -> Unit, onFiles: (String) -> Unit, onEnd: () -> Unit) {
    var input by remember { mutableStateOf("") }
    val files = remember { mutableStateListOf<Attachment>() }
    var picking by remember { mutableStateOf<ConfigOption?>(null) }
    var shownPick by remember { mutableStateOf<ConfigOption?>(null) } // stays drawn while the sheet slides away
    if (picking != null) shownPick = picking
    var confirmEnd by remember { mutableStateOf(false) }
    var tps by remember { mutableStateOf(0.0) }
    val list = rememberLazyListState()

    // live speed from the engine while the agent works
    LaunchedEffect(acp.busy) {
        while (acp.busy) {
            runCatching { bridge.redline().optJSONObject("engine")?.optJSONObject("last_request")?.optDouble("tokens_per_s") }
                .getOrNull()?.takeIf { !it.isNaN() }?.let { tps = it }
            delay(1500)
        }
    }
    // follow the conversation down unless the user scrolled up to read
    LaunchedEffect(acp) {
        snapshotFlow { acp.items.size to ((acp.items.lastOrNull() as? AgentText)?.text?.length ?: 0) }.collect {
            val info = list.layoutInfo
            val nearEnd = (info.visibleItemsInfo.lastOrNull()?.index ?: 0) >= info.totalItemsCount - 3
            if ((nearEnd || acp.loading) && acp.items.isNotEmpty()) list.animateScrollToItem(acp.items.size - 1, Int.MAX_VALUE / 2)
        }
    }
    BackHandler(picking != null) { picking = null }

    Box(Modifier.fillMaxSize().imePadding()) {
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.padding(start = 12.dp, end = 20.dp, top = 8.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                T("‹", 34.sp, 200, Ink, Modifier.tap(onClick = onBack).padding(horizontal = 10.dp))
                Column(Modifier.weight(1f)) {
                    T(acp.title?.lowercase() ?: leaf(acp.cwd).lowercase(), 22.sp, 300, lines = 1)
                    T((if (acp.title != null) leaf(acp.cwd).lowercase() + " · " else "") + acp.harness.lowercase() + " · " + when {
                        acp.exited -> "stopped"
                        !acp.connected -> "reconnecting"
                        acp.loading -> "loading"
                        acp.sessionId == null -> "starting"
                        acp.busy -> "working"
                        else -> "ready"
                    }, 13.sp, 400, Ink2, lines = 1)
                }
                AnimatedContent(acp.busy && tps > 0, label = "head") { fast ->
                    if (fast) {
                        val shown by animateIntAsState(tps.toInt(), label = "tps")
                        Row(verticalAlignment = Alignment.Bottom) {
                            T("$shown", 26.sp, 200, Lime)
                            T(" tok/s", 12.sp, 400, Ink2, Modifier.padding(bottom = 4.dp))
                        }
                    } else {
                        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                            T("files", 15.sp, 400, Ink2, Modifier.tap { onFiles(acp.cwd) })
                            T("new", 15.sp, 400, Ink2, Modifier.tap(enabled = acp.sessionId != null && !acp.busy) { acp.newSession() })
                            T(if (confirmEnd) "end it?" else "end", 15.sp, 400, if (confirmEnd) Hot else Ink2,
                                Modifier.tap { if (confirmEnd) onEnd() else confirmEnd = true })
                        }
                    }
                }
            }
            if (acp.config.isNotEmpty()) {
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 22.dp, vertical = 2.dp), horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                    for (c in acp.config) {
                        val name = c.options.find { it.id == c.current }?.name ?: c.current
                        Column(Modifier.tap { picking = c }) {
                            T(c.name.lowercase(), 11.sp, 500, Ink3)
                            T(name.substringAfterLast(" / ").lowercase(), 14.sp, 400, Ink, lines = 1)
                        }
                    }
                }
                Spacer(Modifier.height(10.dp))
            }
            Streak(acp.busy || acp.loading || acp.sessionId == null && !acp.exited)
            acp.usage?.let { (used, size) ->
                if (size > 0) Box(Modifier.fillMaxWidth().height(1.dp)) {
                    Box(Modifier.fillMaxWidth((used.toFloat() / size).coerceIn(0f, 1f)).height(1.dp).background(Ink3))
                }
            }
            LazyColumn(Modifier.weight(1f).fillMaxWidth(), list, contentPadding = PaddingValues(horizontal = 22.dp, vertical = 18.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)) {
                if (acp.items.isEmpty()) item { Empty(acp) }
                items(acp.items, key = { it.key }) { item ->
                    Box(Modifier.animateItem(fadeInSpec = tween(260), placementSpec = spring(0.8f, 500f))) {
                        ItemRow(item, acp, onFiles)
                    }
                }
            }
            Composer(bridge, acp, input, { input = it }, files) {
                acp.prompt(input.trim(), files.toList())
                input = ""
                files.clear()
            }
        }
        // option picker: a sheet rising from the bottom
        AnimatedVisibility(picking != null, enter = slideInVertically(spring(0.85f, 420f)) { it } + fadeIn(), exit = slideOutVertically { it } + fadeOut()) {
            val c = shownPick ?: return@AnimatedVisibility
            Column(Modifier.fillMaxSize().background(Paper).padding(horizontal = 24.dp, vertical = 20.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Display(c.name, 44.sp, modifier = Modifier.weight(1f))
                    T("close", 15.sp, 400, Ink2, Modifier.tap { picking = null })
                }
                Spacer(Modifier.height(20.dp))
                // Redline's own models first: that's what this app is for
                val sorted = c.options.sortedBy { if ("peregrine" in it.id || "redline" in it.id) 0 else 1 }
                LazyColumn {
                    items(sorted, key = { it.id }) { o ->
                        Column(Modifier.fillMaxWidth().tap { acp.setConfig(c.id, o.id); picking = null }.padding(vertical = 11.dp)) {
                            T(o.name.lowercase(), 19.sp, if (o.id == c.current) 400 else 300, if (o.id == c.current) Lime else Ink, lines = 2)
                            if (o.kind.isNotEmpty()) T(o.kind, 13.sp, 400, Ink3, lines = 2)
                        }
                    }
                }
            }
        }
    }
}

/** A blank session: the prompt to start, and the folder's earlier sessions to pick one up again. */
@Composable
private fun Empty(acp: AcpSession) {
    LaunchedEffect(acp.sessionId) { if (acp.sessionId != null) acp.listHistory() }
    Column(Modifier.padding(top = 48.dp)) {
        Display(when {
            acp.loading -> "loading"
            acp.sessionId == null -> "warming up"
            else -> "ask anything"
        }, 44.sp, Ink3)
        acp.error?.let { T(it, 14.sp, 400, Hot, Modifier.padding(top = 12.dp)) }
        // ponytail: OpenCode titles a session once it has a message; "New session - <date>" ones are empty
        val past = acp.history.filter { it.id != acp.sessionId && !it.title.startsWith("New session - ") }
        if (past.isNotEmpty() && !acp.loading) {
            Spacer(Modifier.height(40.dp))
            T("or pick up where you left off", 13.sp, 500, Ink2)
            Spacer(Modifier.height(6.dp))
            for (p in past.take(12)) Row(Modifier.fillMaxWidth().tap { acp.load(p.id) }.padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                T(p.title.lowercase(), 18.sp, 300, Ink, Modifier.weight(1f), lines = 1)
                Spacer(Modifier.width(12.dp))
                T(ago(p.updated), 13.sp, 400, Ink3)
            }
        }
    }
}

fun ago(iso: String): String = runCatching {
    val d = Duration.between(Instant.parse(iso), Instant.now())
    when {
        d.toMinutes() < 1 -> "now"
        d.toHours() < 1 -> "${d.toMinutes()}m"
        d.toDays() < 1 -> "${d.toHours()}h"
        d.toDays() < 30 -> "${d.toDays()}d"
        else -> "${d.toDays() / 30}mo"
    }
}.getOrDefault("")

@Composable
private fun ItemRow(item: Item, acp: AcpSession, onFiles: (String) -> Unit) {
    when (item) {
        is UserMsg -> Row {
            Box(Modifier.width(2.dp).height(22.dp).background(Lime))
            Spacer(Modifier.width(12.dp))
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (item.text.isNotBlank()) T(item.text, 17.sp, 400, Ink2, lineHeight = 24.sp)
                if (item.files.isNotEmpty()) Chips(item.files, onOpen = { if (it.path.isNotEmpty()) onFiles(it.path) })
            }
        }
        is AgentText -> if (item.thought) Thought(item, acp.busy && acp.items.lastOrNull() === item) else Prose(item.text)
        is Tool -> ToolRow(item, onFiles)
        is Permission -> Ask(item, acp)
        is Plan -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            T("plan", 12.sp, 500, Ink3)
            for ((text, status) in item.entries) {
                val color = when (status) { "completed" -> Ink3; "in_progress" -> Lime; else -> Ink }
                BasicText(text, style = TextStyle(color, 15.sp, fontFamily = Inter, textDecoration = if (status == "completed") TextDecoration.LineThrough else null))
            }
        }
        is Notice -> T(item.text, 13.sp, 400, Ink3, lineHeight = 18.sp)
    }
}

/** Attached files as small cards: tap opens (or, while composing, removes). */
@Composable
private fun Chips(files: List<Attachment>, busy: Int = 0, removing: Boolean = false, onOpen: (Attachment) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (f in files) Row(Modifier.clip(RoundedCornerShape(10.dp)).background(Well).tap { onOpen(f) }.padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically) {
            T(f.name, 13.sp, 400, Ink, lines = 1)
            if (f.size > 0) { Spacer(Modifier.width(8.dp)); T(sizeText(f.size), 12.sp, 400, Ink3) }
            if (removing) { Spacer(Modifier.width(8.dp)); T("×", 15.sp, 400, Ink2) }
        }
        repeat(busy) {
            Row(Modifier.clip(RoundedCornerShape(10.dp)).background(Well).padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Spin(11.dp)
                Spacer(Modifier.width(8.dp))
                T("sending to the pc", 13.sp, 400, Ink2)
            }
        }
    }
}

@Composable
private fun Thought(item: AgentText, live: Boolean) {
    var open by remember { mutableStateOf(false) }
    Column(Modifier.animateContentSize(spring(0.9f, 400f))) {
        Row(Modifier.tap { open = !open }, verticalAlignment = Alignment.CenterVertically) {
            T(if (live) "thinking" else "thought", 13.sp, 500, if (live) Lime else Ink3)
            if (live) { Spacer(Modifier.width(8.dp)); Spin(10.dp) }
        }
        if (open) Box(Modifier.padding(top = 6.dp)) { Prose(item.text.trim(), 14.sp, Ink2) }
    }
}

@Composable
private fun ToolRow(t: Tool, onFiles: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val files = t.locations + t.diffs.map { it.path }.filter { it !in t.locations }
    Column(Modifier.fillMaxWidth().animateContentSize(spring(0.9f, 400f))) {
        Row(Modifier.tap(enabled = t.diffs.isNotEmpty() || t.output.isNotBlank() || files.isNotEmpty()) { open = !open }, verticalAlignment = Alignment.CenterVertically) {
            T(t.kind.replace('_', ' '), 13.sp, 500, Ink3, Modifier.width(58.dp), lines = 1)
            T(t.title, 15.sp, 400, if (t.status == "failed") Hot else Ink, Modifier.weight(1f), lines = 1)
            Spacer(Modifier.width(10.dp))
            when (t.status) {
                "completed" -> Box(Modifier.size(7.dp).clip(CircleShape).background(Lime))
                "failed" -> T("failed", 12.sp, 500, Hot)
                else -> Spin(12.dp)
            }
        }
        if (open) {
            for (p in files) T("open ${leaf(p)}", 13.sp, 500, Lime, Modifier.padding(top = 8.dp).tap { onFiles(p) })
            for (d in t.diffs) DiffView(d)
            if (t.output.isNotBlank()) Box(Modifier.padding(top = 8.dp)) { Code(t.output.take(20_000), label = "output") }
        }
    }
}

@Composable
private fun DiffView(d: Diff) {
    Column(Modifier.padding(top = 8.dp).fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Well).padding(vertical = 8.dp)) {
        T(leaf(d.path), 12.sp, 500, Ink2, Modifier.padding(horizontal = 12.dp, vertical = 4.dp))
        Column(Modifier.horizontalScroll(rememberScrollState())) {
            for ((c, line) in remember(d) { lineDiff(d.old, d.new).take(400) }) {
                val bg = when (c) { '+' -> Lime.copy(alpha = 0.10f); '-' -> Hot.copy(alpha = 0.12f); else -> Color.Transparent }
                val fg = when (c) { '+' -> Lime; '-' -> Hot; else -> Ink2 }
                T("$c $line", 12.sp, 400, fg, Modifier.background(bg).padding(horizontal = 12.dp), lines = 1, family = Mono)
            }
        }
    }
}

@Composable
private fun Ask(p: Permission, acp: AcpSession) {
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Well).padding(16.dp)) {
        T(if (p.answer == null) "allow this?" else "answered", 12.sp, 500, if (p.answer == null) Lime else Ink3)
        Spacer(Modifier.height(4.dp))
        T(p.title, 17.sp, 400, Ink, lineHeight = 23.sp)
        Spacer(Modifier.height(12.dp))
        if (p.answer == null) {
            Row(horizontalArrangement = Arrangement.spacedBy(22.dp)) {
                for (o in p.options) {
                    val yes = o.kind.startsWith("allow")
                    T(o.name.lowercase(), 17.sp, if (o.kind == "allow_once") 500 else 400, if (yes) Lime else Ink2, Modifier.tap { acp.answer(p, o.id) })
                }
            }
        } else {
            val chosen = p.options.find { it.id == p.answer }
            T((chosen?.name ?: p.answer!!).lowercase(), 15.sp, 400, Ink2)
        }
    }
}

/** Name, size and type of a picked file, as the phone's document provider reports them. */
private fun describe(ctx: Context, uri: Uri): Triple<String, Long, String> {
    var name = uri.lastPathSegment ?: "file"
    var size = 0L
    ctx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
        if (c.moveToFirst()) {
            c.getString(0)?.let { name = it }
            if (!c.isNull(1)) size = c.getLong(1)
        }
    }
    return Triple(name, size, ctx.contentResolver.getType(uri).orEmpty())
}

@Composable
private fun Composer(bridge: Bridge, acp: AcpSession, text: String, onText: (String) -> Unit, files: MutableList<Attachment>, onSend: () -> Unit) {
    val ready = acp.sessionId != null && !acp.exited && !acp.loading
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var uploading by remember { mutableIntStateOf(0) }
    var problem by remember { mutableStateOf<String?>(null) }
    // attachments go to the PC as soon as they're picked, so sending is instant
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        for (u in uris) scope.launch {
            uploading++
            try {
                val (name, size, mime) = describe(ctx, u)
                val path = bridge.upload(acp.cwd, name, ctx.contentResolver.openInputStream(u) ?: throw BridgeError("Can't read $name"))
                files += Attachment(name, path, mime, size)
                problem = null
            } catch (e: Exception) {
                problem = e.message ?: "Upload failed"
            }
            uploading--
        }
    }
    Column {
        // slash commands the harness offered, filtered as you type
        if (text.startsWith("/") && !text.contains(' ')) {
            val q = text.drop(1)
            Column(Modifier.padding(horizontal = 22.dp)) {
                for ((name, desc) in acp.commands.filter { it.first.startsWith(q) }.take(5)) {
                    Row(Modifier.fillMaxWidth().tap { onText("/$name ") }.padding(vertical = 6.dp)) {
                        T("/$name", 15.sp, 500, Lime)
                        Spacer(Modifier.width(10.dp))
                        T(desc, 14.sp, 400, Ink3, lines = 1)
                    }
                }
            }
        }
        AnimatedVisibility(files.isNotEmpty() || uploading > 0 || problem != null) {
            Column(Modifier.padding(start = 22.dp, end = 22.dp, bottom = 10.dp)) {
                Chips(files, uploading, removing = true) { files.remove(it) }
                problem?.let { T(it, 13.sp, 400, Hot, Modifier.padding(top = 6.dp)) }
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(Line))
        Row(Modifier.padding(start = 10.dp, end = 14.dp, top = 12.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(40.dp).tap(enabled = ready) { pick.launch("*/*") }, contentAlignment = Alignment.Center) {
                T("+", 28.sp, 200, Ink2)
            }
            Spacer(Modifier.width(4.dp))
            Box(Modifier.weight(1f)) {
                if (text.isEmpty()) T(if (ready) "ask ${acp.harness.lowercase()}" else "…", 18.sp, 300, Ink3)
                BasicTextField(text, onText, Modifier.fillMaxWidth(), enabled = ready,
                    textStyle = TextStyle(Ink, 18.sp, FontWeight(300), fontFamily = Inter, lineHeight = 25.sp),
                    cursorBrush = SolidColor(Lime), maxLines = 6)
            }
            Spacer(Modifier.width(12.dp))
            AnimatedContent(acp.busy, label = "send") { busy ->
                if (busy) {
                    Box(Modifier.size(44.dp).tap { acp.cancel() }, contentAlignment = Alignment.Center) {
                        Box(Modifier.size(14.dp).clip(RoundedCornerShape(3.dp)).background(Ink))
                    }
                } else {
                    val can = ready && uploading == 0 && (text.isNotBlank() || files.isNotEmpty())
                    Box(Modifier.size(44.dp).clip(CircleShape).background(if (can) Volt else Line).tap(enabled = can, onClick = onSend), contentAlignment = Alignment.Center) {
                        T("→", 22.sp, 400, if (can) Color.Black else Ink3)
                    }
                }
            }
        }
    }
}
