package app.redline.remote

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        // the theme is settled before the first frame, so nothing flashes; App() animates later changes
        Theme.mode = getSharedPreferences("pair", MODE_PRIVATE).getString("theme", "auto")!!
        Theme.systemDark = resources.configuration.isNightModeActive
        Theme.t = if (Theme.dark) 1f else 0f
        super.onCreate(savedInstanceState)
        setContent { App() }
    }
}
