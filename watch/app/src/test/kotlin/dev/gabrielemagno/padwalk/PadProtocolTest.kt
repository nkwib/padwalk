package dev.gabrielemagno.padwalk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// Expected bytes come from the dashboard's protocol.js, which is confirmed on the real pad.
class PadProtocolTest {
    private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }

    private fun bytes(hex: String) = hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()

    @Test
    fun commandsMatchTheDashboard() {
        assertEquals("6a05fdf843", hex(PadProtocol.HEARTBEAT))
        assertEquals("6a170000000007d001004800040000000dba9d76ef3e43", hex(PadProtocol.command(PadProtocol.Kind.START, 2000, 72)))
        assertEquals("6a17000000000dac05004900040000000dba9d76ef4d43", hex(PadProtocol.command(PadProtocol.Kind.SPEED, 3500, 73)))
        assertEquals("6a17000000000dac01005000020000000dba9d76ef5643", hex(PadProtocol.command(PadProtocol.Kind.PAUSE, 3500, 80)))
        assertEquals("6a170000000003e80100ff00000000000dba9d76efb143", hex(PadProtocol.command(PadProtocol.Kind.STOP, 1000, 255)))
        assertEquals("6a1700000000177001000100040000000dba9d76efc743", hex(PadProtocol.command(PadProtocol.Kind.START, 6000, 0)))
    }

    @Test
    fun statusFramesParseLikeTheDashboard() {
        assertEquals(PadProtocol.Status(3500, 123456L, 70000L, 321, Protocol.PAD_STOPPED, 6000), PadProtocol.parseStatus(bytes("6a1f000dac00000001e2400000000001117001410000ee4800008017707c43")))
        assertEquals(PadProtocol.Status(3500, 123456L, 70000L, 321, Protocol.PAD_STARTING, 6000), PadProtocol.parseStatus(bytes("6a1f000dac00000001e2400000000001117001410000ee4800009817706443")))
        assertEquals(PadProtocol.Status(3500, 123456L, 70000L, 321, Protocol.PAD_RUNNING, 6000), PadProtocol.parseStatus(bytes("6741000dac00000001e2400000000001117001410000ee480000881770000000000000000000000000000000000000000000000000000000000000000000002a43")))
        assertEquals(PadProtocol.Status(3500, 123456L, 70000L, 321, Protocol.PAD_PAUSED, 6000), PadProtocol.parseStatus(bytes("6a1f000dac00000001e2400000000001117001410000ee4800009017706c43")))
        assertNull(PadProtocol.parseStatus(bytes("6a1f000dac01000001e2400000000001117001410000ee4800008817707443")))
        assertNull(PadProtocol.parseStatus(ByteArray(5)))
    }

    @Test
    fun speedsClampLikeTheDashboard() {
        assertEquals(1000, PadProtocol.clampSpeed(950, 6000))
        assertEquals(3400, PadProtocol.clampSpeed(3449, 6000))
        assertEquals(3500, PadProtocol.clampSpeed(3450, 6000))
        assertEquals(6000, PadProtocol.clampSpeed(9000, 6000))
        assertEquals(4000, PadProtocol.clampSpeed(9000, 4000))
    }
}
