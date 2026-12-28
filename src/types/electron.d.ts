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
  RunImageOptions,
  VolumeItem,
  NetworkItem,
  BuildItem,
  BuildDetails,
  NewBuildPayload,
  ContainerFileItem,
  BatchRemoveResult,
} from './docker';

export interface DockerApi {
  ping: () => Promise<boolean>;
  getEngineInfo: () => Promise<EngineInfo>;
  setSocketPath: (path: string) => Promise<EngineInfo>;
  setConnection: (config: DockerConnectionConfig | string) => Promise<EngineInfo>;
  getConnectionConfig: () => Promise<DockerConnectionConfig>;
  selectCertFile: () => Promise<string | null>;

  listContainers: () => Promise<ContainerItem[]>;
  startContainer: (id: string) => Promise<void>;
  stopContainer: (id: string) => Promise<void>;
  restartContainer: (id: string) => Promise<void>;
  removeContainer: (id: string, force?: boolean) => Promise<void>;
  removeContainers: (ids: string[], force?: boolean) => Promise<BatchRemoveResult>;
  inspectContainer: (id: string) => Promise<ContainerInspectData>;
  getContainerLogs: (id: string, tail?: number) => Promise<string>;
  streamContainerLogs: (id: string, onData: (chunk: string) => void) => () => void;

  startContainerExec: (id: string, shell?: string) => Promise<{ sessionId: string; shell?: string }>;
  sendExecInput: (sessionId: string, data: string) => void;
  resizeExec: (sessionId: string, cols: number, rows: number) => void;
  stopContainerExec: (sessionId: string) => void;
  onExecData: (sessionId: string, callback: (data: string) => void) => () => void;

  listContainerFiles: (id: string, dirPath: string) => Promise<ContainerFileItem[]>;
  readContainerFile: (id: string, filePath: string) => Promise<string>;
  openHostPath: (filePath: string) => Promise<void>;

  streamContainerStats: (id: string, callback: (stats: ContainerStatsData) => void) => () => void;
  getStatsHistory: (containerId?: string | null, range?: StatsTimeRange) => Promise<StatsHistoryPoint[]>;
  getSystemDiskUsage: () => Promise<SystemDiskUsage>;
  pruneSystem: (options: SystemPruneOptions) => Promise<SystemPruneResult>;

  listImages: () => Promise<ImageItem[]>;
  runImage: (options: RunImageOptions) => Promise<{ containerId: string }>;
  pullImage: (imageName: string) => Promise<void>;
  removeImage: (id: string, force?: boolean) => Promise<void>;
  removeImages: (ids: string[], force?: boolean) => Promise<BatchRemoveResult>;
  pruneImages: () => Promise<{ spaceReclaimed: number }>;
  inspectImage: (id: string) => Promise<any>;

  listVolumes: () => Promise<VolumeItem[]>;
  createVolume: (name: string, driver?: string) => Promise<VolumeItem>;
  removeVolume: (name: string, force?: boolean) => Promise<void>;
  removeVolumes: (names: string[], force?: boolean) => Promise<BatchRemoveResult>;
  pruneVolumes: () => Promise<{ spaceReclaimed: number }>;

  listNetworks: () => Promise<NetworkItem[]>;
  createNetwork: (name: string, driver?: string) => Promise<NetworkItem>;
  removeNetwork: (id: string) => Promise<void>;
  removeNetworks: (ids: string[]) => Promise<BatchRemoveResult>;
  pruneNetworks: () => Promise<{ deleted: string[] }>;

  getBuilds: () => Promise<BuildItem[]>;
  getBuildLogs: (ref: string, builderName?: string) => Promise<string[]>;
  getBuildDetails: (ref: string, builderName?: string) => Promise<BuildDetails>;
  startBuild: (payload: NewBuildPayload) => Promise<{ buildId: string }>;
  cancelBuild: (buildId: string) => Promise<void>;
  onBuildUpdate: (callback: (build: BuildItem) => void) => () => void;
  selectDirectory: () => Promise<string | null>;

  onDockerEvent: (callback: (event: any) => void) => () => void;
  onSystemStats: (callback: (stats: SystemStats) => void) => () => void;
  onContainersStatsUpdate: (callback: (statsMap: Record<string, ContainerStatsSummary>) => void) => () => void;
  onPullProgress: (callback: (data: { status: string; progress?: string; current?: number; total?: number }) => void) => () => void;
  openExternal: (url: string) => Promise<void>;

  startSystemTerminal: () => Promise<{ sessionId: string }>;
  sendSystemTerminalInput: (sessionId: string, data: string) => void;
  resizeSystemTerminal: (sessionId: string, cols: number, rows: number) => void;
  onSystemTerminalData: (sessionId: string, callback: (data: string) => void) => () => void;
}

declare global {
  interface Window {
    dockerApi: DockerApi;
  }
}
