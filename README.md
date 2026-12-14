# ATEM Control Web

[Português](README.pt-BR.md) · [Architecture](docs/architecture.md) · [Security](SECURITY.md)

Mobile-first local web control surface for the Blackmagic ATEM Mini Pro. Built to simplify real-world audiovisual operations, with a Node.js gateway and synchronized browser controls.

> Review candidate derived from a field-deployed 2.4.0 baseline. The public configuration and dependency manifest have not yet been validated against physical hardware. Do not replace a working installation with this draft.

## Features

- Preview selection for four HDMI inputs and Media Player 1; CUT/AUTO and MIX duration.
- Manual transition bar, monitor output selection, microphone controls and guarded end-of-service sequence.
- Real-time state over WebSocket, reconnect backoff, two client IDs with a grace period.
- Local operation with explicit IPv4/CIDR allowlists and HTTP Host/WebSocket Origin checks.

## Offline demo

Open `demo/index.html` in a browser. It simulates controls locally and sends no hardware commands. It is not a protocol emulator or a physical hardware test.

## Setup (review candidate)

Requires Node.js 22+, npm and an Ethernet-connected ATEM Mini Pro. Copy `.env.example` to `.env` and set `ATEM_IP` to your switcher. Run `npm install`, then `npm start`; open `http://localhost:8080`. The default binds to loopback only. To enable trusted LAN access, configure `WEB_HOST`, `LAN_IPS` (server address) and `LAN_CIDR` (allowed client subnet) together, and restrict your firewall accordingly. Do not forward the port or expose it publicly. Do not test during live production.

The dependency versions are provisional because the original lockfile was not included in the source archive. The original Windows deployment scripts are deliberately excluded.

## Checks

`npm test` checks syntax, the Video Out control set and the absence of network transport in the demo. These checks do not verify the ATEM protocol, dependency installation, browser behavior or hardware.

## Status

Pending: exact dependency lockfile, dependency audit, integration and hardware tests, license/redistribution confirmation, dynamic LAN discovery and end-sequence improvements. Unofficial project; not affiliated with Blackmagic Design.
