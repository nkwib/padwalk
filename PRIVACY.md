# Privacy policy

Last updated: 2026-12-14

This policy covers Padwalk: the web dashboard and the Padwalk app for Wear OS. Padwalk is an open source project. It has no accounts, no analytics, no advertising and no crash reporting. Neither part sends any data to the developer.

## The Wear OS app

### What it reads

While you run a session, and only then, the app reads:

- heart rate,
- steps,
- motion from the accelerometer, only while a connected dashboard asks for it,
- temperature estimates (body and skin temperature), on watches that offer them.

It also reads the list of sensors on the watch (type, name and maker of each), to show it on screen and to share it with the dashboard.

When it drives the walking pad itself, it also reads the pad's status: speed, distance, steps, the pad's calorie figure and whether the belt is moving.

### Where it goes

- The readings stay on the watch, except what the app sends over Bluetooth to the devices that connect to it during a session. In normal use, that is the Padwalk dashboard you connect yourself.
- The Bluetooth connection is not paired or encrypted, like most heart-rate straps. While a session runs, another nearby device could connect and read the same data. End the session when you are done.
- The app has no internet permission. It cannot send anything over the internet.
- When the app drives the pad, it sends the pad commands that include a fixed weight of 80 kg. They contain nothing about you.

### What it stores on the watch

- Up to 30 walks it recorded while it drove the pad itself: start and end time, duration, distance, steps, average and maximum heart rate, calories and top speed. The dashboard copies them into its history when it connects.
- The Bluetooth address of the pad it is paired with.
- The daily goal and today's distance, as last reported by the dashboard.

Heart rate, motion and temperature readings are not stored, except the walk averages above. The app opts out of Android's backup, so this data is not copied to any cloud backup.

To remove it: **Forget pad** clears the pad's address. Clearing the app's storage, or uninstalling it, removes everything.

### Permissions

| Permission | Why |
| --- | --- |
| Body sensors | Heart rate and temperature. |
| Physical activity | Steps. |
| Nearby devices (Bluetooth advertise, connect, scan) | To let the dashboard connect, and to find and connect to the pad. The scan is not used for location. |
| Location, on Wear OS 3 only | Android requires it there for Bluetooth scanning. The app does not read your location. |
| Notifications | The ongoing notice that a session is running. Optional. |
| Foreground service, wake lock | To keep reading sensors while a session runs. |

## The web dashboard

### What it keeps

The dashboard keeps your data in your browser's local storage, for the address you opened it from:

- your walks: times, distance, steps, calories, speeds and heart rate,
- your settings: weight, height, year of birth, sex, stride, daily goal, theme, and an optional web address,
- your expedition progress and the walks you deleted.

You can export it to a file, delete single walks, or clear it with your browser's site data controls.

Your weight is also sent to the walking pad over Bluetooth in each start, speed, pause and stop command, as the pad's protocol expects. What the pad does with it is unknown.

### Shared storage check

Each time the page loads, it asks the address it was opened from whether a Padwalk storage server runs there. That question carries none of your data. If there is no such server, as on the hosted copy on GitHub Pages, nothing is sent and the data stays only in your browser.

### Shared storage

If you, or someone you trust, runs the Padwalk storage server and opens the dashboard from it, the dashboard also sends your walks, settings and expedition to that server. That server belongs to whoever runs it. The developer has no access to it.

### Who the page contacts

- The host that serves the page, which also receives the storage check above. For the hosted copy that is GitHub Pages.
- unpkg.com, for the Leaflet map library.
- tile.openstreetmap.org, for map tiles on the Expedition tab.
- Wikimedia (thumb.wikimedia.org), for photos of expedition spots.
- YouTube (youtube-nocookie.com), for videos embedded on the expedition spots that have one.

These services receive ordinary request data, such as your IP address and browser, under their own privacy policies. Apart from the host's storage check, none of them receive your walks or settings. Links you choose to open, such as Wikipedia articles, YouTube pages or your own web address in Settings, go where they point.

The **Listen** button uses your browser's built-in speech synthesis. Some browsers use online voices for it: check your browser's own policy.

### Bluetooth

The dashboard connects only to devices you pick in the browser's Bluetooth dialog: the walking pad, and a watch or heart-rate sensor.

## Health figures

Calories, heart rate, steps and temperature are estimates for your own information. They are not medical advice.

## Changes

Changes to this policy are published in the project's repository, with a new date at the top.

## Contact

gabrigmm@gmail.com
