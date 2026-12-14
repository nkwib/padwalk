# Security

## Reporting a vulnerability

Please report it privately, through GitHub's private vulnerability reporting: open this repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue.

Say which part is affected (the dashboard, the storage server or the watch app), how to reproduce the problem, and what an attacker could do with it.

Fixes go into the latest version on the default branch. There are no other supported versions.

## Known limits

These are part of the design. Reports that only restate them are not vulnerabilities.

- **The storage server has no authentication.** Anyone who can reach `server/server.mjs` can read all stored walks and settings, add walks, and delete them. Its `Origin` check only stops pages on other websites from syncing through a visitor's browser. Run it on a home network or VPN, or behind a reverse proxy that asks for a sign-in. See [docs/self-hosting.md](docs/self-hosting.md).
- **The pad accepts commands from any device in Bluetooth range** that connects to it. Padwalk cannot change that.
- **The watch app's Bluetooth service has no pairing or encryption.** While a session runs, any nearby device can connect and read heart rate and steps.

Ways around the `Origin` check, files served from outside the site folder, crashes of the storage server, and ways to make the page run code from walk data, imported files or synced data are all worth reporting.
