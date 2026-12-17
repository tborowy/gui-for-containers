import React, { useState } from 'react';
import { HardDrive, Sparkles, Loader2 } from 'lucide-react';
import { formatBytes } from '../../utils/format';

interface ReclaimableBarProps {
  label: string;
  totalBytes?: number;
  reclaimableBytes: number;
  unusedCount?: number;
  unusedLabel?: string;
  accentColor?: string;
  loading?: boolean;
  actionLabel?: string;
  confirmMessage?: string;
  onReclaim: () => Promise<void>;
}

export const ReclaimableBar: React.FC<ReclaimableBarProps> = ({
  label,
  totalBytes,
  reclaimableBytes,
  unusedCount,
  unusedLabel = 'unused',
  accentColor = '#f59e0b',
  loading = false,
  actionLabel = 'Reclaim',
  confirmMessage,
  onReclaim,
}) => {
  const [isReclaiming, setIsReclaiming] = useState(false);

  const hasReclaimable = reclaimableBytes > 0 || (unusedCount !== undefined && unusedCount > 0);
  const pct =
    totalBytes && totalBytes > 0
      ? Math.min(100, Math.round((reclaimableBytes / totalBytes) * 100))
      : 0;

  const handleClick = async () => {
    if (isReclaiming || loading || !hasReclaimable) return;
    if (confirmMessage && !window.confirm(confirmMessage)) return;
    setIsReclaiming(true);
    try {
      await onReclaim();
    } catch (err: any) {
      alert(`Cleanup failed: ${err?.message || 'Unknown error'}`);
    } finally {
      setIsReclaiming(false);
    }
  };

  return (
    <div className="bg-docker-card/70 border-b border-docker-border px-5 py-2 flex items-center justify-between gap-4 shrink-0 text-xs">
      <div className="flex items-center gap-4 min-w-0 flex-1">
        <div className="flex items-center gap-2 text-docker-muted shrink-0">
          <HardDrive className="w-3.5 h-3.5 text-docker-blue" />
          <span className="font-medium text-docker-text">{label}:</span>
          {loading ? (
            <span className="font-mono text-docker-muted">calculating...</span>
          ) : (
            totalBytes !== undefined && (
              <span className="font-mono font-semibold text-docker-text">{formatBytes(totalBytes)}</span>
            )
          )}
        </div>

        <div className="h-3.5 w-[1px] bg-docker-border shrink-0" />

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-docker-muted">Reclaimable:</span>
          {loading ? (
            <span className="font-mono text-docker-muted">--</span>
          ) : (
            <span
              className={`font-mono font-semibold ${
                hasReclaimable ? 'text-amber-400' : 'text-green-400'
              }`}
            >
              {formatBytes(reclaimableBytes)}
            </span>
          )}
          {!loading && totalBytes !== undefined && totalBytes > 0 && reclaimableBytes > 0 && (
            <span className="text-[10px] text-docker-muted font-mono">({pct}%)</span>
          )}
          {!loading && unusedCount !== undefined && unusedCount > 0 && (
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 font-medium">
              {unusedCount} {unusedLabel}
            </span>
          )}
        </div>

        {!loading && totalBytes !== undefined && totalBytes > 0 && (
          <div className="hidden md:flex items-center flex-1 max-w-[180px] h-1.5 bg-docker-bg rounded-full overflow-hidden border border-docker-border/60">
            <div
              className="h-full transition-all duration-300"
              style={{
                width: `${pct}%`,
                backgroundColor: pct > 0 ? accentColor : '#22c55e',
              }}
            />
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={handleClick}
        disabled={!hasReclaimable || isReclaiming || loading}
        className={`px-2.5 py-1 rounded text-[11px] font-medium flex items-center gap-1.5 border transition shrink-0 ${
          hasReclaimable && !loading
            ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40'
            : 'bg-docker-surface text-zinc-500 border-docker-border/60 cursor-not-allowed'
        }`}
      >
        {isReclaiming ? (
          <Loader2 className="w-3 h-3 animate-spin" />
        ) : (
          <Sparkles className="w-3 h-3" />
        )}
        <span>{isReclaiming ? 'Cleaning...' : hasReclaimable ? actionLabel : 'All clean'}</span>
      </button>
    </div>
  );
};
