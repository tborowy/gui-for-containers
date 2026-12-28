import { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeImage } from 'electron';
import path from 'path';
import fs from 'fs';
import os from 'os';
import Docker from 'dockerode';
import tar from 'tar-fs';
import { spawn, execFile, ChildProcess } from 'child_process';
import {
  EngineInfo,
  DockerConnectionConfig,
  ContainerItem,
  ContainerInspectData,
  ContainerStatsData,
  ContainerStatsSummary,
  SystemStats,
  StatsHistoryPoint,
  StatsTimeRange,
  SystemDiskUsage,
  SystemPruneOptions,
  SystemPruneResult,
  ImageItem,
  VolumeItem,
  NetworkItem,
  BuildItem,
  BuildDetails,
  RunImageOptions,
  NewBuildPayload,
  ContainerFileItem,
  BatchRemoveFailure,
  BatchRemoveResult,
} from '../src/types/docker';
import { BuildKitRawJsonParser } from './buildkitParser';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let docker: Docker | null = null;
let currentConfig: DockerConnectionConfig = { type: 'socket', socketPath: '/var/run/docker.sock' };
let currentDisplayEndpoint: string = '/var/run/docker.sock';
let eventStream: any = null;
const activeStatsStreams = new Map<string, any>();
const activeLogStreams = new Map<string, any>();
const activeExecSessions = new Map<string, any>();
const activeSystemTerminals = new Map<string, ChildProcess>();
const activeBuildProcesses = new Map<string, ChildProcess>();

interface ActiveBuildxStream {
  proc: ChildProcess;
  parser: BuildKitRawJsonParser;
  buildId: string;
  ref: string;
  builderName?: string;
  throttleTimer: NodeJS.Timeout | null;
}

const activeBuildxStreams = new Map<string, ActiveBuildxStream>();
const liveBuildxItems = new Map<string, BuildItem>();
let buildMonitorTimer: NodeJS.Timeout | null = null;
let isPollingBuilds = false;
let cachedRunningBuilders: { builders: string[]; timestamp: number } | null = null;
const BUILDERS_CACHE_TTL_MS = 30000;

// In-memory builds storage
const buildsMap = new Map<string, BuildItem>();

// Config file path
const newConfigDir = path.join(os.homedir(), '.config', 'gui-for-containers');
const newConfigFile = path.join(newConfigDir, 'config.json');

interface AppSavedConfig {
  connection?: DockerConnectionConfig;
  socketPath?: string;
}

function loadConfig(): AppSavedConfig {
  try {
    if (fs.existsSync(newConfigFile)) {
      const data = fs.readFileSync(newConfigFile, 'utf-8');
      return JSON.parse(data);
    }
  } catch (err) {
    console.error('Error reading config:', err);
  }
  return {};
}

function saveConfig(cfg: AppSavedConfig) {
  try {
    if (!fs.existsSync(newConfigDir)) {
      fs.mkdirSync(newConfigDir, { recursive: true });
    }
    fs.writeFileSync(newConfigFile, JSON.stringify(cfg, null, 2), 'utf-8');
  } catch (err) {
    console.error('Error saving config:', err);
  }
}

function parseConnectionInput(input: DockerConnectionConfig | string): DockerConnectionConfig {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed.startsWith('tcp://') || trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      const isHttps = trimmed.startsWith('https://');
      const urlStr = trimmed.startsWith('tcp://') ? trimmed.replace('tcp://', 'http://') : trimmed;
      try {
        const u = new URL(urlStr);
        return {
          type: 'tcp',
          host: u.hostname,
          port: u.port ? parseInt(u.port, 10) : (isHttps ? 2376 : 2375),
          protocol: isHttps ? 'https' : 'http',
        };
      } catch {
        const clean = trimmed.replace(/^(tcp|http|https):\/\//, '');
        const [hostPart, portPart] = clean.split(':');
        return {
          type: 'tcp',
          host: hostPart || 'localhost',
          port: portPart ? parseInt(portPart, 10) : (isHttps ? 2376 : 2375),
          protocol: isHttps ? 'https' : 'http',
        };
      }
    }
    return { type: 'socket', socketPath: trimmed };
  }
  return input;
}

function resolveInitialConnection(): DockerConnectionConfig {
  const cfg = loadConfig();
  if (cfg.connection) {
    return cfg.connection;
  }
  if (cfg.socketPath) {
    return parseConnectionInput(cfg.socketPath);
  }

  const standardDocker = '/var/run/docker.sock';
  if (fs.existsSync(standardDocker)) {
    return { type: 'socket', socketPath: standardDocker };
  }

  const runtimeDir = process.env.XDG_RUNTIME_DIR;
  if (runtimeDir) {
    const podmanSock = path.join(runtimeDir, 'podman', 'podman.sock');
    if (fs.existsSync(podmanSock)) {
      return { type: 'socket', socketPath: podmanSock };
    }
  }

  const rootlessDocker = runtimeDir ? path.join(runtimeDir, 'docker.sock') : '';
  if (rootlessDocker && fs.existsSync(rootlessDocker)) {
    return { type: 'socket', socketPath: rootlessDocker };
  }

  return { type: 'socket', socketPath: standardDocker };
}

function initDockerClient(connInput: DockerConnectionConfig | string): Docker {
  const config = parseConnectionInput(connInput);
  currentConfig = config;

  cleanupAllStreams();
  systemHistory.length = 0;
  containerHistory.clear();
  prevContainerCounters.clear();
  activeStatsCache.clear();

  if (config.type === 'tcp') {
    const host = config.host || '127.0.0.1';
    const port = config.port || (config.protocol === 'https' ? 2376 : 2375);
    const protocol = config.protocol || (port === 2376 ? 'https' : 'http');
    currentDisplayEndpoint = `${protocol}://${host}:${port}`;

    const dockerOpts: any = {
      host,
      port,
      protocol,
      timeout: 10000,
    };

    if (protocol === 'https' || config.tlsVerify) {
      if (config.caPath && fs.existsSync(config.caPath)) {
        try { dockerOpts.ca = fs.readFileSync(config.caPath); } catch (e) { console.warn('Could not read CA cert:', e); }
      }
      if (config.certPath && fs.existsSync(config.certPath)) {
        try { dockerOpts.cert = fs.readFileSync(config.certPath); } catch (e) { console.warn('Could not read client cert:', e); }
      }
      if (config.keyPath && fs.existsSync(config.keyPath)) {
        try { dockerOpts.key = fs.readFileSync(config.keyPath); } catch (e) { console.warn('Could not read client key:', e); }
      }
    }

    docker = new Docker(dockerOpts);
  } else {
    const socketPath = config.socketPath || '/var/run/docker.sock';
    currentDisplayEndpoint = socketPath;
    docker = new Docker({ socketPath, timeout: 10000 });
  }

  startListeningEvents();
  startAggregateStatsLoop();
  startBuildMonitorLoop();
  return docker;
}

async function getEngineInfo(): Promise<EngineInfo> {
  if (!docker) {
    return {
      connected: false,
      socketPath: currentDisplayEndpoint,
      connectionConfig: currentConfig,
      error: 'Docker client not initialized',
    };
  }
  try {
    await docker.ping();
    const versionInfo = await docker.version();
    const sysInfo = await docker.info();

    return {
      connected: true,
      socketPath: currentDisplayEndpoint,
      connectionConfig: currentConfig,
      serverVersion: versionInfo.Version,
      apiVersion: versionInfo.ApiVersion,
      os: sysInfo.OperatingSystem || versionInfo.Os,
      arch: versionInfo.Arch,
      kernelVersion: sysInfo.KernelVersion || versionInfo.KernelVersion,
      containersTotal: sysInfo.Containers,
      containersRunning: sysInfo.ContainersRunning,
      containersPaused: sysInfo.ContainersPaused,
      containersStopped: sysInfo.ContainersStopped,
      imagesCount: sysInfo.Images,
      ncpu: sysInfo.NCPU,
      memTotal: sysInfo.MemTotal,
    };
  } catch (err: any) {
    return {
      connected: false,
      socketPath: currentDisplayEndpoint,
      connectionConfig: currentConfig,
      error: err.message || 'Failed to connect to Docker daemon',
    };
  }
}

function startListeningEvents() {
  if (eventStream) {
    try {
      eventStream.destroy();
    } catch {}
    eventStream = null;
  }
  if (!docker) return;

  docker.getEvents((err: any, stream: any) => {
    if (err || !stream) {
      console.warn('Docker events stream error, will retry in 5s:', err?.message);
      setTimeout(startListeningEvents, 5000);
      return;
    }
    eventStream = stream;

    stream.on('data', (chunk: Buffer) => {
      try {
        const text = chunk.toString('utf-8').trim();
        const lines = text.split('\n');
        for (const line of lines) {
          if (!line) continue;
          const ev = JSON.parse(line);
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('docker:event', ev);
          }
          handleBuildEvents(ev);
        }
      } catch (e) {
        // partial chunk or parse error
      }
    });

    stream.on('error', (e: any) => {
      console.warn('Events stream error:', e?.message);
      eventStream = null;
      setTimeout(startListeningEvents, 5000);
    });

    stream.on('end', () => {
      eventStream = null;
      setTimeout(startListeningEvents, 3000);
    });
  });
}

function handleBuildEvents(event: any) {
  // Hybrid detection of active builds from Docker daemon events:
  // Detect intermediate build containers or image build steps
  const type = event.Type;
  const action = event.Action;
  const actor = event.Actor || {};
  const attrs = actor.Attributes || {};

  if (type === 'container') {
    const img = attrs.image || '';
    const name = attrs.name || '';
    const isSha = img.startsWith('sha256:') || img.length === 64;
    const isTempName = !name || /^[0-9a-f]{12,}$/i.test(name);

    if (action === 'create' || action === 'start') {
      if (isSha || isTempName) {
        // Register or update active temporary build step
        const buildId = 'build-detect-' + (actor.ID?.substring(0, 12) || Date.now());
        if (!buildsMap.has(buildId)) {
          const item: BuildItem = {
            id: buildId,
            tag: attrs.image ? `Intermediate [${attrs.image.substring(0, 12)}]` : 'Docker Build Step',
            contextDir: attrs['com.docker.compose.project'] || 'Docker Engine',
            dockerfile: 'Dockerfile',
            status: 'building',
            currentStep: `Running step in container ${actor.ID?.substring(0, 8)}`,
            startTime: Date.now(),
            logs: [`Intermediate build container ${actor.ID?.substring(0, 12)} ${action}`],
            isTempContainer: true,
            containerId: actor.ID,
          };
          buildsMap.set(buildId, item);
          broadcastBuildUpdate(item);
        }
      }
    } else if (action === 'die' || action === 'destroy') {
      for (const [id, build] of buildsMap.entries()) {
        if (build.containerId === actor.ID && build.isTempContainer && build.status === 'building') {
          build.status = 'success';
          build.endTime = Date.now();
          build.logs.push(`Intermediate container finished (${action})`);
          broadcastBuildUpdate(build);
          break;
        }
      }
    }
  }
}

function broadcastBuildUpdate(build: BuildItem) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('docker:build:update', build);
  }
}

const activeStatsCache = new Map<string, ContainerStatsData>();
const MAX_HISTORY_POINTS = 1800; // 1 hour at 2s intervals
const systemHistory: StatsHistoryPoint[] = [];
const containerHistory = new Map<string, StatsHistoryPoint[]>();
const prevContainerCounters = new Map<
  string,
  { netIn: number; netOut: number; blkIn: number; blkOut: number; timestamp: number }
>();
let aggregateTimer: NodeJS.Timeout | null = null;
let isUpdatingStats = false;

function getDockerMemoryUsage(memStats: any): number {
  if (!memStats) return 0;
  const usage = memStats.usage || 0;
  const stats = memStats.stats || {};
  // Match Docker CLI `stats` behavior (cgroup v2: inactive_file, cgroup v1: total_inactive_file or cache)
  const cache =
    typeof stats.inactive_file === 'number'
      ? stats.inactive_file
      : typeof stats.total_inactive_file === 'number'
      ? stats.total_inactive_file
      : typeof stats.cache === 'number'
      ? stats.cache
      : 0;
  return Math.max(0, usage - cache);
}

function pushHistoryPoint(list: StatsHistoryPoint[], point: StatsHistoryPoint) {
  list.push(point);
  if (list.length > MAX_HISTORY_POINTS) {
    list.splice(0, list.length - MAX_HISTORY_POINTS);
  }
}

function getRangeCutoffMs(range?: StatsTimeRange): number {
  switch (range) {
    case '1m':
      return 60 * 1000;
    case '5m':
      return 5 * 60 * 1000;
    case '1h':
      return 60 * 60 * 1000;
    case '15m':
    default:
      return 15 * 60 * 1000;
  }
}

function parseDockerMemoryString(memStr: string): { usage: number; limit: number } {
  if (!memStr) return { usage: 0, limit: 0 };
  const parts = memStr.split('/');
  const parseVal = (str: string): number => {
    if (!str) return 0;
    const trimmed = str.trim();
    const match = trimmed.match(/^([0-9.]+)\s*([a-zA-Z]+)?$/);
    if (!match) return 0;
    const num = parseFloat(match[1]);
    if (isNaN(num)) return 0;
    const unit = (match[2] || '').toLowerCase();
    switch (unit) {
      case 'b': return Math.round(num);
      case 'k':
      case 'kb': return Math.round(num * 1000);
      case 'kib': return Math.round(num * 1024);
      case 'm':
      case 'mb': return Math.round(num * 1000 * 1000);
      case 'mib': return Math.round(num * 1024 * 1024);
      case 'g':
      case 'gb': return Math.round(num * 1000 * 1000 * 1000);
      case 'gib': return Math.round(num * 1024 * 1024 * 1024);
      case 't':
      case 'tb': return Math.round(num * 1000 * 1000 * 1000 * 1000);
      case 'tib': return Math.round(num * 1024 * 1024 * 1024 * 1024);
      default: return Math.round(num);
    }
  };
  const usage = parseVal(parts[0]);
  const limit = parts.length > 1 ? parseVal(parts[1]) : 0;
  return { usage, limit };
}

interface CliStatItem {
  id: string;
  shortId: string;
  cpu: number;
  memoryUsage: number;
  memoryLimit: number;
  memPercent: number;
  netInput: number;
  netOutput: number;
  blockInput: number;
  blockOutput: number;
  pids: number;
}

function getDockerCliConnectionArgs(): string[] {
  const cliArgs: string[] = [];

  if (currentConfig.type === 'socket' && currentConfig.socketPath && currentConfig.socketPath !== '/var/run/docker.sock') {
    cliArgs.push('-H', `unix://${currentConfig.socketPath}`);
  } else if (currentConfig.type === 'tcp' && currentConfig.host) {
    cliArgs.push('-H', `${currentConfig.protocol || 'tcp'}://${currentConfig.host}:${currentConfig.port || 2375}`);
    if (currentConfig.protocol === 'https' || currentConfig.tlsVerify) {
      cliArgs.push('--tlsverify');
      if (currentConfig.caPath) cliArgs.push(`--tlscacert=${currentConfig.caPath}`);
      if (currentConfig.certPath) cliArgs.push(`--tlscert=${currentConfig.certPath}`);
      if (currentConfig.keyPath) cliArgs.push(`--tlskey=${currentConfig.keyPath}`);
    }
  }

  return cliArgs;
}

function isValidBuildxRef(ref: string): boolean {
  return Boolean(ref && /^[a-zA-Z0-9_./-]+$/.test(ref));
}

function isValidBuilderName(name: string): boolean {
  return !name || /^[a-zA-Z0-9_.-]+$/.test(name);
}

function getRunningBuildxBuilders(forceRefresh = false): Promise<string[]> {
  if (
    !forceRefresh &&
    cachedRunningBuilders &&
    Date.now() - cachedRunningBuilders.timestamp < BUILDERS_CACHE_TTL_MS
  ) {
    return Promise.resolve(cachedRunningBuilders.builders);
  }

  return new Promise((resolve) => {
    const cliArgs = [...getDockerCliConnectionArgs(), 'buildx', 'ls', '--format', 'json'];
    execFile('docker', cliArgs, { timeout: 6000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => {
      if (err || !stdout) {
        return resolve([]);
      }
      const builders: string[] = [];
      const seen = new Set<string>();
      for (const line of stdout.trim().split('\n')) {
        if (!line.trim()) continue;
        try {
          const item = JSON.parse(line.trim());
          if (item.Err || !item.Name) continue;
          const nodes = Array.isArray(item.Nodes) ? item.Nodes : [];
          const hasRunningNode = nodes.some(
            (n: any) => String(n?.Status || '').toLowerCase() === 'running'
          );
          if (hasRunningNode && !seen.has(item.Name)) {
            seen.add(item.Name);
            builders.push(item.Name);
          }
        } catch {}
      }
      cachedRunningBuilders = { builders, timestamp: Date.now() };
      resolve(builders);
    });
  });
}

function getBuildxHistoryForBuilder(builderName?: string): Promise<BuildItem[]> {
  return new Promise((resolve) => {
    const cliArgs = [...getDockerCliConnectionArgs(), 'buildx', 'history', 'ls'];
    if (builderName) {
      cliArgs.push('--builder', builderName);
    }
    cliArgs.push('--format', 'json');

    execFile('docker', cliArgs, { timeout: 6000, maxBuffer: 5 * 1024 * 1024 }, (err, stdout) => {
      if (err || !stdout) {
        return resolve([]);
      }
      const results: BuildItem[] = [];
      const lines = stdout.trim().split('\n');
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const rec = JSON.parse(line.trim());
          const ref: string = rec.ref || '';
          const refParts = ref.split('/').filter(Boolean);
          const shortRef = refParts.length > 0 ? refParts[refParts.length - 1] : ref;
          if (!shortRef) continue;

          const resolvedBuilder = builderName || (refParts.length >= 3 ? refParts[0] : 'default');

          const rawStatus = String(rec.status || '').toLowerCase();
          let status: 'building' | 'success' | 'failed' = 'building';
          if (rawStatus === 'completed' || rawStatus === 'success') {
            status = 'success';
          } else if (rawStatus === 'error' || rawStatus === 'failed' || rawStatus === 'canceled' || rawStatus === 'cancelled') {
            status = 'failed';
          }

          const startTime = rec.created_at ? Date.parse(rec.created_at) : Date.now();
          let endTime: number | undefined;
          if (rec.completed_at && !String(rec.completed_at).startsWith('0001-01-01')) {
            const parsedEnd = Date.parse(rec.completed_at);
            if (!isNaN(parsedEnd) && parsedEnd > 0) {
              endTime = parsedEnd;
            }
          }

          const totalSteps = typeof rec.total_steps === 'number' && rec.total_steps > 0 ? rec.total_steps : undefined;
          const completedSteps = typeof rec.completed_steps === 'number' ? rec.completed_steps : undefined;
          const cachedSteps = typeof rec.cached_steps === 'number' ? rec.cached_steps : undefined;

          const name: string = rec.name || shortRef;
          const isDockerfilePath = name.includes('Dockerfile') || name.includes('/');

          results.push({
            id: `buildx-${resolvedBuilder}-${shortRef}`,
            tag: name,
            contextDir: `${resolvedBuilder} · ${shortRef}`,
            dockerfile: isDockerfilePath ? name : 'Dockerfile',
            status,
            currentStep:
              status === 'building' && totalSteps
                ? `Executing steps (${completedSteps ?? 0}/${totalSteps})`
                : undefined,
            stepCurrent: completedSteps,
            stepTotal: totalSteps,
            cachedSteps,
            startTime: isNaN(startTime) ? Date.now() : startTime,
            endTime,
            logs: [],
            source: 'buildx',
            buildxRef: shortRef,
            builderName: resolvedBuilder,
          });
        } catch {}
      }
      resolve(results);
    });
  });
}

async function getBuildxHistoryBuilds(): Promise<BuildItem[]> {
  const builders = await getRunningBuildxBuilders();
  if (builders.length === 0) {
    return await getBuildxHistoryForBuilder();
  }
  const perBuilder = await Promise.all(builders.map((b) => getBuildxHistoryForBuilder(b)));
  const dedup = new Map<string, BuildItem>();
  for (const list of perBuilder) {
    for (const item of list) {
      dedup.set(item.id, item);
    }
  }
  return Array.from(dedup.values());
}

function getBuildxHistoryLogs(ref: string, builderName?: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const cleanRef = (ref || '').trim();
    if (!isValidBuildxRef(cleanRef)) {
      return reject(new Error('Invalid build reference'));
    }
    const cleanBuilder = (builderName || '').trim();
    if (!isValidBuilderName(cleanBuilder)) {
      return reject(new Error('Invalid builder name'));
    }

    const cliArgs = [...getDockerCliConnectionArgs(), 'buildx', 'history', 'logs'];
    if (cleanBuilder) {
      cliArgs.push('--builder', cleanBuilder);
    }
    cliArgs.push(cleanRef);

    execFile('docker', cliArgs, { timeout: 15000, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err && !stdout && !stderr) {
        return reject(err);
      }
      const combined = [stdout, stderr].filter(Boolean).join('\n').trim();
      if (!combined) {
        return resolve(['(No build logs available for this record)']);
      }
      resolve(combined.split('\n'));
    });
  });
}

function getBuildxHistoryDetails(ref: string, builderName?: string): Promise<BuildDetails> {
  return new Promise((resolve, reject) => {
    const cleanRef = (ref || '').trim();
    if (!isValidBuildxRef(cleanRef)) {
      return reject(new Error('Invalid build reference'));
    }
    const cleanBuilder = (builderName || '').trim();
    if (!isValidBuilderName(cleanBuilder)) {
      return reject(new Error('Invalid builder name'));
    }

    const cliArgs = [...getDockerCliConnectionArgs(), 'buildx', 'history', 'logs', '--progress=rawjson'];
    if (cleanBuilder) {
      cliArgs.push('--builder', cleanBuilder);
    }
    cliArgs.push(cleanRef);

    execFile('docker', cliArgs, { timeout: 20000, maxBuffer: 25 * 1024 * 1024 }, async (err, stdout, stderr) => {
      const parser = new BuildKitRawJsonParser();
      if (stdout) parser.feed(stdout);
      if (stderr) parser.feed(stderr);
      parser.flush();
      const snap = parser.getSnapshot();

      if (snap.steps.length > 0) {
        return resolve({ steps: snap.steps, logs: snap.logs });
      }

      if (err && !stdout && !stderr) {
        return reject(err);
      }

      try {
        const plainLogs = await getBuildxHistoryLogs(cleanRef, cleanBuilder || undefined);
        return resolve({ steps: [], logs: plainLogs });
      } catch {
        return resolve({
          steps: [],
          logs: snap.logs.length > 0 ? snap.logs : ['(No build logs available for this record)'],
        });
      }
    });
  });
}

function inspectBuildxRecord(
  ref: string,
  builderName?: string
): Promise<{ context?: string; dockerfile?: string } | null> {
  return new Promise((resolve) => {
    const cleanRef = (ref || '').trim();
    if (!isValidBuildxRef(cleanRef)) return resolve(null);
    const cleanBuilder = (builderName || '').trim();
    if (!isValidBuilderName(cleanBuilder)) return resolve(null);

    const cliArgs = [...getDockerCliConnectionArgs(), 'buildx', 'history', 'inspect'];
    if (cleanBuilder) {
      cliArgs.push('--builder', cleanBuilder);
    }
    cliArgs.push(cleanRef, '--format', 'json');

    execFile('docker', cliArgs, { timeout: 5000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => {
      if (err || !stdout) return resolve(null);
      try {
        const parsed = JSON.parse(stdout);
        return resolve({
          context: typeof parsed?.Context === 'string' && parsed.Context.trim() ? parsed.Context.trim() : undefined,
          dockerfile: typeof parsed?.Dockerfile === 'string' && parsed.Dockerfile.trim() ? parsed.Dockerfile.trim() : undefined,
        });
      } catch {
        return resolve(null);
      }
    });
  });
}

function applySnapshotToBuild(build: BuildItem, parser: BuildKitRawJsonParser) {
  const snap = parser.getSnapshot();
  build.steps = snap.steps;
  build.logs = snap.logs;
  build.stepCurrent = snap.stepCurrent;
  build.stepTotal = snap.stepTotal;
  build.cachedSteps = snap.cachedSteps;
  if (snap.currentStep) {
    build.currentStep = snap.currentStep;
  }
  if (snap.error) {
    build.error = snap.error;
  }
}

function isDuplicateOfActiveGuiBuild(buildxItem: BuildItem): boolean {
  for (const gui of buildsMap.values()) {
    if (gui.source === 'gui' && gui.status === 'building') {
      if (Math.abs(gui.startTime - buildxItem.startTime) < 15000) {
        return true;
      }
    }
  }
  return false;
}

function attachBuildxLogStream(build: BuildItem) {
  const cleanRef = (build.buildxRef || '').trim();
  const cleanBuilder = (build.builderName || '').trim();
  if (!isValidBuildxRef(cleanRef) || !isValidBuilderName(cleanBuilder)) return;
  if (activeBuildxStreams.has(build.id)) return;

  const liveItem: BuildItem = {
    ...build,
    steps: build.steps ? [...build.steps] : [],
    logs: build.logs ? [...build.logs] : [],
    currentStep: build.currentStep || 'Connecting to build log stream...',
  };
  liveBuildxItems.set(build.id, liveItem);
  broadcastBuildUpdate({ ...liveItem });

  // Best-effort metadata enrichment (context path & Dockerfile name)
  inspectBuildxRecord(cleanRef, cleanBuilder || undefined).then((meta) => {
    if (!meta || !liveBuildxItems.has(build.id)) return;
    let updated = false;
    if (meta.context) {
      liveItem.contextDir = `${meta.context} (${cleanBuilder || 'default'} · ${cleanRef})`;
      updated = true;
    }
    if (meta.dockerfile) {
      liveItem.dockerfile = meta.dockerfile;
      updated = true;
    }
    if (updated) {
      broadcastBuildUpdate({ ...liveItem });
    }
  }).catch(() => {});

  const cliArgs = [...getDockerCliConnectionArgs(), 'buildx', 'history', 'logs', '--progress=rawjson'];
  if (cleanBuilder) {
    cliArgs.push('--builder', cleanBuilder);
  }
  cliArgs.push(cleanRef);

  const proc = spawn('docker', cliArgs, {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const parser = new BuildKitRawJsonParser();

  const streamEntry: ActiveBuildxStream = {
    proc,
    parser,
    buildId: build.id,
    ref: cleanRef,
    builderName: cleanBuilder || undefined,
    throttleTimer: null,
  };
  activeBuildxStreams.set(build.id, streamEntry);

  const scheduleBroadcast = () => {
    if (streamEntry.throttleTimer) return;
    streamEntry.throttleTimer = setTimeout(() => {
      streamEntry.throttleTimer = null;
      if (!liveBuildxItems.has(build.id)) return;
      applySnapshotToBuild(liveItem, parser);
      broadcastBuildUpdate({ ...liveItem });
    }, 200);
  };

  const handleChunk = (chunk: Buffer) => {
    if (parser.feed(chunk)) {
      scheduleBroadcast();
    }
  };

  proc.stdout?.on('data', handleChunk);
  proc.stderr?.on('data', handleChunk);

  let finalized = false;
  const finalize = async (code: number | null) => {
    if (finalized) return;
    finalized = true;

    if (streamEntry.throttleTimer) {
      clearTimeout(streamEntry.throttleTimer);
      streamEntry.throttleTimer = null;
    }
    activeBuildxStreams.delete(build.id);

    parser.flush();
    applySnapshotToBuild(liveItem, parser);

    let finalRecord: BuildItem | undefined;
    try {
      const history = await getBuildxHistoryForBuilder(cleanBuilder || undefined);
      finalRecord = history.find((h) => h.id === build.id || h.buildxRef === cleanRef);
    } catch {}

    if (finalRecord && finalRecord.status !== 'building') {
      liveItem.status = finalRecord.status;
      liveItem.endTime = finalRecord.endTime || Date.now();
      if (typeof finalRecord.stepTotal === 'number' && finalRecord.stepTotal > (liveItem.stepTotal || 0)) {
        liveItem.stepTotal = finalRecord.stepTotal;
        liveItem.stepCurrent = finalRecord.stepCurrent;
        liveItem.cachedSteps = finalRecord.cachedSteps;
      }
    } else {
      liveItem.status = liveItem.error || (code !== null && code !== 0) ? 'failed' : 'success';
      liveItem.endTime = Date.now();
    }

    liveItem.currentStep = liveItem.status === 'success' ? 'Build finished successfully' : 'Build failed';
    broadcastBuildUpdate({ ...liveItem });
    liveBuildxItems.delete(build.id);
  };

  proc.on('error', (err) => {
    liveItem.error = err.message;
    finalize(1);
  });

  proc.on('close', (code) => {
    finalize(code);
  });
}

function startBuildMonitorLoop() {
  if (buildMonitorTimer) {
    clearInterval(buildMonitorTimer);
    buildMonitorTimer = null;
  }

  const pollBuilds = async () => {
    if (!docker || !mainWindow || mainWindow.isDestroyed() || isPollingBuilds) return;
    const isPodmanSocket =
      currentConfig.type === 'socket' && (currentConfig.socketPath || '').toLowerCase().includes('podman');
    if (isPodmanSocket) return;

    isPollingBuilds = true;
    try {
      const history = await getBuildxHistoryBuilds();
      const historyById = new Map<string, BuildItem>();
      for (const b of history) {
        historyById.set(b.id, b);
        if (b.status === 'building' && b.buildxRef) {
          if (isDuplicateOfActiveGuiBuild(b)) continue;
          if (!activeBuildxStreams.has(b.id)) {
            attachBuildxLogStream(b);
          }
        }
      }

      // Reconcile any stale live items whose stream has exited or disappeared from history
      for (const [id, liveItem] of liveBuildxItems.entries()) {
        const entry = activeBuildxStreams.get(id);
        const rec = historyById.get(id);
        if (!entry) {
          if (rec && rec.status !== 'building') {
            liveItem.status = rec.status;
            liveItem.endTime = rec.endTime || Date.now();
            broadcastBuildUpdate({ ...liveItem });
          }
          liveBuildxItems.delete(id);
        } else if (!rec) {
          // Record removed from history; stop streaming
          try { entry.proc.kill('SIGTERM'); } catch {}
        }
      }
    } catch {
      // ignore transient polling errors
    } finally {
      isPollingBuilds = false;
    }
  };

  setTimeout(() => {
    pollBuilds();
  }, 1000);
  buildMonitorTimer = setInterval(pollBuilds, 2500);
}

function getDockerCliStats(): Promise<CliStatItem[]> {
  return new Promise((resolve, reject) => {
    const cliArgs = [
      ...getDockerCliConnectionArgs(),
      'stats',
      '--no-stream',
      '--format',
      '{"id":"{{.Container}}","shortId":"{{.ID}}","cpu":"{{.CPUPerc}}","mem":"{{.MemUsage}}","memPerc":"{{.MemPerc}}","net":"{{.NetIO}}","block":"{{.BlockIO}}","pids":"{{.PIDs}}"}',
    ];

    execFile('docker', cliArgs, { timeout: 6000 }, (err, stdout) => {
      if (err) {
        return reject(err);
      }
      const results: CliStatItem[] = [];
      const lines = stdout.trim().split('\n');
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const item = JSON.parse(line.trim());
          const cpuVal = parseFloat((item.cpu || '').replace('%', '')) || 0;
          const mem = parseDockerMemoryString(item.mem || '');
          const memPercVal = parseFloat((item.memPerc || '').replace('%', '')) || 0;
          const net = parseDockerMemoryString(item.net || '');
          const block = parseDockerMemoryString(item.block || '');
          const pidsVal = parseInt(String(item.pids || '0'), 10) || 0;
          results.push({
            id: item.id,
            shortId: item.shortId,
            cpu: Math.round(cpuVal * 10) / 10,
            memoryUsage: mem.usage,
            memoryLimit: mem.limit,
            memPercent: Math.round(memPercVal * 10) / 10,
            netInput: net.usage,
            netOutput: net.limit,
            blockInput: block.usage,
            blockOutput: block.limit,
            pids: pidsVal,
          });
        } catch {}
      }
      resolve(results);
    });
  });
}

function startAggregateStatsLoop() {
  if (aggregateTimer) {
    clearInterval(aggregateTimer);
    aggregateTimer = null;
  }

  const pollStats = async () => {
    if (!docker || !mainWindow || mainWindow.isDestroyed() || isUpdatingStats) return;
    isUpdatingStats = true;
    try {
      let statsItems: CliStatItem[] = [];

      try {
        statsItems = await getDockerCliStats();
      } catch {
        // Fallback to Dockerode if CLI is not present or fails
        const runningContainers = await docker.listContainers({ all: false });
        const settled = await Promise.allSettled(
          runningContainers.map(async (c) => {
            const cont = docker!.getContainer(c.Id);
            const stats = await cont.stats({ stream: false });

            const cpuUsage = stats.cpu_stats?.cpu_usage?.total_usage || 0;
            const preCpuUsage = stats.precpu_stats?.cpu_usage?.total_usage || 0;
            const systemCpuUsage = stats.cpu_stats?.system_cpu_usage || 0;
            const preSystemCpuUsage = stats.precpu_stats?.system_cpu_usage || 0;

            const cpuDelta = cpuUsage - preCpuUsage;
            const systemDelta = systemCpuUsage - preSystemCpuUsage;
            const onlineCpus = stats.cpu_stats?.online_cpus || stats.cpu_stats?.cpu_usage?.percpu_usage?.length || 1;

            let cpuPercent = 0;
            if (systemDelta > 0.0 && cpuDelta > 0.0) {
              cpuPercent = Math.round(((cpuDelta / systemDelta) * onlineCpus * 100.0) * 10) / 10;
            }

            const memUsage = getDockerMemoryUsage(stats.memory_stats);
            const memLimit = stats.memory_stats?.limit || 1;
            const memPercent = Math.min(100, Math.round((memUsage / memLimit) * 10000) / 100);

            let netIn = 0;
            let netOut = 0;
            const networks = stats.networks || {};
            for (const iface of Object.keys(networks)) {
              netIn += networks[iface].rx_bytes || 0;
              netOut += networks[iface].tx_bytes || 0;
            }

            let blkIn = 0;
            let blkOut = 0;
            const blkio = stats.blkio_stats?.io_service_bytes_recursive || [];
            for (const entry of blkio) {
              if (entry.op === 'read' || entry.op === 'Read') blkIn += entry.value || 0;
              if (entry.op === 'write' || entry.op === 'Write') blkOut += entry.value || 0;
            }

            const pids = stats.pids_stats?.current || 0;

            return {
              id: c.Id,
              shortId: c.Id.substring(0, 12),
              cpu: cpuPercent,
              memoryUsage: memUsage,
              memoryLimit: memLimit,
              memPercent,
              netInput: netIn,
              netOutput: netOut,
              blockInput: blkIn,
              blockOutput: blkOut,
              pids,
            } as CliStatItem;
          })
        );

        statsItems = settled
          .filter((s): s is PromiseFulfilledResult<CliStatItem> => s.status === 'fulfilled')
          .map((s) => s.value);
      }

      const now = Date.now();
      const activeIds = new Set<string>();
      const activeShortIds = new Set<string>();
      let totalMem = 0;
      let totalCpu = 0;
      let totalNetIn = 0;
      let totalNetOut = 0;
      let totalNetRxRate = 0;
      let totalNetTxRate = 0;
      let totalBlkIn = 0;
      let totalBlkOut = 0;
      let totalBlkReadRate = 0;
      let totalBlkWriteRate = 0;
      let totalPids = 0;
      const statsMap: Record<string, ContainerStatsSummary> = {};

      for (const item of statsItems) {
        const key = item.shortId || item.id.substring(0, 12);
        activeIds.add(item.id);
        activeIds.add(key);
        activeShortIds.add(key);

        const prev = prevContainerCounters.get(key);
        let netRxRate = 0;
        let netTxRate = 0;
        let blockReadRate = 0;
        let blockWriteRate = 0;

        if (prev && now > prev.timestamp) {
          const dtSec = (now - prev.timestamp) / 1000;
          if (dtSec > 0) {
            netRxRate = item.netInput >= prev.netIn ? Math.round((item.netInput - prev.netIn) / dtSec) : 0;
            netTxRate = item.netOutput >= prev.netOut ? Math.round((item.netOutput - prev.netOut) / dtSec) : 0;
            blockReadRate = item.blockInput >= prev.blkIn ? Math.round((item.blockInput - prev.blkIn) / dtSec) : 0;
            blockWriteRate = item.blockOutput >= prev.blkOut ? Math.round((item.blockOutput - prev.blkOut) / dtSec) : 0;
          }
        }

        prevContainerCounters.set(key, {
          netIn: item.netInput,
          netOut: item.netOutput,
          blkIn: item.blockInput,
          blkOut: item.blockOutput,
          timestamp: now,
        });

        totalMem += item.memoryUsage;
        totalCpu += item.cpu;
        totalNetIn += item.netInput;
        totalNetOut += item.netOutput;
        totalNetRxRate += netRxRate;
        totalNetTxRate += netTxRate;
        totalBlkIn += item.blockInput;
        totalBlkOut += item.blockOutput;
        totalBlkReadRate += blockReadRate;
        totalBlkWriteRate += blockWriteRate;
        totalPids += item.pids;

        const cachedData: ContainerStatsData = {
          containerId: item.id,
          cpuPercent: item.cpu,
          memoryUsage: item.memoryUsage,
          memoryLimit: item.memoryLimit,
          memoryPercent: item.memPercent,
          netInput: item.netInput,
          netOutput: item.netOutput,
          netRxRate,
          netTxRate,
          blockInput: item.blockInput,
          blockOutput: item.blockOutput,
          blockReadRate,
          blockWriteRate,
          pids: item.pids,
          timestamp: now,
        };

        // Cache under both full ID and short ID so any lookup succeeds
        activeStatsCache.set(item.id, cachedData);
        activeStatsCache.set(key, cachedData);

        const summary: ContainerStatsSummary = {
          cpuPercent: item.cpu,
          memoryUsage: item.memoryUsage,
          memoryLimit: item.memoryLimit,
          netInput: item.netInput,
          netOutput: item.netOutput,
          netRxRate,
          netTxRate,
          blockInput: item.blockInput,
          blockOutput: item.blockOutput,
          blockReadRate,
          blockWriteRate,
          pids: item.pids,
        };
        statsMap[item.id] = summary;
        statsMap[key] = summary;

        let hist = containerHistory.get(key);
        if (!hist) {
          hist = [];
          containerHistory.set(key, hist);
        }
        pushHistoryPoint(hist, {
          timestamp: now,
          cpuPercent: item.cpu,
          memoryBytes: item.memoryUsage,
          memoryLimit: item.memoryLimit,
          netRxRate,
          netTxRate,
          blockReadRate,
          blockWriteRate,
          netInput: item.netInput,
          netOutput: item.netOutput,
          blockInput: item.blockInput,
          blockOutput: item.blockOutput,
          pids: item.pids,
        });
      }

      // Clean up stopped/deleted containers from cache and stale histories (>1h old)
      for (const id of activeStatsCache.keys()) {
        if (!activeIds.has(id)) {
          activeStatsCache.delete(id);
        }
      }
      for (const key of prevContainerCounters.keys()) {
        if (!activeShortIds.has(key)) {
          prevContainerCounters.delete(key);
        }
      }
      const staleCutoff = now - 60 * 60 * 1000;
      for (const [key, hist] of containerHistory.entries()) {
        if (!activeShortIds.has(key) && (hist.length === 0 || hist[hist.length - 1].timestamp < staleCutoff)) {
          containerHistory.delete(key);
        }
      }

      const allContainers = await docker.listContainers({ all: true });
      const roundedCpu = Math.round(totalCpu * 10) / 10;

      pushHistoryPoint(systemHistory, {
        timestamp: now,
        cpuPercent: roundedCpu,
        memoryBytes: totalMem,
        netRxRate: totalNetRxRate,
        netTxRate: totalNetTxRate,
        blockReadRate: totalBlkReadRate,
        blockWriteRate: totalBlkWriteRate,
        netInput: totalNetIn,
        netOutput: totalNetOut,
        blockInput: totalBlkIn,
        blockOutput: totalBlkOut,
        pids: totalPids,
      });

      const sysStats: SystemStats = {
        totalCpuPercent: roundedCpu,
        totalMemoryBytes: totalMem,
        totalNetInput: totalNetIn,
        totalNetOutput: totalNetOut,
        netRxRate: totalNetRxRate,
        netTxRate: totalNetTxRate,
        totalBlockInput: totalBlkIn,
        totalBlockOutput: totalBlkOut,
        blockReadRate: totalBlkReadRate,
        blockWriteRate: totalBlkWriteRate,
        totalPids,
        runningContainersCount: statsItems.length,
        totalContainersCount: allContainers.length,
        timestamp: now,
      };

      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('docker:system:stats', sysStats);
        mainWindow.webContents.send('docker:containers:stats:update', statsMap);
      }
    } catch (err) {
      console.error('Error updating system stats:', err);
    } finally {
      isUpdatingStats = false;
    }
  };

  pollStats();
  // Refresh every 2 seconds
  aggregateTimer = setInterval(pollStats, 2000);
}

function createWindow() {
  const isDev = !app.isPackaged && process.env.NODE_ENV !== 'production';
  const iconPath = path.join(__dirname, '../assets/icon.png');
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 850,
    minWidth: 1000,
    minHeight: 650,
    backgroundColor: '#13171d',
    title: 'GUIForContainers',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    frame: true,
    titleBarStyle: 'default',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      devTools: isDev, // Completely disable DevTools in production
    },
  });

  // Remove standard application menu bar completely
  mainWindow.removeMenu();
  Menu.setApplicationMenu(null);

  const devServerUrl = process.env.VITE_DEV_SERVER_URL || (process.env.NODE_ENV === 'development' ? 'http://localhost:5173' : null);

  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  if (isDev) {
    // Open devtools only if explicitly requested via flag or env var
    if (process.env.ELECTRON_OPEN_DEVTOOLS === 'true' || process.argv.includes('--open-devtools')) {
      mainWindow.webContents.openDevTools({ mode: 'detach' });
    }

    // Allow toggling DevTools with Ctrl+Shift+I or F12 in development mode
    mainWindow.webContents.on('before-input-event', (event, input) => {
      if ((input.control && input.shift && input.key.toLowerCase() === 'i') || input.key === 'F12') {
        mainWindow?.webContents.toggleDevTools();
        event.preventDefault();
      }
    });
  } else {
    // In production, block developer shortcuts (F12, DevTools, reload)
    mainWindow.webContents.on('before-input-event', (event, input) => {
      const isDevToolsShortcut =
        input.key === 'F12' ||
        (input.control && input.shift && input.key.toLowerCase() === 'i') ||
        (input.control && input.shift && input.key.toLowerCase() === 'j') ||
        (input.control && input.shift && input.key.toLowerCase() === 'c');

      if (isDevToolsShortcut) {
        event.preventDefault();
      }
    });
  }

  // Minimize to tray on close button click
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
      return false;
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    if (isQuitting) {
      cleanupAllStreams();
  systemHistory.length = 0;
  containerHistory.clear();
  prevContainerCounters.clear();
  activeStatsCache.clear();
    }
  });
}

function createTray() {
  if (tray) return;

  const trayIconPath = path.join(__dirname, '../assets/tray-icon.png');
  const mainIconPath = path.join(__dirname, '../assets/icon.png');
  const icon = fs.existsSync(trayIconPath)
    ? nativeImage.createFromPath(trayIconPath)
    : fs.existsSync(mainIconPath)
    ? nativeImage.createFromPath(mainIconPath).resize({ width: 22, height: 22 })
    : nativeImage.createEmpty();

  tray = new Tray(icon);
  tray.setToolTip('GUIForContainers');

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Open GUIForContainers',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);

  tray.on('click', () => {
    if (!mainWindow) return;
    if (mainWindow.isVisible()) {
      if (mainWindow.isFocused()) {
        mainWindow.hide();
      } else {
        mainWindow.focus();
      }
    } else {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function cleanupAllStreams() {
  for (const stream of activeStatsStreams.values()) {
    try { stream.destroy(); } catch {}
  }
  activeStatsStreams.clear();

  for (const stream of activeLogStreams.values()) {
    try { stream.destroy(); } catch {}
  }
  activeLogStreams.clear();

  for (const session of activeExecSessions.values()) {
    try { session.stream?.end(); } catch {}
  }
  activeExecSessions.clear();

  for (const term of activeSystemTerminals.values()) {
    try { term.kill(); } catch {}
  }
  activeSystemTerminals.clear();

  for (const proc of activeBuildProcesses.values()) {
    try { proc.kill(); } catch {}
  }
  activeBuildProcesses.clear();

  for (const streamEntry of activeBuildxStreams.values()) {
    if (streamEntry.throttleTimer) {
      clearTimeout(streamEntry.throttleTimer);
      streamEntry.throttleTimer = null;
    }
    try { streamEntry.proc.kill('SIGTERM'); } catch {}
  }
  activeBuildxStreams.clear();
  liveBuildxItems.clear();
  cachedRunningBuilders = null;

  if (buildMonitorTimer) {
    clearInterval(buildMonitorTimer);
    buildMonitorTimer = null;
  }

  if (eventStream) {
    try { eventStream.destroy(); } catch {}
    eventStream = null;
  }
  if (aggregateTimer) {
    clearInterval(aggregateTimer);
    aggregateTimer = null;
  }
}

function formatDockerError(err: any): string {
  const jsonMsg = err?.json?.message;
  if (typeof jsonMsg === 'string' && jsonMsg.trim()) {
    return err?.statusCode ? `(HTTP ${err.statusCode}) ${jsonMsg.trim()}` : jsonMsg.trim();
  }
  const rawMsg = typeof err?.message === 'string' ? err.message : String(err ?? 'Unknown Docker error');
  return rawMsg.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '').trim() || 'Unknown Docker error';
}

// ----------------- IPC Handlers -----------------

function setupIpcHandlers() {
  ipcMain.handle('docker:ping', async () => {
    if (!docker) return false;
    try {
      await docker.ping();
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('docker:get-engine-info', async () => {
    return await getEngineInfo();
  });

  ipcMain.handle('docker:set-connection', async (_, conn: DockerConnectionConfig | string) => {
    const parsed = parseConnectionInput(conn);
    saveConfig({ connection: parsed, socketPath: parsed.socketPath });
    initDockerClient(parsed);
    return await getEngineInfo();
  });

  ipcMain.handle('docker:set-socket-path', async (_, socketPath: string) => {
    const parsed = parseConnectionInput(socketPath);
    saveConfig({ connection: parsed, socketPath: parsed.socketPath });
    initDockerClient(parsed);
    return await getEngineInfo();
  });

  ipcMain.handle('docker:get-connection-config', async () => {
    return currentConfig;
  });

  ipcMain.handle('docker:select-cert-file', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Certificate / Key File',
      properties: ['openFile'],
      filters: [
        { name: 'Certificates & Keys (*.pem, *.crt, *.key)', extensions: ['pem', 'crt', 'key', 'cer'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (!res.canceled && res.filePaths.length > 0) {
      return res.filePaths[0];
    }
    return null;
  });

  // Containers
  ipcMain.handle('docker:containers:list', async () => {
    if (!docker) return [];
    try {
      const list = await docker.listContainers({ all: true });
      return list.map((c) => {
        const labels = c.Labels || {};
        const projectName = labels['com.docker.compose.project'];
        const serviceName = labels['com.docker.compose.service'];

        const ports = (c.Ports || [])
          .map((p) => ({
            ip: p.IP,
            privatePort: p.PrivatePort,
            publicPort: p.PublicPort,
            type: p.Type,
          }))
          .sort((a, b) => {
            const aNum = a.publicPort !== undefined ? a.publicPort : a.privatePort;
            const bNum = b.publicPort !== undefined ? b.publicPort : b.privatePort;
            if (aNum !== bNum) return aNum - bNum;
            if (a.privatePort !== b.privatePort) return a.privatePort - b.privatePort;
            return (a.type || '').localeCompare(b.type || '');
          });

        const cleanName = (c.Names && c.Names[0]) ? c.Names[0].replace(/^\//, '') : c.Id.substring(0, 12);
        const cachedStats = activeStatsCache.get(c.Id) || activeStatsCache.get(c.Id.substring(0, 12));

        return {
          id: c.Id,
          shortId: c.Id.substring(0, 12),
          name: cleanName,
          image: c.Image,
          imageId: c.ImageID,
          command: c.Command,
          created: c.Created,
          state: c.State as any,
          status: c.Status,
          ports,
          composeProject: projectName,
          composeService: serviceName,
          labels,
          cpuPercent: cachedStats?.cpuPercent ?? 0,
          memoryUsage: cachedStats?.memoryUsage ?? 0,
          memoryLimit: cachedStats?.memoryLimit ?? 0,
        } as ContainerItem;
      });
    } catch (err: any) {
      console.error('Error listing containers:', err);
      throw err;
    }
  });

  ipcMain.handle('docker:container:start', async (_, id: string) => {
    if (!docker) throw new Error('Docker not initialized');
    const container = docker.getContainer(id);
    await container.start();
  });

  ipcMain.handle('docker:container:stop', async (_, id: string) => {
    if (!docker) throw new Error('Docker not initialized');
    const container = docker.getContainer(id);
    await container.stop();
  });

  ipcMain.handle('docker:container:restart', async (_, id: string) => {
    if (!docker) throw new Error('Docker not initialized');
    const container = docker.getContainer(id);
    await container.restart();
  });

  ipcMain.handle('docker:container:remove', async (_, id: string, force: boolean = true) => {
    if (!docker) throw new Error('Docker not initialized');
    const container = docker.getContainer(id);
    await container.remove({ force });
  });

  ipcMain.handle('docker:containers:remove-batch', async (_, ids: string[], force: boolean = true): Promise<BatchRemoveResult> => {
    if (!docker) throw new Error('Docker not initialized');
    const uniqueIds = Array.from(new Set(ids));
    const deleted: string[] = [];
    const failed: BatchRemoveFailure[] = [];

    for (const id of uniqueIds) {
      try {
        await docker.getContainer(id).remove({ force });
        deleted.push(id);
      } catch (err: any) {
        failed.push({ id, error: formatDockerError(err) });
      }
    }

    return { deleted, failed };
  });

  ipcMain.handle('docker:container:inspect', async (_, id: string): Promise<ContainerInspectData> => {
    if (!docker) throw new Error('Docker not initialized');
    const container = docker.getContainer(id);
    const data = await container.inspect();

    return {
      id: data.Id,
      name: (data.Name || '').replace(/^\//, ''),
      created: data.Created,
      path: data.Path,
      args: data.Args || [],
      state: {
        status: data.State.Status,
        running: data.State.Running,
        paused: data.State.Paused,
        restarting: data.State.Restarting,
        oomKilled: data.State.OOMKilled,
        dead: data.State.Dead,
        pid: data.State.Pid,
        exitCode: data.State.ExitCode,
        error: data.State.Error,
        startedAt: data.State.StartedAt,
        finishedAt: data.State.FinishedAt,
      },
      image: data.Image,
      config: {
        hostname: data.Config.Hostname,
        domainname: data.Config.Domainname,
        user: data.Config.User,
        env: data.Config.Env || [],
        cmd: data.Config.Cmd || [],
        image: data.Config.Image,
        workingDir: data.Config.WorkingDir,
        entrypoint: data.Config.Entrypoint || [],
        labels: data.Config.Labels || {},
      },
      networkSettings: {
        ipAddress: data.NetworkSettings.IPAddress,
        gateway: data.NetworkSettings.Gateway,
        ports: (data.NetworkSettings.Ports || {}) as any,
        networks: data.NetworkSettings.Networks || {},
      },
      mounts: (data.Mounts || []).map((m: any) => ({
        type: m.Type,
        name: m.Name,
        source: m.Source,
        destination: m.Destination,
        driver: m.Driver,
        mode: m.Mode,
        rw: m.RW,
      })),
      raw: data,
    };
  });

  // Logs
  ipcMain.handle('docker:container:logs', async (_, id: string, tail: number = 200) => {
    if (!docker) throw new Error('Docker not initialized');
    const container = docker.getContainer(id);
    const logsBuffer = await container.logs({
      stdout: true,
      stderr: true,
      tail,
      timestamps: true,
    });
    return logsBuffer.toString('utf-8');
  });

  ipcMain.on('docker:container:logs:stream:start', (event, id: string) => {
    if (!docker) return;
    if (activeLogStreams.has(id)) {
      try { activeLogStreams.get(id).destroy(); } catch {}
      activeLogStreams.delete(id);
    }

    const container = docker.getContainer(id);
    container.logs(
      {
        stdout: true,
        stderr: true,
        follow: true,
        tail: 100,
        timestamps: true,
      },
      (err: any, stream: any) => {
        if (err || !stream) return;
        activeLogStreams.set(id, stream);

        stream.on('data', (chunk: Buffer) => {
          // Docker logs stream has 8-byte multiplex header if TTY is false
          // [0: STREAM_TYPE, 1-3: zeros, 4-7: FRAME_SIZE]
          let cleaned = chunk;
          if (chunk.length > 8 && (chunk[0] === 1 || chunk[0] === 2) && chunk[1] === 0 && chunk[2] === 0 && chunk[3] === 0) {
            cleaned = chunk.subarray(8);
          }
          event.sender.send(`docker:container:logs:${id}:chunk`, cleaned.toString('utf-8'));
        });

        stream.on('error', () => {
          activeLogStreams.delete(id);
        });

        stream.on('end', () => {
          activeLogStreams.delete(id);
        });
      }
    );
  });

  ipcMain.on('docker:container:logs:stream:stop', (_, id: string) => {
    const stream = activeLogStreams.get(id);
    if (stream) {
      try { stream.destroy(); } catch {}
      activeLogStreams.delete(id);
    }
  });

  // Container Stats
  ipcMain.on('docker:container:stats:start', (event, id: string) => {
    if (!docker) return;
    if (activeStatsStreams.has(id)) return;

    const container = docker.getContainer(id);
    container.stats({ stream: true }, (err: any, stream: any) => {
      if (err || !stream) return;
      activeStatsStreams.set(id, stream);

      let prevCpu: number | null = null;
      let prevSystem: number | null = null;
      let prevNetIn: number | null = null;
      let prevNetOut: number | null = null;
      let prevBlkIn: number | null = null;
      let prevBlkOut: number | null = null;
      let prevTs: number | null = null;

      stream.on('data', (chunk: Buffer) => {
        try {
          const stats = JSON.parse(chunk.toString('utf-8'));
          const now = Date.now();

          // Calculate CPU % (prefer precpu_stats on first sample to avoid initial spike)
          let cpuPercent = 0.0;
          const curCpu = stats.cpu_stats?.cpu_usage?.total_usage || 0;
          const curSystem = stats.cpu_stats?.system_cpu_usage || 0;
          const baseCpu = prevCpu !== null ? prevCpu : (stats.precpu_stats?.cpu_usage?.total_usage || 0);
          const baseSystem = prevSystem !== null ? prevSystem : (stats.precpu_stats?.system_cpu_usage || 0);

          const cpuDelta = curCpu - baseCpu;
          const systemDelta = curSystem - baseSystem;
          const onlineCpus = stats.cpu_stats?.online_cpus || stats.cpu_stats?.cpu_usage?.percpu_usage?.length || 1;

          if (baseSystem > 0 && systemDelta > 0.0 && cpuDelta > 0.0) {
            cpuPercent = (cpuDelta / systemDelta) * onlineCpus * 100.0;
          }
          prevCpu = curCpu;
          prevSystem = curSystem;

          // Memory (subtract page cache to match `docker stats`)
          const memUsage = getDockerMemoryUsage(stats.memory_stats);
          const memLimit = stats.memory_stats?.limit || 1;
          const memPercent = Math.min(100, Math.round((memUsage / memLimit) * 10000) / 100);

          // Network
          let netIn = 0;
          let netOut = 0;
          const networks = stats.networks || {};
          for (const iface of Object.keys(networks)) {
            netIn += networks[iface].rx_bytes || 0;
            netOut += networks[iface].tx_bytes || 0;
          }

          // Block I/O
          let blkIn = 0;
          let blkOut = 0;
          const blkio = stats.blkio_stats?.io_service_bytes_recursive || [];
          for (const entry of blkio) {
            if (entry.op === 'read' || entry.op === 'Read') blkIn += entry.value || 0;
            if (entry.op === 'write' || entry.op === 'Write') blkOut += entry.value || 0;
          }

          let netRxRate = 0;
          let netTxRate = 0;
          let blockReadRate = 0;
          let blockWriteRate = 0;
          if (prevTs !== null && now > prevTs) {
            const dtSec = (now - prevTs) / 1000;
            if (dtSec > 0) {
              if (prevNetIn !== null && netIn >= prevNetIn) netRxRate = Math.round((netIn - prevNetIn) / dtSec);
              if (prevNetOut !== null && netOut >= prevNetOut) netTxRate = Math.round((netOut - prevNetOut) / dtSec);
              if (prevBlkIn !== null && blkIn >= prevBlkIn) blockReadRate = Math.round((blkIn - prevBlkIn) / dtSec);
              if (prevBlkOut !== null && blkOut >= prevBlkOut) blockWriteRate = Math.round((blkOut - prevBlkOut) / dtSec);
            }
          }
          prevNetIn = netIn;
          prevNetOut = netOut;
          prevBlkIn = blkIn;
          prevBlkOut = blkOut;
          prevTs = now;

          const pids = stats.pids_stats?.current || 0;

          const parsed: ContainerStatsData = {
            containerId: id,
            cpuPercent: Math.round(cpuPercent * 100) / 100,
            memoryUsage: memUsage,
            memoryLimit: memLimit,
            memoryPercent: memPercent,
            netInput: netIn,
            netOutput: netOut,
            netRxRate,
            netTxRate,
            blockInput: blkIn,
            blockOutput: blkOut,
            blockReadRate,
            blockWriteRate,
            pids,
            timestamp: now,
          };

          activeStatsCache.set(id, parsed);
          activeStatsCache.set(id.substring(0, 12), parsed);
          event.sender.send(`docker:container:stats:${id}:data`, parsed);
        } catch {}
      });

      stream.on('error', () => {
        activeStatsStreams.delete(id);
      });
      stream.on('end', () => {
        activeStatsStreams.delete(id);
      });
    });
  });

  ipcMain.on('docker:container:stats:stop', (_, id: string) => {
    const stream = activeStatsStreams.get(id);
    if (stream) {
      try { stream.destroy(); } catch {}
      activeStatsStreams.delete(id);
    }
  });

  // Stats history & System Disk Usage / Prune
  ipcMain.handle('docker:stats:history', async (_, containerId: string | null, range?: StatsTimeRange): Promise<StatsHistoryPoint[]> => {
    const cutoff = Date.now() - getRangeCutoffMs(range);
    let source: StatsHistoryPoint[] = systemHistory;
    if (containerId) {
      const shortKey = containerId.substring(0, 12);
      source = containerHistory.get(shortKey) || containerHistory.get(containerId) || [];
    }
    return source.filter((p) => p.timestamp >= cutoff);
  });

  ipcMain.handle('docker:system:df', async (): Promise<SystemDiskUsage> => {
    const empty: SystemDiskUsage = {
      images: { count: 0, active: 0, size: 0, reclaimable: 0 },
      containers: { count: 0, active: 0, size: 0, reclaimable: 0 },
      volumes: { count: 0, active: 0, size: 0, reclaimable: 0 },
      buildCache: { count: 0, active: 0, size: 0, reclaimable: 0 },
      totalSize: 0,
      totalReclaimable: 0,
      timestamp: Date.now(),
    };
    if (!docker) return empty;
    try {
      const df: any = await docker.df();

      // Images
      const imagesArr: any[] = Array.isArray(df?.Images) ? df.Images : [];
      const imagesCount = imagesArr.length;
      const imagesActive = imagesArr.filter((img) => (img.Containers || 0) > 0).length;
      const sumImageSize = imagesArr.reduce((acc, img) => acc + Math.max(0, img.Size || 0), 0);
      const imagesSize = typeof df?.LayersSize === 'number' && df.LayersSize >= 0 ? df.LayersSize : sumImageSize;
      const imagesReclaimableRaw = imagesArr.reduce((acc, img) => {
        if ((img.Containers || 0) > 0) return acc;
        const size = Math.max(0, img.Size || 0);
        const shared = Math.max(0, img.SharedSize || 0);
        return acc + Math.max(0, size - shared);
      }, 0);
      const imagesReclaimable = Math.min(imagesSize, imagesReclaimableRaw);

      // Containers
      const containersArr: any[] = Array.isArray(df?.Containers) ? df.Containers : [];
      const containersCount = containersArr.length;
      const containersActive = containersArr.filter((c) => c.State === 'running').length;
      const containersSize = containersArr.reduce((acc, c) => acc + Math.max(0, c.SizeRw || 0), 0);
      const containersReclaimable = containersArr.reduce(
        (acc, c) => acc + (c.State !== 'running' ? Math.max(0, c.SizeRw || 0) : 0),
        0
      );

      // Volumes
      const volumesArr: any[] = Array.isArray(df?.Volumes) ? df.Volumes : [];
      const volumesCount = volumesArr.length;
      const volumesActive = volumesArr.filter((v) => (v.UsageData?.RefCount || 0) > 0).length;
      const volumesSize = volumesArr.reduce((acc, v) => acc + Math.max(0, v.UsageData?.Size || 0), 0);
      const volumesReclaimable = volumesArr.reduce(
        (acc, v) => acc + ((v.UsageData?.RefCount || 0) <= 0 ? Math.max(0, v.UsageData?.Size || 0) : 0),
        0
      );

      // Build Cache
      const buildArr: any[] = Array.isArray(df?.BuildCache) ? df.BuildCache : [];
      const buildCount = buildArr.length;
      const buildActive = buildArr.filter((b) => Boolean(b.InUse)).length;
      const buildSize = buildArr.reduce((acc, b) => acc + (!b.Shared ? Math.max(0, b.Size || 0) : 0), 0);
      const buildReclaimable = buildArr.reduce(
        (acc, b) => acc + (!b.InUse && !b.Shared ? Math.max(0, b.Size || 0) : 0),
        0
      );

      return {
        images: { count: imagesCount, active: imagesActive, size: imagesSize, reclaimable: imagesReclaimable },
        containers: { count: containersCount, active: containersActive, size: containersSize, reclaimable: containersReclaimable },
        volumes: { count: volumesCount, active: volumesActive, size: volumesSize, reclaimable: volumesReclaimable },
        buildCache: { count: buildCount, active: buildActive, size: buildSize, reclaimable: buildReclaimable },
        totalSize: imagesSize + containersSize + volumesSize + buildSize,
        totalReclaimable: imagesReclaimable + containersReclaimable + volumesReclaimable + buildReclaimable,
        timestamp: Date.now(),
      };
    } catch (err) {
      console.error('Error fetching docker.df():', err);
      return empty;
    }
  });

  ipcMain.handle('docker:system:prune', async (_, options: SystemPruneOptions): Promise<SystemPruneResult> => {
    if (!docker) throw new Error('Docker not initialized');
    const result: SystemPruneResult = {
      containersReclaimed: 0,
      imagesReclaimed: 0,
      volumesReclaimed: 0,
      buildCacheReclaimed: 0,
      networksDeleted: 0,
      totalReclaimed: 0,
    };

    if (options.containers) {
      const res = await docker.pruneContainers();
      result.containersReclaimed = res?.SpaceReclaimed || 0;
    }
    if (options.images) {
      const res = await docker.pruneImages(
        options.allUnusedImages ? { filters: { dangling: ['false'] } } : undefined
      );
      result.imagesReclaimed = res?.SpaceReclaimed || 0;
    }
    if (options.volumes) {
      const res = await docker.pruneVolumes();
      result.volumesReclaimed = res?.SpaceReclaimed || 0;
    }
    if (options.buildCache) {
      try {
        const res = await (docker as any).pruneBuilder();
        result.buildCacheReclaimed = res?.SpaceReclaimed || 0;
      } catch {
        // Fallback to CLI if dockerode method is unavailable
        await new Promise<void>((resolve, reject) => {
          const cliArgs = [...getDockerCliConnectionArgs(), 'builder', 'prune', '-f'];
          execFile('docker', cliArgs, { timeout: 60000 }, (err, stdout) => {
            if (err) return reject(err);
            const match = stdout.match(/Total:\s*([0-9.]+\s*[a-zA-Z]+)/i);
            if (match) {
              result.buildCacheReclaimed = parseDockerMemoryString(match[1]).usage;
            }
            resolve();
          });
        });
      }
    }
    if (options.networks) {
      const res = await docker.pruneNetworks();
      result.networksDeleted = res?.NetworksDeleted?.length || 0;
    }

    result.totalReclaimed =
      result.containersReclaimed +
      result.imagesReclaimed +
      result.volumesReclaimed +
      result.buildCacheReclaimed;

    return result;
  });

  // Helpers for detecting working interactive shells in containers
  async function probeContainerShell(container: any, shellCmd: string): Promise<boolean> {
    try {
      const exec = await container.exec({
        AttachStdout: true,
        AttachStderr: true,
        Cmd: [shellCmd, '-c', 'echo SHELL_OK'],
      });
      return await new Promise<boolean>((resolve) => {
        exec.start({}, (err: any, stream: any) => {
          if (err || !stream) return resolve(false);
          let out = '';
          stream.on('data', (chunk: Buffer) => {
            out += chunk.toString();
          });
          stream.on('end', () => {
            resolve(out.includes('SHELL_OK'));
          });
          stream.on('error', () => resolve(false));
          setTimeout(() => resolve(false), 800);
        });
      });
    } catch {
      return false;
    }
  }

  async function findWorkingContainerShell(container: any, preferredShell?: string): Promise<string | null> {
    const defaultShells = ['/bin/bash', '/bin/sh', 'sh', '/bin/ash'];
    const candidates = preferredShell && preferredShell !== 'auto'
      ? [preferredShell, ...defaultShells]
      : defaultShells;
    const unique = Array.from(new Set(candidates));
    for (const sh of unique) {
      if (await probeContainerShell(container, sh)) {
        return sh;
      }
    }
    return null;
  }

  // Interactive Exec Terminal
  ipcMain.handle('docker:container:exec:start', async (event, id: string, customShell?: string) => {
    if (!docker) throw new Error('Docker not initialized');
    const container = docker.getContainer(id);

    const workingShell = await findWorkingContainerShell(container, customShell);
    if (!workingShell) {
      throw new Error('This container does not have an interactive shell (e.g. it is based on scratch or a minimal distroless image).');
    }

    const execInstance = await container.exec({
      AttachStdin: true,
      AttachStdout: true,
      AttachStderr: true,
      Tty: true,
      Cmd: [workingShell],
    });

    const stream: any = await new Promise((resolve, reject) => {
      execInstance.start({ hijack: true, stdin: true, Tty: true }, (err: any, outputStream: any) => {
        if (err) return reject(err);
        resolve(outputStream);
      });
    });

    const sessionId = `exec_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    activeExecSessions.set(sessionId, { exec: execInstance, stream });

    stream.on('data', (chunk: Buffer) => {
      try {
        event.sender.send(`docker:exec:data:${sessionId}`, chunk.toString('utf-8'));
      } catch {}
    });

    stream.on('end', () => {
      try {
        event.sender.send(`docker:exec:end:${sessionId}`);
      } catch {}
      activeExecSessions.delete(sessionId);
    });

    stream.on('error', (err: any) => {
      console.error('Exec stream error:', err);
      try {
        event.sender.send(`docker:exec:data:${sessionId}`, `\r\n\x1b[31mTerminal error: ${err.message}\x1b[0m\r\n`);
      } catch {}
      activeExecSessions.delete(sessionId);
    });

    return { sessionId, shell: workingShell };
  });

  ipcMain.on('docker:container:exec:input', (_, sessionId: string, data: string) => {
    const session = activeExecSessions.get(sessionId);
    if (session && session.stream && session.stream.writable) {
      try {
        session.stream.write(data);
      } catch (err) {
        console.error('Failed to write to exec stream:', err);
      }
    }
  });

  ipcMain.on('docker:container:exec:resize', (_, sessionId: string, cols: number, rows: number) => {
    const session = activeExecSessions.get(sessionId);
    if (session && session.exec) {
      try {
        session.exec.resize({ h: rows, w: cols });
      } catch {}
    }
  });

  ipcMain.on('docker:container:exec:stop', (_, sessionId: string) => {
    const session = activeExecSessions.get(sessionId);
    if (session) {
      try { session.stream.end(); } catch {}
      activeExecSessions.delete(sessionId);
    }
  });

  // Container Files Explorer
  ipcMain.handle('docker:container:files:list', async (_, id: string, dirPath: string = '/'): Promise<ContainerFileItem[]> => {
    if (!docker) throw new Error('Docker not initialized');
    const container = docker.getContainer(id);
    const targetDir = dirPath || '/';

    const exec = await container.exec({
      AttachStdout: true,
      AttachStderr: true,
      Tty: false,
      Cmd: ['ls', '-la', targetDir],
    });

    return new Promise<ContainerFileItem[]>((resolve, reject) => {
      exec.start({}, (err: any, stream: any) => {
        if (err) return reject(err);
        let stdout = '';
        docker!.modem.demuxStream(
          stream,
          { write: (chunk: Buffer) => { stdout += chunk.toString('utf8'); return true; } } as any,
          { write: () => true } as any
        );

        stream.on('end', () => {
          const lines = stdout.split('\n');
          const items: ContainerFileItem[] = [];
          for (const line of lines) {
            const parts = line.trim().split(/\s+/);
            if (parts.length >= 8 && (parts[0].startsWith('-') || parts[0].startsWith('d') || parts[0].startsWith('l'))) {
              const permissions = parts[0];
              const isDirectory = permissions.startsWith('d');
              const isSymlink = permissions.startsWith('l');
              const owner = parts[2];
              const group = parts[3];
              const size = parseInt(parts[4], 10) || 0;
              const date = parts.slice(5, 8).join(' ');
              const name = parts.slice(8).join(' ');
              if (name && name !== '.' && name !== '..') {
                const cleanTarget = targetDir.endsWith('/') ? targetDir.slice(0, -1) : targetDir;
                const fullItemPath = cleanTarget === '' ? `/${name}` : `${cleanTarget}/${name}`;
                items.push({
                  name,
                  path: fullItemPath,
                  isDirectory,
                  isSymlink,
                  permissions,
                  owner,
                  group,
                  size,
                  date,
                });
              }
            }
          }
          items.sort((a, b) => {
            if (a.isDirectory && !b.isDirectory) return -1;
            if (!a.isDirectory && b.isDirectory) return 1;
            return a.name.localeCompare(b.name);
          });
          resolve(items);
        });

        stream.on('error', (e: any) => reject(e));
      });
    });
  });

  ipcMain.handle('docker:container:files:read', async (_, id: string, filePath: string): Promise<string> => {
    if (!docker) throw new Error('Docker not initialized');
    const container = docker.getContainer(id);

    const exec = await container.exec({
      AttachStdout: true,
      AttachStderr: true,
      Tty: false,
      Cmd: ['head', '-c', '100000', filePath],
    });

    return new Promise<string>((resolve, reject) => {
      exec.start({}, (err: any, stream: any) => {
        if (err) return reject(err);
        let output = '';
        docker!.modem.demuxStream(
          stream,
          { write: (chunk: Buffer) => { output += chunk.toString('utf8'); return true; } } as any,
          { write: () => true } as any
        );
        stream.on('end', () => resolve(output));
        stream.on('error', (e: any) => reject(e));
      });
    });
  });

  ipcMain.handle('docker:open-host-path', async (_, filePath: string) => {
    await shell.openPath(filePath);
  });

  // Images
  ipcMain.handle('docker:images:list', async (): Promise<ImageItem[]> => {
    if (!docker) return [];
    const list = await docker.listImages({ all: false });
    return list
      .map((img) => ({
        id: img.Id,
        shortId: img.Id.replace(/^sha256:/, '').substring(0, 12),
        repoTags: (img.RepoTags || ['<none>:<none>']).sort((a: string, b: string) => a.localeCompare(b)),
        created: img.Created,
        size: img.Size,
        virtualSize: img.VirtualSize,
        sharedSize: img.SharedSize || 0,
        containers: img.Containers || 0,
      }))
      .sort((a, b) => {
        const tagA = a.repoTags[0] || a.shortId;
        const tagB = b.repoTags[0] || b.shortId;
        return tagA.localeCompare(tagB);
      });
  });

  ipcMain.handle('docker:images:remove', async (_, id: string, force: boolean = true) => {
    if (!docker) throw new Error('Docker not initialized');
    const image = docker.getImage(id);
    await image.remove({ force });
  });

  ipcMain.handle('docker:images:remove-batch', async (_, ids: string[], force: boolean = true): Promise<BatchRemoveResult> => {
    if (!docker) throw new Error('Docker not initialized');
    const uniqueIds = Array.from(new Set(ids));
    const deleted: string[] = [];
    const failureMap = new Map<string, string>();
    let remaining = [...uniqueIds];

    for (let pass = 0; pass < 2 && remaining.length > 0; pass++) {
      let deletedInPass = 0;
      const retryCandidates: string[] = [];

      for (const id of remaining) {
        try {
          await docker.getImage(id).remove({ force });
          deleted.push(id);
          failureMap.delete(id);
          deletedInPass++;
        } catch (err: any) {
          const msg = formatDockerError(err);
          failureMap.set(id, msg);
          if (/child|dependent/i.test(msg)) {
            retryCandidates.push(id);
          }
        }
      }

      if (deletedInPass > 0 && retryCandidates.length > 0) {
        remaining = retryCandidates;
      } else {
        break;
      }
    }

    const failed: BatchRemoveFailure[] = uniqueIds
      .filter((id) => failureMap.has(id))
      .map((id) => ({ id, error: failureMap.get(id)! }));

    return { deleted, failed };
  });

  ipcMain.handle('docker:images:prune', async () => {
    if (!docker) throw new Error('Docker not initialized');
    const res = await docker.pruneImages();
    return { spaceReclaimed: res.SpaceReclaimed || 0 };
  });

  ipcMain.handle('docker:images:inspect', async (_, id: string) => {
    if (!docker) throw new Error('Docker not initialized');
    const image = docker.getImage(id);
    return await image.inspect();
  });

  ipcMain.handle('docker:images:pull', async (event, imageName: string) => {
    if (!docker) throw new Error('Docker not initialized');
    return new Promise<void>((resolve, reject) => {
      docker!.pull(imageName, (err: any, stream: any) => {
        if (err) return reject(err);
        docker!.modem.followProgress(
          stream,
          (finishErr: any) => {
            if (finishErr) reject(finishErr);
            else resolve();
          },
          (progress: any) => {
            event.sender.send('docker:pull:progress', progress);
          }
        );
      });
    });
  });

  ipcMain.handle('docker:images:run', async (_, options: RunImageOptions) => {
    if (!docker) throw new Error('Docker not initialized');
    const exposedPorts: Record<string, {}> = {};
    const portBindings: Record<string, Array<{ HostPort: string }>> = {};

    if (options.ports) {
      for (const p of options.ports) {
        const proto = p.protocol || 'tcp';
        const key = `${p.containerPort}/${proto}`;
        exposedPorts[key] = {};
        portBindings[key] = [{ HostPort: p.hostPort.toString() }];
      }
    }

    const envArray: string[] = [];
    if (options.env) {
      for (const [k, v] of Object.entries(options.env)) {
        envArray.push(`${k}=${v}`);
      }
    }

    const binds: string[] = [];
    if (options.volumes) {
      for (const v of options.volumes) {
        binds.push(`${v.hostPath}:${v.containerPath}:${v.mode || 'rw'}`);
      }
    }

    const container = await docker.createContainer({
      Image: options.imageId,
      name: options.name || undefined,
      ExposedPorts: exposedPorts,
      Env: envArray,
      Cmd: options.command,
      HostConfig: {
        PortBindings: portBindings,
        Binds: binds,
        RestartPolicy: options.restartPolicy ? { Name: options.restartPolicy } : undefined,
      },
    });

    await container.start();
    return { containerId: container.id };
  });

  // Volumes
  ipcMain.handle('docker:volumes:list', async (): Promise<VolumeItem[]> => {
    if (!docker) return [];
    try {
      const [res, dfRes, containers] = await Promise.all([
        docker.listVolumes(),
        docker.df().catch(() => ({ Volumes: [] })),
        docker.listContainers({ all: true }).catch(() => []),
      ]);

      const dfMap = new Map<string, any>();
      for (const dfVol of (dfRes.Volumes || [])) {
        if (dfVol.Name) dfMap.set(dfVol.Name, dfVol.UsageData || {});
      }

      const containerMountMap = new Map<string, Array<{ name: string; id: string; mode: string; rw: boolean }>>();
      for (const c of containers) {
        const cName = (c.Names && c.Names[0]) ? c.Names[0].replace(/^\//, '') : c.Id.substring(0, 12);
        for (const m of (c.Mounts || [])) {
          if (m.Name) {
            if (!containerMountMap.has(m.Name)) containerMountMap.set(m.Name, []);
            containerMountMap.get(m.Name)!.push({
              name: cName,
              id: c.Id.substring(0, 12),
              mode: m.Mode || 'rw',
              rw: m.RW ?? true,
            });
          }
        }
      }

      const vols = res.Volumes || [];
      return vols
        .map((v) => {
          const usage = dfMap.get(v.Name) || (v as any).UsageData || {};
          const attached = containerMountMap.get(v.Name) || [];
          attached.sort((a, b) => a.name.localeCompare(b.name));
          return {
            name: v.Name,
            driver: v.Driver,
            mountpoint: v.Mountpoint,
            scope: v.Scope,
            createdAt: (v as any).CreatedAt,
            refCount: usage.RefCount ?? attached.length,
            size: usage.Size,
            containers: attached,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch (err: any) {
      console.error('Error listing volumes:', err);
      return [];
    }
  });

  ipcMain.handle('docker:volumes:create', async (_, name: string, driver: string = 'local'): Promise<VolumeItem> => {
    if (!docker) throw new Error('Docker not initialized');
    const res = await docker.createVolume({ Name: name, Driver: driver });
    return {
      name: res.Name || name,
      driver: res.Driver || driver,
      mountpoint: res.Mountpoint || '',
      scope: res.Scope || 'local',
    };
  });

  ipcMain.handle('docker:volumes:remove', async (_, name: string, force: boolean = true) => {
    if (!docker) throw new Error('Docker not initialized');
    const vol = docker.getVolume(name);
    await vol.remove({ force });
  });

  ipcMain.handle('docker:volumes:remove-batch', async (_, names: string[], force: boolean = true): Promise<BatchRemoveResult> => {
    if (!docker) throw new Error('Docker not initialized');
    const uniqueNames = Array.from(new Set(names));
    const deleted: string[] = [];
    const failed: BatchRemoveFailure[] = [];

    for (const name of uniqueNames) {
      try {
        await docker.getVolume(name).remove({ force });
        deleted.push(name);
      } catch (err: any) {
        failed.push({ id: name, error: formatDockerError(err) });
      }
    }

    return { deleted, failed };
  });

  ipcMain.handle('docker:volumes:prune', async () => {
    if (!docker) throw new Error('Docker not initialized');
    const res = await docker.pruneVolumes();
    return { spaceReclaimed: res.SpaceReclaimed || 0 };
  });

  // Networks
  ipcMain.handle('docker:networks:list', async (): Promise<NetworkItem[]> => {
    if (!docker) return [];
    const list = await docker.listNetworks();
    return list
      .map((net) => {
        const containers = Object.entries(net.Containers || {})
          .map(([id, info]: [string, any]) => ({
            id,
            name: info.Name,
            ipv4Address: info.IPv4Address,
            macAddress: info.MacAddress,
          }))
          .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

        const ipamConfig = (net.IPAM?.Config || []).map((c: any) => ({
          subnet: c.Subnet,
          gateway: c.Gateway,
        }));

        return {
          id: net.Id,
          shortId: net.Id.substring(0, 12),
          name: net.Name,
          driver: net.Driver,
          scope: net.Scope,
          internal: net.Internal || false,
          attachable: net.Attachable || false,
          ingress: net.Ingress || false,
          ipam: {
            driver: net.IPAM?.Driver || 'default',
            config: ipamConfig,
          },
          containers,
        };
      })
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  });

  ipcMain.handle('docker:networks:create', async (_, name: string, driver: string = 'bridge'): Promise<NetworkItem> => {
    if (!docker) throw new Error('Docker not initialized');
    const res = await docker.createNetwork({ Name: name, Driver: driver });
    return {
      id: res.id,
      shortId: res.id.substring(0, 12),
      name,
      driver,
      scope: 'local',
      internal: false,
      attachable: true,
      ingress: false,
      ipam: { driver: 'default', config: [] },
      containers: [],
    };
  });

  ipcMain.handle('docker:networks:remove', async (_, id: string) => {
    if (!docker) throw new Error('Docker not initialized');
    const net = docker.getNetwork(id);
    await net.remove();
  });

  ipcMain.handle('docker:networks:remove-batch', async (_, ids: string[]): Promise<BatchRemoveResult> => {
    if (!docker) throw new Error('Docker not initialized');
    const uniqueIds = Array.from(new Set(ids));
    const deleted: string[] = [];
    const failed: BatchRemoveFailure[] = [];

    for (const id of uniqueIds) {
      try {
        await docker.getNetwork(id).remove();
        deleted.push(id);
      } catch (err: any) {
        failed.push({ id, error: formatDockerError(err) });
      }
    }

    return { deleted, failed };
  });

  ipcMain.handle('docker:networks:prune', async () => {
    if (!docker) throw new Error('Docker not initialized');
    const res = await docker.pruneNetworks();
    return { deleted: res.NetworksDeleted || [] };
  });

  // Builds & Active Builds
  ipcMain.handle('docker:builds:list', async (): Promise<BuildItem[]> => {
    // Reconcile any in-memory intermediate build containers against currently running containers
    if (docker) {
      const hasActiveTemp = Array.from(buildsMap.values()).some(
        (b) => b.isTempContainer && b.status === 'building' && b.containerId
      );
      if (hasActiveTemp) {
        try {
          const running = await docker.listContainers({ all: false });
          const runningIds = new Set(running.map((c) => c.Id));
          for (const build of buildsMap.values()) {
            if (build.isTempContainer && build.status === 'building' && build.containerId) {
              if (!runningIds.has(build.containerId)) {
                build.status = 'success';
                build.endTime = build.endTime || Date.now();
                build.logs.push('Container no longer running (reconciled on refresh)');
              }
            }
          }
        } catch {}
      }
    }

    const buildxBuilds = await getBuildxHistoryBuilds();
    const merged = new Map<string, BuildItem>();

    for (const b of buildxBuilds) {
      if (b.status === 'building' && isDuplicateOfActiveGuiBuild(b)) {
        continue;
      }
      merged.set(b.id, b);
    }
    for (const [id, b] of liveBuildxItems.entries()) {
      merged.set(id, { ...b });
    }
    for (const [id, b] of buildsMap.entries()) {
      merged.set(id, b);
    }

    return Array.from(merged.values()).sort((a, b) => b.startTime - a.startTime);
  });

  ipcMain.handle('docker:builds:logs', async (_, ref: string, builderName?: string): Promise<string[]> => {
    return await getBuildxHistoryLogs(ref, builderName);
  });

  ipcMain.handle('docker:builds:details', async (_, ref: string, builderName?: string): Promise<BuildDetails> => {
    return await getBuildxHistoryDetails(ref, builderName);
  });

  ipcMain.handle('docker:builds:select-directory', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
      title: 'Select Docker Build Context Directory',
    });
    if (res.canceled || !res.filePaths.length) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('docker:builds:start', async (event, payload: NewBuildPayload) => {
    if (!docker) throw new Error('Docker not initialized');
    if (!fs.existsSync(payload.contextPath)) {
      throw new Error(`Path ${payload.contextPath} does not exist`);
    }

    const buildId = `build_${Date.now()}`;
    const dockerfileName = payload.dockerfileName || 'Dockerfile';
    const tag = payload.tag || `local-build:${Date.now()}`;

    const isPodmanSocket =
      currentConfig.type === 'socket' && (currentConfig.socketPath || '').toLowerCase().includes('podman');
    const runningBuilders = isPodmanSocket ? [] : await getRunningBuildxBuilders();
    const useBuildx = runningBuilders.length > 0;

    const buildItem: BuildItem = {
      id: buildId,
      tag,
      contextDir: payload.contextPath,
      dockerfile: dockerfileName,
      status: 'building',
      currentStep: useBuildx ? 'Starting Docker Buildx build...' : 'Initializing build context...',
      startTime: Date.now(),
      logs: [
        `Starting ${useBuildx ? 'Buildx' : 'legacy'} build with tag: ${tag}`,
        `Context directory: ${payload.contextPath}`,
      ],
      source: 'gui',
      builderName: useBuildx ? runningBuilders[0] : undefined,
    };

    buildsMap.set(buildId, buildItem);
    broadcastBuildUpdate(buildItem);

    if (useBuildx) {
      const dockerfilePath = path.isAbsolute(dockerfileName)
        ? dockerfileName
        : path.join(payload.contextPath, dockerfileName);

      const cliArgs = [
        ...getDockerCliConnectionArgs(),
        'buildx',
        'build',
        '--progress=rawjson',
        '--load',
        '-t',
        tag,
        '-f',
        dockerfilePath,
      ];
      if (payload.noCache) {
        cliArgs.push('--no-cache');
      }
      cliArgs.push(payload.contextPath);

      const proc = spawn('docker', cliArgs, {
        cwd: payload.contextPath,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      activeBuildProcesses.set(buildId, proc);

      const parser = new BuildKitRawJsonParser();
      let throttleTimer: NodeJS.Timeout | null = null;

      const scheduleBroadcast = () => {
        if (throttleTimer) return;
        throttleTimer = setTimeout(() => {
          throttleTimer = null;
          applySnapshotToBuild(buildItem, parser);
          broadcastBuildUpdate({ ...buildItem });
        }, 200);
      };

      const handleOutputChunk = (chunk: Buffer) => {
        if (parser.feed(chunk)) {
          scheduleBroadcast();
        }
      };

      proc.stdout?.on('data', handleOutputChunk);
      proc.stderr?.on('data', handleOutputChunk);

      proc.on('error', (err) => {
        if (throttleTimer) {
          clearTimeout(throttleTimer);
          throttleTimer = null;
        }
        activeBuildProcesses.delete(buildId);
        parser.flush();
        applySnapshotToBuild(buildItem, parser);
        buildItem.status = 'failed';
        buildItem.error = err.message;
        buildItem.endTime = Date.now();
        buildItem.logs.push(`Buildx error: ${err.message}`);
        broadcastBuildUpdate({ ...buildItem });
      });

      proc.on('close', async (code) => {
        if (throttleTimer) {
          clearTimeout(throttleTimer);
          throttleTimer = null;
        }
        activeBuildProcesses.delete(buildId);
        parser.flush();
        applySnapshotToBuild(buildItem, parser);

        if (code === 0) {
          buildItem.status = 'success';
          buildItem.currentStep = 'Build finished successfully';
        } else {
          buildItem.status = 'failed';
          buildItem.error = buildItem.error || `Buildx exited with code ${code}`;
          buildItem.currentStep = `Build failed (exit code ${code})`;
        }
        buildItem.endTime = Date.now();
        broadcastBuildUpdate({ ...buildItem });

        // If Docker Buildx recorded this build in its native history, drop the temporary
        // in-memory copy on next list refresh so it is not shown twice.
        try {
          const history = await getBuildxHistoryBuilds();
          const hasMatchingRecent = history.some(
            (h) => Math.abs(h.startTime - buildItem.startTime) < 30000
          );
          if (hasMatchingRecent) {
            buildsMap.delete(buildId);
          }
        } catch {}
      });

      return { buildId };
    }

    // Fallback: legacy Docker /build API (old Docker without buildx or Podman)
    const tarStream = tar.pack(payload.contextPath);

    docker.buildImage(
      tarStream as any,
      {
        t: tag,
        dockerfile: dockerfileName,
        nocache: payload.noCache || false,
      },
      (err: any, outputStream: any) => {
        if (err) {
          buildItem.status = 'failed';
          buildItem.error = err.message;
          buildItem.endTime = Date.now();
          buildItem.logs.push(`Build error: ${err.message}`);
          broadcastBuildUpdate(buildItem);
          return;
        }

        outputStream.on('data', (chunk: Buffer) => {
          const raw = chunk.toString('utf-8');
          const lines = raw.split('\n');

          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              const parsed = JSON.parse(line);
              if (parsed.stream) {
                const streamMsg = parsed.stream.trim();
                buildItem.logs.push(streamMsg);

                // Detect Step X/Y
                const stepMatch = streamMsg.match(/Step\s+(\d+)\/(\d+)\s*:\s*(.*)/i);
                if (stepMatch) {
                  buildItem.stepCurrent = parseInt(stepMatch[1], 10);
                  buildItem.stepTotal = parseInt(stepMatch[2], 10);
                  buildItem.currentStep = `Step ${stepMatch[1]}/${stepMatch[2]}: ${stepMatch[3]}`;
                } else if (streamMsg.startsWith('Successfully built') || streamMsg.startsWith('Successfully tagged')) {
                  buildItem.currentStep = streamMsg;
                }
              }
              if (parsed.error) {
                buildItem.error = parsed.error;
                buildItem.logs.push(`Error: ${parsed.error}`);
              }
            } catch {
              buildItem.logs.push(line);
            }
          }
          broadcastBuildUpdate(buildItem);
        });

        outputStream.on('end', () => {
          if (!buildItem.error) {
            buildItem.status = 'success';
            buildItem.currentStep = 'Build finished successfully';
          } else {
            buildItem.status = 'failed';
          }
          buildItem.endTime = Date.now();
          broadcastBuildUpdate(buildItem);
        });

        outputStream.on('error', (buildErr: any) => {
          buildItem.status = 'failed';
          buildItem.error = buildErr.message;
          buildItem.endTime = Date.now();
          buildItem.logs.push(`Stream error: ${buildErr.message}`);
          broadcastBuildUpdate(buildItem);
        });
      }
    );

    return { buildId };
  });

  ipcMain.handle('docker:builds:cancel', async (_, buildId: string) => {
    const proc = activeBuildProcesses.get(buildId);
    if (proc) {
      try { proc.kill('SIGTERM'); } catch {}
      activeBuildProcesses.delete(buildId);
      const item = buildsMap.get(buildId);
      if (item && item.status === 'building') {
        item.status = 'failed';
        item.error = 'Build cancelled by user';
        item.endTime = Date.now();
        item.logs.push('Build cancelled by user.');
        broadcastBuildUpdate(item);
      }
    }
  });

  // System Terminal (Host bash in Status Bar drawer)
  ipcMain.handle('docker:system:terminal:start', (event) => {
    const sessionId = `systerm_${Date.now()}`;
    const shellProc = spawn('/bin/bash', ['-i'], {
      env: { ...process.env, TERM: 'xterm-256color' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    activeSystemTerminals.set(sessionId, shellProc);

    shellProc.stdout.on('data', (data) => {
      event.sender.send(`docker:system:terminal:data:${sessionId}`, data.toString('utf-8'));
    });
    shellProc.stderr.on('data', (data) => {
      event.sender.send(`docker:system:terminal:data:${sessionId}`, data.toString('utf-8'));
    });
    shellProc.on('close', () => {
      activeSystemTerminals.delete(sessionId);
    });

    return { sessionId };
  });

  ipcMain.on('docker:system:terminal:input', (_, sessionId: string, data: string) => {
    const term = activeSystemTerminals.get(sessionId);
    if (term && term.stdin) {
      term.stdin.write(data);
    }
  });

  ipcMain.on('docker:system:terminal:stop', (_, sessionId: string) => {
    const term = activeSystemTerminals.get(sessionId);
    if (term) {
      term.kill();
      activeSystemTerminals.delete(sessionId);
    }
  });

  // External Links
  ipcMain.handle('docker:open-external', async (_, url: string) => {
    await shell.openExternal(url);
  });
}

// ----------------- App Lifecycle -----------------

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  const initialConn = resolveInitialConnection();
  initDockerClient(initialConn);
  setupIpcHandlers();
  createWindow();
  createTray();

  app.on('activate', () => {
    if (!mainWindow) {
      createWindow();
    } else {
      mainWindow.show();
      mainWindow.focus();
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('window-all-closed', () => {
  if (isQuitting) {
    cleanupAllStreams();
  systemHistory.length = 0;
  containerHistory.clear();
  prevContainerCounters.clear();
  activeStatsCache.clear();
    if (process.platform !== 'darwin') {
      app.quit();
    }
  }
});
