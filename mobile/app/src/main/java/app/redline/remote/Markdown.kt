package app.redline.remote

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay

// Markdown for agent output: GitHub-flavored blocks (fenced code, headings, nested and task lists, quotes, tables,
// rules) and inline marks (bold, italic, strike, code, links). Streaming text re-parses on every chunk, so an
// unclosed fence is simply code up to the end. ponytail: no HTML, footnotes or math; agents rarely send them.

sealed interface Block
data class Para(val text: String) : Block
data class Heading(val level: Int, val text: String) : Block
data class Fence(val lang: String, val code: String) : Block
data class Bullet(val depth: Int, val marker: String, val done: Boolean?, val text: String)
data class Bullets(val items: List<Bullet>) : Block
data class Quote(val text: String) : Block
data class Table(val head: List<String>, val align: List<Char>, val rows: List<List<String>>) : Block
data object Rule : Block

private val FENCE = Regex("""^(\s*)(`{3,}|~{3,})\s*([\w+#.-]*).*$""")
private val HEADING = Regex("""^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$""")
private val ITEM = Regex("""^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$""")
private val TASK = Regex("""^\[([ xX])]\s+(.*)$""")
private val RULE = Regex("""^\s{0,3}([-*_])(\s*\1){2,}\s*$""")
private val SETEXT = Regex("""^\s{0,3}(=+|-+)\s*$""")
private val TABLE_SEP = Regex("""^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$""")

fun parseBlocks(src: String): List<Block> {
    val lines = src.replace("\r\n", "\n").split('\n')
    val out = mutableListOf<Block>()
    val para = StringBuilder()
    fun flush() {
        if (para.isNotBlank()) out += Para(para.toString().trim('\n'))
        para.clear()
    }
    fun startsBlock(l: String) = FENCE.matches(l) || HEADING.matches(l) || ITEM.matches(l) || RULE.matches(l) || l.trimStart().startsWith(">")
    var i = 0
    while (i < lines.size) {
        val line = lines[i]
        val fence = FENCE.matchEntire(line)
        when {
            fence != null -> {
                flush()
                val indent = fence.groupValues[1].length
                val mark = fence.groupValues[2]
                val body = mutableListOf<String>()
                i++
                while (i < lines.size && !lines[i].trim().let { it.length >= mark.length && it.all { c -> c == mark[0] } }) {
                    body += lines[i].drop(minOf(indent, lines[i].length - lines[i].trimStart().length))
                    i++
                }
                out += Fence(fence.groupValues[3], body.joinToString("\n"))
            }
            line.isBlank() -> flush()
            para.isNotEmpty() && SETEXT.matches(line) -> {
                out += Heading(if (line.trim().startsWith("=")) 1 else 2, para.toString().trim())
                para.clear()
            }
            HEADING.matches(line) -> { flush(); HEADING.matchEntire(line)!!.let { out += Heading(it.groupValues[1].length, it.groupValues[2]) } }
            RULE.matches(line) -> { flush(); out += Rule }
            '|' in line && i + 1 < lines.size && '-' in lines[i + 1] && TABLE_SEP.matches(lines[i + 1]) -> {
                flush()
                val head = cells(line)
                val align = cells(lines[i + 1]).map { c -> if (c.endsWith(":")) (if (c.startsWith(":")) 'c' else 'r') else 'l' }
                val rows = mutableListOf<List<String>>()
                i += 2
                while (i < lines.size && '|' in lines[i] && lines[i].isNotBlank()) rows += cells(lines[i++])
                out += Table(head, align, rows)
                continue
            }
            line.trimStart().startsWith(">") -> {
                flush()
                val q = mutableListOf<String>()
                while (i < lines.size && lines[i].trimStart().startsWith(">")) q += lines[i++].trimStart().removePrefix(">").removePrefix(" ")
                out += Quote(q.joinToString("\n"))
                continue
            }
            ITEM.matches(line) -> {
                flush()
                val m = ITEM.matchEntire(line)!!
                val indent = m.groupValues[1].replace("\t", "    ").length
                val marker = m.groupValues[2].let { if (it[0].isDigit()) it.dropLast(1) + "." else "•" }
                var text = m.groupValues[3]
                val task = TASK.matchEntire(text)
                if (task != null) text = task.groupValues[2]
                // continuation lines (indented, or lazy) belong to the item
                while (i + 1 < lines.size && lines[i + 1].isNotBlank() && !startsBlock(lines[i + 1])) text += "\n" + lines[++i].trim()
                val bullet = Bullet((indent / 2).coerceAtMost(6), marker, task?.let { it.groupValues[1] != " " }, text)
                val last = out.lastOrNull()
                if (last is Bullets) out[out.size - 1] = Bullets(last.items + bullet) else out += Bullets(listOf(bullet))
            }
            else -> para.append(line).append('\n')
        }
        i++
    }
    flush()
    return out
}

private fun cells(line: String): List<String> {
    var t = line.trim()
    if (t.startsWith("|")) t = t.drop(1)
    if (t.endsWith("|") && !t.endsWith("\\|")) t = t.dropLast(1)
    return t.split(Regex("""(?<!\\)\|""")).map { it.trim().replace("\\|", "|") }
}

private val INLINE = Regex(
    """(`+)(.+?)\1""" + // 1,2 code
        """|\*\*(.+?)\*\*|__(.+?)__""" + // 3,4 bold
        """|~~(.+?)~~""" + // 5 strike
        """|\*(?![\s*])(.+?)(?<![\s*])\*|(?<![\w\\])_(?![\s_])(.+?)(?<![\s_])_(?!\w)""" + // 6,7 italic
        """|\[([^\]]+)]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)""" + // 8,9 link
        """|<?(https?://[^\s<>]*[^\s<>.,;:!?)'"\]*_])>?""" + // 10 bare link
        """|\\([\\`*_{}\[\]()#+\-.!|~>])""", // 11 escaped character
)

/** Inline marks into [b]: bold, italic, strike, code, links (tappable through the platform's URI handler). */
fun inline(b: AnnotatedString.Builder, s: String, accent: Color) {
    var at = 0
    for (m in INLINE.findAll(s)) {
        b.append(s.substring(at, m.range.first))
        val g = m.groupValues
        val link = TextLinkStyles(SpanStyle(color = accent, textDecoration = TextDecoration.Underline))
        when {
            g[2].isNotEmpty() -> b.withStyle(SpanStyle(fontFamily = Mono, fontSize = 0.86.em, color = accent)) { append(g[2].trim()) }
            g[3].isNotEmpty() || g[4].isNotEmpty() -> b.withStyle(SpanStyle(fontWeight = FontWeight(600))) { inline(this, g[3] + g[4], accent) }
            g[5].isNotEmpty() -> b.withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough)) { inline(this, g[5], accent) }
            g[6].isNotEmpty() || g[7].isNotEmpty() -> b.withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { inline(this, g[6] + g[7], accent) }
            g[8].isNotEmpty() -> b.withLink(LinkAnnotation.Url(g[9], link)) { inline(this, g[8], accent) }
            g[10].isNotEmpty() -> b.withLink(LinkAnnotation.Url(g[10], link)) { append(g[10]) }
            else -> b.append(g[11])
        }
        at = m.range.last + 1
    }
    b.append(s.substring(at))
}

@Composable
private fun Rich(text: String, size: TextUnit, color: Color, weight: Int = 400, align: TextAlign = TextAlign.Start, single: Boolean = false) {
    val accent = Lime
    val styled = remember(text, accent) { buildAnnotatedString { inline(this, text, accent) } }
    BasicText(styled, style = TextStyle(color, size, FontWeight(weight), fontFamily = Inter, lineHeight = size * 1.5f, textAlign = align), softWrap = !single)
}

/** Agent prose as markdown. Long-press selects; links open in the browser. */
@Composable
fun Prose(text: String, size: TextUnit = 16.sp, color: Color = Ink) {
    val blocks = remember(text) { parseBlocks(text) }
    SelectionContainer { Blocks(blocks, size, color) }
}

@Composable
private fun Blocks(blocks: List<Block>, size: TextUnit, color: Color) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        for (b in blocks) when (b) {
            is Para -> Rich(b.text, size, color)
            is Heading -> Box(Modifier.padding(top = if (b.level <= 2) 8.dp else 4.dp)) {
                when (b.level) {
                    1 -> Rich(b.text, size * 1.6f, color, 300)
                    2 -> Rich(b.text, size * 1.35f, color, 400)
                    3 -> Rich(b.text, size * 1.12f, color, 600)
                    else -> Rich(b.text, size, Ink2, 600)
                }
            }
            is Fence -> Code(b.code, b.lang)
            is Bullets -> Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                for (x in b.items) Row(Modifier.padding(start = 18.dp * x.depth)) {
                    // same size and line height as the text, so the marker sits on its first line
                    Box(Modifier.width(if (x.marker == "•" || x.done != null) 22.dp else 28.dp)) {
                        when {
                            x.done == true -> Box(Modifier.padding(top = (size.value * 0.42f).dp).size(13.dp).clip(RoundedCornerShape(3.dp)).background(Volt))
                            x.done == false -> Box(Modifier.padding(top = (size.value * 0.42f).dp).size(13.dp).border(1.5.dp, Ink3, RoundedCornerShape(3.dp)))
                            else -> T(if (x.marker == "•" && x.depth % 2 == 1) "◦" else x.marker, size, 500, Ink3, lineHeight = size * 1.5f)
                        }
                    }
                    Box(Modifier.weight(1f)) { Rich(x.text, size, if (x.done == true) Ink2 else color) }
                }
            }
            is Quote -> Row(Modifier.height(IntrinsicSize.Min)) {
                Box(Modifier.width(2.dp).fillMaxHeight().background(Ink3))
                Spacer(Modifier.width(14.dp))
                Box(Modifier.weight(1f)) { Blocks(remember(b.text) { parseBlocks(b.text) }, size, Ink2) }
            }
            is Table -> Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(22.dp)) {
                // one column at a time so widths line up; cells stay on one line, all equally tall, and the table scrolls sideways
                val tall = Modifier.height(with(LocalDensity.current) { (size * 1.8f).toDp() })
                for (c in b.head.indices) Column(horizontalAlignment = when (b.align.getOrNull(c)) { 'r' -> Alignment.End; 'c' -> Alignment.CenterHorizontally; else -> Alignment.Start }) {
                    Rich(b.head[c], size * 0.9f, Ink2, 600, single = true)
                    Spacer(Modifier.height(6.dp))
                    for (r in b.rows) Box(tall, contentAlignment = Alignment.CenterStart) { Rich(r.getOrElse(c) { "" }, size * 0.94f, color, single = true) }
                }
            }
            Rule -> Box(Modifier.padding(vertical = 6.dp).fillMaxWidth().height(1.dp).background(Line))
        }
    }
}

fun copyText(ctx: Context, text: String) =
    ctx.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("redline", text))

/** A code block: language, copy, syntax colors, sideways scroll. [numbers] adds line numbers (the file viewer). */
@Composable
fun Code(code: String, lang: String = "", numbers: Boolean = false) {
    val ctx = LocalContext.current
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) { if (copied) { delay(1400); copied = false } }
    val palette = listOf(Ink, Ink2, Ink3, Lime, Hot)
    val styled = remember(code, lang, palette) { highlight(code, lang) }
    Column(Modifier.padding(top = 2.dp).fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Well)) {
        Row(Modifier.padding(start = 14.dp, end = 6.dp, top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            T(lang.lowercase().ifEmpty { "code" }, 12.sp, 500, Ink2, Modifier.weight(1f), lines = 1)
            T(if (copied) "copied" else "copy", 13.sp, 500, if (copied) Lime else Ink2, Modifier.tap { copyText(ctx, code); copied = true }.padding(horizontal = 10.dp, vertical = 12.dp))
        }
        val style = TextStyle(Ink2, 12.5.sp, fontFamily = Mono, lineHeight = 18.sp)
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(start = 14.dp, end = 14.dp, bottom = 12.dp)) {
            if (numbers) {
                val n = remember(code) { (1..code.count { it == '\n' } + 1).joinToString("\n") }
                BasicText(n, style = style.copy(color = Ink3, textAlign = TextAlign.End))
                Spacer(Modifier.width(14.dp))
            }
            BasicText(styled, style = style, softWrap = false)
        }
    }
}

private val KEYWORDS = """
    abstract and as assert async await break case catch class const continue crate def default defer del do dyn elif else
    enum except export extends extern false final finally fn for from fun func function go if impl implements import in init
    interface internal is lambda let loop match mod module mut namespace new nil none None not null object operator or
    override package pass private protected pub public raise ref return sealed self Self static struct super suspend switch
    template this throw throws trait true True False try type typeof undefined unsafe use using val var virtual void when
    where while with yield echo fi then done esac local data inline companion lateinit typedef union goto
""".split(Regex("\\s+")).filter { it.isNotEmpty() }.toSet()
private val HASH_COMMENTS = setOf("py", "python", "sh", "bash", "shell", "zsh", "console", "ps1", "powershell", "pwsh", "rb", "ruby",
    "yaml", "yml", "toml", "r", "perl", "pl", "make", "makefile", "dockerfile", "conf", "ini", "nix", "ex", "elixir", "cmake", "env", "gitignore")
private val DASH_COMMENTS = setOf("sql", "lua", "hs", "haskell", "elm")

private val PLAIN = setOf("output", "txt", "text", "log", "csv")

/** Three-tone highlighting: keywords and calls bright, strings and numbers in the accent, comments faint. */
fun highlight(code: String, lang: String): AnnotatedString {
    val l = lang.lowercase()
    if (l == "diff" || l == "patch") return buildAnnotatedString {
        code.lines().forEachIndexed { i, line ->
            if (i > 0) append('\n')
            withStyle(SpanStyle(color = when { line.startsWith("+") -> Lime; line.startsWith("-") -> Hot; line.startsWith("@@") -> Ink3; else -> Ink2 })) { append(line) }
        }
    }
    if (l in PLAIN || code.length > 150_000) return AnnotatedString(code) // ponytail: huge files stay plain rather than slow
    val comment = buildString {
        append(if (l in HASH_COMMENTS) """#[^\n]*""" else """//[^\n]*|/\*[\s\S]*?\*/""")
        if (l in DASH_COMMENTS) append("""|--[^\n]*""")
        if (l == "html" || l == "xml" || l == "md" || l == "markdown") append("""|<!--[\s\S]*?-->""")
    }
    val re = Regex("""($comment)|("{3}[\s\S]*?"{3}|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)""" +
        """|\b(0x[0-9a-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b|\b([A-Za-z_][\w$]*)\b(?=(\s*\()?)""")
    return buildAnnotatedString {
        var at = 0
        for (m in re.findAll(code)) {
            val g = m.groups
            val style = when {
                g[1] != null -> SpanStyle(color = Ink3, fontStyle = FontStyle.Italic)
                g[2] != null || g[3] != null -> SpanStyle(color = Lime)
                g[4]!!.value in KEYWORDS -> SpanStyle(color = Ink, fontWeight = FontWeight(600))
                g[5]?.value?.isNotEmpty() == true -> SpanStyle(color = Ink)
                else -> null
            }
            if (style == null) continue
            append(code.substring(at, m.range.first))
            withStyle(style) { append(m.value) }
            at = m.range.last + 1
        }
        append(code.substring(at))
    }
}
