<div align="center">

# ATEM Control Web

**A mobile-first control surface for live audiovisual production.**

[![CI](https://github.com/lfmos/Atem-Control-Web/actions/workflows/checks.yml/badge.svg)](https://github.com/lfmos/Atem-Control-Web/actions/workflows/checks.yml)
![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=nodedotjs&logoColor=white)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Status](https://img.shields.io/badge/status-release%20candidate-orange)

[Português](README.pt-BR.md) · [Offline demo](demo/index.html) · [Architecture](docs/architecture.md) · [Security](SECURITY.md)

</div>

## Overview

ATEM Control Web is a local browser-based controller for the Blackmagic ATEM Mini Pro. The project originated from a real audiovisual workflow that needed an intuitive mobile interface, synchronized operators and reliable access without depending on the Internet. The original 2.4.0 baseline was deployed in a live production environment; this sanitized 2.4.1-rc.2 distribution is a separate release candidate, not that installation.

<table><tr><td width="58%" valign="top">

### Highlights

- Preview selection, CUT/AUTO, adjustable MIX and manual transitions.
- HDMI monitor output, microphone controls and guarded closing sequence.
- Real-time WebSocket state, reconnect backoff and two client IDs with a grace period.
- Optional interface-scoped dynamic IPv4 access; local-only default.
- Visible reasons for closing-sequence blocks.
- A standalone demo that never communicates with equipment.

</td><td align="center"><img src="docs/images/mobile-demo.png" width="280" alt="Mobile interface in offline simulation mode"><br><sub>Actual screenshot of the offline simulator; no hardware connected.</sub></td></tr></table>

## Try the interface

Download or clone the repository and open `demo/index.html` in a browser. Select a source, press CUT or AUTO, change Video Out, or hold the closing button. The demo is a UI simulation, not a protocol emulator. A hosted demo can be enabled separately via GitHub Pages; no hardware server should be hosted there.

## Architecture

```mermaid
flowchart LR
  A[Mobile browser] <-->|HTTP / WebSocket| B[Node.js gateway]
  C[Second browser] <-->|HTTP / WebSocket| B
  B <-->|ATEM protocol / Ethernet| D[ATEM Mini Pro]
```

Node.js · Express · ws · atem-connection · Vanilla JavaScript · HTML/CSS. The gateway confirms state against the switcher and applies command guards. See [architecture](docs/architecture.md) for details.

## Setup — experimental hardware distribution

Prerequisites: Node.js 22+, npm, ATEM Mini Pro over Ethernet, and a trusted isolated network. Do not replace a working installation or test during live production.

```sh
git clone https://github.com/lfmos/Atem-Control-Web.git
cd Atem-Control-Web
npm ci --ignore-scripts --no-audit
```

Copy `.env.example` to `.env` (`cp .env.example .env` on Linux/macOS, `Copy-Item .env.example .env` in PowerShell), set `ATEM_IP` to the switcher address and run `npm start`. Open `http://localhost:8080` on the gateway PC. The default is loopback-only. For LAN access, follow [network configuration](docs/network.md).

## Validation and limits

Run `npm test` for static checks and unit tests covering network policy and closing guards. CI installs the committed lockfile with lifecycle scripts disabled, smoke-checks dependency imports and runs npm audit; consult the latest run rather than assuming it passed. The offline simulator was exercised in Chromium at mobile and desktop widths. The new distribution has not been validated on physical hardware; the dependency lockfile is committed, but the hardware integration remains experimental. The closing sequence still requires MIX/BKGD unless Media Player 1 is already on Program. No login or TLS is implemented; never expose the controller to the Internet or guest networks.

## Release status

- **2.4.0:** field-deployed baseline, installation maintained separately.
- **2.4.1-rc.2:** portfolio/review candidate with DHCP-aware policy and ending diagnostics.
- **Pending before stable release:** physical integration checks and confirmation of redistribution rights. See [changelog](CHANGELOG.md).

Unofficial project, not affiliated with Blackmagic Design. Original project contributions are licensed under [MIT](LICENSE); third-party dependencies retain their own licenses.
