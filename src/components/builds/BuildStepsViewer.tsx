import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  XCircle,
  Loader2,
  Circle,
  Zap,
  Copy,
  Check,
  ListTree,
  Terminal,
  Eye,
  EyeOff,
} from 'lucide-react';
import { BuildStep } from '../../types/docker';
import { formatDuration } from '../../utils/format';

interface BuildStepsViewerProps {
  steps?: BuildStep[];
  logs: string[];
  isActive: boolean;
  fillHeight?: boolean;
  loading?: boolean;
  nowMs?: number;
  onCopyAll?: () => void;
  copiedAll?: boolean;
}

function formatStepDuration(step: BuildStep, nowMs: number): string | null {
  let ms: number | undefined;
  if (step.status === 'running' && step.startedAt) {
    ms = Math.max(0, nowMs - step.startedAt);
  } else if (typeof step.durationMs === 'number') {
    ms = Math.max(0, step.durationMs);
  } else if (step.startedAt && step.completedAt) {
    ms = Math.max(0, step.completedAt - step.startedAt);
  }
  if (ms === undefined) return null;
  if (ms < 10000) return `${(ms / 1000).toFixed(1)}s`;
  return formatDuration(ms);
}

interface StepLogPaneProps {
  step: BuildStep;
  isActive: boolean;
  fillHeight?: boolean;
}

const StepLogPane: React.FC<StepLogPaneProps> = ({ step, isActive, fillHeight = false }) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const [copied, setCopied] = useState(false);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
  };

  useEffect(() => {
    if (isActive && step.status === 'running' && stickToBottomRef.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [step.logs.length, step.status, isActive]);

  const handleCopyStep = (e: React.MouseEvent) => {
    e.stopPropagation();
    const lines = [
      step.name,
      ...(step.error ? [`ERROR: ${step.error}`] : []),
      ...step.logs,
    ];
    navigator.clipboard.writeText(lines.join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const hasContent = Boolean(step.error || step.statusText || step.logs.length > 0);

  return (
    <div className="bg-[#13171d] border-t border-docker-border/60 px-3 py-2.5">
      {step.error && (
        <div className="mb-2 px-2.5 py-1.5 rounded bg-red-500/10 border border-red-500/30 text-red-300 font-mono text-[11px] break-all select-text">
          {step.error}
        </div>
      )}

      {step.statusText && (
        <div className="mb-1.5 text-[10px] font-mono text-docker-blue/90">
          {step.statusText}
        </div>
      )}

      {hasContent ? (
        <div className="relative group">
          {step.logs.length > 0 && (
            <button
              onClick={handleCopyStep}
              title="Copy step log"
              className="absolute top-1 right-1 z-10 px-1.5 py-0.5 rounded bg-docker-surface/90 hover:bg-docker-hover border border-docker-border text-[10px] text-docker-muted hover:text-docker-text flex items-center space-x-1 opacity-0 group-hover:opacity-100 transition"
            >
              {copied ? <Check className="w-3 h-3 text-green-400" /> : <Copy className="w-3 h-3" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          )}
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className={`${
              fillHeight ? 'max-h-[55vh]' : 'max-h-72'
            } overflow-y-auto font-mono text-[11px] text-zinc-300 space-y-0.5 select-text pr-1`}
          >
            {step.logs.length > 0 ? (
              step.logs.map((line, idx) => (
                <div key={idx} className="leading-snug break-all whitespace-pre-wrap">
                  {line || ' '}
                </div>
              ))
            ) : !step.error ? (
              <div className="text-docker-muted italic">
                {step.status === 'running' ? 'Running (waiting for output)...' : 'No log output'}
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="text-[11px] font-mono text-docker-muted italic">
          {step.cached
            ? 'Loaded from build cache.'
            : step.status === 'running'
            ? 'Running (waiting for output)...'
            : step.status === 'pending'
            ? 'Waiting to start...'
            : 'No log output for this step.'}
        </div>
      )}
    </div>
  );
};

export const BuildStepsViewer: React.FC<BuildStepsViewerProps> = ({
  steps,
  logs,
  isActive,
  fillHeight = false,
  loading = false,
  nowMs = Date.now(),
  onCopyAll,
  copiedAll = false,
}) => {
  const hasSteps = Boolean(steps && steps.length > 0);
  const [viewMode, setViewMode] = useState<'steps' | 'raw'>(hasSteps ? 'steps' : 'raw');
  const [hideInternal, setHideInternal] = useState(false);
  const [userToggled, setUserToggled] = useState<Record<string, boolean>>({});
  const [localCopied, setLocalCopied] = useState(false);

  const rawScrollRef = useRef<HTMLDivElement>(null);
  const rawStickToBottomRef = useRef(true);

  // Switch to steps automatically once steps arrive for an active build
  const prevHasStepsRef = useRef(hasSteps);
  useEffect(() => {
    if (!prevHasStepsRef.current && hasSteps) {
      setViewMode('steps');
    }
    prevHasStepsRef.current = hasSteps;
  }, [hasSteps]);

  useEffect(() => {
    if (viewMode === 'raw' && isActive && rawStickToBottomRef.current && rawScrollRef.current) {
      rawScrollRef.current.scrollTop = rawScrollRef.current.scrollHeight;
    }
  }, [logs.length, viewMode, isActive]);

  const counts = useMemo(() => {
    const list = steps || [];
    let running = 0;
    let completed = 0;
    let cached = 0;
    let error = 0;
    let internal = 0;
    for (const s of list) {
      if (s.stage === 'internal') internal++;
      if (s.status === 'running') running++;
      else if (s.status === 'completed') completed++;
      else if (s.status === 'cached') cached++;
      else if (s.status === 'error') error++;
    }
    return { running, completed, cached, error, internal };
  }, [steps]);

  const visibleSteps = useMemo(() => {
    if (!steps) return [];
    return hideInternal ? steps.filter((s) => s.stage !== 'internal') : steps;
  }, [steps, hideInternal]);

  const isStepExpanded = (step: BuildStep): boolean => {
    if (Object.prototype.hasOwnProperty.call(userToggled, step.id)) {
      return userToggled[step.id];
    }
    if (isActive) {
      return step.status === 'running' || step.status === 'error';
    }
    return step.status === 'error';
  };

  const toggleStep = (step: BuildStep) => {
    const current = isStepExpanded(step);
    setUserToggled((prev) => ({ ...prev, [step.id]: !current }));
  };

  const allExpanded = visibleSteps.length > 0 && visibleSteps.every((s) => isStepExpanded(s));
  const handleToggleAll = () => {
    const target = !allExpanded;
    const next: Record<string, boolean> = { ...userToggled };
    for (const s of visibleSteps) {
      next[s.id] = target;
    }
    setUserToggled(next);
  };

  const handleCopyAllClick = () => {
    if (onCopyAll) {
      onCopyAll();
      return;
    }
    navigator.clipboard.writeText(logs.join('\n'));
    setLocalCopied(true);
    setTimeout(() => setLocalCopied(false), 1800);
  };

  const isCopied = onCopyAll ? copiedAll : localCopied;

  const renderStatusIcon = (status: BuildStep['status']) => {
    switch (status) {
      case 'running':
        return <Loader2 className="w-3.5 h-3.5 text-docker-blue animate-spin shrink-0" />;
      case 'completed':
        return <CheckCircle2 className="w-3.5 h-3.5 text-green-400 shrink-0" />;
      case 'cached':
        return <Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
      case 'error':
        return <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />;
      case 'pending':
      default:
        return <Circle className="w-3.5 h-3.5 text-docker-muted/60 shrink-0" />;
    }
  };

  if (loading) {
    return (
      <div className="bg-[#13171d] px-4 py-4 text-xs text-docker-muted flex items-center space-x-2">
        <Loader2 className="w-3.5 h-3.5 animate-spin text-docker-blue" />
        <span>Loading build steps and logs from Docker Buildx...</span>
      </div>
    );
  }

  return (
    <div
      className={`bg-[#0e1217] border-t border-docker-border ${
        fillHeight ? 'flex-1 min-h-0 flex flex-col' : ''
      }`}
    >
      {/* Toolbar */}
      <div className="px-3 py-2 bg-docker-surface/50 border-b border-docker-border flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0">
        <div className="flex items-center space-x-2">
          {hasSteps && (
            <div className="flex items-center rounded bg-docker-bg border border-docker-border p-0.5">
              <button
                onClick={() => setViewMode('steps')}
                className={`px-2 py-0.5 rounded flex items-center space-x-1 transition ${
                  viewMode === 'steps'
                    ? 'bg-docker-blue/20 text-docker-blue font-semibold'
                    : 'text-docker-muted hover:text-docker-text'
                }`}
              >
                <ListTree className="w-3 h-3" />
                <span>Steps ({steps!.length})</span>
              </button>
              <button
                onClick={() => setViewMode('raw')}
                className={`px-2 py-0.5 rounded flex items-center space-x-1 transition ${
                  viewMode === 'raw'
                    ? 'bg-docker-blue/20 text-docker-blue font-semibold'
                    : 'text-docker-muted hover:text-docker-text'
                }`}
              >
                <Terminal className="w-3 h-3" />
                <span>Raw Log ({logs.length})</span>
              </button>
            </div>
          )}

          {!hasSteps && (
            <span className="font-mono text-docker-muted">
              Build Log ({logs.length} lines)
            </span>
          )}

          {hasSteps && viewMode === 'steps' && (
            <div className="hidden sm:flex items-center space-x-2 text-[10px] font-mono text-docker-muted pl-1">
              {counts.running > 0 && (
                <span className="text-docker-blue">{counts.running} running</span>
              )}
              {counts.completed > 0 && (
                <span className="text-green-400">{counts.completed} done</span>
              )}
              {counts.cached > 0 && (
                <span className="text-amber-400">{counts.cached} cached</span>
              )}
              {counts.error > 0 && (
                <span className="text-red-400">{counts.error} error</span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center space-x-1.5">
          {hasSteps && viewMode === 'steps' && counts.internal > 0 && (
            <button
              onClick={() => setHideInternal((v) => !v)}
              className="px-2 py-0.5 rounded bg-docker-surface hover:bg-docker-hover border border-docker-border/70 text-docker-muted hover:text-docker-text flex items-center space-x-1 transition"
              title="Toggle internal metadata steps"
            >
              {hideInternal ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
              <span>{hideInternal ? `Show internal (${counts.internal})` : 'Hide internal'}</span>
            </button>
          )}

          {hasSteps && viewMode === 'steps' && visibleSteps.length > 0 && (
            <button
              onClick={handleToggleAll}
              className="px-2 py-0.5 rounded bg-docker-surface hover:bg-docker-hover border border-docker-border/70 text-docker-muted hover:text-docker-text transition"
            >
              {allExpanded ? 'Collapse all' : 'Expand all'}
            </button>
          )}

          <button
            onClick={handleCopyAllClick}
            disabled={logs.length === 0}
            className="px-2 py-0.5 rounded bg-docker-surface hover:bg-docker-hover border border-docker-border/70 text-docker-text flex items-center space-x-1 disabled:opacity-40 transition"
          >
            {isCopied ? <Check className="w-3 h-3 text-green-400" /> : <Copy className="w-3 h-3" />}
            <span>{isCopied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>

      {/* Content */}
      {viewMode === 'steps' && hasSteps ? (
        <div
          className={`divide-y divide-docker-border/40 overflow-y-auto ${
            fillHeight ? 'flex-1 min-h-0' : 'max-h-[28rem]'
          }`}
        >
          {visibleSteps.map((step) => {
            const expanded = isStepExpanded(step);
            const durationStr = formatStepDuration(step, nowMs);

            return (
              <div key={step.id} className={step.status === 'running' ? 'bg-docker-blue/5' : ''}>
                <button
                  type="button"
                  onClick={() => toggleStep(step)}
                  className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-docker-hover/40 transition"
                >
                  <div className="flex items-center space-x-2 min-w-0 flex-1">
                    <span className="text-docker-muted shrink-0">
                      {expanded ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </span>
                    {renderStatusIcon(step.status)}
                    <span className="text-[10px] font-mono text-docker-muted shrink-0 w-6">
                      #{step.index}
                    </span>
                    {step.stage && (
                      <span className="text-[10px] px-1.5 py-0.2 rounded bg-docker-surface text-docker-muted border border-docker-border font-mono shrink-0">
                        {step.stage}
                      </span>
                    )}
                    <span
                      title={step.name}
                      className={`font-mono text-[11px] truncate ${
                        step.status === 'error'
                          ? 'text-red-300 font-semibold'
                          : step.status === 'running'
                          ? 'text-docker-text font-medium'
                          : step.status === 'cached'
                          ? 'text-zinc-400'
                          : 'text-zinc-300'
                      }`}
                    >
                      {step.name}
                    </span>
                  </div>

                  <div className="flex items-center space-x-2 shrink-0 text-[10px] font-mono">
                    {step.cached && (
                      <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30 font-semibold">
                        CACHED
                      </span>
                    )}
                    {step.logs.length > 0 && (
                      <span className="text-docker-muted">{step.logs.length} lines</span>
                    )}
                    {durationStr && (
                      <span
                        className={`w-12 text-right ${
                          step.status === 'running' ? 'text-docker-blue font-semibold' : 'text-docker-muted'
                        }`}
                      >
                        {durationStr}
                      </span>
                    )}
                  </div>
                </button>

                {expanded && <StepLogPane step={step} isActive={isActive} fillHeight={fillHeight} />}
              </div>
            );
          })}
        </div>
      ) : (
        <div
          ref={rawScrollRef}
          onScroll={() => {
            const el = rawScrollRef.current;
            if (!el) return;
            rawStickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
          }}
          className={`bg-[#13171d] p-3 overflow-y-auto font-mono text-[11px] text-zinc-300 space-y-0.5 select-text ${
            fillHeight ? 'flex-1 min-h-0' : 'max-h-80'
          }`}
        >
          {logs.length > 0 ? (
            logs.map((log, idx) => (
              <div key={idx} className="leading-snug break-all whitespace-pre-wrap">
                {log || ' '}
              </div>
            ))
          ) : (
            <div className="text-docker-muted italic py-2">
              {isActive ? 'Waiting for build output...' : 'No build logs available.'}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
