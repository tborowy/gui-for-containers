import React from 'react';
import { Box, Layers, HardDrive, Network, Hammer, Settings, Activity } from 'lucide-react';

export type NavView = 'resources' | 'containers' | 'images' | 'volumes' | 'networks' | 'builds';

interface SidebarProps {
  currentView: NavView;
  onSelectView: (view: NavView) => void;
  runningContainersCount: number;
  activeBuildsCount: number;
  onOpenSettings: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentView,
  onSelectView,
  runningContainersCount,
  activeBuildsCount,
  onOpenSettings,
}) => {
  const navItems = [
    {
      id: 'resources' as NavView,
      label: 'Resources',
      icon: Activity,
    },
    {
      id: 'containers' as NavView,
      label: 'Containers',
      icon: Box,
      badge: runningContainersCount > 0 ? runningContainersCount : null,
      badgeColor: 'bg-green-500/20 text-green-400 border-green-500/30',
    },
    {
      id: 'images' as NavView,
      label: 'Images',
      icon: Layers,
    },
    {
      id: 'volumes' as NavView,
      label: 'Volumes',
      icon: HardDrive,
    },
    {
      id: 'networks' as NavView,
      label: 'Networks',
      icon: Network,
    },
    {
      id: 'builds' as NavView,
      label: 'Builds',
      icon: Hammer,
      badge: activeBuildsCount > 0 ? activeBuildsCount : null,
      badgeColor: 'bg-docker-blue text-black font-bold animate-pulse',
    },
  ];

  return (
    <aside className="w-56 bg-docker-bg border-r border-docker-border flex flex-col justify-between shrink-0 select-none">
      <nav className="p-3 space-y-1">
        <div className="px-3 py-1.5 text-[11px] font-semibold text-docker-muted uppercase tracking-wider">
          Resources
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = currentView === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelectView(item.id)}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-md text-xs font-medium transition-all ${
                isActive
                  ? 'bg-docker-surface text-docker-blue border-l-2 border-docker-blue shadow-sm'
                  : 'text-docker-muted hover:text-docker-text hover:bg-docker-surface/60'
              }`}
            >
              <div className="flex items-center space-x-2.5">
                <Icon className={`w-4 h-4 ${isActive ? 'text-docker-blue' : 'text-docker-muted'}`} />
                <span>{item.label}</span>
              </div>
              {item.badge !== null && item.badge !== undefined && (
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full border border-transparent font-medium ${
                    item.badgeColor || 'bg-docker-hover text-docker-muted'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom item */}
      <div className="p-3 border-t border-docker-border/60">
        <button
          onClick={onOpenSettings}
          className="w-full flex items-center space-x-2.5 px-3 py-2 rounded-md text-xs font-medium text-docker-muted hover:text-docker-text hover:bg-docker-surface/60 transition"
        >
          <Settings className="w-4 h-4 text-docker-muted" />
          <span>Settings</span>
        </button>
      </div>
    </aside>
  );
};
