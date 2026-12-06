package com.kkrainbow.easytier

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch

class MainActivity : TauriActivity() {
    private var foldingFeature: FoldingFeature? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        initService()
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                WindowInfoTracker.getOrCreate(this@MainActivity)
                    .windowLayoutInfo(this@MainActivity).collect { layout ->
                        foldingFeature = layout.displayFeatures.filterIsInstance<FoldingFeature>().firstOrNull()
                        publishFold()
                    }
            }
        }
        window.decorView.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> publishFold() }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val web = findWebView(window.decorView)
                if (web == null) {
                    closePage()
                    return
                }
                web.evaluateJavascript(
                    "window.dispatchEvent(new Event('easytier-android-back',{cancelable:true}))"
                ) { notHandled ->
                    if (notHandled != "false") closePage()
                }
            }
            private fun closePage() {
                isEnabled = false
                onBackPressedDispatcher.onBackPressed()
                isEnabled = true
            }
        })
    }

    private fun findWebView(view: View): WebView? {
        if (view is WebView) return view
        if (view is ViewGroup) {
            for (index in 0 until view.childCount) {
                findWebView(view.getChildAt(index))?.let { return it }
            }
        }
        return null
    }

    private fun publishFold() {
        val web = findWebView(window.decorView) ?: return
        val feature = foldingFeature
        val value = if (feature != null) {
            val origin = IntArray(2)
            web.getLocationInWindow(origin)
            val b = feature.bounds
            val horizontal = feature.orientation == FoldingFeature.Orientation.HORIZONTAL && feature.isSeparating
            "({x:(${b.left - origin[0]})/d,width:${b.width()}/d,height:${b.height()}/d,horizontal:$horizontal})"
        } else "null"
        web.evaluateJavascript(
            "(()=>{const d=window.devicePixelRatio||1;window.__easytierFold=$value;" +
                "window.dispatchEvent(new CustomEvent('easytier-fold',{detail:window.__easytierFold}))})()",
            null
        )
    }

    private fun initService() {
        val serviceIntent = Intent(this, MainForegroundService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(serviceIntent)
        } else {
            startService(serviceIntent)
        }
    }
}
