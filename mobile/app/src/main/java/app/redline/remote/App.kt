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
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.edit
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import java.time.Duration
import java.time.Instant
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

sealed class Screen(val depth: Int) { // a deeper screen slides in from the right
    data class Intro(val again: Boolean) : Screen(if (again) 4 else 0)
    data object Pair : Screen(1)
    data object Home : Screen(2)
    data object Settings : Screen(3)
    data object New : Screen(3)
    data class Session(val key: String) : Screen(5)
    /** The PC's files from [path]; with [pick] it's the folder picker for a new session. */
    data class Files(val path: String?, val pick: Boolean, val back: Screen) : Screen(if (pick) 4 else 6)
}

/** What the paired PC last said about itself. Home, new session and settings read it; [watch] keeps it fresh. */
class Pc(val bridge: Bridge) {
    var hello by mutableStateOf<JSONObject?>(null)
    var agents by mutableStateOf<List<JSONObject>?>(null) // null until the first answer
    var engine by mutableStateOf<JSONObject?>(null)
    var online by mutableStateOf(true)
    var error by mutableStateOf<String?>(null)
    var fails by mutableIntStateOf(0)
    var route by mutableStateOf("connecting") // how the phone reaches it

    suspend fun watch(onAgents: (List<JSONObject>) -> Unit) {
        var greeted = false
        while (true) {
            var wait = 2000L
            try {
                val now = bridge.agents().objects().reversed()
                onAgents(now)
                agents = now
                val r = bridge.redline()
                online = r.optBoolean("online")
                engine = r.optJSONObject("engine")
                if (!greeted) { hello = bridge.hello(); greeted = true } // each time a screen opens: agents and folders come and go
                route = if (bridge.tailscale) "connected over tailscale" else "connected on this network"
                error = null
                fails = 0
            } catch (e: Exception) {
                currentCoroutineContext().ensureActive()
                fails++
                route = "not connected"
                val refused = (e as? BridgeError)?.status == 401
                error = if (refused) "the pc has a new code. unpair in settings, then pair again." else (e.message ?: "can't reach the pc") + ". trying again."
                wait = if (refused) 30_000 else 4000 // ten wrong codes in a minute lock the phone out
            }
            delay(wait)
        }
    }
}

@Composable
fun App() {
    val ctx = LocalContext.current
    val prefs = remember { ctx.getSharedPreferences("pair", Context.MODE_PRIVATE) }
    val scope = rememberCoroutineScope()

    fun bridgeFor(host: String, addresses: List<String>, code: String) = Bridge(host, addresses, code) {
        prefs.edit { putString("addresses", JSONArray(it).toString()) }
    }
    var pc by remember {
        mutableStateOf(prefs.getString("code", null)?.let { code ->
            // "address" is what 0.1 saved: one address, no host
            val saved = prefs.getString("addresses", null)?.let { JSONArray(it).strings() } ?: listOfNotNull(prefs.getString("address", null))
            if (saved.isEmpty()) null else Pc(bridgeFor(prefs.getString("host", "").orEmpty(), saved, code))
        })
    }
    var screen by remember {
        mutableStateOf(when {
            pc != null -> Screen.Home
            prefs.getBoolean("introduced", false) -> Screen.Pair
            else -> Screen.Intro(again = false)
        })
    }
    val sessions = remember { mutableStateMapOf<String, AcpSession>() }
    var harness by remember { mutableStateOf(prefs.getString("harness", "opencode")!!) }

    // the theme: system bars follow it, and every color cross-fades to it
    val systemDark = LocalConfiguration.current.isNightModeActive
    LaunchedEffect(systemDark, Theme.mode) {
        Theme.systemDark = systemDark
        val clear = android.graphics.Color.TRANSPARENT
        val bars = if (Theme.dark) SystemBarStyle.dark(clear) else SystemBarStyle.light(clear, clear)
        (ctx as? ComponentActivity)?.enableEdgeToEdge(bars, bars)
        animate(Theme.t, if (Theme.dark) 1f else 0f, animationSpec = tween(520)) { v, _ -> Theme.t = v }
    }

    // the service numbers its agents from 1 each time it starts, so the start time is part of who they are
    fun key(a: JSONObject) = a.getString("id") + "@" + a.optLong("started")
    fun attach(a: JSONObject, fresh: Boolean) = sessions.getOrPut(key(a)) { AcpSession(pc!!.bridge, a, fresh, scope).also { it.start() } }
    suspend fun start(harness: String, cwd: String) {
        val a = pc!!.bridge.start(harness, cwd)
        attach(a, true)
        screen = Screen.Session(key(a))
    }
    /** Stops the agent on the PC and forgets it here. */
    fun end(key: String) {
        val acp = sessions.remove(key) ?: return
        acp.close()
        if (!acp.gone) scope.launch { runCatching { pc!!.bridge.stop(acp.agentId) } }
    }

    if (screen.depth in 2..3) LaunchedEffect(pc, screen) {
        (ctx as ComponentActivity).repeatOnLifecycle(Lifecycle.State.STARTED) {
            // listening to every agent is what lets home say which one waits for an answer
            pc?.watch { now -> for (a in now) if (a.isNull("exited")) attach(a, false) }
        }
    }

    Box(Modifier.fillMaxSize().background(Paper)) {
        Wave(on = screen !is Screen.Session && screen !is Screen.Files)
        AnimatedContent(
            screen,
            Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing),
            transitionSpec = {
                val forward = targetState.depth >= initialState.depth
                (slideInHorizontally(spring(0.85f, 380f)) { if (forward) it / 3 else -it / 3 } + fadeIn(tween(220))) togetherWith
                    (slideOutHorizontally(spring(0.85f, 380f)) { if (forward) -it / 4 else it / 4 } + fadeOut(tween(160)))
            },
            label = "screen",
        ) { s ->
            val home = { screen = Screen.Home }
            when (s) {
                is Screen.Intro -> {
                    val leave = { screen = if (pc == null) Screen.Pair else Screen.Settings }
                    BackHandler(s.again, leave)
                    IntroScreen(if (s.again) "done" else "pair") { prefs.edit { putBoolean("introduced", true) }; leave() }
                }
                Screen.Pair -> PairScreen(::bridgeFor, onHelp = { screen = Screen.Intro(again = true) }) { b, code ->
                    prefs.edit {
                        putString("host", b.host).putString("code", code)
                        putString("addresses", JSONArray((listOf(b.address) + b.addresses).distinct()).toString())
                    }
                    pc = Pc(b)
                    home()
                }
                Screen.Home -> pc?.let {
                    HomeScreen(it, { a -> sessions[key(a)] }, onOpen = { a -> attach(a, false); screen = Screen.Session(key(a)) },
                        onNew = { screen = Screen.New }, onSettings = { screen = Screen.Settings })
                }
                Screen.Settings -> pc?.let {
                    BackHandler(onBack = home)
                    SettingsScreen(it, home, onIntro = { screen = Screen.Intro(again = true) }) {
                        sessions.values.forEach { acp -> acp.close() }
                        sessions.clear()
                        prefs.edit { remove("code") }
                        screen = Screen.Pair
                        pc = null
                    }
                }
                Screen.New -> pc?.let {
                    BackHandler(onBack = home)
                    NewScreen(it, harness, { h -> harness = h; prefs.edit { putString("harness", h) } }, onStart = { dir -> start(harness, dir) },
                        onBrowse = { screen = Screen.Files(it.hello?.optString("home"), true, Screen.New) }, onBack = home)
                }
                is Screen.Session -> sessions[s.key]?.let { acp ->
                    BackHandler(onBack = home)
                    SessionScreen(acp, pc!!.bridge, home, onFiles = { path -> screen = Screen.Files(path, false, s) },
                        onAgain = { start(acp.harnessId, acp.cwd); end(s.key) }, onEnd = { home(); end(s.key) })
                }
                is Screen.Files -> pc?.let { FilesScreen(it.bridge, s.path, if (s.pick) harness else null, onBack = { screen = s.back }) { folder -> start(harness, folder) } }
            }
        }
    }
}

// ---------- home ----------

@Composable
private fun HomeScreen(pc: Pc, live: (JSONObject) -> AcpSession?, onOpen: (JSONObject) -> Unit, onNew: () -> Unit, onSettings: () -> Unit) {
    val agents = pc.agents
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.padding(start = 24.dp, end = 24.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Logo(30.dp, revving = pc.fails > 0 || agents.orEmpty().any { live(it)?.busy == true })
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f).padding(end = 14.dp)) {
                T(pc.bridge.host.lowercase().ifEmpty { "your pc" }, 17.sp, 400, lines = 1)
                T(pc.route, 13.sp, 400, if (pc.fails > 0) Hot else Ink2, lines = 1)
            }
            Word("settings", onClick = onSettings)
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(horizontal = 24.dp, vertical = 12.dp)) {
            item {
                AnimatedVisibility(pc.error != null) {
                    Column {
                        T(pc.error.orEmpty(), 14.sp, 400, Hot, lineHeight = 20.sp)
                        if (pc.fails > 2 && !pc.bridge.tailscale) T("away from home? turn on tailscale on this phone.", 14.sp, 400, Ink2, Modifier.padding(top = 4.dp), lineHeight = 20.sp)
                    }
                }
                Spacer(Modifier.height(32.dp))
                Speedo(pc.engine, pc.online && pc.fails == 0)
                Spacer(Modifier.height(44.dp))
            }
            if (agents != null && agents.isEmpty()) item {
                T("no sessions yet", 24.sp, 300)
                Spacer(Modifier.height(8.dp))
                T("start one: pick an agent and a folder on the pc, then say what to do. it keeps working when you put the phone away.", 16.sp, 400, Ink2, lineHeight = 24.sp)
            }
            if (!agents.isNullOrEmpty()) item { T("sessions", 13.sp, 500, Ink2) }
            items(agents.orEmpty(), key = { it.getString("id") + "@" + it.optLong("started") }) { a ->
                val acp = live(a)
                val state = when {
                    !a.isNull("exited") || acp?.exited == true -> "stopped"
                    acp?.waiting == true -> "waiting for you"
                    acp?.busy == true -> "working"
                    else -> "ready"
                }
                Row(Modifier.fillMaxWidth().animateItem().tap { onOpen(a) }.padding(vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f).padding(end = 14.dp)) {
                        T(leaf(a.getString("cwd")).lowercase(), 24.sp, 300, lines = 1)
                        T(a.getString("name").lowercase() + (acp?.title?.let { " · ${it.lowercase()}" } ?: ""), 14.sp, 400, Ink2, lines = 1)
                    }
                    T(state, 14.sp, 500, if (state == "waiting for you") Lime else Ink2)
                    if (state == "working") { Spacer(Modifier.width(8.dp)); Spin(12.dp) }
                }
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(Line))
        Word("new session", 28.sp, Lime, Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 10.dp), 300, onClick = onNew)
    }
}

fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).map { getJSONObject(it) }

/** The engine's last measured speed, big, counting up to each new value; without one, what the engine is doing. */
@Composable
private fun Speedo(engine: JSONObject?, online: Boolean) {
    val model = engine?.optString("model")?.takeIf { it.isNotEmpty() && it != "null" }
    val state = engine?.optString("state").orEmpty()
    // the last speed only means something while that model is still loaded
    val tps = engine?.optJSONObject("last_request")?.optDouble("tokens_per_s")?.takeIf { !it.isNaN() && model != null && state == "ready" && online } ?: 0.0
    val shown by animateIntAsState(tps.toInt(), spring(0.8f, 60f), label = "tps")
    val big = 112.sp / LocalDensity.current.fontScale // as large as fits already
    Row(verticalAlignment = Alignment.Bottom) {
        if (tps > 0) {
            Display("$shown", big)
            Spacer(Modifier.width(10.dp))
            T("tok/s", 18.sp, 300, Ink2, Modifier.padding(bottom = 14.dp))
        } else Display(when {
            engine == null || !online -> "…"
            state == "starting" -> "loading"
            state == "error" -> "failed"
            model != null -> "ready"
            else -> "idle"
        }, big * 0.72f, if (state == "error" && online) Hot else Ink2)
    }
    Spacer(Modifier.height(6.dp))
    T(when {
        engine == null || !online -> "waiting for the pc"
        state == "error" -> "$model didn't load. redline on the pc says why."
        model == null -> "no model loaded. an agent's first message loads one."
        tps > 0 -> "$model, last answer"
        else -> model
    }, 15.sp, 400, Ink2, lineHeight = 21.sp)
}

// ---------- new session ----------

@Composable
private fun NewScreen(pc: Pc, harness: String, onHarness: (String) -> Unit, onStart: suspend (String) -> Unit, onBrowse: () -> Unit, onBack: () -> Unit) {
    var starting by remember { mutableStateOf<String?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val agents = pc.hello?.optJSONArray("harnesses").objects()
    val usable = agents.filter { it.optBoolean("available") }.map { it.getString("id") }
    LaunchedEffect(usable) { if (usable.isNotEmpty() && harness !in usable) onHarness(usable[0]) }
    val name = agents.find { it.getString("id") == harness }?.getString("name")?.lowercase() ?: harness
    val folders = pc.hello?.optJSONArray("recent").strings() + pc.hello?.optJSONArray("projects").strings()

    Column(Modifier.fillMaxSize()) {
        Bar("new session", onBack = onBack)
        (problem ?: pc.error)?.let { T(it, 14.sp, 400, Hot, Modifier.padding(horizontal = 24.dp, vertical = 8.dp), lineHeight = 20.sp) }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(horizontal = 24.dp, vertical = 12.dp)) {
            if (pc.hello == null) {
                if (pc.error == null) item { Spin(18.dp) }
                return@LazyColumn
            }
            item { T("agent", 13.sp, 500, Ink2, Modifier.padding(bottom = 4.dp)) }
            items(agents, key = { "h" + it.getString("id") }) { h ->
                val id = h.getString("id")
                val here = id in usable
                Row(Modifier.fillMaxWidth().semantics { selected = harness == id }.then(if (here) Modifier.tap { onHarness(id) } else Modifier).heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                    T(h.getString("name").lowercase(), 24.sp, 300, if (!here) Ink3 else if (harness == id) Lime else Ink, Modifier.padding(end = 14.dp), lines = 1)
                    if (!here) T("not installed on the pc", 14.sp, 400, Ink2, Modifier.weight(1f))
                }
            }
            if (usable.isEmpty()) {
                item { T("install opencode from redline on the pc, then come back here.", 15.sp, 400, Ink2, lineHeight = 22.sp) }
                return@LazyColumn
            }
            item { T("tap a folder to start $name there", 13.sp, 500, Ink2, Modifier.padding(top = 32.dp, bottom = 4.dp)) }
            items(folders, key = { "p$it" }) { p ->
                Row(Modifier.fillMaxWidth().tap(enabled = starting == null) {
                    starting = p
                    problem = null
                    scope.launch {
                        try { onStart(p) } catch (e: Exception) { problem = e.message }
                        starting = null
                    }
                }.heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        T(leaf(p).lowercase(), 20.sp, 300, lines = 1)
                        BasicText(pc.bridge.short(p), style = TextStyle(Ink2, 12.sp, fontFamily = Inter), maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
                    }
                    if (starting == p) Spin(14.dp)
                }
            }
        }
        if (usable.isNotEmpty()) {
            Box(Modifier.fillMaxWidth().height(1.dp).background(Line))
            Word("another folder, or a new one", 20.sp, Ink, Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp), 300, onClick = onBrowse)
        }
    }
}

// ---------- settings ----------

@Composable
private fun SettingsScreen(pc: Pc, onBack: () -> Unit, onIntro: () -> Unit, onUnpair: () -> Unit) {
    val ctx = LocalContext.current
    var sure by remember { mutableStateOf(false) }
    val scroll = rememberScrollState()
    LaunchedEffect(sure) { if (sure) { delay(60); scroll.animateScrollTo(scroll.maxValue) } } // the question opens at the bottom edge
    Column(Modifier.fillMaxSize()) {
        Bar("settings", onBack = onBack)
        Column(Modifier.weight(1f).verticalScroll(scroll).padding(horizontal = 24.dp, vertical = 12.dp)) {
            T("theme", 13.sp, 500, Ink2)
            Row(horizontalArrangement = Arrangement.spacedBy(28.dp)) {
                for (m in listOf("auto", "light", "dark")) Word(m, 24.sp, if (Theme.mode == m) Lime else Ink, Modifier.semantics { selected = Theme.mode == m }, 300) {
                    Theme.mode = m
                    ctx.getSharedPreferences("pair", Context.MODE_PRIVATE).edit { putString("theme", m) }
                }
            }
            T("auto follows the phone.", 14.sp, 400, Ink2)
            Spacer(Modifier.height(36.dp))
            T("this pc", 13.sp, 500, Ink2)
            T(pc.bridge.host.lowercase().ifEmpty { "your pc" }, 24.sp, 300, modifier = Modifier.padding(vertical = 8.dp), lines = 1)
            T(pc.route, 15.sp, 400, if (pc.fails > 0) Hot else Ink2)
            Spacer(Modifier.height(6.dp))
            for (a in pc.bridge.addresses) T(a.removeSuffix(":${Bridge.PORT}"), 14.sp, 400, if (a == pc.bridge.address && pc.fails == 0) Ink else Ink2, lineHeight = 22.sp, lines = 1)
            Spacer(Modifier.height(36.dp))
            T("app", 13.sp, 500, Ink2)
            Word("show the introduction again", 20.sp, Ink, weight = 300, onClick = onIntro)
            T("version " + remember { ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName }, 15.sp, 400, Ink2)
            Spacer(Modifier.height(56.dp))
            if (!sure) Word("unpair this pc", 18.sp) { sure = true }
            else {
                T("unpair ${pc.bridge.host.lowercase()}?", 20.sp, 300)
                T("pairing again takes the code from the pc. running sessions carry on there.", 15.sp, 400, Ink2, Modifier.padding(top = 6.dp), lineHeight = 22.sp)
                Row(horizontalArrangement = Arrangement.spacedBy(32.dp)) {
                    Word("keep it", 20.sp, Ink) { sure = false }
                    Word("unpair", 20.sp, Hot, onClick = onUnpair)
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

// ---------- session ----------

@Composable
private fun SessionScreen(acp: AcpSession, bridge: Bridge, onBack: () -> Unit, onFiles: (String) -> Unit, onAgain: suspend () -> Unit, onEnd: () -> Unit) {
    var sheet by remember { mutableStateOf<String?>(null) } // "more", or the id of the option being picked
    var shownSheet by remember { mutableStateOf<String?>(null) } // stays drawn while the sheet slides away
    if (sheet != null) shownSheet = sheet
    var engine by remember { mutableStateOf<JSONObject?>(null) }
    val list = acp.list

    // what the engine is doing while the agent works
    LaunchedEffect(acp.busy) {
        while (acp.busy) {
            runCatching { engine = bridge.redline().optJSONObject("engine") }
            delay(1500)
        }
        engine = null
    }
    // follow the conversation down until a finger moves it; back at the end, follow again
    LaunchedEffect(acp) { list.interactionSource.interactions.collect { if (it is DragInteraction.Start) acp.follow = false } }
    LaunchedEffect(acp) { snapshotFlow { !list.isScrollInProgress && !list.canScrollForward }.collect { if (it) acp.follow = true } }
    LaunchedEffect(acp) {
        var opened = false
        snapshotFlow { listOf(acp.items.size, (acp.items.lastOrNull() as? AgentText)?.text?.length, acp.follow, list.layoutInfo.viewportSize.height) }.collect {
            val n = acp.items.size
            if (n == 0 || !acp.follow) return@collect
            try {
                if (opened) list.animateScrollToItem(n - 1, Int.MAX_VALUE / 2) else list.scrollToItem(n - 1, Int.MAX_VALUE / 2)
            } catch (_: CancellationException) {
                currentCoroutineContext().ensureActive() // a touch took the scroll over: that cancels the scroll, not the following
            }
            opened = true
        }
    }
    BackHandler(sheet != null) { sheet = null }

    Box(Modifier.fillMaxSize().imePadding()) {
        Column(Modifier.fillMaxSize()) {
            Bar(acp.title?.lowercase() ?: leaf(acp.cwd).lowercase(), buildAnnotatedString {
                append(when {
                    acp.exited -> "stopped"
                    !acp.connected -> "reconnecting"
                    acp.loading -> "loading"
                    acp.sessionId == null -> "starting"
                    acp.waiting -> "waiting for you"
                    acp.busy && engine?.optString("state") == "starting" -> "loading the model"
                    acp.busy -> "working"
                    else -> "ready"
                })
                val tps = engine?.optJSONObject("last_request")?.optDouble("tokens_per_s") ?: 0.0
                val ours = acp.model?.let { redlines(it.current) } ?: true // an online model's speed isn't the engine's
                if (acp.busy && !acp.waiting && ours && tps >= 1) withStyle(SpanStyle(color = Lime)) { append(" · ${tps.toInt()} tok/s") }
                append(" · " + acp.harness.lowercase())
                if (acp.title != null) append(" · " + leaf(acp.cwd).lowercase())
            }, onBack) { Word("more") { sheet = "more" } }
            if (acp.config.isNotEmpty()) {
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 24.dp), horizontalArrangement = Arrangement.spacedBy(26.dp)) {
                    for (c in acp.config) {
                        val name = c.options.find { it.id == c.current }?.name ?: c.current
                        Column(Modifier.tap { sheet = c.id }.heightIn(min = 48.dp), verticalArrangement = Arrangement.Center) {
                            T(c.name.lowercase().removePrefix("session "), 12.sp, 400, Ink2, lines = 1)
                            T(name.substringAfterLast(" / ").substringAfterLast('/').lowercase(), 15.sp, 400, Ink, lines = 1)
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
            }
            Streak(!acp.exited && (acp.busy || acp.loading || acp.sending || acp.sessionId == null && acp.error == null))
            acp.usage?.let { (used, size) ->
                if (size > 0) Box(Modifier.fillMaxWidth().height(1.dp)) {
                    Box(Modifier.fillMaxWidth((used.toFloat() / size).coerceIn(0f, 1f)).height(1.dp).background(Ink3))
                }
            }
            LazyColumn(Modifier.weight(1f).fillMaxWidth(), list, contentPadding = PaddingValues(horizontal = 22.dp, vertical = 18.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)) {
                if (acp.items.isEmpty()) item { Empty(acp) { sheet = it } }
                items(acp.items, key = { it.key }) { item ->
                    Box(Modifier.animateItem(fadeInSpec = tween(260), placementSpec = spring(0.8f, 500f))) {
                        ItemRow(item, acp, onFiles)
                    }
                }
            }
            if (acp.exited) Stopped(acp, onAgain) else Composer(bridge, acp)
        }
        // a sheet rising from the bottom: what else there is to do, or the choices for one option
        AnimatedVisibility(sheet != null, enter = slideInVertically(spring(0.85f, 420f)) { it } + fadeIn(), exit = slideOutVertically { it } + fadeOut()) {
            val c = acp.config.find { it.id == shownSheet }
            Column(Modifier.fillMaxSize().background(Paper).padding(horizontal = 24.dp, vertical = 8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Display(c?.name?.lowercase()?.removePrefix("session ") ?: "more", 44.sp, modifier = Modifier.weight(1f))
                    Word("close") { sheet = null }
                }
                Spacer(Modifier.height(16.dp))
                if (c == null) More(acp, onFiles = { onFiles(acp.cwd) }, onNew = { acp.newSession(); sheet = null }, onEnd = onEnd)
                else LazyColumn {
                    // Redline's own models first: that's what this app is for
                    items(c.options.sortedBy { !redlines(it.id) }, key = { it.id }) { o ->
                        Column(Modifier.fillMaxWidth().semantics { selected = o.id == c.current }.tap { acp.setConfig(c.id, o.id); sheet = null }.heightIn(min = 52.dp).padding(vertical = 8.dp),
                            verticalArrangement = Arrangement.Center) {
                            T(o.name.lowercase(), 20.sp, 300, if (o.id == c.current) Lime else Ink, lines = 2)
                            if (o.kind.isNotEmpty()) T(o.kind, 14.sp, 400, Ink2, lines = 2)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun More(acp: AcpSession, onFiles: () -> Unit, onNew: () -> Unit, onEnd: () -> Unit) {
    var sure by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        Word("files", 28.sp, Ink, Modifier.fillMaxWidth(), 300, onClick = onFiles)
        T("browse ${leaf(acp.cwd).lowercase()}, or save a file to the phone.", 15.sp, 400, Ink2, lineHeight = 21.sp)
        Spacer(Modifier.height(28.dp))
        Word("new chat", 28.sp, Ink, Modifier.fillMaxWidth(), 300, enabled = acp.sessionId != null && !acp.busy && !acp.exited, onClick = onNew)
        T(if (acp.busy) "${acp.harness.lowercase()} is working. stop it first." else "same agent, same folder. earlier chats are listed there too.", 15.sp, 400, Ink2, lineHeight = 21.sp)
        Spacer(Modifier.height(72.dp))
        if (!sure) Word("end session", 20.sp) { sure = true }
        else {
            T("end this session?", 20.sp, 300)
            T("${acp.harness.lowercase()} stops on the pc. the chat stays in its history.", 15.sp, 400, Ink2, Modifier.padding(top = 6.dp), lineHeight = 21.sp)
            Row(horizontalArrangement = Arrangement.spacedBy(32.dp)) {
                Word("keep it", 20.sp, Ink) { sure = false }
                Word("end", 20.sp, Hot, onClick = onEnd)
            }
        }
    }
}

/** Takes the composer's place once the agent is gone. */
@Composable
private fun Stopped(acp: AcpSession, onAgain: suspend () -> Unit) {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    Box(Modifier.fillMaxWidth().height(1.dp).background(Line))
    Column(Modifier.padding(horizontal = 24.dp, vertical = 10.dp)) {
        problem?.let { T(it, 13.sp, 400, Hot) }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Word("start ${acp.harness.lowercase()} again", 22.sp, Lime, weight = 300, enabled = !busy) {
                busy = true
                scope.launch {
                    try { onAgain() } catch (e: Exception) { problem = e.message }
                    busy = false
                }
            }
            if (busy) { Spacer(Modifier.width(12.dp)); Spin(14.dp) }
        }
    }
}

/** A blank session: the prompt to start, and the folder's earlier sessions to pick one up again. */
@Composable
private fun Empty(acp: AcpSession, onPick: (String) -> Unit) {
    LaunchedEffect(acp.sessionId) { if (acp.sessionId != null) acp.listHistory() }
    Column(Modifier.padding(top = 48.dp)) {
        Display(when {
            acp.loading -> "loading"
            acp.sessionId == null -> "warming up"
            else -> "ask anything"
        }, 44.sp, Ink3)
        // an agent starts with its own default model, often an online one
        val model = acp.model
        if (model != null && !redlines(model.current) && model.options.any { redlines(it.id) }) {
            T("this model isn't one of redline's.", 15.sp, 400, Ink2, Modifier.padding(top = 14.dp))
            Word("use a model on your pc", 18.sp, Lime) { onPick(model.id) }
        }
        // ponytail: OpenCode titles a session once it has a message; "New session - <date>" ones are empty
        val past = acp.history.filter { it.id != acp.sessionId && !it.title.startsWith("New session - ") }
        if (past.isNotEmpty() && !acp.loading) {
            Spacer(Modifier.height(40.dp))
            T("earlier chats here", 13.sp, 500, Ink2)
            Spacer(Modifier.height(6.dp))
            for (p in past.take(12)) Row(Modifier.fillMaxWidth().tap { acp.load(p.id) }.heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                T(p.title.lowercase(), 18.sp, 300, Ink, Modifier.weight(1f), lines = 1)
                Spacer(Modifier.width(12.dp))
                T(ago(p.updated), 13.sp, 400, Ink2)
            }
        }
    }
}

/** A model id of Redline's provider: "peregrine/..." in OpenCode, "redline/..." in others. */
private fun redlines(id: String) = "peregrine" in id || "redline" in id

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
        is Tool -> ToolRow(item, acp.cwd, onFiles)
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
        for (f in files) Row(Modifier.clip(RoundedCornerShape(10.dp)).background(Well).tap(label = if (removing) "remove ${f.name}" else "open ${f.name}") { onOpen(f) }.heightIn(min = 44.dp).padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically) {
            T(f.name, 13.sp, 400, Ink, lines = 1)
            if (f.size > 0) { Spacer(Modifier.width(8.dp)); T(sizeText(f.size), 12.sp, 400, Ink2) }
            if (removing) { Spacer(Modifier.width(8.dp)); T("×", 17.sp, 400, Ink2) }
        }
        repeat(busy) {
            Row(Modifier.clip(RoundedCornerShape(10.dp)).background(Well).heightIn(min = 44.dp).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Spin(11.dp)
                Spacer(Modifier.width(8.dp))
                T("sending to the pc", 13.sp, 400, Ink2)
            }
        }
    }
}

@Composable
private fun Thought(item: AgentText, live: Boolean) {
    var open by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.animateContentSize(spring(0.9f, 400f))) {
        Row(Modifier.tap { open = !open }.heightIn(min = 32.dp), verticalAlignment = Alignment.CenterVertically) {
            T(if (live) "thinking" else "thought", 13.sp, 500, if (live) Lime else Ink2)
            if (live) { Spacer(Modifier.width(8.dp)); Spin(10.dp) }
        }
        if (open) Box(Modifier.padding(top = 6.dp)) { Prose(item.text.trim(), 14.sp, Ink2) }
    }
}

@Composable
private fun ToolRow(t: Tool, cwd: String, onFiles: (String) -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    val files = (t.locations + t.diffs.map { it.path }).distinct() - cwd
    Column(Modifier.fillMaxWidth().animateContentSize(spring(0.9f, 400f))) {
        Row(Modifier.tap(enabled = t.diffs.isNotEmpty() || t.output.isNotBlank() || files.isNotEmpty()) { open = !open }.heightIn(min = 32.dp), verticalAlignment = Alignment.CenterVertically) {
            T(if (t.kind == "execute") "run" else t.kind.replace('_', ' '), 13.sp, 500, Ink2, Modifier.widthIn(min = with(LocalDensity.current) { 56.sp.toDp() }).padding(end = 8.dp), lines = 1)
            T(t.label.removePrefix("cd \"$cwd\" && ").replace(cwd, "."), 15.sp, 400, if (t.status == "failed") Hot else Ink, Modifier.weight(1f), lines = if (open) 20 else 1)
            Spacer(Modifier.width(10.dp))
            when (t.status) {
                "completed" -> Box(Modifier.size(7.dp).clip(CircleShape).background(Lime))
                "failed" -> T("failed", 12.sp, 500, Hot)
                else -> Spin(12.dp)
            }
        }
        if (open) {
            for (p in files) Word("open ${leaf(p)}", 14.sp, Lime) { onFiles(p) }
            for (d in t.diffs) DiffView(d)
            if (t.output.isNotBlank() && (t.diffs.isEmpty() || t.status == "failed")) Box(Modifier.padding(top = 8.dp)) { Code(t.output.take(20_000), "output") }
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
    val answer = p.answer
    if (answer != null) return T("${p.options.find { it.id == answer }?.name?.lowercase() ?: answer}: ${p.title}", 13.sp, 400, Ink2, lines = 2)
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Well).padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 8.dp)) {
        T("allow this?", 13.sp, 500, Lime)
        Spacer(Modifier.height(4.dp))
        T(p.title, 17.sp, 400, Ink, lineHeight = 23.sp)
        for (d in p.diffs) DiffView(d)
        Spacer(Modifier.height(4.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(26.dp)) {
            for (o in p.options) Word(o.name.lowercase(), 18.sp, if (o.kind == "allow_once") Lime else Ink) { acp.answer(p, o.id) }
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
private fun Composer(bridge: Bridge, acp: AcpSession) {
    val ready = acp.sessionId != null && !acp.loading
    val text = acp.draft
    val files = acp.attached
    val ctx = LocalContext.current
    val focus = LocalFocusManager.current // sending puts the keyboard away: what matters next is the answer
    // attachments go to the PC as soon as they're picked, so sending is instant
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        for (u in uris) (ctx as ComponentActivity).lifecycleScope.launch { // not this screen's: you may look at the files meanwhile
            acp.uploading++
            try {
                val (name, size, mime) = describe(ctx, u)
                val path = bridge.upload(acp.cwd, name, ctx.contentResolver.openInputStream(u) ?: throw BridgeError("Can't read $name"))
                files += Attachment(name, path, mime, size)
                acp.error = null
            } catch (e: Exception) {
                acp.error = e.message ?: "the upload failed"
            }
            acp.uploading--
        }
    }
    Column {
        // slash commands the harness offered, filtered as you type
        if (text.startsWith("/") && !text.contains(' ')) {
            val q = text.drop(1)
            Column(Modifier.padding(horizontal = 22.dp)) {
                for ((name, desc) in acp.commands.filter { it.first.startsWith(q) }.take(5)) {
                    Row(Modifier.fillMaxWidth().tap { acp.draft = "/$name " }.heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
                        T("/$name", 15.sp, 500, Lime)
                        Spacer(Modifier.width(10.dp))
                        T(desc, 14.sp, 400, Ink2, lines = 1)
                    }
                }
            }
        }
        AnimatedVisibility(files.isNotEmpty() || acp.uploading > 0 || acp.error != null) {
            Column(Modifier.padding(start = 22.dp, end = 22.dp, bottom = 10.dp)) {
                Chips(files, acp.uploading, removing = true) { files.remove(it) }
                acp.error?.let { T(it, 13.sp, 400, Hot, Modifier.padding(top = 6.dp)) }
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(Line))
        Row(Modifier.padding(start = 10.dp, end = 14.dp, top = 12.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(48.dp).tap(enabled = ready, label = "attach a file") { pick.launch("*/*") }, contentAlignment = Alignment.Center) {
                T("+", 28.sp, 200, Ink2)
            }
            Spacer(Modifier.width(4.dp))
            Box(Modifier.weight(1f)) {
                if (text.isEmpty()) T(if (ready) "ask ${acp.harness.lowercase()}" else "getting ready", 18.sp, 300, Ink3)
                BasicTextField(text, { acp.draft = it }, Modifier.fillMaxWidth(), enabled = ready,
                    textStyle = TextStyle(Ink, 18.sp, FontWeight(300), fontFamily = Inter, lineHeight = 25.sp),
                    cursorBrush = SolidColor(Lime), maxLines = 6)
            }
            Spacer(Modifier.width(12.dp))
            AnimatedContent(acp.busy, label = "send") { busy ->
                if (busy) {
                    Box(Modifier.size(48.dp).tap(label = "stop") { acp.cancel() }, contentAlignment = Alignment.Center) {
                        Box(Modifier.size(14.dp).clip(RoundedCornerShape(3.dp)).background(Ink))
                    }
                } else {
                    val can = ready && acp.uploading == 0 && !acp.sending && (text.isNotBlank() || files.isNotEmpty())
                    Box(Modifier.size(48.dp).clip(CircleShape).background(if (can) Volt else Line).tap(enabled = can, label = "send") { focus.clearFocus(); acp.prompt() }, contentAlignment = Alignment.Center) {
                        T("→", 22.sp, 400, if (can) Color.Black else Ink3)
                    }
                }
            }
        }
    }
}
