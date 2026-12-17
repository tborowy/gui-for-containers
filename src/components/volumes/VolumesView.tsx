import React, { useState, useMemo } from 'react';
import {
  HardDrive,
  Plus,
  Trash2,
  Sparkles,
  RefreshCw,
  X,
  Folder,
  Box,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
} from 'lucide-react';
import { DiskUsageCategory, VolumeItem } from '../../types/docker';
import { formatBytes, formatTimeAgo } from '../../utils/format';
import { ReclaimableBar } from '../resources/ReclaimableBar';

interface VolumesViewProps {
  volumes: VolumeItem[];
  searchQuery: string;
  diskUsageCategory?: DiskUsageCategory;
  diskUsageLoading?: boolean;
  onRefresh: () => void;
  onCreateVolume: (name: string, driver?: string) => Promise<void>;
  onRemoveVolume: (name: string) => Promise<void>;
  onPruneVolumes: () => Promise<void>;
}

export const VolumesView: React.FC<VolumesViewProps> = ({
  volumes,
  searchQuery,
  diskUsageCategory,
  diskUsageLoading,
  onRefresh,
  onCreateVolume,
  onRemoveVolume,
  onPruneVolumes,
}) => {
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newVolumeName, setNewVolumeName] = useState('');
  const [newVolumeDriver, setNewVolumeDriver] = useState('local');
  const [isSubmitting, setIsSubmitting] = useState(false);

  type VolumeSortKey = 'name' | 'created' | 'size' | 'containers' | 'driver' | 'mountpoint';
  const [sortKey, setSortKey] = useState<VolumeSortKey>('name');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

  const handleSort = (key: VolumeSortKey) => {
    if (sortKey === key) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortOrder('asc');
    }
  };

  const filtered = useMemo(() => {
    let list = volumes;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = volumes.filter(
        (v) =>
          v.name.toLowerCase().includes(q) ||
          v.driver.toLowerCase().includes(q) ||
          v.mountpoint.toLowerCase().includes(q) ||
          (v.containers && v.containers.some((c) => c.name.toLowerCase().includes(q)))
      );
    }
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'name') {
        cmp = a.name.localeCompare(b.name);
      } else if (sortKey === 'created') {
        const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        cmp = timeA - timeB;
      } else if (sortKey === 'size') {
        cmp = (a.size || 0) - (b.size || 0);
      } else if (sortKey === 'containers') {
        cmp = (a.containers?.length || 0) - (b.containers?.length || 0);
      } else if (sortKey === 'driver') {
        cmp = (a.driver || '').localeCompare(b.driver || '');
      } else if (sortKey === 'mountpoint') {
        cmp = (a.mountpoint || '').localeCompare(b.mountpoint || '');
      }
      return sortOrder === 'asc' ? cmp : -cmp;
    });
  }, [volumes, searchQuery, sortKey, sortOrder]);

  const totalVolumeSize = useMemo(() => {
    return volumes.reduce((acc, v) => acc + (v.size || 0), 0);
  }, [volumes]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newVolumeName.trim()) return;
    setIsSubmitting(true);
    try {
      await onCreateVolume(newVolumeName.trim(), newVolumeDriver);
      setShowCreateModal(false);
      setNewVolumeName('');
    } catch (err: any) {
      alert(`Create volume failed: ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="h-full flex flex-col bg-docker-surface overflow-hidden">
      {/* Header */}
      <div className="h-12 bg-docker-bg border-b border-docker-border px-5 flex items-center justify-between shrink-0">
        <div className="flex items-center space-x-3">
          <h1 className="text-sm font-bold text-docker-text flex items-center gap-2">
            <span>Volumes</span>
            <span className="text-xs px-2 py-0.5 rounded-full bg-docker-hover text-docker-muted font-normal">
              {filtered.length} {filtered.length === volumes.length ? '' : `of ${volumes.length}`}
            </span>
          </h1>

          <div className="h-4 w-[1px] bg-docker-border mx-1" />

          {/* Disk usage chip */}
          <div className="flex items-center space-x-2 px-2.5 py-1 rounded bg-docker-surface border border-docker-border text-xs">
            <HardDrive className="w-3.5 h-3.5 text-docker-blue" />
            <span className="text-docker-muted">Total Size:</span>
            <span className="font-mono font-semibold text-docker-text">
              {formatBytes(totalVolumeSize)}
            </span>
          </div>
        </div>

        <div className="flex items-center space-x-2">
          <button
            onClick={() => setShowCreateModal(true)}
            className="px-2.5 py-1 rounded bg-docker-blue hover:bg-docker-blue/90 text-black font-semibold text-xs flex items-center space-x-1.5 transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create Volume</span>
          </button>

          <button
            onClick={onPruneVolumes}
            className="px-2.5 py-1 rounded bg-docker-surface hover:bg-docker-hover border border-docker-border text-docker-muted hover:text-docker-text text-xs flex items-center space-x-1.5 transition"
            title="Prune unused volumes"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Prune Unused</span>
          </button>

          <button
            onClick={onRefresh}
            className="p-1.5 rounded-md bg-docker-surface hover:bg-docker-hover border border-docker-border text-docker-muted hover:text-docker-text transition"
            title="Refresh volumes"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Reclaimable summary */}
      <ReclaimableBar
        label="Volumes Storage"
        totalBytes={diskUsageCategory?.size ?? totalVolumeSize}
        reclaimableBytes={diskUsageCategory?.reclaimable ?? 0}
        unusedCount={
          diskUsageCategory
            ? Math.max(0, diskUsageCategory.count - diskUsageCategory.active)
            : volumes.filter((v) => !v.containers || v.containers.length === 0).length
        }
        unusedLabel="unreferenced"
        accentColor="#f59e0b"
        loading={Boolean(diskUsageLoading && !diskUsageCategory)}
        actionLabel="Prune Unused Volumes"
        confirmMessage="Remove all unused anonymous volumes? Data in them will be permanently lost."
        onReclaim={onPruneVolumes}
      />

      {/* Volumes Table */}
      <div className="flex-1 overflow-y-auto p-4">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-docker-muted space-y-3">
            <HardDrive className="w-12 h-12 text-zinc-600" />
            <p className="text-sm">No volumes found.</p>
          </div>
        ) : (
          <div className="bg-docker-card border border-docker-border rounded-lg overflow-hidden shadow-sm">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-docker-border bg-docker-hover/30 text-docker-muted uppercase text-[10px] font-semibold tracking-wider">
                  <th
                    onClick={() => handleSort('name')}
                    className="px-4 py-2.5 cursor-pointer hover:text-white select-none transition group"
                  >
                    <div className="flex items-center space-x-1">
                      <span>Name</span>
                      {sortKey === 'name' ? (
                        sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-docker-blue" /> : <ArrowDown className="w-3 h-3 text-docker-blue" />
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort('created')}
                    className="px-4 py-2.5 cursor-pointer hover:text-white select-none transition group"
                  >
                    <div className="flex items-center space-x-1">
                      <span>Created</span>
                      {sortKey === 'created' ? (
                        sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-docker-blue" /> : <ArrowDown className="w-3 h-3 text-docker-blue" />
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort('size')}
                    className="px-4 py-2.5 cursor-pointer hover:text-white select-none transition group"
                  >
                    <div className="flex items-center space-x-1">
                      <span>Size</span>
                      {sortKey === 'size' ? (
                        sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-docker-blue" /> : <ArrowDown className="w-3 h-3 text-docker-blue" />
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort('containers')}
                    className="px-4 py-2.5 cursor-pointer hover:text-white select-none transition group"
                  >
                    <div className="flex items-center space-x-1">
                      <span>In Use By (Containers)</span>
                      {sortKey === 'containers' ? (
                        sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-docker-blue" /> : <ArrowDown className="w-3 h-3 text-docker-blue" />
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort('driver')}
                    className="px-4 py-2.5 cursor-pointer hover:text-white select-none transition group"
                  >
                    <div className="flex items-center space-x-1">
                      <span>Driver</span>
                      {sortKey === 'driver' ? (
                        sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-docker-blue" /> : <ArrowDown className="w-3 h-3 text-docker-blue" />
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort('mountpoint')}
                    className="px-4 py-2.5 cursor-pointer hover:text-white select-none transition group"
                  >
                    <div className="flex items-center space-x-1">
                      <span>Mountpoint</span>
                      {sortKey === 'mountpoint' ? (
                        sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-docker-blue" /> : <ArrowDown className="w-3 h-3 text-docker-blue" />
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                      )}
                    </div>
                  </th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-docker-border/50 text-docker-text font-normal">
                {filtered.map((vol) => {
                  const createdMs = vol.createdAt ? new Date(vol.createdAt).getTime() : 0;
                  const hasContainers = vol.containers && vol.containers.length > 0;

                  return (
                    <tr key={vol.name} className="hover:bg-docker-hover/40 transition">
                      {/* Name */}
                      <td className="px-4 py-3">
                        <div className="flex items-center space-x-2">
                          <Folder className="w-4 h-4 text-docker-blue shrink-0" />
                          <span className="font-semibold text-docker-text truncate max-w-xs" title={vol.name}>
                            {vol.name}
                          </span>
                        </div>
                      </td>

                      {/* Created */}
                      <td className="px-4 py-3 text-docker-muted font-mono text-[11px]" title={vol.createdAt || ''}>
                        {createdMs ? formatTimeAgo(createdMs) : '--'}
                      </td>

                      {/* Size */}
                      <td className="px-4 py-3 font-mono font-medium text-docker-text">
                        {vol.size !== undefined ? (
                          formatBytes(vol.size)
                        ) : (
                          <span className="text-zinc-500">--</span>
                        )}
                      </td>

                      {/* Attached Containers */}
                      <td className="px-4 py-3">
                        {hasContainers ? (
                          <div className="flex flex-wrap gap-1.5 max-w-sm">
                            {[...vol.containers!]
                              .sort((a, b) => a.name.localeCompare(b.name))
                              .map((c) => (
                                <span
                                  key={c.name}
                                  className="text-[10px] font-mono px-2 py-0.5 rounded bg-docker-surface border border-docker-border text-docker-text flex items-center space-x-1"
                                  title={`Mode: ${c.mode}`}
                                >
                                  <Box className="w-2.5 h-2.5 text-green-400" />
                                  <span className="font-medium truncate max-w-[120px]">{c.name}</span>
                                  <span className="text-zinc-500 text-[9px]">({c.mode})</span>
                                </span>
                              ))}
                          </div>
                        ) : (
                          <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20 font-medium">
                            Unused (Dangling)
                          </span>
                        )}
                      </td>

                      {/* Driver */}
                      <td className="px-4 py-3 font-mono text-docker-muted">{vol.driver}</td>

                      {/* Mountpoint */}
                      <td className="px-4 py-3 font-mono text-zinc-500 text-[11px] truncate max-w-xs" title={vol.mountpoint}>
                        {vol.mountpoint}
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3 text-right">
                        <button
                          onClick={() => {
                            if (confirm(`Are you sure you want to delete volume "${vol.name}"?`)) {
                              onRemoveVolume(vol.name);
                            }
                          }}
                          className="p-1 rounded text-docker-muted hover:text-red-400 hover:bg-docker-surface transition"
                          title="Delete volume"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Volume Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-docker-bg border border-docker-border rounded-xl w-full max-w-md p-5 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-docker-border">
              <h3 className="text-xs font-bold text-docker-text flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-docker-blue" />
                <span>Create New Docker Volume</span>
              </h3>
              <button onClick={() => setShowCreateModal(false)} className="text-docker-muted hover:text-docker-text">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="mt-4 space-y-4 text-xs">
              <div>
                <label className="block text-docker-muted mb-1 font-medium">Volume Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. postgres_data, redis_cache"
                  value={newVolumeName}
                  onChange={(e) => setNewVolumeName(e.target.value)}
                  className="w-full bg-docker-surface border border-docker-border rounded px-3 py-1.5 text-docker-text focus:outline-none focus:border-docker-blue"
                />
              </div>

              <div>
                <label className="block text-docker-muted mb-1 font-medium">Driver</label>
                <input
                  type="text"
                  value={newVolumeDriver}
                  onChange={(e) => setNewVolumeDriver(e.target.value)}
                  className="w-full bg-docker-surface border border-docker-border rounded px-3 py-1.5 text-docker-text focus:outline-none focus:border-docker-blue"
                />
              </div>

              <div className="flex justify-end space-x-2 pt-2 border-t border-docker-border">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-3 py-1.5 rounded bg-docker-surface hover:bg-docker-hover text-docker-muted hover:text-docker-text transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-3.5 py-1.5 rounded bg-docker-blue hover:bg-docker-blue/80 text-black font-semibold flex items-center space-x-1.5 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isSubmitting ? 'Creating...' : 'Create Volume'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
