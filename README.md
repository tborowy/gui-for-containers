# GUIForContainers

Lightweight Linux desktop GUI that communicates directly with local or remote **Docker** and **Podman** daemons over Unix sockets or TCP/TLS.

![GUIForContainers icon](assets/icon.png)

## Features

- **Containers**: Grouped by Compose project, sortable and sticky table headers, multi-select bulk actions, and detailed modal with live logs, interactive exec terminal (`xterm.js`), filesystem browser, bind mounts & volumes inspector, raw `inspect` view, and real-time CPU/memory/network/disk I/O charts.
- **Images**: List, pull, inspect, run containers with custom ports/env/volumes, multi-select removal, and prune unused images.
- **Volumes**: Create, inspect attached containers and sizes, multi-select removal, and prune unused volumes.
- **Networks**: Create, inspect IPAM & connected containers, multi-select removal, and prune unused networks.
- **Image Builds**:
  - Live BuildKit step-by-step streaming (`--progress=rawjson`) for **both** builds started from the GUI and external CLI builds (`docker build`, `docker buildx build`, `docker compose build`).
  - Dedicated **Active Builds** tab using full viewport height with stage badges, running/completed/cached/error step counts, live timers, auto-expanded active steps, raw log toggle, and cancel support for GUI builds.
  - **Build History** tab with status filters (`All` / `Success` / `Failed`), search integration, configurable page sizes (`10`, `15`, `25`, `50`), and lazy-loaded step breakdowns.
- **Resources Dashboard**: Real-time aggregate CPU, memory, network, and disk I/O charts with selectable time ranges (`1m`, `5m`, `15m`, `1h`), disk usage breakdown (`df`), and selective reclaim/prune modal.
- **Host Terminal Drawer**: Built-in bash drawer accessible from the bottom status bar.
- **Flexible Connections**: Supports standard `/var/run/docker.sock`, rootless Docker sockets, Podman sockets, and remote TCP/HTTPS connections with optional TLS certificates.
- **System Tray**: Quick reopen and quit actions from the Linux system tray.

## Tech Stack

- **Desktop**: Electron
- **UI**: React 18, TypeScript, Tailwind CSS, Vite, `lucide-react`
- **Charts & Terminal**: Recharts, `@xterm/xterm` + `@xterm/addon-fit`
- **Engine API & CLI**: `dockerode`, Docker Buildx CLI (`rawjson` streaming), `tar-fs`

## Prerequisites

- Linux (with Docker Engine or Podman running and accessible by your user)
- Node.js 22+ and npm
- Docker Buildx CLI (`docker buildx`) for live BuildKit build discovery, streaming, and build history

## Quick Start

```bash
git clone git@github.com:tborowy/gui-for-containers.git
cd gui-for-containers
npm install
```

### Development

```bash
npm run dev
```

Starts Vite (`http://localhost:5173`), watches `electron/main.ts` and `electron/preload.ts` via `esbuild`, and launches Electron.

> **Note:** Changes in `electron/` are rebuilt automatically, while React changes hot-reload via Vite. Restart `npm run dev` to pick up main/preload process changes.

### Production Build & Packaging

```bash
# Build UI and Electron bundles
npm run build

# Run the built app
npm start

# Package AppImage and .deb into release/
npm run package:linux
```

## Configuration

Saved connection settings are stored in:

```text
~/.config/gui-for-containers/config.json
```

## License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.

## Disclaimer

GUIForContainers is an independent open-source project. It is not affiliated with, sponsored by, or endorsed by Docker, Inc. or Red Hat / Podman. "Docker" and "Podman" are trademarks of their respective owners and are used here strictly for descriptive purposes to indicate compatibility.
