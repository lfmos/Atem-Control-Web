# Changelog

## 2.4.1-rc.2 — security review candidate

- Reject public CIDRs in both static and dynamic modes; only exact loopback or private IPv4 ranges.
- Revalidate WebSocket authorization on messages, outbound state and heartbeat; bound sockets and message rate.
- Align server Video Out command allowlist with the five visible controls.
- Committed npm lockfile from an audited installation; CI uses npm ci with lifecycle scripts disabled.
- MIT license for original project contributions.
- Additional regression tests. No changes to the installed field baseline or hardware certification.

## 2.4.1-rc.1 — portfolio review candidate

- Optional DHCP-aware allowlist scoped to an explicitly named adapter and private CIDR.
- Optional explicit `.local` Host acceptance (external resolution required).
- Closing-button block diagnostics without removing hardware guards.
- Network/ending unit tests, actual offline demo screenshot and improved bilingual documentation.
- CI dependency installation/audit check; no deployment.
- At this stage, physical integration, dependency lockfile, licensing and automatic MIX/BKGD preparation were pending.

## 2.4.0 — public review baseline

- Derived from the deployed mobile baseline; no Program option in the Video Out UI.
- Site-specific scripts excluded; configuration externalized with loopback-only defaults.
- Offline UI demonstration and static checks.
