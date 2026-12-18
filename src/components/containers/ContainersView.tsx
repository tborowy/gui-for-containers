import React, { useState, useMemo, useEffect } from 'react';
import {
  ChevronRight,
  ChevronDown,
  Play,
  Square,
  RotateCw,
  Trash2,
  Terminal,
  ExternalLink,
  Layers,
  Box,
  RefreshCw,
  BarChart3,
} from 'lucide-react';
import { BatchRemoveResult, ContainerItem, DiskUsageCategory, StatsHistoryPoint, SystemStats } from '../../types/docker';
import { formatBytes } from '../../utils/format';
import { ContainerDetailsModal } from './ContainerDetailsModal';
import { MetricAreaChart } from '../resources/MetricAreaChart';
import { ReclaimableBar } from '../resources/ReclaimableBar';
import { SortableHeaderButton } from '../common/SortableHeader';
import { SelectCheckbox } from '../common/SelectCheckbox';
import {
  AlertModal,
  AlertModalState,
  buildBatchRemoveErrorAlert,
  ConfirmDeleteModal,
  DeleteTargetItem,
  formatIpcError,
} from '../common/ActionDialogs';

interface ContainersViewProps {
  containers: ContainerItem[];
  searchQuery: string;
  systemStats?: SystemStats | null;
  memTotal?: number;
  diskUsageCategory?: DiskUsageCategory;
  diskUsageLoading?: boolean;
  onRefresh: () => void;
  onAction: (action: 'start' | 'stop' | 'restart' | 'remove', id: string) => Promise<void>;
  onRemoveContainers: (ids: string[]) => Promise<BatchRemoveResult>;
  onPruneContainers?: () => Promise<void>;
}

export const ContainersView: React.FC<ContainersViewProps> = ({
  containers,
  searchQuery,
  systemStats,
  memTotal,
  diskUsageCategory,
  diskUsageLoading,
  onRefresh,
  onAction,
  onRemoveContainers,
  onPruneContainers,
}) => {
  const [selectedContainer, setSelectedContainer] = useState<ContainerItem | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'running' | 'stopped'>('all');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [operatingIds, setOperatingIds] = useState<Record<string, boolean>>({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [pendingDeleteItems, setPendingDeleteItems] = useState<DeleteTargetItem[] | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [alertModal, setAlertModal] = useState<AlertModalState | null>(null);
  const [showCharts, setShowCharts] = useState<boolean>(() => {
    try {
      return localStorage.getItem('gui-for-containers:containers:showCharts') === 'true';
    } catch {
      return false;
    }
  });
  const [chartHistory, setChartHistory] = useState<StatsHistoryPoint[]>([]);

  useEffect(() => {
    const existingIds = new Set(containers.map((c) => c.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (existingIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [containers]);

  useEffect(() => {
    try {
      localStorage.setItem('gui-for-containers:containers:showCharts', String(showCharts));
    } catch {}
  }, [showCharts]);

  useEffect(() => {
    if (!showCharts) return;
    let active = true;
    window.dockerApi
      .getStatsHistory(null, '5m')
      .then((pts) => {
        if (active) setChartHistory(pts);
      })
      .catch(console.error);
    return () => {
      active = false;
    };
  }, [showCharts, systemStats?.timestamp]);

  type ContainerSortKey = 'name' | 'image' | 'state' | 'created' | 'cpu' | 'memory';
  const [sortKey, setSortKey] = useState<ContainerSortKey>('name');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

  const handleSort = (key: ContainerSortKey) => {
    if (sortKey === key) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortOrder('asc');
    }
  };

  const sortContainerList = (list: ContainerItem[]) => {
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'name') {
        cmp = a.name.localeCompare(b.name);
      } else if (sortKey === 'image') {
        cmp = a.image.localeCompare(b.image);
      } else if (sortKey === 'state') {
        cmp = a.state.localeCompare(b.state);
      } else if (sortKey === 'created') {
        cmp = a.created - b.created;
      } else if (sortKey === 'cpu') {
        cmp = (a.cpuPercent || 0) - (b.cpuPercent || 0);
      } else if (sortKey === 'memory') {
        cmp = (a.memoryUsage || 0) - (b.memoryUsage || 0);
      }
      return sortOrder === 'asc' ? cmp : -cmp;
    });
  };

  // Filter containers
  const filtered = useMemo(() => {
    return containers.filter((c) => {
      // Search query
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matchesName = c.name.toLowerCase().includes(q);
        const matchesImage = c.image.toLowerCase().includes(q);
        const matchesProject = c.composeProject?.toLowerCase().includes(q);
        const matchesId = c.shortId.toLowerCase().includes(q);
        if (!matchesName && !matchesImage && !matchesProject && !matchesId) return false;
      }
      // Status filter
      if (statusFilter === 'running' && c.state !== 'running') return false;
      if (statusFilter === 'stopped' && c.state === 'running') return false;
      return true;
    });
  }, [containers, searchQuery, statusFilter]);

  // Group by Docker Compose
  const { composeGroups, standaloneContainers } = useMemo(() => {
    const groups: Record<string, ContainerItem[]> = {};
    const standalone: ContainerItem[] = [];

    for (const c of filtered) {
      if (c.composeProject) {
        if (!groups[c.composeProject]) groups[c.composeProject] = [];
        groups[c.composeProject].push(c);
      } else {
        standalone.push(c);
      }
    }

    for (const key of Object.keys(groups)) {
      groups[key] = sortContainerList(groups[key]);
    }

    return {
      composeGroups: groups,
      standaloneContainers: sortContainerList(standalone),
    };
  }, [filtered, sortKey, sortOrder]);

  const toggleGroup = (projectName: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [projectName]: !prev[projectName] }));
  };

  const allVisibleSelected = filtered.length > 0 && filtered.every((c) => selectedIds.has(c.id));
  const someVisibleSelected = filtered.some((c) => selectedIds.has(c.id)) && !allVisibleSelected;

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const c of filtered) next.delete(c.id);
      } else {
        for (const c of filtered) next.add(c.id);
      }
      return next;
    });
  };

  const toggleSelectGroup = (groupContainers: ContainerItem[]) => {
    const allGroupSelected = groupContainers.length > 0 && groupContainers.every((c) => selectedIds.has(c.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allGroupSelected) {
        for (const c of groupContainers) next.delete(c.id);
      } else {
        for (const c of groupContainers) next.add(c.id);
      }
      return next;
    });
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleOpenBulkDelete = () => {
    const items: DeleteTargetItem[] = containers
      .filter((c) => selectedIds.has(c.id))
      .map((c) => ({
        id: c.id,
        label: c.name,
        sublabel: `${c.shortId} · ${c.state}`,
      }));
    if (items.length > 0) {
      setPendingDeleteItems(items);
    }
  };

  const pendingHasRunning = useMemo(() => {
    if (!pendingDeleteItems) return false;
    const ids = new Set(pendingDeleteItems.map((i) => i.id));
    return containers.some((c) => ids.has(c.id) && c.state === 'running');
  }, [pendingDeleteItems, containers]);

  const handleConfirmBulkDelete = async () => {
    if (!pendingDeleteItems || pendingDeleteItems.length === 0 || isDeleting) return;
    const itemsToDelete = pendingDeleteItems;
    setIsDeleting(true);
    try {
      const res = await onRemoveContainers(itemsToDelete.map((i) => i.id));
      if (res.deleted.length > 0) {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (const id of res.deleted) next.delete(id);
          return next;
        });
      }
      setPendingDeleteItems(null);
      if (res.failed.length > 0) {
        setAlertModal(buildBatchRemoveErrorAlert('Containers', itemsToDelete, res));
      }
    } catch (err) {
      setPendingDeleteItems(null);
      setAlertModal({
        title: 'Failed to Delete Containers',
        message: formatIpcError(err),
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleContainerAction = async (e: React.MouseEvent, action: 'start' | 'stop' | 'restart' | 'remove', id: string) => {
    e.stopPropagation();
    setOperatingIds((prev) => ({ ...prev, [id]: true }));
    try {
      await onAction(action, id);
    } catch (err: any) {
      setAlertModal({
        title: 'Container Action Failed',
        message: formatIpcError(err),
      });
    } finally {
      setOperatingIds((prev) => ({ ...prev, [id]: false }));
    }
  };

  const handleGroupAction = async (e: React.MouseEvent, action: 'start' | 'stop' | 'restart' | 'remove', groupContainers: ContainerItem[]) => {
    e.stopPropagation();
    for (const c of groupContainers) {
      if (action === 'start' && c.state !== 'running') {
        onAction('start', c.id).catch(console.error);
      } else if (action === 'stop' && c.state === 'running') {
        onAction('stop', c.id).catch(console.error);
      } else if (action === 'restart') {
        onAction('restart', c.id).catch(console.error);
      } else if (action === 'remove') {
        onAction('remove', c.id).catch(console.error);
      }
    }
  };

  const handleOpenPort = (e: React.MouseEvent, port: number) => {
    e.stopPropagation();
    window.dockerApi.openExternal(`http://localhost:${port}`);
  };

  return (
    <div className="h-full flex flex-col bg-docker-surface overflow-hidden">
      {/* Top Filter Bar */}
      <div className="h-12 bg-docker-bg border-b border-docker-border px-5 flex items-center justify-between shrink-0">
        <div className="flex items-center space-x-3">
          <h1 className="text-sm font-bold text-docker-text flex items-center gap-2">
            <span>Containers</span>
            <span className="text-xs px-2 py-0.5 rounded-full bg-docker-hover text-docker-muted font-normal">
              {filtered.length}
            </span>
          </h1>

          <div className="h-4 w-[1px] bg-docker-border mx-1" />

          {/* Status filters */}
          <div className="flex items-center space-x-1 bg-docker-surface p-0.5 rounded-md border border-docker-border text-xs">
            {(['all', 'running', 'stopped'] as const).map((filter) => (
              <button
                key={filter}
                onClick={() => setStatusFilter(filter)}
                className={`px-2.5 py-1 rounded capitalize transition ${
                  statusFilter === filter
                    ? 'bg-docker-card text-docker-text font-medium shadow-sm'
                    : 'text-docker-muted hover:text-docker-text'
                }`}
              >
                {filter}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center space-x-2">
          {selectedIds.size > 0 && (
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="px-2 py-1 rounded bg-docker-surface hover:bg-docker-hover border border-docker-border text-docker-muted hover:text-docker-text text-xs transition"
            >
              Clear
            </button>
          )}

          <button
            type="button"
            disabled={selectedIds.size === 0}
            onClick={handleOpenBulkDelete}
            className={`px-2.5 py-1 rounded border text-xs flex items-center space-x-1.5 transition ${
              selectedIds.size > 0
                ? 'bg-red-500/15 hover:bg-red-500/25 border-red-500/40 text-red-300 font-semibold'
                : 'bg-docker-surface border-docker-border text-zinc-500 cursor-not-allowed'
            }`}
            title={selectedIds.size > 0 ? `Delete ${selectedIds.size} selected container(s)` : 'Select containers to delete'}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{selectedIds.size > 0 ? `Delete Selected (${selectedIds.size})` : 'Delete Selected'}</span>
          </button>

          <div className="h-4 w-[1px] bg-docker-border mx-1" />

          <button
            type="button"
            onClick={() => setShowCharts((v) => !v)}
            className={`px-2.5 py-1 rounded border text-xs flex items-center space-x-1.5 transition ${
              showCharts
                ? 'bg-docker-blue/20 text-docker-blue border-docker-blue/40 font-medium'
                : 'bg-docker-surface hover:bg-docker-hover border-docker-border text-docker-muted hover:text-docker-text'
            }`}
            title="Toggle live CPU and Memory charts"
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>{showCharts ? 'Hide charts' : 'Show charts'}</span>
          </button>

          <button
            onClick={onRefresh}
            className="p-1.5 rounded-md bg-docker-surface hover:bg-docker-hover border border-docker-border text-docker-muted hover:text-docker-text transition"
            title="Refresh containers"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Reclaimable summary for stopped containers */}
      {onPruneContainers && (
        <ReclaimableBar
          label="Container Writable Layers"
          totalBytes={diskUsageCategory?.size ?? 0}
          reclaimableBytes={diskUsageCategory?.reclaimable ?? 0}
          unusedCount={containers.filter((c) => c.state !== 'running').length}
          unusedLabel="stopped"
          loading={Boolean(diskUsageLoading && !diskUsageCategory)}
          actionLabel="Remove Stopped"
          confirmMessage="Remove all stopped containers and reclaim their writable layers?"
          onReclaim={onPruneContainers}
        />
      )}

      {/* Collapsible Charts Strip */}
      {showCharts && (
        <div className="bg-docker-bg/60 border-b border-docker-border px-4 py-3 grid grid-cols-1 md:grid-cols-2 gap-3 shrink-0">
          <MetricAreaChart
            title="CPU Usage (5m)"
            compact
            height={105}
            headerRight={
              <span className="text-[11px] font-mono font-semibold text-docker-blue">
                {(systemStats?.totalCpuPercent ?? 0).toFixed(1)}%
              </span>
            }
            data={chartHistory}
            series={[{ key: 'cpuPercent', label: 'CPU', color: '#0db7ed' }]}
            valueFormatter={(v) => `${v.toFixed(1)}%`}
            yAxisFormatter={(v) => `${Math.round(v)}%`}
            yDomain={[0, Math.max(20, Math.ceil(chartHistory.reduce((m, p) => Math.max(m, p.cpuPercent), 0) * 1.25))]}
          />
          <MetricAreaChart
            title="Memory Usage (5m)"
            compact
            height={105}
            headerRight={
              <span className="text-[11px] font-mono font-semibold text-purple-400">
                {formatBytes(systemStats?.totalMemoryBytes ?? 0)}
                {memTotal ? ` / ${formatBytes(memTotal, 0)}` : ''}
              </span>
            }
            data={chartHistory}
            series={[{ key: 'memoryBytes', label: 'Memory', color: '#c084fc' }]}
            valueFormatter={(v) => formatBytes(v)}
            yAxisFormatter={(v) => formatBytes(v, 0)}
          />
        </div>
      )}

      {/* Main Containers List */}
      <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-3 scroll-pt-14">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-docker-muted space-y-3 pt-4">
            <Box className="w-12 h-12 text-zinc-600" />
            <p className="text-sm">No containers found matching current criteria.</p>
          </div>
        ) : (
          <>
            {/* Sticky Table Header Bar for sorting & bulk selection */}
            <div className="sticky top-0 z-10 pt-4 pb-1 -mx-4 px-4 bg-docker-surface">
              <div className="bg-[#232933] border border-docker-border rounded-lg px-4 py-1.5 flex items-center justify-between text-[10px] text-docker-muted uppercase font-semibold tracking-wider shadow-sm">
                <div className="flex items-center space-x-2 flex-1 min-w-0">
                  <div className="mr-1 flex items-center">
                    <SelectCheckbox
                      checked={allVisibleSelected}
                      indeterminate={someVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      ariaLabel="Select all visible containers"
                      title="Select all visible containers"
                    />
                  </div>
                  <SortableHeaderButton
                    label="Name / Service"
                    column="name"
                    activeColumn={sortKey}
                    sortOrder={sortOrder}
                    onSort={handleSort}
                  />
                  <SortableHeaderButton
                    label="Image"
                    column="image"
                    activeColumn={sortKey}
                    sortOrder={sortOrder}
                    onSort={handleSort}
                  />
                  <SortableHeaderButton
                    label="Status"
                    column="state"
                    activeColumn={sortKey}
                    sortOrder={sortOrder}
                    onSort={handleSort}
                  />
                  <SortableHeaderButton
                    label="Created"
                    column="created"
                    activeColumn={sortKey}
                    sortOrder={sortOrder}
                    onSort={handleSort}
                  />
                </div>

                {/* Resource usage & Actions */}
                <div className="flex items-center space-x-2 shrink-0">
                  <SortableHeaderButton
                    label="CPU %"
                    column="cpu"
                    activeColumn={sortKey}
                    sortOrder={sortOrder}
                    onSort={handleSort}
                    align="right"
                    className="w-20"
                  />
                  <SortableHeaderButton
                    label="Memory"
                    column="memory"
                    activeColumn={sortKey}
                    sortOrder={sortOrder}
                    onSort={handleSort}
                    align="right"
                    className="w-24"
                  />

                  <span className="w-36 text-center hidden md:inline">Ports</span>
                  <span className="w-32 text-right">Actions</span>
                </div>
              </div>
            </div>

            {/* Docker Compose Groups */}
            {Object.entries(composeGroups)
              .sort(([a], [b]) => (sortOrder === 'asc' ? a.localeCompare(b) : b.localeCompare(a)))
              .map(([projectName, groupContainers]) => {
              const isCollapsed = !!collapsedGroups[projectName];
              const runningCount = groupContainers.filter((c) => c.state === 'running').length;
              const groupCpu = groupContainers.reduce((acc, c) => acc + (c.cpuPercent || 0), 0);
              const groupMem = groupContainers.reduce((acc, c) => acc + (c.memoryUsage || 0), 0);
              const allGroupSelected = groupContainers.length > 0 && groupContainers.every((c) => selectedIds.has(c.id));
              const someGroupSelected = groupContainers.some((c) => selectedIds.has(c.id)) && !allGroupSelected;

              return (
                <div
                  key={projectName}
                  className="bg-docker-card border border-docker-border rounded-lg overflow-hidden shadow-sm"
                >
                  {/* Compose Group Header */}
                  <div
                    onClick={() => toggleGroup(projectName)}
                    className="h-10 bg-docker-hover/40 px-3 flex items-center justify-between cursor-pointer hover:bg-docker-hover/70 transition select-none"
                  >
                    <div className="flex items-center space-x-2.5 min-w-0">
                      <SelectCheckbox
                        checked={allGroupSelected}
                        indeterminate={someGroupSelected}
                        onChange={() => toggleSelectGroup(groupContainers)}
                        ariaLabel={`Select all containers in ${projectName}`}
                        title={`Select all containers in ${projectName}`}
                        stopPropagation
                      />
                      <button className="text-docker-muted shrink-0">
                        {isCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                      <Layers className="w-4 h-4 text-docker-blue shrink-0" />
                      <span className="font-semibold text-xs text-docker-text truncate">{projectName}</span>
                      <span className="text-[11px] px-1.5 py-0.2 rounded bg-docker-surface text-docker-muted font-mono shrink-0">
                        {runningCount}/{groupContainers.length} running
                      </span>
                    </div>

                    {/* Resource Usage & Group bulk action buttons */}
                    <div className="flex items-center space-x-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                      {/* Group CPU % */}
                      <div className="w-20 text-right font-mono text-xs px-2 shrink-0" title={`Stack CPU: ${groupCpu.toFixed(1)}%`}>
                        {runningCount > 0 ? (
                          <span className={groupCpu > 50 ? 'text-amber-400 font-semibold' : groupCpu > 10 ? 'text-docker-blue' : 'text-docker-muted'}>
                            {groupCpu.toFixed(1)}%
                          </span>
                        ) : (
                          <span className="text-zinc-600">--</span>
                        )}
                      </div>

                      {/* Group RAM */}
                      <div className="w-24 text-right font-mono text-xs px-2 shrink-0" title={`Stack Memory: ${formatBytes(groupMem)}`}>
                        {runningCount > 0 && groupMem > 0 ? (
                          <span className="text-docker-muted">{formatBytes(groupMem)}</span>
                        ) : (
                          <span className="text-zinc-600">--</span>
                        )}
                      </div>

                      {/* Spacing for Ports column to keep actions perfectly aligned */}
                      <div className="w-36 hidden md:block shrink-0"></div>

                      {/* Actions */}
                      <div className="w-32 flex items-center justify-end space-x-1 shrink-0">
                        <button
                          onClick={(e) => handleGroupAction(e, 'start', groupContainers)}
                          className="p-1 rounded text-docker-muted hover:text-green-400 hover:bg-docker-surface transition"
                          title="Start all in group"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                        </button>
                        <button
                          onClick={(e) => handleGroupAction(e, 'stop', groupContainers)}
                          className="p-1 rounded text-docker-muted hover:text-amber-400 hover:bg-docker-surface transition"
                          title="Stop all in group"
                        >
                          <Square className="w-3.5 h-3.5 fill-current" />
                        </button>
                        <button
                          onClick={(e) => handleGroupAction(e, 'restart', groupContainers)}
                          className="p-1 rounded text-docker-muted hover:text-docker-blue hover:bg-docker-surface transition"
                          title="Restart all in group"
                        >
                          <RotateCw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={(e) => handleGroupAction(e, 'remove', groupContainers)}
                          className="p-1 rounded text-docker-muted hover:text-red-400 hover:bg-docker-surface transition"
                          title="Delete all in group"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Group Items */}
                  {!isCollapsed && (
                    <div className="divide-y divide-docker-border/40 bg-docker-bg/30 border-t border-docker-border/60">
                      {groupContainers.map((container) => (
                        <ContainerRow
                          key={container.id}
                          container={container}
                          isOperating={!!operatingIds[container.id]}
                          isSelected={selectedIds.has(container.id)}
                          isNested={true}
                          onToggleSelect={() => toggleSelectOne(container.id)}
                          onSelect={() => setSelectedContainer(container)}
                          onAction={handleContainerAction}
                          onOpenPort={handleOpenPort}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Standalone Containers */}
            {standaloneContainers.length > 0 && (
              <div className="bg-docker-card border border-docker-border rounded-lg overflow-hidden shadow-sm">
                <div className="h-9 bg-docker-hover/30 px-3 flex items-center justify-between select-none">
                  <div className="flex items-center space-x-2">
                    <Box className="w-4 h-4 text-docker-muted" />
                    <span className="font-semibold text-xs text-docker-text">Standalone Containers</span>
                    <span className="text-[11px] text-docker-muted font-mono">
                      ({standaloneContainers.length})
                    </span>
                  </div>
                </div>

                <div className="divide-y divide-docker-border/50">
                  {standaloneContainers.map((container) => (
                    <ContainerRow
                      key={container.id}
                      container={container}
                      isOperating={!!operatingIds[container.id]}
                      isSelected={selectedIds.has(container.id)}
                      onToggleSelect={() => toggleSelectOne(container.id)}
                      onSelect={() => setSelectedContainer(container)}
                      onAction={handleContainerAction}
                      onOpenPort={handleOpenPort}
                    />
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Container Details Modal */}
      {selectedContainer && (
        <ContainerDetailsModal
          container={selectedContainer}
          onClose={() => setSelectedContainer(null)}
          onAction={onAction}
        />
      )}

      <ConfirmDeleteModal
        isOpen={pendingDeleteItems !== null}
        title={pendingDeleteItems && pendingDeleteItems.length > 1 ? `Delete ${pendingDeleteItems.length} Containers` : 'Delete Container'}
        description={
          pendingDeleteItems && pendingDeleteItems.length > 1
            ? `Are you sure you want to remove the ${pendingDeleteItems.length} selected Docker containers?`
            : 'Are you sure you want to remove this Docker container?'
        }
        items={pendingDeleteItems || []}
        warningText={pendingHasRunning ? 'Running containers will be force-stopped and removed.' : undefined}
        confirmLabel={pendingDeleteItems && pendingDeleteItems.length > 1 ? `Delete ${pendingDeleteItems.length} Containers` : 'Delete Container'}
        isDeleting={isDeleting}
        onCancel={() => !isDeleting && setPendingDeleteItems(null)}
        onConfirm={handleConfirmBulkDelete}
      />

      <AlertModal alert={alertModal} onClose={() => setAlertModal(null)} />
    </div>
  );
};

interface ContainerRowProps {
  container: ContainerItem;
  isOperating: boolean;
  isSelected: boolean;
  isNested?: boolean;
  onToggleSelect: () => void;
  onSelect: () => void;
  onAction: (e: React.MouseEvent, action: 'start' | 'stop' | 'restart' | 'remove', id: string) => void;
  onOpenPort: (e: React.MouseEvent, port: number) => void;
}

const ContainerRow: React.FC<ContainerRowProps> = ({
  container,
  isOperating,
  isSelected,
  isNested,
  onToggleSelect,
  onSelect,
  onAction,
  onOpenPort,
}) => {
  const isRunning = container.state === 'running';

  return (
    <div
      onClick={onSelect}
      className={`py-2.5 pr-4 flex items-center justify-between cursor-pointer transition select-none group relative ${
        isNested ? 'pl-10' : 'pl-4'
      } ${
        isSelected
          ? 'bg-docker-blue/10 hover:bg-docker-blue/15'
          : isNested
          ? 'bg-docker-bg/20 hover:bg-docker-hover/60'
          : 'hover:bg-docker-hover/60'
      }`}
    >
      {/* Visual branch connector line for nested items */}
      {isNested && (
        <div className="absolute left-5 top-1/2 -translate-y-1/2 flex items-center text-zinc-600 group-hover:text-docker-blue transition pointer-events-none">
          <div className="w-2.5 h-2.5 border-l border-b border-zinc-600 group-hover:border-docker-blue/80 -mt-1.5 rounded-bl-[2px]" />
        </div>
      )}
      {/* Left: Checkbox & State & Name & Image */}
      <div className="flex items-center space-x-3 min-w-0 flex-1">
        <SelectCheckbox
          checked={isSelected}
          onChange={onToggleSelect}
          ariaLabel={`Select container ${container.name}`}
          stopPropagation
        />
        <span
          className={`w-2.5 h-2.5 rounded-full shrink-0 ${
            isRunning
              ? 'bg-green-500 shadow-[0_0_6px_rgba(34,197,94,0.6)]'
              : container.state === 'restarting'
              ? 'bg-amber-500 animate-pulse'
              : 'bg-zinc-600'
          }`}
          title={`Status: ${container.status}`}
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-center space-x-2">
            <span className="font-medium text-xs text-docker-text truncate hover:text-docker-blue transition">
              {container.name}
            </span>
            {container.composeService && (
              <span className="text-[10px] px-1.5 py-0.2 rounded bg-docker-surface text-docker-muted border border-docker-border">
                {container.composeService}
              </span>
            )}
            <span className="text-[10px] font-mono text-zinc-500">
              {container.shortId}
            </span>
          </div>

          <div className="text-[11px] text-docker-muted font-mono truncate mt-0.5">
            {container.image}
          </div>
        </div>
      </div>

      {/* Resource Usage: CPU & RAM */}
      <div className="flex items-center space-x-2 shrink-0">
        {/* CPU % */}
        <div className="w-20 text-right font-mono text-xs px-2 shrink-0" title={`CPU Usage: ${container.cpuPercent || 0}%`}>
          {isRunning ? (
            <span
              className={
                (container.cpuPercent || 0) > 50
                  ? 'text-amber-400 font-semibold'
                  : (container.cpuPercent || 0) > 10
                  ? 'text-docker-blue'
                  : 'text-docker-text'
              }
            >
              {container.cpuPercent !== undefined ? `${container.cpuPercent.toFixed(1)}%` : '0.0%'}
            </span>
          ) : (
            <span className="text-zinc-600">--</span>
          )}
        </div>

        {/* RAM (Memory) */}
        <div className="w-24 text-right font-mono text-xs px-2 shrink-0" title={`Memory Usage: ${formatBytes(container.memoryUsage || 0)}`}>
          {isRunning ? (
            <span className="text-docker-text">
              {container.memoryUsage ? formatBytes(container.memoryUsage) : '--'}
            </span>
          ) : (
            <span className="text-zinc-600">--</span>
          )}
        </div>

        {/* Ports */}
        <div className="w-36 flex items-center justify-center space-x-1 px-1 overflow-x-auto shrink-0">
          {(() => {
            const seen = new Set<string>();
            const sortedPorts = container.ports
              .filter((p) => p.publicPort)
              .filter((p) => {
                const key = `${p.publicPort}:${p.privatePort}`;
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
              })
              .sort((a, b) => (a.publicPort! - b.publicPort!) || (a.privatePort - b.privatePort));

            if (sortedPorts.length === 0) {
              return <span className="text-[11px] text-zinc-600 font-mono">--</span>;
            }

            return sortedPorts.map((p) => (
              <button
                key={`${p.publicPort}:${p.privatePort}`}
                onClick={(e) => onOpenPort(e, p.publicPort!)}
                className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-docker-surface hover:bg-docker-blue/20 hover:text-docker-blue border border-docker-border text-docker-muted flex items-center space-x-1 transition shrink-0"
                title={`Open localhost:${p.publicPort}`}
              >
                <span>{p.publicPort}:{p.privatePort}</span>
                <ExternalLink className="w-2.5 h-2.5" />
              </button>
            ));
          })()}
        </div>

        {/* Actions */}
        <div className="w-32 flex items-center justify-end space-x-1 shrink-0" onClick={(e) => e.stopPropagation()}>
        {isRunning ? (
          <button
            disabled={isOperating}
            onClick={(e) => onAction(e, 'stop', container.id)}
            className="p-1.5 rounded text-docker-muted hover:text-amber-400 hover:bg-docker-surface transition"
            title="Stop Container"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
          </button>
        ) : (
          <button
            disabled={isOperating}
            onClick={(e) => onAction(e, 'start', container.id)}
            className="p-1.5 rounded text-docker-muted hover:text-green-400 hover:bg-docker-surface transition"
            title="Start Container"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
          </button>
        )}

        <button
          disabled={isOperating}
          onClick={(e) => onAction(e, 'restart', container.id)}
          className="p-1.5 rounded text-docker-muted hover:text-docker-blue hover:bg-docker-surface transition"
          title="Restart Container"
        >
          <RotateCw className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={onSelect}
          className="p-1.5 rounded text-docker-muted hover:text-docker-text hover:bg-docker-surface transition"
          title="Open Terminal / Logs"
        >
          <Terminal className="w-3.5 h-3.5" />
        </button>

        <button
          disabled={isOperating}
          onClick={(e) => onAction(e, 'remove', container.id)}
          className="p-1.5 rounded text-docker-muted hover:text-red-400 hover:bg-docker-surface transition"
          title="Delete Container"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  </div>
);
};
