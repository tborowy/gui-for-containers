import React, { useState } from 'react';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from 'recharts';
import { HardDrive, RefreshCw, Sparkles, Layers, Box, Hammer, Loader2 } from 'lucide-react';
import { SystemDiskUsage } from '../../types/docker';
import { formatBytes } from '../../utils/format';

interface DiskUsageCardProps {
  diskUsage: SystemDiskUsage | null;
  loading: boolean;
  onRefresh: () => void;
  onOpenReclaimModal: () => void;
  onQuickPrune: (category: 'images' | 'containers' | 'volumes' | 'buildCache') => Promise<void>;
}

const COLORS = {
  images: '#a855f7',
  containers: '#0db7ed',
  volumes: '#f59e0b',
  buildCache: '#10b981',
};

export const DiskUsageCard: React.FC<DiskUsageCardProps> = ({
  diskUsage,
  loading,
  onRefresh,
  onOpenReclaimModal,
  onQuickPrune,
}) => {
  const [pruningKey, setPruningKey] = useState<string | null>(null);

  const categories = [
    {
      key: 'images' as const,
      label: 'Images',
      icon: Layers,
      color: COLORS.images,
      data: diskUsage?.images,
    },
    {
      key: 'containers' as const,
      label: 'Containers',
      icon: Box,
      color: COLORS.containers,
      data: diskUsage?.containers,
    },
    {
      key: 'volumes' as const,
      label: 'Volumes',
      icon: HardDrive,
      color: COLORS.volumes,
      data: diskUsage?.volumes,
    },
    {
      key: 'buildCache' as const,
      label: 'Build Cache',
      icon: Hammer,
      color: COLORS.buildCache,
      data: diskUsage?.buildCache,
    },
  ];

  const totalSize = diskUsage?.totalSize || 0;
  const totalReclaimable = diskUsage?.totalReclaimable || 0;
  const pieData = categories
    .map((c) => ({ name: c.label, value: c.data?.size || 0, color: c.color }))
    .filter((d) => d.value > 0);

  const handleQuick = async (key: 'images' | 'containers' | 'volumes' | 'buildCache', label: string) => {
    if (pruningKey) return;
    if (!window.confirm(`Clean up unused ${label.toLowerCase()}?`)) return;
    setPruningKey(key);
    try {
      await onQuickPrune(key);
    } catch (err: any) {
      alert(`Failed to clean ${label.toLowerCase()}: ${err?.message || 'Unknown error'}`);
    } finally {
      setPruningKey(null);
    }
  };

  return (
    <div className="bg-docker-card border border-docker-border rounded-lg p-4 flex flex-col">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div>
          <h3 className="text-xs font-semibold text-docker-text flex items-center gap-2">
            <HardDrive className="w-3.5 h-3.5 text-docker-blue" />
            <span>Disk Usage & Reclaimable Space</span>
          </h3>
          <p className="text-[10px] text-docker-muted mt-0.5">
            Breakdown of Docker storage (`docker system df`)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onOpenReclaimModal}
            disabled={loading || !diskUsage}
            className="px-2.5 py-1 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-[11px] font-medium flex items-center gap-1.5 transition disabled:opacity-50"
          >
            <Sparkles className="w-3 h-3" />
            <span>Reclaim Space</span>
          </button>
          <button
            onClick={onRefresh}
            disabled={loading}
            className="p-1.5 rounded bg-docker-surface hover:bg-docker-hover border border-docker-border text-docker-muted hover:text-docker-text transition disabled:opacity-50"
            title="Recalculate disk usage"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Segmented bar */}
      <div className="h-2.5 w-full bg-docker-bg rounded-full overflow-hidden flex border border-docker-border/60 mb-4">
        {totalSize > 0 ? (
          categories.map((c) => {
            const pct = ((c.data?.size || 0) / totalSize) * 100;
            if (pct <= 0) return null;
            return (
              <div
                key={c.key}
                style={{ width: `${pct}%`, backgroundColor: c.color }}
                title={`${c.label}: ${formatBytes(c.data?.size || 0)} (${pct.toFixed(1)}%)`}
                className="h-full transition-all duration-300"
              />
            );
          })
        ) : (
          <div className="h-full w-full bg-docker-hover/40" />
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        {/* Donut chart */}
        <div className="lg:col-span-4 h-44 relative flex items-center justify-center">
          {pieData.length === 0 ? (
            <div className="w-32 h-32 rounded-full border-[10px] border-docker-hover/50 flex flex-col items-center justify-center text-center">
              <span className="text-xs font-mono font-bold text-docker-text">
                {loading ? '...' : '0 B'}
              </span>
              <span className="text-[10px] text-docker-muted">Total</span>
            </div>
          ) : (
            <>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={pieData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={48}
                    outerRadius={68}
                    paddingAngle={2}
                    stroke="none"
                    isAnimationActive={false}
                  >
                    {pieData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const item = payload[0];
                      return (
                        <div className="bg-[#13171d]/95 border border-docker-border rounded px-2 py-1 text-[11px] shadow-lg">
                          <span className="text-docker-text font-medium">{item.name}: </span>
                          <span className="font-mono text-white font-semibold">
                            {formatBytes(Number(item.value || 0))}
                          </span>
                        </div>
                      );
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="text-sm font-mono font-bold text-docker-text">{formatBytes(totalSize)}</span>
                <span className="text-[10px] text-amber-400 font-mono">
                  {formatBytes(totalReclaimable)} freeable
                </span>
              </div>
            </>
          )}
        </div>

        {/* Breakdown table */}
        <div className="lg:col-span-8 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-docker-border text-[10px] uppercase tracking-wider text-docker-muted">
                <th className="py-1.5 font-semibold">Type</th>
                <th className="py-1.5 font-semibold text-right">Total / Active</th>
                <th className="py-1.5 font-semibold text-right">Size</th>
                <th className="py-1.5 font-semibold text-right">Reclaimable</th>
                <th className="py-1.5 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-docker-border/50">
              {categories.map((c) => {
                const Icon = c.icon;
                const d = c.data;
                const unused = Math.max(0, (d?.count || 0) - (d?.active || 0));
                const canClean = (d?.reclaimable || 0) > 0 || unused > 0;
                const pct = d && d.size > 0 ? Math.round((d.reclaimable / d.size) * 100) : 0;
                return (
                  <tr key={c.key} className="hover:bg-docker-hover/25 transition">
                    <td className="py-2">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: c.color }} />
                        <Icon className="w-3.5 h-3.5 text-docker-muted" />
                        <span className="font-medium text-docker-text">{c.label}</span>
                      </div>
                    </td>
                    <td className="py-2 text-right font-mono text-docker-muted">
                      {d ? `${d.count} (${d.active} active)` : '--'}
                    </td>
                    <td className="py-2 text-right font-mono font-semibold text-docker-text">
                      {d ? formatBytes(d.size) : '--'}
                    </td>
                    <td className="py-2 text-right font-mono">
                      {d ? (
                        <span className={d.reclaimable > 0 ? 'text-amber-400 font-semibold' : 'text-docker-muted'}>
                          {formatBytes(d.reclaimable)}
                          {d.reclaimable > 0 && d.size > 0 ? ` (${pct}%)` : ''}
                        </span>
                      ) : (
                        '--'
                      )}
                    </td>
                    <td className="py-2 text-right">
                      <button
                        onClick={() => handleQuick(c.key, c.label)}
                        disabled={!canClean || pruningKey !== null || loading}
                        className={`px-2 py-0.5 rounded text-[10px] font-medium border transition ${
                          canClean
                            ? 'bg-docker-surface hover:bg-amber-500/20 border-docker-border hover:border-amber-500/40 text-docker-text hover:text-amber-300'
                            : 'bg-transparent border-transparent text-zinc-600 cursor-not-allowed'
                        }`}
                      >
                        {pruningKey === c.key ? (
                          <Loader2 className="w-3 h-3 animate-spin inline" />
                        ) : canClean ? (
                          'Clean'
                        ) : (
                          'Clean'
                        )}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
