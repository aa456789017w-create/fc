package com.o7games.o7fc

import android.Manifest
import android.annotation.SuppressLint
import android.app.PictureInPictureParams
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.util.Rational
import android.view.View
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.o7games.o7fc.databinding.ActivityMainBinding
import java.lang.ref.WeakReference

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private var wakeLock: PowerManager.WakeLock? = null

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* handled gracefully */ }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        activeInstance = WeakReference(this)

        NotificationHelper.ensureChannels(this)
        requestNotificationPermissionIfNeeded()

        // Default daily market digest at 20:05 local time (post-content drop)
        DailyMarketDigestWorker.scheduleDaily(this, 20, 5)

        setupOledControls()
        setupWebView()
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    private fun setupOledControls() {
        binding.btnOledWake.setOnClickListener {
            binding.oledSaverOverlay.visibility = View.GONE
        }
        binding.btnOledStop.setOnClickListener {
            binding.oledSaverOverlay.visibility = View.GONE
            evaluateControl("stopAll")
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        val wv = binding.webView
        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(wv, true)

        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(true)
            builtInZoomControls = false
            userAgentString =
                "Mozilla/5.0 (Linux; Android 15; Pixel 9 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
        }

        wv.addJavascriptInterface(O7FCBridge(), "O7FCNative")
        wv.webChromeClient = WebChromeClient()
        wv.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                injectO7FCAssets()
            }
        }

        wv.loadUrl(EA_WEB_APP_URL)
    }

    private fun injectO7FCAssets() = runCatching {
        val css = assets.open("o7fc_ui.css").bufferedReader().use { it.readText() }
        val selectors = assets.open("selectors.json").bufferedReader().use { it.readText() }
        val solverJs = assets.open("o7fc_solver.js").bufferedReader().use { it.readText() }
        val engineJs = assets.open("o7fc_engine.js").bufferedReader().use { it.readText() }

        val encodedCss = org.json.JSONObject.quote(css)
        val bootstrap = """
            (function() {
                if (window.__O7FC_BOOTSTRAPPED__) return;
                window.__O7FC_BOOTSTRAPPED__ = true;
                var style = document.createElement('style');
                style.id = 'o7fc-injected-css';
                style.textContent = $encodedCss;
                document.head.appendChild(style);
                window.__O7FC_DEFAULT_SELECTORS__ = $selectors;
            })();
        """.trimIndent()

        binding.webView.evaluateJavascript(bootstrap, null)
        binding.webView.evaluateJavascript(solverJs, null)
        binding.webView.evaluateJavascript(engineJs, null)
    }.onFailure { it.printStackTrace() }

    fun evaluateControl(command: String) {
        runOnUiThread {
            binding.webView.evaluateJavascript(
                "window.O7FC && window.O7FC.control('$command');",
                null
            )
        }
    }

    override fun onDestroy() {
        if (activeInstance?.get() === this) activeInstance = null
        releaseWakeLock()
        super.onDestroy()
    }

    private fun acquireWakeLock() {
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "O7FC::RunnerWakeLock").apply {
            acquire(2 * 60 * 60 * 1000L)
        }
    }

    private fun releaseWakeLock() {
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
    }

    inner class O7FCBridge {
        private val prefs by lazy {
            getSharedPreferences("o7fc_store", Context.MODE_PRIVATE)
        }

        @JavascriptInterface
        fun saveConfig(key: String, jsonValue: String) {
            prefs.edit().putString(key, jsonValue).apply()
        }

        @JavascriptInterface
        fun loadConfig(key: String): String {
            return prefs.getString(key, "") ?: ""
        }

        @JavascriptInterface
        fun updateCoinBalance(coinsRaw: String, riskProfile: String) {
            val coins = coinsRaw.toDoubleOrNull()?.toLong()?.coerceAtLeast(0L) ?: 0L
            prefs.edit()
                .putLong("coin_balance", coins)
                .putString("risk_profile", riskProfile)
                .apply()
        }

        @JavascriptInterface
        fun startForegroundSession(title: String, status: String) {
            runOnUiThread { acquireWakeLock() }
            val intent = Intent(this@MainActivity, O7FCForegroundService::class.java).apply {
                action = O7FCForegroundService.ACTION_UPDATE
                putExtra(O7FCForegroundService.EXTRA_TITLE, title)
                putExtra(O7FCForegroundService.EXTRA_STATUS, status)
            }
            ContextCompat.startForegroundService(this@MainActivity, intent)
        }

        @JavascriptInterface
        fun updateSessionStatus(step: String, completed: Int, limit: Int) {
            val status = "$completed / $limit — $step"
            runOnUiThread {
                binding.oledStatusText.text = "$completed / $limit"
                binding.oledStepText.text = step
            }
            NotificationHelper.updateSessionNotification(
                this@MainActivity,
                "O7FC Active Runner",
                status
            )
        }

        @JavascriptInterface
        fun stopForegroundSession() {
            runOnUiThread {
                binding.oledSaverOverlay.visibility = View.GONE
                releaseWakeLock()
            }
            val intent = Intent(this@MainActivity, O7FCForegroundService::class.java)
                .setAction(O7FCForegroundService.ACTION_STOP)
            startService(intent)
        }

        @JavascriptInterface
        fun setOledSaver(enabled: Boolean) {
            runOnUiThread {
                binding.oledSaverOverlay.visibility = if (enabled) View.VISIBLE else View.GONE
                if (enabled) acquireWakeLock()
            }
        }

        @JavascriptInterface
        fun enterPipMode() {
            runOnUiThread {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    val params = PictureInPictureParams.Builder()
                        .setAspectRatio(Rational(9, 16))
                        .build()
                    enterPictureInPictureMode(params)
                }
            }
        }

        @JavascriptInterface
        fun requestBatteryExemption() {
            runOnUiThread {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                if (!pm.isIgnoringBatteryOptimizations(packageName)) {
                    val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                        data = Uri.parse("package:$packageName")
                    }
                    startActivity(intent)
                }
            }
        }

        @JavascriptInterface
        fun notifySpecialPull(playerName: String, rating: Int, cardType: String) {
            NotificationHelper.notifySpecialPull(this@MainActivity, playerName, rating, cardType)
        }

        @JavascriptInterface
        fun notifyCostWaste(sbcName: String, clubCost: Int, marketCost: Int) {
            NotificationHelper.notifyCostWaste(this@MainActivity, sbcName, clubCost, marketCost)
        }

        @JavascriptInterface
        fun scheduleDailyMarketDigest(hour: Int, minute: Int) {
            DailyMarketDigestWorker.scheduleDaily(this@MainActivity, hour, minute)
        }

        @JavascriptInterface
        fun runDailyDigestNow() {
            DailyMarketDigestWorker.runNow(this@MainActivity)
        }

        @JavascriptInterface
        fun getDailyDigest(): String {
            return prefs.getString("daily_market_digest", "") ?: ""
        }
    }

    companion object {
        const val EA_WEB_APP_URL = "https://www.ea.com/ea-sports-fc/ultimate-team/web-app/"
        private var activeInstance: WeakReference<MainActivity>? = null

        fun dispatchJsCommand(command: String) {
            activeInstance?.get()?.evaluateControl(command)
        }
    }
}
