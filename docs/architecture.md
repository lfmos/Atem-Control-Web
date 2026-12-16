# Architecture

```mermaid
flowchart LR
  A[Mobile browser] <-->|HTTP / WebSocket| B[Node.js gateway]
  C[Second browser] <-->|HTTP / WebSocket| B
  B <-->|ATEM protocol over Ethernet| D[ATEM Mini Pro]
```

The gateway exposes static controls and `/health`, validates incoming connections, manages device IDs and synchronizes state confirmed by the switcher. The browser does not connect directly to the ATEM. A dedicated switcher interface and a separate trusted client network may be used; no site-specific addresses are distributed.

The original 2.4.0 ending guards are preserved. The demo is a separate static page; it has no network transport and does not reproduce all timing or concurrency semantics.

## Release candidate changes

`src/network.js` contains the connection/Host/Origin policy and optional named-adapter address discovery. `src/ending.js` provides a pure evaluator for the closing guards and their diagnostic messages. The live closing sequence and hardware commands remain unchanged. See [network setup](network.md).
