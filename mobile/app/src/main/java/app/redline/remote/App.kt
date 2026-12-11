package app.redline.remote

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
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
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.text.BasicText
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

sealed interface Screen {
    data object Pair : Screen
    data object Home : Screen
    data class Session(val id: String) : Screen
}

@Composable
fun App() {
    val ctx = LocalContext.current
    val prefs = remember { ctx.getSharedPreferences("pair", Context.MODE_PRIVATE) }
    val scope = rememberCoroutineScope()
    var bridge by remember {
        mutableStateOf(prefs.getString("address", null)?.let { Bridge(it, prefs.getString("code", "")!!) })
    }
    var screen by remember { mutableStateOf<Screen>(if (bridge == null) Screen.Pair else Screen.Home) }
    val sessions = remember { mutableStateMapOf<String, AcpSession>() }

    fun open(summary: JSONObject, fresh: Boolean) {
        val b = bridge ?: return
        val id = summary.getString("id")
        sessions.getOrPut(id) {
            AcpSession(b, id, summary.getString("name"), summary.getString("cwd"), if (fresh) 0 else summary.optInt("events"), scope).also { it.start() }
        }
        screen = Screen.Session(id)
    }

    Box(Modifier.fillMaxSize().background(Color.Black).windowInsetsPadding(WindowInsets.safeDrawing)) {
        AnimatedContent(
            screen,
            transitionSpec = {
                val forward = targetState is Screen.Session || initialState is Screen.Pair
                (slideInHorizontally(spring(0.85f, 380f)) { if (forward) it / 3 else -it / 3 } + fadeIn(tween(220))) togetherWith
                    (slideOutHorizontally(spring(0.85f, 380f)) { if (forward) -it / 4 else it / 4 } + fadeOut(tween(160)))
            },
            label = "screen",
        ) { s ->
            when (s) {
                Screen.Pair -> PairScreen(prefs.getString("address", "") ?: "") { b, addr, code ->
                    prefs.edit().putString("address", addr).putString("code", code).apply()
                    bridge = b
                    screen = Screen.Home
                }
                Screen.Home -> HomeScreen(bridge!!, sessions, onOpen = ::open, onUnpair = {
                    sessions.values.forEach { it.close() }
                    sessions.clear()
                    prefs.edit().remove("code").apply()
                    bridge = null
                    screen = Screen.Pair
                })
                is Screen.Session -> sessions[s.id]?.let { acp ->
                    BackHandler { screen = Screen.Home }
                    SessionScreen(bridge!!, acp, onBack = { screen = Screen.Home }, onEnd = {
                        scope.launch { runCatching { bridge!!.stop(acp.agentId) } }
                        acp.close()
                        sessions.remove(acp.agentId)
                        screen = Screen.Home
                    })
                }
            }
        }
    }
}

// ---------- pair ----------

@Composable
fun PairScreen(lastAddress: String, onPaired: (Bridge, String, String) -> Unit) {
    var address by remember { mutableStateOf(lastAddress) }
    var code by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    // the wordmark arrives fast and loose, then tightens up
    val spacing = remember { androidx.compose.animation.core.Animatable(0.6f) }
    LaunchedEffect(Unit) { spacing.animateTo(-0.04f, spring(0.6f, 120f)) }

    Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 28.dp)) {
        Spacer(Modifier.height(64.dp))
        Logo(112.dp, revving = busy)
        Spacer(Modifier.height(20.dp))
        T("redline", 64.sp, 200, spacing = spacing.value.em)
        T("your pc's coding agents, in your pocket.", 17.sp, 300, Ink2)
        Spacer(Modifier.height(56.dp))
        Field("address", address, "192.168.1.51:47820") { address = it; error = null }
        Spacer(Modifier.height(28.dp))
        Field("code", code, "from the bridge on your pc", caps = true) { code = it.uppercase(); error = null }
        Spacer(Modifier.height(40.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            T(if (busy) "connecting" else "connect", 28.sp, 300, if (address.isNotBlank() && code.length >= 6) Lime else Ink3,
                Modifier.tap(enabled = !busy && address.isNotBlank() && code.length >= 6) {
                    busy = true
                    scope.launch {
                        val b = Bridge(address, code)
                        try {
                            b.hello()
                            onPaired(b, address.trim(), code.trim())
                        } catch (e: Exception) {
                            error = e.message ?: "Can't reach the bridge"
                        }
                        busy = false
                    }
                })
            if (busy) { Spacer(Modifier.width(14.dp)); Spin(18.dp) }
        }
        AnimatedVisibility(error != null) {
            T(error.orEmpty(), 14.sp, 400, Hot, Modifier.padding(top = 14.dp))
        }
        Spacer(Modifier.weight(1f))
        Spacer(Modifier.height(48.dp))
        T("on the pc, run  node remote/bridge.mjs  in the Peregrine folder. it prints the address and the code.", 13.sp, 400, Ink3, lineHeight = 19.sp)
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
fun Field(label: String, value: String, hint: String, caps: Boolean = false, onChange: (String) -> Unit) {
    Column {
        T(label, 13.sp, 500, Ink2)
        Spacer(Modifier.height(6.dp))
        Box {
            if (value.isEmpty()) T(hint, 22.sp, 300, Ink3)
            BasicTextField(
                value, onChange, Modifier.fillMaxWidth(), singleLine = true,
                textStyle = TextStyle(Ink, 22.sp, FontWeight(300), fontFamily = Inter),
                cursorBrush = SolidColor(Lime),
                keyboardOptions = KeyboardOptions(capitalization = if (caps) KeyboardCapitalization.Characters else KeyboardCapitalization.None, autoCorrectEnabled = false),
            )
        }
        Spacer(Modifier.height(8.dp))
        Box(Modifier.fillMaxWidth().height(1.dp).background(if (value.isEmpty()) Line else Ink3))
    }
}

// ---------- home ----------

@Composable
fun HomeScreen(bridge: Bridge, sessions: Map<String, AcpSession>, onOpen: (JSONObject, Boolean) -> Unit, onUnpair: () -> Unit) {
    var hello by remember { mutableStateOf<JSONObject?>(null) }
    var agents by remember { mutableStateOf(listOf<JSONObject>()) }
    var engine by remember { mutableStateOf<JSONObject?>(null) }
    var online by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var harness by remember { mutableStateOf("opencode") }
    var other by remember { mutableStateOf("") }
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
            } catch (e: Exception) {
                error = e.message ?: "Can't reach the bridge"
            }
            delay(2000)
        }
    }

    fun start(cwd: String) {
        starting = cwd
        scope.launch {
            try { onOpen(bridge.start(harness, cwd), true) } catch (e: Exception) { error = e.message }
            starting = null
        }
    }

    LazyColumn(Modifier.fillMaxSize().imePadding(), contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 24.dp, vertical = 20.dp)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Logo(30.dp, revving = sessions.values.any { it.busy })
                Spacer(Modifier.width(10.dp))
                T(hello?.optString("host")?.lowercase() ?: "…", 17.sp, 400)
                Spacer(Modifier.weight(1f))
                T("unpair", 14.sp, 400, Ink2, Modifier.tap(onClick = onUnpair))
            }
            AnimatedVisibility(error != null) { T(error.orEmpty(), 14.sp, 400, Hot, Modifier.padding(top = 12.dp)) }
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
                        T(a.getString("cwd").substringAfterLast('\\').substringAfterLast('/').lowercase(), 24.sp, 300, lines = 1)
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
                val hs = hello?.optJSONArray("harnesses")
                for (i in 0 until (hs?.length() ?: 0)) {
                    val h = hs!!.getJSONObject(i)
                    val id = h.getString("id")
                    val on = harness == id
                    T(h.getString("name").lowercase(), 22.sp, if (on) 400 else 300, if (!h.optBoolean("available")) Ink3 else if (on) Lime else Ink2,
                        Modifier.tap(enabled = h.optBoolean("available")) { harness = id })
                }
            }
            Spacer(Modifier.height(18.dp))
        }
        val projects = hello?.optJSONArray("projects")
        items((0 until (projects?.length() ?: 0)).map { projects!!.getString(it) }, key = { "p$it" }) { p ->
            Row(Modifier.fillMaxWidth().animateItem().tap(enabled = starting == null) { start(p) }.padding(vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                T(p.substringAfterLast('\\').substringAfterLast('/').lowercase(), 19.sp, 300, if (starting == p) Lime else Ink, Modifier.weight(1f), lines = 1)
                if (starting == p) Spin(14.dp) else T("→", 17.sp, 300, Ink3)
            }
        }
        item {
            Spacer(Modifier.height(12.dp))
            Row(verticalAlignment = Alignment.Bottom) {
                Box(Modifier.weight(1f)) { Field("another folder on the pc", other, "C:\\Users\\you\\project") { other = it } }
                Spacer(Modifier.width(16.dp))
                T("start", 19.sp, 400, if (other.isNotBlank()) Lime else Ink3, Modifier.padding(bottom = 10.dp).tap(enabled = other.isNotBlank() && starting == null) { start(other.trim()) })
            }
            Spacer(Modifier.height(40.dp))
        }
    }
}

/** The engine's last measured speed, big, counting up to each new value. */
@Composable
fun Speedo(engine: JSONObject?, online: Boolean) {
    val last = engine?.optJSONObject("last_request")
    val tps = last?.optDouble("tokens_per_s")?.takeIf { !it.isNaN() } ?: 0.0
    val shown by animateIntAsState(tps.toInt(), spring(0.8f, 60f), label = "tps")
    val state = engine?.optString("state").orEmpty()
    Row(verticalAlignment = Alignment.Bottom) {
        Display(if (tps > 0) "$shown" else "—", 112.sp, if (tps > 0) Ink else Ink3)
        Spacer(Modifier.width(10.dp))
        T("tok/s", 18.sp, 300, Ink2, Modifier.padding(bottom = 14.dp))
    }
    val model = engine?.optString("model")?.takeIf { it.isNotEmpty() && it != "null" }
    T(when {
        !online -> "redline isn't running on the pc"
        model == null -> "no model loaded · an agent's first message loads one"
        state == "ready" -> "$model · last answer"
        else -> "$model · $state"
    }, 15.sp, 400, Ink2)
}

// ---------- session ----------

@Composable
fun SessionScreen(bridge: Bridge, acp: AcpSession, onBack: () -> Unit, onEnd: () -> Unit) {
    var input by remember { mutableStateOf("") }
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
            if (nearEnd && acp.items.isNotEmpty()) list.animateScrollToItem(acp.items.size - 1, Int.MAX_VALUE / 2)
        }
    }
    BackHandler(picking != null) { picking = null }

    Box(Modifier.fillMaxSize().imePadding()) {
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.padding(start = 12.dp, end = 20.dp, top = 8.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                T("‹", 34.sp, 200, Ink, Modifier.tap(onClick = onBack).padding(horizontal = 10.dp))
                Column(Modifier.weight(1f)) {
                    T(acp.cwd.substringAfterLast('\\').substringAfterLast('/').lowercase(), 22.sp, 300, lines = 1)
                    T(acp.harness.lowercase() + " · " + when {
                        acp.exited -> "stopped"
                        !acp.connected -> "reconnecting"
                        acp.sessionId == null -> "starting"
                        acp.busy -> "working"
                        else -> "ready"
                    }, 13.sp, 400, Ink2)
                }
                AnimatedVisibility(acp.busy && tps > 0, enter = fadeIn(), exit = fadeOut()) {
                    val shown by animateIntAsState(tps.toInt(), label = "tps")
                    Row(verticalAlignment = Alignment.Bottom) {
                        T("$shown", 26.sp, 200, Lime)
                        T(" tok/s", 12.sp, 400, Ink2, Modifier.padding(bottom = 4.dp))
                    }
                }
                Spacer(Modifier.width(14.dp))
                T(if (confirmEnd) "end it?" else "end", 15.sp, 400, if (confirmEnd) Hot else Ink2,
                    Modifier.tap { if (confirmEnd) onEnd() else confirmEnd = true })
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
            Streak(acp.busy || acp.sessionId == null && !acp.exited)
            acp.usage?.let { (used, size) ->
                if (size > 0) Box(Modifier.fillMaxWidth().height(1.dp)) {
                    Box(Modifier.fillMaxWidth((used.toFloat() / size).coerceIn(0f, 1f)).height(1.dp).background(Ink3))
                }
            }
            LazyColumn(Modifier.weight(1f).fillMaxWidth(), list, contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 22.dp, vertical = 18.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)) {
                if (acp.items.isEmpty()) item {
                    Column(Modifier.padding(top = 60.dp)) {
                        Display(if (acp.sessionId == null) "warming up" else "ask anything", 44.sp, Ink3)
                        acp.error?.let { T(it, 14.sp, 400, Hot, Modifier.padding(top = 12.dp)) }
                    }
                }
                items(acp.items, key = { it.key }) { item ->
                    Box(Modifier.animateItem(fadeInSpec = tween(260), placementSpec = spring(0.8f, 500f))) {
                        ItemRow(item, acp)
                    }
                }
            }
            Composer(acp, input, { input = it }) {
                acp.prompt(input.trim())
                input = ""
            }
        }
        // option picker: a black sheet rising from the bottom
        AnimatedVisibility(picking != null, enter = slideInVertically(spring(0.85f, 420f)) { it } + fadeIn(), exit = slideOutVertically { it } + fadeOut()) {
            val c = shownPick ?: return@AnimatedVisibility
            Column(Modifier.fillMaxSize().background(Color.Black).padding(horizontal = 24.dp, vertical = 20.dp)) {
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

@Composable
private fun ItemRow(item: Item, acp: AcpSession) {
    when (item) {
        is UserMsg -> Row {
            Box(Modifier.width(2.dp).height(22.dp).background(Lime))
            Spacer(Modifier.width(12.dp))
            T(item.text, 17.sp, 400, Ink2, lineHeight = 24.sp)
        }
        is AgentText -> if (item.thought) Thought(item, acp.busy && acp.items.lastOrNull() === item) else Prose(item.text)
        is Tool -> ToolRow(item)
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

@Composable
private fun Thought(item: AgentText, live: Boolean) {
    var open by remember { mutableStateOf(false) }
    Column(Modifier.animateContentSize(spring(0.9f, 400f)).tap { open = !open }) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            T(if (live) "thinking" else "thought", 13.sp, 500, if (live) Lime else Ink3)
            if (live) { Spacer(Modifier.width(8.dp)); Spin(10.dp) }
        }
        if (open) T(item.text.trim(), 14.sp, 400, Ink2, Modifier.padding(top = 6.dp), lineHeight = 20.sp)
    }
}

@Composable
private fun ToolRow(t: Tool) {
    var open by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().animateContentSize(spring(0.9f, 400f)).tap(enabled = t.diffs.isNotEmpty() || t.output.isNotBlank()) { open = !open }) {
        Row(verticalAlignment = Alignment.CenterVertically) {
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
            for (d in t.diffs) DiffView(d)
            if (t.output.isNotBlank()) Code(t.output.take(6000))
        }
    }
}

@Composable
private fun DiffView(d: Diff) {
    Column(Modifier.padding(top = 8.dp).fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(Color(0xFF0D0D0D)).padding(vertical = 8.dp)) {
        T(d.path.substringAfterLast('\\').substringAfterLast('/'), 12.sp, 500, Ink2, Modifier.padding(horizontal = 12.dp, vertical = 4.dp))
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
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Color(0xFF0E0E0E)).padding(16.dp)) {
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

@Composable
private fun Composer(acp: AcpSession, text: String, onText: (String) -> Unit, onSend: () -> Unit) {
    val ready = acp.sessionId != null && !acp.exited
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
        Box(Modifier.fillMaxWidth().height(1.dp).background(Line))
        Row(Modifier.padding(start = 22.dp, end = 14.dp, top = 12.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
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
                    val can = ready && text.isNotBlank()
                    Box(Modifier.size(44.dp).clip(CircleShape).background(if (can) Lime else Line).tap(enabled = can, onClick = onSend), contentAlignment = Alignment.Center) {
                        T("→", 22.sp, 400, if (can) Color.Black else Ink3)
                    }
                }
            }
        }
    }
}

// ---------- text ----------

/** Markdown-lite: fenced code as blocks, **bold** and `code` inline. Agents write little else in a chat. */
@Composable
fun Prose(text: String) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        text.split("```").forEachIndexed { i, part ->
            if (i % 2 == 1) Code(part.substringAfter('\n', part).trimEnd())
            else if (part.isNotBlank()) {
                val styled = remember(part) {
                    buildAnnotatedString {
                        val re = Regex("""\*\*(.+?)\*\*|`([^`]+)`""")
                        var at = 0
                        val body = part.trim('\n').replace(Regex("(?m)^#{1,6} "), "")
                        for (m in re.findAll(body)) {
                            append(body.substring(at, m.range.first))
                            if (m.groupValues[1].isNotEmpty()) withStyle(SpanStyle(fontWeight = FontWeight(600))) { append(m.groupValues[1]) }
                            else withStyle(SpanStyle(fontFamily = Mono, fontSize = 14.sp, color = Lime)) { append(m.groupValues[2]) }
                            at = m.range.last + 1
                        }
                        append(body.substring(at))
                    }
                }
                BasicText(styled, style = TextStyle(Ink, 16.sp, fontFamily = Inter, lineHeight = 24.sp))
            }
        }
    }
}

@Composable
fun Code(code: String) {
    Box(Modifier.padding(top = 6.dp).fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(Color(0xFF0D0D0D))
        .horizontalScroll(rememberScrollState()).padding(12.dp)) {
        T(code, 12.sp, 400, Ink2, family = Mono, lineHeight = 17.sp)
    }
}
