package app.redline.remote

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.SocketTimeoutException
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

/**
 * HTTP client for the phone bridge on the PC (service/phone.mjs). The PC is known by every address it has told us about (LAN IPs, its
 * Tailscale IP and name); requests go to the last one that answered, and when that stops answering (you left home,
 * DHCP moved it) all of them race and the first to answer takes over. [onLearn] persists newly learned addresses.
 */
class Bridge(val host: String, addresses: List<String>, private val code: String, private val onLearn: (List<String>) -> Unit = {}) {
    var addresses = addresses.map(::normalize).distinct(); private set
    @Volatile var address = this.addresses.first(); private set
    private var home = "" // the PC's home folder, for shorter paths
    /** The current address is the PC's Tailscale one: its name, or 100.64.0.0/10. */
    val tailscale get() = ".ts.net" in address || address.split('.').let { it[0] == "100" && it.getOrNull(1)?.toIntOrNull() in 64..127 }
    private val reaching = Mutex()
    @Volatile private var reachedAt = 0L

    private fun open(path: String, method: String, readTimeout: Int, at: String = address, type: String = "application/json", body: ((OutputStream) -> Unit)? = null) =
        (URL("http://$at/api$path").openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 4000
            this.readTimeout = readTimeout
            setRequestProperty("Authorization", "Bearer ${code.trim()}")
            if (body != null) {
                doOutput = true
                setChunkedStreamingMode(64 * 1024)
                setRequestProperty("Content-Type", type)
                outputStream.use(body)
            }
        }

    private fun <T> HttpURLConnection.read(ok: (InputStream) -> T): T = try {
        if (responseCode !in 200..299) {
            val text = errorStream?.bufferedReader()?.readText().orEmpty()
            throw BridgeError(runCatching { JSONObject(text).getString("error") }.getOrElse { "the pc answered with error $responseCode" }, responseCode)
        }
        inputStream.use(ok)
    } finally {
        disconnect()
    }

    /** One request; if the current address is unreachable, find a working one and try once more. */
    private suspend fun <T> call(path: String, method: String = "GET", type: String = "application/json", body: ((OutputStream) -> Unit)? = null, ok: (InputStream) -> T): T =
        withContext(Dispatchers.IO) {
            if (reachedAt == 0L) reach() // first call since launch: race them all rather than wait out a stale one
            try {
                open(path, method, 15000, type = type, body = body).read(ok)
            } catch (e: IOException) {
                if (!reach()) throw BridgeError("can't reach ${host.lowercase().ifEmpty { address }}")
                open(path, method, 15000, type = type, body = body).read(ok)
            }
        }

    private suspend fun json(path: String, method: String = "GET", body: JSONObject? = null) =
        call(path, method, body = body?.let { b -> { o: OutputStream -> o.write(b.toString().toByteArray()) } }) { it.bufferedReader().readText() }

    /** Races every known address; true if one answered. Rediscovers on the LAN when none do. */
    suspend fun reach(): Boolean = reaching.withLock {
        if (System.currentTimeMillis() - reachedAt < 3000) return@withLock true // another call just did this
        val found = race(addresses) ?: run {
            val fresh = discover().find { it.host.equals(host, ignoreCase = true) }?.addresses.orEmpty()
            learn(fresh)
            race(fresh)
        } ?: return@withLock false
        address = found
        reachedAt = System.currentTimeMillis()
        true
    }

    private suspend fun race(candidates: List<String>): String? {
        if (candidates.isEmpty()) return null
        val winner = CompletableDeferred<String?>()
        val failed = AtomicInteger()
        // plain threads: a blocked socket can't be cancelled, and the losers shouldn't hold up the winner
        for (a in candidates) thread {
            // any HTTP answer means the bridge is there; a wrong code shows up on the real request
            val ok = runCatching { open("/hello", "GET", 4000, at = a).apply { responseCode; disconnect() } }.isSuccess
            if (ok) winner.complete(a) else if (failed.incrementAndGet() == candidates.size) winner.complete(null)
        }
        return winner.await()
    }

    private fun learn(more: List<String>) {
        val all = (addresses + more.map(::normalize)).distinct()
        if (all != addresses) { addresses = all; onLearn(all) }
    }

    suspend fun hello() = JSONObject(json("/hello")).also { h ->
        home = h.optString("home").replace('\\', '/')
        learn(h.optJSONArray("addresses").strings().map { "$it:${address.substringAfterLast(':')}" })
    }
    suspend fun redline() = JSONObject(json("/redline"))
    suspend fun agents() = JSONArray(json("/agents"))
    suspend fun start(harness: String, cwd: String) = JSONObject(json("/agents", "POST", JSONObject().put("harness", harness).put("cwd", cwd)))
    suspend fun send(agent: String, msg: JSONObject) { json("/agents/$agent/send", "POST", msg) }
    suspend fun stop(agent: String) { json("/agents/$agent", "DELETE") }

    /** C:\Users\me\cart as ~\cart. */
    fun short(path: String) = if (home.isNotEmpty() && path.replace('\\', '/').startsWith(home)) "~" + path.drop(home.length) else path

    /** A folder ({path, parent, entries}) or, for a file, null. */
    suspend fun list(path: String?): JSONObject? = call("/fs" + (path?.let { "?path=" + enc(it) } ?: "")) { s ->
        // the bridge answers a folder with JSON and a file with its bytes; peek rather than download it
        if (s.read() == '{'.code) JSONObject("{" + s.bufferedReader().readText()) else null
    }
    /** Up to [max] bytes of a file, and whether there was more. */
    suspend fun read(path: String, max: Int): Pair<ByteArray, Boolean> = call("/fs?path=" + enc(path)) { s ->
        val out = java.io.ByteArrayOutputStream()
        val buf = ByteArray(64 * 1024)
        while (out.size() < max) {
            val n = s.read(buf, 0, minOf(buf.size, max - out.size()))
            if (n < 0) break
            out.write(buf, 0, n)
        }
        out.toByteArray() to (s.read() != -1)
    }
    suspend fun download(path: String, to: OutputStream) = call("/fs?path=" + enc(path)) { it.copyTo(to) }
    suspend fun mkdir(path: String) = JSONObject(json("/fs?path=" + enc(path), "POST", JSONObject())).getString("path")
    /** Saves an attachment into the project's .redline/uploads; returns its path on the PC. */
    suspend fun upload(cwd: String, name: String, data: InputStream): String =
        JSONObject(call("/upload?dir=${enc(cwd)}&name=${enc(name)}", "POST", "application/octet-stream", { o -> data.use { it.copyTo(o) } }) { it.bufferedReader().readText() }).getString("path")

    /** The agent's log from [since] on, then live: {n, dir: in|out|bridge, msg}. Ends when the connection drops. [onOpen]: connected, with or without news. */
    fun events(agent: String, since: Int, onOpen: () -> Unit): Flow<JSONObject> = flow {
        val c = open("/agents/$agent/events?since=$since", "GET", 60_000) // the bridge pings every 15 s
        try {
            if (c.responseCode != 200) throw BridgeError("the pc answered with error ${c.responseCode}", c.responseCode)
            onOpen()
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

    companion object {
        const val PORT = 47820
        fun normalize(a: String) = a.trim().removePrefix("http://").trimEnd('/').let { if (':' in it) it else "$it:$PORT" }
        private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")

        /** Asks the LAN who runs a bridge: a UDP broadcast the bridge answers with its name and addresses (never the code). */
        suspend fun discover(waitMs: Long = 1200): List<Found> = withContext(Dispatchers.IO) {
            val found = linkedMapOf<String, Found>()
            runCatching {
                DatagramSocket().use { s ->
                    s.broadcast = true
                    s.soTimeout = 250
                    val ask = "redline?".toByteArray()
                    // 10.0.2.2 is the host PC when this runs in the Android emulator
                    for (to in listOf("255.255.255.255", "10.0.2.2")) runCatching { s.send(DatagramPacket(ask, ask.size, InetAddress.getByName(to), PORT)) }
                    val end = System.currentTimeMillis() + waitMs
                    val buf = ByteArray(8192)
                    while (System.currentTimeMillis() < end) {
                        val p = DatagramPacket(buf, buf.size)
                        try { s.receive(p) } catch (_: SocketTimeoutException) { continue }
                        val o = runCatching { JSONObject(String(p.data, 0, p.length)) }.getOrNull() ?: continue
                        val port = o.optInt("port", PORT)
                        val host = o.optString("host")
                        // the address that answered goes first: it's the one we know works from here
                        val addrs = (listOf(p.address.hostAddress.orEmpty()) + o.optJSONArray("addresses").strings()).map { "$it:$port" }
                        found[host] = Found(host, (found[host]?.addresses.orEmpty() + addrs).distinct())
                    }
                }
            }
            found.values.toList()
        }
    }
}

data class Found(val host: String, val addresses: List<String>)

/** [status]: the HTTP status, or 0 when nothing answered. */
class BridgeError(message: String, val status: Int = 0) : Exception(message)

fun JSONArray?.strings(): List<String> = if (this == null) emptyList() else (0 until length()).map { getString(it) }
