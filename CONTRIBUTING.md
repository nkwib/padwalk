# Contributing

Issues and pull requests are welcome. Keep pull requests small and about one thing.

## Ground rules

- **No build step, no dependencies.** `web/` is plain HTML and ES modules, served as they are. `server/server.mjs` uses only Node's built-in modules. The watch app uses only the Android SDK, with JUnit for tests. The one outside library is Leaflet, loaded from unpkg with a pinned version and an integrity hash. Please keep it that way.
- **Testable logic lives in plain modules.** `protocol.js`, `stats.js`, `sync.js`, `game.js`, `expedition.js` and `watch.js` have no DOM code and have tests. `app.js` and `expedition-view.js` handle the page.
- **Text from outside stays text.** Walks can come from a file, another device or the watch. Put such values into the page with `textContent`, never as markup.
- **House style.** Follow the code around your change: two-space indents, double quotes and semicolons in JavaScript; four-space indents in Kotlin. Speeds are thousandths of km/h (metres per hour), distances are metres, times are milliseconds since 1970. Comments say why, not what. Interface text is short, plain and in sentence case.
- **Brand names** only to identify compatible hardware.

## Tests

```sh
npm test                                   # dashboard and server logic, Node 22 or later
cd watch && ./gradlew testDebugUnitTest    # watch app
```

Add or update tests with your change.

## Changes that must land together

- **The pad protocol.** `web/protocol.js` and the watch's `watch/app/src/main/kotlin/.../PadProtocol.kt` implement the same protocol. The test vectors in `watch/app/src/test/kotlin/.../PadProtocolTest.kt` are bytes produced by `protocol.js`. Change all three together, and update [docs/protocol.md](docs/protocol.md).
- **The watch's Bluetooth service.** `web/watch.js` and the watch's `Protocol.kt` describe the same service, and `SensorService.kt` produces its bytes. Change them together, and update [docs/watch-gatt.md](docs/watch-gatt.md).
- **Sync rules.** `web/sync.js` runs in the page and in the storage server. Keep it free of browser-only code.
- **Routes.** `web/routes` is generated. Change `tools/build-routes.mjs` and run it, rather than editing the JSON by hand.

## Reporting a new pad model

If your pad works, partly works, or does not work, open an issue with:

- The name it advertises over Bluetooth, for example `PitPat-T01`. It appears in the Connect dialog.
- The brand and model as sold, and the firmware version if you know it.
- The connection log from the page: on the This walk tab, open **Connection log**. Connect, start, change the speed, pause and stop, then copy the log. It lists what the dashboard sent, state changes, and any frame it could not read, in hex. Frames can carry text that may identify your unit: replace it if you prefer.
- What works and what does not: connecting, start, speed changes, pause, stop, muting the beeps. Say whether speed, distance, steps and time match the pad's own display.
- Your browser, and the operating system and device it runs on.

## Security problems

Do not open a public issue. See [SECURITY.md](SECURITY.md).
