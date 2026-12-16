'use strict';
const { isIP } = require('node:net');
const os = require('node:os');
const normalizeIp = value => value === '::1' ? '127.0.0.1' : String(value || '').replace(/^::ffff:/, '');
const ipv4ToInt = ip => isIP(ip) === 4 ? ip.split('.').reduce((n, p) => (n * 256 + Number(p)) >>> 0, 0) : null;
function ipInCidr(ip, cidr) {
    const match = /^([^/]+)\/(\d{1,2})$/.exec(cidr);
    if (!match) return false;
    const a = ipv4ToInt(ip), b = ipv4ToInt(match[1]), bits = Number(match[2]);
    if (a === null || b === null || bits > 32) return false;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (a & mask) === (b & mask);
}
function createPolicy({ ips, cidr, port, iface = '', hostname = '', interfaces = os.networkInterfaces }) {
    const privateBlocks = ['10.0.0.0/8','172.16.0.0/12','192.168.0.0/16'];
    const [network, prefix] = cidr.split('/');
    const privateCidr = privateBlocks.some(block => ipInCidr(network, block) &&
        Number(prefix) >= Number(block.split('/')[1]) && ipInCidr(network, cidr));
    const loopbackOnly = cidr === '127.0.0.1/32';
    if (!privateCidr && !(loopbackOnly && !iface)) throw new Error('LAN requires an explicit private IPv4 CIDR or exact loopback');
    if (hostname && !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.local$/.test(hostname)) throw new Error('LAN_HOSTNAME must be a single .local name');
    if (!iface && (!ips.length || ips.some(ip => !ipInCidr(ip,cidr)))) throw new Error('LAN_IPS must contain IPv4 addresses inside LAN_CIDR');
    const addresses = () => iface ? [...new Set((interfaces()[iface] || []).filter(x => (x.family === 'IPv4' || x.family === 4) && !x.internal && ipInCidr(x.address,cidr)).map(x => x.address))] : ips.slice();
    const allowed = socket => {
        const local = normalizeIp(socket.localAddress), remote = normalizeIp(socket.remoteAddress);
        if (local === '127.0.0.1') return remote === local;
        return addresses().includes(local) && ipInCidr(remote,cidr);
    };
    const host = req => {
        if (!allowed(req.socket)) return false;
        const local = normalizeIp(req.socket.localAddress), value = String(req.headers.host || '').toLowerCase();
        const suffix = port === 80 ? '' : `:${port}`;
        return local === '127.0.0.1' ? [local+suffix,'localhost'+suffix].includes(value) : value === local+suffix || Boolean(hostname && value === hostname+suffix);
    };
    const origin = req => host(req) && req.headers.origin === `http://${req.headers.host}`;
    return { addresses, allowed, host, origin };
}
module.exports = { createPolicy, normalizeIp, ipInCidr };
