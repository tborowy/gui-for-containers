import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Activity,
  Cpu,
  MemoryStick,
  Network,
  HardDrive,
  Pause,
  Play,
  Box,
} from 'lucide-react';
import {
  ContainerItem,
  EngineInfo,
  StatsHistoryPoint,
  StatsTimeRange,
  SystemDiskUsage,
  SystemPruneOptions,
  SystemPruneResult,
  SystemStats,
} from '../../types/docker';
import { formatBytes, formatBytesPerSec } from '../../utils/format';
import { MetricAreaChart } from './MetricAreaChart';
import { DiskUsageCard } from './DiskUsageCard';
import { ReclaimSpaceModal } from './ReclaimSpaceModal';
import { SortableTh, SortOrder, getSortedCellClass } from '../common/SortableHeader';

interface ResourcesViewProps {
  engineInfo: EngineInfo | null;
  systemStats: SystemStats | null;
  containers: ContainerItem[];
  diskUsage: SystemDiskUsage | null;
  diskUsageLoading: boolean;
  onRefreshDiskUsage: () => void;
  onPruneSystem: (options: SystemPruneOptions) => Promise<SystemPruneResult>;
  onSelectContainer?: (container: ContainerItem) => void;
}

const TIME_RANGES: Array<{ id: StatsTimeRange; label: string }> = [
  { id: '1m', label: '1m' },
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '1h', label: '1h' },
];

export const ResourcesView: React.FC<ResourcesViewProps> = ({
  engineInfo,
  systemStats,
  containers,
  diskUsage,
  diskUsageLoading,
  onRefreshDiskUsage,
  onPruneSystem,
  onSelectContainer,
}) => {
  const [timeRange, setTimeRange] = useState<StatsTimeRange>('15m');
  const [selectedContainerId, setSelectedContainerId] = useState<string>('all');
  const [isPaused, setIsPaused] = useState(false);
  const [history, setHistory] = useState<StatsHistoryPoint[]>([]);
  const [sortBy, setSortBy] = useState<'name' | 'cpu' | 'memory' | 'net' | 'block' | 'pids'>('cpu');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');
  const [showReclaimModal, setShowReclaimModal] = useState(false);

  const handleSort = (col: 'name' | 'cpu' | 'memory' | 'net' | 'block' | 'pids') => {
    if (sortBy === col) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortOrder(col === 'name' ? 'asc' : 'desc');
    }
  };

  const runningContainers = useMemo(
    () => containers.filter((c) => c.state === 'running').sort((a, b) => a.name.localeCompare(b.name)),
    [containers]
  );

  // If selected container stopped/removed, fall back to 'all'
  useEffect(() => {
    if (selectedContainerId !== 'all' && !runningContainers.some((c) => c.id === selectedContainerId)) {
      setSelectedContainerId('all');
    }
  }, [runningContainers, selectedContainerId]);

  const fetchHistory = useCallback(async () => {
    try {
      const targetId = selectedContainerId === 'all' ? null : selectedContainerId;
      const points = await window.dockerApi.getStatsHistory(targetId, timeRange);
      setHistory(points);
    } catch (err) {
      console.error('Failed to fetch stats history:', err);
    }
  }, [selectedContainerId, timeRange]);

  // Initial fetch & on filter change
  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  // Poll history on every systemStats tick unless paused
  useEffect(() => {
    if (isPaused || !systemStats) return;
    fetchHistory();
  }, [systemStats?.timestamp, isPaused, fetchHistory]);

  // Ensure disk usage is loaded when opening ResourcesView
  useEffect(() => {
    if (!diskUsage && !diskUsageLoading) {
      onRefreshDiskUsage();
    }
  }, []);

  const selectedContainer = useMemo(
    () => (selectedContainerId === 'all' ? null : containers.find((c) => c.id === selectedContainerId) || null),
    [selectedContainerId, containers]
  );

  const latest = history[history.length - 1];
  const currentCpu = selectedContainer
    ? selectedContainer.cpuPercent ?? latest?.cpuPercent ?? 0
    : systemStats?.totalCpuPercent ?? latest?.cpuPercent ?? 0;
  const currentMem = selectedContainer
    ? selectedContainer.memoryUsage ?? latest?.memoryBytes ?? 0
    : systemStats?.totalMemoryBytes ?? latest?.memoryBytes ?? 0;
  const memLimit = selectedContainer
    ? selectedContainer.memoryLimit || engineInfo?.memTotal || 0
    : engineInfo?.memTotal || 0;
  const memPct = memLimit > 0 ? Math.min(100, (currentMem / memLimit) * 100) : 0;

  const currentNetRx = selectedContainer
    ? selectedContainer.netRxRate ?? latest?.netRxRate ?? 0
    : systemStats?.netRxRate ?? latest?.netRxRate ?? 0;
  const currentNetTx = selectedContainer
    ? selectedContainer.netTxRate ?? latest?.netTxRate ?? 0
    : systemStats?.netTxRate ?? latest?.netTxRate ?? 0;
  const totalNetIn = selectedContainer
    ? selectedContainer.netInput ?? latest?.netInput ?? 0
    : systemStats?.totalNetInput ?? latest?.netInput ?? 0;
  const totalNetOut = selectedContainer
    ? selectedContainer.netOutput ?? latest?.netOutput ?? 0
    : systemStats?.totalNetOutput ?? latest?.netOutput ?? 0;

  const currentBlkR = selectedContainer
    ? selectedContainer.blockReadRate ?? latest?.blockReadRate ?? 0
    : systemStats?.blockReadRate ?? latest?.blockReadRate ?? 0;
  const currentBlkW = selectedContainer
    ? selectedContainer.blockWriteRate ?? latest?.blockWriteRate ?? 0
    : systemStats?.blockWriteRate ?? latest?.blockWriteRate ?? 0;
  const totalBlkIn = selectedContainer
    ? selectedContainer.blockInput ?? latest?.blockInput ?? 0
    : systemStats?.totalBlockInput ?? latest?.blockInput ?? 0;
  const totalBlkOut = selectedContainer
    ? selectedContainer.blockOutput ?? latest?.blockOutput ?? 0
    : systemStats?.totalBlockOutput ?? latest?.blockOutput ?? 0;

  const showSeconds = timeRange === '1m' || timeRange === '5m';
  const maxCpu = useMemo(() => {
    const peak = history.reduce((m, p) => Math.max(m, p.cpuPercent), 0);
    return Math.max(20, Math.ceil(peak * 1.25));
  }, [history]);

  const topConsumers = useMemo(() => {
    return [...runningContainers]
      .sort((a, b) => {
        let cmp = 0;
        if (sortBy === 'name') {
          cmp = a.name.localeCompare(b.name);
        } else if (sortBy === 'cpu') {
          cmp = (a.cpuPercent || 0) - (b.cpuPercent || 0);
        } else if (sortBy === 'memory') {
          cmp = (a.memoryUsage || 0) - (b.memoryUsage || 0);
        } else if (sortBy === 'net') {
          cmp = (a.netRxRate || 0) + (a.netTxRate || 0) - ((b.netRxRate || 0) + (b.netTxRate || 0));
        } else if (sortBy === 'block') {
          cmp = (a.blockReadRate || 0) + (a.blockWriteRate || 0) - ((b.blockReadRate || 0) + (b.blockWriteRate || 0));
        } else if (sortBy === 'pids') {
          cmp = (a.pids || 0) - (b.pids || 0);
        }
        return sortOrder === 'asc' ? cmp : -cmp;
      })
      .slice(0, 10);
  }, [runningContainers, sortBy, sortOrder]);

  const handleQuickPrune = async (category: 'images' | 'containers' | 'volumes' | 'buildCache') => {
    const res = await onPruneSystem({ [category]: true });
    alert(`Cleanup complete! Reclaimed: ${formatBytes(res.totalReclaimed)}`);
  };

  return (
    <div className="h-full flex flex-col bg-docker-surface overflow-hidden">
      {/* Header */}
      <div className="h-12 bg-docker-bg border-b border-docker-border px-5 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <h1 className="text-sm font-bold text-docker-text flex items-center gap-2 shrink-0">
            <Activity className="w-4 h-4 text-docker-blue" />
            <span>Resources</span>
          </h1>

          <div className="h-4 w-[1px] bg-docker-border shrink-0" />

          {/* Scope selector */}
          <select
            value={selectedContainerId}
            onChange={(e) => setSelectedContainerId(e.target.value)}
            className="bg-docker-surface border border-docker-border rounded-md px-2.5 py-1 text-xs text-docker-text focus:outline-none focus:border-docker-blue max-w-[240px]"
          >
            <option value="all">All running containers ({runningContainers.length})</option>
            {runningContainers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.shortId})
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Time range switcher */}
          <div className="flex items-center bg-docker-surface p-0.5 rounded-md border border-docker-border text-xs">
            {TIME_RANGES.map((r) => (
              <button
                key={r.id}
                onClick={() => setTimeRange(r.id)}
                className={`px-2 py-0.5 rounded font-mono text-[11px] transition ${
                  timeRange === r.id
                    ? 'bg-docker-card text-docker-blue font-semibold shadow-sm'
                    : 'text-docker-muted hover:text-docker-text'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          {/* Pause / Resume */}
          <button
            onClick={() => setIsPaused((p) => !p)}
            className={`px-2.5 py-1 rounded border text-xs flex items-center gap-1.5 transition ${
              isPaused
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                : 'bg-docker-surface hover:bg-docker-hover border-docker-border text-docker-muted hover:text-docker-text'
            }`}
            title={isPaused ? 'Resume live updates' : 'Pause live updates'}
          >
            {isPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
            <span>{isPaused ? 'Paused' : 'Live'}</span>
          </button>
        </div>
      </div>

      {/* Main Scrollable Area */}
      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {/* KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {/* CPU */}
          <div className="bg-docker-card border border-docker-border rounded-lg p-4">
            <div className="flex items-center justify-between text-xs text-docker-muted">
              <span className="font-medium">CPU Usage</span>
              <Cpu className="w-4 h-4 text-docker-blue" />
            </div>
            <div className="text-2xl font-bold font-mono text-docker-text mt-1.5">
              {currentCpu.toFixed(1)}%
            </div>
            <div className="text-[11px] text-docker-muted mt-1.5 flex items-center justify-between">
              <span>{engineInfo?.ncpu ? `${engineInfo.ncpu} cores available` : 'Host CPU'}</span>
              <span className="font-mono text-docker-blue">
                {selectedContainer
                  ? `PIDs: ${selectedContainer.pids ?? 0}`
                  : `PIDs: ${systemStats?.totalPids ?? 0}`}
              </span>
            </div>
          </div>

          {/* Memory */}
          <div className="bg-docker-card border border-docker-border rounded-lg p-4">
            <div className="flex items-center justify-between text-xs text-docker-muted">
              <span className="font-medium">Memory Usage</span>
              <MemoryStick className="w-4 h-4 text-purple-400" />
            </div>
            <div className="text-2xl font-bold font-mono text-docker-text mt-1.5">
              {formatBytes(currentMem)}
            </div>
            <div className="mt-2">
              <div className="h-1.5 w-full bg-docker-bg rounded-full overflow-hidden border border-docker-border/60">
                <div
                  className="h-full bg-purple-400 transition-all duration-300"
                  style={{ width: `${memPct}%` }}
                />
              </div>
              <div className="text-[11px] text-docker-muted mt-1 flex items-center justify-between font-mono">
                <span>{memLimit > 0 ? `/ ${formatBytes(memLimit)}` : 'No limit'}</span>
                <span className="text-purple-400">{memPct.toFixed(1)}%</span>
              </div>
            </div>
          </div>

          {/* Network I/O */}
          <div className="bg-docker-card border border-docker-border rounded-lg p-4">
            <div className="flex items-center justify-between text-xs text-docker-muted">
              <span className="font-medium">Network I/O</span>
              <Network className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-3">
              <span className="text-lg font-bold font-mono text-emerald-400">
                ↓ {formatBytesPerSec(currentNetRx)}
              </span>
              <span className="text-sm font-semibold font-mono text-sky-400">
                ↑ {formatBytesPerSec(currentNetTx)}
              </span>
            </div>
            <div className="text-[11px] text-docker-muted font-mono mt-2 truncate">
              Total: {formatBytes(totalNetIn)} / {formatBytes(totalNetOut)}
            </div>
          </div>

          {/* Disk I/O */}
          <div className="bg-docker-card border border-docker-border rounded-lg p-4">
            <div className="flex items-center justify-between text-xs text-docker-muted">
              <span className="font-medium">Disk / Block I/O</span>
              <HardDrive className="w-4 h-4 text-amber-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-3">
              <span className="text-lg font-bold font-mono text-amber-400">
                R {formatBytesPerSec(currentBlkR)}
              </span>
              <span className="text-sm font-semibold font-mono text-rose-400">
                W {formatBytesPerSec(currentBlkW)}
              </span>
            </div>
            <div className="text-[11px] text-docker-muted font-mono mt-2 truncate">
              Total: {formatBytes(totalBlkIn)} / {formatBytes(totalBlkOut)}
            </div>
          </div>
        </div>

        {/* 2x2 Time-series Charts */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <MetricAreaChart
            title="CPU Usage"
            subtitle={selectedContainer ? selectedContainer.name : 'Aggregate across running containers'}
            headerRight={
              <span className="text-xs font-mono font-semibold text-docker-blue">
                {currentCpu.toFixed(1)}%
              </span>
            }
            data={history}
            series={[{ key: 'cpuPercent', label: 'CPU', color: '#0db7ed' }]}
            valueFormatter={(v) => `${v.toFixed(1)}%`}
            yAxisFormatter={(v) => `${Math.round(v)}%`}
            yDomain={[0, maxCpu]}
            showSeconds={showSeconds}
          />

          <MetricAreaChart
            title="Memory Usage"
            subtitle={memLimit > 0 ? `Limit: ${formatBytes(memLimit)}` : 'Working set (excluding cache)'}
            headerRight={
              <span className="text-xs font-mono font-semibold text-purple-400">
                {formatBytes(currentMem)}
              </span>
            }
            data={history}
            series={[{ key: 'memoryBytes', label: 'Memory', color: '#c084fc' }]}
            valueFormatter={(v) => formatBytes(v)}
            yAxisFormatter={(v) => formatBytes(v, 0)}
            referenceLine={
              memLimit > 0 && currentMem > memLimit * 0.5
                ? { value: memLimit, label: 'Limit', color: '#a855f7' }
                : undefined
            }
            showSeconds={showSeconds}
          />

          <MetricAreaChart
            title="Network I/O"
            subtitle="Throughput (bytes/sec)"
            headerRight={
              <div className="text-[11px] font-mono space-x-2">
                <span className="text-emerald-400">↓ {formatBytesPerSec(currentNetRx)}</span>
                <span className="text-sky-400">↑ {formatBytesPerSec(currentNetTx)}</span>
              </div>
            }
            data={history}
            series={[
              { key: 'netRxRate', label: 'Download (RX)', color: '#10b981' },
              { key: 'netTxRate', label: 'Upload (TX)', color: '#38bdf8' },
            ]}
            valueFormatter={(v) => formatBytesPerSec(v)}
            yAxisFormatter={(v) => formatBytesPerSec(v, 0)}
            showSeconds={showSeconds}
          />

          <MetricAreaChart
            title="Disk / Block I/O"
            subtitle="Read & write rate (bytes/sec)"
            headerRight={
              <div className="text-[11px] font-mono space-x-2">
                <span className="text-amber-400">R {formatBytesPerSec(currentBlkR)}</span>
                <span className="text-rose-400">W {formatBytesPerSec(currentBlkW)}</span>
              </div>
            }
            data={history}
            series={[
              { key: 'blockReadRate', label: 'Read', color: '#f59e0b' },
              { key: 'blockWriteRate', label: 'Write', color: '#fb7185' },
            ]}
            valueFormatter={(v) => formatBytesPerSec(v)}
            yAxisFormatter={(v) => formatBytesPerSec(v, 0)}
            showSeconds={showSeconds}
          />
        </div>

        {/* Disk Usage Breakdown */}
        <DiskUsageCard
          diskUsage={diskUsage}
          loading={diskUsageLoading}
          onRefresh={onRefreshDiskUsage}
          onOpenReclaimModal={() => setShowReclaimModal(true)}
          onQuickPrune={handleQuickPrune}
        />

        {/* Top Consumers */}
        <div className="bg-docker-card border border-docker-border rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-semibold text-docker-text flex items-center gap-2">
              <Box className="w-3.5 h-3.5 text-docker-blue" />
              <span>Top Consumers</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-docker-hover text-docker-muted font-normal">
                {runningContainers.length} running
              </span>
            </h3>
            <span className="text-[10px] text-docker-muted">
              Click a column header to sort
            </span>
          </div>

          {topConsumers.length === 0 ? (
            <div className="text-center py-8 text-xs text-docker-muted">
              No running containers to display.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-docker-border bg-docker-hover/30 text-[10px] uppercase tracking-wider font-semibold">
                    <SortableTh
                      label="Container"
                      column="name"
                      activeColumn={sortBy}
                      sortOrder={sortOrder}
                      onSort={handleSort}
                      className="px-3 py-2"
                    />
                    <SortableTh
                      label="CPU"
                      column="cpu"
                      activeColumn={sortBy}
                      sortOrder={sortOrder}
                      onSort={handleSort}
                      className="px-3 py-2 w-40"
                    />
                    <SortableTh
                      label="Memory"
                      column="memory"
                      activeColumn={sortBy}
                      sortOrder={sortOrder}
                      onSort={handleSort}
                      className="px-3 py-2 w-48"
                    />
                    <SortableTh
                      label="Net I/O (rate)"
                      column="net"
                      activeColumn={sortBy}
                      sortOrder={sortOrder}
                      onSort={handleSort}
                      align="right"
                      className="px-3 py-2"
                    />
                    <SortableTh
                      label="Disk I/O (rate)"
                      column="block"
                      activeColumn={sortBy}
                      sortOrder={sortOrder}
                      onSort={handleSort}
                      align="right"
                      className="px-3 py-2"
                    />
                    <SortableTh
                      label="PIDs"
                      column="pids"
                      activeColumn={sortBy}
                      sortOrder={sortOrder}
                      onSort={handleSort}
                      align="right"
                      className="px-3 py-2"
                    />
                  </tr>
                </thead>
                <tbody className="divide-y divide-docker-border/50">
                  {topConsumers.map((c) => {
                    const cpu = c.cpuPercent || 0;
                    const mem = c.memoryUsage || 0;
                    const limit = c.memoryLimit || engineInfo?.memTotal || 0;
                    const cMemPct = limit > 0 ? Math.min(100, (mem / limit) * 100) : 0;
                    const cCpuPct = Math.min(100, engineInfo?.ncpu ? cpu / engineInfo.ncpu : cpu);
                    return (
                      <tr
                        key={c.id}
                        onClick={() => onSelectContainer?.(c)}
                        className={`hover:bg-docker-hover/30 transition ${onSelectContainer ? 'cursor-pointer' : ''}`}
                      >
                        <td className={getSortedCellClass(sortBy === 'name', 'px-3 py-2')}>
                          <div className="font-medium text-docker-text truncate max-w-[220px]">{c.name}</div>
                          <div className="text-[10px] text-docker-muted font-mono truncate max-w-[220px]">
                            {c.composeProject ? `${c.composeProject} · ` : ''}
                            {c.image}
                          </div>
                        </td>
                        <td className={getSortedCellClass(sortBy === 'cpu', 'px-3 py-2')}>
                          <div className="flex items-center justify-between font-mono text-[11px] mb-1">
                            <span className="text-docker-blue font-semibold">{cpu.toFixed(1)}%</span>
                          </div>
                          <div className="h-1.5 bg-docker-bg rounded-full overflow-hidden">
                            <div className="h-full bg-docker-blue" style={{ width: `${cCpuPct}%` }} />
                          </div>
                        </td>
                        <td className={getSortedCellClass(sortBy === 'memory', 'px-3 py-2')}>
                          <div className="flex items-center justify-between font-mono text-[11px] mb-1">
                            <span className="text-purple-400 font-semibold">{formatBytes(mem)}</span>
                            <span className="text-[10px] text-docker-muted">{cMemPct.toFixed(0)}%</span>
                          </div>
                          <div className="h-1.5 bg-docker-bg rounded-full overflow-hidden">
                            <div className="h-full bg-purple-400" style={{ width: `${cMemPct}%` }} />
                          </div>
                        </td>
                        <td className={getSortedCellClass(sortBy === 'net', 'px-3 py-2 text-right font-mono text-[11px] text-docker-muted whitespace-nowrap')}>
                          <span className="text-emerald-400">↓{formatBytesPerSec(c.netRxRate || 0)}</span>{' '}
                          <span className="text-sky-400">↑{formatBytesPerSec(c.netTxRate || 0)}</span>
                        </td>
                        <td className={getSortedCellClass(sortBy === 'block', 'px-3 py-2 text-right font-mono text-[11px] text-docker-muted whitespace-nowrap')}>
                          <span className="text-amber-400">R {formatBytesPerSec(c.blockReadRate || 0)}</span>{' '}
                          <span className="text-rose-400">W {formatBytesPerSec(c.blockWriteRate || 0)}</span>
                        </td>
                        <td className={getSortedCellClass(sortBy === 'pids', 'px-3 py-2 text-right font-mono text-[11px] text-docker-text')}>
                          {c.pids ?? '--'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <ReclaimSpaceModal
        isOpen={showReclaimModal}
        diskUsage={diskUsage}
        onClose={() => setShowReclaimModal(false)}
        onPrune={onPruneSystem}
      />
    </div>
  );
};
