import React from 'react';
import { Cpu, HardDrive, Terminal, Layers } from 'lucide-react';
import { SystemStats } from '../../types/docker';
import { formatBytes } from '../../utils/format';

interface StatusBarProps {
  systemStats: SystemStats | null;
  socketPath: string;
  isTerminalOpen: boolean;
  onToggleTerminal: () => void;
  onOpenResources?: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  systemStats,
  socketPath,
  isTerminalOpen,
  onToggleTerminal,
  onOpenResources,
}) => {
  const cpuPercent = systemStats?.totalCpuPercent ?? 0;
  const memoryBytes = systemStats?.totalMemoryBytes ?? 0;
  const runningCount = systemStats?.runningContainersCount ?? 0;
  const totalCount = systemStats?.totalContainersCount ?? 0;

  return (
    <footer className="h-7 bg-docker-bg border-t border-docker-border px-3 flex items-center justify-between text-[11px] text-docker-muted select-none shrink-0 z-20">
      {/* Left: Aggregate container resource usage */}
      <div className="flex items-center space-x-4">
        <button
          type="button"
          onClick={onOpenResources}
          className="flex items-center space-x-4 hover:text-docker-text transition rounded px-1 -mx-1 hover:bg-docker-hover/60"
          title="Open Resources & Charts view"
        >
          {/* CPU */}
          <div className="flex items-center space-x-1.5">
            <Cpu className="w-3.5 h-3.5 text-docker-blue" />
            <span>
              CPU: <span className="text-docker-text font-mono font-medium">{cpuPercent.toFixed(1)}%</span>
            </span>
          </div>

          {/* RAM */}
          <div className="flex items-center space-x-1.5">
            <HardDrive className="w-3.5 h-3.5 text-purple-400" />
            <span>
              RAM: <span className="text-docker-text font-mono font-medium">{formatBytes(memoryBytes)}</span>
            </span>
          </div>
        </button>

        {/* Containers count */}
        <div className="flex items-center space-x-1.5 border-l border-docker-border pl-4">
          <Layers className="w-3.5 h-3.5 text-green-400" />
          <span>
            Containers: <span className="text-docker-text font-mono font-medium">{runningCount}</span> running ({totalCount} total)
          </span>
        </div>
      </div>

      {/* Right: Socket and Terminal Drawer Toggle */}
      <div className="flex items-center space-x-3">
        <span className="text-[10px] text-docker-muted font-mono truncate max-w-[200px]" title={socketPath}>
          {socketPath}
        </span>

        <button
          onClick={onToggleTerminal}
          className={`flex items-center space-x-1 px-2 py-0.5 rounded border transition ${
            isTerminalOpen
              ? 'bg-docker-blue/20 text-docker-blue border-docker-blue/40'
              : 'bg-docker-surface hover:bg-docker-hover text-docker-muted hover:text-docker-text border-docker-border'
          }`}
          title="Toggle System Terminal Drawer"
        >
          <Terminal className="w-3 h-3" />
          <span className="font-medium text-[10px]">Terminal</span>
        </button>
      </div>
    </footer>
  );
};
