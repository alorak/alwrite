package com.alorak.alwrite

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
    /** Android had ended the app in the background and brings it back. */
    var restored = false
        private set

    override fun onCreate(savedInstanceState: Bundle?) {
        restored = savedInstanceState != null
        // What it was started with has been opened long ago; the list of open documents knows better.
        if (restored || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) intent = Intent(Intent.ACTION_MAIN)
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false
        // The app draws behind the bars, but the page itself stays clear of them and of the keyboard.
        val content = findViewById<View>(android.R.id.content)
        ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
            val kinds = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
            val edges = insets.getInsets(kinds)
            view.setPadding(edges.left, edges.top, edges.right, edges.bottom)
            WindowInsetsCompat.CONSUMED
        }
    }

    override fun onWebViewCreate(webView: WebView) {
        // The layout of a page depends on exact widths, whatever text size the device prefers.
        webView.settings.textZoom = 100
        // Otherwise a whole page on a phone has its text drawn wider than it was measured, with the caret beside it.
        webView.settings.minimumFontSize = 1
        webView.settings.minimumLogicalFontSize = 1
        webView.overScrollMode = View.OVER_SCROLL_NEVER
        // No white flash before the page appears.
        webView.setBackgroundColor(android.graphics.Color.TRANSPARENT)
    }
}
