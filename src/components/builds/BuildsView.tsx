import React, { useState, useEffect } from 'react';
import {
  Hammer,
  Plus,
  FolderOpen,
  CheckCircle2,
  XCircle,
  Clock,
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  RefreshCw,
  X,
  FileCode,
} from 'lucide-react';
import { BuildItem, DiskUsageCategory, NewBuildPayload } from '../../types/docker';
import { formatDuration, formatTimeAgo } from '../../utils/format';
import { ReclaimableBar } from '../resources/ReclaimableBar';

interface BuildsViewProps {
  builds: BuildItem[];
  diskUsageCategory?: DiskUsageCategory;
  diskUsageLoading?: boolean;
  onRefresh: () => void;
  onStartBuild: (payload: NewBuildPayload) => Promise<string>;
  onPruneBuildCache?: () => Promise<void>;
}

export const BuildsView: React.FC<BuildsViewProps> = ({
  builds,
  diskUsageCategory,
  diskUsageLoading,
  onRefresh,
  onStartBuild,
  onPruneBuildCache,
}) => {
  const [showNewBuildModal, setShowNewBuildModal] = useState(false);
  const [expandedBuildId, setExpandedBuildId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [fetchedLogs, setFetchedLogs] = useState<Record<string, string[]>>({});
  const [loadingLogsId, setLoadingLogsId] = useState<string | null>(null);

  const activeBuilds = builds.filter((b) => b.status === 'building');
  const completedBuilds = builds.filter((b) => b.status !== 'building');

  // Auto-expand first active build if any
  useEffect(() => {
    if (activeBuilds.length > 0 && !expandedBuildId) {
      setExpandedBuildId(activeBuilds[0].id);
    }
  }, [activeBuilds.length]);

  const getLogsForBuild = (build: BuildItem): string[] => {
    if (build.logs && build.logs.length > 0) return build.logs;
    return fetchedLogs[build.id] || [];
  };

  const handleToggleExpand = async (build: BuildItem) => {
    const nextId = expandedBuildId === build.id ? null : build.id;
    setExpandedBuildId(nextId);

    if (
      nextId &&
      build.source === 'buildx' &&
      build.buildxRef &&
      build.logs.length === 0 &&
      !fetchedLogs[build.id]
    ) {
      setLoadingLogsId(build.id);
      try {
        const lines = await window.dockerApi.getBuildLogs(build.buildxRef, build.builderName);
        setFetchedLogs((prev) => ({ ...prev, [build.id]: lines }));
      } catch (err: any) {
        setFetchedLogs((prev) => ({
          ...prev,
          [build.id]: [`Failed to load build logs: ${err?.message || 'Unknown error'}`],
        }));
      } finally {
        setLoadingLogsId((curr) => (curr === build.id ? null : curr));
      }
    }
  };

  const handleCopyLogs = (build: BuildItem) => {
    const logs = getLogsForBuild(build);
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

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-5 space-y-6">
        {/* Section 1: Active Builds */}
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-docker-muted mb-3 flex items-center space-x-2">
            <span className="w-2 h-2 rounded-full bg-docker-blue animate-ping" />
            <span>Active Builds & Step Execution ({activeBuilds.length})</span>
          </div>

          {activeBuilds.length === 0 ? (
            <div className="bg-docker-card border border-docker-border rounded-lg p-6 text-center text-xs text-docker-muted">
              No builds currently in progress. Start a new build or run `docker build` on host to see real-time steps here.
            </div>
          ) : (
            <div className="space-y-3">
              {activeBuilds.map((build) => {
                const stepPercent =
                  build.stepTotal && build.stepCurrent
                    ? Math.round((build.stepCurrent / build.stepTotal) * 100)
                    : null;

                return (
                  <div
                    key={build.id}
                    className="bg-docker-card border border-docker-blue/40 rounded-lg overflow-hidden shadow-lg"
                  >
                    {/* Header */}
                    <div className="p-4 bg-docker-hover/40 flex items-center justify-between border-b border-docker-border">
                      <div className="flex items-center space-x-3">
                        <div className="p-2 rounded bg-docker-blue/15 text-docker-blue">
                          <Hammer className="w-4 h-4 animate-bounce" />
                        </div>
                        <div>
                          <div className="flex items-center space-x-2">
                            <span className="font-bold text-sm text-docker-text">{build.tag}</span>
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

                      <div className="flex items-center space-x-3 text-xs">
                        <div className="flex items-center space-x-1 text-docker-muted">
                          <Clock className="w-3.5 h-3.5" />
                          <span>Started {formatTimeAgo(build.startTime)}</span>
                        </div>
                      </div>
                    </div>

                    {/* Step Progress & Status */}
                    <div className="px-4 py-3 bg-docker-surface/40 border-b border-docker-border">
                      <div className="flex items-center justify-between text-xs mb-1.5 font-mono">
                        <span className="text-docker-blue font-medium truncate max-w-xl">
                          {build.currentStep || 'Building...'}
                        </span>
                        {stepPercent !== null && (
                          <span className="text-docker-muted font-semibold">{stepPercent}%</span>
                        )}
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

                    {/* Live Logs Terminal Viewer */}
                    <div className="bg-[#13171d] p-3 max-h-56 overflow-y-auto font-mono text-[11px] text-zinc-300 space-y-1">
                      {build.logs.slice(-30).map((log, idx) => (
                        <div key={idx} className="leading-tight break-all text-zinc-300">
                          {log}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Section 2: Completed Builds History */}
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-docker-muted mb-3">
            Build History ({completedBuilds.length})
          </div>

          {completedBuilds.length === 0 ? (
            <div className="bg-docker-card border border-docker-border rounded-lg p-6 text-center text-xs text-docker-muted">
              No past builds recorded in this session.
            </div>
          ) : (
            <div className="bg-docker-card border border-docker-border rounded-lg overflow-hidden divide-y divide-docker-border/50">
              {completedBuilds.map((build) => {
                const isExpanded = expandedBuildId === build.id;
                const isSuccess = build.status === 'success';
                const buildLogs = getLogsForBuild(build);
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

                    {/* Expanded Log Output */}
                    {isExpanded && (
                      <div className="bg-[#13171d] border-t border-docker-border p-3">
                        <div className="flex items-center justify-between pb-2 mb-2 border-b border-docker-border/50 text-[11px] text-docker-muted">
                          <span className="font-mono">
                            {isLoadingLogs
                              ? 'Loading build logs from Docker Buildx...'
                              : `Full Build Log (${buildLogs.length} lines)`}
                          </span>
                          <button
                            onClick={() => handleCopyLogs(build)}
                            disabled={isLoadingLogs || buildLogs.length === 0}
                            className="px-2 py-0.5 rounded bg-docker-surface hover:bg-docker-hover text-docker-text flex items-center space-x-1 disabled:opacity-50"
                          >
                            {copiedId === build.id ? <Check className="w-3 h-3 text-green-400" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedId === build.id ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                        <div className="max-h-64 overflow-y-auto font-mono text-[11px] text-zinc-300 space-y-0.5 select-text">
                          {isLoadingLogs ? (
                            <div className="text-docker-muted py-2">Loading logs...</div>
                          ) : (
                            buildLogs.map((log, idx) => (
                              <div key={idx} className="leading-snug break-all">
                                {log}
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* New Build Modal */}
      {showNewBuildModal && (
        <NewBuildModal
          onClose={() => setShowNewBuildModal(false)}
          onStart={async (payload) => {
            const buildId = await onStartBuild(payload);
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
