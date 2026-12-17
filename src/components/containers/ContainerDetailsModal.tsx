import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  X,
  Play,
  Square,
  RotateCw,
  Trash2,
  FileText,
  Code2,
  Terminal as TerminalIcon,
  Activity,
  Download,
  Copy,
  Check,
  HardDrive,
  FolderTree,
  Folder,
  File,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  RefreshCw,
  ExternalLink,
  AlertCircle,
} from 'lucide-react';
import {
  ContainerItem,
  ContainerInspectData,
  ContainerStatsData,
  ContainerFileItem,
  StatsHistoryPoint,
  StatsTimeRange,
} from '../../types/docker';
import { formatBytes, formatBytesPerSec } from '../../utils/format';
import { XTermTerminal } from '../terminal/XTermTerminal';
import { MetricAreaChart } from '../resources/MetricAreaChart';
import { Terminal } from '@xterm/xterm';

interface ContainerDetailsModalProps {
  container: ContainerItem;
  initialTab?: TabType;
  onClose: () => void;
  onAction: (action: 'start' | 'stop' | 'restart' | 'remove', id: string) => Promise<void>;
}

type TabType = 'logs' | 'inspect' | 'mounts' | 'files' | 'terminal' | 'stats';

export const ContainerDetailsModal: React.FC<ContainerDetailsModalProps> = ({
  container,
  initialTab = 'logs',
  onClose,
  onAction,
}) => {
  const [activeTab, setActiveTab] = useState<TabType>(initialTab);
  const [inspectData, setInspectData] = useState<ContainerInspectData | null>(null);
  const [inspectFilter, setInspectFilter] = useState<'all' | 'env' | 'network' | 'mounts'>('all');
  const [copiedInspect, setCopiedInspect] = useState(false);
  const [loadingAction, setLoadingAction] = useState<string | null>(null);

  // Logs state
  const logsTermRef = useRef<Terminal | null>(null);
  const rawLogsRef = useRef<string[]>([]);

  // Terminal state
  const execTermRef = useRef<Terminal | null>(null);
  const execSessionIdRef = useRef<string | null>(null);
  const [execSessionId, setExecSessionId] = useState<string | null>(null);
  const [selectedShell, setSelectedShell] = useState<string>('auto');
  const [detectedShell, setDetectedShell] = useState<string | null>(null);
  const [terminalKey, setTerminalKey] = useState<number>(0);
  const [execError, setExecError] = useState<string | null>(null);

  // Stats state
  const [statsTimeRange, setStatsTimeRange] = useState<StatsTimeRange>('15m');
  const [statsHistory, setStatsHistory] = useState<StatsHistoryPoint[]>([]);
  const [latestLiveStats, setLatestLiveStats] = useState<ContainerStatsData | null>(null);

  // Files Browser state
  const [currentDirPath, setCurrentDirPath] = useState<string>('/');
  const [pathInput, setPathInput] = useState<string>('/');
  const [filesList, setFilesList] = useState<ContainerFileItem[]>([]);
  const [loadingFiles, setLoadingFiles] = useState<boolean>(false);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<{ path: string; name: string; content: string } | null>(null);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);

  // Handle ESC key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !previewFile) onClose();
      if (e.key === 'Escape' && previewFile) setPreviewFile(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, previewFile]);

  // Load inspect data
  useEffect(() => {
    let isMounted = true;
    window.dockerApi.inspectContainer(container.id).then((data) => {
      if (isMounted) setInspectData(data);
    }).catch(console.error);

    return () => {
      isMounted = false;
    };
  }, [container.id]);

  // Stream Logs when activeTab === 'logs'
  useEffect(() => {
    if (activeTab !== 'logs') return;

    rawLogsRef.current = [];
    if (logsTermRef.current) {
      logsTermRef.current.clear();
      logsTermRef.current.writeln('\x1b[36m--- Connected to live container log stream ---\x1b[0m\r\n');
    }

    const cleanup = window.dockerApi.streamContainerLogs(container.id, (chunk) => {
      rawLogsRef.current.push(chunk);
      if (logsTermRef.current) {
        logsTermRef.current.write(chunk);
      }
    });

    return () => {
      cleanup();
    };
  }, [activeTab, container.id]);

  // Exec Interactive Terminal when activeTab === 'terminal'
  useEffect(() => {
    if (activeTab !== 'terminal' || container.state !== 'running') return;

    let cleanupData: (() => void) | null = null;
    let currentSession: string | null = null;
    setExecError(null);

    async function initExec() {
      try {
        const shellToUse = selectedShell === 'auto' ? undefined : selectedShell;
        const session = await window.dockerApi.startContainerExec(container.id, shellToUse);
        currentSession = session.sessionId;
        execSessionIdRef.current = session.sessionId;
        setExecSessionId(session.sessionId);
        if (session.shell) {
          setDetectedShell(session.shell);
        }

        cleanupData = window.dockerApi.onExecData(session.sessionId, (data) => {
          if (execTermRef.current) {
            execTermRef.current.write(data);
          }
        });

        // Focus terminal once connected
        setTimeout(() => {
          execTermRef.current?.focus();
        }, 60);
      } catch (err: any) {
        console.error('Exec start error:', err);
        setExecError(err.message || 'Failed to start shell');
        if (execTermRef.current) {
          execTermRef.current.writeln(`\r\n\x1b[31mFailed to launch interactive shell: ${err.message}\x1b[0m\r\n`);
        }
      }
    }

    // Small delay to allow XTerm DOM mount
    const timer = setTimeout(initExec, 100);

    return () => {
      clearTimeout(timer);
      if (cleanupData) cleanupData();
      if (currentSession) {
        window.dockerApi.stopContainerExec(currentSession);
      }
      execSessionIdRef.current = null;
      setExecSessionId(null);
      setDetectedShell(null);
    };
  }, [activeTab, container.id, container.state, selectedShell, terminalKey]);

  // Stats history + live stream when activeTab === 'stats'
  useEffect(() => {
    if (activeTab !== 'stats' || container.state !== 'running') return;

    let isMounted = true;
    const rangeMs =
      statsTimeRange === '1m'
        ? 60_000
        : statsTimeRange === '5m'
        ? 300_000
        : statsTimeRange === '1h'
        ? 3_600_000
        : 900_000;

    window.dockerApi
      .getStatsHistory(container.id, statsTimeRange)
      .then((points) => {
        if (isMounted) setStatsHistory(points);
      })
      .catch(console.error);

    const cleanup = window.dockerApi.streamContainerStats(container.id, (stats) => {
      if (!isMounted) return;
      setLatestLiveStats(stats);
      const point: StatsHistoryPoint = {
        timestamp: stats.timestamp,
        cpuPercent: stats.cpuPercent,
        memoryBytes: stats.memoryUsage,
        memoryLimit: stats.memoryLimit,
        netRxRate: stats.netRxRate ?? 0,
        netTxRate: stats.netTxRate ?? 0,
        blockReadRate: stats.blockReadRate ?? 0,
        blockWriteRate: stats.blockWriteRate ?? 0,
        netInput: stats.netInput,
        netOutput: stats.netOutput,
        blockInput: stats.blockInput,
        blockOutput: stats.blockOutput,
        pids: stats.pids,
      };
      setStatsHistory((prev) => {
        const cutoff = stats.timestamp - rangeMs;
        const next = prev.filter((p) => p.timestamp >= cutoff);
        next.push(point);
        return next;
      });
    });

    return () => {
      isMounted = false;
      cleanup();
    };
  }, [activeTab, container.id, container.state, statsTimeRange]);

  // Files tab loader
  const loadDirectory = async (dirPath: string) => {
    if (container.state !== 'running') return;
    setLoadingFiles(true);
    setFilesError(null);
    try {
      const items = await window.dockerApi.listContainerFiles(container.id, dirPath);
      setFilesList(items);
      setCurrentDirPath(dirPath);
      setPathInput(dirPath);
    } catch (err: any) {
      setFilesError(err.message || 'Failed to list directory contents');
    } finally {
      setLoadingFiles(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'files' && container.state === 'running') {
      loadDirectory(currentDirPath);
    }
  }, [activeTab, container.id, container.state]);

  const handleNavigateUp = () => {
    if (currentDirPath === '/' || !currentDirPath) return;
    const parts = currentDirPath.split('/').filter(Boolean);
    parts.pop();
    const parent = parts.length === 0 ? '/' : `/${parts.join('/')}`;
    loadDirectory(parent);
  };

  const handleFileClick = async (file: ContainerFileItem) => {
    if (file.isDirectory) {
      loadDirectory(file.path);
    } else {
      // Preview file contents
      setPreviewLoading(true);
      try {
        const content = await window.dockerApi.readContainerFile(container.id, file.path);
        setPreviewFile({ path: file.path, name: file.name, content });
      } catch (err: any) {
        alert(`Failed to read file: ${err.message}`);
      } finally {
        setPreviewLoading(false);
      }
    }
  };

  const handleActionClick = async (action: 'start' | 'stop' | 'restart' | 'remove') => {
    setLoadingAction(action);
    try {
      await onAction(action, container.id);
      if (action === 'remove') {
        onClose();
      }
    } catch (err: any) {
      alert(`Action failed: ${err.message}`);
    } finally {
      setLoadingAction(null);
    }
  };

  const handleDownloadLogs = () => {
    const text = rawLogsRef.current.join('');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${container.name}-logs.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleClearLogs = () => {
    if (logsTermRef.current) {
      logsTermRef.current.clear();
    }
    rawLogsRef.current = [];
  };

  const handleCopyInspect = () => {
    if (!inspectData) return;
    navigator.clipboard.writeText(JSON.stringify(inspectData.raw, null, 2));
    setCopiedInspect(true);
    setTimeout(() => setCopiedInspect(false), 2000);
  };

  const getInspectFilteredContent = () => {
    if (!inspectData) return null;
    switch (inspectFilter) {
      case 'env': {
        const env = inspectData.config?.env || [];
        return [...env].sort((a, b) => a.localeCompare(b));
      }
      case 'network':
        return inspectData.networkSettings;
      case 'mounts': {
        const m = inspectData.mounts || [];
        return [...m].sort((a, b) => (a.destination || '').localeCompare(b.destination || ''));
      }
      default:
        return inspectData.raw;
    }
  };

  type MountSortKey = 'type' | 'source' | 'destination' | 'rw' | 'driver';
  const [mountSortKey, setMountSortKey] = useState<MountSortKey>('destination');
  const [mountSortOrder, setMountSortOrder] = useState<'asc' | 'desc'>('asc');

  const handleMountSort = (key: MountSortKey) => {
    if (mountSortKey === key) {
      setMountSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setMountSortKey(key);
      setMountSortOrder('asc');
    }
  };

  const mounts = useMemo(() => {
    return inspectData?.mounts || [];
  }, [inspectData]);

  const sortedMounts = useMemo(() => {
    return [...mounts].sort((a, b) => {
      let cmp = 0;
      if (mountSortKey === 'type') cmp = (a.type || '').localeCompare(b.type || '');
      else if (mountSortKey === 'source') cmp = (a.source || '').localeCompare(b.source || '');
      else if (mountSortKey === 'destination') cmp = (a.destination || '').localeCompare(b.destination || '');
      else if (mountSortKey === 'rw') cmp = (a.rw ? 'rw' : 'ro').localeCompare(b.rw ? 'rw' : 'ro');
      else if (mountSortKey === 'driver') cmp = (a.driver || a.mode || '').localeCompare(b.driver || b.mode || '');
      return mountSortOrder === 'asc' ? cmp : -cmp;
    });
  }, [mounts, mountSortKey, mountSortOrder]);

  type FileSortKey = 'name' | 'size' | 'permissions' | 'owner' | 'date';
  const [fileSortKey, setFileSortKey] = useState<FileSortKey>('name');
  const [fileSortOrder, setFileSortOrder] = useState<'asc' | 'desc'>('asc');

  const handleFileSort = (key: FileSortKey) => {
    if (fileSortKey === key) {
      setFileSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setFileSortKey(key);
      setFileSortOrder('asc');
    }
  };

  const sortedFiles = useMemo(() => {
    return [...filesList].sort((a, b) => {
      if (a.isDirectory && !b.isDirectory) return -1;
      if (!a.isDirectory && b.isDirectory) return 1;

      let cmp = 0;
      if (fileSortKey === 'name') cmp = a.name.localeCompare(b.name);
      else if (fileSortKey === 'size') cmp = (a.size || 0) - (b.size || 0);
      else if (fileSortKey === 'permissions') cmp = (a.permissions || '').localeCompare(b.permissions || '');
      else if (fileSortKey === 'owner') cmp = (`${a.owner}:${a.group}`).localeCompare(`${b.owner}:${b.group}`);
      else if (fileSortKey === 'date') cmp = (a.date || '').localeCompare(b.date || '');

      return fileSortOrder === 'asc' ? cmp : -cmp;
    });
  }, [filesList, fileSortKey, fileSortOrder]);

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-docker-bg border border-docker-border rounded-xl w-[95vw] max-w-6xl h-[92vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Top Header */}
        <div className="h-14 bg-docker-surface border-b border-docker-border px-5 flex items-center justify-between shrink-0">
          <div className="flex items-center space-x-3">
            <span
              className={`w-3 h-3 rounded-full shrink-0 ${
                container.state === 'running'
                  ? 'bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.6)]'
                  : container.state === 'restarting'
                  ? 'bg-amber-500'
                  : 'bg-zinc-500'
              }`}
            />
            <div>
              <div className="flex items-center space-x-2">
                <h2 className="text-sm font-bold text-docker-text tracking-tight">{container.name}</h2>
                <span className="text-xs font-mono text-docker-muted">({container.shortId})</span>
              </div>
              <p className="text-[11px] text-docker-muted truncate max-w-md">{container.image}</p>
            </div>
          </div>

          {/* Quick Actions & Close */}
          <div className="flex items-center space-x-2">
            {container.state === 'running' ? (
              <>
                <button
                  disabled={loadingAction !== null}
                  onClick={() => handleActionClick('stop')}
                  className="px-2.5 py-1 text-xs rounded bg-docker-card hover:bg-docker-hover text-amber-400 border border-docker-border flex items-center space-x-1.5 transition"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Stop</span>
                </button>
                <button
                  disabled={loadingAction !== null}
                  onClick={() => handleActionClick('restart')}
                  className="px-2.5 py-1 text-xs rounded bg-docker-card hover:bg-docker-hover text-docker-blue border border-docker-border flex items-center space-x-1.5 transition"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>Restart</span>
                </button>
              </>
            ) : (
              <button
                disabled={loadingAction !== null}
                onClick={() => handleActionClick('start')}
                className="px-2.5 py-1 text-xs rounded bg-docker-blue hover:bg-docker-blue/80 text-black font-semibold flex items-center space-x-1.5 transition"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Start</span>
              </button>
            )}

            <button
              disabled={loadingAction !== null}
              onClick={() => handleActionClick('remove')}
              className="px-2.5 py-1 text-xs rounded bg-docker-card hover:bg-red-500/20 text-docker-muted hover:text-red-400 border border-docker-border flex items-center space-x-1.5 transition"
              title="Delete container"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>

            <div className="h-5 w-[1px] bg-docker-border mx-1" />

            <button
              onClick={onClose}
              className="p-1.5 rounded-md hover:bg-docker-hover text-docker-muted hover:text-docker-text transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="h-10 bg-docker-bg border-b border-docker-border px-5 flex items-center space-x-6 text-xs font-medium shrink-0">
          <button
            onClick={() => setActiveTab('logs')}
            className={`h-full flex items-center space-x-2 border-b-2 transition ${
              activeTab === 'logs'
                ? 'border-docker-blue text-docker-blue font-semibold'
                : 'border-transparent text-docker-muted hover:text-docker-text'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Logs</span>
          </button>

          <button
            onClick={() => setActiveTab('inspect')}
            className={`h-full flex items-center space-x-2 border-b-2 transition ${
              activeTab === 'inspect'
                ? 'border-docker-blue text-docker-blue font-semibold'
                : 'border-transparent text-docker-muted hover:text-docker-text'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>Inspect</span>
          </button>

          <button
            onClick={() => setActiveTab('mounts')}
            className={`h-full flex items-center space-x-2 border-b-2 transition ${
              activeTab === 'mounts'
                ? 'border-docker-blue text-docker-blue font-semibold'
                : 'border-transparent text-docker-muted hover:text-docker-text'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>Bind Mounts & Volumes</span>
            {mounts.length > 0 && (
              <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-docker-hover text-docker-muted">
                {mounts.length}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('files')}
            className={`h-full flex items-center space-x-2 border-b-2 transition ${
              activeTab === 'files'
                ? 'border-docker-blue text-docker-blue font-semibold'
                : 'border-transparent text-docker-muted hover:text-docker-text'
            }`}
          >
            <FolderTree className="w-3.5 h-3.5" />
            <span>Files</span>
            {container.state !== 'running' && (
              <span className="text-[10px] text-zinc-500">(stopped)</span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('terminal')}
            className={`h-full flex items-center space-x-2 border-b-2 transition ${
              activeTab === 'terminal'
                ? 'border-docker-blue text-docker-blue font-semibold'
                : 'border-transparent text-docker-muted hover:text-docker-text'
            }`}
          >
            <TerminalIcon className="w-3.5 h-3.5" />
            <span>Terminal</span>
            {container.state !== 'running' && (
              <span className="text-[10px] text-zinc-500">(stopped)</span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('stats')}
            className={`h-full flex items-center space-x-2 border-b-2 transition ${
              activeTab === 'stats'
                ? 'border-docker-blue text-docker-blue font-semibold'
                : 'border-transparent text-docker-muted hover:text-docker-text'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Stats</span>
            {container.state !== 'running' && (
              <span className="text-[10px] text-zinc-500">(stopped)</span>
            )}
          </button>
        </div>

        {/* Tab Content Body */}
        <div className="flex-1 bg-docker-bg overflow-hidden relative select-text">
          {/* TAB: LOGS */}
          {activeTab === 'logs' && (
            <div className="h-full flex flex-col">
              <div className="h-9 bg-docker-surface/50 border-b border-docker-border px-3 flex items-center justify-between text-xs shrink-0">
                <div className="flex items-center space-x-2">
                  <div className="flex items-center space-x-1.5 text-docker-muted text-[11px]">
                    <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
                    <span>Live streaming</span>
                  </div>
                </div>

                <div className="flex items-center space-x-2">
                  <button
                    onClick={handleClearLogs}
                    className="px-2 py-0.5 rounded bg-docker-card hover:bg-docker-hover text-docker-muted hover:text-docker-text border border-docker-border text-[11px] flex items-center space-x-1 transition"
                  >
                    <span>Clear</span>
                  </button>
                  <button
                    onClick={handleDownloadLogs}
                    className="px-2 py-0.5 rounded bg-docker-card hover:bg-docker-hover text-docker-muted hover:text-docker-text border border-docker-border text-[11px] flex items-center space-x-1 transition"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download</span>
                  </button>
                </div>
              </div>

              <div className="flex-1 bg-[#13171d] overflow-hidden">
                <XTermTerminal
                  onInit={(term) => {
                    logsTermRef.current = term;
                  }}
                />
              </div>
            </div>
          )}

          {/* TAB: INSPECT */}
          {activeTab === 'inspect' && (
            <div className="h-full flex flex-col">
              <div className="h-9 bg-docker-surface/50 border-b border-docker-border px-4 flex items-center justify-between text-xs shrink-0">
                <div className="flex items-center space-x-2">
                  {(['all', 'env', 'network', 'mounts'] as const).map((mode) => (
                    <button
                      key={mode}
                      onClick={() => setInspectFilter(mode)}
                      className={`px-2.5 py-1 rounded text-xs transition capitalize ${
                        inspectFilter === mode
                          ? 'bg-docker-blue text-black font-semibold'
                          : 'text-docker-muted hover:text-docker-text bg-docker-surface hover:bg-docker-hover'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>

                <button
                  onClick={handleCopyInspect}
                  className="px-2.5 py-1 rounded bg-docker-surface hover:bg-docker-hover border border-docker-border text-docker-muted hover:text-docker-text text-xs flex items-center space-x-1.5 transition"
                >
                  {copiedInspect ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedInspect ? 'Copied!' : 'Copy JSON'}</span>
                </button>
              </div>

              <div className="flex-1 overflow-auto p-4 font-mono text-xs">
                {inspectData ? (
                  <pre className="text-zinc-300 leading-relaxed bg-docker-card/60 p-4 rounded-lg border border-docker-border/80 select-text">
                    {JSON.stringify(getInspectFilteredContent(), null, 2)}
                  </pre>
                ) : (
                  <div className="flex items-center justify-center h-full text-docker-muted">
                    Loading inspect data...
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB: BIND MOUNTS & VOLUMES */}
          {activeTab === 'mounts' && (
            <div className="h-full overflow-y-auto p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-docker-text flex items-center gap-2">
                    <HardDrive className="w-4 h-4 text-docker-blue" />
                    <span>Mounted Directories and Volumes ({mounts.length})</span>
                  </h3>
                  <p className="text-xs text-docker-muted mt-0.5">
                    Storage devices, host directory bindings, and named volumes mounted inside this container.
                  </p>
                </div>
              </div>

              {mounts.length === 0 ? (
                <div className="bg-docker-card border border-docker-border rounded-lg p-8 text-center text-xs text-docker-muted">
                  No volumes or bind mounts attached to this container.
                </div>
              ) : (
                <div className="bg-docker-card border border-docker-border rounded-lg overflow-hidden">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-docker-border bg-docker-hover/30 text-docker-muted uppercase text-[10px] font-semibold tracking-wider">
                        <th
                          onClick={() => handleMountSort('type')}
                          className="px-4 py-2.5 cursor-pointer hover:text-white select-none transition group"
                        >
                          <div className="flex items-center space-x-1">
                            <span>Type</span>
                            {mountSortKey === 'type' ? (
                              mountSortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-docker-blue" /> : <ArrowDown className="w-3 h-3 text-docker-blue" />
                            ) : (
                              <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                            )}
                          </div>
                        </th>
                        <th
                          onClick={() => handleMountSort('source')}
                          className="px-4 py-2.5 cursor-pointer hover:text-white select-none transition group"
                        >
                          <div className="flex items-center space-x-1">
                            <span>Host Source</span>
                            {mountSortKey === 'source' ? (
                              mountSortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-docker-blue" /> : <ArrowDown className="w-3 h-3 text-docker-blue" />
                            ) : (
                              <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                            )}
                          </div>
                        </th>
                        <th
                          onClick={() => handleMountSort('destination')}
                          className="px-4 py-2.5 cursor-pointer hover:text-white select-none transition group"
                        >
                          <div className="flex items-center space-x-1">
                            <span>Container Destination</span>
                            {mountSortKey === 'destination' ? (
                              mountSortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-docker-blue" /> : <ArrowDown className="w-3 h-3 text-docker-blue" />
                            ) : (
                              <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                            )}
                          </div>
                        </th>
                        <th
                          onClick={() => handleMountSort('rw')}
                          className="px-4 py-2.5 cursor-pointer hover:text-white select-none transition group"
                        >
                          <div className="flex items-center space-x-1">
                            <span>Access Mode</span>
                            {mountSortKey === 'rw' ? (
                              mountSortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-docker-blue" /> : <ArrowDown className="w-3 h-3 text-docker-blue" />
                            ) : (
                              <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                            )}
                          </div>
                        </th>
                        <th
                          onClick={() => handleMountSort('driver')}
                          className="px-4 py-2.5 cursor-pointer hover:text-white select-none transition group"
                        >
                          <div className="flex items-center space-x-1">
                            <span>Driver / Mode</span>
                            {mountSortKey === 'driver' ? (
                              mountSortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-docker-blue" /> : <ArrowDown className="w-3 h-3 text-docker-blue" />
                            ) : (
                              <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                            )}
                          </div>
                        </th>
                        <th className="px-4 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-docker-border/50 text-docker-text">
                      {sortedMounts.map((m, idx) => (
                        <tr key={idx} className="hover:bg-docker-hover/40 transition">
                          <td className="px-4 py-3">
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded font-mono uppercase font-semibold ${
                                m.type === 'bind'
                                  ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                                  : m.type === 'volume'
                                  ? 'bg-purple-500/20 text-purple-400 border border-purple-500/30'
                                  : 'bg-zinc-700 text-zinc-300'
                              }`}
                            >
                              {m.type}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono text-zinc-300">
                            <div className="flex items-center space-x-1.5 max-w-sm truncate" title={m.source}>
                              <span className="truncate">{m.source}</span>
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-docker-blue">
                            <span className="font-semibold">{m.destination}</span>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
                                m.rw
                                  ? 'bg-green-500/15 text-green-400 border border-green-500/30'
                                  : 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                              }`}
                            >
                              {m.rw ? 'Read / Write' : 'Read-only'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-docker-muted font-mono">
                            {m.driver || m.mode || 'default'}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="flex items-center justify-end space-x-2">
                              {m.type === 'bind' && (
                                <button
                                  onClick={() => window.dockerApi.openHostPath(m.source)}
                                  className="px-2 py-1 rounded bg-docker-surface hover:bg-docker-hover border border-docker-border text-docker-muted hover:text-docker-text text-[11px] flex items-center space-x-1 transition"
                                  title="Open Host Directory"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>Open Host</span>
                                </button>
                              )}
                              <button
                                onClick={() => {
                                  setActiveTab('files');
                                  loadDirectory(m.destination);
                                }}
                                className="px-2 py-1 rounded bg-docker-surface hover:bg-docker-hover border border-docker-border text-docker-blue text-[11px] flex items-center space-x-1 transition"
                                title="Explore in Files tab"
                              >
                                <FolderTree className="w-3 h-3" />
                                <span>Explore Files</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB: FILES (Container Filesystem Browser) */}
          {activeTab === 'files' && (
            <div className="h-full flex flex-col">
              {container.state !== 'running' ? (
                <div className="flex-1 flex flex-col items-center justify-center text-docker-muted space-y-3">
                  <FolderTree className="w-12 h-12 text-zinc-600" />
                  <p className="text-sm">Container is stopped. Start container to browse its filesystem.</p>
                </div>
              ) : (
                <>
                  {/* Path & Navigation Bar */}
                  <div className="h-10 bg-docker-surface border-b border-docker-border px-4 flex items-center justify-between text-xs shrink-0">
                    <div className="flex items-center space-x-2 flex-1 max-w-xl">
                      <button
                        onClick={handleNavigateUp}
                        disabled={currentDirPath === '/' || loadingFiles}
                        className="p-1 rounded bg-docker-card hover:bg-docker-hover disabled:opacity-40 text-docker-muted hover:text-docker-text transition"
                        title="Up one level"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          loadDirectory(pathInput);
                        }}
                        className="flex-1 flex items-center"
                      >
                        <input
                          type="text"
                          value={pathInput}
                          onChange={(e) => setPathInput(e.target.value)}
                          className="w-full bg-docker-bg border border-docker-border rounded px-2.5 py-1 text-xs font-mono text-docker-text focus:outline-none focus:border-docker-blue"
                          placeholder="/path/in/container"
                        />
                      </form>
                    </div>

                    <div className="flex items-center space-x-2">
                      <button
                        onClick={() => loadDirectory(currentDirPath)}
                        disabled={loadingFiles}
                        className="p-1.5 rounded bg-docker-card hover:bg-docker-hover text-docker-muted hover:text-docker-text transition"
                        title="Refresh directory"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
                      </button>
                      {previewLoading && (
                        <span className="text-[11px] text-docker-blue animate-pulse">Reading file...</span>
                      )}
                    </div>
                  </div>

                  {/* Files Table */}
                  <div className="flex-1 overflow-y-auto p-4">
                    {filesError ? (
                      <div className="p-4 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-xs">
                        {filesError}
                      </div>
                    ) : loadingFiles ? (
                      <div className="flex items-center justify-center h-48 text-docker-muted text-xs font-mono">
                        Loading directory contents...
                      </div>
                    ) : filesList.length === 0 ? (
                      <div className="flex flex-col items-center justify-center h-48 text-docker-muted text-xs">
                        Directory is empty.
                      </div>
                    ) : (
                      <div className="bg-docker-card border border-docker-border rounded-lg overflow-hidden">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-docker-border bg-docker-hover/30 text-docker-muted uppercase text-[10px] font-semibold tracking-wider">
                              <th
                                onClick={() => handleFileSort('name')}
                                className="px-4 py-2 cursor-pointer hover:text-white select-none transition group"
                              >
                                <div className="flex items-center space-x-1">
                                  <span>Name</span>
                                  {fileSortKey === 'name' ? (
                                    fileSortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-docker-blue" /> : <ArrowDown className="w-3 h-3 text-docker-blue" />
                                  ) : (
                                    <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                                  )}
                                </div>
                              </th>
                              <th
                                onClick={() => handleFileSort('size')}
                                className="px-4 py-2 cursor-pointer hover:text-white select-none transition group"
                              >
                                <div className="flex items-center space-x-1">
                                  <span>Size</span>
                                  {fileSortKey === 'size' ? (
                                    fileSortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-docker-blue" /> : <ArrowDown className="w-3 h-3 text-docker-blue" />
                                  ) : (
                                    <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                                  )}
                                </div>
                              </th>
                              <th
                                onClick={() => handleFileSort('permissions')}
                                className="px-4 py-2 cursor-pointer hover:text-white select-none transition group"
                              >
                                <div className="flex items-center space-x-1">
                                  <span>Permissions</span>
                                  {fileSortKey === 'permissions' ? (
                                    fileSortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-docker-blue" /> : <ArrowDown className="w-3 h-3 text-docker-blue" />
                                  ) : (
                                    <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                                  )}
                                </div>
                              </th>
                              <th
                                onClick={() => handleFileSort('owner')}
                                className="px-4 py-2 cursor-pointer hover:text-white select-none transition group"
                              >
                                <div className="flex items-center space-x-1">
                                  <span>Owner : Group</span>
                                  {fileSortKey === 'owner' ? (
                                    fileSortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-docker-blue" /> : <ArrowDown className="w-3 h-3 text-docker-blue" />
                                  ) : (
                                    <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                                  )}
                                </div>
                              </th>
                              <th
                                onClick={() => handleFileSort('date')}
                                className="px-4 py-2 cursor-pointer hover:text-white select-none transition group"
                              >
                                <div className="flex items-center space-x-1">
                                  <span>Modified</span>
                                  {fileSortKey === 'date' ? (
                                    fileSortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-docker-blue" /> : <ArrowDown className="w-3 h-3 text-docker-blue" />
                                  ) : (
                                    <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                                  )}
                                </div>
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-docker-border/50 text-docker-text">
                            {sortedFiles.map((item, idx) => (
                              <tr
                                key={idx}
                                onClick={() => handleFileClick(item)}
                                className="hover:bg-docker-hover/60 cursor-pointer transition select-none group"
                              >
                                <td className="px-4 py-2 flex items-center space-x-2.5">
                                  {item.isDirectory ? (
                                    <Folder className="w-4 h-4 text-docker-blue shrink-0 fill-docker-blue/20" />
                                  ) : (
                                    <File className="w-4 h-4 text-zinc-400 shrink-0" />
                                  )}
                                  <span className={`font-mono text-xs ${item.isDirectory ? 'text-docker-text font-medium group-hover:text-docker-blue' : 'text-zinc-300'}`}>
                                    {item.name}
                                  </span>
                                </td>
                                <td className="px-4 py-2 font-mono text-docker-muted text-[11px]">
                                  {item.isDirectory ? '-' : formatBytes(item.size)}
                                </td>
                                <td className="px-4 py-2 font-mono text-zinc-500 text-[11px]">
                                  {item.permissions}
                                </td>
                                <td className="px-4 py-2 font-mono text-zinc-500 text-[11px]">
                                  {item.owner}:{item.group}
                                </td>
                                <td className="px-4 py-2 font-mono text-docker-muted text-[11px]">
                                  {item.date}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB: TERMINAL */}
          {activeTab === 'terminal' && (
            <div className="h-full flex flex-col">
              {container.state !== 'running' ? (
                <div className="flex-1 flex flex-col items-center justify-center text-docker-muted space-y-3">
                  <TerminalIcon className="w-12 h-12 text-zinc-600" />
                  <p className="text-sm">Container is stopped. Start container to open interactive terminal.</p>
                  <button
                    onClick={() => handleActionClick('start')}
                    className="px-3 py-1.5 rounded bg-docker-blue text-black font-semibold text-xs flex items-center space-x-1.5"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Start Container</span>
                  </button>
                </div>
              ) : (
                <>
                  {/* Terminal Toolbar */}
                  <div className="h-9 bg-docker-surface border-b border-docker-border px-4 flex items-center justify-between text-xs shrink-0">
                    <div className="flex items-center space-x-2">
                      <span className="text-docker-muted text-[11px]">Shell:</span>
                      <select
                        value={selectedShell}
                        onChange={(e) => {
                          setSelectedShell(e.target.value);
                          setTerminalKey((k) => k + 1);
                        }}
                        className="bg-docker-bg border border-docker-border rounded px-2 py-0.5 text-docker-text text-xs focus:outline-none"
                      >
                        <option value="auto">Auto-detect</option>
                        <option value="/bin/bash">/bin/bash</option>
                        <option value="/bin/sh">/bin/sh</option>
                        <option value="sh">sh</option>
                        <option value="/bin/ash">/bin/ash</option>
                      </select>
                      {detectedShell && (
                        <span className="text-[10px] text-docker-blue bg-docker-blue/10 px-2 py-0.5 rounded border border-docker-blue/20 font-mono">
                          active: {detectedShell}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center space-x-2">
                      <button
                        onClick={() => {
                          if (execTermRef.current) execTermRef.current.clear();
                          setTerminalKey((k) => k + 1);
                        }}
                        className="px-2 py-0.5 rounded bg-docker-card hover:bg-docker-hover text-docker-text border border-docker-border text-[11px] flex items-center space-x-1 transition"
                        title="Reconnect Shell"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Reconnect</span>
                      </button>
                    </div>
                  </div>

                  {/* Terminal Canvas */}
                  {execError && (
                    <div className="bg-red-500/10 border-b border-red-500/20 px-4 py-2 text-xs text-red-400 flex items-center space-x-2 shrink-0">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{execError}</span>
                    </div>
                  )}
                  <div className="flex-1 bg-[#13171d] overflow-hidden select-text">
                    <XTermTerminal
                      key={terminalKey}
                      onInit={(term) => {
                        execTermRef.current = term;
                        term.focus();
                      }}
                      onData={(data) => {
                        const sid = execSessionIdRef.current || execSessionId;
                        if (sid) {
                          window.dockerApi.sendExecInput(sid, data);
                        }
                      }}
                      onResize={(cols, rows) => {
                        const sid = execSessionIdRef.current || execSessionId;
                        if (sid) {
                          window.dockerApi.resizeExec(sid, cols, rows);
                        }
                      }}
                    />
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB: STATS */}
          {activeTab === 'stats' && (
            <div className="h-full overflow-y-auto p-6 space-y-5">
              {container.state !== 'running' ? (
                <div className="flex flex-col items-center justify-center h-64 text-docker-muted space-y-3">
                  <Activity className="w-12 h-12 text-zinc-600" />
                  <p className="text-sm">Container is stopped. Live stats require a running container.</p>
                </div>
              ) : (() => {
                const lastPt = statsHistory[statsHistory.length - 1];
                const cpuVal = latestLiveStats?.cpuPercent ?? lastPt?.cpuPercent ?? 0;
                const memVal = latestLiveStats?.memoryUsage ?? lastPt?.memoryBytes ?? 0;
                const memLim = latestLiveStats?.memoryLimit ?? lastPt?.memoryLimit ?? 0;
                const memPct = memLim > 0 ? Math.min(100, (memVal / memLim) * 100) : 0;
                const netRx = latestLiveStats?.netRxRate ?? lastPt?.netRxRate ?? 0;
                const netTx = latestLiveStats?.netTxRate ?? lastPt?.netTxRate ?? 0;
                const netIn = latestLiveStats?.netInput ?? lastPt?.netInput ?? 0;
                const netOut = latestLiveStats?.netOutput ?? lastPt?.netOutput ?? 0;
                const blkR = latestLiveStats?.blockReadRate ?? lastPt?.blockReadRate ?? 0;
                const blkW = latestLiveStats?.blockWriteRate ?? lastPt?.blockWriteRate ?? 0;
                const blkIn = latestLiveStats?.blockInput ?? lastPt?.blockInput ?? 0;
                const blkOut = latestLiveStats?.blockOutput ?? lastPt?.blockOutput ?? 0;
                const pids = latestLiveStats?.pids ?? lastPt?.pids ?? 0;
                const showSeconds = statsTimeRange === '1m' || statsTimeRange === '5m';
                const maxCpu = Math.max(
                  20,
                  Math.ceil(statsHistory.reduce((m, p) => Math.max(m, p.cpuPercent), 0) * 1.25)
                );

                return (
                  <>
                    <div className="flex items-center justify-between">
                      <div className="text-xs text-docker-muted">
                        Live metrics (1s stream) + buffered history · <span className="font-mono text-docker-text">PIDs: {pids}</span>
                      </div>
                      <div className="flex items-center bg-docker-surface p-0.5 rounded-md border border-docker-border text-xs">
                        {(['1m', '5m', '15m', '1h'] as StatsTimeRange[]).map((r) => (
                          <button
                            key={r}
                            onClick={() => setStatsTimeRange(r)}
                            className={`px-2 py-0.5 rounded font-mono text-[11px] transition ${
                              statsTimeRange === r
                                ? 'bg-docker-card text-docker-blue font-semibold shadow-sm'
                                : 'text-docker-muted hover:text-docker-text'
                            }`}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                      <div className="bg-docker-card border border-docker-border rounded-lg p-4">
                        <div className="text-docker-muted text-xs font-medium">CPU Usage</div>
                        <div className="text-2xl font-bold font-mono text-docker-blue mt-1">
                          {statsHistory.length || latestLiveStats ? `${cpuVal.toFixed(1)}%` : '--'}
                        </div>
                        <div className="text-[11px] text-docker-muted mt-1.5">
                          Live streaming from Docker API
                        </div>
                      </div>

                      <div className="bg-docker-card border border-docker-border rounded-lg p-4">
                        <div className="text-docker-muted text-xs font-medium">Memory Usage</div>
                        <div className="text-2xl font-bold font-mono text-purple-400 mt-1">
                          {statsHistory.length || latestLiveStats ? formatBytes(memVal) : '--'}
                        </div>
                        <div className="text-[11px] text-docker-muted mt-1.5">
                          Limit: {memLim > 0 ? `${formatBytes(memLim)} (${memPct.toFixed(1)}%)` : '--'}
                        </div>
                      </div>

                      <div className="bg-docker-card border border-docker-border rounded-lg p-4">
                        <div className="text-docker-muted text-xs font-medium">Network I/O</div>
                        <div className="text-base font-bold font-mono text-emerald-400 mt-1 truncate">
                          ↓ {formatBytesPerSec(netRx)}{' '}
                          <span className="text-sky-400 text-xs">↑ {formatBytesPerSec(netTx)}</span>
                        </div>
                        <div className="text-[11px] font-mono text-docker-muted mt-1.5 truncate">
                          Total: {formatBytes(netIn)} / {formatBytes(netOut)}
                        </div>
                      </div>

                      <div className="bg-docker-card border border-docker-border rounded-lg p-4">
                        <div className="text-docker-muted text-xs font-medium">Disk / Block I/O</div>
                        <div className="text-base font-bold font-mono text-amber-400 mt-1 truncate">
                          R {formatBytesPerSec(blkR)}{' '}
                          <span className="text-rose-400 text-xs">W {formatBytesPerSec(blkW)}</span>
                        </div>
                        <div className="text-[11px] font-mono text-docker-muted mt-1.5 truncate">
                          Total: {formatBytes(blkIn)} / {formatBytes(blkOut)}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      <MetricAreaChart
                        title="CPU Usage (%)"
                        headerRight={
                          <span className="text-[11px] font-mono text-docker-blue font-semibold">
                            {cpuVal.toFixed(1)}%
                          </span>
                        }
                        data={statsHistory}
                        series={[{ key: 'cpuPercent', label: 'CPU', color: '#0db7ed' }]}
                        valueFormatter={(v) => `${v.toFixed(1)}%`}
                        yAxisFormatter={(v) => `${Math.round(v)}%`}
                        yDomain={[0, maxCpu]}
                        showSeconds={showSeconds}
                        height={170}
                      />

                      <MetricAreaChart
                        title="Memory Usage"
                        subtitle={memLim > 0 ? `Limit: ${formatBytes(memLim)}` : undefined}
                        headerRight={
                          <span className="text-[11px] font-mono text-purple-400 font-semibold">
                            {formatBytes(memVal)}
                          </span>
                        }
                        data={statsHistory}
                        series={[{ key: 'memoryBytes', label: 'Memory', color: '#c084fc' }]}
                        valueFormatter={(v) => formatBytes(v)}
                        yAxisFormatter={(v) => formatBytes(v, 0)}
                        referenceLine={
                          memLim > 0 && memVal > memLim * 0.5
                            ? { value: memLim, label: 'Limit', color: '#a855f7' }
                            : undefined
                        }
                        showSeconds={showSeconds}
                        height={170}
                      />

                      <MetricAreaChart
                        title="Network I/O (rate)"
                        headerRight={
                          <div className="text-[10px] font-mono space-x-2">
                            <span className="text-emerald-400">↓ {formatBytesPerSec(netRx)}</span>
                            <span className="text-sky-400">↑ {formatBytesPerSec(netTx)}</span>
                          </div>
                        }
                        data={statsHistory}
                        series={[
                          { key: 'netRxRate', label: 'RX', color: '#10b981' },
                          { key: 'netTxRate', label: 'TX', color: '#38bdf8' },
                        ]}
                        valueFormatter={(v) => formatBytesPerSec(v)}
                        yAxisFormatter={(v) => formatBytesPerSec(v, 0)}
                        showSeconds={showSeconds}
                        height={170}
                      />

                      <MetricAreaChart
                        title="Disk / Block I/O (rate)"
                        headerRight={
                          <div className="text-[10px] font-mono space-x-2">
                            <span className="text-amber-400">R {formatBytesPerSec(blkR)}</span>
                            <span className="text-rose-400">W {formatBytesPerSec(blkW)}</span>
                          </div>
                        }
                        data={statsHistory}
                        series={[
                          { key: 'blockReadRate', label: 'Read', color: '#f59e0b' },
                          { key: 'blockWriteRate', label: 'Write', color: '#fb7185' },
                        ]}
                        valueFormatter={(v) => formatBytesPerSec(v)}
                        yAxisFormatter={(v) => formatBytesPerSec(v, 0)}
                        showSeconds={showSeconds}
                        height={170}
                      />
                    </div>
                  </>
                );
              })()}
            </div>
          )}
        </div>
      </div>

      {/* File Content Preview Modal */}
      {previewFile && (
        <div className="fixed inset-0 z-60 bg-black/80 flex items-center justify-center p-6">
          <div className="bg-docker-bg border border-docker-border rounded-xl w-full max-w-3xl h-[75vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="h-12 bg-docker-surface border-b border-docker-border px-4 flex items-center justify-between shrink-0">
              <div className="flex items-center space-x-2 font-mono text-xs text-docker-text truncate">
                <File className="w-4 h-4 text-docker-blue shrink-0" />
                <span className="font-bold">{previewFile.name}</span>
                <span className="text-docker-muted text-[11px] truncate">({previewFile.path})</span>
              </div>
              <div className="flex items-center space-x-2">
                <button
                  onClick={() => navigator.clipboard.writeText(previewFile.content)}
                  className="px-2.5 py-1 rounded bg-docker-card hover:bg-docker-hover border border-docker-border text-docker-text text-xs flex items-center space-x-1"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </button>
                <button onClick={() => setPreviewFile(null)} className="text-docker-muted hover:text-docker-text">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto p-4 bg-[#13171d]">
              <pre className="text-xs font-mono text-zinc-300 select-text whitespace-pre-wrap break-all leading-relaxed">
                {previewFile.content || '(Empty file)'}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
