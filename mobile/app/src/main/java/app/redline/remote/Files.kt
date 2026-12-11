package app.redline.remote

import android.graphics.BitmapFactory
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.json.JSONObject

private val IMAGES = setOf("png", "jpg", "jpeg", "gif", "webp", "bmp")
private const val MAX_READ = 4 shl 20 // what the viewer pulls; "save" streams the whole file

/** What the viewer shows for one path: a folder listing or a file's first bytes. */
private sealed interface Node
private class Folder(val json: JSONObject) : Node
private class Opened(val path: String, val bytes: ByteArray, val more: Boolean) : Node

fun sizeText(n: Long) = when {
    n < 1024 -> "$n B"
    n < 1 shl 20 -> "%.1f KB".format(n / 1024.0)
    n < 1 shl 30 -> "%.1f MB".format(n / 1048576.0)
    else -> "%.1f GB".format(n / 1073741824.0)
}
fun leaf(path: String) = path.trimEnd('\\', '/').substringAfterLast('\\').substringAfterLast('/').ifEmpty { path }

/**
 * Browse the PC and open files. With [pick] set (a harness name) it doubles as the folder picker for a new
 * session: "start <pick> here" opens one in the folder on screen, and "new folder" makes a project from nothing.
 */
@Composable
fun FilesScreen(bridge: Bridge, start: String?, pick: String?, onBack: () -> Unit, onPick: suspend (String) -> Unit) {
    val trail = remember { mutableStateListOf(start) } // paths visited; back walks it
    var node by remember { mutableStateOf<Node?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf<String?>(null) }
    var starting by remember { mutableStateOf(false) }
    var naming by remember { mutableStateOf<String?>(null) } // new folder name being typed
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    val path = trail.last()

    LaunchedEffect(path) {
        node = null
        error = null
        try {
            val dir = bridge.list(path)
            node = if (dir != null) Folder(dir) else bridge.read(path!!, MAX_READ).let { (b, more) -> Opened(path, b, more) }
        } catch (e: Exception) {
            error = e.message ?: "Can't open this"
        }
    }
    fun go(p: String) { naming = null; trail.add(p) }
    fun back() { if (trail.size > 1) trail.removeAt(trail.size - 1) else onBack() }
    BackHandler { back() }

    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("*/*")) { uri ->
        val p = (node as? Opened)?.path ?: return@rememberLauncherForActivityResult
        if (uri != null) scope.launch {
            note = "saving"
            note = try {
                ctx.contentResolver.openOutputStream(uri)!!.use { bridge.download(p, it) }
                "saved to the phone"
            } catch (e: Exception) { e.message ?: "Couldn't save" }
        }
    }

    Column(Modifier.fillMaxSize().imePadding()) {
        val shown = node
        val text = (shown as? Opened)?.let { o -> if (o.bytes.take(4096).any { it == 0.toByte() }) null else String(o.bytes, Charsets.UTF_8) }
        Row(Modifier.padding(start = 12.dp, end = 20.dp, top = 8.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            T("‹", 34.sp, 200, Ink, Modifier.tap(onClick = ::back).padding(horizontal = 10.dp))
            Column(Modifier.weight(1f)) {
                T(leaf((shown as? Folder)?.json?.optString("path") ?: path ?: "this pc").lowercase(), 22.sp, 300, lines = 1)
                BasicText((shown as? Folder)?.json?.optString("path") ?: path.orEmpty(), style = TextStyle(Ink3, 12.sp, fontFamily = Inter), maxLines = 1, overflow = TextOverflow.StartEllipsis)
            }
            if (shown is Opened) {
                Spacer(Modifier.width(16.dp))
                T("save", 15.sp, 400, Lime, Modifier.tap { save.launch(leaf(shown.path)) })
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(Line))
        AnimatedVisibility(note != null || error != null) {
            T(error ?: note.orEmpty(), 13.sp, 400, if (error != null) Hot else Ink2, Modifier.padding(horizontal = 24.dp, vertical = 10.dp))
        }
        Box(Modifier.weight(1f)) {
            AnimatedContent(shown, transitionSpec = { (fadeIn(tween(200)) + slideInHorizontally(spring(0.85f, 420f)) { it / 8 }) togetherWith fadeOut(tween(120)) }, label = "node") { n ->
                when (n) {
                    null -> if (error == null) Box(Modifier.fillMaxSize().padding(24.dp)) { Spin(18.dp) }
                    is Folder -> FolderList(n.json, pick != null) { go(it) }
                    is Opened -> FileView(n, text)
                }
            }
        }
        if (pick != null && shown is Folder) {
            val here = shown.json.getString("path")
            Box(Modifier.fillMaxWidth().height(1.dp).background(Line))
            Column(Modifier.padding(horizontal = 24.dp, vertical = 14.dp)) {
                val name = naming
                if (name != null) {
                    Row(verticalAlignment = Alignment.Bottom) {
                        Box(Modifier.weight(1f)) { Field("new folder in ${leaf(here).lowercase()}", name, "my-project") { naming = it } }
                        Spacer(Modifier.width(16.dp))
                        T("make", 19.sp, 400, if (name.isNotBlank()) Lime else Ink3, Modifier.padding(bottom = 10.dp).tap(enabled = name.isNotBlank()) {
                            scope.launch {
                                try { go(bridge.mkdir(here.trimEnd('\\', '/') + (if ('\\' in here) "\\" else "/") + name.trim())) } catch (e: Exception) { error = e.message }
                            }
                        })
                    }
                    Spacer(Modifier.height(14.dp))
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (name == null) T("new folder", 16.sp, 400, Ink2, Modifier.tap { naming = "" })
                    Spacer(Modifier.weight(1f))
                    Row(Modifier.clip(RoundedCornerShape(50)).background(Volt).tap(enabled = !starting) {
                        starting = true
                        scope.launch {
                            try { onPick(here) } catch (e: Exception) { error = e.message }
                            starting = false
                        }
                    }.padding(horizontal = 22.dp, vertical = 13.dp), verticalAlignment = Alignment.CenterVertically) {
                        T("start ${pick.lowercase()} here", 16.sp, 500, androidx.compose.ui.graphics.Color.Black)
                        if (starting) { Spacer(Modifier.width(10.dp)); Spin(14.dp, androidx.compose.ui.graphics.Color.Black) }
                    }
                }
            }
        }
    }
}

@Composable
private fun FolderList(dir: JSONObject, picking: Boolean, onOpen: (String) -> Unit) {
    val entries = remember(dir) { dir.getJSONArray("entries").let { a -> (0 until a.length()).map { a.getJSONObject(it) } } }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(horizontal = 24.dp, vertical = 10.dp)) {
        dir.optString("parent").takeIf { it.isNotEmpty() && it != "null" }?.let { up ->
            item { T("‹ ${leaf(up).lowercase()}", 15.sp, 400, Ink2, Modifier.fillMaxWidth().tap { onOpen(up) }.padding(vertical = 10.dp)) }
        }
        if (entries.isEmpty()) item { T("empty", 15.sp, 400, Ink3, Modifier.padding(vertical = 10.dp)) }
        items(entries, key = { it.getString("path") }) { e ->
            val isDir = e.getBoolean("dir")
            val hidden = e.getString("name").startsWith(".")
            // while picking a folder, files are context, not destinations
            Row(Modifier.fillMaxWidth().tap(enabled = isDir || !picking) { onOpen(e.getString("path")) }.padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                T(e.getString("name") + if (isDir) "/" else "", 18.sp, 300, if (hidden || (picking && !isDir)) Ink3 else Ink, Modifier.weight(1f), lines = 1)
                if (!isDir) T(sizeText(e.optLong("size")), 13.sp, 400, Ink3)
            }
        }
    }
}

@Composable
private fun FileView(f: Opened, text: String?) {
    val ext = leaf(f.path).substringAfterLast('.', "").lowercase()
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 14.dp)) {
        when {
            ext in IMAGES -> {
                val bmp = remember(f) { BitmapFactory.decodeByteArray(f.bytes, 0, f.bytes.size) }
                if (bmp != null) Image(bmp.asImageBitmap(), leaf(f.path), Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)), contentScale = ContentScale.FillWidth)
                else T("can't show this image", 15.sp, 400, Ink2)
            }
            text == null -> Column(Modifier.padding(horizontal = 8.dp, vertical = 40.dp)) {
                Display(if (f.more) "big file" else sizeText(f.bytes.size.toLong()), 52.sp, Ink3)
                Spacer(Modifier.height(10.dp))
                T("not text. save it to open it in another app.", 15.sp, 400, Ink2)
            }
            ext == "md" || ext == "markdown" -> Box(Modifier.padding(horizontal = 8.dp)) { Prose(text) }
            else -> Code(text.take(300_000), ext, numbers = true)
        }
        if (f.more && text != null) T("showing the first ${sizeText(MAX_READ.toLong())}. save for the rest.", 13.sp, 400, Ink3, Modifier.padding(8.dp))
        Spacer(Modifier.height(40.dp))
    }
}
