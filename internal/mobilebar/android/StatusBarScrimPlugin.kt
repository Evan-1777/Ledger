package dev.mygo

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.graphics.Color
import android.os.Build
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject

/**
 * Draws non-interactive scrim views over Android system bar insets so modal
 * sheets and dialogs visually extend behind the status bar (and navigation bar
 * for centered dialogs) without altering WebView inset margins.
 */
class StatusBarScrimPlugin : MyGoPlugin {
    private var topScrim: View? = null
    private var bottomScrim: View? = null
    private var currentTopColor: Int = Color.TRANSPARENT
    private var currentBottomColor: Int = Color.TRANSPARENT
    private var topInitialized: Boolean = false
    private var bottomInitialized: Boolean = false

    override fun call(method: String, args: JSONObject, reply: PluginReply) {
        if (method != "setScrim") {
            reply.failure(PluginFailure("NoMethod", method))
            return
        }
        // Read as Long first so ARGB values above Int.MAX_VALUE (e.g. 0xB8171717) are not truncated.
        val topColor = args.optLong("topColor", 0L).toInt()
        val bottomColor = args.optLong("bottomColor", 0L).toInt()
        val animate = args.optBoolean("animate", true)

        if (topScrim == null || bottomScrim == null) {
            if (HostImpl.activity == null) {
                reply.success(null)
                return
            }
            ensureViews(HostImpl.root)
        }

        val top = topScrim
        val bottom = bottomScrim
        if (top != null && (!topInitialized || topColor != currentTopColor)) {
            topInitialized = true
            currentTopColor = topColor
            applyScrim(top, topColor, animate)
        }
        if (bottom != null && (!bottomInitialized || bottomColor != currentBottomColor)) {
            bottomInitialized = true
            currentBottomColor = bottomColor
            applyScrim(bottom, bottomColor, animate)
        }
        reply.success(null)
    }

    private fun ensureViews(root: FrameLayout) {
        val ctx = root.context
        if (topScrim == null) {
            val view = makeScrimView(ctx, Gravity.TOP, HostImpl.bars.top)
            ViewCompat.setOnApplyWindowInsetsListener(view) { v, insets ->
                val bars = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
                )
                updateHeight(v, bars.top)
                insets
            }
            view.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
                override fun onViewAttachedToWindow(v: View) {
                    disableContrastEnforcement()
                    ViewCompat.requestApplyInsets(v)
                    bottomScrim?.let { ViewCompat.requestApplyInsets(it) }
                }

                override fun onViewDetachedFromWindow(v: View) = Unit
            })
            root.addView(view)
            topScrim = view
        }
        if (bottomScrim == null) {
            val initialBottom = if (HostImpl.ime.bottom > 0) 0 else HostImpl.bars.bottom
            val view = makeScrimView(ctx, Gravity.BOTTOM, initialBottom)
            ViewCompat.setOnApplyWindowInsetsListener(view) { v, insets ->
                val bars = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
                )
                val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
                updateHeight(v, if (ime.bottom > 0) 0 else bars.bottom)
                insets
            }
            root.addView(view)
            bottomScrim = view
        }
        disableContrastEnforcement()
    }

    private fun makeScrimView(ctx: android.content.Context, gravity: Int, initialHeight: Int): View {
        return View(ctx).apply {
            isClickable = false
            isFocusable = false
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            translationZ = 1000f
            visibility = View.GONE
            alpha = 0f
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                initialHeight.coerceAtLeast(0),
                gravity
            )
        }
    }

    private fun updateHeight(view: View, targetHeight: Int) {
        val next = targetHeight.coerceAtLeast(0)
        val lp = view.layoutParams ?: return
        if (lp.height != next) {
            lp.height = next
            view.layoutParams = lp
        }
    }

    private fun disableContrastEnforcement() {
        val window = HostImpl.activity?.window ?: return
        if (Build.VERSION.SDK_INT >= 29) {
            window.isStatusBarContrastEnforced = false
            window.isNavigationBarContrastEnforced = false
        }
    }

    private fun applyScrim(view: View, color: Int, animate: Boolean) {
        view.animate().cancel()
        if (color == Color.TRANSPARENT) {
            if (!animate || view.visibility != View.VISIBLE || view.alpha == 0f) {
                view.alpha = 0f
                view.visibility = View.GONE
                return
            }
            view.animate()
                .alpha(0f)
                .setDuration(150L)
                .setListener(object : AnimatorListenerAdapter() {
                    override fun onAnimationEnd(animation: Animator) {
                        view.visibility = View.GONE
                        view.animate().setListener(null)
                    }
                })
                .start()
            return
        }

        val wasVisible = view.visibility == View.VISIBLE
        view.setBackgroundColor(color)
        view.visibility = View.VISIBLE
        ViewCompat.requestApplyInsets(view)
        if (!animate || (wasVisible && view.alpha >= 1f)) {
            view.alpha = 1f
            view.animate().setListener(null)
            return
        }
        view.animate()
            .alpha(1f)
            .setDuration(150L)
            .setListener(null)
            .start()
    }
}
