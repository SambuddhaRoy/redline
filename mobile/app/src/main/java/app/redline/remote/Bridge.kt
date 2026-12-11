package app.redline.remote

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** HTTP client for remote/bridge.mjs on the PC. The pairing code goes in every request. */
class Bridge(address: String, private val code: String) {
    val base = "http://" + address.trim().removePrefix("http://").trimEnd('/').let { if (':' in it) it else "$it:47820" } + "/api"

    private fun open(path: String, method: String, body: String?, readTimeout: Int): HttpURLConnection =
        (URL(base + path).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 5000
            this.readTimeout = readTimeout
            setRequestProperty("Authorization", "Bearer ${code.trim()}")
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                outputStream.use { it.write(body.toByteArray()) }
            }
        }

    private suspend fun call(path: String, method: String = "GET", body: String? = null): String = withContext(Dispatchers.IO) {
        val c = open(path, method, body, 15000)
        try {
            val ok = c.responseCode in 200..299
            val text = (if (ok) c.inputStream else c.errorStream)?.bufferedReader()?.readText() ?: ""
            if (!ok) throw BridgeError(runCatching { JSONObject(text).getString("error") }.getOrElse { "HTTP ${c.responseCode}" })
            text
        } finally {
            c.disconnect()
        }
    }

    suspend fun hello() = JSONObject(call("/hello"))
    suspend fun redline() = JSONObject(call("/redline"))
    suspend fun agents() = JSONArray(call("/agents"))
    suspend fun start(harness: String, cwd: String) =
        JSONObject(call("/agents", "POST", JSONObject().put("harness", harness).put("cwd", cwd).toString()))
    suspend fun send(agent: String, msg: JSONObject) { call("/agents/$agent/send", "POST", msg.toString()) }
    suspend fun stop(agent: String) { call("/agents/$agent", "DELETE") }

    /** The agent's log from [since] on, then live: {n, dir: in|out|bridge, msg}. Ends when the connection drops. */
    fun events(agent: String, since: Int): Flow<JSONObject> = flow {
        val c = open("/agents/$agent/events?since=$since", "GET", null, 60_000) // the bridge pings every 15 s
        try {
            if (c.responseCode != 200) throw BridgeError("HTTP ${c.responseCode}")
            c.inputStream.bufferedReader().use { r ->
                while (true) {
                    val line = r.readLine() ?: break
                    if (line.startsWith("data: ")) emit(JSONObject(line.substring(6)))
                }
            }
        } finally {
            c.disconnect()
        }
    }.flowOn(Dispatchers.IO)
}

class BridgeError(message: String) : Exception(message)
