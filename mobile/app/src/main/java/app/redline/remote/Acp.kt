package app.redline.remote

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
    val label get() = named(title, kind, locations.firstOrNull()) { it }
}
/** The title, or [file] of the file's name when the agent only says "read", or the whole path. */
private fun named(title: String, kind: String, path: String?, file: (String) -> String) =
    if (path != null && kind != "execute" && (title == path || TOOL_NAME.matches(title))) file(leaf(path)) else title
private val TOOL_NAME = Regex("[a-z_]*")
class Diff(val path: String, val old: String, val new: String)
class Permission(key: String, val rpcId: Any, val title: String, val diffs: List<Diff>, val options: List<Choice>) : Item(key) {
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
class AcpSession(private val bridge: Bridge, summary: JSONObject, fresh: Boolean, private val scope: CoroutineScope) {
    val agentId: String = summary.getString("id")
    val harnessId: String = summary.getString("harness")
    val harness: String = summary.getString("name")
    val cwd: String = summary.getString("cwd")
    private val replayEnd = if (fresh) 0 else summary.optInt("events")

    // what's being written, and where you were reading: both outlive a look at the files
    var draft by mutableStateOf("")
    val attached = mutableStateListOf<Attachment>()
    var uploading by mutableIntStateOf(0)
    var sending by mutableStateOf(false)
    val list = LazyListState()
    var follow by mutableStateOf(true) // the list stays at the newest message

    val items = mutableStateListOf<Item>()
    var sessionId by mutableStateOf<String?>(null)
    var busy by mutableStateOf(false)
    var config by mutableStateOf(listOf<ConfigOption>())
    var commands by mutableStateOf(listOf<Pair<String, String>>())
    var usage by mutableStateOf<Pair<Long, Long>?>(null) // context used, window
    var title by mutableStateOf<String?>(null)
    var exited by mutableStateOf(false)
    /** The service no longer knows this agent, and may have given its id to a new one. */
    var gone = false
        private set
    var error by mutableStateOf<String?>(null)
    var connected by mutableStateOf(false)
    var history by mutableStateOf(listOf<Past>()) // earlier sessions in this folder, when the harness can list them
    var loading by mutableStateOf(false)
    val model get() = config.find { it.category == "model" }
    /** The agent asked for permission and nobody answered yet. */
    val waiting get() = items.any { it is Permission && it.answer == null }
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
                    bridge.events(agentId, lastN + 1, onOpen = { connected = true }).collect { e ->
                        handle(e)
                        if (e.getInt("n") == replayEnd - 1) catchUp()
                    }
                } catch (e: Exception) {
                    if (!isActive) break
                    if ((e as? BridgeError)?.status == 404) { // the service restarted, and its agents went with it
                        gone = true
                        exited = true
                        busy = false
                        add(Notice("gone", "redline restarted on the pc, so ${harness.lowercase()} stopped. the chat is in its history."))
                        break
                    }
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
    private fun request(method: String, params: JSONObject, failed: () -> Unit = {}) =
        post(JSONObject().put("jsonrpc", "2.0").put("id", nextId++).put("method", method).put("params", params), failed)
    private fun post(msg: JSONObject, failed: () -> Unit = {}) = scope.launch {
        try { bridge.send(agentId, msg); error = null } catch (e: Exception) { error = e.message; failed() }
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

    /** Sends the draft and its attachments; they come back if the PC can't be reached. */
    fun prompt() {
        val sid = sessionId ?: return
        val text = draft.trim()
        val files = attached.toList()
        draft = ""
        attached.clear()
        sending = true
        follow = true
        val blocks = JSONArray()
        if (text.isNotBlank()) blocks.put(JSONObject().put("type", "text").put("text", text))
        // resource_link is the one file block every ACP agent must accept; the agent reads the file itself.
        // OpenCode shows its model only the name, so the name is the path from the project's folder
        for (f in files) blocks.put(JSONObject().put("type", "resource_link").put("name", f.path.removePrefix(cwd).trimStart('\\', '/')).put("uri", fileUri(f.path))
            .put("mimeType", f.mime.ifEmpty { null }).put("size", f.size))
        request("session/prompt", JSONObject().put("sessionId", sid).put("prompt", blocks)) {
            sending = false
            if (draft.isEmpty()) draft = text
            attached.addAll(0, files)
        }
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
                    sending = false
                }
                "session/new", "session/load" -> {
                    items.clear()
                    usage = null
                    title = history.find { it.id == msg.optJSONObject("params")?.optString("sessionId") }?.title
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
            "resource_link" -> m.files += Attachment(leaf(b.optString("name")), pathOf(b.optString("uri")), b.optString("mimeType"), b.optLong("size"))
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
                    val kind = call.optString("kind")
                    val title = named(call.optString("title"), kind, call.optJSONArray("locations").objects().firstOrNull()?.optString("path")) { "$kind $it" }
                        .ifEmpty { items.filterIsInstance<Tool>().find { it.key == call.optString("toolCallId") }?.title ?: "a tool" }
                    val opts = params.optJSONArray("options") ?: JSONArray()
                    add(Permission("p${msg.opt("id")}", msg.opt("id")!!, title, diffs(call.optJSONArray("content")), (0 until opts.length()).map {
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
            "session/new" -> {
                val before = model
                sessionId = result.optString("sessionId")
                configFrom(result)
                // a new chat carries on with the model you picked, not the agent's default
                if (live && before != null) model?.takeIf { m -> m.current != before.current && m.options.any { it.id == before.current } }?.let { setConfig(it.id, before.current) }
                if (live) listHistory()
            }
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
                    t.diffs = diffs(c)
                    t.output = c.objects().filter { it.optString("type") == "content" }.joinToString("") { it.optJSONObject("content")?.optString("text").orEmpty() }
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

    private fun diffs(content: JSONArray?) = content.objects().filter { it.optString("type") == "diff" }
        .map { Diff(it.optString("path"), if (it.isNull("oldText")) "" else it.optString("oldText"), it.optString("newText")) }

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
            j < b.size && (i == a.size || dp[i][j + 1] > dp[i + 1][j]) -> { out += '+' to b[j]; j++ }
            else -> { out += '-' to a[i]; i++ }
        }
    }
    // keep two lines of context around each change
    val near = BooleanArray(out.size)
    out.forEachIndexed { k, (c, _) -> if (c != ' ') for (d in -2..2) if (k + d in out.indices) near[k + d] = true }
    return out.filterIndexed { k, _ -> near[k] }
}

/** file:///C:/x/y.txt for C:\x\y.txt, file:///home/x for /home/x. */
fun fileUri(path: String) = "file:///" + android.net.Uri.encode(path.replace('\\', '/').trimStart('/'), "/:")
fun pathOf(uri: String): String {
    val p = android.net.Uri.decode(uri.removePrefix("file://"))
    return if (Regex("^/[A-Za-z]:").containsMatchIn(p)) p.drop(1).replace('/', '\\') else p // Windows drive paths
}
