# Watch Bluetooth service

The Wear OS app is a Bluetooth Low Energy peripheral. While a session runs, it offers the watch's sensors to the dashboard, sends button presses to it, and hands over walks it recorded on its own. This page describes that service, from `web/watch.js` (the dashboard side) and `watch/app/src/main/kotlin/.../Protocol.kt` with `SensorService.kt` (the watch side).

All multi-byte fields here are little endian, unlike the pad's own protocol ([protocol.md](protocol.md)), which is big endian.

## Advertising and connections

- The watch advertises only while a session runs (after **Share sensors** or **Connect pad** on the watch).
- The advert is connectable and carries the Heart Rate service UUID `0x180D`. The scan response carries the watch's name, or nothing when the name is too long to fit.
- The dashboard's picker looks for the Heart Rate service, so it also lists ordinary heart-rate straps. It asks for the sensor service as an optional service.
- More than one central can connect. Notifications go to every central that subscribed to them.
- A central counts as a dashboard only once it subscribes to something, since the paired phone also connects to the watch.
- No characteristic requires pairing or encryption.

## Services and characteristics

| Service | Characteristic | Properties | Content |
| --- | --- | --- | --- |
| Heart Rate `0x180D` | `0x2A37` | notify | Heart rate |
| `8f1d0001-6a2b-4c3d-9e4f-5a6b7c8d9e0f` | `8f1d0002-...` | read, notify | Steps |
| | `8f1d0003-...` | notify | Accelerometer |
| | `8f1d0004-...` | read, write | Sensor list, paged |
| | `8f1d0005-...` | notify | Vendor sensor readings |
| | `8f1d0006-...` | notify | Remote control button presses |
| | `8f1d0007-...` | write | Pad status, from the dashboard |
| | `8f1d0008-...` | read, write | Walks recorded on the watch, paged |
| | `8f1d0009-...` | read, notify | The pad and the walk, while the watch holds the pad |
| | `8f1d000a-...` | write | Commands for a pad the watch holds |

Every custom UUID has the form `8f1dXXXX-6a2b-4c3d-9e4f-5a6b7c8d9e0f`. Every notify characteristic has a Client Characteristic Configuration descriptor (`0x2902`).

### Heart rate (`0x2A37`)

The standard Heart Rate Measurement, in its 8-bit form: 2 bytes.

| Byte | Content |
| --- | --- |
| 0 | Flags, always `0x00` |
| 1 | Beats per minute, u8 (capped at 255) |

Sent whenever the watch's heart-rate sensor reports a value above zero with skin contact. The dashboard also reads the 16-bit form (flags bit 0 set) from other sensors, and ignores any further fields.

### Steps (`8f1d0002`)

4 bytes: u32, steps since the session started. Notified when the count changes, and readable at any time.

The watch counts with its step detector, or with its step counter (relative to the first value it sees) when it has no step detector.

### Accelerometer (`8f1d0003`)

A batch of samples:

| Bytes | Content |
| --- | --- |
| 0 to 1 | u16, index of the first sample in the batch. It goes up by one per sample. |
| 2 onward | Samples of 6 bytes each: x, y, z as i16, in thousandths of g. |

- Sampled at 25 Hz, and only while at least one central is subscribed.
- Values include gravity.
- A batch holds as many samples as fit in the smallest negotiated packet among the subscribers: (MTU - 3 - 2) / 6, between 1 and 40. With the default MTU of 23, that is 3 samples.

Example from `web/watch.test.js`: `10 00 e8 03 18 fc 00 00 f4 01 00 00 0c fe` is index 16, then the samples (1, -1, 0) g and (0.5, 0, -0.5) g.

The dashboard keeps the last 8 seconds of samples and reads step rhythm from them: it looks for the delay between 0.4 and 0.8 seconds at which the strength of the motion best repeats.

### Sensor list (`8f1d0004`)

Text in pages of 400 bytes:

1. Write one byte: the page number, starting at 0.
2. Read the characteristic. It returns that page: up to 400 bytes of UTF-8 text.
3. A page shorter than 400 bytes is the last one.

Any write that is not exactly one byte fails. Reads honour the offset, so long reads work. The dashboard reads at most 40 pages.

The text has one line per sensor on the watch:

```
<type number> <type string> | <name> | <vendor>
```

The dashboard writes the list to its connection log when it connects.

### Vendor sensor readings (`8f1d0005`)

16 bytes per reading:

| Bytes | Content |
| --- | --- |
| 0 to 3 | i32, the sensor's type number |
| 4 to 15 | Its first three values, f32 each. `NaN` where the sensor gives fewer. |

The watch forwards non-wake-up sensors whose type string ends with `sensor.algo.temperature`.

- On a Xiaomi Watch 2 Pro that sensor has type number `65591` and reports about every 5 seconds: estimated body temperature, then skin temperature, in degrees Celsius. The third value is unknown.
- The dashboard shows the first value of type `65591` as the temperature and logs readings of any other type.
- SpO2 is not forwarded. The computed SpO2 sensor never reported to the app, and while the app listened to it, the watch's own SpO2 measurement failed every time.

### Remote control (`8f1d0006`)

2 bytes per button press:

| Byte | Content |
| --- | --- |
| 0 | Press count, u8. Goes up by one per press and wraps at 256. |
| 1 | Command |

| Command | Button on the watch | What the dashboard does |
| --- | --- | --- |
| 1 | Start, Pause or Resume (also the side button) | Start when stopped or paused, pause when running, nothing while starting |
| 2 | Stop | Stop |
| 3 | Plus, tapped | Target speed up 0.1 km/h |
| 4 | Minus, tapped | Target speed down 0.1 km/h |
| 5 | Plus, held | Target speed up to the next half km/h. Sent again every 450 ms while held. |
| 6 | Minus, held | Target speed down to the next half km/h. Sent again every 450 ms while held. |

- For commands 3 to 6 the dashboard keeps the target between 1.0 km/h and the pad's maximum, and sends it to the pad only while the belt is running.
- The dashboard ignores a notification whose press count equals the last one it saw, so a press delivered twice acts once. It also ignores unknown commands.
- The watch sends presses here only while it does not hold its own link to the pad. When it does, it acts on the pad itself.

Example: `07 02` is press number 7, Stop.

### Pad status (`8f1d0007`)

The dashboard writes what the pad is doing, so the watch can show it. Exactly 13 bytes. A write of any other length fails.

| Bytes | Content |
| --- | --- |
| 0 | State, u8: 0 not connected, 1 stopped, 2 starting, 3 running, 4 paused |
| 1 to 2 | Belt speed, u16, metres per hour |
| 3 to 4 | Target speed, u16, metres per hour |
| 5 to 8 | Today's distance, u32, metres |
| 9 to 12 | Daily goal, u32, metres |

Example from `web/watch.test.js`: running at 3.5 km/h, target 4.0 km/h, 1234 m today, goal 2000 m:

```
03 ac 0d a0 0f d2 04 00 00 d0 07 00 00
```

- The dashboard sends state 0 while it has no live link to the pad, and a speed of 0 then.
- It writes with response, one write at a time, and only when the content has changed. It writes last when it connects, after all the reads above.
- The watch keeps the goal and today's distance (with the time it received them), to show progress when it drives the pad on its own.
- While the watch holds its own link to the pad, it shows its own view of the pad and ignores the state in these writes.

### Live walk (`8f1d0009`)

While the watch holds the pad itself, it reports the pad and the walk it is recording, so a dashboard can follow along. 20 bytes, little-endian, sent when a value changes (about once a second during a walk). All zero when the watch holds no pad.

| Bytes | Content |
| --- | --- |
| 0 | State, u8, as in the pad status above |
| 1 to 2 | Belt speed, u16, metres per hour |
| 3 to 4 | Target speed, u16, metres per hour |
| 5 to 6 | Highest speed the pad allows, u16, metres per hour |
| 7 to 10 | Start of the walk in progress, u32, seconds since 1970-01-01 UTC. 0 between walks. |
| 11 to 12 | Time the belt was running, u16, seconds |
| 13 to 14 | Distance, u16, metres |
| 15 to 16 | Steps, u16 |
| 17 to 18 | Kilocalories, u16 |
| 19 | Average heart rate, u8. 0 when there is none. |

The start, times 1000, equals `start` in the record the watch saves when the walk ends. The dashboard keeps its own copy of the walk under that start while following, and replaces it with the watch's record afterwards.

### Commands (`8f1d000a`)

The dashboard writes 3 bytes to steer a pad the watch holds: a command, u8, then a speed, u16 little-endian, in metres per hour. The watch ignores them when it holds no pad.

| Command | Meaning |
| --- | --- |
| 2 | Stop |
| 7 | Set the target speed to the speed given |
| 8 | Start or resume. Ignored unless the belt is stopped or paused. |
| 9 | Pause. Ignored unless the belt is running. |

The speed bytes are zero for every command but 7.

### Walks recorded on the watch (`8f1d0008`)

When the watch drives the pad on its own, it records walks. This characteristic hands them to the dashboard. It is paged like the sensor list: write a one-byte page number, then read up to 400 bytes. A page shorter than 400 bytes is the last.

The text is a UTF-8 JSON array of walk records, oldest first, at most 30. Each record uses the dashboard's walk format:

```json
{
  "start": 1765700000000,
  "end": 1765701200000,
  "seconds": 1180,
  "distance": 1150,
  "steps": 1500,
  "stepsEstimated": false,
  "stepSource": "watch",
  "heartRate": 98,
  "maxHeartRate": 112,
  "kcal": 57,
  "kcalSource": "pad",
  "topSpeed": 3500,
  "recordedBy": "watch"
}
```

| Field | Content |
| --- | --- |
| `start`, `end` | Milliseconds since 1970-01-01 UTC |
| `seconds` | Time the belt was running |
| `distance` | Metres, from the pad's counter |
| `steps` | The watch's count, or the pad's when the watch counted none |
| `stepSource` | `watch` or `pad` |
| `heartRate`, `maxHeartRate` | Average and maximum beats per minute, or `null` |
| `kcal` | The pad's own figure (`kcalSource` is always `pad`) |
| `topSpeed` | Metres per hour |
| `recordedBy` | Always `watch` |

The values in the example are illustrative. Walks shorter than 30 seconds are not recorded.

When the dashboard connects, it adds every record that has the fields a walk needs and whose start time it neither has nor has deleted. The watch keeps its records after the hand-over, up to the newest 30.

## What the dashboard reads, in order

1. Subscribes to heart rate.
2. Subscribes to steps, then reads them once.
3. Reads the sensor list.
4. Subscribes to vendor sensor readings, the accelerometer and the remote control. Each is optional, for older builds of the watch app.
5. Reads the walks, if the characteristic exists.
6. Starts writing pad status, if the characteristic exists.

A device without the sensor service, such as a heart-rate strap, stops after step 1.

## Limits

- The page number for the sensor list and the walks is shared by all connected centrals. Two centrals paging at the same time can disturb each other.
- No pairing or encryption: any nearby device can connect while a session runs, read heart rate and steps, and write pad status.

## Keeping both sides in step

`web/watch.js` and `Protocol.kt` describe the same service. The formats are produced in `SensorService.kt`. Change them together, and update this page.
