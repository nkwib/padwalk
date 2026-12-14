package dev.gabrielemagno.padwalk

import java.nio.ByteBuffer
import java.util.UUID

// The walking pad's own Bluetooth protocol (PitPat-T01, service fba0), ported
// from the dashboard's protocol.js. Speeds are metres an hour. Multi-byte
// fields are big endian.
object PadProtocol {
    private fun standard(short: String) = UUID.fromString("0000$short-0000-1000-8000-00805f9b34fb")

    val SERVICE: UUID = standard("fba0")
    val WRITE: UUID = standard("fba1")
    val NOTIFY: UUID = standard("fba2")

    const val NAME_PREFIX = "PitPat"
    const val MIN_SPEED = 1000
    const val DEFAULT_MAX_SPEED = 6000
    const val DEFAULT_WEIGHT_KG = 80

    private const val END = 0x43.toByte()
    private const val USER_ID = 58965456623L

    enum class Kind(val mode: Int, val action: Int) {
        START(1, 4),
        SPEED(5, 4),
        PAUSE(1, 2),
        STOP(1, 0),
    }

    data class Status(
        val speed: Int,
        val distance: Long,
        val steps: Long,
        val kcal: Int,
        // One of Protocol.PAD_STOPPED, PAD_STARTING, PAD_RUNNING, PAD_PAUSED.
        val state: Int,
        val maxSpeed: Int,
    )

    private fun xor(bytes: ByteArray, from: Int, to: Int): Byte {
        var x = 0
        for (i in from..to) x = x xor bytes[i].toInt()
        return x.toByte()
    }

    val HEARTBEAT: ByteArray
        get() = byteArrayOf(0x6a, 0x05, 0xfd.toByte(), 0xf8.toByte(), END)

    fun command(kind: Kind, speed: Int = MIN_SPEED, weightKg: Int = DEFAULT_WEIGHT_KG): ByteArray {
        val packet = ByteArray(23)
        val view = ByteBuffer.wrap(packet)
        packet[0] = 0x6a
        packet[1] = packet.size.toByte()
        view.putShort(6, speed.toShort())
        packet[8] = kind.mode.toByte()
        packet[10] = weightKg.coerceIn(1, 255).toByte()
        packet[12] = kind.action.toByte()
        view.putLong(13, USER_ID)
        packet[21] = xor(packet, 1, 20)
        packet[22] = END
        return packet
    }

    fun parseStatus(bytes: ByteArray): Status? {
        val n = bytes.size
        if (n < 31 || (bytes[1].toInt() and 0xff) != n || bytes[n - 1] != END) return null
        if (xor(bytes, 1, n - 3) != bytes[n - 2]) return null
        val view = ByteBuffer.wrap(bytes)
        val flags = bytes[26].toInt() and 0xff
        val reportedMax = view.getShort(27).toInt() and 0xffff
        return Status(
            speed = view.getShort(3).toInt() and 0xffff,
            distance = view.getInt(7).toLong() and 0xffffffffL,
            steps = view.getInt(14).toLong() and 0xffffffffL,
            kcal = view.getShort(18).toInt() and 0xffff,
            state = when (flags and 0x18) {
                0x18 -> Protocol.PAD_STARTING
                0x08 -> Protocol.PAD_RUNNING
                0x10 -> Protocol.PAD_PAUSED
                else -> Protocol.PAD_STOPPED
            },
            maxSpeed = if (reportedMax in MIN_SPEED..8000) reportedMax else DEFAULT_MAX_SPEED,
        )
    }

    fun clampSpeed(speed: Int, max: Int = DEFAULT_MAX_SPEED): Int =
        (Math.round(speed / 100.0).toInt() * 100).coerceIn(MIN_SPEED, max)
}
