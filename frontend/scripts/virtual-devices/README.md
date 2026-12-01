# Virtual devices

The UI's "Get started" onboarding lets users try Mender with virtual devices that run in a browser
window: a real Linux kernel compiled to WebAssembly ([unkernel](https://github.com/pithings/unkernel))
boots Debian 13 (arm64) with the stock Mender Client and mender-connect. The device window is `/ui/virtual-device.html` (`src/js/virtual-device`).

A deployment provides two things for it, configured in the UI container's environment:

| Variable | Purpose |
| --- | --- |
| `VIRTUAL_DEVICE_ASSETS_URL` | Base URL of `unkernel.wasm`, `distros/debian.erofs`, `disks/*.img` and `demo/*` (Range requests, CORS) |
| `VIRTUAL_DEVICE_RELAY_URL` | [Wisp](https://github.com/MercuryWorkshop/wisp-protocol) relay (`wss://`) carrying the guests' TCP connections |
| `VIRTUAL_DEVICE_SERVER_URL` | Optional: the server the devices connect to (default: the UI's origin) |

The onboarding is hidden unless the first two are set. The relay must only allow the server's API host
and its artifact storage host (port 443) - it would otherwise be an open TCP proxy. The kernel and
the disks are built against the same unkernel version: keep `unkernel` in this package and in the
UI's `package.json` in sync, and rebuild the disks when changing it.

## What the browser downloads

Nothing is downloaded up front except the kernel: the distro image and the disks are read lazily with
Range requests, only the blocks the guest touches (in chunks of 256 KiB, with read-ahead). Measured in
Chrome against the local setup (2026-11-25):

| | |
| --- | --- |
| cold start until the device asks to be accepted (kernel 11.3 MB, distro ~24 MB, disk ~32 MB, page 0.5 MB) | 68 MB |
| accept, first inventory, remote access ready | 22 MB |
| a deployment of the demo release | 0-5 MB |
| reload of the same device, with the browser's HTTP cache | 1 MB |

The disk holds ~51 MB of data (a 2 GiB file system, stored sparse); of the 73 MB distro image a
first session reads ~45 MB. The build keeps them small: it removes what only the installation needed
(gnupg), documentation except the license notices (identical ones hard-linked), and finally rewrites
the data disk as a fresh, densely packed file system (`steps/90-repack.sh`), so no blocks of deleted
files remain and read-ahead pulls in neighbouring data that is actually used.
For the warm numbers the assets must be cacheable: unkernel revalidates the kernel and reads disk
chunks with `cache: "force-cache"`, so serve them with `Cache-Control` (e.g. `public, max-age=...`),
an `ETag`, and `304` on `If-None-Match`. The kernel also compresses well (brotli: 11.3 → 3.5 MB); the
distro image is already compressed, and Range responses can't be.

## Building the images

```sh
npm ci
npm run build-images
```

Needs Node 24 and `mender-artifact`. The result lands in `./assets`:

- `disks/golden.img` - Debian with the stock client installed by the official installer
  (`get.mender.io`), device neutral: identity, key, configuration and state are created per device.
- `demo/` - the demo software the onboarding uploads for the user: a single-file release for tenants
  without the default demo artifact.

The device reports the device type `docker-client` (like Mender's existing virtual device), so
the demo artifact tenants start with (`mender-demo-artifact-*`, a `directory` update that serves a
small website on port 85) installs on it - the onboarding deploys that one when the tenant has it.

Each build step is a shell script in `images/steps` that boots the image in unkernel and runs as
root; read them for what exactly is in the images.

### What differs from a regular device

- **No systemd**: unkernel's Debian boots `kw-init`. The device window starts D-Bus and the daemons
  like their systemd units would. A minimal `systemctl` stand-in answers the one query Mender's tools
  use to find their daemons (`systemctl show --property=MainPID ...`); without it,
  `mender-update check-update` - and with it the server's "check for update" trigger through
  mender-connect - fails silently.
- **No rootfs-image updates** (no A/B partitions, no bootloader): application updates (Update
  Modules such as `single-file` and `directory`) work as on any device.
- **Polling**: the devices use the demo intervals (5 s updates and inventory, 30 s retries), so things
  happen right away during the onboarding. Hosted Mender rate-limits such frequent polling except for
  [test devices](https://docs.mender.io/overview/limits#test-devices), which devices of free trial
  tenants are by default (up to 10). A throttled device is told to retry up to ~20 minutes later, so the
  "Get started" UI also triggers an update check whenever a deployment is waiting.

## Local development

Against the local docker compose setup (`docker.mender.io`, self-signed certificate):

```sh
# the guests have to trust the local server: provide its certificate next to the assets
echo | openssl s_client -connect docker.mender.io:443 -servername docker.mender.io 2>/dev/null | openssl x509 > assets/server.crt
WISP_ALLOW=docker.mender.io:443,s3.docker.mender.io:443 npm run serve
```

This serves the assets and the relay on `http://localhost:8081`. Add the virtual device configuration
to the UI's `dist/env.js` (inside `mender_environment`):

```js
virtualDevices: { assetsUrl: 'http://localhost:8081', relayUrl: 'ws://localhost:8081/wisp/', serverUrl: 'https://docker.mender.io' }
```

and run the UI with `npm run serve` from the frontend folder. `serverUrl` is needed because the UI dev
server's origin (`https://localhost:8080`) is not reachable for the guests. Against another backend,
set `PROXY_TARGET` for the UI dev server and allow that server's API and artifact storage hosts in
`WISP_ALLOW` (the storage host is where the server's artifact download links point: S3, R2, ...).

A deployment whose server uses a certificate the guests don't trust by default (e.g. a private CA)
provides it as `server.crt` next to the assets in the same way.
