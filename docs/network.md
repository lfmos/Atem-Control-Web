# Network configuration

Default: `WEB_HOST=127.0.0.1`, `LAN_IPS=127.0.0.1`, `LAN_CIDR=127.0.0.1/32`. The gateway PC uses `http://localhost:8080`. Phones cannot use localhost to reach the PC.

For a trusted, isolated IPv4 LAN, set `WEB_HOST=0.0.0.0`, `LAN_CIDR` to the authorized client subnet, and choose one mode (both require a private IPv4 CIDR):

- Static: `LAN_IPS` contains actual gateway IPv4 addresses within that subnet.
- Dynamic: set `LAN_INTERFACE` to the exact OS adapter name for the operator network. Only current IPv4 addresses on that adapter inside the specified private CIDR are accepted. Missing adapter or mismatched subnet fails closed for remote connections. Keep the dedicated ATEM adapter separate. `LAN_IPS` is ignored in this mode.

Example only, not a site configuration:

```dotenv
ATEM_IP=192.0.2.10
WEB_HOST=0.0.0.0
LAN_CIDR=192.168.50.0/24
LAN_INTERFACE=Ethernet
# LAN_HOSTNAME=atem.local
```

Replace the documentation switcher address and all LAN settings with your actual authorized values. The optional `LAN_HOSTNAME` accepts a single configured `.local` HTTP Host, with matching WebSocket Origin. It does **not** advertise mDNS or create DNS records. Configure and test name resolution separately. IP changes are detected for new connections; an already-open browser using the old numeric address still needs a new URL. Use `ipconfig` (Windows) or `ip addr` (Linux) to locate the current address. `/health` on the gateway reports the allowed addresses. Restrict inbound TCP 8080 in the firewall to the intended clients; no port forwarding, public or guest networks. The device-ID limit is not authentication.

## Test before rollout

Confirm localhost, a permitted phone, a denied network, name resolution if enabled, a DHCP change, two client IDs, reconnection, and unchanged switcher connectivity. Check the host firewall and any VLAN or Wi-Fi isolation. The policy tests use simulated interfaces; actual DHCP, mDNS, firewall and hardware remain unverified.

Existing WebSocket sessions are disconnected if their network policy ceases to allow them. This does not discover a new URL or provide authentication.
