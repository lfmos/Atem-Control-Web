# Security

This baseline has no login or TLS. Any admitted client can control live audiovisual equipment. Use only on an isolated, trusted local network; never expose the HTTP port to the Internet or a public/guest Wi-Fi. The two-device limit counts client IDs and is not authentication. Host/Origin checks are browser-oriented defenses, not identity verification. The default configuration is loopback-only. Restrict the firewall and configure only intended server IPv4 addresses and client subnet. Logs and `.env` must remain private. Report vulnerabilities privately to the repository maintainer rather than posting exploitable details or production network information publicly.

The distribution is a review candidate, not a security certification. Review dependency advisories and validate on isolated hardware before deployment.

Dynamic addressing is opt-in and requires a named adapter and a private CIDR. A configured `.local` name only affects Host validation; it does not establish identity or create a discovery service. Keep the physical ATEM adapter and operator network separated. The new policy and ending guards have unit tests, but real network and hardware validation are pending.

Both static and dynamic modes reject public CIDRs. Active sockets are revalidated on traffic and heartbeat; connection and message limits reduce resource exhaustion but do not provide authentication or guarantee DoS resistance. Only the five exposed Video Out commands are accepted. Any trusted-LAN client may still operate the equipment.
