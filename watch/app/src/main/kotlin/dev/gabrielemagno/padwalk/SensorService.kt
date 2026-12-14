package dev.gabrielemagno.padwalk

import android.annotation.SuppressLint
import android.app.PendingIntent
import androidx.core.app.NotificationCompat
import androidx.wear.ongoing.OngoingActivity
import androidx.wear.ongoing.Status
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.BluetoothLeAdvertiser
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.ParcelUuid
import android.os.PowerManager
import android.util.Log
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Calendar
import java.util.UUID
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

// What the dashboard says the pad is doing. Speeds in metres an hour.
// `direct` is true when the watch itself holds the pad's Bluetooth link.
data class PadView(val state: Int, val speed: Int, val target: Int, val today: Int, val goal: Int, val direct: Boolean = false)

data class Sharing(
    val running: Boolean = false,
    val heartRate: Int = 0,
    val steps: Int = 0,
    val peers: Int = 0,
    val note: String = "",
    val pad: PadView? = null,
    val padLink: Int = PadLink.OFF,
    val padNote: String = "",
    val padKnown: Boolean = false,
    val walkSeconds: Int = 0,
    val walkMetres: Int = 0,
)

// A walk in progress on the watch's own link to the pad.
private class Run(val start: Long, val stepsAtStart: Int) {
    var end = start
    var seconds = 0.0
    var distance = 0L
    var padSteps = 0L
    var kcal = 0L
    var topSpeed = 0
    var beats = 0.0
    var heartSeconds = 0.0
    var maxHeart = 0
    var watchSteps = 0
}

// Reads the watch's sensors and serves them to one or more Bluetooth centrals
// while a session runs. The activity checks permissions before starting it.
@SuppressLint("MissingPermission")
class SensorService : Service(), SensorEventListener {

    companion object {
        const val ACTION_STOP = "dev.gabrielemagno.padwalk.STOP"
        const val ACTION_PAD = "dev.gabrielemagno.padwalk.PAD"
        const val ACTION_PAD_OFF = "dev.gabrielemagno.padwalk.PAD_OFF"
        const val ACTION_FORGET = "dev.gabrielemagno.padwalk.FORGET"
        private const val MIN_WALK_SECONDS = 30
        private const val RESUME_MS = 120_000L
        private const val RECONNECT_MS = 1500L
        private const val KEPT_WALKS = 30
        private const val DEFAULT_GOAL = 2000
        private const val CHANNEL = "session"
        private const val G = 9.80665f

        var state = Sharing()
            private set
        var onChange: (() -> Unit)? = null

        // Sends a remote-control command to the dashboard. Null while no session runs.
        var press: ((Int) -> Unit)? = null
            private set

        fun describeSensors(context: Context): String =
            context.getSystemService(SensorManager::class.java)
                .getSensorList(Sensor.TYPE_ALL)
                .joinToString("\n") { "${it.type} ${it.stringType} | ${it.name} | ${it.vendor}" }
    }

    private val main = Handler(Looper.getMainLooper())
    private lateinit var sensors: SensorManager
    private var wakeLock: PowerManager.WakeLock? = null

    private var server: BluetoothGattServer? = null
    private var advertiser: BluetoothLeAdvertiser? = null
    private val pendingServices = ArrayDeque<BluetoothGattService>()
    private val connected = mutableSetOf<BluetoothDevice>()
    private val subscribers = mutableMapOf<UUID, MutableSet<BluetoothDevice>>()
    private val mtu = mutableMapOf<BluetoothDevice, Int>()

    private lateinit var heartRate: BluetoothGattCharacteristic
    private lateinit var steps: BluetoothGattCharacteristic
    private lateinit var accel: BluetoothGattCharacteristic
    private lateinit var vitals: BluetoothGattCharacteristic
    private lateinit var remote: BluetoothGattCharacteristic
    private lateinit var live: BluetoothGattCharacteristic
    private var liveSent = ByteArray(0)
    private var pressCount = 0

    private lateinit var padLink: PadLink
    private lateinit var prefs: SharedPreferences
    private var padStatus: PadProtocol.Status? = null
    private var padFrameAt = 0L
    private var target = 2000
    private var run: Run? = null
    private var walks = JSONArray()
    private var walksPage = 0

    private var counterBase = -1f
    private var accelOn = false
    private var accelIndex = 0
    private var accelBatch = ByteBuffer.allocate(0)
    private var sensorText = ByteArray(0)
    private var sensorPage = 0

    private fun update(change: (Sharing) -> Sharing) {
        state = change(state)
        onChange?.invoke()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
        } else {
            if (!state.running) begin()
            when (intent?.action) {
                ACTION_PAD -> padLink.connect()
                ACTION_PAD_OFF -> padLink.close()
                ACTION_FORGET -> {
                    prefs.edit().remove("padAddress").apply()
                    padLink.known = null
                    update { it.copy(padKnown = false, padNote = "") }
                }
            }
        }
        return START_NOT_STICKY
    }

    private fun begin() {
        val notices = getSystemService(NotificationManager::class.java)
        notices.createNotificationChannel(NotificationChannel(CHANNEL, "Sharing session", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_session)
            .setContentTitle("Padwalk session")
            .setContentText("Sharing sensors. Tap to open.")
            .setCategory(NotificationCompat.CATEGORY_WORKOUT)
            .setContentIntent(open)
            .setOngoing(true)
        // Shown on the watch face and in recents while the session runs, and a tap leads back here.
        OngoingActivity.Builder(applicationContext, 1, builder)
            .setStaticIcon(R.drawable.ic_session)
            .setTouchIntent(open)
            .setStatus(Status.Builder().addTemplate("Session running").build())
            .build()
            .apply(applicationContext)
        val notice = builder.build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(1, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH or ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
        } else {
            startForeground(1, notice)
        }

        // Step and heart-rate events stop arriving once the watch dozes.
        wakeLock = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "pad:session")
            .apply { acquire(4 * 60 * 60 * 1000L) }

        sensors = getSystemService(SensorManager::class.java)
        prefs = getSharedPreferences("pad", Context.MODE_PRIVATE)
        walks = try {
            JSONArray(prefs.getString("walks", "[]"))
        } catch (_: JSONException) {
            JSONArray()
        }
        padLink = PadLink(this, main, ::onPadLink, ::onPadStatus)
        padLink.known = prefs.getString("padAddress", null)
        sensorText = describeSensors(this).toByteArray()
        state = Sharing(running = true, padKnown = padLink.known != null)
        counterBase = -1f

        val missing = mutableListOf<String>()
        sensors.getDefaultSensor(Sensor.TYPE_HEART_RATE)
            ?.let { sensors.registerListener(this, it, SensorManager.SENSOR_DELAY_FASTEST) }
            ?: missing.add("heart rate")
        (sensors.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR) ?: sensors.getDefaultSensor(Sensor.TYPE_STEP_COUNTER))
            ?.let { sensors.registerListener(this, it, SensorManager.SENSOR_DELAY_FASTEST) }
            ?: missing.add("steps")

        sensors.getSensorList(Sensor.TYPE_ALL)
            .filter { s -> !s.isWakeUpSensor && Protocol.VITAL_TYPES.any { s.stringType.endsWith(it) } }
            .forEach { sensors.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL) }

        val problem = openBluetooth()
        press = { command ->
            // The count lets the dashboard drop a press delivered twice.
            if (padLink.link == PadLink.ON) {
                drive(command)
            } else {
                pressCount = (pressCount + 1) and 0xff
                push(remote, byteArrayOf(pressCount.toByte(), command.toByte()))
            }
        }
        update { it.copy(note = listOfNotNull(problem, missing.takeIf { m -> m.isNotEmpty() }?.let { m -> "No sensor: ${m.joinToString()}" }).joinToString("\n")) }
    }

    override fun onDestroy() {
        if (state.running) {
            // The session never ends with the belt left running by this watch.
            padLink.close(stopBelt = padStatus?.let { it.state != Protocol.PAD_STOPPED } == true)
            main.removeCallbacks(closeAbandonedRun)
            main.removeCallbacks(reconnect)
            closeRun()
            sensors.unregisterListener(this)
            try {
                advertiser?.stopAdvertising(advertising)
                server?.close()
            } catch (_: RuntimeException) {
            }
            wakeLock?.takeIf { it.isHeld }?.release()
        }
        press = null
        state = Sharing()
        onChange?.invoke()
        super.onDestroy()
    }

    // The pad, driven from the watch

    // The pad starts at a speed of its own. Once a start asked for here has the
    // belt running, the target is sent, as plus or minus would.
    private var targetOwed = false

    private fun start() {
        targetOwed = true
        padLink.queue(PadProtocol.Kind.START, target)
    }

    private fun drive(command: Int, speed: Int = 0) {
        val status = padStatus
        when (command) {
            Protocol.STOP -> {
                targetOwed = false
                padLink.queue(PadProtocol.Kind.STOP, target)
            }
            Protocol.PRIMARY -> when (status?.state) {
                Protocol.PAD_RUNNING -> padLink.queue(PadProtocol.Kind.PAUSE, target)
                Protocol.PAD_STOPPED, Protocol.PAD_PAUSED -> start()
                else -> Unit
            }
            Protocol.START -> if (status?.state == Protocol.PAD_STOPPED || status?.state == Protocol.PAD_PAUSED) start()
            Protocol.PAUSE -> if (status?.state == Protocol.PAD_RUNNING) padLink.queue(PadProtocol.Kind.PAUSE, target)
            Protocol.FASTER, Protocol.SLOWER, Protocol.FASTER_HALF, Protocol.SLOWER_HALF, Protocol.SET_TARGET -> {
                val next = when (command) {
                    Protocol.SET_TARGET -> speed
                    Protocol.FASTER -> target + 100
                    Protocol.SLOWER -> target - 100
                    Protocol.FASTER_HALF -> Math.floorDiv(target, 500) * 500 + 500
                    else -> -Math.floorDiv(-target, 500) * 500 - 500
                }
                target = PadProtocol.clampSpeed(next, status?.maxSpeed ?: PadProtocol.DEFAULT_MAX_SPEED)
                if (status?.state == Protocol.PAD_RUNNING) padLink.queue(PadProtocol.Kind.SPEED, target)
                showPad()
            }
        }
    }

    private fun onPadLink(link: Int, note: String) {
        val moving = padStatus?.let { it.state != Protocol.PAD_STOPPED } == true
        if (link == PadLink.OFF) {
            targetOwed = false
            padStatus = null
            // The walk stays open for a while: reconnecting to a moving belt continues it.
            if (run != null) {
                main.postDelayed(closeAbandonedRun, RESUME_MS)
                // A link lost mid-walk is looked for again, for as long as the walk is kept open.
                main.removeCallbacks(reconnect)
                main.postDelayed(reconnect, RECONNECT_MS)
            }
        } else {
            main.removeCallbacks(closeAbandonedRun)
        }
        if (link == PadLink.OFF) tellDashboard()
        val warning = if (link == PadLink.OFF && moving) " The belt may still be moving: reconnect, or stop it with its remote." else ""
        update {
            it.copy(
                padLink = link,
                padNote = if (note.isEmpty()) "" else note + warning,
                pad = if (link == PadLink.OFF && it.pad?.direct == true) null else it.pad,
            )
        }
    }

    private val reconnect = Runnable {
        if (run != null && state.running && padLink.link == PadLink.OFF) padLink.connect()
    }

    private val closeAbandonedRun = Runnable {
        if (padLink.link != PadLink.ON) {
            closeRun()
            update { it.copy(walkSeconds = 0, walkMetres = 0) }
        }
    }

    private fun gained(before: Long, after: Long) = if (after >= before) after - before else after

    private fun onPadStatus(cur: PadProtocol.Status) {
        // The first pad that answers becomes this watch's pad.
        if (padLink.known == null) {
            padLink.known = padLink.address
            prefs.edit().putString("padAddress", padLink.known).apply()
            update { it.copy(padKnown = true) }
        }
        val now = System.currentTimeMillis()
        val prev = padStatus
        val moving = cur.state != Protocol.PAD_STOPPED
        if (prev == null && cur.state == Protocol.PAD_RUNNING) target = cur.speed
        target = PadProtocol.clampSpeed(target, cur.maxSpeed)
        if (targetOwed && cur.state == Protocol.PAD_RUNNING) {
            targetOwed = false
            if (cur.speed != target) padLink.queue(PadProtocol.Kind.SPEED, target)
        }

        var open = run
        if (open != null || moving) {
            // To the whole second: the dashboard is told the start in seconds and must find the same walk.
            if (open == null) open = Run(now / 1000 * 1000, state.steps)
            if (prev != null) {
                val seconds = if (cur.state == Protocol.PAD_RUNNING) ((now - padFrameAt) / 1000.0).coerceIn(0.0, 5.0) else 0.0
                open.seconds += seconds
                open.distance += gained(prev.distance, cur.distance)
                open.padSteps += gained(prev.steps, cur.steps)
                open.kcal += gained(prev.kcal.toLong(), cur.kcal.toLong())
                if (seconds > 0 && state.heartRate > 0) {
                    open.beats += state.heartRate * seconds
                    open.heartSeconds += seconds
                    open.maxHeart = maxOf(open.maxHeart, state.heartRate)
                }
            }
            open.end = now
            open.topSpeed = maxOf(open.topSpeed, cur.speed)
            open.watchSteps = (state.steps - open.stepsAtStart).coerceAtLeast(0)
            run = open
            if (!moving) closeRun()
        }
        padStatus = cur
        padFrameAt = now
        showPad()
    }

    // Saves the open walk, in the dashboard's record format, if it is long enough to count.
    private fun closeRun() {
        val done = run ?: return
        run = null
        if (done.seconds < MIN_WALK_SECONDS) return
        val record = JSONObject()
            .put("start", done.start)
            .put("end", done.end)
            .put("seconds", Math.round(done.seconds))
            .put("distance", done.distance)
            .put("steps", if (done.watchSteps > 0) done.watchSteps.toLong() else done.padSteps)
            .put("stepsEstimated", false)
            .put("stepSource", if (done.watchSteps > 0) "watch" else "pad")
            .put("heartRate", if (done.heartSeconds > 0) Math.round(done.beats / done.heartSeconds) else JSONObject.NULL)
            .put("maxHeartRate", if (done.maxHeart > 0) done.maxHeart else JSONObject.NULL)
            .put("kcal", done.kcal)
            .put("kcalSource", "pad")
            .put("topSpeed", done.topSpeed)
            .put("recordedBy", "watch")
        val kept = JSONArray()
        for (i in maxOf(0, walks.length() - KEPT_WALKS + 1) until walks.length()) kept.put(walks.get(i))
        kept.put(record)
        walks = kept
        prefs.edit().putString("walks", walks.toString()).apply()
    }

    // Today's metres: what the dashboard last reported, plus walks the watch
    // recorded since then. The dashboard's figure already holds earlier ones.
    private fun todayMetres(): Int {
        val midnight = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }.timeInMillis
        val reportedAt = prefs.getLong("reportedAt", 0)
        var metres = if (reportedAt >= midnight) prefs.getInt("reported", 0).toLong() else 0L
        val since = maxOf(reportedAt, midnight)
        for (i in 0 until walks.length()) {
            val walk = walks.optJSONObject(i) ?: continue
            if (walk.optLong("start") >= since) metres += walk.optLong("distance")
        }
        run?.let { if (it.end >= since) metres += it.distance }
        return metres.toInt()
    }

    // What the pad and the walk are doing, for a dashboard following along.
    private fun tellDashboard() {
        val next = liveBytes()
        if (next.contentEquals(liveSent)) return
        liveSent = next
        push(live, next)
    }

    private fun liveBytes(): ByteArray {
        val status = padStatus
        val walk = run
        val bytes = ByteBuffer.allocate(Protocol.LIVE_BYTES).order(ByteOrder.LITTLE_ENDIAN)
        if (status != null) {
            val short = { n: Long -> n.coerceIn(0, 0xffff).toInt().toShort() }
            bytes.put(status.state.toByte())
            bytes.putShort(status.speed.toShort())
            bytes.putShort(target.toShort())
            bytes.putShort(status.maxSpeed.toShort())
            bytes.putInt(((walk?.start ?: 0L) / 1000).toInt())
            bytes.putShort(short(Math.round(walk?.seconds ?: 0.0)))
            bytes.putShort(short(walk?.distance ?: 0L))
            bytes.putShort(short(walk?.let { if (it.watchSteps > 0) it.watchSteps.toLong() else it.padSteps } ?: 0L))
            bytes.putShort(short(walk?.kcal ?: 0L))
            bytes.put((walk?.takeIf { it.heartSeconds > 0 }?.let { Math.round(it.beats / it.heartSeconds) } ?: 0L).coerceIn(0, 255).toByte())
        }
        return bytes.array()
    }

    private fun showPad() {
        tellDashboard()
        val status = padStatus ?: return
        val view = PadView(status.state, status.speed, target, todayMetres(), prefs.getInt("goal", DEFAULT_GOAL), direct = true)
        update { it.copy(pad = view, walkSeconds = run?.seconds?.toInt() ?: 0, walkMetres = run?.distance?.toInt() ?: 0) }
    }

    // Sensors

    override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) = Unit

    override fun onSensorChanged(event: SensorEvent) {
        when (event.sensor.type) {
            Sensor.TYPE_HEART_RATE -> {
                val bpm = event.values[0].toInt()
                if (bpm <= 0 || event.accuracy == SensorManager.SENSOR_STATUS_NO_CONTACT) return
                update { it.copy(heartRate = bpm) }
                push(heartRate, byteArrayOf(0, bpm.coerceAtMost(255).toByte()))
            }
            Sensor.TYPE_STEP_DETECTOR -> stepsAre(state.steps + 1)
            Sensor.TYPE_STEP_COUNTER -> {
                if (counterBase < 0) counterBase = event.values[0]
                stepsAre((event.values[0] - counterBase).toInt())
            }
            Sensor.TYPE_ACCELEROMETER -> onAccel(event.values)
            else -> {
                Log.i("PadSensors", "${event.sensor.stringType} accuracy=${event.accuracy} ${event.values.joinToString()}")
                val bytes = ByteBuffer.allocate(16).order(ByteOrder.LITTLE_ENDIAN).putInt(event.sensor.type)
                for (i in 0 until 3) bytes.putFloat(event.values.getOrElse(i) { Float.NaN })
                push(vitals, bytes.array())
            }
        }
    }

    private fun stepBytes() = ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(state.steps).array()

    private fun stepsAre(count: Int) {
        if (count == state.steps) return
        update { it.copy(steps = count) }
        push(steps, stepBytes())
    }

    private fun onAccel(values: FloatArray) {
        if (!accelBatch.hasRemaining()) {
            if (accelBatch.capacity() > 0) push(accel, accelBatch.array())
            // Sized for the smallest link among the subscribers: 3 bytes of
            // notification header, 2 of sample index, 6 per sample.
            val room = (subscribers[Protocol.ACCEL].orEmpty().minOfOrNull { mtu[it] ?: 23 } ?: 23) - 3
            val samples = ((room - 2) / 6).coerceIn(1, 40)
            accelBatch = ByteBuffer.allocate(2 + samples * 6).order(ByteOrder.LITTLE_ENDIAN)
            accelBatch.putShort(accelIndex.toShort())
        }
        for (v in values.take(3)) accelBatch.putShort((v / G * 1000).toInt().coerceIn(-32768, 32767).toShort())
        accelIndex++
    }

    // The accelerometer only runs while someone listens to it.
    private fun syncAccel() {
        val wanted = subscribers[Protocol.ACCEL].orEmpty().isNotEmpty()
        if (wanted == accelOn) return
        accelOn = wanted
        accelBatch = ByteBuffer.allocate(0)
        val sensor = sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) ?: return
        if (wanted) sensors.registerListener(this, sensor, 1_000_000 / Protocol.ACCEL_HZ) else sensors.unregisterListener(this, sensor)
    }

    // Bluetooth

    private fun characteristic(id: UUID, properties: Int, permissions: Int) =
        BluetoothGattCharacteristic(id, properties, permissions).apply {
            if (properties and BluetoothGattCharacteristic.PROPERTY_NOTIFY != 0) {
                addDescriptor(
                    BluetoothGattDescriptor(
                        Protocol.SUBSCRIPTION,
                        BluetoothGattDescriptor.PERMISSION_READ or BluetoothGattDescriptor.PERMISSION_WRITE,
                    ),
                )
            }
        }

    private fun openBluetooth(): String? {
        val adapter = getSystemService(BluetoothManager::class.java).adapter
        val notify = BluetoothGattCharacteristic.PROPERTY_NOTIFY
        val read = BluetoothGattCharacteristic.PROPERTY_READ
        val write = BluetoothGattCharacteristic.PROPERTY_WRITE
        heartRate = characteristic(Protocol.HEART_RATE, notify, 0)
        steps = characteristic(Protocol.STEPS, read or notify, BluetoothGattCharacteristic.PERMISSION_READ)
        accel = characteristic(Protocol.ACCEL, notify, 0)
        vitals = characteristic(Protocol.VITALS, notify, 0)
        remote = characteristic(Protocol.REMOTE, notify, 0)
        live = characteristic(Protocol.LIVE, read or notify, BluetoothGattCharacteristic.PERMISSION_READ)
        val command = characteristic(Protocol.COMMAND, write, BluetoothGattCharacteristic.PERMISSION_WRITE)
        val pad = characteristic(Protocol.PAD, write, BluetoothGattCharacteristic.PERMISSION_WRITE)
        val log = characteristic(
            Protocol.WALKS,
            read or write,
            BluetoothGattCharacteristic.PERMISSION_READ or BluetoothGattCharacteristic.PERMISSION_WRITE,
        )
        val list = characteristic(
            Protocol.SENSORS,
            read or write,
            BluetoothGattCharacteristic.PERMISSION_READ or BluetoothGattCharacteristic.PERMISSION_WRITE,
        )
        // Checked only now: the sensors report into the characteristics whether or not anything can listen.
        if (adapter == null || !adapter.isEnabled) return "Bluetooth is off. Turn it on, then end and restart the session."
        pendingServices.clear()
        pendingServices.add(
            BluetoothGattService(Protocol.HEART_RATE_SERVICE, BluetoothGattService.SERVICE_TYPE_PRIMARY).apply { addCharacteristic(heartRate) },
        )
        pendingServices.add(
            BluetoothGattService(Protocol.SENSOR_SERVICE, BluetoothGattService.SERVICE_TYPE_PRIMARY).apply {
                addCharacteristic(steps)
                addCharacteristic(accel)
                addCharacteristic(vitals)
                addCharacteristic(list)
                addCharacteristic(remote)
                addCharacteristic(live)
                addCharacteristic(command)
                addCharacteristic(pad)
                addCharacteristic(log)
            },
        )
        server = getSystemService(BluetoothManager::class.java).openGattServer(this, gatt) ?: return "Bluetooth server unavailable"
        // Services must be added one at a time: the next goes in onServiceAdded.
        server?.addService(pendingServices.removeFirst())

        advertiser = adapter.bluetoothLeAdvertiser ?: return "This watch cannot advertise"
        advertise(withName = true)
        return null
    }

    private var namedAdvert = true

    private fun advertise(withName: Boolean) {
        namedAdvert = withName
        val settings = AdvertiseSettings.Builder()
            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
            .setConnectable(true)
            .build()
        val data = AdvertiseData.Builder().addServiceUuid(ParcelUuid(Protocol.HEART_RATE_SERVICE)).build()
        val response = AdvertiseData.Builder().setIncludeDeviceName(withName).build()
        advertiser?.startAdvertising(settings, data, response, advertising)
    }

    private val advertising = object : AdvertiseCallback() {
        override fun onStartFailure(errorCode: Int) {
            main.post {
                // A long watch name does not fit in the advert.
                if (errorCode == ADVERTISE_FAILED_DATA_TOO_LARGE && namedAdvert) {
                    advertise(withName = false)
                } else if (errorCode != ADVERTISE_FAILED_ALREADY_STARTED) {
                    update { it.copy(note = "Advertising failed ($errorCode)") }
                }
            }
        }
    }

    private fun push(target: BluetoothGattCharacteristic, value: ByteArray) {
        val gattServer = server ?: return
        for (device in subscribers[target.uuid].orEmpty().toList()) {
            try {
                if (Build.VERSION.SDK_INT >= 33) {
                    gattServer.notifyCharacteristicChanged(device, target, false, value)
                } else {
                    @Suppress("DEPRECATION")
                    target.value = value
                    @Suppress("DEPRECATION")
                    gattServer.notifyCharacteristicChanged(device, target, false)
                }
            } catch (_: RuntimeException) {
            }
        }
    }

    private fun page(text: ByteArray, number: Int): ByteArray {
        val from = (number * Protocol.SENSOR_PAGE).coerceAtMost(text.size)
        return text.copyOfRange(from, (from + Protocol.SENSOR_PAGE).coerceAtMost(text.size))
    }

    // Bluetooth calls back on its own threads: everything hops to the main thread.
    private val gatt = object : BluetoothGattServerCallback() {
        override fun onServiceAdded(status: Int, service: BluetoothGattService) {
            main.post { pendingServices.removeFirstOrNull()?.let { server?.addService(it) } }
        }

        override fun onConnectionStateChange(device: BluetoothDevice, status: Int, newState: Int) {
            main.post {
                if (newState == BluetoothProfile.STATE_CONNECTED) {
                    connected.add(device)
                } else {
                    connected.remove(device)
                    mtu.remove(device)
                    subscribers.values.forEach { it.remove(device) }
                    syncAccel()
                }
                // The paired phone also connects to the server. Only a central
                // that subscribed to something counts as the dashboard.
                val peers = subscribers.values.flatten().toSet().size
                update { it.copy(peers = peers, pad = it.pad.takeIf { view -> peers > 0 || view?.direct == true }) }
            }
        }

        override fun onMtuChanged(device: BluetoothDevice, size: Int) {
            main.post { mtu[device] = size }
        }

        override fun onCharacteristicReadRequest(device: BluetoothDevice, requestId: Int, offset: Int, characteristic: BluetoothGattCharacteristic) {
            main.post {
                val value = when (characteristic.uuid) {
                    Protocol.STEPS -> stepBytes()
                    Protocol.SENSORS -> page(sensorText, sensorPage)
                    Protocol.WALKS -> page(walks.toString().toByteArray(), walksPage)
                    Protocol.LIVE -> liveBytes()
                    else -> null
                }
                if (value == null || offset > value.size) {
                    server?.sendResponse(device, requestId, BluetoothGatt.GATT_FAILURE, offset, null)
                } else {
                    server?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value.copyOfRange(offset, value.size))
                }
            }
        }

        override fun onCharacteristicWriteRequest(
            device: BluetoothDevice,
            requestId: Int,
            characteristic: BluetoothGattCharacteristic,
            preparedWrite: Boolean,
            responseNeeded: Boolean,
            offset: Int,
            value: ByteArray,
        ) {
            main.post {
                val ok = when (characteristic.uuid) {
                    Protocol.SENSORS, Protocol.WALKS -> value.size == 1
                    Protocol.PAD -> value.size == Protocol.PAD_BYTES
                    Protocol.COMMAND -> value.size == Protocol.COMMAND_BYTES
                    else -> false
                }
                // Steering from the dashboard reaches the pad only through a link the watch holds.
                if (ok && characteristic.uuid == Protocol.COMMAND && padLink.link == PadLink.ON) {
                    val bytes = ByteBuffer.wrap(value).order(ByteOrder.LITTLE_ENDIAN)
                    drive(bytes.get(0).toInt() and 0xff, bytes.getShort(1).toInt() and 0xffff)
                }
                if (ok && characteristic.uuid == Protocol.SENSORS) sensorPage = value[0].toInt() and 0xff
                if (ok && characteristic.uuid == Protocol.WALKS) walksPage = value[0].toInt() and 0xff
                if (ok && characteristic.uuid == Protocol.PAD) {
                    val bytes = ByteBuffer.wrap(value).order(ByteOrder.LITTLE_ENDIAN)
                    val view = PadView(
                        state = bytes.get(0).toInt() and 0xff,
                        speed = bytes.getShort(1).toInt() and 0xffff,
                        target = bytes.getShort(3).toInt() and 0xffff,
                        today = bytes.getInt(5),
                        goal = bytes.getInt(9),
                    )
                    prefs.edit()
                        .putInt("goal", view.goal)
                        .putInt("reported", view.today)
                        .putLong("reportedAt", System.currentTimeMillis())
                        .apply()
                    // While the watch holds the pad itself, its own view is the true one.
                    if (padLink.link != PadLink.ON) update { it.copy(pad = view) }
                }
                if (responseNeeded) {
                    server?.sendResponse(device, requestId, if (ok) BluetoothGatt.GATT_SUCCESS else BluetoothGatt.GATT_FAILURE, offset, null)
                }
            }
        }

        override fun onDescriptorReadRequest(device: BluetoothDevice, requestId: Int, offset: Int, descriptor: BluetoothGattDescriptor) {
            main.post {
                val on = device in subscribers[descriptor.characteristic.uuid].orEmpty()
                val value = if (on) BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE else BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE
                server?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value)
            }
        }

        override fun onDescriptorWriteRequest(
            device: BluetoothDevice,
            requestId: Int,
            descriptor: BluetoothGattDescriptor,
            preparedWrite: Boolean,
            responseNeeded: Boolean,
            offset: Int,
            value: ByteArray,
        ) {
            main.post {
                val listeners = subscribers.getOrPut(descriptor.characteristic.uuid) { mutableSetOf() }
                if (value.contentEquals(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)) listeners.add(device) else listeners.remove(device)
                if (responseNeeded) server?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, null)
                syncAccel()
                update { it.copy(peers = subscribers.values.flatten().toSet().size) }
            }
        }
    }
}
