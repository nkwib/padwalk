package dev.gabrielemagno.padwalk

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.ParcelUuid
import android.os.SystemClock
import android.util.Log

// The watch's own Bluetooth link to the walking pad, for walking with no
// dashboard around. The pad takes one link at a time, so this only works while
// no dashboard or phone app holds it.
//
// The pad sends a status frame about once a second and expects an answer to
// each: the waiting command if there is one, a heartbeat otherwise. All
// callbacks reach the owner on the main thread.
@SuppressLint("MissingPermission")
class PadLink(
    private val context: Context,
    private val main: Handler,
    private val onLink: (Int, String) -> Unit,
    private val onStatus: (PadProtocol.Status) -> Unit,
) {
    // The address of the one pad this watch drives, once it has driven one.
    // With it set, no other pad in range is ever connected to.
    var known: String? = null

    companion object {
        const val OFF = 0
        const val SEARCHING = 1
        const val CONNECTING = 2
        const val ON = 3
        const val MTU = 185
        const val SILENT_MS = 4000L
        const val STOP_GRACE_MS = 800L

        private const val SEARCH_MS = 20_000L
        private const val STALE_MS = 4_000L
        private const val WRITE_STUCK_MS = 2_000L
        private const val TAG = "PadLink"
    }

    var link = OFF
        private set

    private val adapter get() = context.getSystemService(BluetoothManager::class.java).adapter
    private var gatt: BluetoothGatt? = null
    private var writer: BluetoothGattCharacteristic? = null
    private var pending: Pair<PadProtocol.Kind, ByteArray>? = null
    private var sending: Pair<PadProtocol.Kind, ByteArray>? = null
    private var writingSince = 0L
    private var lastFrameAt = 0L

    // True while status frames keep arriving: only then is the pad's state known.
    val address get() = gatt?.device?.address

    val live get() = link == ON && SystemClock.elapsedRealtime() - lastFrameAt < STALE_MS

    private fun set(next: Int, note: String = "") {
        link = next
        onLink(next, note)
    }

    fun connect() {
        if (link != OFF) return
        val scanner = adapter?.takeIf { it.isEnabled }?.bluetoothLeScanner
        if (scanner == null) {
            set(OFF, "Bluetooth is off")
            return
        }
        set(SEARCHING)
        val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
        scanner.startScan(null, settings, scan)
        main.postDelayed(giveUp, SEARCH_MS)
    }

    private val giveUp = Runnable {
        if (link != SEARCHING) return@Runnable
        stopScan()
        val other = if (known != null) " For a different pad, scroll down to Forget pad." else ""
        set(OFF, "Pad not found. Switch it on, and disconnect it in the dashboard or phone app.$other")
    }

    private fun stopScan() {
        main.removeCallbacks(giveUp)
        try {
            adapter?.bluetoothLeScanner?.stopScan(scan)
        } catch (_: RuntimeException) {
        }
    }

    private val scan = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            val name = result.scanRecord?.deviceName ?: result.device.name
            val advertised = result.scanRecord?.serviceUuids.orEmpty().contains(ParcelUuid(PadProtocol.SERVICE))
            if (name?.startsWith(PadProtocol.NAME_PREFIX) != true && !advertised) return
            if (known != null && result.device.address != known) return
            main.post {
                if (link != SEARCHING) return@post
                stopScan()
                set(CONNECTING)
                gatt = result.device.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE)
            }
        }

        override fun onScanFailed(errorCode: Int) {
            main.post {
                if (link != SEARCHING) return@post
                main.removeCallbacks(giveUp)
                set(OFF, "Could not search for the pad (error $errorCode)")
            }
        }
    }

    // Ends the link. The belt keeps doing whatever it was doing.
    // With `stopBelt`, a stop goes out first and the link is given a moment to deliver it.
    fun close(note: String = "", stopBelt: Boolean = false) {
        stopScan()
        val leaving = gatt
        val release = Runnable {
            try {
                leaving?.disconnect()
                leaving?.close()
            } catch (_: RuntimeException) {
            }
        }
        if (stopBelt && link == ON && leaving != null) {
            pending = PadProtocol.Kind.STOP to PadProtocol.command(PadProtocol.Kind.STOP, 0)
            writingSince = 0L
            reply()
            main.postDelayed(release, STOP_GRACE_MS)
        } else {
            release.run()
        }
        gatt = null
        writer = null
        pending = null
        sending = null
        writingSince = 0L
        if (link != OFF || note.isNotEmpty()) set(OFF, note)
    }

    // Queues a command for the next answer to the pad. A stop always goes
    // through and is never displaced by a later command; anything else needs a
    // pad whose state is known.
    fun queue(kind: PadProtocol.Kind, speed: Int) {
        if (link != ON) return
        if (kind != PadProtocol.Kind.STOP && (!live || pending?.first == PadProtocol.Kind.STOP)) return
        pending = kind to PadProtocol.command(kind, speed)
        if (!live) reply()
    }

    private fun reply() {
        val target = writer ?: return
        val link = gatt ?: return
        val now = SystemClock.elapsedRealtime()
        if (writingSince != 0L && now - writingSince < WRITE_STUCK_MS) return
        val next = pending
        val packet = next?.second ?: PadProtocol.HEARTBEAT
        val accepted = try {
            if (Build.VERSION.SDK_INT >= 33) {
                link.writeCharacteristic(target, packet, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) == 0
            } else {
                @Suppress("DEPRECATION")
                target.value = packet
                target.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                @Suppress("DEPRECATION")
                link.writeCharacteristic(target)
            }
        } catch (_: RuntimeException) {
            false
        }
        if (accepted) {
            writingSince = now
            sending = next
        }
    }

    private fun onFrame(bytes: ByteArray) {
        if (link != ON) return
        val status = PadProtocol.parseStatus(bytes)
        if (status == null) {
            Log.i(TAG, "unreadable frame of ${bytes.size} bytes")
            return
        }
        lastFrameAt = SystemClock.elapsedRealtime()
        onStatus(status)
        reply()
    }

    private val callback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            main.post {
                if (g !== gatt) return@post
                if (newState == BluetoothProfile.STATE_CONNECTED) {
                    // The pad's status frames are 31 bytes and more. Android starts every link at
                    // 20 bytes a packet and would cut them short, so a larger packet is agreed first.
                    if (!g.requestMtu(MTU)) g.discoverServices()
                } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                    val was = link
                    close(if (was == ON) "Pad link lost" else "Could not connect to the pad. Is something else connected to it?")
                }
            }
        }

        override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) {
            Log.i(TAG, "packet size $mtu (status $status)")
            main.post { if (g === gatt) g.discoverServices() }
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            main.post {
                if (g !== gatt) return@post
                val service = g.getService(PadProtocol.SERVICE)
                val notifier = service?.getCharacteristic(PadProtocol.NOTIFY)
                val subscription = notifier?.getDescriptor(Protocol.SUBSCRIPTION)
                writer = service?.getCharacteristic(PadProtocol.WRITE)
                if (writer == null || notifier == null || subscription == null) {
                    close("This is not a pad the watch knows")
                    return@post
                }
                g.setCharacteristicNotification(notifier, true)
                val on = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                if (Build.VERSION.SDK_INT >= 33) {
                    g.writeDescriptor(subscription, on)
                } else {
                    @Suppress("DEPRECATION")
                    subscription.value = on
                    @Suppress("DEPRECATION")
                    g.writeDescriptor(subscription)
                }
            }
        }

        override fun onDescriptorWrite(g: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) {
            main.post {
                if (g !== gatt) return@post
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    close("The pad refused the connection")
                    return@post
                }
                set(ON)
                val connectedAt = SystemClock.elapsedRealtime()
                // A pad that stays quiet is nudged once, and the screen says so if that does not help.
                main.postDelayed({ if (g === gatt && lastFrameAt < connectedAt) reply() }, 1000)
                main.postDelayed({ if (g === gatt && lastFrameAt < connectedAt) onLink(ON, "Connected, but the pad sends nothing the watch can read") }, SILENT_MS)
            }
        }

        override fun onCharacteristicWrite(g: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) {
            main.post {
                if (g !== gatt) return@post
                writingSince = 0L
                val sent = sending
                sending = null
                if (status == BluetoothGatt.GATT_SUCCESS && sent != null) {
                    Log.i(TAG, "sent ${sent.first}")
                    if (pending === sent) pending = null
                }
            }
        }

        // Android 13 and later.
        override fun onCharacteristicChanged(g: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray) {
            main.post { if (g === gatt) onFrame(value) }
        }

        // Android 12 and earlier.
        @Deprecated("Deprecated in Java")
        override fun onCharacteristicChanged(g: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
            if (Build.VERSION.SDK_INT >= 33) return
            @Suppress("DEPRECATION")
            val value = characteristic.value?.clone() ?: return
            main.post { if (g === gatt) onFrame(value) }
        }
    }
}
