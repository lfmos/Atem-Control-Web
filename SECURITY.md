# Security

This baseline has no login or TLS. Any admitted client can control live audiovisual equipment. Use only on an isolated, trusted local network; never expose the HTTP port to the Internet or a public/guest Wi-Fi. The two-device limit counts client IDs and is not authentication. Host/Origin checks are browser-oriented defenses, not identity verification. The default configuration is loopback-only. Restrict the firewall and configure only intended server IPv4 addresses and client subnet. Logs and `.env` must remain private. Report vulnerabilities privately to the repository maintainer rather than posting exploitable details or production network information publicly.

The distribution is a review candidate, not a security certification. Review dependency advisories and validate on isolated hardware before deployment.
