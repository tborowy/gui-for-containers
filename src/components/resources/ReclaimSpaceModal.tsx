import React, { useState } from 'react';
import { X, Sparkles, Loader2, Box, Layers, HardDrive, Hammer, Network, AlertTriangle } from 'lucide-react';
import { SystemDiskUsage, SystemPruneOptions, SystemPruneResult } from '../../types/docker';
import { formatBytes } from '../../utils/format';

interface ReclaimSpaceModalProps {
  isOpen: boolean;
  diskUsage: SystemDiskUsage | null;
  onClose: () => void;
  onPrune: (options: SystemPruneOptions) => Promise<SystemPruneResult>;
}

export const ReclaimSpaceModal: React.FC<ReclaimSpaceModalProps> = ({
  isOpen,
  diskUsage,
  onClose,
  onPrune,
}) => {
  const [containers, setContainers] = useState(true);
  const [images, setImages] = useState(true);
  const [allUnusedImages, setAllUnusedImages] = useState(false);
  const [buildCache, setBuildCache] = useState(true);
  const [volumes, setVolumes] = useState(false);
  const [networks, setNetworks] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<SystemPruneResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const estimatedBytes =
    (containers ? diskUsage?.containers.reclaimable || 0 : 0) +
    (images ? diskUsage?.images.reclaimable || 0 : 0) +
    (buildCache ? diskUsage?.buildCache.reclaimable || 0 : 0) +
    (volumes ? diskUsage?.volumes.reclaimable || 0 : 0);

  const anySelected = containers || images || buildCache || volumes || networks;

  const handleConfirm = async () => {
    if (!anySelected || isRunning) return;
    setIsRunning(true);
    setError(null);
    try {
      const res = await onPrune({
        containers,
        images,
        allUnusedImages: images ? allUnusedImages : false,
        buildCache,
        volumes,
        networks,
      });
      setResult(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to reclaim space');
    } finally {
      setIsRunning(false);
    }
  };

  const handleClose = () => {
    if (isRunning) return;
    setResult(null);
    setError(null);
    onClose();
  };

  const rows = [
    {
      id: 'containers',
      checked: containers,
      onChange: setContainers,
      icon: Box,
      color: 'text-docker-blue',
      title: 'Stopped containers',
      desc: `${Math.max(0, (diskUsage?.containers.count || 0) - (diskUsage?.containers.active || 0))} stopped`,
      size: diskUsage?.containers.reclaimable || 0,
    },
    {
      id: 'images',
      checked: images,
      onChange: setImages,
      icon: Layers,
      color: 'text-purple-400',
      title: 'Unused images',
      desc: `${Math.max(0, (diskUsage?.images.count || 0) - (diskUsage?.images.active || 0))} unused`,
      size: diskUsage?.images.reclaimable || 0,
    },
    {
      id: 'buildCache',
      checked: buildCache,
      onChange: setBuildCache,
      icon: Hammer,
      color: 'text-emerald-400',
      title: 'Build cache',
      desc: `${Math.max(0, (diskUsage?.buildCache.count || 0) - (diskUsage?.buildCache.active || 0))} unused entries`,
      size: diskUsage?.buildCache.reclaimable || 0,
    },
    {
      id: 'volumes',
      checked: volumes,
      onChange: setVolumes,
      icon: HardDrive,
      color: 'text-amber-400',
      title: 'Unused anonymous volumes',
      desc: `${Math.max(0, (diskUsage?.volumes.count || 0) - (diskUsage?.volumes.active || 0))} unreferenced`,
      size: diskUsage?.volumes.reclaimable || 0,
    },
    {
      id: 'networks',
      checked: networks,
      onChange: setNetworks,
      icon: Network,
      color: 'text-cyan-400',
      title: 'Unused networks',
      desc: 'Removes networks not attached to any container',
      size: null as number | null,
    },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4 backdrop-blur-xs">
      <div className="bg-docker-bg border border-docker-border rounded-xl w-full max-w-md shadow-2xl overflow-hidden">
        <div className="h-12 bg-docker-surface border-b border-docker-border px-4 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-bold text-docker-text">
            <Sparkles className="w-4 h-4 text-amber-400" />
            <span>Reclaim Disk Space</span>
          </div>
          <button onClick={handleClose} className="text-docker-muted hover:text-docker-text">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          {result ? (
            <div className="space-y-3 py-2">
              <div className="bg-green-500/10 border border-green-500/30 rounded-lg p-3 text-center">
                <div className="text-xs text-green-300">Cleanup complete</div>
                <div className="text-2xl font-bold font-mono text-green-400 mt-1">
                  {formatBytes(result.totalReclaimed)} reclaimed
                </div>
              </div>
              <div className="text-xs space-y-1.5 bg-docker-card border border-docker-border rounded-lg p-3">
                <div className="flex justify-between">
                  <span className="text-docker-muted">Containers</span>
                  <span className="font-mono text-docker-text">{formatBytes(result.containersReclaimed)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-docker-muted">Images</span>
                  <span className="font-mono text-docker-text">{formatBytes(result.imagesReclaimed)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-docker-muted">Build cache</span>
                  <span className="font-mono text-docker-text">{formatBytes(result.buildCacheReclaimed)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-docker-muted">Volumes</span>
                  <span className="font-mono text-docker-text">{formatBytes(result.volumesReclaimed)}</span>
                </div>
                {result.networksDeleted > 0 && (
                  <div className="flex justify-between">
                    <span className="text-docker-muted">Networks deleted</span>
                    <span className="font-mono text-docker-text">{result.networksDeleted}</span>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              <p className="text-xs text-docker-muted">
                Select which unused Docker resources to remove. Active resources in use by running containers are kept.
              </p>

              <div className="space-y-1.5">
                {rows.map((row) => {
                  const Icon = row.icon;
                  return (
                    <div key={row.id} className="bg-docker-card border border-docker-border rounded-lg px-3 py-2.5">
                      <label className="flex items-center justify-between gap-3 cursor-pointer">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={row.checked}
                            onChange={(e) => row.onChange(e.target.checked)}
                            className="rounded border-docker-border bg-docker-bg text-docker-blue focus:ring-0"
                          />
                          <Icon className={`w-4 h-4 shrink-0 ${row.color}`} />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-docker-text">{row.title}</div>
                            <div className="text-[10px] text-docker-muted truncate">{row.desc}</div>
                          </div>
                        </div>
                        {row.size !== null && (
                          <span className="text-xs font-mono font-semibold text-amber-400 shrink-0">
                            {formatBytes(row.size)}
                          </span>
                        )}
                      </label>
                      {row.id === 'images' && images && (
                        <label className="flex items-center gap-2 mt-2 ml-6 text-[11px] text-docker-muted cursor-pointer">
                          <input
                            type="checkbox"
                            checked={allUnusedImages}
                            onChange={(e) => setAllUnusedImages(e.target.checked)}
                            className="rounded border-docker-border bg-docker-bg text-amber-400 focus:ring-0"
                          />
                          <span>Remove all unused images (not only dangling)</span>
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>

              {volumes && (
                <div className="flex items-start gap-2 text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-md p-2.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>Pruning volumes permanently deletes data inside unreferenced anonymous volumes.</span>
                </div>
              )}

              {error && (
                <div className="text-[11px] text-red-400 bg-red-500/10 border border-red-500/30 rounded-md p-2.5">
                  {error}
                </div>
              )}

              <div className="flex items-center justify-between pt-2 border-t border-docker-border text-xs">
                <span className="text-docker-muted">Estimated reclaimable</span>
                <span className="font-mono font-bold text-amber-400">{formatBytes(estimatedBytes)}</span>
              </div>
            </>
          )}
        </div>

        <div className="bg-docker-surface border-t border-docker-border px-4 py-3 flex justify-end gap-2">
          {result ? (
            <button
              onClick={handleClose}
              className="px-3 py-1.5 rounded bg-docker-blue hover:bg-docker-blue/90 text-black font-semibold text-xs"
            >
              Done
            </button>
          ) : (
            <>
              <button
                onClick={handleClose}
                disabled={isRunning}
                className="px-3 py-1.5 rounded bg-docker-card hover:bg-docker-hover border border-docker-border text-docker-text text-xs"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirm}
                disabled={!anySelected || isRunning}
                className="px-3 py-1.5 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-black font-semibold text-xs flex items-center gap-1.5"
              >
                {isRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                <span>{isRunning ? 'Reclaiming...' : 'Reclaim Selected'}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
