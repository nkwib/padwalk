# Padwalk for Wear OS

![The watch screen during a walk: speed between minus and plus, Pause and Stop](../docs/img/watch.png)

A companion app for the Padwalk dashboard. It does three things:

- **Shares sensors.** It sends the watch's heart rate, steps, wrist motion and temperature (where the watch offers it) to the dashboard over Bluetooth Low Energy. No phone app and no server are involved.
- **Works as a remote.** While the dashboard holds the pad, the watch shows the belt's speed and today's distance, and its buttons start, pause, stop and change speed through the dashboard.
- **Drives the pad on its own.** It can connect to the pad directly and control it with no phone or computer. It records those walks and hands them to the dashboard later.

Read the [safety notes](../README.md#safety) first. The watch can start the belt and change its speed. If the app or the link fails, the belt keeps moving: keep the pad's own remote within reach.

## Get the app

A Google Play listing is planned but not available yet. Until then, [build it](#build-from-source) and [install it](#install-with-adb) yourself.

Requirements: a Wear OS 3 or later watch (Android API level 30) with Bluetooth Low Energy.

## Start a session

1. Open **Padwalk** on the watch.
2. Tap **Share sensors** to share with the dashboard, or **Connect pad** to drive the pad from the watch.
3. Allow the permissions it asks for: body sensors, physical activity, and nearby devices (location on Wear OS 3, where Android needs it for Bluetooth scanning). Notifications are optional: they only show that a session is running.
4. In the dashboard, press **Connect** next to Watch and pick the watch.

While a session runs, the watch shows an ongoing notification, "Sharing sensors with the dashboard", and stays awake to keep reading its sensors. End the session when you are done (see [Below the fold](#below-the-fold)).

## Screen and buttons

The layout is made for a round screen.

### Pad screen

Shown while the dashboard reports a connected pad, or while the watch drives the pad itself.

- Heart rate at the top.
- The speed in large numbers, between a round minus and a round plus button. Tap one to change the target by 0.1 km/h. Hold one to move to the next half km/h, again every 450 ms until you let go.
- A line under the speed: the target, or that the belt is starting or paused.
- **Start**, **Pause** or **Resume**, and **Stop**.
- The current walk (time and distance), while the watch drives the pad itself.
- Today's distance against the daily goal.

The side button above the crown does the same as Start, Pause and Resume while this screen is open. Watches differ in what that button sends, so the app accepts the stem keys and the volume keys for it. The crown's own press belongs to the system.

### No pad

Shown when there is no pad to control.

- Heart rate in large numbers, in green while a dashboard is connected.
- A status line, for example "beats a minute", or why the pad could not be found.
- **Connect pad**, which reads "Searching" and "Connecting" while it works.
- **Share sensors**, while no session runs.

### Below the fold

Scroll down with a finger or the crown for:

- the status: the step count, what is connected, and any problem,
- **Disconnect pad**, while the watch holds the pad,
- **End session**, while a session runs,
- **Forget pad**, while a session runs, a pad is remembered, and the watch is not connected to it,
- the list of every sensor the watch reports.

**Disconnect pad** and **End session** are disabled while the watch drives a belt that is not stopped. Stop the belt first. If the session ends anyway while the belt moves, the watch sends a stop before it lets go of the pad. If the app crashes or the link drops, it cannot.

## As a remote for the dashboard

The dashboard holds the pad's Bluetooth link and the watch connects to the dashboard. A button press on the watch goes to the dashboard, which sends the command to the pad. The dashboard tells the watch the pad's state, speed, target, today's distance and the goal.

Remote presses only work while a dashboard is connected to the watch and holds the pad.

## Driving the pad without a dashboard

**Connect pad** makes the watch hold the pad's Bluetooth link itself. The same buttons then drive the pad directly.

- The pad accepts one Bluetooth link at a time. Disconnect it in the dashboard and close the PitPat app first.
- The watch searches for 20 seconds for a device whose name starts with `PitPat`, or that offers the pad's service.
- The watch starts from a target of 2.0 km/h, or from the belt's speed if it is already running.
- Walks are recorded on the watch: time, distance, the watch's steps (or the pad's when the watch counted none), average and maximum heart rate, the pad's kilocalories and top speed. Walks under 30 seconds are dropped. The newest 30 are kept.
- The next time the dashboard connects to the watch, it adds those walks to its history.
- Today's distance combines what the dashboard last reported with the walks the watch recorded since. The goal is the one the dashboard last sent, or 2 km.
- If the link drops while the belt moves, the belt keeps moving. The watch says so. Reconnect, or stop the belt with the pad's remote. If the link comes back within 2 minutes, the same walk continues, but the distance covered while disconnected is not added.

A dashboard connected to the watch while the watch holds the pad shows the walk live (speed, time, distance, steps, the expedition) and its Start, Pause, Stop and speed controls work through the watch. The pad chip on the dashboard reads "Through the watch". Mute beeps and step tapping are not available this way.

### Pairing memory and Forget pad

The first pad that answers becomes the watch's pad. From then on the watch connects to that pad only, so it cannot start a neighbour's belt by mistake.

To use another pad, end any pad connection, scroll down and tap **Forget pad**. The next pad that answers becomes the watch's pad.

## Build from source

You need:

- a JDK, version 17 or later,
- the Android SDK with platform 35,
- or Android Studio, which brings both.

Open the `watch` folder in Android Studio and press Run, or build on the command line from the `watch` folder:

```sh
./gradlew assembleDebug        # macOS and Linux
gradlew.bat assembleDebug      # Windows
```

If the build cannot find the SDK, set `ANDROID_HOME` to its folder, or put `sdk.dir=<path to the SDK>` in `watch/local.properties`. If it cannot find a JDK, set `JAVA_HOME`. Android Studio's own JDK works.

The APK is written to `app/build/outputs/apk/debug/app-debug.apk`.

Unit tests:

```sh
./gradlew testDebugUnitTest
```

### Release build

`./gradlew bundleRelease` writes `app/build/outputs/bundle/release/app-release.aab`.
It is signed when `../private/keystore.properties` exists beside the repository's
`watch` folder (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`; the
`private` folder is ignored by git). Without that file the bundle is unsigned.

## Install with adb

`adb` comes with the Android SDK, in its `platform-tools` folder.

1. On the watch, turn on developer options: open Settings, find About (often under System), and tap **Build number** seven times.
2. In Developer options, turn on **ADB debugging** and **Wireless debugging**. The watch and the computer must be on the same Wi-Fi network.
3. In Wireless debugging, choose **Pair new device**. The watch shows an address, a port and a six-digit code.
4. On the computer:

   ```sh
   adb pair <address>:<pairing port>        # then type the code
   adb connect <address>:<port shown on the Wireless debugging screen>
   adb install -r app/build/outputs/apk/debug/app-debug.apk
   ```

Menu names differ between watches and Wear OS versions.

## Debug helpers

These work in debug builds only.

- Look at the pad screen without a pad, with buttons that do nothing:
  `adb shell am start -S -n dev.gabrielemagno.padwalk/.MainActivity --ei preview 3`
  (1 stopped, 2 starting, 3 running, 4 paused).
- Start a session from the computer:
  `adb shell am start -n dev.gabrielemagno.padwalk/.MainActivity --ez start true`
- Log the keys the watch reports, and its vendor sensor readings: `adb logcat -s PadSensors`
- Log the pad link: `adb logcat -s PadLink`

## Tested hardware

- Watch: Xiaomi Watch 2 Pro on Wear OS 4.
- Pad: a Superun or DeerRun BA-series model that advertises as `PitPat-T01`.

Other watches and pads are untested.

## Known limits

- While a session runs, any device in Bluetooth range can connect to the watch
  and read the shared heart rate, steps and stored walks: the service asks for
  no pairing. End the session when you are not using it.
- A link to the pad that drops mid-walk is searched for again for two minutes.
  This, and the session indicator on the watch face, have not been tried on a
  real watch yet.
- Temperature needs a vendor sensor whose type name ends with `sensor.algo.temperature`. The Xiaomi Watch 2 Pro has one. Other watches may not.
- SpO2 is not shared. On the tested watch, listening to its SpO2 sensor made the watch's own SpO2 measurement fail.
- The accelerometer runs only while the dashboard is connected and subscribed, at 25 Hz. A connected session therefore uses more battery than heart rate alone.
- A session keeps the watch's processor awake for at most 4 hours. After that, heart-rate and step readings may stop while the watch dozes.
- When the watch drives the pad, it sends a fixed weight of 80 kg in its commands and keeps the pad's own kilocalories. It has no settings of its own.
- The watch shows speeds in km/h only.
- The Bluetooth service has no pairing or encryption, like most heart-rate straps. While a session runs, any nearby device can connect and read heart rate and steps.
- The watch has no beeps (buzzer) control.

## Wire format

The watch's Bluetooth service, byte by byte: [docs/watch-gatt.md](../docs/watch-gatt.md). The pad's protocol: [docs/protocol.md](../docs/protocol.md).

`app/src/main/kotlin/.../PadProtocol.kt` is a port of the dashboard's `web/protocol.js`. Its unit test compares the two byte for byte.
