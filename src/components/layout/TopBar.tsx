import React from 'react';
import { Search, Hammer, Settings, Container } from 'lucide-react';
import { EngineInfo } from '../../types/docker';

interface TopBarProps {
  engineInfo: EngineInfo | null;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  activeBuildsCount: number;
  onOpenBuilds: () => void;
  onOpenSettings: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  engineInfo,
  searchQuery,
  onSearchChange,
  activeBuildsCount,
  onOpenBuilds,
  onOpenSettings,
}) => {
  return (
    <header className="h-12 bg-docker-bg border-b border-docker-border px-4 flex items-center justify-between select-none shrink-0 z-20">
      {/* Left: Brand */}
      <div className="flex items-center space-x-3">
        <div className="w-8 h-8 rounded bg-gradient-to-br from-sky-500 to-blue-600 flex items-center justify-center shadow-sm">
          <Container className="w-5 h-5 text-white" />
        </div>
        <div className="flex flex-col">
          <span className="font-semibold text-sm tracking-tight text-white flex items-center gap-1.5">
            GUIForContainers
          </span>
        </div>
      </div>

      {/* Middle: Global Search */}
      <div className="w-1/3 max-w-md relative">
        <Search className="w-4 h-4 text-docker-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search containers, images, volumes... (/)"
          className="w-full bg-docker-surface border border-docker-border rounded-md pl-9 pr-3 py-1.5 text-xs text-docker-text placeholder-docker-muted focus:outline-none focus:border-docker-blue focus:ring-1 focus:ring-docker-blue transition-all"
        />
        {searchQuery && (
          <button
            onClick={() => onSearchChange('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-docker-muted hover:text-white px-1"
          >
            Esc
          </button>
        )}
      </div>

      {/* Right: Engine Status, Builds, Settings */}
      <div className="flex items-center space-x-3">
        {/* Engine status indicator */}
        <button
          onClick={onOpenSettings}
          title={engineInfo?.connected ? `Connected: ${engineInfo.socketPath}` : 'Disconnected - click to configure socket'}
          className="flex items-center space-x-2 px-2.5 py-1 rounded bg-docker-surface hover:bg-docker-hover border border-docker-border text-xs transition"
        >
          <span className="relative flex h-2 w-2">
            {engineInfo?.connected && (
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
            )}
            <span
              className={`relative inline-flex rounded-full h-2 w-2 ${
                engineInfo?.connected ? 'bg-green-500' : 'bg-red-500'
              }`}
            ></span>
          </span>
          <span className="text-docker-muted text-[11px] font-mono">
            {engineInfo?.connected ? (
              <>
                <span className="text-docker-text font-medium">
                  {engineInfo.serverVersion || 'Engine'}
                </span>
                <span className="mx-1 text-docker-border">|</span>
                <span className="truncate max-w-[120px] inline-block align-bottom" title={engineInfo.socketPath}>
                  {engineInfo.socketPath.split('/').pop()}
                </span>
              </>
            ) : (
              <span className="text-red-400 font-medium">Daemon Offline</span>
            )}
          </span>
        </button>

        {/* Builds Button with badge */}
        <button
          onClick={onOpenBuilds}
          className={`flex items-center space-x-1.5 px-2.5 py-1 rounded border text-xs transition ${
            activeBuildsCount > 0
              ? 'bg-docker-blue/15 border-docker-blue text-docker-blue'
              : 'bg-docker-surface hover:bg-docker-hover border-docker-border text-docker-muted hover:text-docker-text'
          }`}
          title="Builds Monitor"
        >
          <Hammer className={`w-3.5 h-3.5 ${activeBuildsCount > 0 ? 'animate-bounce' : ''}`} />
          <span className="font-medium">Builds</span>
          {activeBuildsCount > 0 && (
            <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-docker-blue text-black">
              {activeBuildsCount}
            </span>
          )}
        </button>

        {/* Settings Button */}
        <button
          onClick={onOpenSettings}
          className="p-1.5 rounded bg-docker-surface hover:bg-docker-hover border border-docker-border text-docker-muted hover:text-docker-text transition"
          title="Settings"
        >
          <Settings className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};
