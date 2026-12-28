import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Hammer,
  Plus,
  FolderOpen,
  CheckCircle2,
  XCircle,
  Clock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  X,
  FileCode,
  Square,
  History,
  ArrowRight,
} from 'lucide-react';
import { BuildItem, BuildDetails, DiskUsageCategory, NewBuildPayload } from '../../types/docker';
import { formatDuration, formatTimeAgo } from '../../utils/format';
import { ReclaimableBar } from '../resources/ReclaimableBar';
import { BuildStepsViewer } from './BuildStepsViewer';

type BuildsTab = 'active' | 'history';
type HistoryStatusFilter = 'all' | 'success' | 'failed';

const PAGE_SIZE_OPTIONS = [10, 15, 25, 50] as const;

function getPageItems(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const items: Array<number | 'ellipsis'> = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(total - 1, current + 1);

  if (left > 2) items.push('ellipsis');
  for (let p = left; p <= right; p++) {
    items.push(p);
  }
  if (right < total - 1) items.push('ellipsis');
  items.push(total);
  return items;
}

interface BuildsViewProps {
  builds: BuildItem[];
  searchQuery?: string;
  diskUsageCategory?: DiskUsageCategory;
  diskUsageLoading?: boolean;
  onRefresh: () => void;
  onStartBuild: (payload: NewBuildPayload) => Promise<string>;
  onCancelBuild?: (buildId: string) => Promise<void>;
  onPruneBuildCache?: () => Promise<void>;
}

export const BuildsView: React.FC<BuildsViewProps> = ({
  builds,
  searchQuery = '',
  diskUsageCategory,
  diskUsageLoading,
  onRefresh,
  onStartBuild,
  onCancelBuild,
  onPruneBuildCache,
}) => {
  const [activeTab, setActiveTab] = useState<BuildsTab>(() =>
    builds.some((b) => b.status === 'building') ? 'active' : 'history'
  );
  const [historyStatusFilter, setHistoryStatusFilter] = useState<HistoryStatusFilter>('all');
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState<number>(15);
  const [showNewBuildModal, setShowNewBuildModal] = useState(false);
  const [expandedBuildId, setExpandedBuildId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [fetchedDetails, setFetchedDetails] = useState<Record<string, BuildDetails>>({});
  const [loadingLogsId, setLoadingLogsId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const activeBuilds = builds.filter((b) => b.status === 'building');
  const completedBuilds = useMemo(
    () => builds.filter((b) => b.status !== 'building'),
    [builds]
  );

  const historyCounts = useMemo(() => {
    let success = 0;
    let failed = 0;
    for (const b of completedBuilds) {
      if (b.status === 'success') success += 1;
      else failed += 1;
    }
    return { all: completedBuilds.length, success, failed };
  }, [completedBuilds]);

  const filteredCompletedBuilds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return completedBuilds.filter((b) => {
      if (historyStatusFilter !== 'all' && b.status !== historyStatusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        b.tag.toLowerCase().includes(q) ||
        b.contextDir.toLowerCase().includes(q) ||
        (b.builderName || '').toLowerCase().includes(q) ||
        (b.buildxRef || '').toLowerCase().includes(q)
      );
    });
  }, [completedBuilds, historyStatusFilter, searchQuery]);

  const totalHistoryCount = filteredCompletedBuilds.length;
  const totalPages = Math.max(1, Math.ceil(totalHistoryCount / historyPageSize));
  const safePage = Math.min(historyPage, totalPages);
  const pageStartIndex = (safePage - 1) * historyPageSize;
  const paginatedCompletedBuilds = useMemo(
    () => filteredCompletedBuilds.slice(pageStartIndex, pageStartIndex + historyPageSize),
    [filteredCompletedBuilds, pageStartIndex, historyPageSize]
  );
  const pageEndIndex = Math.min(pageStartIndex + paginatedCompletedBuilds.length, totalHistoryCount);

  useEffect(() => {
    setHistoryPage(1);
  }, [historyStatusFilter, historyPageSize, searchQuery]);

  useEffect(() => {
    if (historyPage > totalPages) {
      setHistoryPage(totalPages);
    }
  }, [historyPage, totalPages]);

  const isSingleActiveFullHeight = activeTab === 'active' && activeBuilds.length === 1;
  const prevActiveCountRef = useRef(activeBuilds.length);

  // Auto-switch to Active tab when a new build starts
  useEffect(() => {
    if (prevActiveCountRef.current === 0 && activeBuilds.length > 0) {
      setActiveTab('active');
    }
    prevActiveCountRef.current = activeBuilds.length;
  }, [activeBuilds.length]);

  // Tick every second while any build is active for live elapsed time & step durations
  useEffect(() => {
    if (activeBuilds.length === 0) return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [activeBuilds.length]);

  // Auto-expand first active build if any
  useEffect(() => {
    if (activeBuilds.length > 0 && !expandedBuildId) {
      setExpandedBuildId(activeBuilds[0].id);
    }
  }, [activeBuilds.length]);

  const getDetailsForBuild = (build: BuildItem): BuildDetails => {
    const cached = fetchedDetails[build.id];
    const hasOwnSteps = Boolean(build.steps && build.steps.length > 0);
    const hasOwnLogs = Boolean(build.logs && build.logs.length > 0);
    return {
      steps: hasOwnSteps ? build.steps! : cached?.steps || [],
      logs: hasOwnLogs ? build.logs : cached?.logs || [],
    };
  };

  const handleToggleExpand = async (build: BuildItem) => {
    const nextId = expandedBuildId === build.id ? null : build.id;
    setExpandedBuildId(nextId);

    const hasOwnSteps = Boolean(build.steps && build.steps.length > 0);
    if (
      nextId &&
      build.source === 'buildx' &&
      build.buildxRef &&
      !hasOwnSteps &&
      !fetchedDetails[build.id]
    ) {
      setLoadingLogsId(build.id);
      try {
        const details = await window.dockerApi.getBuildDetails(build.buildxRef, build.builderName);
        setFetchedDetails((prev) => ({ ...prev, [build.id]: details }));
      } catch (err: any) {
        setFetchedDetails((prev) => ({
          ...prev,
          [build.id]: {
            steps: [],
            logs: [`Failed to load build logs: ${err?.message || 'Unknown error'}`],
          },
        }));
      } finally {
        setLoadingLogsId((curr) => (curr === build.id ? null : curr));
      }
    }
  };

  const handleCopyLogs = (build: BuildItem) => {
    const { logs } = getDetailsForBuild(build);
    navigator.clipboard.writeText(logs.join('\n'));
    setCopiedId(build.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="h-full flex flex-col bg-docker-surface overflow-hidden">
      {/* Header */}
      <div className="h-12 bg-docker-bg border-b border-docker-border px-5 flex items-center justify-between shrink-0">
        <div className="flex items-center space-x-3">
          <h1 className="text-sm font-bold text-docker-text flex items-center gap-2">
            <Hammer className="w-4 h-4 text-docker-blue" />
            <span>Image Builds</span>
            {activeBuilds.length > 0 && (
              <span className="text-xs px-2 py-0.5 rounded-full bg-docker-blue/20 text-docker-blue border border-docker-blue/40 font-semibold animate-pulse">
                {activeBuilds.length} Active
              </span>
            )}
          </h1>
        </div>

        <div className="flex items-center space-x-2">
          <button
            onClick={() => setShowNewBuildModal(true)}
            className="px-3 py-1 rounded bg-docker-blue hover:bg-docker-blue/90 text-black font-semibold text-xs flex items-center space-x-1.5 transition shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Build</span>
          </button>

          <button
            onClick={onRefresh}
            className="p-1.5 rounded-md bg-docker-surface hover:bg-docker-hover border border-docker-border text-docker-muted hover:text-docker-text transition"
            title="Refresh builds"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Build Cache Reclaimable summary */}
      {onPruneBuildCache && (
        <ReclaimableBar
          label="Build Cache"
          totalBytes={diskUsageCategory?.size ?? 0}
          reclaimableBytes={diskUsageCategory?.reclaimable ?? 0}
          unusedCount={
            diskUsageCategory ? Math.max(0, diskUsageCategory.count - diskUsageCategory.active) : undefined
          }
          unusedLabel="cached entries"
          accentColor="#10b981"
          loading={Boolean(diskUsageLoading && !diskUsageCategory)}
          actionLabel="Clear Build Cache"
          confirmMessage="Prune unused Docker build cache to reclaim disk space?"
          onReclaim={onPruneBuildCache}
        />
      )}

      {/* Tabs Bar */}
      <div className="h-10 bg-docker-bg border-b border-docker-border px-5 flex items-center space-x-6 text-xs shrink-0">
        <button
          onClick={() => setActiveTab('active')}
          className={`h-full flex items-center space-x-2 border-b-2 transition ${
            activeTab === 'active'
              ? 'border-docker-blue text-docker-blue font-semibold'
              : 'border-transparent text-docker-muted hover:text-docker-text'
          }`}
        >
          {activeBuilds.length > 0 ? (
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-docker-blue opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-docker-blue" />
            </span>
          ) : (
            <Hammer className="w-3.5 h-3.5" />
          )}
          <span>Active Builds</span>
          <span
            className={`text-[10px] px-1.5 py-0.2 rounded-full font-semibold ${
              activeBuilds.length > 0
                ? 'bg-docker-blue/20 text-docker-blue border border-docker-blue/40'
                : 'bg-docker-hover text-docker-muted'
            }`}
          >
            {activeBuilds.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab('history')}
          className={`h-full flex items-center space-x-2 border-b-2 transition ${
            activeTab === 'history'
              ? 'border-docker-blue text-docker-blue font-semibold'
              : 'border-transparent text-docker-muted hover:text-docker-text'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          <span>Build History</span>
          <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-docker-hover text-docker-muted font-semibold">
            {completedBuilds.length}
          </span>
        </button>
      </div>

      {/* Main Content Area */}
      <div
        className={
          isSingleActiveFullHeight
            ? 'flex-1 min-h-0 p-4 flex flex-col overflow-hidden'
            : 'flex-1 overflow-y-auto p-5'
        }
      >
        {activeTab === 'active' && (
          <>
            {activeBuilds.length === 0 ? (
              <div className="bg-docker-card border border-docker-border rounded-lg p-10 text-center space-y-4">
                <div className="w-10 h-10 rounded-full bg-docker-surface border border-docker-border flex items-center justify-center mx-auto text-docker-muted">
                  <Hammer className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-docker-text">No active builds</div>
                  <div className="text-xs text-docker-muted">
                    Start a new build or run <span className="font-mono text-zinc-300">docker build</span> in your terminal to watch live steps and logs here.
                  </div>
                </div>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    onClick={() => setShowNewBuildModal(true)}
                    className="px-3 py-1.5 rounded bg-docker-blue hover:bg-docker-blue/90 text-black font-semibold text-xs flex items-center space-x-1.5 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Build</span>
                  </button>
                  {completedBuilds.length > 0 && (
                    <button
                      onClick={() => {
                        const latest = completedBuilds[0];
                        setHistoryStatusFilter('all');
                        setHistoryPage(1);
                        setActiveTab('history');
                        if (latest && expandedBuildId !== latest.id) {
                          handleToggleExpand(latest);
                        }
                      }}
                      className="px-3 py-1.5 rounded bg-docker-surface hover:bg-docker-hover border border-docker-border text-docker-text text-xs flex items-center space-x-1.5 transition"
                    >
                      <History className="w-3.5 h-3.5 text-docker-muted" />
                      <span>View Build History</span>
                      <ArrowRight className="w-3.5 h-3.5 text-docker-muted" />
                    </button>
                  )}
                </div>
                {completedBuilds.length > 0 && (
                  <div className="pt-2 text-[11px] text-docker-muted font-mono">
                    Latest finished:{' '}
                    <button
                      onClick={() => {
                        const latest = completedBuilds[0];
                        setHistoryStatusFilter('all');
                        setHistoryPage(1);
                        setActiveTab('history');
                        if (latest && expandedBuildId !== latest.id) {
                          handleToggleExpand(latest);
                        }
                      }}
                      className="text-docker-text hover:text-docker-blue underline decoration-dotted transition"
                    >
                      {completedBuilds[0].tag}
                    </button>{' '}
                    <span
                      className={
                        completedBuilds[0].status === 'success' ? 'text-green-400' : 'text-red-400'
                      }
                    >
                      ({completedBuilds[0].status})
                    </span>{' '}
                    · {formatTimeAgo(completedBuilds[0].startTime)}
                  </div>
                )}
              </div>
            ) : (
              <div className={isSingleActiveFullHeight ? 'flex-1 min-h-0 flex flex-col' : 'space-y-4'}>
                {activeBuilds.map((build) => {
                const stepPercent =
                  build.stepTotal && build.stepCurrent
                    ? Math.round((build.stepCurrent / build.stepTotal) * 100)
                    : null;

                return (
                  <div
                    key={build.id}
                    className={`bg-docker-card border border-docker-blue/40 rounded-lg overflow-hidden shadow-lg ${
                      isSingleActiveFullHeight ? 'flex-1 min-h-0 flex flex-col' : ''
                    }`}
                  >
                    {/* Header */}
                    <div className="p-4 bg-docker-hover/40 flex items-center justify-between border-b border-docker-border shrink-0">
                      <div className="flex items-center space-x-3">
                        <div className="p-2 rounded bg-docker-blue/15 text-docker-blue">
                          <Hammer className="w-4 h-4 animate-bounce" />
                        </div>
                        <div>
                          <div className="flex items-center space-x-2 flex-wrap">
                            <span className="font-bold text-sm text-docker-text">{build.tag}</span>
                            {build.source === 'buildx' && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-docker-blue/15 text-docker-blue border border-docker-blue/30 font-medium">
                                {build.builderName ? `Buildx: ${build.builderName}` : 'Buildx'}
                              </span>
                            )}
                            {build.source === 'gui' && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-medium">
                                GUI Build
                              </span>
                            )}
                            {build.isTempContainer && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-400 border border-amber-500/30">
                                Intermediate Container
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-docker-muted font-mono mt-0.5 truncate max-w-lg">
                            {build.contextDir}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center space-x-3 text-xs shrink-0">
                        <div className="flex items-center space-x-1 text-docker-muted font-mono">
                          <Clock className="w-3.5 h-3.5" />
                          <span>{formatDuration(Math.max(0, nowMs - build.startTime))}</span>
                        </div>
                        {build.source === 'gui' && onCancelBuild && (
                          <button
                            onClick={() => onCancelBuild(build.id)}
                            className="px-2 py-1 rounded bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-400 text-[11px] font-medium flex items-center space-x-1 transition"
                            title="Cancel build"
                          >
                            <Square className="w-3 h-3 fill-current" />
                            <span>Cancel</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Step Progress & Status */}
                    <div className="px-4 py-3 bg-docker-surface/40 border-b border-docker-border shrink-0">
                      <div className="flex items-center justify-between text-xs mb-1.5 font-mono gap-3">
                        <span className="text-docker-blue font-medium truncate">
                          {build.currentStep || 'Building...'}
                        </span>
                        <div className="flex items-center space-x-2 shrink-0 text-docker-muted">
                          {build.stepTotal !== undefined && build.stepTotal > 0 && (
                            <span>
                              {build.stepCurrent ?? 0}/{build.stepTotal} steps
                              {build.cachedSteps ? ` (${build.cachedSteps} cached)` : ''}
                            </span>
                          )}
                          {stepPercent !== null && (
                            <span className="font-semibold text-docker-text">{stepPercent}%</span>
                          )}
                        </div>
                      </div>

                      {stepPercent !== null ? (
                        <div className="w-full h-1.5 bg-docker-hover rounded-full overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-docker-blue to-blue-500 transition-all duration-300"
                            style={{ width: `${stepPercent}%` }}
                          />
                        </div>
                      ) : (
                        <div className="w-full h-1.5 bg-docker-hover rounded-full overflow-hidden">
                          <div className="h-full bg-docker-blue animate-pulse w-full" />
                        </div>
                      )}
                    </div>

                    {/* Live Step-by-Step & Raw Log Viewer */}
                    <BuildStepsViewer
                      steps={build.steps}
                      logs={build.logs}
                      isActive={true}
                      fillHeight={isSingleActiveFullHeight}
                      nowMs={nowMs}
                      onCopyAll={() => handleCopyLogs(build)}
                      copiedAll={copiedId === build.id}
                    />
                  </div>
                );
              })}
              </div>
            )}
          </>
        )}

        {activeTab === 'history' && (
          <div className="space-y-3">
            {/* History Filter & Page Size Toolbar */}
            {completedBuilds.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center space-x-1.5">
                  {(
                    [
                      { id: 'all', label: 'All', count: historyCounts.all },
                      { id: 'success', label: 'Success', count: historyCounts.success },
                      { id: 'failed', label: 'Failed', count: historyCounts.failed },
                    ] as const
                  ).map((f) => {
                    const active = historyStatusFilter === f.id;
                    return (
                      <button
                        key={f.id}
                        onClick={() => setHistoryStatusFilter(f.id)}
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-medium flex items-center space-x-1.5 transition ${
                          active
                            ? f.id === 'success'
                              ? 'bg-green-500/15 border-green-500/40 text-green-400'
                              : f.id === 'failed'
                              ? 'bg-red-500/15 border-red-500/40 text-red-400'
                              : 'bg-docker-blue/15 border-docker-blue/40 text-docker-blue'
                            : 'bg-docker-card border-docker-border text-docker-muted hover:text-docker-text hover:bg-docker-hover/60'
                        }`}
                      >
                        <span>{f.label}</span>
                        <span className="text-[10px] opacity-80 font-mono">{f.count}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center space-x-3 text-[11px] text-docker-muted">
                  <span className="font-mono">
                    {totalHistoryCount === 0
                      ? '0 results'
                      : `Showing ${pageStartIndex + 1}–${pageEndIndex} of ${totalHistoryCount}`}
                  </span>
                  <label className="flex items-center space-x-1.5">
                    <span>Per page</span>
                    <select
                      value={historyPageSize}
                      onChange={(e) => setHistoryPageSize(Number(e.target.value))}
                      className="bg-docker-card border border-docker-border rounded px-2 py-1 text-[11px] text-docker-text focus:outline-none focus:border-docker-blue"
                    >
                      {PAGE_SIZE_OPTIONS.map((size) => (
                        <option key={size} value={size}>
                          {size}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
            )}

            {completedBuilds.length === 0 ? (
              <div className="bg-docker-card border border-docker-border rounded-lg p-10 text-center text-xs text-docker-muted">
                No past builds recorded in this session.
              </div>
            ) : filteredCompletedBuilds.length === 0 ? (
              <div className="bg-docker-card border border-docker-border rounded-lg p-8 text-center text-xs text-docker-muted space-y-2">
                <div>No builds match the current filter or search query.</div>
                {historyStatusFilter !== 'all' && (
                  <button
                    onClick={() => setHistoryStatusFilter('all')}
                    className="text-docker-blue hover:underline text-[11px]"
                  >
                    Clear status filter
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="bg-docker-card border border-docker-border rounded-lg overflow-hidden divide-y divide-docker-border/50">
                  {paginatedCompletedBuilds.map((build) => {
                    const isExpanded = expandedBuildId === build.id;
                    const isSuccess = build.status === 'success';
                    const buildDetails = getDetailsForBuild(build);
                    const isLoadingLogs = loadingLogsId === build.id;

                    return (
                      <div key={build.id}>
                        <div
                          onClick={() => handleToggleExpand(build)}
                          className="px-4 py-3 flex items-center justify-between hover:bg-docker-hover/50 cursor-pointer transition select-none"
                        >
                          <div className="flex items-center space-x-3">
                            <button className="text-docker-muted">
                              {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                            </button>

                            {isSuccess ? (
                              <CheckCircle2 className="w-4 h-4 text-green-400" />
                            ) : (
                              <XCircle className="w-4 h-4 text-red-400" />
                            )}

                            <div>
                              <div className="flex items-center space-x-2">
                                <span className="font-semibold text-xs text-docker-text">{build.tag}</span>
                                <span
                                  className={`text-[10px] px-1.5 py-0.2 rounded font-semibold uppercase ${
                                    isSuccess
                                      ? 'bg-green-500/20 text-green-400'
                                      : 'bg-red-500/20 text-red-400'
                                  }`}
                                >
                                  {build.status}
                                </span>
                                {build.source === 'buildx' && (
                                  <span className="text-[10px] px-1.5 py-0.2 rounded bg-docker-blue/15 text-docker-blue font-medium">
                                    {build.builderName ? `Buildx: ${build.builderName}` : 'Buildx'}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-docker-muted font-mono truncate max-w-md mt-0.5">
                                {build.contextDir}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center space-x-4 text-xs text-docker-muted">
                            {build.stepTotal !== undefined && (
                              <span>
                                {build.stepCurrent ?? build.stepTotal}/{build.stepTotal} steps
                                {build.cachedSteps ? ` (${build.cachedSteps} cached)` : ''}
                              </span>
                            )}
                            {build.endTime && (
                              <span>Duration: {formatDuration(build.endTime - build.startTime)}</span>
                            )}
                            <span>{formatTimeAgo(build.startTime)}</span>
                          </div>
                        </div>

                        {/* Expanded Step-by-Step & Raw Log Viewer */}
                        {isExpanded && (
                          <BuildStepsViewer
                            steps={buildDetails.steps}
                            logs={buildDetails.logs}
                            isActive={false}
                            loading={isLoadingLogs}
                            onCopyAll={() => handleCopyLogs(build)}
                            copiedAll={copiedId === build.id}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Pagination Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-docker-muted">
                  <span className="font-mono">
                    Showing {pageStartIndex + 1}–{pageEndIndex} of {totalHistoryCount} builds
                    {totalPages > 1 ? ` · Page ${safePage} of ${totalPages}` : ''}
                  </span>

                  {totalPages > 1 && (
                    <div className="flex items-center space-x-1">
                      <button
                        onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                        disabled={safePage <= 1}
                        className="px-2 py-1 rounded bg-docker-card hover:bg-docker-hover border border-docker-border text-docker-text flex items-center space-x-1 disabled:opacity-40 disabled:cursor-not-allowed transition"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>Prev</span>
                      </button>

                      {getPageItems(safePage, totalPages).map((item, idx) =>
                        item === 'ellipsis' ? (
                          <span key={`e-${idx}`} className="px-1.5 text-docker-muted">
                            …
                          </span>
                        ) : (
                          <button
                            key={item}
                            onClick={() => setHistoryPage(item)}
                            className={`min-w-[26px] px-2 py-1 rounded border font-mono transition ${
                              item === safePage
                                ? 'bg-docker-blue/20 border-docker-blue/50 text-docker-blue font-semibold'
                                : 'bg-docker-card hover:bg-docker-hover border-docker-border text-docker-muted hover:text-docker-text'
                            }`}
                          >
                            {item}
                          </button>
                        )
                      )}

                      <button
                        onClick={() => setHistoryPage((p) => Math.min(totalPages, p + 1))}
                        disabled={safePage >= totalPages}
                        className="px-2 py-1 rounded bg-docker-card hover:bg-docker-hover border border-docker-border text-docker-text flex items-center space-x-1 disabled:opacity-40 disabled:cursor-not-allowed transition"
                      >
                        <span>Next</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* New Build Modal */}
      {showNewBuildModal && (
        <NewBuildModal
          onClose={() => setShowNewBuildModal(false)}
          onStart={async (payload) => {
            const buildId = await onStartBuild(payload);
            setActiveTab('active');
            setExpandedBuildId(buildId);
            setShowNewBuildModal(false);
          }}
        />
      )}
    </div>
  );
};

interface NewBuildModalProps {
  onClose: () => void;
  onStart: (payload: NewBuildPayload) => Promise<void>;
}

const NewBuildModal: React.FC<NewBuildModalProps> = ({ onClose, onStart }) => {
  const [contextPath, setContextPath] = useState('');
  const [dockerfileName, setDockerfileName] = useState('Dockerfile');
  const [tag, setTag] = useState('');
  const [noCache, setNoCache] = useState(false);
  const [isStarting, setIsStarting] = useState(false);

  const handleSelectFolder = async () => {
    try {
      const dir = await window.dockerApi.selectDirectory();
      if (dir) {
        setContextPath(dir);
        if (!tag) {
          const folderName = dir.split('/').filter(Boolean).pop() || 'myimage';
          setTag(`${folderName.toLowerCase()}:latest`);
        }
      }
    } catch (err: any) {
      alert(`Directory selection failed: ${err.message}`);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contextPath.trim()) {
      alert('Please select or specify a build context directory.');
      return;
    }
    if (!tag.trim()) {
      alert('Please specify an image tag (e.g. myimage:latest).');
      return;
    }

    setIsStarting(true);
    try {
      await onStart({
        contextPath: contextPath.trim(),
        dockerfileName: dockerfileName.trim() || 'Dockerfile',
        tag: tag.trim(),
        noCache,
      });
    } catch (err: any) {
      alert(`Failed to start build: ${err.message}`);
      setIsStarting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-docker-bg border border-docker-border rounded-xl w-full max-w-lg p-5 shadow-2xl">
        <div className="flex items-center justify-between pb-3 border-b border-docker-border">
          <h3 className="text-xs font-bold text-docker-text flex items-center gap-2">
            <Hammer className="w-4 h-4 text-docker-blue" />
            <span>New Docker Build</span>
          </h3>
          <button onClick={onClose} className="text-docker-muted hover:text-docker-text">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4 text-xs">
          {/* Build Context Directory */}
          <div>
            <label className="block text-docker-muted mb-1 font-medium">Build Context Directory</label>
            <div className="flex items-center space-x-2">
              <input
                type="text"
                required
                placeholder="/path/to/project/containing/Dockerfile"
                value={contextPath}
                onChange={(e) => setContextPath(e.target.value)}
                className="flex-1 bg-docker-surface border border-docker-border rounded px-3 py-1.5 text-docker-text font-mono focus:outline-none focus:border-docker-blue"
              />
              <button
                type="button"
                onClick={handleSelectFolder}
                className="px-3 py-1.5 rounded bg-docker-surface hover:bg-docker-hover border border-docker-border text-docker-text flex items-center space-x-1.5 transition shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Browse...</span>
              </button>
            </div>
          </div>

          {/* Dockerfile Name */}
          <div>
            <label className="block text-docker-muted mb-1 font-medium">Dockerfile Name / Relative Path</label>
            <div className="flex items-center space-x-2">
              <FileCode className="w-4 h-4 text-docker-muted shrink-0" />
              <input
                type="text"
                placeholder="Dockerfile"
                value={dockerfileName}
                onChange={(e) => setDockerfileName(e.target.value)}
                className="flex-1 bg-docker-surface border border-docker-border rounded px-3 py-1.5 text-docker-text focus:outline-none focus:border-docker-blue"
              />
            </div>
          </div>

          {/* Tag */}
          <div>
            <label className="block text-docker-muted mb-1 font-medium">Target Image Tag</label>
            <input
              type="text"
              required
              placeholder="e.g. my-app:1.0.0 or myorg/backend:latest"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              className="w-full bg-docker-surface border border-docker-border rounded px-3 py-1.5 text-docker-text font-mono focus:outline-none focus:border-docker-blue"
            />
          </div>

          {/* No Cache */}
          <div className="flex items-center space-x-2 pt-1">
            <input
              type="checkbox"
              id="nocache-checkbox"
              checked={noCache}
              onChange={(e) => setNoCache(e.target.checked)}
              className="rounded bg-docker-surface border-docker-border text-docker-blue focus:ring-0"
            />
            <label htmlFor="nocache-checkbox" className="text-docker-text cursor-pointer select-none">
              Do not use cache when building the image (--no-cache)
            </label>
          </div>

          {/* Footer */}
          <div className="flex justify-end space-x-2 pt-4 border-t border-docker-border">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded bg-docker-surface hover:bg-docker-hover text-docker-muted hover:text-docker-text transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isStarting}
              className="px-4 py-1.5 rounded bg-docker-blue hover:bg-docker-blue/80 text-black font-semibold flex items-center space-x-1.5 transition"
            >
              <Hammer className="w-3.5 h-3.5" />
              <span>{isStarting ? 'Packaging context...' : 'Start Build'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
