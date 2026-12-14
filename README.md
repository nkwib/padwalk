# Padwalk

An unofficial, dependency-free Web Bluetooth dashboard for walking pads controlled by the PitPat app, with a companion app for Wear OS.

![The Padwalk dashboard during a walk](docs/img/screenshot.png)

| Expedition, dark theme | Progress |
| --- | --- |
| ![A walk along a route through Rome on a map](docs/img/expedition-dark.png) | ![Daily goal, tour and badges](docs/img/progress.png) |

## Try it

1. Close the PitPat app on your phone first. The pad accepts one Bluetooth connection at a time.
2. Open `https://nkwib.github.io/padwalk/` in Chrome or Edge, on a computer or an Android phone.
3. Switch the pad on, press **Connect** next to Pad, and pick the pad. Its name starts with `PitPat`.
4. Optional: open **Settings** and add your weight, height and daily goal.

The hosted copy needs no account and no server of its own. Your walks and settings are stored only in that browser. You can install the page as an app from the browser menu.

## Safety

Read this before you connect.

- Padwalk is unofficial. It is not affiliated with or endorsed by PitPat, Superun, DeerRun, Xiaomi or Google. These names only identify hardware that works with it.
- Padwalk starts a moving belt and changes its speed from a browser, from a watch button, or from the watch alone.
- If the Bluetooth link drops, the page closes, the phone locks or the app crashes, the belt keeps moving. Keep the pad's own remote within reach and never rely on Padwalk to stop the belt.
- Commands go out in reply to the pad's next status message, so they take up to about a second.
- The pad accepts commands from any device in Bluetooth range that connects to it.
- Figures for calories, heart rate and steps are estimates. They are not medical advice.
- There is no warranty. See [LICENSE](LICENSE).

## Compatibility

### Walking pads

- Tested on one pad: a Superun or DeerRun BA-series model that advertises as `PitPat-T01`.
- Other pads controlled by the PitPat app may work. The Connect dialog lists Bluetooth devices whose name starts with `PitPat`, or that offer the GATT service `0xFBA0`. If your pad appears there, it is worth a try. The connection only succeeds if the pad offers that service.
- If it connects but the speed, distance or state look wrong, or the connection log shows `unreadable frame`, please report it. [CONTRIBUTING.md](CONTRIBUTING.md) says what to include.
- What is known about the protocol is in [docs/protocol.md](docs/protocol.md).

### Browsers

- Chrome or Edge, on a desktop computer or Android. These provide Web Bluetooth.
- Not Firefox, not Safari, and no browser on iPhone or iPad.
- The page must be opened over HTTPS or from `http://localhost`.

### Heart-rate sensors and watches

- Any standard Bluetooth heart-rate sensor (service `0x180D`) gives the dashboard heart rate.
- The Wear OS app adds steps, wrist motion, temperature where the watch offers it, and remote control.
- Watch tested: Xiaomi Watch 2 Pro on Wear OS 4. The app needs Wear OS 3 or later (Android API level 30). Other watches are untested.

## Features

- Start, pause, resume and stop the belt. Set the speed with a slider, in 0.1 km/h steps, or with presets of 2, 3, 4 and 5 km/h.
- Keyboard: Space starts and pauses, the up and down arrows change speed, Esc stops, T taps a step.
- Mute or unmute the pad's beeps while the belt is stopped.
- Records each walk from the moment the belt starts until it stops. Pauses stay inside the walk and add no time. Walks under 30 seconds are dropped.
- A page reload or a dropped link does not end a walk. Reconnect within 2 minutes while the belt still moves, and the same walk continues, including the distance the pad counted meanwhile.
- History: totals for today, the last 7 days and all time, a chart of the last 14 days, and every walk with a Delete button.
- A daily goal (2 km unless you set another), a row for the last 7 days, a tour of 16 famous walks (139 km in total) and badges.
- Expeditions: pick a real route and every walk moves you along it on a map. Each spot on the way has a short text and photo from Wikipedia, a Listen button that reads it aloud, and on some spots a video. Routes included:
  - Ancient Rome to Piazza del Popolo: 5.8 km, 8 spots, each with a video.
  - Everest Base Camp trek from Lukla: 53.9 km, 7 spots.
  - Camino de Santiago (Camino Francés): 773.6 km, 12 spots.
- With a watch: live heart rate and the walk's average, steps, and the watch's temperature estimate (shown live, not stored).
- Keeps the screen on during a walk, where the browser allows it.
- Installable, and opens without a network once loaded. Map tiles, photos and videos still need one.
- Light and dark theme, following the system unless set.
- Optional storage shared between devices, on a server you run.

### How the figures are worked out

- Time is measured by the page while the pad reports that it is running. Distance comes from the pad's counter.
- Steps come from the first source that applies:
  1. The watch, if it listened for at least 90% of the walk. The higher of its pedometer count and the count read from wrist motion is used.
  2. A stride you measured with **Tap my steps** (tap once per footfall, 12 times, at a steady speed).
  3. The pad's own count.
  4. Your height (stride of 41.4% of height), only when the pad counts no steps.
- Kilocalories come from:
  1. Heart rate (Keytel et al. 2005), when a heart-rate sensor covered at least 90% of the walk and Settings hold weight, year of birth and sex. Never below 1 kcal per kg per hour.
  2. Otherwise your weight, with the ACSM walking equation for level ground. This is gross energy, so it includes what you burn at rest.
  3. Otherwise the pad's own figure.
- The weight in Settings is also sent to the pad in every start, speed, pause and stop command (80 kg when none is set).

## Your data

- Walks, settings and the current expedition are kept in the browser's local storage, for the address the page was opened from. Another browser, device or address starts empty.
- **Export** (History tab) saves one JSON file with your walks, settings, expedition and theme. **Import** adds the walks from such a file. If this browser already has settings or an expedition, it asks before it replaces them with the ones in the file. Use this to move to another address, for example from the hosted copy to your own server.
- Delete single walks in History. Clearing the site's data in the browser removes everything.
- Optional shared storage: when the page is served by `server/server.mjs`, walks, settings and the expedition are also kept on that server and shared with every device that opens the same address. The theme stays per device.
- The page first asks its own address whether such a server exists, without sending any data. On a host without it, such as GitHub Pages, nothing leaves the browser.
- There are no accounts and no analytics. Nothing is sent to the developer.
- Besides the host that serves the page, the page contacts:
  - unpkg.com, for the Leaflet map library (kept in the browser's cache after the first loads).
  - tile.openstreetmap.org, for map tiles on the Expedition tab.
  - Wikimedia (thumb.wikimedia.org), for the photos of expedition spots.
  - YouTube (youtube-nocookie.com), for videos embedded on the spots that have one.
- Links you choose to open (Wikipedia, YouTube, or your own address under "Something to watch while walking") go where they point.

The full policy is in [PRIVACY.md](PRIVACY.md).

## Self-hosting with shared storage

`server/server.mjs` serves the page and keeps one shared copy of your walks, settings and expedition, so every device that opens the address shows the same history. It needs Node 22 or later and nothing else, or Docker with `server/compose.example.yaml`. Phones need HTTPS for Web Bluetooth, so put a reverse proxy with a certificate in front of it.

> [!WARNING]
> The storage server has no sign-in. Anyone who can reach it can read, add and delete your walks and settings. Run it on a home network or VPN only, or behind a proxy that asks for a password.

Steps, settings and backups: [docs/self-hosting.md](docs/self-hosting.md).

## Wear OS app

The app in [`watch/`](watch/) shares the watch's heart rate, steps, wrist motion and temperature (where available) with the dashboard over Bluetooth. Its buttons work as a remote for the dashboard, and it can also connect to the pad directly, with no phone or computer. A dashboard connected to the watch then follows that walk live and can steer it. A Google Play listing is planned. Until then, build it from source: see [watch/README.md](watch/README.md).

## Troubleshooting

- **The pad does not connect, or is missing from the list.** The pad accepts one Bluetooth connection at a time. Close the PitPat app, disconnect the pad in any other tab or device, and press **Disconnect pad** on the watch if the watch holds it.
- **"This browser has no Web Bluetooth".** Use Chrome or Edge. Web Bluetooth also needs HTTPS or `http://localhost`: a plain `http://` address on your network does not work.
- **The phone screen locks during a walk.** The page asks the browser to keep the screen on while the belt moves, but the browser can refuse (battery saver, for one). When the screen locks, Android suspends the page and the Bluetooth link drops. The belt keeps moving. Reconnect within 2 minutes and the same walk continues.
- **Android asks for "Nearby devices".** Chrome needs this permission to use Bluetooth and asks the first time you connect. If you declined, allow it for Chrome in Android's app settings.
- **"No signal".** The pad has sent no status for 4 seconds. Move closer, check that it is on, and reconnect.
- **The watch is missing from the list.** Open Padwalk on the watch and tap **Share sensors**. The dashboard lists devices that offer the standard heart-rate service.
- **"Server unreachable, kept on this device".** The storage server did not answer. Changes wait in the browser and go up at the next sync. Behind a reverse proxy, check that the proxy passes the original `Host` header (see [docs/self-hosting.md](docs/self-hosting.md)).

## Development

There is no build step and there are no dependencies. The page is plain HTML and ES modules, served as they are.

```
web/                       the dashboard
  index.html               page and styles
  app.js                   interface, Bluetooth links, recording, sync
  protocol.js              the pad's protocol (docs/protocol.md)
  watch.js                 the watch's Bluetooth service (docs/watch-gatt.md)
  stats.js                 walk recording and figures
  sync.js                  merge rules for shared storage, run by page and server
  game.js                  daily goal, tour and badges
  expedition.js            position along a route
  expedition-view.js       Expedition tab: map, spots, narration
  sw.js, manifest.webmanifest, icons/   installable app and offline start
  routes/                  generated route data
  *.test.js                tests
server/                    storage server and Docker Compose example
watch/                     Wear OS app (Kotlin)
tools/bundle.sh            copies web/ without its tests into dist/site
tools/build-routes.mjs     regenerates web/routes
docs/                      protocol notes and guides
```

- Run it locally: `npm run serve`, then open `http://localhost:8080`. This serves `web/` with shared storage in `server/data`. Any static file server on localhost works too, without shared storage.
- Test the dashboard: `npm test` (runs `node --test`, needs Node 22 or later).
- Test the watch app: `cd watch && ./gradlew testDebugUnitTest`.
- Build a copy for hosting: `npm run bundle` (or `tools/bundle.sh`) writes `dist/site`. Any static HTTPS host can serve it.
- Change a route: edit the `ROUTES` list at the top of `tools/build-routes.mjs`, then run `node tools/build-routes.mjs` (all routes) or `node tools/build-routes.mjs rome` (one route). Spot coordinates, text and photos come from the Wikipedia REST API, video titles from YouTube oEmbed, and the walking line from the FOSSGIS OSRM foot router. Known approximations: the last 8 km of the Everest route (Lobuche to Base Camp) are straight lines, because the router has no trail data there. The Camino line is the router's shortest walking path between the listed towns, close to the waymarked route but not identical.

See [CONTRIBUTING.md](CONTRIBUTING.md) before you open a pull request.

## Credits and licences

- The command packet layout comes from [KeiranY/PitPat-WebBT](https://github.com/KeiranY/PitPat-WebBT) (Unlicense). Its packet builder is the reference the tests compare against.
- The buzzer command was recovered from the official app, via hdxsfbr/walkingpad, as cited in `web/protocol.js`.
- The max speed field and the status checksum were inferred from frames captured on the tested pad.
- Maps are drawn with [Leaflet](https://leafletjs.com/) (BSD 2-Clause), loaded from unpkg.
- Map tiles and the data behind the route lines: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Routing by the FOSSGIS OSRM service, used only when routes are built.
- Spot texts come from Wikipedia. Photos are loaded from Wikimedia Commons when shown and stay under their own licences. Each spot links to its Wikipedia article.
- Embedded videos stay on YouTube. Each card names the video and its channel.

The code is under the MIT licence ([LICENSE](LICENSE)). As the LICENSE says, that covers the code only: the files in `web/routes` carry text from Wikipedia (CC BY-SA 4.0, Wikipedia contributors) and route lines worked out from OpenStreetMap data (ODbL, OpenStreetMap contributors).

PitPat, Superun, DeerRun, Xiaomi, Wear OS and Google Play belong to their owners. They are named only to identify compatible hardware and platforms.
