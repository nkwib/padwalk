# Self-hosting with shared storage

The dashboard works on its own: opened from any address, it keeps your data in that browser. Run the storage server when you want every phone and computer to see the same walks, settings and expedition.

> [!WARNING]
> The storage server has no authentication. Anyone who can reach it can read all stored walks and settings, add walks, and delete them. Run it on a home network or VPN only, or behind a reverse proxy that asks for a sign-in.

## What the server does

`server/server.mjs` is one file that uses only Node's built-in modules. It:

- serves the page's files,
- answers `POST /api/sync`: the page sends its copy of the data, and gets back the stored copy merged with it,
- answers `GET /health` with `200 OK` while it runs.

The stored copy lives in `state.json` in the data folder. The merge rules are in `web/sync.js`, which the page and the server both run:

- Walks from all devices are combined. A walk deleted on one device stays deleted everywhere.
- For settings and the expedition, the latest change wins. A change timed in the future (a device with its clock ahead) counts as made now.
- The theme is not shared. It stays per device.

The page syncs when it loads, shortly after each change, once a minute while it is in view, and when it comes back into view. The Storage indicator in the page header shows the last sync. When the server cannot be reached, changes wait in the browser and go up at the next sync.

Opened from an address without this server, such as the hosted copy or a plain file server, the page keeps everything in the browser. The indicator then normally reads "This device only".

## Prepare the files

From a checkout of the repository, in a POSIX shell:

```sh
tools/bundle.sh
```

`npm run bundle` runs the same script.

This writes `dist/site`: the contents of `web/` without the tests. Put it in a folder beside a copy of the server:

```
padwalk/
  server.mjs      copy of server/server.mjs
  site/           copy of dist/site
  data/           created on first start
```

## Option 1: run with Node

Needs Node 22 or later.

```sh
cd padwalk
node server.mjs
```

It prints the folders it uses and the port. Without the folder layout above, `node server/server.mjs` run from a checkout serves `web/` directly and keeps data in `server/data`.

Run directly like this, the server listens on all network interfaces. Use a firewall, or keep the port reachable only by your reverse proxy. To keep it running, use your system's service manager.

### Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8080` | Port to listen on. |
| `PAD_SITE` | `site/` beside `server.mjs` if it exists, otherwise `../web` from there | The page's files. Must contain `sync.js` and `stats.js`. |
| `PAD_DATA` | `data/` beside `server.mjs` | Where `state.json` and `backup/` are kept. |

Example: `PORT=9000 PAD_DATA=/var/lib/padwalk node server.mjs`.

## Option 2: run with Docker Compose

```
padwalk/
  compose.yaml    copy of server/compose.example.yaml
  server.mjs      copy of server/server.mjs
  site/           copy of dist/site
```

```sh
cd padwalk
docker compose up -d
```

The example:

- runs the official `node:24-alpine` image with `server.mjs` and `site/` mounted read-only,
- keeps the data in `./data`,
- publishes the port on `127.0.0.1:8080` only, for a reverse proxy on the same machine. Change the `ports` line to publish it elsewhere,
- runs with a read-only root filesystem, all Linux capabilities dropped, and a 128 MB memory limit.

## HTTPS and a reverse proxy

Web Bluetooth works only on HTTPS pages, or on `http://localhost`. A phone, or any computer other than the server, therefore needs the page over HTTPS with a certificate it trusts. Put a reverse proxy in front of the server (Caddy, nginx, Traefik or similar) and give it a certificate.

- **Pass the original `Host` header.** The server accepts a sync only when the browser's `Origin` matches the `Host` header it receives. Without it, every sync is refused and the page shows "Server unreachable, kept on this device". Caddy and Traefik pass the header by default. With nginx, add `proxy_set_header Host $host;`.
- **Serve it at the root of a host name**, or strip the path prefix in the proxy. The page calls `api/sync` relative to its own address, and the server expects `/api/sync`.
- **Add sign-in at the proxy** if the address is reachable from outside your home network or VPN.

A minimal Caddyfile, which also gets a certificate for a public host name:

```
padwalk.example.com {
	reverse_proxy 127.0.0.1:8080
}
```

On the phone, open the address in Chrome and install the page from the browser menu if you like.

## Moving existing data

Browser data belongs to the address it was recorded on. To bring walks from the hosted copy, or from another address, use **Export** in the History tab there, then **Import** on the new address. The next sync sends them to the server.

A browser that already has walks at the same address sends them at its first sync.

## Backups

- The first change of each day (by UTC date) copies the previous `state.json` to `data/backup/state-YYYY-MM-DD.json`. The newest 30 copies are kept.
- `state.json` is written to a temporary file first and then swapped in, so a crash cannot leave half a file.
- If `state.json` cannot be read, the server refuses to start, rather than overwrite it.
- To restore: stop the server, copy a backup over `data/state.json`, and start it again. Devices merge their own copies back in at their next sync, so a restore cannot remove walks, or undo deletions, that a device still holds.
- Include the whole data folder in your usual backups.

## Updating

1. Run `tools/bundle.sh` on the new version.
2. Replace `site/` with the new `dist/site`. Replace `server.mjs` too if it changed.
3. Restart the server. It reads the merge rules from `site/sync.js` once, at start. With Docker Compose: `docker compose restart`.

The server sends every file with `Cache-Control: no-cache`, and the page's service worker asks the server first, so browsers pick up the new version on their next load.

## Security notes

- There is no authentication. The `Origin` check only stops pages from other websites from syncing through a visitor's browser. It does not stop other programs: anything that can reach the port can read, add and delete data.
- Request bodies are limited to 8 MiB.
- Only files inside the site folder are served.
- See [SECURITY.md](../SECURITY.md) to report a problem.
