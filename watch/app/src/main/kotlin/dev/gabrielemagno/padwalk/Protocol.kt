package dev.gabrielemagno.padwalk

import java.util.UUID

// What the watch offers over Bluetooth. The dashboard's watch.js mirrors this.
object Protocol {
    private fun standard(short: String) = UUID.fromString("0000$short-0000-1000-8000-00805f9b34fb")
    private fun own(short: String) = UUID.fromString("8f1d$short-6a2b-4c3d-9e4f-5a6b7c8d9e0f")

    // Bluetooth SIG Heart Rate service, so any heart-rate client can read it.
    val HEART_RATE_SERVICE: UUID = standard("180d")
    // Notify: [flags = 0, beats per minute].
    val HEART_RATE: UUID = standard("2a37")
    val SUBSCRIPTION: UUID = standard("2902")

    val SENSOR_SERVICE: UUID = own("0001")
    // Read, notify: steps since the session started, u32 little endian.
    val STEPS: UUID = own("0002")
    // Notify: u16 index of the first sample, then x, y, z as i16 in thousandths
    // of g for as many samples as fit. Sampled at ACCEL_HZ while subscribed.
    val ACCEL: UUID = own("0003")
    // Write a page number (one byte), then read that page of the watch's sensor
    // list as UTF-8. A page shorter than SENSOR_PAGE bytes is the last.
    val SENSORS: UUID = own("0004")

    // Notify: one reading of a vendor sensor: sensor type as i32, then its first
    // three values as f32, all little endian.
    val VITALS: UUID = own("0005")

    // Vendor sensors worth forwarding, by the end of their type name. Seen on a
    // Xiaomi Watch 2 Pro: algo.temperature reports every 5 s as [estimated body
    // temperature, skin temperature] in Celsius. Do not add "sensor.mi.spo2" (computed
    // oxygen saturation): it never reported to this app, and while this app
    // listened to it the watch's own SpO2 measurement failed every time. The
    // raw "sensor.spo2" and "sensor.bodytemperature" streams (optical channels,
    // 8 Hz skin temperature) are left out: too chatty and of no direct use.
    val VITAL_TYPES = listOf("sensor.algo.temperature")

    // Remote control. REMOTE notifies [sequence, command] for a button pressed
    // on the watch; the dashboard writes the pad's state to PAD: state, speed
    // and target as u16 metres an hour, today's and the goal's metres as u32.
    val REMOTE: UUID = own("0006")
    val PAD: UUID = own("0007")
    const val PAD_BYTES = 13

    // Walks recorded while the watch drove the pad itself, as a JSON list in the
    // dashboard's record format, paged like SENSORS: write the page, then read.
    val WALKS: UUID = own("0008")

    // While the watch holds the pad itself, the dashboard can follow and steer
    // the walk through the watch. LIVE notifies 20 bytes, little-endian:
    // state u8, speed u16, target u16, top speed allowed u16 (all in m/h), then
    // the walk in progress: start u32 (seconds since 1970, 0 for none), moving
    // seconds u16, metres u16, steps u16, kcal u16, average heart rate u8 (0 for none).
    // COMMAND takes 3 bytes: a command below, then a speed u16 (used by SET_TARGET).
    val LIVE: UUID = own("0009")
    val COMMAND: UUID = own("000a")
    const val LIVE_BYTES = 20
    const val COMMAND_BYTES = 3

    const val PRIMARY = 1
    const val STOP = 2
    const val FASTER = 3
    const val SLOWER = 4

    // Sent over and over while plus or minus is held: to the next half km/h.
    const val FASTER_HALF = 5
    const val SLOWER_HALF = 6

    // Only over COMMAND: the target speed itself, in m/h, and start and pause
    // by name, so a command that arrives late cannot undo the one before it.
    const val SET_TARGET = 7
    const val START = 8
    const val PAUSE = 9

    const val PAD_OFF = 0
    const val PAD_STOPPED = 1
    const val PAD_STARTING = 2
    const val PAD_RUNNING = 3
    const val PAD_PAUSED = 4

    const val ACCEL_HZ = 25
    const val SENSOR_PAGE = 400
}
