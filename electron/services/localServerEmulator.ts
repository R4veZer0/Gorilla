import * as crypto from 'crypto';
import * as dns from 'dns';
import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as net from 'net';
import * as path from 'path';
import * as stream from 'stream';
import * as tls from 'tls';
import * as zlib from 'zlib';
import { execFile, execFileSync } from 'child_process';
import { SteamDiscoveryResult } from '../types';
import { createSaveBackup } from './saveGuard';
import {
  isOutboundFirewallRuleActive,
  isSteamProcessInOfflineMode,
  launchGameViaSteamProtocol,
  purgeAllGameFirewallRules,
  setOutboundFirewallBlock,
  setSteamOfflineMode,
} from './offlineGuard';

export const BASE_EMULATOR_DOMAINS = [
  '508223012e5a5ff19f30a391b2bdadc0.my.2k.com',
  'dnagw.2kcoretech.online',
  'push.api.2kcoretech.online',
  'guardian.api.2kcoretech.online',
  'portal.2k.com',
  'peg-26.wwe.2kgames.net',
  'gs-26.wwe.2kgames.net',
  'my.2k.com',
  'wwe.2k.com',
  'wwe2k.com',
  'www.wwe2k.com',
  'www.2ksports.com',
  'api.2k.com',
  'ugc.2k.com',
  'images.wwe2k.com',
  'api.2kcoretech.online',
  'mqtt.push.api.2kcoretech.online',
];

const HOSTS_PATH = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32',
  'drivers',
  'etc',
  'hosts'
);
const HOSTS_START = '# >>> GORILLA_EMULATOR_START';
const HOSTS_END = '# <<< GORILLA_EMULATOR_END';
import { getLogsDir, getUserDataDir } from './appPaths';
const PFX_PASS = 'GorillaLocalEmulator2026!';
function getVanillaBackupDir(): string {
  return path.join(getUserDataDir(), '_VanillaCaptureBackup');
}

export type EmulatorMode = 'stopped' | 'replay' | 'record';

export interface QueuedEmulatorImage {
  id: string;
  name: string;
  width: number;
  height: number;
  ddsFormat: 'BC7_UNORM' | 'BC3_UNORM';
  pngPath: string;
  sizeBytes: number;
  createdAt: string;
}

export interface CapturedSessionEntry {
  timestamp: string;
  protocol: 'http' | 'https';
  method: string;
  host: string;
  path: string;
  requestHeaders: Record<string, unknown>;
  requestBody: string;
  statusCode: number;
  responseHeaders: Record<string, unknown>;
  decodedResponseBody: string;
  responseBodyBase64?: string;
}

export interface EmulatorStatus {
  running: boolean;
  mode: EmulatorMode;
  httpPort: number;
  httpsPort: number;
  hostsActive: boolean;
  certInstalled: boolean;
  certThumbprint: string | null;
  logPath: string;
  capturePath: string;
  capturedCount: number;
  vanillaBackupActive: boolean;
  queuedImages: QueuedEmulatorImage[];
  requestCount: number;
  lastEndpoint: string | null;
  lastTlsError: string | null;
  lastMessage?: string;
}

let httpServer: http.Server | null = null;
let httpsServer: https.Server | null = null;
const extraHttpsServers: https.Server[] = [];
const extraRawServers: Array<net.Server | tls.Server> = [];
let portMonitorTimer: NodeJS.Timeout | null = null;
const SECONDARY_GS_PORTS = [26115, 26116, 26118, 26119, 26120];
let emulatorMode: EmulatorMode = 'stopped';
let activeStagingPath: string | null = null;
let activeDiscovery: SteamDiscoveryResult | null = null;
let activeCaThumbprint: string | null = null;
let activeDomains = new Set<string>(BASE_EMULATOR_DOMAINS);
const sniContextCache = new Map<string, tls.SecureContext>();
let requestCount = 0;
let lastEndpoint: string | null = null;
let lastTlsError: string | null = null;

function resolveLogsDir(stagingPath: string): string {
  try {
    return getLogsDir();
  } catch {
    const fallbackDir = path.join(stagingPath, 'logs');
    fs.mkdirSync(fallbackDir, { recursive: true });
    return fallbackDir;
  }
}

function resolveLogPath(stagingPath: string): string {
  return path.join(resolveLogsDir(stagingPath), 'emulator_traffic.log');
}

function resolveCapturePath(stagingPath: string): string {
  return path.join(resolveLogsDir(stagingPath), 'captured_2k_session.json');
}

function appendTrafficLog(logPath: string, line: string): void {
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${line}\n`, 'utf-8');
  } catch {
    // Non-fatal
  }
}

function loadCapturedSession(capturePath: string): CapturedSessionEntry[] {
  if (!fs.existsSync(capturePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(capturePath, 'utf-8'));
    return Array.isArray(parsed) ? (parsed as CapturedSessionEntry[]) : [];
  } catch {
    return [];
  }
}

function appendCapturedEntry(capturePath: string, entry: CapturedSessionEntry): void {
  const entries = loadCapturedSession(capturePath);
  entries.push(entry);
  fs.mkdirSync(path.dirname(capturePath), { recursive: true });
  fs.writeFileSync(capturePath, JSON.stringify(entries, null, 2), 'utf-8');
}

function getQueueDir(stagingPath: string): string {
  const dir = path.join(stagingPath, 'emulator_incoming_queue');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function listQueuedEmulatorImages(discovery: SteamDiscoveryResult): QueuedEmulatorImage[] {
  const queueFile = path.join(getQueueDir(discovery.stagingPath), 'queue.json');
  if (!fs.existsSync(queueFile)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(queueFile, 'utf-8'));
    if (!Array.isArray(parsed)) return [];
    return (parsed as QueuedEmulatorImage[]).filter((item) => fs.existsSync(item.pngPath));
  } catch {
    return [];
  }
}

function saveQueuedEmulatorImages(stagingPath: string, items: QueuedEmulatorImage[]): void {
  const queueFile = path.join(getQueueDir(stagingPath), 'queue.json');
  fs.writeFileSync(queueFile, JSON.stringify(items, null, 2), 'utf-8');
}

export function queueImageForEmulator(
  discovery: SteamDiscoveryResult,
  payload: {
    name: string;
    width: number;
    height: number;
    ddsFormat: 'BC7_UNORM' | 'BC3_UNORM';
    pngBase64: string;
  }
): { ok: boolean; message: string; queuedImages: QueuedEmulatorImage[] } {
  try {
    const cleanBase64 = payload.pngBase64.replace(/^data:image\/\w+;base64,/, '');
    if (!cleanBase64) {
      return {
        ok: false,
        message: 'No image data provided to queue.',
        queuedImages: listQueuedEmulatorImages(discovery),
      };
    }
    const buf = Buffer.from(cleanBase64, 'base64');
    const queueDir = getQueueDir(discovery.stagingPath);
    const id = `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const safeName =
      payload.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'custom_image';
    const pngPath = path.join(queueDir, `${id}_${safeName}.png`);
    fs.writeFileSync(pngPath, buf);

    const items = listQueuedEmulatorImages(discovery);
    items.push({
      id,
      name: payload.name.trim() || safeName,
      width: payload.width,
      height: payload.height,
      ddsFormat: payload.ddsFormat,
      pngPath,
      sizeBytes: buf.length,
      createdAt: new Date().toISOString(),
    });
    saveQueuedEmulatorImages(discovery.stagingPath, items);

    return {
      ok: true,
      message: `Queued "${payload.name}" (${payload.width}x${payload.height}) in Local Image Manager Incoming queue (${items.length} total).`,
      queuedImages: items,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Failed to queue image: ${(err as Error).message}`,
      queuedImages: listQueuedEmulatorImages(discovery),
    };
  }
}

export function removeQueuedEmulatorImage(
  discovery: SteamDiscoveryResult,
  id: string
): { ok: boolean; message: string; queuedImages: QueuedEmulatorImage[] } {
  const items = listQueuedEmulatorImages(discovery);
  const target = items.find((i) => i.id === id);
  if (target && fs.existsSync(target.pngPath)) {
    fs.rmSync(target.pngPath, { force: true });
  }
  const next = items.filter((i) => i.id !== id);
  saveQueuedEmulatorImages(discovery.stagingPath, next);
  return {
    ok: true,
    message: target ? `Removed "${target.name}" from Incoming queue.` : 'Queue updated.',
    queuedImages: next,
  };
}

function isHostsActive(): boolean {
  try {
    if (!fs.existsSync(HOSTS_PATH)) return false;
    const text = fs.readFileSync(HOSTS_PATH, 'utf-8');
    return text.includes(HOSTS_START) && text.includes(HOSTS_END);
  } catch {
    return false;
  }
}

const CDN_EXCLUDED_DOMAINS = new Set([
  'wwe2k-cdn.2ksports.com',
  'promotions-ew-assets.2kcoretech.online',
]);

function sleepSyncMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function writeHostsFileWithRetry(nextContent: string): void {
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      fs.writeFileSync(HOSTS_PATH, nextContent, 'utf-8');
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException)?.code || '';
      if ((code === 'EBUSY' || code === 'EACCES' || code === 'EPERM') && attempt < 5) {
        sleepSyncMs(200);
        continue;
      }
      break;
    }
  }
  const errObj = lastErr as NodeJS.ErrnoException | null;
  const code = errObj?.code || 'LOCKED';
  throw new Error(
    `Cannot write ${HOSTS_PATH} (${code}: ${errObj?.message || 'file is locked by another process'}). Close any hosts editor / pause antivirus or Windows Defender hosts protection, and ensure Gorilla.exe is running as Administrator.`
  );
}

function stripManagedAndDuplicateHostsLines(content: string, managedDomains: Set<string>): string {
  const withoutBlocks = content.replace(
    new RegExp(`\\r?\\n?${HOSTS_START}[\\s\\S]*?${HOSTS_END}\\r?\\n?`, 'g'),
    '\r\n'
  );
  const seenPairs = new Set<string>();
  const keptLines: string[] = [];
  for (const rawLine of withoutBlocks.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    const match = trimmed.match(/^(127\.0\.0\.1|0\.0\.0\.0)\s+([a-z0-9.-]+)(?:\s+#.*)?$/i);
    if (match) {
      const ip = match[1];
      const domain = match[2].toLowerCase();
      if (managedDomains.has(domain)) {
        continue;
      }
      const key = `${ip} ${domain}`;
      if (seenPairs.has(key)) {
        continue;
      }
      seenPairs.add(key);
    }
    keptLines.push(rawLine);
  }
  return keptLines.join('\r\n');
}

function writeHostsDomains(domains: Iterable<string>): void {
  const current = fs.existsSync(HOSTS_PATH) ? fs.readFileSync(HOSTS_PATH, 'utf-8') : '';
  const unique = Array.from(
    new Set(
      Array.from(domains)
        .map((d) => d.toLowerCase())
        .filter((d) => !CDN_EXCLUDED_DOMAINS.has(d))
    )
  ).sort();
  const managedSet = new Set<string>([
    ...BASE_EMULATOR_DOMAINS.map((d) => d.toLowerCase()),
    ...unique,
    ...CDN_EXCLUDED_DOMAINS,
  ]);
  const stripped = stripManagedAndDuplicateHostsLines(current, managedSet);
  const block = [HOSTS_START, ...unique.map((d) => `127.0.0.1 ${d}`), HOSTS_END].join('\r\n');
  const next = stripped.trimEnd() ? `${stripped.trimEnd()}\r\n\r\n${block}\r\n` : `${block}\r\n`;
  writeHostsFileWithRetry(next);
  const verified = fs.readFileSync(HOSTS_PATH, 'utf-8');
  if (!verified.includes('127.0.0.1 peg-26.wwe.2kgames.net')) {
    throw new Error(
      `Failed to verify hosts entry in ${HOSTS_PATH}. Please run Gorilla.exe as Administrator.`
    );
  }
  try {
    execFileSync('ipconfig', ['/flushdns'], { windowsHide: true });
  } catch {
    // Non-fatal
  }
}

function addDiscoveredDomainsToHosts(text: string, logPath: string): void {
  const found = text.match(/[a-z0-9.-]+\.(?:2k|2kgames|2ksports|2kcoretech|take2games|wwe2k)\.(?:com|online|net|io|org)/gi) || [];
  let added = false;
  for (const raw of found) {
    const host = raw.toLowerCase();
    // Never hijack CDN asset downloads during Live Recording so ResourceList/promo downloads complete fast
    if (CDN_EXCLUDED_DOMAINS.has(host)) continue;
    if (!activeDomains.has(host)) {
      activeDomains.add(host);
      added = true;
    }
  }
  if (added) {
    writeHostsDomains(activeDomains);
    appendTrafficLog(logPath, `[HOSTS_EXPANDED] Active domains=${activeDomains.size}`);
  }
}

function removeHostsEntries(): void {
  if (!fs.existsSync(HOSTS_PATH)) return;
  const current = fs.readFileSync(HOSTS_PATH, 'utf-8');
  const managedSet = new Set<string>([
    ...BASE_EMULATOR_DOMAINS.map((d) => d.toLowerCase()),
    ...Array.from(activeDomains).map((d) => d.toLowerCase()),
    ...CDN_EXCLUDED_DOMAINS,
  ]);
  const next = stripManagedAndDuplicateHostsLines(current, managedSet);
  if (next === current) return;
  writeHostsFileWithRetry(next.trimEnd() ? next.trimEnd() + '\r\n' : '');
  try {
    execFileSync('ipconfig', ['/flushdns'], { windowsHide: true });
  } catch {
    // Non-fatal
  }
}

function getCertDir(stagingPath: string): string {
  const dir = path.join(stagingPath, 'emulator_certs');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function ensureRootCa(stagingPath: string): string {
  const certDir = getCertDir(stagingPath);
  const caCerPath = path.join(certDir, 'gorilla_root_ca.cer');
  const caMetaPath = path.join(certDir, 'root_ca_meta.json');

  if (fs.existsSync(caCerPath) && fs.existsSync(caMetaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(caMetaPath, 'utf-8')) as { thumbprint?: string };
      if (meta.thumbprint) {
        const existsInMy = execFileSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-Command',
            `if (Test-Path 'Cert:\\LocalMachine\\My\\${meta.thumbprint}') { 'OK' }`,
          ],
          { encoding: 'utf-8', windowsHide: true, timeout: 10000 }
        ).trim();
        if (existsInMy === 'OK') {
          execFileSync(
            'powershell.exe',
            [
              '-NoProfile',
              '-Command',
              `Import-Certificate -FilePath '${caCerPath.replace(/'/g, "''")}' -CertStoreLocation Cert:\\LocalMachine\\Root | Out-Null`,
            ],
            { windowsHide: true, timeout: 15000 }
          );
          return meta.thumbprint;
        }
      }
    } catch {
      // Regenerate below
    }
  }

  // New Root CA being minted: wipe any old SNI leaf certs signed by previous CAs
  fs.rmSync(path.join(certDir, 'sni'), { recursive: true, force: true });
  sniContextCache.clear();

  const psScript = [
    `$ca = New-SelfSignedCertificate -DnsName 'Gorilla Studio 2K Root CA' -Subject 'CN=Gorilla Studio 2K Root CA' -CertStoreLocation 'Cert:\\LocalMachine\\My' -FriendlyName 'Gorilla Studio 2K Root CA' -NotAfter (Get-Date).AddYears(10) -KeyExportPolicy Exportable -KeyUsage CertSign,CRLSign,DigitalSignature -TextExtension @('2.5.29.19={text}CA=TRUE&pathlength=1') -HashAlgorithm SHA256`,
    `Export-Certificate -Cert $ca -FilePath '${caCerPath.replace(/'/g, "''")}' | Out-Null`,
    `Import-Certificate -FilePath '${caCerPath.replace(/'/g, "''")}' -CertStoreLocation 'Cert:\\LocalMachine\\Root' | Out-Null`,
    `Write-Output $ca.Thumbprint`,
  ].join('; ');

  const thumbprint = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-Command', psScript],
    { encoding: 'utf-8', windowsHide: true, timeout: 20000 }
  ).trim();

  fs.writeFileSync(caMetaPath, JSON.stringify({ thumbprint }, null, 2), 'utf-8');
  return thumbprint;
}

function getOrMintSniContext(stagingPath: string, servername: string): tls.SecureContext {
  const host = (servername || '508223012e5a5ff19f30a391b2bdadc0.my.2k.com').toLowerCase();
  const cached = sniContextCache.get(host);
  if (cached) return cached;

  const sniDir = path.join(getCertDir(stagingPath), 'sni');
  fs.mkdirSync(sniDir, { recursive: true });
  const safeHost = host.replace(/[^a-z0-9._-]/g, '_');
  const pfxPath = path.join(sniDir, `${safeHost}.pfx`);

  if (!fs.existsSync(pfxPath)) {
    const caThumb = activeCaThumbprint || ensureRootCa(stagingPath);
    activeCaThumbprint = caThumb;
    const dnsArr = Array.from(new Set([host, '127.0.0.1', 'localhost']))
      .map((d) => `'${d.replace(/'/g, "''")}'`)
      .join(',');
    const psScript = [
      `$ca = Get-Item 'Cert:\\LocalMachine\\My\\${caThumb}'`,
      `$leaf = New-SelfSignedCertificate -DnsName @(${dnsArr}) -Subject 'CN=${host.replace(/'/g, "''")}' -Signer $ca -CertStoreLocation 'Cert:\\LocalMachine\\My' -NotBefore (Get-Date).AddDays(-1) -NotAfter (Get-Date).AddYears(2) -KeyExportPolicy Exportable -KeySpec KeyExchange -KeyUsage DigitalSignature,KeyEncipherment -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.1') -HashAlgorithm SHA256`,
      `$pwd = ConvertTo-SecureString -String '${PFX_PASS}' -Force -AsPlainText`,
      `Export-PfxCertificate -Cert $leaf -FilePath '${pfxPath.replace(/'/g, "''")}' -Password $pwd | Out-Null`,
      `Remove-Item "Cert:\\LocalMachine\\My\\$($leaf.Thumbprint)" -Force -ErrorAction SilentlyContinue`,
    ].join('; ');

    execFileSync('powershell.exe', ['-NoProfile', '-Command', psScript], {
      windowsHide: true,
      timeout: 20000,
    });
  }

  const ctx = tls.createSecureContext({
    pfx: fs.readFileSync(pfxPath),
    passphrase: PFX_PASS,
  });
  sniContextCache.set(host, ctx);
  return ctx;
}

function uninstallRootCa(stagingPath: string): void {
  const caMetaPath = path.join(getCertDir(stagingPath), 'root_ca_meta.json');
  let thumb = activeCaThumbprint;
  if (!thumb && fs.existsSync(caMetaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(caMetaPath, 'utf-8')) as { thumbprint?: string };
      thumb = meta.thumbprint || null;
    } catch {
      thumb = null;
    }
  }
  if (!thumb) return;
  try {
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Get-ChildItem Cert:\\LocalMachine\\Root\\${thumb} -ErrorAction SilentlyContinue | Remove-Item -Force; Get-ChildItem Cert:\\LocalMachine\\My\\${thumb} -ErrorAction SilentlyContinue | Remove-Item -Force`,
      ],
      { windowsHide: true, timeout: 15000 }
    );
  } catch {
    // Non-fatal
  }
  activeCaThumbprint = null;
  sniContextCache.clear();
  fs.rmSync(path.join(getCertDir(stagingPath), 'sni'), { recursive: true, force: true });
  fs.rmSync(caMetaPath, { force: true });
}

function isVanillaBackupActive(): boolean {
  const backupDir = getVanillaBackupDir();
  return (
    fs.existsSync(path.join(backupDir, 'dinput8.dll')) ||
    fs.existsSync(path.join(backupDir, 'mods_override.cak'))
  );
}

function moveModsToVanillaBackup(gameDir: string | null): void {
  if (!gameDir || !fs.existsSync(gameDir)) return;
  const backupDir = getVanillaBackupDir();
  fs.mkdirSync(backupDir, { recursive: true });
  const pairs: Array<[string, string]> = [
    [path.join(gameDir, 'dinput8.dll'), path.join(backupDir, 'dinput8.dll')],
    [path.join(gameDir, 'mods', 'mods_override.cak'), path.join(backupDir, 'mods_override.cak')],
  ];
  for (const [src, dst] of pairs) {
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, dst);
      fs.rmSync(src, { force: true });
    }
  }
}

function restoreModsFromVanillaBackup(gameDir: string | null): void {
  if (!gameDir || !fs.existsSync(gameDir)) return;
  const backupDir = getVanillaBackupDir();
  const dinputBackup = path.join(backupDir, 'dinput8.dll');
  if (fs.existsSync(dinputBackup)) {
    fs.copyFileSync(dinputBackup, path.join(gameDir, 'dinput8.dll'));
    fs.rmSync(dinputBackup, { force: true });
  }
  const cakBackup = path.join(backupDir, 'mods_override.cak');
  if (fs.existsSync(cakBackup)) {
    const modsDir = path.join(gameDir, 'mods');
    fs.mkdirSync(modsDir, { recursive: true });
    fs.copyFileSync(cakBackup, path.join(modsDir, 'mods_override.cak'));
    fs.rmSync(cakBackup, { force: true });
  }
}

function decodeCompressedBody(raw: Buffer, encodingHeader: string | string[] | undefined): string {
  const enc = Array.isArray(encodingHeader) ? encodingHeader[0] : encodingHeader || '';
  try {
    if (/gzip/i.test(enc)) return zlib.gunzipSync(raw).toString('utf-8');
    if (/deflate/i.test(enc)) return zlib.inflateSync(raw).toString('utf-8');
    if (/br/i.test(enc)) return zlib.brotliDecompressSync(raw).toString('utf-8');
  } catch {
    // Fall back to raw UTF-8
  }
  return raw.toString('utf-8');
}

function resolveRealIpBypassingHosts(hostname: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const resolver = new dns.Resolver();
    resolver.setServers(['1.1.1.1', '8.8.8.8']);
    resolver.resolve4(hostname, (err, addresses) => {
      if (err || !addresses || addresses.length === 0) {
        reject(err || new Error(`DNS resolve failed for ${hostname}`));
      } else {
        resolve(addresses[0]);
      }
    });
  });
}

function sendJsonResponse(
  res: http.ServerResponse,
  statusCode: number,
  payload: unknown,
  logPath: string,
  method: string,
  url: string
): void {
  const json = JSON.stringify(payload);
  appendTrafficLog(logPath, `RESPONSE ${statusCode} ${method} ${url} | body=${json.slice(0, 1024)}`);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(json),
  });
  res.end(json);
}

async function handleLiveRecordProxy(
  protocol: 'http' | 'https',
  req: http.IncomingMessage,
  res: http.ServerResponse,
  reqBody: Buffer,
  _discovery: SteamDiscoveryResult,
  logPath: string,
  capturePath: string
): Promise<void> {
  const rawUrl = req.url || '/';
  const hostHeader = req.headers.host || '508223012e5a5ff19f30a391b2bdadc0.my.2k.com';
  const [hostPart, portPart] = hostHeader.split(':');
  const host = hostPart;
  const targetPort = portPart ? Number(portPart) : req.socket.localPort || (protocol === 'https' ? 443 : 80);
  const method = req.method || 'GET';

  try {
    const realIp = await resolveRealIpBypassingHosts(host);
    const outHeaders: Record<string, string | string[] | undefined> = { ...req.headers };
    delete outHeaders['content-length'];
    if (reqBody.length > 0) {
      outHeaders['content-length'] = String(reqBody.length);
    }

    const proxyReq = (protocol === 'https' ? https : http).request(
      {
        host: realIp,
        port: targetPort,
        method,
        path: rawUrl,
        servername: host,
        headers: { ...outHeaders, host: hostHeader },
      },
      (proxyRes) => {
        const resChunks: Buffer[] = [];
        proxyRes.on('data', (c: Buffer) => resChunks.push(c));
        proxyRes.on('end', () => {
          const rawResp = Buffer.concat(resChunks);
          const decodedBody = decodeCompressedBody(rawResp, proxyRes.headers['content-encoding']);
          const statusCode = proxyRes.statusCode || 200;

          if (rawUrl.toLowerCase().includes('/discovery')) {
            addDiscoveredDomainsToHosts(decodedBody, logPath);
          }

          appendCapturedEntry(capturePath, {
            timestamp: new Date().toISOString(),
            protocol,
            method,
            host,
            path: rawUrl,
            requestHeaders: req.headers as Record<string, unknown>,
            requestBody: reqBody.toString('utf-8'),
            statusCode,
            responseHeaders: proxyRes.headers as Record<string, unknown>,
            decodedResponseBody: decodedBody,
            responseBodyBase64: rawResp.toString('base64'),
          });

          appendTrafficLog(
            logPath,
            `RECORDED ${statusCode} ${method} ${protocol}://${host}${rawUrl} | resp=${decodedBody.slice(0, 1024)}`
          );

          res.writeHead(statusCode, proxyRes.headers);
          res.end(rawResp);
        });
      }
    );

    proxyReq.on('error', (err) => {
      appendTrafficLog(logPath, `[PROXY_ERROR] ${method} ${protocol}://${host}${rawUrl}: ${err.message}`);
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message }));
    });

    if (reqBody.length > 0) proxyReq.write(reqBody);
    proxyReq.end();
  } catch (err) {
    appendTrafficLog(logPath, `[PROXY_DNS_ERROR] ${host}: ${(err as Error).message}`);
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: (err as Error).message }));
  }
}

function handleOfflineReplay(
  protocol: 'http' | 'https',
  req: http.IncomingMessage,
  res: http.ServerResponse,
  reqBody: Buffer,
  discovery: SteamDiscoveryResult,
  logPath: string,
  capturePath: string
): void {
  const rawUrl = req.url || '/';
  const urlPath = rawUrl.split('?')[0];
  const lowerPath = urlPath.toLowerCase();
  const host = req.headers.host || '508223012e5a5ff19f30a391b2bdadc0.my.2k.com';
  const hostOnly = host.split(':')[0].toLowerCase();
  const method = req.method || 'GET';

  // 1. Image Manager binary download always serves our local queued PNG bytes
  if (lowerPath.includes('/images/download/') || lowerPath.includes('/ugc/images/file/')) {
    const id = path.basename(urlPath);
    const queued = listQueuedEmulatorImages(discovery);
    const item = queued.find((q) => q.id === id);
    if (item && fs.existsSync(item.pngPath)) {
      const bytes = fs.readFileSync(item.pngPath);
      appendTrafficLog(logPath, `RESPONSE 200 ${method} ${rawUrl} | binary PNG ${bytes.length} bytes`);
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': bytes.length });
      res.end(bytes);
      return;
    }
    sendJsonResponse(res, 404, { error: 'Queued image not found' }, logPath, method, rawUrl);
    return;
  }

  // 1b. Skip external CDN ResourceList patch downloads during Offline Replay
  if (lowerPath.includes('/api/resourcelist')) {
    sendJsonResponse(res, 200, { Items: [] }, logPath, method, rawUrl);
    return;
  }

  // 2. Check captured_2k_session.json for an exact or path-matched recording
  const captured = loadCapturedSession(capturePath);
  const exact = captured.find(
    (c) => c.method === method && c.host.toLowerCase() === hostOnly && c.path === rawUrl
  );
  const byPath =
    exact ||
    captured.find(
      (c) => c.method === method && c.path.split('?')[0].toLowerCase() === lowerPath
    );

  if (byPath) {
    let bodyOut = byPath.decodedResponseBody;
    let bodyModified = false;
    if (lowerPath.includes('/discovery')) {
      addDiscoveredDomainsToHosts(bodyOut, logPath);
    }

    // If this is an Image Manager / ContentSearch endpoint and we have queued local images, inject them
    if (
      lowerPath.includes('incoming') ||
      lowerPath.includes('image_manager') ||
      lowerPath.includes('/ugc/images') ||
      lowerPath.includes('contentsearch')
    ) {
      const queued = listQueuedEmulatorImages(discovery);
      if (queued.length > 0) {
        try {
          const parsed = JSON.parse(bodyOut) as Record<string, unknown>;
          const base = `${protocol}://${host}`;
          const mapped = queued.map((q) => ({
            id: q.id,
            ContentID: q.id,
            name: q.name,
            Title: q.name,
            width: q.width,
            height: q.height,
            format: q.ddsFormat,
            downloadUrl: `${base}/ugc/images/download/${q.id}`,
            url: `${base}/ugc/images/download/${q.id}`,
            createdAt: q.createdAt,
          }));
          if (Array.isArray(parsed.images)) parsed.images = [...mapped, ...parsed.images];
          else if (Array.isArray(parsed.items)) parsed.items = [...mapped, ...parsed.items];
          else if (Array.isArray(parsed.data)) parsed.data = [...mapped, ...parsed.data];
          else if (Array.isArray(parsed.Contents)) parsed.Contents = [...mapped, ...parsed.Contents];
          else parsed.images = mapped;
          bodyOut = JSON.stringify(parsed);
          bodyModified = true;
        } catch {
          // Leave captured body as-is if non-JSON
        }
      }
    }

    const cleanHeaders: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(byPath.responseHeaders || {})) {
      const lk = k.toLowerCase();
      if (lk === 'transfer-encoding' || lk === 'content-length') continue;
      if (bodyModified && lk === 'content-encoding') continue;
      if (!byPath.responseBodyBase64 && lk === 'content-encoding') continue;
      if (v !== undefined) cleanHeaders[k] = v as string | string[];
    }
    const bufOut =
      !bodyModified && byPath.responseBodyBase64
        ? Buffer.from(byPath.responseBodyBase64, 'base64')
        : Buffer.from(bodyOut, 'utf-8');
    cleanHeaders['content-length'] = String(bufOut.length);
    if (!cleanHeaders['content-type']) {
      cleanHeaders['content-type'] = 'application/json; charset=utf-8';
    }
    appendTrafficLog(
      logPath,
      `REPLAY ${byPath.statusCode} ${method} ${rawUrl} | ${bufOut.length} bytes (${cleanHeaders['content-type']})`
    );
    res.writeHead(byPath.statusCode, cleanHeaders);
    res.end(bufOut);
    return;
  }

  // 3. Fallback local stubs when no capture exists yet
  if (lowerPath === '/discovery/v1' || lowerPath.startsWith('/discovery/')) {
    const base = `${protocol}://${hostOnly}`;
    const mkSvc = (serviceId: string, contextPath: string) => ({
      serviceId,
      name: serviceId,
      serviceName: serviceId,
      scheme: protocol,
      baseUrl: base,
      contextPath,
      url: `${base}${contextPath}`,
      uri: `${base}${contextPath}`,
      tags: [] as string[],
    });
    const serviceList = [
      mkSvc('sso', '/sso'),
      mkSvc('auth', '/auth'),
      mkSvc('discovery', '/discovery/v1'),
      mkSvc('entitlements', '/entitlements/v1'),
      mkSvc('ugc', '/ugc/v1'),
      mkSvc('telemetry', '/telemetry/v1'),
    ];
    sendJsonResponse(
      res,
      200,
      { services: serviceList, items: serviceList, count: serviceList.length, total: serviceList.length },
      logPath,
      method,
      rawUrl
    );
    return;
  }

  if (
    lowerPath.includes('incoming') ||
    lowerPath.includes('image_manager') ||
    lowerPath.includes('/ugc/images') ||
    lowerPath.includes('contentsearch')
  ) {
    const queued = listQueuedEmulatorImages(discovery);
    const base = `${protocol}://${host}`;
    const mapped = queued.map((q) => ({
      id: q.id,
      ContentID: q.id,
      name: q.name,
      Title: q.name,
      width: q.width,
      height: q.height,
      format: q.ddsFormat,
      downloadUrl: `${base}/ugc/images/download/${q.id}`,
      createdAt: q.createdAt,
    }));
    sendJsonResponse(
      res,
      200,
      {
        ok: true,
        Result: 0,
        TotalCount: mapped.length,
        count: mapped.length,
        images: mapped,
        Contents: mapped,
      },
      logPath,
      method,
      rawUrl
    );
    return;
  }

  // Pegasus REST fallback handlers (/api/pegasusLogin, /api/PlayerGetMe, /api/GetParams, EULA/TOS/Privacy)
  if (lowerPath.includes('/api/pegasuslogin')) {
    sendJsonResponse(
      res,
      200,
      {
        Result: 0,
        SessionID: 'gorilla_pegasus_session_001',
        UserID: discovery.activeSteamId64 || '76561198061505398',
        NewUser: false,
        newUser: false,
        EULAVer: 1,
        BanEnd: 0,
        BanDurationHours: 0,
        BanReason: '',
      },
      logPath,
      method,
      rawUrl
    );
    return;
  }

  if (lowerPath.includes('/api/playergetme')) {
    sendJsonResponse(
      res,
      200,
      {
        Result: 0,
        UserID: discovery.activeSteamId64 || '76561198061505398',
        TotalUploadsAll: 0,
        TotalSavesAll: 0,
      },
      logPath,
      method,
      rawUrl
    );
    return;
  }

  if (
    lowerPath.includes('/api/getparams') ||
    lowerPath.includes('/api/eulaget') ||
    lowerPath.includes('/api/tosget') ||
    lowerPath.includes('/api/privacyget')
  ) {
    sendJsonResponse(res, 200, { Result: 0, Accepted: true, EULAVer: 1 }, logPath, method, rawUrl);
    return;
  }

  appendTrafficLog(logPath, `[UNMAPPED] ${protocol.toUpperCase()} ${method} ${rawUrl} | body=${reqBody.toString('utf-8').slice(0, 512)}`);
  sendJsonResponse(res, 200, { ok: true, emulator: 'gorilla-replay', path: urlPath }, logPath, method, rawUrl);
}

function handleEmulatorRequest(
  protocol: 'http' | 'https',
  req: http.IncomingMessage,
  res: http.ServerResponse,
  discovery: SteamDiscoveryResult,
  logPath: string,
  capturePath: string
): void {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    const reqBody = Buffer.concat(chunks);
    const rawUrl = req.url || '/';
    const urlPath = rawUrl.split('?')[0];
    const host = req.headers.host || '508223012e5a5ff19f30a391b2bdadc0.my.2k.com';
    const method = req.method || 'GET';
    requestCount += 1;
    lastEndpoint = `${method} ${urlPath}`;

    appendTrafficLog(
      logPath,
      `${protocol.toUpperCase()} ${method} ${protocol}://${host}${rawUrl} | headers=${JSON.stringify(req.headers)} | body=${reqBody.toString('utf-8').slice(0, 1024)}`
    );

    if (urlPath.toLowerCase().includes('/telemetry/v2/events') && reqBody.length > 0) {
      const bodyStr = reqBody.toString('utf-8');
      if (
        /is_disconnected_pegasus|has_error_|universe|myfaction|my_faction|island|creations|orion|disconnect/i.test(
          bodyStr
        )
      ) {
        appendTrafficLog(logPath, `[MODE_CONN] ${bodyStr.slice(0, 1024)}`);
      }
    }

    if (emulatorMode === 'record') {
      void handleLiveRecordProxy(protocol, req, res, reqBody, discovery, logPath, capturePath);
    } else {
      handleOfflineReplay(protocol, req, res, reqBody, discovery, logPath, capturePath);
    }
  });
}

function handleMqttWebSocketUpgradeLocal(
  req: http.IncomingMessage,
  socket: stream.Duplex,
  head: Buffer,
  logPath: string
): void {
  const host = req.headers.host || 'mqtt.push.api.2kcoretech.online';
  const rawUrl = req.url || '/mqtt';
  const wsKey = req.headers['sec-websocket-key'];
  const wsProto = req.headers['sec-websocket-protocol'];
  requestCount += 1;
  lastEndpoint = `WS ${rawUrl}`;

  if (typeof wsKey !== 'string' || !wsKey) {
    socket.destroy();
    return;
  }

  const accept = crypto
    .createHash('sha1')
    .update(wsKey + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  const lines = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
  ];
  if (typeof wsProto === 'string' && wsProto.toLowerCase().includes('mqtt')) {
    lines.push('Sec-WebSocket-Protocol: mqtt');
  }
  lines.push('', '');
  socket.write(lines.join('\r\n'));
  appendTrafficLog(logPath, `WS 101 Switching Protocols wss://${host}${rawUrl} (proto=${wsProto || 'none'})`);

  let rxBuf = head && head.length > 0 ? Buffer.from(head) : Buffer.alloc(0);

  const processFrames = () => {
    while (rxBuf.length >= 2) {
      const b0 = rxBuf[0];
      const b1 = rxBuf[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (rxBuf.length < 4) return;
        payloadLen = rxBuf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (rxBuf.length < 10) return;
        payloadLen = Number(rxBuf.readBigUInt64BE(2));
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (rxBuf.length < offset + maskLen + payloadLen) return;

      const maskKey = masked ? rxBuf.subarray(offset, offset + 4) : null;
      offset += maskLen;
      const payload = Buffer.from(rxBuf.subarray(offset, offset + payloadLen));
      if (maskKey) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= maskKey[i & 3];
        }
      }
      rxBuf = rxBuf.subarray(offset + payloadLen);

      if (opcode === 0x08) {
        socket.end(Buffer.from([0x88, 0x00]));
        return;
      }
      if (opcode === 0x09) {
        socket.write(Buffer.from([0x8a, 0x00]));
        continue;
      }
      if ((opcode === 0x02 || opcode === 0x01 || opcode === 0x00) && payload.length > 0) {
        const pktType = payload[0] & 0xf0;
        if (pktType === 0x10) {
          socket.write(Buffer.from([0x82, 0x04, 0x20, 0x02, 0x00, 0x00]));
          appendTrafficLog(logPath, `MQTT CONNECT -> CONNACK sent (wss://${host}${rawUrl})`);
        } else if (pktType === 0x80 && payload.length >= 4) {
          socket.write(Buffer.from([0x82, 0x05, 0x90, 0x03, payload[2], payload[3], 0x00]));
          appendTrafficLog(logPath, `MQTT SUBSCRIBE -> SUBACK sent`);
        } else if (pktType === 0xc0) {
          socket.write(Buffer.from([0x82, 0x02, 0xd0, 0x00]));
        }
      }
    }
  };

  if (rxBuf.length > 0) processFrames();
  socket.on('data', (chunk: Buffer) => {
    rxBuf = Buffer.concat([rxBuf, chunk]);
    processFrames();
  });
  socket.on('error', () => {
    // Ignore client disconnect errors
  });
}

function handleMqttWebSocketUpgrade(
  req: http.IncomingMessage,
  socket: stream.Duplex,
  head: Buffer,
  logPath: string
): void {
  if (emulatorMode !== 'record') {
    handleMqttWebSocketUpgradeLocal(req, socket, head, logPath);
    return;
  }

  const rawHost = req.headers.host || 'mqtt.push.api.2kcoretech.online';
  const hostname = rawHost.split(':')[0];
  const rawUrl = req.url || '/mqtt';
  requestCount += 1;
  lastEndpoint = `WS ${rawUrl}`;

  void (async () => {
    try {
      const realIp = await resolveRealIpBypassingHosts(hostname);
      const upstream = tls.connect(
        {
          host: realIp,
          port: 443,
          servername: hostname,
          rejectUnauthorized: false,
        },
        () => {
          const headerLines = [`GET ${rawUrl} HTTP/1.1`];
          for (const [k, v] of Object.entries(req.headers)) {
            if (v !== undefined) {
              headerLines.push(`${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
            }
          }
          headerLines.push('', '');
          upstream.write(headerLines.join('\r\n'));
          if (head && head.length > 0) upstream.write(head);
          appendTrafficLog(logPath, `[MQTT_LIVE_PROXY] Connected wss://${hostname}${rawUrl} -> ${realIp}:443`);
          socket.pipe(upstream);
          upstream.pipe(socket);
        }
      );

      let fallbackUsed = false;
      upstream.on('error', (err) => {
        appendTrafficLog(logPath, `[MQTT_LIVE_PROXY_ERR] ${hostname}: ${err.message} (falling back to local MQTT)`);
        if (!fallbackUsed && !socket.destroyed) {
          fallbackUsed = true;
          handleMqttWebSocketUpgradeLocal(req, socket, head, logPath);
        }
      });
      socket.on('error', () => upstream.destroy());
    } catch (err) {
      appendTrafficLog(logPath, `[MQTT_LIVE_DNS_ERR] ${hostname}: ${(err as Error).message}`);
      handleMqttWebSocketUpgradeLocal(req, socket, head, logPath);
    }
  })();
}

async function startServerCore(discovery: SteamDiscoveryResult, mode: 'record' | 'replay'): Promise<void> {
  activeDiscovery = discovery;
  activeStagingPath = discovery.stagingPath;
  emulatorMode = mode;
  requestCount = 0;
  lastEndpoint = null;
  lastTlsError = null;

  const logPath = resolveLogPath(discovery.stagingPath);
  const capturePath = resolveCapturePath(discovery.stagingPath);

  activeDomains = new Set<string>(BASE_EMULATOR_DOMAINS);
  for (const entry of loadCapturedSession(capturePath)) {
    if (entry.host) activeDomains.add(entry.host.toLowerCase());
  }

  activeCaThumbprint = ensureRootCa(discovery.stagingPath);
  getOrMintSniContext(discovery.stagingPath, '508223012e5a5ff19f30a391b2bdadc0.my.2k.com');
  writeHostsDomains(activeDomains);

  if (!httpServer) {
    httpServer = http.createServer((req, res) =>
      handleEmulatorRequest('http', req, res, discovery, logPath, capturePath)
    );
    await new Promise<void>((resolve, reject) => {
      httpServer!.once('error', (err) => {
        appendTrafficLog(logPath, `[LISTEN_ERROR:80] ${err.message}`);
        reject(err);
      });
      httpServer!.listen(80, '127.0.0.1', () => {
        appendTrafficLog(logPath, '[BOUND] 127.0.0.1:80 (HTTP)');
        resolve();
      });
    });
  }

  if (!httpsServer) {
    const defaultCtx = getOrMintSniContext(
      discovery.stagingPath,
      '508223012e5a5ff19f30a391b2bdadc0.my.2k.com'
    );
    for (const preHost of [
      'peg-26.wwe.2kgames.net',
      'gs-26.wwe.2kgames.net',
      'dnagw.2kcoretech.online',
      'push.api.2kcoretech.online',
      'mqtt.push.api.2kcoretech.online',
    ]) {
      getOrMintSniContext(discovery.stagingPath, preHost);
    }
    const defaultPfx = fs.readFileSync(
      path.join(
        getCertDir(discovery.stagingPath),
        'sni',
        '508223012e5a5ff19f30a391b2bdadc0.my.2k.com.pfx'
      )
    );
    const createTlsListener = (port: number): Promise<https.Server> => {
      const srv = https.createServer(
        {
          minVersion: 'TLSv1.2',
          SNICallback: (servername, cb) => {
            try {
              const ctx = getOrMintSniContext(discovery.stagingPath, servername);
              cb(null, ctx);
            } catch (err) {
              const e = err as NodeJS.ErrnoException;
              appendTrafficLog(
                logPath,
                `[SNI_ERROR:${port}] servername=${servername || 'none'} code=${e.code || 'ERR'} msg=${e.message} | ${e.stack || ''}`
              );
              cb(null, defaultCtx);
            }
          },
        },
        (req, res) => handleEmulatorRequest('https', req, res, discovery, logPath, capturePath)
      );
      srv.setSecureContext({ pfx: defaultPfx, passphrase: PFX_PASS });
      srv.on('tlsClientError', (err, tlsSocket) => {
        const e = err as NodeJS.ErrnoException;
        const sni = (tlsSocket as tls.TLSSocket | undefined)?.servername || 'none';
        const remote = tlsSocket?.remoteAddress || 'unknown';
        lastTlsError = `${remote}:${port} (sni=${sni}): ${e.code || 'TLS'} ${e.message}`;
        appendTrafficLog(
          logPath,
          `[TLS_ERROR:${port}] remote=${remote} sni=${sni} code=${e.code || 'TLS'} msg=${e.message} | stack=${(e.stack || '').replace(/\r?\n/g, ' -> ')}`
        );
      });
      srv.on('sessionError', (err) => {
        const e = err as NodeJS.ErrnoException;
        appendTrafficLog(
          logPath,
          `[TLS_SESSION_ERROR:${port}] code=${e.code || 'ERR'} msg=${e.message}`
        );
      });
      srv.on('upgrade', (req, socket, head) => {
        handleMqttWebSocketUpgrade(req, socket, head, logPath);
      });
      return new Promise<https.Server>((resolve, reject) => {
        srv.once('error', (err) => {
          appendTrafficLog(logPath, `[LISTEN_ERROR:${port}] ${err.message}`);
          reject(err);
        });
        srv.listen(port, '127.0.0.1', () => {
          appendTrafficLog(logPath, `[BOUND] 127.0.0.1:${port} (HTTPS/WSS)`);
          resolve(srv);
        });
      });
    };

    void defaultCtx;
    httpsServer = await createTlsListener(443);
    // Bind primary VCOnline port (26117) as HTTPS/WSS
    for (const extraPort of [26117]) {
      try {
        const extra = await createTlsListener(extraPort);
        extraHttpsServers.push(extra);
      } catch (err) {
        appendTrafficLog(logPath, `[WARN] Could not bind optional port ${extraPort}: ${(err as Error).message}`);
      }
    }

    // Bind secondary gs-26 game-server/lobby ports with smart TCP/TLS/HTTP auto-detection
    const createSmartGsPortListener = async (port: number): Promise<void> => {
      const internalHttp = http.createServer((req, res) =>
        handleEmulatorRequest('https', req, res, discovery, logPath, capturePath)
      );
      internalHttp.on('upgrade', (req, socket, head) =>
        handleMqttWebSocketUpgrade(req, socket, head, logPath)
      );

      const internalTls = tls.createServer(
        {
          minVersion: 'TLSv1.2',
          pfx: defaultPfx,
          passphrase: PFX_PASS,
          SNICallback: (servername, cb) => {
            try {
              const ctx = getOrMintSniContext(discovery.stagingPath, servername || 'gs-26.wwe.2kgames.net');
              cb(null, ctx);
            } catch (err) {
              cb(err as Error, defaultCtx);
            }
          },
        },
        (tlsSocket) => {
          const sniHost = (tlsSocket as tls.TLSSocket & { servername?: string }).servername || 'gs-26.wwe.2kgames.net';
          tlsSocket.once('data', (firstChunk: Buffer) => {
            const headStr = firstChunk.subarray(0, 12).toString('ascii');
            if (/^(GET|POST|PUT|DELETE|HEAD|OPTIONS|PATCH)\s/.test(headStr)) {
              tlsSocket.unshift(firstChunk);
              internalHttp.emit('connection', tlsSocket);
              return;
            }
            appendTrafficLog(
              logPath,
              `[GS_RAW_TLS:${port}] host=${sniHost} len=${firstChunk.length} hex=${firstChunk.subarray(0, 64).toString('hex')}`
            );
            if (emulatorMode === 'record') {
              void (async () => {
                try {
                  const realIp = await resolveRealIpBypassingHosts(sniHost);
                  const upstream = tls.connect(
                    { host: realIp, port, servername: sniHost, rejectUnauthorized: false },
                    () => {
                      upstream.write(firstChunk);
                      tlsSocket.pipe(upstream);
                      upstream.pipe(tlsSocket);
                    }
                  );
                  upstream.on('data', (upBuf: Buffer) => {
                    appendTrafficLog(
                      logPath,
                      `[GS_RAW_TLS_RESP:${port}] host=${sniHost} len=${upBuf.length} hex=${upBuf.subarray(0, 48).toString('hex')}`
                    );
                  });
                  upstream.on('error', (err) => {
                    appendTrafficLog(logPath, `[GS_RAW_TLS_ERR:${port}] ${err.message}`);
                    tlsSocket.destroy();
                  });
                  tlsSocket.on('error', () => upstream.destroy());
                } catch (err) {
                  appendTrafficLog(logPath, `[GS_RAW_TLS_DNS_ERR:${port}] ${(err as Error).message}`);
                  tlsSocket.destroy();
                }
              })();
            }
          });
          tlsSocket.on('error', (err) => {
            appendTrafficLog(logPath, `[GS_TLS_CLIENT_ERR:${port}] ${err.message}`);
          });
        }
      );

      const tcpServer = net.createServer((rawSocket) => {
        rawSocket.once('data', (firstBytes: Buffer) => {
          if (firstBytes.length >= 2 && firstBytes[0] === 0x16 && firstBytes[1] === 0x03) {
            rawSocket.unshift(firstBytes);
            internalTls.emit('connection', rawSocket);
            return;
          }
          appendTrafficLog(
            logPath,
            `[GS_RAW_TCP:${port}] len=${firstBytes.length} hex=${firstBytes.subarray(0, 64).toString('hex')}`
          );
          if (emulatorMode === 'record') {
            void (async () => {
              try {
                const realIp = await resolveRealIpBypassingHosts('gs-26.wwe.2kgames.net');
                const upstream = net.connect({ host: realIp, port }, () => {
                  upstream.write(firstBytes);
                  rawSocket.pipe(upstream);
                  upstream.pipe(rawSocket);
                });
                upstream.on('data', (upBuf: Buffer) => {
                  appendTrafficLog(
                    logPath,
                    `[GS_RAW_TCP_RESP:${port}] len=${upBuf.length} hex=${upBuf.subarray(0, 48).toString('hex')}`
                  );
                });
                upstream.on('error', (err) => {
                  appendTrafficLog(logPath, `[GS_RAW_TCP_ERR:${port}] ${err.message}`);
                  rawSocket.destroy();
                });
                rawSocket.on('error', () => upstream.destroy());
              } catch (err) {
                appendTrafficLog(logPath, `[GS_RAW_TCP_DNS_ERR:${port}] ${(err as Error).message}`);
                rawSocket.destroy();
              }
            })();
          }
        });
        rawSocket.on('error', () => {
          // Ignore client disconnect
        });
      });

      await new Promise<void>((resolve) => {
        tcpServer.once('error', (err) => {
          appendTrafficLog(logPath, `[WARN] Could not bind secondary gs-26 port ${port}: ${err.message}`);
          resolve();
        });
        tcpServer.listen(port, '127.0.0.1', () => {
          appendTrafficLog(logPath, `[BOUND] 127.0.0.1:${port} (GS Smart TCP/TLS/HTTP)`);
          extraRawServers.push(tcpServer);
          resolve();
        });
      });
    };

    for (const secPort of SECONDARY_GS_PORTS) {
      await createSmartGsPortListener(secPort);
    }
  }
  if (mode === 'record') {
    startPortMonitor(logPath);
  } else {
    stopPortMonitor();
  }
  appendTrafficLog(logPath, `[HOSTS_ACTIVE] ${Array.from(activeDomains).join(', ')}`);
}

function stopPortMonitor(): void {
  if (portMonitorTimer) {
    clearInterval(portMonitorTimer);
    portMonitorTimer = null;
  }
}

function startPortMonitor(logPath: string): void {
  stopPortMonitor();
  const seen = new Set<string>();
  let polling = false;
  portMonitorTimer = setInterval(() => {
    if (polling || emulatorMode !== 'record') return;
    polling = true;
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        "$pids = @(Get-Process -Name 'WWE2K26_x64' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id); Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $_.RemoteAddress -eq '127.0.0.1' -or ($pids -contains $_.OwningProcess) } | Select-Object RemoteAddress,RemotePort,State | ConvertTo-Json -Compress",
      ],
      { windowsHide: true, timeout: 4000 },
      (err, stdout) => {
        polling = false;
        if (err || !stdout || !stdout.trim()) return;
        try {
          const parsed = JSON.parse(stdout.trim());
          const rows = Array.isArray(parsed) ? parsed : [parsed];
          for (const r of rows) {
            if (!r || typeof r.RemotePort !== 'number') continue;
            if (r.RemotePort === 0) continue;
            const key = `${r.RemoteAddress}:${r.RemotePort}:${r.State}`;
            if (!seen.has(key)) {
              seen.add(key);
              appendTrafficLog(logPath, `[PORT_MONITOR] ${r.RemoteAddress}:${r.RemotePort} state=${r.State}`);
            }
          }
        } catch {
          // Ignore malformed JSON snapshot
        }
      }
    );
  }, 2000);
}

export function getEmulatorStatus(discovery: SteamDiscoveryResult): EmulatorStatus {
  const logPath = resolveLogPath(discovery.stagingPath);
  const capturePath = resolveCapturePath(discovery.stagingPath);
  return {
    running: Boolean(httpServer || httpsServer),
    mode: httpServer || httpsServer ? emulatorMode : 'stopped',
    httpPort: 80,
    httpsPort: 443,
    hostsActive: isHostsActive(),
    certInstalled: Boolean(activeCaThumbprint),
    certThumbprint: activeCaThumbprint,
    logPath,
    capturePath,
    capturedCount: loadCapturedSession(capturePath).length,
    vanillaBackupActive: isVanillaBackupActive(),
    queuedImages: listQueuedEmulatorImages(discovery),
    requestCount,
    lastEndpoint,
    lastTlsError,
  };
}

export async function startLiveCapture(
  discovery: SteamDiscoveryResult
): Promise<EmulatorStatus & { ok: boolean; message: string }> {
  try {
    if (discovery.userdataSavePath) {
      createSaveBackup(discovery.userdataSavePath, discovery.backupsPath, 'pre-unlocker');
    }

    // Move dinput8.dll and mods_override.cak to _VanillaCaptureBackup so online session is 100% vanilla
    moveModsToVanillaBackup(discovery.gameInstallPath);

    // Purge ALL firewall rules on WWE2K26_x64.exe & keep Steam online so game reaches real 2K servers through proxy
    await purgeAllGameFirewallRules(discovery.gameExePath);
    const fwClear = await setOutboundFirewallBlock(discovery.gameExePath, false);
    const steamOnline = setSteamOfflineMode(discovery.loginUsersPath, discovery.activeSteamId64, false);
    const steamCurrentlyOffline = await isSteamProcessInOfflineMode();

    await startServerCore(discovery, 'record');
    const logPath = resolveLogPath(discovery.stagingPath);
    appendTrafficLog(
      logPath,
      `=== Gorilla LIVE 2K RECORDING STARTED (fw=${fwClear.message}; steam=${steamOnline.message}; hkcuOffline=${steamCurrentlyOffline}) ===`
    );

    const offlineWarning = steamCurrentlyOffline
      ? ' WARNING: Steam is currently running in Offline Mode (HKCU\\Software\\Valve\\Steam\\Offline=1) — switch Steam to Online Mode ("Go Online...") before launching WWE 2K26!'
      : '';

    return {
      ok: true,
      message:
        `Live 2K Recording active! dinput8.dll & mods_override.cak safely moved to _VanillaCaptureBackup.${offlineWarning} Launch WWE 2K26, enter Online -> Community Creations -> Image Manager / MyFACTION / Island, then click "Stop Recording & Switch to Offline Emulator".`,
      ...getEmulatorStatus(discovery),
    };
  } catch (err) {
    await stopLocalEmulator(discovery);
    return {
      ok: false,
      message: `Failed to start Live 2K Recording: ${(err as Error).message}`,
      ...getEmulatorStatus(discovery),
    };
  }
}

export async function switchCaptureToOffline(
  discovery: SteamDiscoveryResult
): Promise<EmulatorStatus & { ok: boolean; message: string }> {
  try {
    restoreModsFromVanillaBackup(discovery.gameInstallPath);
    await setOutboundFirewallBlock(discovery.gameExePath, true, true);
    setSteamOfflineMode(discovery.loginUsersPath, discovery.activeSteamId64, false);

    await startServerCore(discovery, 'replay');
    const logPath = resolveLogPath(discovery.stagingPath);
    const status = getEmulatorStatus(discovery);
    appendTrafficLog(
      logPath,
      `=== Switched to OFFLINE REPLAY (${status.capturedCount} captured entries, mods restored, external IPs blocked) ===`
    );

    return {
      ok: true,
      message: `Switched to Offline Replay Emulator (${status.capturedCount} captured endpoints). dinput8.dll & mods_override.cak restored and external 2K IPs blocked!`,
      ...status,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Failed to switch to Offline Replay: ${(err as Error).message}`,
      ...getEmulatorStatus(discovery),
    };
  }
}

export async function startLocalEmulator(
  discovery: SteamDiscoveryResult
): Promise<EmulatorStatus & { ok: boolean; message: string }> {
  if (httpServer && httpsServer && emulatorMode === 'replay') {
    return {
      ok: true,
      message: 'Offline Replay Emulator is already running on 127.0.0.1:80 and :443.',
      ...getEmulatorStatus(discovery),
    };
  }

  try {
    if (discovery.userdataSavePath) {
      createSaveBackup(discovery.userdataSavePath, discovery.backupsPath, 'pre-unlocker');
    }

    restoreModsFromVanillaBackup(discovery.gameInstallPath);
    await setOutboundFirewallBlock(discovery.gameExePath, true, true);
    setSteamOfflineMode(discovery.loginUsersPath, discovery.activeSteamId64, false);

    await startServerCore(discovery, 'replay');
    const logPath = resolveLogPath(discovery.stagingPath);
    const status = getEmulatorStatus(discovery);
    appendTrafficLog(
      logPath,
      `=== Gorilla OFFLINE REPLAY Emulator STARTED (${status.capturedCount} captured entries, loopback 127.0.0.0/8 allowed) ===`
    );

    return {
      ok: true,
      message: `Offline Replay Emulator started on 127.0.0.1:80 & :443 (${status.capturedCount} captured endpoints). External 2K IPs blocked.`,
      ...status,
    };
  } catch (err) {
    await stopLocalEmulator(discovery);
    return {
      ok: false,
      message: `Failed to start Offline Replay Emulator: ${(err as Error).message}`,
      ...getEmulatorStatus(discovery),
    };
  }
}

export async function startOfflineUniverseMode(
  discovery: SteamDiscoveryResult
): Promise<EmulatorStatus & { ok: boolean; message: string }> {
  try {
    if (discovery.userdataSavePath) {
      createSaveBackup(discovery.userdataSavePath, discovery.backupsPath, 'pre-unlocker');
    }

    restoreModsFromVanillaBackup(discovery.gameInstallPath);
    await setOutboundFirewallBlock(discovery.gameExePath, true, true);
    setSteamOfflineMode(discovery.loginUsersPath, discovery.activeSteamId64, false);

    await startServerCore(discovery, 'replay');
    const logPath = resolveLogPath(discovery.stagingPath);
    const status = getEmulatorStatus(discovery);
    appendTrafficLog(
      logPath,
      `=== Gorilla OFFLINE UNIVERSE MODE STARTED (${status.capturedCount} captured entries, mods active, external IPs blocked) ===`
    );

    return {
      ok: true,
      message: `Offline Universe Mode active! dinput8.dll & mods_override.cak enabled, external 2K IPs blocked, and Local Replay Emulator ready (${status.capturedCount} captured endpoints) for Universe, Exhibition, and Image Manager.`,
      ...status,
    };
  } catch (err) {
    await stopLocalEmulator(discovery);
    return {
      ok: false,
      message: `Failed to start Offline Universe Mode: ${(err as Error).message}`,
      ...getEmulatorStatus(discovery),
    };
  }
}

export async function stopLocalEmulator(
  discovery: SteamDiscoveryResult
): Promise<EmulatorStatus & { ok: boolean; message: string }> {
  const targetDiscovery = discovery.gameInstallPath ? discovery : activeDiscovery || discovery;
  const staging = targetDiscovery.stagingPath || activeStagingPath || '';

  if (httpServer) {
    await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    httpServer = null;
  }
  if (httpsServer) {
    await new Promise<void>((resolve) => httpsServer!.close(() => resolve()));
    httpsServer = null;
  }
  stopPortMonitor();
  while (extraHttpsServers.length > 0) {
    const extra = extraHttpsServers.pop()!;
    await new Promise<void>((resolve) => extra.close(() => resolve()));
  }
  while (extraRawServers.length > 0) {
    const rawSrv = extraRawServers.pop()!;
    await new Promise<void>((resolve) => rawSrv.close(() => resolve()));
  }
  emulatorMode = 'stopped';

  restoreModsFromVanillaBackup(targetDiscovery.gameInstallPath);
  removeHostsEntries();
  if (
    targetDiscovery.gameExePath &&
    (await isOutboundFirewallRuleActive(targetDiscovery.gameExePath))
  ) {
    await setOutboundFirewallBlock(targetDiscovery.gameExePath, true, false);
  }
  if (staging) {
    uninstallRootCa(staging);
    appendTrafficLog(
      resolveLogPath(staging),
      '=== Gorilla Local Server Emulator STOPPED (mods restored, hosts & Root CA cleaned) ==='
    );
  }
  return {
    ok: true,
    message: 'Local Server Emulator stopped; mods, hosts, Root CA, and full offline firewall restored cleanly.',
    ...getEmulatorStatus(targetDiscovery),
  };
}

export async function launchGameWithEmulator(
  discovery: SteamDiscoveryResult
): Promise<{ ok: boolean; message: string }> {
  setSteamOfflineMode(discovery.loginUsersPath, discovery.activeSteamId64, false);
  if (emulatorMode === 'replay') {
    await setOutboundFirewallBlock(discovery.gameExePath, true, true);
  } else if (emulatorMode === 'record') {
    await setOutboundFirewallBlock(discovery.gameExePath, false);
  }
  return launchGameViaSteamProtocol(discovery);
}
