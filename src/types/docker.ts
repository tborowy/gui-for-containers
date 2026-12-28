export type DockerConnectionType = 'socket' | 'tcp';

export interface DockerConnectionConfig {
  type: DockerConnectionType;
  socketPath?: string;
  host?: string;
  port?: number;
  protocol?: 'http' | 'https';
  tlsVerify?: boolean;
  caPath?: string;
  certPath?: string;
  keyPath?: string;
}

export interface EngineInfo {
  connected: boolean;
  socketPath: string;
  connectionConfig?: DockerConnectionConfig;
  serverVersion?: string;
  apiVersion?: string;
  os?: string;
  arch?: string;
  kernelVersion?: string;
  containersTotal?: number;
  containersRunning?: number;
  containersPaused?: number;
  containersStopped?: number;
  imagesCount?: number;
  ncpu?: number;
  memTotal?: number;
  error?: string;
}

export interface ContainerPort {
  ip?: string;
  privatePort: number;
  publicPort?: number;
  type: string;
}

export interface ContainerItem {
  id: string;
  shortId: string;
  name: string;
  image: string;
  imageId: string;
  command: string;
  created: number;
  state: 'running' | 'exited' | 'paused' | 'restarting' | 'dead' | 'created';
  status: string;
  ports: ContainerPort[];
  composeProject?: string;
  composeService?: string;
  labels: Record<string, string>;
  cpuPercent?: number;
  memoryUsage?: number;
  memoryLimit?: number;
  netInput?: number;
  netOutput?: number;
  netRxRate?: number;
  netTxRate?: number;
  blockInput?: number;
  blockOutput?: number;
  blockReadRate?: number;
  blockWriteRate?: number;
  pids?: number;
}

export interface ComposeGroup {
  projectName: string;
  containers: ContainerItem[];
  allRunning: boolean;
  anyRunning: boolean;
}

export interface ContainerInspectData {
  id: string;
  name: string;
  created: string;
  path: string;
  args: string[];
  state: {
    status: string;
    running: boolean;
    paused: boolean;
    restarting: boolean;
    oomKilled: boolean;
    dead: boolean;
    pid: number;
    exitCode: number;
    error: string;
    startedAt: string;
    finishedAt: string;
  };
  image: string;
  config: {
    hostname: string;
    domainname: string;
    user: string;
    env: string[];
    cmd: string[];
    image: string;
    workingDir: string;
    entrypoint: string[] | string;
    labels: Record<string, string>;
  };
  networkSettings: {
    ipAddress: string;
    gateway: string;
    ports: Record<string, Array<{ hostIp: string; hostPort: string }> | null>;
    networks: Record<string, any>;
  };
  mounts: Array<{
    type: string;
    name?: string;
    source: string;
    destination: string;
    driver?: string;
    mode: string;
    rw: boolean;
  }>;
  raw: any;
}

export interface ContainerStatsData {
  containerId: string;
  cpuPercent: number;
  memoryUsage: number;
  memoryLimit: number;
  memoryPercent: number;
  netInput: number;
  netOutput: number;
  netRxRate?: number;
  netTxRate?: number;
  blockInput: number;
  blockOutput: number;
  blockReadRate?: number;
  blockWriteRate?: number;
  pids?: number;
  timestamp: number;
}

export interface ContainerStatsSummary {
  cpuPercent: number;
  memoryUsage: number;
  memoryLimit: number;
  netInput: number;
  netOutput: number;
  netRxRate: number;
  netTxRate: number;
  blockInput: number;
  blockOutput: number;
  blockReadRate: number;
  blockWriteRate: number;
  pids: number;
}

export interface SystemStats {
  totalCpuPercent: number;
  totalMemoryBytes: number;
  totalNetInput: number;
  totalNetOutput: number;
  netRxRate: number;
  netTxRate: number;
  totalBlockInput: number;
  totalBlockOutput: number;
  blockReadRate: number;
  blockWriteRate: number;
  totalPids: number;
  runningContainersCount: number;
  totalContainersCount: number;
  timestamp: number;
}

export type StatsTimeRange = '1m' | '5m' | '15m' | '1h';

export interface StatsHistoryPoint {
  timestamp: number;
  cpuPercent: number;
  memoryBytes: number;
  memoryLimit?: number;
  netRxRate: number;
  netTxRate: number;
  blockReadRate: number;
  blockWriteRate: number;
  netInput: number;
  netOutput: number;
  blockInput: number;
  blockOutput: number;
  pids?: number;
}

export interface DiskUsageCategory {
  count: number;
  active: number;
  size: number;
  reclaimable: number;
}

export interface SystemDiskUsage {
  images: DiskUsageCategory;
  containers: DiskUsageCategory;
  volumes: DiskUsageCategory;
  buildCache: DiskUsageCategory;
  totalSize: number;
  totalReclaimable: number;
  timestamp: number;
}

export interface SystemPruneOptions {
  containers?: boolean;
  images?: boolean;
  allUnusedImages?: boolean;
  volumes?: boolean;
  buildCache?: boolean;
  networks?: boolean;
}

export interface SystemPruneResult {
  containersReclaimed: number;
  imagesReclaimed: number;
  volumesReclaimed: number;
  buildCacheReclaimed: number;
  networksDeleted: number;
  totalReclaimed: number;
}

export interface ImageItem {
  id: string;
  shortId: string;
  repoTags: string[];
  created: number;
  size: number;
  virtualSize: number;
  sharedSize: number;
  containers: number;
}

export interface AttachedContainer {
  name: string;
  id: string;
  mode: string;
  rw: boolean;
}

export interface VolumeItem {
  name: string;
  driver: string;
  mountpoint: string;
  scope: string;
  createdAt?: string;
  size?: number;
  refCount?: number;
  containers?: AttachedContainer[];
}

export interface ContainerFileItem {
  name: string;
  path: string;
  isDirectory: boolean;
  isSymlink: boolean;
  permissions: string;
  owner: string;
  group: string;
  size: number;
  date: string;
}

export interface NetworkItem {
  id: string;
  shortId: string;
  name: string;
  driver: string;
  scope: string;
  internal: boolean;
  attachable: boolean;
  ingress: boolean;
  ipam: {
    driver: string;
    config: Array<{
      subnet?: string;
      gateway?: string;
    }>;
  };
  containers: Array<{
    id: string;
    name: string;
    ipv4Address: string;
    macAddress: string;
  }>;
}

export interface BuildLogLine {
  stream?: string;
  error?: string;
  status?: string;
  progress?: string;
  id?: string;
  timestamp: number;
}

export type BuildStepStatus = 'pending' | 'running' | 'completed' | 'cached' | 'error';

export interface BuildStep {
  id: string;
  index: number;
  name: string;
  stage?: string;
  status: BuildStepStatus;
  startedAt?: number;
  completedAt?: number;
  durationMs?: number;
  cached?: boolean;
  error?: string;
  statusText?: string;
  logs: string[];
}

export interface BuildDetails {
  steps: BuildStep[];
  logs: string[];
}

export interface BuildItem {
  id: string;
  tag: string;
  contextDir: string;
  dockerfile: string;
  status: 'building' | 'success' | 'failed';
  currentStep?: string;
  stepTotal?: number;
  stepCurrent?: number;
  cachedSteps?: number;
  startTime: number;
  endTime?: number;
  logs: string[];
  steps?: BuildStep[];
  error?: string;
  isTempContainer?: boolean;
  containerId?: string;
  source?: 'gui' | 'buildx' | 'event';
  buildxRef?: string;
  builderName?: string;
}

export interface RunImageOptions {
  imageId: string;
  name?: string;
  ports?: Array<{ hostPort: number; containerPort: number; protocol?: string }>;
  env?: Record<string, string>;
  volumes?: Array<{ hostPath: string; containerPath: string; mode?: string }>;
  command?: string[];
  restartPolicy?: 'no' | 'always' | 'on-failure' | 'unless-stopped';
}

export interface NewBuildPayload {
  contextPath: string;
  dockerfileName?: string;
  tag: string;
  noCache?: boolean;
}

export interface BatchRemoveFailure {
  id: string;
  error: string;
}

export interface BatchRemoveResult {
  deleted: string[];
  failed: BatchRemoveFailure[];
}
