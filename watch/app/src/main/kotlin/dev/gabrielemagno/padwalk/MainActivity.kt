package dev.gabrielemagno.padwalk

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.util.Locale

// One round screen with the controls, laid out in fractions of its width so
// nothing falls off the edge of the circle. Scrolling down (finger or crown)
// reaches the session buttons and the sensor list.
class MainActivity : Activity() {
    private lateinit var scroll: ScrollView
    private lateinit var padPage: FrameLayout
    private lateinit var idlePage: LinearLayout
    private lateinit var pulse: TextView
    private lateinit var speed: TextView
    private lateinit var padLine: TextView
    private lateinit var primary: TextView
    private lateinit var stop: TextView
    private lateinit var walk: TextView
    private lateinit var today: TextView
    private lateinit var beat: TextView
    private lateinit var idleLine: TextView
    private lateinit var connect: TextView
    private lateinit var share: TextView
    private lateinit var status: TextView
    private lateinit var padButton: TextView
    private lateinit var toggle: TextView
    private lateinit var forget: TextView
    private var denied = false
    private var wanted: String? = null
    private var side = 0

    // A made-up pad to look at the layout with, whose buttons do nothing:
    // adb shell am start -n dev.gabrielemagno.padwalk/.MainActivity --ei preview 3
    private var preview: PadView? = null

    private val needed: List<String>
        get() = buildList {
            add(Manifest.permission.BODY_SENSORS)
            add(Manifest.permission.ACTIVITY_RECOGNITION)
            if (Build.VERSION.SDK_INT >= 31) {
                add(Manifest.permission.BLUETOOTH_ADVERTISE)
                add(Manifest.permission.BLUETOOTH_CONNECT)
                add(Manifest.permission.BLUETOOTH_SCAN)
            } else {
                add(Manifest.permission.ACCESS_FINE_LOCATION)
            }
            if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
        }

    private fun px(fraction: Float) = (side * fraction).toInt()

    private fun text(size: Float, bold: Boolean = false) = TextView(this).apply {
        // Sized to the screen so the layout holds on any watch; small text also
        // follows the wearer's font size setting, as far as the layout can take it.
        val scale = if (size < 0.1f) resources.configuration.fontScale.coerceIn(1f, 1.15f) else 1f
        setTextSize(TypedValue.COMPLEX_UNIT_PX, side * size * scale)
        if (bold) typeface = Typeface.create("sans-serif-condensed", Typeface.BOLD)
        gravity = Gravity.CENTER
        includeFontPadding = false
        setTextColor(INK)
    }

    // A filled button: a circle when `round`, a pill otherwise.
    private fun button(label: String, size: Float, color: Int, round: Boolean = false, onPress: () -> Unit) =
        text(size, bold = true).apply {
            text = label
            val shape = { tint: Int ->
                GradientDrawable().apply {
                    this.shape = if (round) GradientDrawable.OVAL else GradientDrawable.RECTANGLE
                    cornerRadius = side.toFloat()
                    setColor(tint)
                }
            }
            background = RippleDrawable(ColorStateList.valueOf(0x55FFFFFF), shape(color), shape(-1))
            isClickable = true
            isFocusable = false
            setOnClickListener {
                it.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                onPress()
            }
        }

    // A tap moves the speed by 0.1. Holding moves it to the next half km/h,
    // again and again until the finger lifts.
    private fun holdable(view: TextView, code: Int): TextView {
        val repeat = object : Runnable {
            override fun run() {
                view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                press(code)
                view.postDelayed(this, HOLD_REPEAT_MS)
            }
        }
        view.setOnLongClickListener {
            repeat.run()
            true
        }
        view.setOnTouchListener { _, event ->
            if (event.action == MotionEvent.ACTION_UP || event.action == MotionEvent.ACTION_CANCEL) view.removeCallbacks(repeat)
            false
        }
        return view
    }

    private fun press(code: Int) {
        if (preview != null) return
        SensorService.press?.invoke(code)
    }

    // Places a child in the page by fractions of the screen: centre x, top y, width, height.
    private fun FrameLayout.place(child: View, cx: Float, top: Float, width: Float, height: Float) {
        addView(
            child,
            FrameLayout.LayoutParams(px(width), px(height)).apply {
                leftMargin = px(cx - width / 2)
                topMargin = px(top)
            },
        )
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        side = minOf(resources.displayMetrics.widthPixels, resources.displayMetrics.heightPixels)

        // The pad: heart rate on top, speed between minus and plus, then the two actions.
        pulse = text(0.06f)
        speed = text(0.25f, bold = true)
        padLine = text(0.055f).apply { setTextColor(MUTED) }
        primary = button("Start", 0.075f, GO) { press(Protocol.PRIMARY) }
        stop = button("Stop", 0.075f, STOP_RED) { press(Protocol.STOP) }
        walk = text(0.055f)
        today = text(0.055f).apply { setTextColor(MUTED) }
        padPage = FrameLayout(this).apply {
            place(pulse, 0.5f, 0.07f, 0.5f, 0.08f)
            place(holdable(button("−", 0.13f, KEY, round = true) { press(Protocol.SLOWER) }, Protocol.SLOWER_HALF), 0.16f, 0.24f, 0.22f, 0.22f)
            place(speed, 0.5f, 0.17f, 0.44f, 0.27f)
            place(holdable(button("+", 0.13f, KEY, round = true) { press(Protocol.FASTER) }, Protocol.FASTER_HALF), 0.84f, 0.24f, 0.22f, 0.22f)
            place(padLine, 0.5f, 0.44f, 0.6f, 0.07f)
            place(primary, 0.36f, 0.535f, 0.46f, 0.21f)
            place(stop, 0.77f, 0.535f, 0.30f, 0.21f)
            place(walk, 0.5f, 0.765f, 0.7f, 0.07f)
            place(today, 0.5f, 0.84f, 0.6f, 0.07f)
        }

        // No pad in reach: the heart rate, and the way to get a pad.
        beat = text(0.25f, bold = true)
        idleLine = text(0.055f).apply { setTextColor(MUTED) }
        connect = button("Connect pad", 0.07f, GO) { onPadButton() }
        share = button("Share sensors", 0.06f, KEY) { onToggle() }
        idlePage = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(0, px(0.07f), 0, 0)
            addView(beat, LinearLayout.LayoutParams(px(0.6f), px(0.25f)))
            addView(idleLine, LinearLayout.LayoutParams(px(0.8f), px(0.11f)))
            addView(connect, LinearLayout.LayoutParams(px(0.62f), px(0.21f)).apply { topMargin = px(0.02f) })
            addView(share, LinearLayout.LayoutParams(px(0.52f), px(0.21f)).apply { topMargin = px(0.02f) })
        }
        val page = FrameLayout(this).apply {
            addView(padPage, FrameLayout.LayoutParams(side, side))
            addView(idlePage, FrameLayout.LayoutParams(side, side))
        }

        // Below the fold.
        status = text(0.055f)
        padButton = button("Disconnect pad", 0.06f, KEY) { onPadButton() }
        toggle = button("End session", 0.06f, KEY) { onToggle() }
        forget = button("Forget pad", 0.06f, KEY) {
            startService(Intent(this, SensorService::class.java).setAction(SensorService.ACTION_FORGET))
        }
        val sensors = TextView(this).apply {
            textSize = 12f
            setTextColor(MUTED)
            text = SensorService.describeSensors(this@MainActivity)
        }
        val below = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(px(0.1f), 0, px(0.1f), px(0.3f))
            addView(status, LinearLayout.LayoutParams(px(0.8f), LinearLayout.LayoutParams.WRAP_CONTENT))
            addView(padButton, LinearLayout.LayoutParams(px(0.6f), px(0.21f)).apply { topMargin = px(0.05f) })
            addView(toggle, LinearLayout.LayoutParams(px(0.6f), px(0.21f)).apply { topMargin = px(0.04f); bottomMargin = px(0.04f) })
            addView(forget, LinearLayout.LayoutParams(px(0.6f), px(0.21f)).apply { bottomMargin = px(0.08f) })
            addView(sensors)
        }
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(page, LinearLayout.LayoutParams(side, side))
            addView(below)
        }
        scroll = ScrollView(this).apply {
            addView(column)
            // The crown scrolls whichever view has focus.
            isFocusable = true
            isFocusableInTouchMode = true
            setOnGenericMotionListener { view, event ->
                val turned = event.action == MotionEvent.ACTION_SCROLL && event.isFromSource(InputDevice.SOURCE_ROTARY_ENCODER)
                if (turned) {
                    val pixels = -event.getAxisValue(MotionEvent.AXIS_SCROLL) * ViewConfiguration.get(context).scaledVerticalScrollFactor
                    view.scrollBy(0, pixels.toInt())
                }
                turned
            }
        }
        setContentView(scroll)
        val shown = if (BuildConfig.DEBUG) intent.getIntExtra("preview", 0) else 0
        if (shown > 0) preview = PadView(shown, 3200, 3500, 1240, 2000, true)
        // Lets a computer start a session: adb shell am start -n dev.gabrielemagno.padwalk/.MainActivity --ez start true
        if (BuildConfig.DEBUG && intent.getBooleanExtra("start", false) && !SensorService.state.running) onToggle()
    }

    override fun onResume() {
        super.onResume()
        SensorService.onChange = ::render
        scroll.requestFocus()
        render()
    }

    override fun onPause() {
        SensorService.onChange = null
        super.onPause()
    }

    // The watch's extra side button starts, pauses and resumes the belt while
    // this screen is open. (The crown's own press belongs to the system.)
    // Swallowed with its key-down, so the system's own action for the button does not also run.
    override fun onKeyUp(keyCode: Int, event: KeyEvent): Boolean =
        (keyCode in SIDE_KEYS && padPage.visibility == View.VISIBLE) || super.onKeyUp(keyCode, event)

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        Log.i("PadSensors", "key ${KeyEvent.keyCodeToString(keyCode)}")
        // Which code the button sends differs between watches; this one's hardware reports volume keys.
        val side = keyCode in SIDE_KEYS && padPage.visibility == View.VISIBLE
        if (!side) return super.onKeyDown(keyCode, event)
        if (event.repeatCount == 0 && primary.isEnabled) {
            scroll.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
            press(Protocol.PRIMARY)
        }
        return true
    }

    private fun kmh(metresAnHour: Int) = String.format(Locale.US, "%.1f", metresAnHour / 1000f)

    private fun km(metres: Int) = String.format(Locale.US, "%.2f", metres / 1000f)

    private fun able(view: TextView, on: Boolean) {
        view.isEnabled = on
        view.alpha = if (on) 1f else 0.4f
    }

    private fun render() {
        val s = SensorService.state
        val pad = preview ?: s.pad?.takeIf { s.running && it.state != Protocol.PAD_OFF }
        val heart = if (s.running && s.heartRate > 0) "${s.heartRate}" else "–"
        padPage.visibility = if (pad == null) View.GONE else View.VISIBLE
        idlePage.visibility = if (pad == null) View.VISIBLE else View.GONE

        if (pad != null) {
            val moving = pad.state == Protocol.PAD_RUNNING || pad.state == Protocol.PAD_STARTING
            pulse.text = "$heart bpm"
            speed.text = kmh(if (moving) pad.speed else pad.target)
            padLine.text = when (pad.state) {
                Protocol.PAD_RUNNING -> "km/h, target ${kmh(pad.target)}"
                Protocol.PAD_STARTING -> "km/h, starting"
                Protocol.PAD_PAUSED -> "km/h target, paused"
                else -> "km/h target"
            }
            primary.text = when (pad.state) {
                Protocol.PAD_RUNNING -> "Pause"
                Protocol.PAD_PAUSED -> "Resume"
                Protocol.PAD_STARTING -> "Starting"
                else -> "Start"
            }
            (primary.background as RippleDrawable).getDrawable(0).setTint(if (pad.state == Protocol.PAD_RUNNING) HOLD else GO)
            able(primary, pad.state != Protocol.PAD_STARTING)
            able(stop, pad.state != Protocol.PAD_STOPPED)
            walk.text = if (pad.direct && s.walkSeconds > 0) {
                "${s.walkSeconds / 60}:${"%02d".format(s.walkSeconds % 60)}, ${km(s.walkMetres)} km"
            } else {
                ""
            }
            today.text = if (pad.today >= pad.goal) {
                "Today ${km(pad.today)} km, goal met"
            } else {
                "Today ${km(pad.today)} of ${km(pad.goal)} km"
            }
        } else {
            beat.text = heart
            beat.setTextColor(if (s.peers > 0) LINKED else INK)
            idleLine.text = when {
                denied -> "Allow sensors and Bluetooth"
                s.padNote.isNotEmpty() -> s.padNote
                !s.running -> "beats a minute"
                s.peers > 0 -> "bpm, dashboard connected"
                else -> "beats a minute"
            }
            connect.text = when (s.padLink) {
                PadLink.SEARCHING -> "Searching"
                PadLink.CONNECTING -> "Connecting"
                else -> "Connect pad"
            }
            share.visibility = if (s.running) View.GONE else View.VISIBLE
        }

        val moving = pad?.direct == true && pad.state != Protocol.PAD_STOPPED
        padButton.visibility = if (s.padLink == PadLink.ON) View.VISIBLE else View.GONE
        able(padButton, !moving)
        toggle.visibility = if (s.running) View.VISIBLE else View.GONE
        able(toggle, !moving)
        forget.visibility = if (s.running && s.padKnown && s.padLink == PadLink.OFF) View.VISIBLE else View.GONE
        status.text = when {
            denied -> "Allow sensors and Bluetooth to share them."
            !s.running -> ""
            else -> buildString {
                if (s.padNote.isNotEmpty()) append("${s.padNote}\n")
                append("${s.steps} steps\n")
                append(
                    when {
                        pad?.direct == true -> "Pad connected to the watch"
                        s.peers == 0 -> "Waiting for the dashboard"
                        pad == null -> "Dashboard connected, pad is not"
                        else -> "Dashboard connected"
                    },
                )
                if (s.note.isNotEmpty()) append("\n${s.note}")
            }
        }
    }

    private fun onToggle() {
        if (SensorService.state.running) {
            startService(Intent(this, SensorService::class.java).setAction(SensorService.ACTION_STOP))
            return
        }
        begin(null)
    }

    private fun onPadButton() {
        if (SensorService.state.padLink == PadLink.OFF) {
            begin(SensorService.ACTION_PAD)
        } else {
            startService(Intent(this, SensorService::class.java).setAction(SensorService.ACTION_PAD_OFF))
        }
    }

    // Starts the session if it is not running, then carries out `action`.
    private fun begin(action: String?) {
        wanted = action
        val missing = needed.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isEmpty()) share() else requestPermissions(missing.toTypedArray(), 1)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, results: IntArray) {
        // Notifications are optional: the session runs without its notice showing.
        // Asked of the system again: a dismissed request comes back with no results at all.
        denied = needed.any { it != Manifest.permission.POST_NOTIFICATIONS && checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (denied) render() else share()
    }

    private companion object {
        const val INK = 0xFFE9EDF0.toInt()
        const val MUTED = 0xFF9BA6AF.toInt()
        const val LINKED = 0xFF54C7A5.toInt()
        const val GO = 0xFF1B7F65.toInt()
        const val HOLD = 0xFFA8690F.toInt()
        const val STOP_RED = 0xFFC2301C.toInt()
        const val KEY = 0xFF2A3138.toInt()
        const val HOLD_REPEAT_MS = 450L
        val SIDE_KEYS = setOf(
            KeyEvent.KEYCODE_STEM_1,
            KeyEvent.KEYCODE_STEM_2,
            KeyEvent.KEYCODE_STEM_3,
            KeyEvent.KEYCODE_VOLUME_UP,
            KeyEvent.KEYCODE_VOLUME_DOWN,
        )
    }

    private fun share() {
        denied = false
        startForegroundService(Intent(this, SensorService::class.java).setAction(wanted))
        wanted = null
    }
}
