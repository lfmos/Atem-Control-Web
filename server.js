'use strict';

const fs = require('fs');
const path = require('path');
const util = require('util');
const express = require('express');
const http = require('http');
const { WebSocketServer, WebSocket } = require('ws');
const { Atem, Enums } = require('atem-connection');

const VERSION = '2.4.0';

const ATEM_IP = process.env.ATEM_IP;
if (require('node:net').isIP(ATEM_IP || '') !== 4) throw new Error('Set ATEM_IP to the switcher IPv4 address');
const WEB_HOST = process.env.WEB_HOST || '127.0.0.1';
const WEB_PORT = Number(process.env.WEB_PORT || 8080);
if (WEB_PORT !== 8080) throw new Error('Only port 8080 is supported by this baseline');
const LAN_IPS = [...new Set((process.env.LAN_IPS || process.env.LAN_IP || '127.0.0.1').split(',').map(v => v.trim()).filter(Boolean))];
const LAN_CIDR = process.env.LAN_CIDR || '127.0.0.1/32';

const MAX_DEVICES = 2;
const DEVICE_GRACE_MS = 8000;
const HEARTBEAT_MS = 15000;
const ATEM_RECONNECT_MIN_MS = 1000;
const ATEM_RECONNECT_MAX_MS = 15000;
const MAX_WS_PAYLOAD = 4096;
const COMMAND_COOLDOWN_MS = 35;

const ALLOWED_INPUTS = new Set([1, 2, 3, 4, 3010]);
const ALLOWED_VIDEO_OUT = new Set([1, 2, 3, 4, 9001, 10010]);

// Fairlight MIC input ids are stable; source ids are discovered dynamically
// from the live ATEM state because each input may be Stereo or Split Mono.
const AUDIO_INPUT_IDS = { 1: 1301, 2: 1302 };

// Fairlight mix option values used by ATEM protocol.
const AUDIO_OFF = 1;
const AUDIO_ON = 2;
const AUDIO_AFV = 4;

const MIX_MIN_SECONDS = 0.2;
const MIX_MAX_SECONDS = 3.0;

// Manual T-bar. Proven controllers such as Bitfocus Companion and IA-Tem
// drive ATEM transition position through the full 0..10000 range. The endpoint
// 10000 is significant: it lets the ATEM itself finish the transition and swap
// Program/Preview. Never send a synthetic reset-to-zero to 'commit' a pass.
const TBAR_MAX = 10000;
const TBAR_END_THRESHOLD = 9990;
const TBAR_SEND_INTERVAL_MS = 30;

// -----------------------------------------------------------------------------
// Logging
// -----------------------------------------------------------------------------

const LOG_DIR = path.join(__dirname, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'atem-control.log');
const MAX_LOG_BYTES = 3 * 1024 * 1024;

fs.mkdirSync(LOG_DIR, { recursive: true });

function rotateLogIfNeeded() {
    try {
        if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > MAX_LOG_BYTES) {
            const old = LOG_FILE + '.1';
            try { fs.rmSync(old, { force: true }); } catch {}
            fs.renameSync(LOG_FILE, old);
        }
    } catch {}
}

rotateLogIfNeeded();

function formatLogValue(value) {
    if (typeof value === 'string') return value;
    return util.inspect(value, { depth: 4, breakLength: 160, compact: true });
}

function writeLog(level, args) {
    const line = `${new Date().toISOString()} [${level}] ${args.map(formatLogValue).join(' ')}\n`;
    try { rotateLogIfNeeded(); fs.appendFileSync(LOG_FILE, line, 'utf8'); } catch {}
}

const nativeConsole = {
    log: console.log.bind(console),
    warn: console.warn.bind(console),
    error: console.error.bind(console),
};

console.log = (...args) => { writeLog('INFO', args); nativeConsole.log(...args); };
console.warn = (...args) => { writeLog('WARN', args); nativeConsole.warn(...args); };
console.error = (...args) => { writeLog('ERROR', args); nativeConsole.error(...args); };

// -----------------------------------------------------------------------------
// Network access control
// -----------------------------------------------------------------------------

function normalizeIp(value) {
    if (!value) return '';
    if (value.startsWith('::ffff:')) return value.slice(7);
    if (value === '::1') return '127.0.0.1';
    return value;
}

function ipv4ToInt(ip) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return null;
    return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function ipInCidr(ip, cidr) {
    const [network, prefixText] = cidr.split('/');
    const prefix = Number(prefixText);
    const ipInt = ipv4ToInt(ip);
    const netInt = ipv4ToInt(network);
    if (ipInt == null || netInt == null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    return (ipInt & mask) === (netInt & mask);
}

if (!LAN_IPS.length || LAN_IPS.some(ip => require('node:net').isIP(ip) !== 4 || !ipInCidr(ip, LAN_CIDR))) {
    throw new Error('LAN_IPS must contain IPv4 addresses inside LAN_CIDR');
}

function isLoopback(ip) {
    return ip === '127.0.0.1';
}

function isAllowedConnection(socket) {
    const remote = normalizeIp(socket.remoteAddress);
    const local = normalizeIp(socket.localAddress);

    if (isLoopback(remote)) return true;

    // Even though Node listens on 0.0.0.0 for boot reliability, LAN clients are
    // accepted only when they reached the intended LAN interface/address.
    return LAN_IPS.includes(local) && ipInCidr(remote, LAN_CIDR);
}

function validateHost(request) {
    const local = normalizeIp(request.socket.localAddress);
    const remote = normalizeIp(request.socket.remoteAddress);
    const port = WEB_PORT === 80 ? '' : `:${WEB_PORT}`;
    const host = String(request.headers.host || '').toLowerCase();
    if (isLoopback(local) && isLoopback(remote)) {
        return host === `127.0.0.1${port}` || host === `localhost${port}`;
    }
    return LAN_IPS.includes(local) && host === `${local}${port}`;
}

function validateOrigin(request) {
    if (!validateHost(request)) return false;
    return request.headers.origin === `http://${request.headers.host}`;
}

// -----------------------------------------------------------------------------
// HTTP / WebSocket
// -----------------------------------------------------------------------------

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', false);

app.use((req, res, next) => {
    if (!isAllowedConnection(req.socket) || !validateHost(req)) {
        res.status(403).type('text/plain').send('Forbidden');
        return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    next();
});

app.use(express.static(path.join(__dirname, 'public'), { etag: false, lastModified: false }));

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_PAYLOAD, perMessageDeflate: false });

server.on('upgrade', (request, socket, head) => {
    try {
        const url = new URL(request.url, 'http://localhost');
        if (url.pathname !== '/ws' || !isAllowedConnection(request.socket) || !validateOrigin(request)) {
            socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
            socket.destroy();
            return;
        }

        wss.handleUpgrade(request, socket, head, (ws) => {
            wss.emit('connection', ws, request);
        });
    } catch {
        socket.destroy();
    }
});

// -----------------------------------------------------------------------------
// ATEM state
// -----------------------------------------------------------------------------

const atem = new Atem();
let atemConnected = false;
let connectionEpoch = 0;
let atemReconnectTimer = null;
let atemReconnectDelayMs = ATEM_RECONNECT_MIN_MS;
let atemConnectInFlight = false;
let transitionLock = null;
let audioCommandBusy = false;
let endingBusy = false;
let activeWebCommands = 0;
let endingStage = null;
let lastCoreStateJson = '';

let tbarRestSide = 'left';
let tbarOwnerDeviceId = null;
let tbarSession = null;
let manualPartialSession = null;
let tbarDesiredRaw = null;
let lastTbarRawSent = null;
let tbarPumpRunning = false;
let tbarPumpPromise = Promise.resolve();
let lastTbarSendAt = 0;

// deviceId -> { sockets:Set<WebSocket>, releaseTimer:Timeout|null }
const devices = new Map();

// Store each source's previous non-Off mode so toggling back ON preserves AFV if
// someone changed it from Software Control. Fallback is normal ON.
const audioRestoreModes = new Map();

function getME() {
    return atem.state?.video?.mixEffects?.[0];
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function getVideoFps() {
    const mode = atem.state?.settings?.videoMode;
    const name = mode == null ? '' : String(Enums.VideoMode[mode] || '');

    if (name.includes('2398')) return 24000 / 1001;
    if (name.includes('2997')) return 30000 / 1001;
    if (name.includes('5994')) {
        return name.includes('i5994') || name.includes('525i5994') ? 30000 / 1001 : 60000 / 1001;
    }
    if (name.includes('i50') || name.includes('625i50')) return 25;
    if (name.includes('p60')) return 60;
    if (name.includes('p50')) return 50;
    if (name.includes('p30')) return 30;
    if (name.includes('p25')) return 25;
    if (name.includes('p24')) return 24;

    return 30000 / 1001; // installation fallback: 1080p29.97
}

function secondsToFrames(seconds) {
    return clamp(Math.round(seconds * getVideoFps()), 1, 250);
}

function framesToSeconds(frames) {
    if (!Number.isFinite(frames)) return null;
    return Number((frames / getVideoFps()).toFixed(1));
}

function getTransitionStyleName(style) {
    if (style == null) return null;
    return Enums.TransitionStyle[style] ?? String(style);
}

function getAudioSourceProps(input, source) {
    return atem.state?.fairlight?.inputs?.[input]?.sources?.[source]?.properties ?? null;
}

function getMicChannels(mic) {
    const input = AUDIO_INPUT_IDS[mic];
    if (!input) return [];

    const sources = atem.state?.fairlight?.inputs?.[input]?.sources;
    if (!sources) return [];

    return Object.keys(sources).sort().map((source) => ({ input, source }));
}

function getMicAudioState(mic) {
    const channels = getMicChannels(mic);
    const details = channels.map(({ input, source }) => {
        const props = getAudioSourceProps(input, source);
        return {
            input,
            source,
            mixOption: props?.mixOption ?? null,
            faderGain: props?.faderGain ?? null,
        };
    });

    const available = details.length > 0 && details.every((item) => [AUDIO_OFF, AUDIO_ON, AUDIO_AFV].includes(item.mixOption));
    const allOff = available && details.every((item) => item.mixOption === AUDIO_OFF);
    const allOn = available && details.every((item) => item.mixOption !== AUDIO_OFF);

    return {
        available,
        enabled: allOn,
        off: allOff,
        partial: available && !allOn && !allOff,
        details,
    };
}

function audioSignature(mics) {
    return JSON.stringify(mics.map(mic => getMicAudioState(mic).details.map(d => [d.input,d.source,d.mixOption])));
}

function waitForAtemCondition(check, timeoutMs, intervalMs = 30) {
    return new Promise((resolve) => {
        const started = Date.now();
        const timer = setInterval(() => {
            try {
                if (check()) {
                    clearInterval(timer);
                    resolve(true);
                    return;
                }
            } catch {}

            if (Date.now() - started >= timeoutMs) {
                clearInterval(timer);
                resolve(false);
            }
        }, intervalMs);
    });
}

async function applyAudioMics(mics, enabled, guard = () => true) {
    if (!atemConnected || audioCommandBusy) return false;

    const uniqueMics = [...new Set(mics)].filter((mic) => mic === 1 || mic === 2);
    if (!uniqueMics.length) return false;

    audioCommandBusy = true;
    const epoch = connectionEpoch;
    const stillConnected = () => atemConnected && connectionEpoch === epoch;
    broadcastState(true);

    try {
        const targets = [];

        for (const mic of uniqueMics) {
            const channels = getMicChannels(mic);
            if (!channels.length) {
                throw new Error(`MIC ${mic} sem sources Fairlight no estado atual.`);
            }
            for (const { input, source } of channels) {
                const props = getAudioSourceProps(input, source);
                if (!props || !Number.isFinite(props.mixOption)) {
                    throw new Error(`Fairlight source ausente: ${input}/${source}`);
                }

                const key = `${input}/${source}`;
                let target;

                if (!enabled) {
                    if (props.mixOption === AUDIO_ON || props.mixOption === AUDIO_AFV) {
                        audioRestoreModes.set(key, props.mixOption);
                    }
                    target = AUDIO_OFF;
                } else {
                    const saved = audioRestoreModes.get(key);
                    target = saved === AUDIO_AFV ? AUDIO_AFV : AUDIO_ON;
                }

                targets.push({ mic, input, source, target });
            }
        }

        for (const item of targets) {
            if (!stillConnected() || !guard() || !getAudioSourceProps(item.input, item.source)) return false;
            console.log(`[AUDIO] MIC ${item.mic} ${enabled ? 'ON' : 'OFF'} -> ${item.input}/${item.source}, mixOption=${item.target}`);
            await atem.setFairlightAudioMixerSourceProps(item.input, item.source, { mixOption: item.target });
        }

        let confirmed = await waitForAtemCondition(
            () => stillConnected() && guard() && targets.every((item) => getAudioSourceProps(item.input, item.source)?.mixOption === item.target),
            1600
        );

        if (!confirmed) {
            console.warn('[AUDIO] ATEM nao confirmou o estado solicitado.');
            return false;
        }

        console.log(`[AUDIO] confirmado ${enabled ? 'ON' : 'OFF'} para MIC(s) ${uniqueMics.join(',')}.`);
        return true;
    } catch (error) {
        console.error('[AUDIO ERROR]', error);
        return false;
    } finally {
        audioCommandBusy = false;
        broadcastState(true);
    }
}

async function setMicEnabled(mic, enabled) {
    return applyAudioMics([mic], enabled);
}

async function setAllAudioEnabled(enabled) {
    return applyAudioMics([1, 2], enabled);
}

function releaseTbarOwner(deviceId, reason, preservePartial = false) {
    if (tbarOwnerDeviceId !== deviceId) return;

    if (preservePartial && tbarSession) {
        manualPartialSession = { ...tbarSession };
    }

    console.log(`[T-BAR] controle liberado (${reason})${preservePartial ? ' - parcial preservada' : ''}`);
    tbarOwnerDeviceId = null;
    tbarSession = null;
    tbarDesiredRaw = null;
    lastTbarSendAt = 0;
    broadcastState(true);
}

function getTbarVisualPosition() {
    const transition = getME()?.transitionPosition;

    if (!transition) {
        return tbarRestSide === 'left' ? 0 : 100;
    }

    const raw = clamp(Number(transition.handlePosition ?? 0), 0, TBAR_MAX);
    const progress = (raw / TBAR_MAX) * 100;
    const side = tbarSession?.side ?? manualPartialSession?.side ?? tbarRestSide;

    return Number((side === 'left' ? progress : 100 - progress).toFixed(1));
}

function visualToTbarRaw(visualPosition, side) {
    const visual = clamp(Number(visualPosition), 0, 100);
    const progress = side === 'left' ? visual / 100 : (100 - visual) / 100;
    return clamp(Math.round(progress * TBAR_MAX), 0, TBAR_MAX);
}

async function runTbarPump() {
    if (tbarPumpRunning) return tbarPumpPromise;

    tbarPumpRunning = true;
    tbarPumpPromise = (async () => {
        try {
            while (tbarDesiredRaw != null && atemConnected && tbarOwnerDeviceId) {
                const session = tbarSession;
                const raw = tbarDesiredRaw;
                tbarDesiredRaw = null;

                const waitMs = TBAR_SEND_INTERVAL_MS - (Date.now() - lastTbarSendAt);
                if (waitMs > 0) await sleep(waitMs);

                if (!atemConnected || tbarSession !== session || !tbarOwnerDeviceId) break;
                if (raw === lastTbarRawSent) continue;

                await atem.setTransitionPosition(raw);
                if (tbarSession !== session) break;
                lastTbarRawSent = raw;
                lastTbarSendAt = Date.now();
            }
        } catch (error) {
            tbarDesiredRaw = null;
            console.error('[T-BAR PUMP ERROR]', error);
        } finally {
            tbarPumpRunning = false;
        }
    })();

    return tbarPumpPromise;
}

function queueTbarPosition(raw) {
    tbarDesiredRaw = raw;
    void runTbarPump();
}

async function flushTbarPump() {
    while (atemConnected && tbarOwnerDeviceId && (tbarPumpRunning || tbarDesiredRaw != null)) {
        await runTbarPump();
        if (tbarPumpRunning) await tbarPumpPromise;
    }
}

function isBusSwap(beforeProgram, beforePreview) {
    const me = getME();
    return me?.programInput === beforePreview && me?.previewInput === beforeProgram;
}

async function commitTbar(deviceId) {
    if (tbarOwnerDeviceId !== deviceId || !tbarSession || !atemConnected) return false;

    const session = tbarSession;
    if (session.finalizing) return false;
    session.finalizing = true;
    console.log(`[T-BAR] finalizando em 10000. PROGRAM=${session.beforeProgram} PREVIEW=${session.beforePreview}`);

    // Force the exact endpoint even if the browser's last throttled move was
    // 99.5%. Companion and IA-Tem both use 10000 as the full-stroke value.
    tbarDesiredRaw = TBAR_MAX;
    await flushTbarPump();

    let swapped = await waitForAtemCondition(
        () => isBusSwap(session.beforeProgram, session.beforePreview) && !getME()?.transitionPosition?.inTransition,
        1600
    );

    // No endpoint replay: a late confirmation must not start another transition.
    if (tbarSession !== session || !atemConnected) return false;

    if (swapped) {
        tbarRestSide = session.side === 'left' ? 'right' : 'left';
        manualPartialSession = null;
        console.log(`[T-BAR] concluido pelo ATEM. PROGRAM=${getME()?.programInput} PREVIEW=${getME()?.previewInput}`);
        sendDeviceNotice(deviceId, 'tbarResult', 'Transicao manual concluida.');
        releaseTbarOwner(deviceId, 'complete');
        return true;
    }

    // Leave the partial state untouched so the operator can move the lever back
    // or try the endpoint again. This is deliberately fail-safe: no hidden CUT,
    // AUTO, bus swap or handle reset is issued.
    const position = Number(getME()?.transitionPosition?.handlePosition ?? 0);
    const nearEnd = position >= TBAR_END_THRESHOLD;
    console.warn('[T-BAR] ATEM nao confirmou swap.', { position, transition: getME()?.transitionPosition });
    sendDeviceNotice(
        deviceId,
        'error',
        nearEnd
            ? 'ATEM chegou ao fim, mas nao confirmou a troca. Estado mantido sem reset.'
            : 'ATEM nao confirmou o fim do T-bar.'
    );
    releaseTbarOwner(deviceId, 'swap-not-confirmed', Boolean(getME()?.transitionPosition?.inTransition || position > 0));
    return false;
}

// Closing sequence: never stop the ATEM streaming/recording session.
function endingSignature() {
    const me = getME();
    return JSON.stringify([me?.programInput ?? null, me?.previewInput ?? null,
        me?.transitionProperties?.nextStyle ?? null, me?.transitionSettings?.mix?.rate ?? null,
        audioSignature([1, 2])]);
}

function endingReady() {
    const me = getME();
    const selection = me?.transitionProperties?.nextSelection;
    const bgOnly = selection === 1 || (Array.isArray(selection) && selection.length === 1 && selection[0] === 1);
    return Boolean(atemConnected && me && !endingBusy && !audioCommandBusy && !transitionLock &&
        !tbarOwnerDeviceId && !tbarPumpRunning && !manualPartialSession && !me.transitionPosition?.inTransition &&
        Number(me.transitionPosition?.handlePosition ?? 0) === 0 &&
        me.programInput != null && me.previewInput != null &&
        (me.programInput === 3010 || (getTransitionStyleName(me.transitionProperties?.nextStyle) === 'MIX' && bgOnly && Number.isInteger(me.transitionSettings?.mix?.rate))) &&
        [1, 2].every(m => getMicAudioState(m).available));
}

async function runEnding(expected) {
    if (!endingReady() || activeWebCommands !== 1 || expected !== endingSignature()) {
        throw new Error('Estado mudou ou ATEM ocupado. Use MIX/BKGD e segure novamente.');
    }
    const epoch = connectionEpoch;
    const connected = () => atemConnected && connectionEpoch === epoch;
    const initial = getME();
    const oldProgram = initial.programInput;
    const oldRate = initial.transitionSettings?.mix?.rate;
    const oldAudio = audioSignature([1, 2]);
    const rate = secondsToFrames(1);
    let rateChanged = false;
    const idle = () => connected() && !getME()?.transitionPosition?.inTransition && Number(getME()?.transitionPosition?.handlePosition ?? 0) === 0;
    const onMedia = () => idle() && getME()?.programInput === 3010;
    const mixBackground = () => {
        const p = getME()?.transitionProperties;
        const sel = p?.nextSelection;
        return getTransitionStyleName(p?.nextStyle) === 'MIX' && (sel === 1 || (Array.isArray(sel) && sel.length === 1 && sel[0] === 1));
    };
    const stage = value => { endingStage = value; console.log('[ENDING]', value); broadcastState(true); };
    const requireState = (ok, message) => { if (!ok) throw new Error(message); };
    endingBusy = true;
    try {
        if (oldProgram !== 3010) {
            stage('PREVIEW');
            if (getME()?.previewInput !== 3010) await atem.changePreviewInput(3010);
            requireState(await waitForAtemCondition(() => idle() && getME()?.programInput === oldProgram && getME()?.previewInput === 3010, 1600), 'Media Player nao confirmado no Preview. Audio preservado.');
            requireState(mixBackground(), 'Tipo de transicao mudou. Audio preservado.');
            stage('MIX');
            if (oldRate !== rate) { await atem.setMixTransitionSettings({ rate }); rateChanged = true; }
            requireState(await waitForAtemCondition(() => idle() && getME()?.programInput === oldProgram && getME()?.previewInput === 3010 && mixBackground() && getME()?.transitionSettings?.mix?.rate === rate, 1600), 'MIX nao confirmado. Audio preservado.');
            requireState(audioSignature([1,2]) === oldAudio, 'Audio alterado externamente. Encerramento cancelado.');
            stage('AUTO');
            await atem.autoTransition();
            requireState(await waitForAtemCondition(() => onMedia() && getME()?.previewInput === oldProgram, 4000), 'Media Player nao confirmado no Program. Audio preservado.');
        }
        requireState(onMedia() && audioSignature([1,2]) === oldAudio, 'Estado alterado externamente. Audio preservado.');
        stage('AUDIO');
        requireState(await applyAudioMics([1,2], false, onMedia), 'Audio nao confirmado. Confira MIC 1 e MIC 2 no ATEM.');
        requireState(onMedia() && [1,2].every(m => getMicAudioState(m).off), 'Estado final nao confirmado. Confira o ATEM.');
        stage('CONCLUIDO');
        return true;
    } finally {
        // Restore the previous MIX duration only when safe and still unchanged.
        try {
            if (rateChanged && idle() && getME()?.transitionSettings?.mix?.rate === rate) {
                await atem.setMixTransitionSettings({ rate: oldRate });
                if (!await waitForAtemCondition(() => connected() && getME()?.transitionSettings?.mix?.rate === oldRate, 1000)) console.warn('[ENDING] Duracao MIX anterior nao confirmada.');
            }
        } catch (err) { console.warn('[ENDING] Nao foi possivel restaurar MIX:', err.message); }
        endingBusy = false;
        endingStage = null;
        broadcastState(true);
    }
}

function buildCoreState() {
    const me = getME();
    const style = me?.transitionProperties?.nextStyle ?? null;
    const mixRate = me?.transitionSettings?.mix?.rate ?? null;

    return {
        type: 'state',
        version: VERSION,
        lanIps: LAN_IPS,
        atemConnected,
        program: me?.programInput ?? null,
        preview: me?.previewInput ?? null,
        videoOut: atem.state?.video?.auxilliaries?.[0] ?? null,
        mixRate,
        mixSeconds: mixRate == null ? null : framesToSeconds(mixRate),
        transitionStyle: style,
        transitionStyleName: getTransitionStyleName(style),
        inTransition: me?.transitionPosition?.inTransition ?? false,
        transitionLocked: Boolean(transitionLock),
        transitionLockType: transitionLock?.type ?? null,
        tbarBusy: Boolean(tbarOwnerDeviceId),
        tbarSide: tbarRestSide,
        tbarPosition: getTbarVisualPosition(),
        tbarPartial: Boolean(manualPartialSession),
        tbarExternalBusy: Boolean(me?.transitionPosition?.inTransition && !tbarOwnerDeviceId && !manualPartialSession),
        audioBusy: audioCommandBusy,
        endingBusy,
        endingStage,
        endingReady: endingReady(),
        endingSignature: endingSignature(),
        audioMic1: getMicAudioState(1),
        audioMic2: getMicAudioState(2),
        devices: devices.size,
        maxDevices: MAX_DEVICES,
    };
}

app.get('/health', (_req, res) => {
    const core = buildCoreState();
    res.json({
        ok: true,
        version: VERSION,
        uptimeSeconds: Math.round(process.uptime()),
        listen: `${WEB_HOST}:${WEB_PORT}`,
        lanIp: normalizeIp(_req.socket.localAddress),
        lanCidr: LAN_CIDR,
        atemIp: ATEM_IP,
        atemApiVersion: atem.apiVersion ?? null,
        atemModelId: atem.state?.info?.model ?? null,
        videoModeId: atem.state?.settings?.videoMode ?? null,
        videoModeName: atem.state?.settings?.videoMode == null ? null : (Enums.VideoMode[atem.state.settings.videoMode] ?? null),
        discoveredMic1Sources: getMicChannels(1),
        discoveredMic2Sources: getMicChannels(2),
        ...core,
    });
});

function sendJSON(socket, data) {
    if (socket.readyState === WebSocket.OPEN) {
        if (socket.bufferedAmount > 65536) { socket.terminate(); return; }
        socket.send(JSON.stringify(data));
    }
}

function sendState(socket, deviceId, core = buildCoreState()) {
    sendJSON(socket, {
        ...core,
        tbarOwnedByYou: Boolean(tbarOwnerDeviceId && tbarOwnerDeviceId === deviceId),
    });
}

function broadcastState(force = false) {
    const core = buildCoreState();
    const coreJson = JSON.stringify(core);

    if (!force && coreJson === lastCoreStateJson) return;
    lastCoreStateJson = coreJson;

    for (const [deviceId, record] of devices.entries()) {
        for (const socket of record.sockets) {
            sendState(socket, deviceId, core);
        }
    }
}

function sendDeviceNotice(deviceId, type, message) {
    const record = devices.get(deviceId);
    if (!record) return;
    for (const socket of record.sockets) {
        sendJSON(socket, { type, message });
    }
}

function canOperateTransition() {
    const me = getME();
    return atemConnected && !transitionLock && !tbarOwnerDeviceId && !me?.transitionPosition?.inTransition;
}

async function runConfirmedTransition(type, command, timeoutMs) {
    if (!canOperateTransition()) return false;

    const me = getME();
    const beforeProgram = me?.programInput;
    const beforePreview = me?.previewInput;
    if (beforeProgram == null || beforePreview == null) return false;

    transitionLock = { type, startedAt: Date.now() };
    broadcastState(true);

    try {
        await command();
        const swapped = await waitForAtemCondition(
            () => isBusSwap(beforeProgram, beforePreview) && !getME()?.transitionPosition?.inTransition,
            timeoutMs
        );
        if (!swapped) console.warn(`[TRANSITION] ${type} nao confirmado no prazo.`);
        return swapped;
    } catch (error) {
        console.error(`[TRANSITION ERROR] ${type}`, error);
        return false;
    } finally {
        transitionLock = null;
        broadcastState(true);
    }
}

function scheduleAtemReconnect() {
    if (atemReconnectTimer) return;
    const delay = atemReconnectDelayMs;
    console.log(`[ATEM] nova tentativa em ${delay} ms.`);
    atemReconnectTimer = setTimeout(() => {
        atemReconnectTimer = null;
        atemReconnectDelayMs = Math.min(atemReconnectDelayMs * 2, ATEM_RECONNECT_MAX_MS);
        void connectAtem();
    }, delay);
}

async function connectAtem() {
    if (atemConnected || atemConnectInFlight) return;
    atemConnectInFlight = true;
    try {
        console.log(`[ATEM] conectando em ${ATEM_IP}...`);
        await atem.connect(ATEM_IP);
    } catch (error) {
        console.error('[ATEM] falha ao iniciar conexao:', error);
        scheduleAtemReconnect();
    } finally {
        atemConnectInFlight = false;
    }
}

atem.on('error', (error) => {
    console.error('[ATEM ERROR]', error);
});

atem.on('connected', () => {
    connectionEpoch++;
    atemConnected = true;
    atemReconnectDelayMs = ATEM_RECONNECT_MIN_MS;
    if (atemReconnectTimer) {
        clearTimeout(atemReconnectTimer);
        atemReconnectTimer = null;
    }
    console.log('[OK] ATEM conectado');
    broadcastState(true);
});

atem.on('disconnected', () => {
    connectionEpoch++;
    atemConnected = false;
    transitionLock = null;
    manualPartialSession = null;
    lastTbarRawSent = null;
    if (tbarOwnerDeviceId) releaseTbarOwner(tbarOwnerDeviceId, 'atem-disconnected');
    console.warn('[OFFLINE] ATEM desconectado');
    broadcastState(true);
    scheduleAtemReconnect();
});

atem.on('stateChanged', (_state, paths) => {
    if (!tbarOwnerDeviceId && manualPartialSession) {
        const me = getME();
        if (isBusSwap(manualPartialSession.beforeProgram, manualPartialSession.beforePreview)) {
            tbarRestSide = manualPartialSession.side === 'left' ? 'right' : 'left';
            manualPartialSession = null;
            lastTbarRawSent = null;
            console.log('[T-BAR] parcial concluida externamente; lado atualizado.');
        } else if (!me?.transitionPosition?.inTransition ||
            me?.programInput !== manualPartialSession.beforeProgram ||
            me?.previewInput !== manualPartialSession.beforePreview) {
            manualPartialSession = null;
            lastTbarRawSent = null;
            console.log('[T-BAR] parcial cancelada/alterada externamente.');
        }
    }

    if (!Array.isArray(paths)) {
        broadcastState();
        return;
    }

    if (paths.some((p) =>
        p.includes('programInput') ||
        p.includes('previewInput') ||
        p.includes('transitionPosition') ||
        p.includes('transitionSettings') ||
        p.includes('transitionProperties') ||
        p.includes('auxilliaries') ||
        p.includes('fairlight.inputs.1301') ||
        p.includes('fairlight.inputs.1302')
    )) {
        broadcastState();
    }
});

// -----------------------------------------------------------------------------
// Web clients
// -----------------------------------------------------------------------------

function validateDeviceId(deviceId) {
    return typeof deviceId === 'string' && /^[A-Za-z0-9_-]{16,80}$/.test(deviceId);
}

function releaseDeviceLater(deviceId) {
    const record = devices.get(deviceId);
    if (!record || record.sockets.size > 0 || record.releaseTimer) return;

    record.releaseTimer = setTimeout(() => {
        const latest = devices.get(deviceId);
        if (!latest || latest.sockets.size > 0) return;
        if (tbarOwnerDeviceId === deviceId && !tbarSession?.finalizing) releaseTbarOwner(deviceId, 'device-disconnected', Boolean(getME()?.transitionPosition?.inTransition || getME()?.transitionPosition?.handlePosition > 0));
        devices.delete(deviceId);
        console.log(`[WEB] dispositivo liberado - ${devices.size}/${MAX_DEVICES}`);
        broadcastState(true);
    }, DEVICE_GRACE_MS);
}

wss.on('connection', (socket, request) => {
    const requestUrl = new URL(request.url, 'http://localhost');
    const deviceId = requestUrl.searchParams.get('deviceId');

    if (!validateDeviceId(deviceId)) {
        sendJSON(socket, { type: 'error', message: 'Identificacao de dispositivo invalida.' });
        socket.close(1008, 'deviceId');
        return;
    }

    let record = devices.get(deviceId);

    if (!record) {
        if (devices.size >= MAX_DEVICES) {
            sendJSON(socket, { type: 'limit', maxDevices: MAX_DEVICES });
            socket.close(1008, 'limit');
            console.warn('[LIMITE] terceiro dispositivo bloqueado');
            return;
        }

        record = { sockets: new Set(), releaseTimer: null };
        devices.set(deviceId, record);
    }

    if (record.releaseTimer) {
        clearTimeout(record.releaseTimer);
        record.releaseTimer = null;
    }

    if (record.sockets.size >= 1) {
        sendJSON(socket, {type:'error', message:'Este dispositivo ja possui uma aba ativa.'});
        socket.close(1008, 'duplicate-tab');
        return;
    }
    record.sockets.add(socket);
    socket.isAlive = true;
    socket.lastCommandAt = 0;

    socket.on('pong', () => { socket.isAlive = true; });
    socket.on('error', (error) => console.error('[WS ERROR]', error));

    console.log(`[WEB] dispositivo conectado - ${devices.size}/${MAX_DEVICES}`);
    sendState(socket, deviceId);
    broadcastState(true);

    socket.on('message', async (rawData, isBinary) => {
        if (isBinary) {
            socket.close(1003, 'text-only');
            return;
        }

        let message;
        try {
            message = JSON.parse(rawData.toString());
        } catch {
            sendJSON(socket, { type: 'error', message: 'Comando invalido.' });
            return;
        }

        if (socket.readyState !== WebSocket.OPEN) return;
        if (!message || typeof message.type !== 'string') return;

        // Continuous T-bar traffic must never lose start/commit/release because
        // of the generic button cooldown. Movement frequency is already bounded
        // by the dedicated T-bar pump below.
        const isTbarMessage = message.type === 'tbarStart' ||
            message.type === 'tbarMove' ||
            message.type === 'tbarCommit' ||
            message.type === 'tbarRelease';

        if (!isTbarMessage) {
            const now = Date.now();
            if (now - socket.lastCommandAt < COMMAND_COOLDOWN_MS) return;
            socket.lastCommandAt = now;
        }

        if (endingBusy) {
            sendJSON(socket, {type:'error', message:'Encerramento em andamento.'});
            return;
        }
        activeWebCommands++;
        try {
            if (message.type === 'ending') {
                try {
                    await runEnding(message.expected);
                    for (const record of devices.values()) for (const client of record.sockets) sendJSON(client, {type:'endingResult', message:'Encerramento confirmado: Media Player 1 + MICs OFF.'});
                } catch (error) {
                    console.warn('[ENDING] interrompido:', error.message);
                    sendJSON(socket, {type:'error', message:error.message});
                }
                return;
            }
            if (message.type === 'preview') {
                if (!atemConnected || transitionLock || tbarOwnerDeviceId || getME()?.transitionPosition?.inTransition) return;
                const input = Number(message.input);
                if (!ALLOWED_INPUTS.has(input) || getME()?.programInput === input) return;
                console.log(`[COMANDO] Preview -> ${input}`);
                await atem.changePreviewInput(input);
                return;
            }

            if (message.type === 'cut') {
                const ok = await runConfirmedTransition('CUT', () => atem.cut(), 1500);
                if (!ok) sendJSON(socket, { type: 'error', message: 'CUT nao confirmado pelo ATEM.' });
                return;
            }

            if (message.type === 'auto') {
                const ok = await runConfirmedTransition('AUTO', () => atem.autoTransition(), 6000);
                if (!ok) sendJSON(socket, { type: 'error', message: 'AUTO nao confirmado pelo ATEM.' });
                return;
            }

            if (message.type === 'mixDuration') {
                if (!atemConnected || transitionLock || tbarOwnerDeviceId || getME()?.transitionPosition?.inTransition) return;
                const seconds = Number(message.seconds);
                if (!Number.isFinite(seconds) || seconds < MIX_MIN_SECONDS || seconds > MIX_MAX_SECONDS) return;
                const rate = secondsToFrames(seconds);
                console.log(`[COMANDO] MIX RATE -> ${rate} frames`);
                await atem.setMixTransitionSettings({ rate });
                return;
            }

            if (message.type === 'videoOut') {
                if (!atemConnected) return;
                const source = Number(message.source);
                if (!ALLOWED_VIDEO_OUT.has(source)) return;
                console.log(`[COMANDO] VIDEO OUT -> ${source}`);
                await atem.setAuxSource(source, 0);
                return;
            }

            if (message.type === 'tbarStart') {
                if (!atemConnected || transitionLock || tbarPumpRunning || tbarOwnerDeviceId === deviceId) return;

                if (tbarOwnerDeviceId && tbarOwnerDeviceId !== deviceId) {
                    sendJSON(socket, { type: 'error', message: 'T-bar em uso no outro dispositivo.' });
                    return;
                }

                const me = getME();
                if (!me) return;

                if (me.transitionPosition?.inTransition && !manualPartialSession && !tbarOwnerDeviceId) {
                    sendJSON(socket, { type: 'error', message: 'Outra transicao esta em andamento no ATEM.' });
                    return;
                }

                if (manualPartialSession &&
                    (me.programInput !== manualPartialSession.beforeProgram ||
                     me.previewInput !== manualPartialSession.beforePreview)) {
                    manualPartialSession = null;
                }

                lastTbarRawSent = null;
                tbarOwnerDeviceId = deviceId;
                tbarSession = manualPartialSession
                    ? { ...manualPartialSession, resumedAt: Date.now() }
                    : {
                        side: tbarRestSide,
                        beforeProgram: me.programInput,
                        beforePreview: me.previewInput,
                        startedAt: Date.now(),
                    };

                tbarSession.finalizing = false;
                console.log(`[T-BAR] controle assumido. lado=${tbarSession.side}${manualPartialSession ? ' (retomada parcial)' : ''}`);
                broadcastState(true);
                return;
            }

            if (message.type === 'tbarMove') {
                if (!atemConnected || tbarOwnerDeviceId !== deviceId || !tbarSession || tbarSession.finalizing) return;

                const visual = Number(message.position);
                if (!Number.isFinite(visual) || visual < 0 || visual > 100) return;

                queueTbarPosition(Math.min(TBAR_MAX - 1, visualToTbarRaw(visual, tbarSession.side)));
                return;
            }

            if (message.type === 'tbarCommit') {
                if (tbarOwnerDeviceId !== deviceId || !tbarSession || tbarSession.finalizing) return;

                const visual = Number(message.position);
                if (!Number.isFinite(visual) || visual < 0 || visual > 100) return;
                const atEnd = tbarSession.side === 'left' ? visual >= 99.5 : visual <= 0.5;

                if (!atEnd) return;

                await commitTbar(deviceId);
                return;
            }

            if (message.type === 'tbarRelease') {
                if (tbarOwnerDeviceId !== deviceId || !tbarSession || tbarSession.finalizing) return;
                const session = tbarSession;
                session.finalizing = true;
                const visual = message.position;
                if (typeof visual === 'number' && Number.isFinite(visual) && visual >= 0 && visual <= 100) {
                    queueTbarPosition(Math.min(TBAR_MAX - 1, visualToTbarRaw(visual, session.side)));
                }
                await flushTbarPump();
                if (tbarSession !== session) return;
                const pos = getME()?.transitionPosition;
                releaseTbarOwner(deviceId, 'pointer-release', Boolean(pos?.inTransition || pos?.handlePosition > 0));
                return;
            }

            if (message.type === 'audioMic') {
                if (!atemConnected || audioCommandBusy) return;
                const mic = Number(message.mic);
                const enabled = message.enabled;
                if ((mic !== 1 && mic !== 2) || typeof enabled !== 'boolean') return;
                if (!getMicAudioState(mic).available || message.expected !== audioSignature([mic])) { sendJSON(socket,{type:'error',message:'Audio mudou; segure novamente.'}); return; }
                console.log(`[COMANDO] MIC ${mic} -> ${enabled ? 'ON' : 'OFF'}`);
                const ok = await setMicEnabled(mic, enabled);
                sendJSON(socket, ok
                    ? { type: 'audioResult', message: `MIC ${mic} ${enabled ? 'ligado' : 'desligado'}.` }
                    : { type: 'error', message: `ATEM nao confirmou MIC ${mic} ${enabled ? 'ON' : 'OFF'}.` });
                return;
            }

            if (message.type === 'audioAll') {
                if (!atemConnected || audioCommandBusy) return;
                const enabled = message.enabled;
                if (typeof enabled !== 'boolean') return;
                if (![1,2].every(m=>getMicAudioState(m).available) || message.expected !== audioSignature([1,2])) { sendJSON(socket,{type:'error',message:'Audio mudou; segure novamente.'}); return; }
                console.log(`[COMANDO] AUDIO GERAL -> ${enabled ? 'ON' : 'OFF'}`);
                const ok = await setAllAudioEnabled(enabled);
                sendJSON(socket, ok
                    ? { type: 'audioResult', message: `MIC 1 + MIC 2 ${enabled ? 'ligados' : 'desligados'}.` }
                    : { type: 'error', message: 'ATEM nao confirmou o comando de audio geral.' });
                return;
            }
        } catch (error) {
            console.error(`[COMANDO ERROR] ${message.type}`, error);
            sendJSON(socket, { type: 'error', message: `Falha ao executar ${message.type}.` });
        } finally {
            activeWebCommands--;
        }
    });

    socket.on('close', () => {
        const latest = devices.get(deviceId);
        if (!latest) return;
        latest.sockets.delete(socket);
        console.log(`[WEB] socket fechado - ${latest.sockets.size} aba(s) ativa(s)`);
        if (latest.sockets.size === 0) {
            if (tbarOwnerDeviceId === deviceId && !tbarSession?.finalizing) releaseTbarOwner(deviceId, 'socket-closed', Boolean(getME()?.transitionPosition?.inTransition || getME()?.transitionPosition?.handlePosition > 0 || tbarPumpRunning));
            releaseDeviceLater(deviceId);
        }
        broadcastState(true);
    });
});

const heartbeatTimer = setInterval(() => {
    for (const socket of wss.clients) {
        if (socket.isAlive === false) {
            socket.terminate();
            continue;
        }
        socket.isAlive = false;
        socket.ping();
    }
}, HEARTBEAT_MS);

wss.on('close', () => clearInterval(heartbeatTimer));

server.on('error', (error) => {
    console.error('[HTTP ERROR]', error);
    setTimeout(() => process.exit(1), 50);
});

server.listen(WEB_PORT, WEB_HOST, () => {
    console.log('');
    console.log('===========================================');
    console.log(`ATEM CONTROL ${VERSION}`);
    console.log('===========================================');
    console.log(`HTTP listen: ${WEB_HOST}:${WEB_PORT}`);
    console.log(`LAN permitido: ${LAN_IPS.join(', ')} <- ${LAN_CIDR}`);
    console.log(`ATEM: ${ATEM_IP}`);
    console.log(`WebSocket: /ws | limite ${MAX_DEVICES}`);
    console.log(`Log: ${LOG_FILE}`);
    console.log('===========================================');
    console.log('');
});

async function shutdown(signal) {
    console.log(`[SHUTDOWN] ${signal}`);
    clearInterval(heartbeatTimer);
    if (atemReconnectTimer) clearTimeout(atemReconnectTimer);

    for (const socket of wss.clients) {
        try { socket.close(1001, 'server shutdown'); } catch {}
    }

    try { await atem.disconnect(); } catch {}

    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
    console.error('[UNHANDLED REJECTION]', reason);
    setTimeout(() => process.exit(1), 50).unref();
});
process.on('uncaughtException', (error) => {
    console.error('[UNCAUGHT EXCEPTION]', error);
    process.exit(1);
});

void connectAtem();
