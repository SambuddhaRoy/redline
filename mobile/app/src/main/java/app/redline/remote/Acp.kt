package app.redline.remote

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

// One row of the transcript. Rows that stream (text, tools) hold Compose state so they update in place.
sealed class Item(val key: String)
class UserMsg(key: String, val mid: String = "") : Item(key) {
    var text by mutableStateOf("")
    var files by mutableStateOf(listOf<Attachment>())
}
class AgentText(key: String, val thought: Boolean, val mid: String = "") : Item(key) { var text by mutableStateOf("") }
class Tool(key: String) : Item(key) {
    var title by mutableStateOf("")
    var locations by mutableStateOf(listOf<String>()) // files the tool touched
    var kind by mutableStateOf("other")
    var status by mutableStateOf("pending")
    var output by mutableStateOf("")
    var diffs by mutableStateOf(listOf<Diff>())
}
class Diff(val path: String, val old: String, val new: String)
class Permission(key: String, val rpcId: Any, val title: String, val options: List<Choice>) : Item(key) {
    var answer by mutableStateOf<String?>(null)
}
class Choice(val id: String, val name: String, val kind: String)
class Plan(key: String) : Item(key) { var entries by mutableStateOf(listOf<Pair<String, String>>()) }
class Notice(key: String, val text: String) : Item(key)

/** A file sent with a prompt: it already sits on the PC at [path] (the bridge's upload folder). */
class Attachment(val name: String, val path: String, val mime: String = "", val size: Long = 0)
/** A past session the harness can reopen. */
class Past(val id: String, val title: String, val updated: String)

class ConfigOption(val id: String, val name: String, val category: String, val current: String, val options: List<Choice>)

/**
 * Agent Client Protocol client for one harness process behind the bridge.
 * Everything, including what this phone sent, comes back through the bridge's log, so the transcript is rebuilt
 * the same way live and on reconnect. Only events past [replayEnd] may trigger sends: older ones already happened.
 */
class AcpSession(private val bridge: Bridge, val agentId: String, val harness: String, val cwd: String, private val replayEnd: Int, private val scope: CoroutineScope) {
    val items = mutableStateListOf<Item>()
    var sessionId by mutableStateOf<String?>(null)
    var busy by mutableStateOf(false)
    var config by mutableStateOf(listOf<ConfigOption>())
    var commands by mutableStateOf(listOf<Pair<String, String>>())
    var usage by mutableStateOf<Pair<Long, Long>?>(null) // context used, window
    var title by mutableStateOf<String?>(null)
    var exited by mutableStateOf(false)
    var error by mutableStateOf<String?>(null)
    var connected by mutableStateOf(false)
    var history by mutableStateOf(listOf<Past>()) // earlier sessions in this folder, when the harness can list them
    var loading by mutableStateOf(false)
    private var canList = false
    private var canLoad = false

    private var nextId = 1
    private var lastN = -1
    private var initialized = false
    private val pending = HashMap<String, JSONObject>() // request id -> the request, for requests from this side
    private fun waiting(method: String) = pending.values.any { it.optString("method") == method }
    private var job: Job? = null
    private var counter = 0

    fun start() {
        job = scope.launch {
            if (replayEnd == 0) catchUp()
            while (isActive && !exited) {
                try {
                    bridge.events(agentId, lastN + 1).collect { e ->
                        connected = true
                        handle(e)
                        if (e.getInt("n") == replayEnd - 1) catchUp()
                    }
                } catch (e: Exception) {
                    if (!isActive) break
                    android.util.Log.w("redline", "events for $agentId dropped", e)
                    bridge.reach() // the PC may have moved: home wifi to Tailscale, a new DHCP lease
                }
                connected = false
                if (!exited) delay(1500) // dropped (screen off, wifi change): pick up where the log left off
            }
        }
    }

    fun close() { job?.cancel() }

    // ---------- sending ----------
    private fun request(method: String, params: JSONObject) {
        val msg = JSONObject().put("jsonrpc", "2.0").put("id", nextId++).put("method", method).put("params", params)
        post(msg)
    }
    private fun post(msg: JSONObject) = scope.launch {
        try { bridge.send(agentId, msg) } catch (e: Exception) { error = e.message }
    }

    /** Opens the session once the replay shows none was opened (a phone can drop between the two steps). */
    private fun catchUp() {
        if (exited) return
        if (!initialized && !waiting("initialize")) {
            request("initialize", JSONObject().put("protocolVersion", 1).put("clientCapabilities", JSONObject())
                .put("clientInfo", JSONObject().put("name", "redline-remote").put("version", "0.1.0")))
        } else if (initialized && sessionId == null && !waiting("session/new") && !waiting("session/load")) {
            request("session/new", JSONObject().put("cwd", cwd).put("mcpServers", JSONArray()))
        }
    }

    fun prompt(text: String, files: List<Attachment> = emptyList()) {
        val sid = sessionId ?: return
        val blocks = JSONArray()
        if (text.isNotBlank()) blocks.put(JSONObject().put("type", "text").put("text", text))
        // resource_link is the one file block every ACP agent must accept; the agent reads the file itself
        for (f in files) blocks.put(JSONObject().put("type", "resource_link").put("name", f.name).put("uri", fileUri(f.path))
            .put("mimeType", f.mime.ifEmpty { null }).put("size", f.size))
        request("session/prompt", JSONObject().put("sessionId", sid).put("prompt", blocks))
    }

    /** A fresh conversation in the same harness process and folder. */
    fun newSession() {
        if (busy || loading) return
        request("session/new", JSONObject().put("cwd", cwd).put("mcpServers", JSONArray()))
    }

    /** Reopens an earlier session; the harness replays it as updates. */
    fun load(id: String) {
        if (!canLoad || busy || loading) return
        request("session/load", JSONObject().put("sessionId", id).put("cwd", cwd).put("mcpServers", JSONArray()))
    }

    fun listHistory() {
        if (canList && initialized && !waiting("session/list")) request("session/list", JSONObject().put("cwd", cwd))
    }

    fun cancel() {
        val sid = sessionId ?: return
        // waiting permission prompts must be answered "cancelled" before the agent stops the turn
        items.filterIsInstance<Permission>().filter { it.answer == null }.forEach { respond(it.rpcId, cancelled()) }
        post(JSONObject().put("jsonrpc", "2.0").put("method", "session/cancel").put("params", JSONObject().put("sessionId", sid)))
    }

    fun answer(p: Permission, optionId: String) =
        respond(p.rpcId, JSONObject().put("outcome", JSONObject().put("outcome", "selected").put("optionId", optionId)))

    fun setConfig(id: String, value: String) {
        val sid = sessionId ?: return
        request("session/set_config_option", JSONObject().put("sessionId", sid).put("configId", id).put("value", value))
    }

    private fun cancelled() = JSONObject().put("outcome", JSONObject().put("outcome", "cancelled"))
    private fun respond(id: Any, result: JSONObject) = post(JSONObject().put("jsonrpc", "2.0").put("id", id).put("result", result))

    // ---------- receiving ----------
    private fun handle(e: JSONObject) {
        val n = e.getInt("n")
        if (n <= lastN) return
        lastN = n
        val live = n >= replayEnd
        val msg = e.getJSONObject("msg")
        when (e.getString("dir")) {
            "in" -> fromPhone(msg)
            "out" -> fromAgent(msg, live)
            "bridge" -> if (msg.optString("event") == "exit") {
                exited = true
                busy = false
                val why = msg.optJSONArray("stderr")?.let { a -> (0 until a.length()).joinToString("\n") { a.getString(it) } }.orEmpty()
                add(Notice("exit$n", "$harness stopped" + if (why.isNotBlank()) "\n$why" else ""))
            }
        }
    }

    private fun fromPhone(msg: JSONObject) {
        val id = msg.opt("id")
        val method = msg.optString("method")
        if (method.isNotEmpty()) {
            if (id != null) {
                pending[id.toString()] = msg
                (id as? Int)?.let { nextId = maxOf(nextId, it + 1) }
            }
            when (method) {
                "session/prompt" -> {
                    val blocks = msg.getJSONObject("params").getJSONArray("prompt")
                    val m = UserMsg("u$id")
                    for (i in 0 until blocks.length()) userBlock(m, blocks.getJSONObject(i))
                    add(m)
                    busy = true
                }
                "session/new", "session/load" -> {
                    items.clear()
                    busy = false
                    loading = method == "session/load"
                }
            }
        } else if (id != null) { // our answer to a permission request
            val chosen = msg.optJSONObject("result")?.optJSONObject("outcome")
            items.filterIsInstance<Permission>().find { it.rpcId.toString() == id.toString() }?.answer =
                chosen?.optString("optionId")?.ifEmpty { null } ?: "cancelled"
        }
    }

    private fun userBlock(m: UserMsg, b: JSONObject) {
        when (b.optString("type")) {
            "text" -> m.text += b.optString("text")
            "resource_link" -> m.files += Attachment(b.optString("name"), pathOf(b.optString("uri")), b.optString("mimeType"), b.optLong("size"))
            "resource" -> b.optJSONObject("resource")?.optString("uri")?.let { u -> m.files += Attachment(u.substringAfterLast('/'), pathOf(u)) }
            "image" -> m.files += Attachment("image", "")
        }
    }

    private fun fromAgent(msg: JSONObject, live: Boolean) {
        val method = msg.optString("method")
        if (method.isNotEmpty()) {
            val params = msg.optJSONObject("params") ?: JSONObject()
            when (method) {
                "session/update" -> update(params.getJSONObject("update"))
                "session/request_permission" -> {
                    val call = params.optJSONObject("toolCall") ?: JSONObject()
                    val title = call.optString("title").ifEmpty { items.filterIsInstance<Tool>().find { it.key == call.optString("toolCallId") }?.title ?: "a tool" }
                    val opts = params.optJSONArray("options") ?: JSONArray()
                    add(Permission("p${msg.opt("id")}", msg.opt("id")!!, title, (0 until opts.length()).map {
                        val o = opts.getJSONObject(it); Choice(o.getString("optionId"), o.optString("name"), o.optString("kind"))
                    }))
                }
                else -> if (live && msg.has("id")) { // fs/terminal requests: not offered in our capabilities
                    post(JSONObject().put("jsonrpc", "2.0").put("id", msg.get("id"))
                        .put("error", JSONObject().put("code", -32601).put("message", "Not supported by redline remote")))
                }
            }
            return
        }
        val id = msg.opt("id")?.toString() ?: return
        val req = pending.remove(id)
        val sent = req?.optString("method")
        val err = msg.optJSONObject("error")
        if (err != null) {
            if (sent == "session/prompt") busy = false
            if (sent == "session/load") loading = false
            if (sent == "session/list") { canList = false; return } // listing is a nicety: say nothing
            add(Notice("e$id", err.optString("message", "error")))
            if (sent == "initialize" || sent == "session/new") error = err.optString("message")
            return
        }
        val result = msg.optJSONObject("result") ?: JSONObject()
        when (sent) {
            "initialize" -> {
                initialized = true
                val caps = result.optJSONObject("agentCapabilities") ?: JSONObject()
                canLoad = caps.optBoolean("loadSession")
                canList = caps.optJSONObject("sessionCapabilities")?.has("list") == true
                if (live) catchUp()
            }
            "session/new" -> { sessionId = result.optString("sessionId"); configFrom(result); if (live) listHistory() }
            "session/load" -> {
                sessionId = req?.optJSONObject("params")?.optString("sessionId")
                loading = false
                configFrom(result)
            }
            "session/list" -> {
                val a = result.optJSONArray("sessions") ?: JSONArray()
                history = (0 until a.length()).map { a.getJSONObject(it) }
                    .map { Past(it.getString("sessionId"), it.optString("title").ifEmpty { "untitled" }, it.optString("updatedAt")) }
            }
            "session/set_config_option" -> configFrom(result)
            "session/prompt" -> {
                busy = false
                val stop = result.optString("stopReason")
                if (stop.isNotEmpty() && stop != "end_turn") add(Notice("s$id", stop.replace('_', ' ')))
            }
        }
    }

    private fun configFrom(o: JSONObject) {
        val arr = o.optJSONArray("configOptions") ?: return
        config = (0 until arr.length()).map { i ->
            val c = arr.getJSONObject(i)
            val opts = c.optJSONArray("options") ?: JSONArray()
            ConfigOption(c.getString("id"), c.optString("name"), c.optString("category"), c.optString("currentValue"),
                (0 until opts.length()).map { val x = opts.getJSONObject(it); Choice(x.getString("value"), x.optString("name"), x.optString("description")) })
        }
    }

    private fun update(u: JSONObject) {
        when (u.optString("sessionUpdate")) {
            "agent_message_chunk", "agent_thought_chunk" -> {
                val thought = u.getString("sessionUpdate") == "agent_thought_chunk"
                val text = u.optJSONObject("content")?.optString("text").orEmpty()
                val mid = u.optString("messageId")
                val last = items.lastOrNull()
                // a new messageId starts a new block; harnesses without ids get consecutive chunks merged
                val same = last is AgentText && last.thought == thought && (mid.isEmpty() || last.mid == mid)
                val target = if (same) last as AgentText else AgentText("a${counter++}", thought, mid).also { add(it) }
                target.text += text
            }
            "user_message_chunk" -> { // only seen when an earlier session is replayed
                val mid = u.optString("messageId")
                val last = items.lastOrNull()
                val m = if (last is UserMsg && mid.isNotEmpty() && last.mid == mid) last else UserMsg("h${counter++}", mid).also { add(it) }
                u.optJSONObject("content")?.let { userBlock(m, it) }
            }
            "tool_call", "tool_call_update" -> {
                val id = u.getString("toolCallId")
                val t = items.filterIsInstance<Tool>().find { it.key == id } ?: Tool(id).also { add(it) }
                u.optString("title").ifEmpty { null }?.let { t.title = it }
                u.optString("kind").ifEmpty { null }?.let { t.kind = it }
                u.optString("status").ifEmpty { null }?.let { t.status = it }
                u.optJSONArray("locations")?.let { l -> t.locations = (0 until l.length()).mapNotNull { l.getJSONObject(it).optString("path").ifEmpty { null } }.distinct() }
                u.optJSONArray("content")?.let { c ->
                    val diffs = mutableListOf<Diff>()
                    val out = StringBuilder()
                    for (i in 0 until c.length()) {
                        val b = c.getJSONObject(i)
                        when (b.optString("type")) {
                            "diff" -> diffs += Diff(b.optString("path"), if (b.isNull("oldText")) "" else b.optString("oldText"), b.optString("newText"))
                            "content" -> out.append(b.optJSONObject("content")?.optString("text").orEmpty())
                        }
                    }
                    t.diffs = diffs
                    t.output = out.toString()
                }
            }
            "plan" -> {
                val e = u.optJSONArray("entries") ?: JSONArray()
                val plan = items.filterIsInstance<Plan>().firstOrNull()?.also { items.remove(it) } ?: Plan("plan")
                plan.entries = (0 until e.length()).map { e.getJSONObject(it).let { x -> x.optString("content") to x.optString("status") } }
                add(plan) // the checklist follows the conversation down
            }
            "available_commands_update" -> {
                val a = u.optJSONArray("availableCommands") ?: JSONArray()
                commands = (0 until a.length()).map { a.getJSONObject(it).let { c -> c.optString("name") to c.optString("description") } }
            }
            "usage_update" -> usage = u.optLong("used") to u.optLong("size")
            "session_info_update" -> u.optString("title").ifEmpty { null }?.let { title = it }
            "config_option_update", "current_mode_update" -> configFrom(u)
        }
    }

    private fun add(item: Item) { items.add(item) }
}

/** Line diff for the edit preview: LCS on lines, as -/+/space prefixed rows. Big files show only what changed. */
fun lineDiff(old: String, new: String): List<Pair<Char, String>> {
    val a = if (old.isEmpty()) emptyList() else old.lines()
    val b = new.lines()
    if (a.size * b.size > 400_000) return b.map { '+' to it } // ponytail: O(n·m) table, fine for edit-sized files
    val dp = Array(a.size + 1) { IntArray(b.size + 1) }
    for (i in a.indices.reversed()) for (j in b.indices.reversed())
        dp[i][j] = if (a[i] == b[j]) dp[i + 1][j + 1] + 1 else maxOf(dp[i + 1][j], dp[i][j + 1])
    val out = mutableListOf<Pair<Char, String>>()
    var i = 0; var j = 0
    while (i < a.size || j < b.size) {
        when {
            i < a.size && j < b.size && a[i] == b[j] -> { out += ' ' to a[i]; i++; j++ }
            j < b.size && (i == a.size || dp[i][j + 1] >= dp[i + 1][j]) -> { out += '+' to b[j]; j++ }
            else -> { out += '-' to a[i]; i++ }
        }
    }
    // keep two lines of context around each change
    val near = BooleanArray(out.size)
    out.forEachIndexed { k, (c, _) -> if (c != ' ') for (d in -2..2) if (k + d in out.indices) near[k + d] = true }
    return out.filterIndexed { k, _ -> near[k] }
}

/** file:///C:/x/y.txt for C:\x\y.txt, file:///home/x for /home/x. */
fun fileUri(path: String) = "file:///" + path.replace('\\', '/').trimStart('/')
fun pathOf(uri: String): String {
    val p = java.net.URLDecoder.decode(uri.removePrefix("file://"), "UTF-8")
    return if (Regex("^/[A-Za-z]:").containsMatchIn(p)) p.drop(1).replace('/', '\\') else p // Windows drive paths
}
