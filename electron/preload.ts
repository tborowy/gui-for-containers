import { contextBridge, ipcRenderer } from 'electron';
import {
  EngineInfo,
  DockerConnectionConfig,
  ContainerItem,
  ContainerInspectData,
  ContainerStatsData,
  ContainerStatsSummary,
  SystemStats,
  StatsTimeRange,
  SystemPruneOptions,
  ImageItem,
  VolumeItem,
  NetworkItem,
  BuildItem,
  RunImageOptions,
  NewBuildPayload,
} from '../src/types/docker';
import { DockerApi } from '../src/types/electron';

const dockerApi: DockerApi = {
  ping: () => ipcRenderer.invoke('docker:ping'),
  getEngineInfo: () => ipcRenderer.invoke('docker:get-engine-info'),
  setSocketPath: (path: string) => ipcRenderer.invoke('docker:set-socket-path', path),
  setConnection: (config: DockerConnectionConfig | string) => ipcRenderer.invoke('docker:set-connection', config),
  getConnectionConfig: () => ipcRenderer.invoke('docker:get-connection-config'),
  selectCertFile: () => ipcRenderer.invoke('docker:select-cert-file'),

  listContainers: () => ipcRenderer.invoke('docker:containers:list'),
  startContainer: (id: string) => ipcRenderer.invoke('docker:container:start', id),
  stopContainer: (id: string) => ipcRenderer.invoke('docker:container:stop', id),
  restartContainer: (id: string) => ipcRenderer.invoke('docker:container:restart', id),
  removeContainer: (id: string, force: boolean = true) => ipcRenderer.invoke('docker:container:remove', id, force),
  removeContainers: (ids: string[], force: boolean = true) => ipcRenderer.invoke('docker:containers:remove-batch', ids, force),
  inspectContainer: (id: string) => ipcRenderer.invoke('docker:container:inspect', id),
  getContainerLogs: (id: string, tail?: number) => ipcRenderer.invoke('docker:container:logs', id, tail),

  streamContainerLogs: (id: string, onData: (chunk: string) => void) => {
    const channel = `docker:container:logs:${id}:chunk`;
    const listener = (_: any, chunk: string) => onData(chunk);
    ipcRenderer.on(channel, listener);
    ipcRenderer.send('docker:container:logs:stream:start', id);

    return () => {
      ipcRenderer.removeListener(channel, listener);
      ipcRenderer.send('docker:container:logs:stream:stop', id);
    };
  },

  startContainerExec: (id: string, shell?: string) => ipcRenderer.invoke('docker:container:exec:start', id, shell),
  sendExecInput: (sessionId: string, data: string) => ipcRenderer.send('docker:container:exec:input', sessionId, data),
  resizeExec: (sessionId: string, cols: number, rows: number) => ipcRenderer.send('docker:container:exec:resize', sessionId, cols, rows),
  stopContainerExec: (sessionId: string) => ipcRenderer.send('docker:container:exec:stop', sessionId),
  onExecData: (sessionId: string, callback: (data: string) => void) => {
    const channel = `docker:exec:data:${sessionId}`;
    const listener = (_: any, data: string) => callback(data);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },

  listContainerFiles: (id: string, dirPath: string) => ipcRenderer.invoke('docker:container:files:list', id, dirPath),
  readContainerFile: (id: string, filePath: string) => ipcRenderer.invoke('docker:container:files:read', id, filePath),
  openHostPath: (filePath: string) => ipcRenderer.invoke('docker:open-host-path', filePath),

  streamContainerStats: (id: string, callback: (stats: ContainerStatsData) => void) => {
    const channel = `docker:container:stats:${id}:data`;
    const listener = (_: any, data: ContainerStatsData) => callback(data);
    ipcRenderer.on(channel, listener);
    ipcRenderer.send('docker:container:stats:start', id);

    return () => {
      ipcRenderer.removeListener(channel, listener);
      ipcRenderer.send('docker:container:stats:stop', id);
    };
  },
  getStatsHistory: (containerId?: string | null, range?: StatsTimeRange) =>
    ipcRenderer.invoke('docker:stats:history', containerId ?? null, range ?? '15m'),
  getSystemDiskUsage: () => ipcRenderer.invoke('docker:system:df'),
  pruneSystem: (options: SystemPruneOptions) => ipcRenderer.invoke('docker:system:prune', options),

  listImages: () => ipcRenderer.invoke('docker:images:list'),
  runImage: (options: RunImageOptions) => ipcRenderer.invoke('docker:images:run', options),
  pullImage: (imageName: string) => ipcRenderer.invoke('docker:images:pull', imageName),
  removeImage: (id: string, force: boolean = true) => ipcRenderer.invoke('docker:images:remove', id, force),
  removeImages: (ids: string[], force: boolean = true) => ipcRenderer.invoke('docker:images:remove-batch', ids, force),
  pruneImages: () => ipcRenderer.invoke('docker:images:prune'),
  inspectImage: (id: string) => ipcRenderer.invoke('docker:images:inspect', id),

  listVolumes: () => ipcRenderer.invoke('docker:volumes:list'),
  createVolume: (name: string, driver?: string) => ipcRenderer.invoke('docker:volumes:create', name, driver),
  removeVolume: (name: string, force: boolean = true) => ipcRenderer.invoke('docker:volumes:remove', name, force),
  removeVolumes: (names: string[], force: boolean = true) => ipcRenderer.invoke('docker:volumes:remove-batch', names, force),
  pruneVolumes: () => ipcRenderer.invoke('docker:volumes:prune'),

  listNetworks: () => ipcRenderer.invoke('docker:networks:list'),
  createNetwork: (name: string, driver?: string) => ipcRenderer.invoke('docker:networks:create', name, driver),
  removeNetwork: (id: string) => ipcRenderer.invoke('docker:networks:remove', id),
  removeNetworks: (ids: string[]) => ipcRenderer.invoke('docker:networks:remove-batch', ids),
  pruneNetworks: () => ipcRenderer.invoke('docker:networks:prune'),

  getBuilds: () => ipcRenderer.invoke('docker:builds:list'),
  getBuildLogs: (ref: string, builderName?: string) => ipcRenderer.invoke('docker:builds:logs', ref, builderName),
  getBuildDetails: (ref: string, builderName?: string) => ipcRenderer.invoke('docker:builds:details', ref, builderName),
  startBuild: (payload: NewBuildPayload) => ipcRenderer.invoke('docker:builds:start', payload),
  cancelBuild: (buildId: string) => ipcRenderer.invoke('docker:builds:cancel', buildId),
  onBuildUpdate: (callback: (build: BuildItem) => void) => {
    const listener = (_: any, b: BuildItem) => callback(b);
    ipcRenderer.on('docker:build:update', listener);
    return () => ipcRenderer.removeListener('docker:build:update', listener);
  },
  selectDirectory: () => ipcRenderer.invoke('docker:builds:select-directory'),

  onDockerEvent: (callback: (event: any) => void) => {
    const listener = (_: any, ev: any) => callback(ev);
    ipcRenderer.on('docker:event', listener);
    return () => ipcRenderer.removeListener('docker:event', listener);
  },
  onSystemStats: (callback: (stats: SystemStats) => void) => {
    const listener = (_: any, s: SystemStats) => callback(s);
    ipcRenderer.on('docker:system:stats', listener);
    return () => ipcRenderer.removeListener('docker:system:stats', listener);
  },
  onContainersStatsUpdate: (callback: (statsMap: Record<string, ContainerStatsSummary>) => void) => {
    const listener = (_: any, data: any) => callback(data);
    ipcRenderer.on('docker:containers:stats:update', listener);
    return () => ipcRenderer.removeListener('docker:containers:stats:update', listener);
  },
  onPullProgress: (callback: (data: any) => void) => {
    const listener = (_: any, data: any) => callback(data);
    ipcRenderer.on('docker:pull:progress', listener);
    return () => ipcRenderer.removeListener('docker:pull:progress', listener);
  },
  openExternal: (url: string) => ipcRenderer.invoke('docker:open-external', url),

  startSystemTerminal: () => ipcRenderer.invoke('docker:system:terminal:start'),
  sendSystemTerminalInput: (sessionId: string, data: string) => ipcRenderer.send('docker:system:terminal:input', sessionId, data),
  resizeSystemTerminal: (sessionId: string, cols: number, rows: number) => ipcRenderer.send('docker:system:terminal:resize', sessionId, cols, rows),
  onSystemTerminalData: (sessionId: string, callback: (data: string) => void) => {
    const channel = `docker:system:terminal:data:${sessionId}`;
    const listener = (_: any, data: string) => callback(data);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
};

contextBridge.exposeInMainWorld('dockerApi', dockerApi);
