import React, { useState, useEffect, useCallback } from 'react';
import { TopBar } from './components/layout/TopBar';
import { Sidebar, NavView } from './components/layout/Sidebar';
import { StatusBar } from './components/layout/StatusBar';
import { ContainersView } from './components/containers/ContainersView';
import { ImagesView } from './components/images/ImagesView';
import { VolumesView } from './components/volumes/VolumesView';
import { NetworksView } from './components/networks/NetworksView';
import { BuildsView } from './components/builds/BuildsView';
import { SettingsModal } from './components/settings/SettingsModal';
import { SystemTerminalDrawer } from './components/terminal/SystemTerminalDrawer';
import {
  EngineInfo,
  DockerConnectionConfig,
  SystemStats,
  ContainerItem,
  ImageItem,
  VolumeItem,
  NetworkItem,
  BuildItem,
  RunImageOptions,
  NewBuildPayload,
} from './types/docker';

export const App: React.FC = () => {
  const [currentView, setCurrentView] = useState<NavView>('containers');
  const [searchQuery, setSearchQuery] = useState('');
  const [engineInfo, setEngineInfo] = useState<EngineInfo | null>(null);
  const [systemStats, setSystemStats] = useState<SystemStats | null>(null);

  const [containers, setContainers] = useState<ContainerItem[]>([]);
  const [images, setImages] = useState<ImageItem[]>([]);
  const [volumes, setVolumes] = useState<VolumeItem[]>([]);
  const [networks, setNetworks] = useState<NetworkItem[]>([]);
  const [builds, setBuilds] = useState<BuildItem[]>([]);

  const [isTerminalOpen, setIsTerminalOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  // Load engine info
  const refreshEngineInfo = useCallback(async () => {
    try {
      const info = await window.dockerApi.getEngineInfo();
      setEngineInfo(info);
    } catch (err) {
      console.error('Failed to get engine info:', err);
    }
  }, []);

  // Fetch containers
  const refreshContainers = useCallback(async () => {
    try {
      const list = await window.dockerApi.listContainers();
      setContainers(list);
    } catch (err) {
      console.error('Failed to fetch containers:', err);
    }
  }, []);

  // Fetch images
  const refreshImages = useCallback(async () => {
    try {
      const list = await window.dockerApi.listImages();
      setImages(list);
    } catch (err) {
      console.error('Failed to fetch images:', err);
    }
  }, []);

  // Fetch volumes
  const refreshVolumes = useCallback(async () => {
    try {
      const list = await window.dockerApi.listVolumes();
      setVolumes(list);
    } catch (err) {
      console.error('Failed to fetch volumes:', err);
    }
  }, []);

  // Fetch networks
  const refreshNetworks = useCallback(async () => {
    try {
      const list = await window.dockerApi.listNetworks();
      setNetworks(list);
    } catch (err) {
      console.error('Failed to fetch networks:', err);
    }
  }, []);

  // Fetch builds
  const refreshBuilds = useCallback(async () => {
    try {
      const list = await window.dockerApi.getBuilds();
      setBuilds(list);
    } catch (err) {
      console.error('Failed to fetch builds:', err);
    }
  }, []);

  // Refresh all state
  const refreshAll = useCallback(() => {
    refreshEngineInfo();
    refreshContainers();
    refreshImages();
    refreshVolumes();
    refreshNetworks();
    refreshBuilds();
  }, [
    refreshEngineInfo,
    refreshContainers,
    refreshImages,
    refreshVolumes,
    refreshNetworks,
    refreshBuilds,
  ]);

  // Initial load & event subscriptions
  useEffect(() => {
    refreshAll();

    // Real-time Docker daemon events (replaces polling!)
    const cleanupEvents = window.dockerApi.onDockerEvent((event) => {
      // Immediate selective refresh on engine events
      if (event.Type === 'container') {
        refreshContainers();
      } else if (event.Type === 'image') {
        refreshImages();
        refreshBuilds();
      } else if (event.Type === 'volume') {
        refreshVolumes();
      } else if (event.Type === 'network') {
        refreshNetworks();
      }
    });

    // Real-time aggregate stats
    const cleanupStats = window.dockerApi.onSystemStats((stats) => {
      setSystemStats(stats);
    });

    // Real-time per-container stats update
    const cleanupContainerStats = window.dockerApi.onContainersStatsUpdate((statsMap) => {
      setContainers((prev) =>
        prev.map((c) => {
          const s = statsMap[c.id];
          if (s) {
            return {
              ...c,
              cpuPercent: s.cpuPercent,
              memoryUsage: s.memoryUsage,
              memoryLimit: s.memoryLimit,
            };
          }
          return c;
        })
      );
    });

    // Real-time build progress updates
    const cleanupBuilds = window.dockerApi.onBuildUpdate((updatedBuild) => {
      setBuilds((prev) => {
        const index = prev.findIndex((b) => b.id === updatedBuild.id);
        if (index >= 0) {
          const next = [...prev];
          next[index] = updatedBuild;
          return next;
        } else {
          return [updatedBuild, ...prev];
        }
      });
    });

    return () => {
      cleanupEvents();
      cleanupStats();
      cleanupContainerStats();
      cleanupBuilds();
    };
  }, [refreshAll, refreshContainers, refreshImages, refreshVolumes, refreshNetworks, refreshBuilds]);

  // Refresh builds when opening the Builds view
  useEffect(() => {
    if (currentView === 'builds') {
      refreshBuilds();
    }
  }, [currentView, refreshBuilds]);

  // Container Actions
  const handleContainerAction = async (action: 'start' | 'stop' | 'restart' | 'remove', id: string) => {
    switch (action) {
      case 'start':
        await window.dockerApi.startContainer(id);
        break;
      case 'stop':
        await window.dockerApi.stopContainer(id);
        break;
      case 'restart':
        await window.dockerApi.restartContainer(id);
        break;
      case 'remove':
        await window.dockerApi.removeContainer(id, true);
        break;
    }
    refreshContainers();
  };

  // Image Actions
  const handleRunImage = async (options: RunImageOptions) => {
    await window.dockerApi.runImage(options);
    refreshContainers();
    setCurrentView('containers');
  };

  const handleRemoveImage = async (id: string) => {
    await window.dockerApi.removeImage(id, true);
    refreshImages();
  };

  const handlePruneImages = async () => {
    const res = await window.dockerApi.pruneImages();
    alert(`Prune complete! Reclaimed: ${(res.spaceReclaimed / (1024 * 1024)).toFixed(1)} MB`);
    refreshImages();
  };

  const handlePullImage = async (name: string) => {
    await window.dockerApi.pullImage(name);
    refreshImages();
  };

  // Volume Actions
  const handleCreateVolume = async (name: string, driver?: string) => {
    await window.dockerApi.createVolume(name, driver);
    refreshVolumes();
  };

  const handleRemoveVolume = async (name: string) => {
    await window.dockerApi.removeVolume(name, true);
    refreshVolumes();
  };

  const handlePruneVolumes = async () => {
    const res = await window.dockerApi.pruneVolumes();
    alert(`Prune complete! Reclaimed: ${(res.spaceReclaimed / (1024 * 1024)).toFixed(1)} MB`);
    refreshVolumes();
  };

  // Network Actions
  const handleCreateNetwork = async (name: string, driver?: string) => {
    await window.dockerApi.createNetwork(name, driver);
    refreshNetworks();
  };

  const handleRemoveNetwork = async (id: string) => {
    await window.dockerApi.removeNetwork(id);
    refreshNetworks();
  };

  const handlePruneNetworks = async () => {
    const res = await window.dockerApi.pruneNetworks();
    alert(`Pruned ${res.deleted.length} unused network(s).`);
    refreshNetworks();
  };

  // Build Actions
  const handleStartBuild = async (payload: NewBuildPayload): Promise<string> => {
    const res = await window.dockerApi.startBuild(payload);
    refreshBuilds();
    return res.buildId;
  };

  // Settings Action
  const handleUpdateConnection = async (config: DockerConnectionConfig | string): Promise<EngineInfo> => {
    const res = await window.dockerApi.setConnection(config);
    setEngineInfo(res);
    refreshAll();
    return res;
  };

  const runningContainersCount = containers.filter((c) => c.state === 'running').length;
  const activeBuildsCount = builds.filter((b) => b.status === 'building').length;

  return (
    <div className="h-screen w-screen flex flex-col bg-docker-bg text-docker-text overflow-hidden select-none">
      {/* Top Bar */}
      <TopBar
        engineInfo={engineInfo}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        activeBuildsCount={activeBuildsCount}
        onOpenBuilds={() => setCurrentView('builds')}
        onOpenSettings={() => setIsSettingsOpen(true)}
      />

      {/* Main Body */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Sidebar */}
        <Sidebar
          currentView={currentView}
          onSelectView={setCurrentView}
          runningContainersCount={runningContainersCount}
          activeBuildsCount={activeBuildsCount}
          onOpenSettings={() => setIsSettingsOpen(true)}
        />

        {/* Center View Area */}
        <main className="flex-1 h-full overflow-hidden relative">
          {currentView === 'containers' && (
            <ContainersView
              containers={containers}
              searchQuery={searchQuery}
              onRefresh={refreshContainers}
              onAction={handleContainerAction}
            />
          )}

          {currentView === 'images' && (
            <ImagesView
              images={images}
              searchQuery={searchQuery}
              onRefresh={refreshImages}
              onRunImage={handleRunImage}
              onRemoveImage={handleRemoveImage}
              onPruneImages={handlePruneImages}
              onPullImage={handlePullImage}
            />
          )}

          {currentView === 'volumes' && (
            <VolumesView
              volumes={volumes}
              searchQuery={searchQuery}
              onRefresh={refreshVolumes}
              onCreateVolume={handleCreateVolume}
              onRemoveVolume={handleRemoveVolume}
              onPruneVolumes={handlePruneVolumes}
            />
          )}

          {currentView === 'networks' && (
            <NetworksView
              networks={networks}
              searchQuery={searchQuery}
              onRefresh={refreshNetworks}
              onCreateNetwork={handleCreateNetwork}
              onRemoveNetwork={handleRemoveNetwork}
              onPruneNetworks={handlePruneNetworks}
            />
          )}

          {currentView === 'builds' && (
            <BuildsView
              builds={builds}
              onRefresh={refreshBuilds}
              onStartBuild={handleStartBuild}
            />
          )}
        </main>
      </div>

      {/* System Terminal Drawer */}
      <SystemTerminalDrawer
        isOpen={isTerminalOpen}
        onClose={() => setIsTerminalOpen(false)}
      />

      {/* Bottom Status Bar */}
      <StatusBar
        systemStats={systemStats}
        socketPath={engineInfo?.socketPath || '/var/run/docker.sock'}
        isTerminalOpen={isTerminalOpen}
        onToggleTerminal={() => setIsTerminalOpen(!isTerminalOpen)}
      />

      {/* Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        engineInfo={engineInfo}
        onUpdateConnection={handleUpdateConnection}
        onUpdateSocketPath={handleUpdateConnection}
      />
    </div>
  );
};
export default App;
