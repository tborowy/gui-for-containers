import React, { useState, useMemo, useEffect } from 'react';
import {
  Layers,
  Play,
  Trash2,
  Code2,
  Download,
  Plus,
  X,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { BatchRemoveResult, DiskUsageCategory, ImageItem, RunImageOptions } from '../../types/docker';
import { formatBytes, formatTimeAgo } from '../../utils/format';
import { ReclaimableBar } from '../resources/ReclaimableBar';
import { SortableTh, getSortedCellClass } from '../common/SortableHeader';
import { SelectCheckbox } from '../common/SelectCheckbox';
import {
  AlertModal,
  AlertModalState,
  buildBatchRemoveErrorAlert,
  ConfirmDeleteModal,
  DeleteTargetItem,
  formatIpcError,
} from '../common/ActionDialogs';

interface ImagesViewProps {
  images: ImageItem[];
  searchQuery: string;
  diskUsageCategory?: DiskUsageCategory;
  diskUsageLoading?: boolean;
  onRefresh: () => void;
  onRunImage: (opts: RunImageOptions) => Promise<void>;
  onRemoveImages: (ids: string[]) => Promise<BatchRemoveResult>;
  onPruneImages: () => Promise<void>;
  onPullImage: (name: string) => Promise<void>;
}

export const ImagesView: React.FC<ImagesViewProps> = ({
  images,
  searchQuery,
  diskUsageCategory,
  diskUsageLoading,
  onRefresh,
  onRunImage,
  onRemoveImages,
  onPruneImages,
  onPullImage,
}) => {
  const [selectedImageForRun, setSelectedImageForRun] = useState<ImageItem | null>(null);
  const [inspectImage, setInspectImage] = useState<any | null>(null);
  const [showPullModal, setShowPullModal] = useState(false);
  const [pullImageInput, setPullImageInput] = useState('');
  const [isPulling, setIsPulling] = useState(false);
  const [pullProgressText, setPullProgressText] = useState('');

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [pendingDeleteItems, setPendingDeleteItems] = useState<DeleteTargetItem[] | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [alertModal, setAlertModal] = useState<AlertModalState | null>(null);

  type ImageSortKey = 'tag' | 'id' | 'created' | 'size';
  const [sortKey, setSortKey] = useState<ImageSortKey>('tag');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

  useEffect(() => {
    const existingIds = new Set(images.map((img) => img.id));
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
  }, [images]);

  const handleSort = (key: ImageSortKey) => {
    if (sortKey === key) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortOrder('asc');
    }
  };

  const filtered = useMemo(() => {
    let list = images;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = images.filter(
        (img) =>
          img.repoTags.some((tag) => tag.toLowerCase().includes(q)) ||
          img.shortId.toLowerCase().includes(q)
      );
    }
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'tag') {
        const tagA = a.repoTags[0] || a.shortId;
        const tagB = b.repoTags[0] || b.shortId;
        cmp = tagA.localeCompare(tagB);
      } else if (sortKey === 'id') {
        cmp = a.shortId.localeCompare(b.shortId);
      } else if (sortKey === 'created') {
        cmp = a.created - b.created;
      } else if (sortKey === 'size') {
        cmp = (a.size || 0) - (b.size || 0);
      }
      return sortOrder === 'asc' ? cmp : -cmp;
    });
  }, [images, searchQuery, sortKey, sortOrder]);

  const handlePullSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pullImageInput.trim()) return;
    setIsPulling(true);
    setPullProgressText('Connecting to registry...');

    const cleanup = window.dockerApi.onPullProgress((data) => {
      if (data.status) {
        setPullProgressText(`${data.status} ${data.progress || ''}`);
      }
    });

    try {
      await onPullImage(pullImageInput.trim());
      setShowPullModal(false);
      setPullImageInput('');
    } catch (err: any) {
      alert(`Pull failed: ${err.message}`);
    } finally {
      cleanup();
      setIsPulling(false);
      setPullProgressText('');
    }
  };

  const handleInspectClick = async (id: string) => {
    try {
      const data = await window.dockerApi.inspectImage(id);
      setInspectImage(data);
    } catch (err: any) {
      alert(`Inspect error: ${err.message}`);
    }
  };

  const totalDiskUsage = useMemo(() => {
    return images.reduce((acc, img) => acc + (img.size || 0), 0);
  }, [images]);

  const filteredDiskUsage = useMemo(() => {
    return filtered.reduce((acc, img) => acc + (img.size || 0), 0);
  }, [filtered]);

  const allVisibleSelected = filtered.length > 0 && filtered.every((img) => selectedIds.has(img.id));
  const someVisibleSelected = filtered.some((img) => selectedIds.has(img.id)) && !allVisibleSelected;

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const img of filtered) next.delete(img.id);
      } else {
        for (const img of filtered) next.add(img.id);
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

  const toDeleteTarget = (img: ImageItem): DeleteTargetItem => ({
    id: img.id,
    label: img.repoTags[0] || img.shortId,
    sublabel: img.shortId,
  });

  const handleOpenBulkDelete = () => {
    const items = images.filter((img) => selectedIds.has(img.id)).map(toDeleteTarget);
    if (items.length > 0) {
      setPendingDeleteItems(items);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteItems || pendingDeleteItems.length === 0 || isDeleting) return;
    const itemsToDelete = pendingDeleteItems;
    setIsDeleting(true);
    try {
      const res = await onRemoveImages(itemsToDelete.map((i) => i.id));
      if (res.deleted.length > 0) {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (const id of res.deleted) next.delete(id);
          return next;
        });
      }
      setPendingDeleteItems(null);
      if (res.failed.length > 0) {
        setAlertModal(buildBatchRemoveErrorAlert('Images', itemsToDelete, res));
      }
    } catch (err) {
      setPendingDeleteItems(null);
      setAlertModal({
        title: 'Failed to Delete Images',
        message: formatIpcError(err),
      });
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="h-full flex flex-col bg-docker-surface overflow-hidden">
      {/* Top Header */}
      <div className="h-12 bg-docker-bg border-b border-docker-border px-5 flex items-center justify-between shrink-0">
        <div className="flex items-center space-x-3">
          <h1 className="text-sm font-bold text-docker-text flex items-center gap-2">
            <span>Images</span>
            <span className="text-xs px-2 py-0.5 rounded-full bg-docker-hover text-docker-muted font-normal">
              {filtered.length} {filtered.length === images.length ? '' : `of ${images.length}`}
            </span>
          </h1>

          <div className="h-4 w-[1px] bg-docker-border mx-1" />

          {/* Disk usage indicator */}
          <div className="flex items-center space-x-2 px-2.5 py-1 rounded bg-docker-surface border border-docker-border text-xs">
            <Layers className="w-3.5 h-3.5 text-docker-blue" />
            <span className="text-docker-muted">Disk Usage:</span>
            <span className="font-mono font-semibold text-docker-text">
              {formatBytes(searchQuery ? filteredDiskUsage : totalDiskUsage)}
            </span>
            {searchQuery && (
              <span className="text-[10px] text-zinc-500 font-mono">
                (total {formatBytes(totalDiskUsage)})
              </span>
            )}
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
            title={selectedIds.size > 0 ? `Delete ${selectedIds.size} selected image(s)` : 'Select images to delete'}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{selectedIds.size > 0 ? `Delete Selected (${selectedIds.size})` : 'Delete Selected'}</span>
          </button>

          <div className="h-4 w-[1px] bg-docker-border mx-1" />

          <button
            onClick={() => setShowPullModal(true)}
            className="px-2.5 py-1 rounded bg-docker-blue hover:bg-docker-blue/90 text-black font-semibold text-xs flex items-center space-x-1.5 transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Pull Image</span>
          </button>

          <button
            onClick={onPruneImages}
            className="px-2.5 py-1 rounded bg-docker-surface hover:bg-docker-hover border border-docker-border text-docker-muted hover:text-docker-text text-xs flex items-center space-x-1.5 transition"
            title="Remove unused images"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Prune Unused</span>
          </button>

          <button
            onClick={onRefresh}
            className="p-1.5 rounded-md bg-docker-surface hover:bg-docker-hover border border-docker-border text-docker-muted hover:text-docker-text transition"
            title="Refresh images"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Reclaimable summary */}
      <ReclaimableBar
        label="Images Storage"
        totalBytes={diskUsageCategory?.size ?? totalDiskUsage}
        reclaimableBytes={diskUsageCategory?.reclaimable ?? 0}
        unusedCount={
          diskUsageCategory
            ? Math.max(0, diskUsageCategory.count - diskUsageCategory.active)
            : images.filter((i) => (i.containers || 0) === 0).length
        }
        unusedLabel="unused"
        accentColor="#a855f7"
        loading={Boolean(diskUsageLoading && !diskUsageCategory)}
        actionLabel="Prune Unused Images"
        confirmMessage="Remove unused images to reclaim disk space?"
        onReclaim={onPruneImages}
      />

      {/* Images Table */}
      <div className="flex-1 min-h-0 flex flex-col p-4">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-docker-muted space-y-3">
            <Layers className="w-12 h-12 text-zinc-600" />
            <p className="text-sm">No images found.</p>
          </div>
        ) : (
          <div className="bg-docker-card border border-docker-border rounded-lg shadow-sm flex flex-col min-h-0 max-h-full overflow-hidden">
            <div
              tabIndex={0}
              role="region"
              aria-label="Images table"
              className="overflow-auto flex-1 min-h-0 scroll-pt-10 focus:outline-none"
            >
              <table className="w-full text-left text-xs border-separate border-spacing-0">
                <thead className="sticky top-0 z-10">
                  <tr className="bg-[#232933] text-docker-muted uppercase text-[10px] font-semibold tracking-wider">
                    <th className="w-10 px-3 py-2.5 bg-[#232933] border-b border-docker-border">
                      <SelectCheckbox
                        checked={allVisibleSelected}
                        indeterminate={someVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        ariaLabel="Select all visible images"
                        title="Select all visible images"
                      />
                    </th>
                    <SortableTh
                      label="Repository / Tag"
                      column="tag"
                      activeColumn={sortKey}
                      sortOrder={sortOrder}
                      onSort={handleSort}
                      className="px-4 py-2.5 bg-[#232933] border-b border-docker-border"
                    />
                    <SortableTh
                      label="Image ID"
                      column="id"
                      activeColumn={sortKey}
                      sortOrder={sortOrder}
                      onSort={handleSort}
                      className="px-4 py-2.5 bg-[#232933] border-b border-docker-border"
                    />
                    <SortableTh
                      label="Created"
                      column="created"
                      activeColumn={sortKey}
                      sortOrder={sortOrder}
                      onSort={handleSort}
                      className="px-4 py-2.5 bg-[#232933] border-b border-docker-border"
                    />
                    <SortableTh
                      label="Size"
                      column="size"
                      activeColumn={sortKey}
                      sortOrder={sortOrder}
                      onSort={handleSort}
                      className="px-4 py-2.5 bg-[#232933] border-b border-docker-border"
                    />
                    <th className="px-4 py-2.5 text-right bg-[#232933] border-b border-docker-border">Actions</th>
                  </tr>
                </thead>
                <tbody className="[&>tr:not(:last-child)>td]:border-b [&>tr:not(:last-child)>td]:border-docker-border/50 text-docker-text font-normal">
                  {filtered.map((img) => {
                    const isSelected = selectedIds.has(img.id);
                    return (
                      <tr
                        key={img.id}
                        className={`transition ${
                          isSelected ? 'bg-docker-blue/10 hover:bg-docker-blue/15' : 'hover:bg-docker-hover/40'
                        }`}
                      >
                        <td className="w-10 px-3 py-3">
                          <SelectCheckbox
                            checked={isSelected}
                            onChange={() => toggleSelectOne(img.id)}
                            ariaLabel={`Select image ${img.repoTags[0] || img.shortId}`}
                          />
                        </td>
                        <td className={getSortedCellClass(sortKey === 'tag', 'px-4 py-3')}>
                          <div className="flex flex-col">
                            {[...img.repoTags]
                              .sort((a, b) => a.localeCompare(b))
                              .map((tag) => (
                                <span
                                  key={tag}
                                  className="font-medium text-docker-text truncate max-w-sm"
                                  title={tag}
                                >
                                  {tag}
                                </span>
                              ))}
                          </div>
                        </td>
                        <td className={getSortedCellClass(sortKey === 'id', 'px-4 py-3 font-mono text-zinc-400')}>{img.shortId}</td>
                        <td className={getSortedCellClass(sortKey === 'created', 'px-4 py-3 text-docker-muted')}>{formatTimeAgo(img.created)}</td>
                        <td className={getSortedCellClass(sortKey === 'size', 'px-4 py-3 font-mono text-docker-muted')}>{formatBytes(img.size)}</td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end space-x-1.5">
                            <button
                              onClick={() => setSelectedImageForRun(img)}
                              className="px-2 py-1 rounded bg-docker-blue hover:bg-docker-blue/80 text-black font-semibold text-[11px] flex items-center space-x-1 transition shadow-sm"
                              title="Run image"
                            >
                              <Play className="w-3 h-3 fill-current" />
                              <span>Run</span>
                            </button>

                            <button
                              onClick={() => handleInspectClick(img.id)}
                              className="p-1 rounded text-docker-muted hover:text-docker-text hover:bg-docker-surface transition"
                              title="Inspect JSON"
                            >
                              <Code2 className="w-3.5 h-3.5" />
                            </button>

                            <button
                              onClick={() => setPendingDeleteItems([toDeleteTarget(img)])}
                              className="p-1 rounded text-docker-muted hover:text-red-400 hover:bg-docker-surface transition"
                              title="Remove image"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Run Container Modal */}
      {selectedImageForRun && (
        <RunImageModal
          image={selectedImageForRun}
          onClose={() => setSelectedImageForRun(null)}
          onSubmit={async (opts) => {
            await onRunImage(opts);
            setSelectedImageForRun(null);
          }}
        />
      )}

      {/* Pull Image Modal */}
      {showPullModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-docker-bg border border-docker-border rounded-xl w-full max-w-md p-5 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-docker-border">
              <h3 className="text-sm font-bold text-docker-text flex items-center gap-2">
                <Download className="w-4 h-4 text-docker-blue" />
                <span>Pull Image from Registry</span>
              </h3>
              <button onClick={() => !isPulling && setShowPullModal(false)} className="text-docker-muted hover:text-docker-text">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handlePullSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs text-docker-muted mb-1 font-medium">Image Name & Tag</label>
                <input
                  type="text"
                  required
                  disabled={isPulling}
                  placeholder="e.g. nginx:latest, redis:alpine, python:3.11"
                  value={pullImageInput}
                  onChange={(e) => setPullImageInput(e.target.value)}
                  className="w-full bg-docker-surface border border-docker-border rounded px-3 py-1.5 text-xs text-docker-text placeholder-docker-muted focus:outline-none focus:border-docker-blue"
                />
              </div>

              {isPulling && (
                <div className="p-3 rounded bg-docker-card border border-docker-border text-xs text-docker-blue font-mono animate-pulse">
                  {pullProgressText || 'Pulling image layers...'}
                </div>
              )}

              <div className="flex justify-end space-x-2 pt-2">
                <button
                  type="button"
                  disabled={isPulling}
                  onClick={() => setShowPullModal(false)}
                  className="px-3 py-1.5 rounded bg-docker-surface hover:bg-docker-hover text-xs text-docker-muted hover:text-docker-text transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPulling}
                  className="px-3 py-1.5 rounded bg-docker-blue hover:bg-docker-blue/80 text-black font-semibold text-xs flex items-center space-x-1.5 transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{isPulling ? 'Pulling...' : 'Pull Image'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inspect Image Modal */}
      {inspectImage && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-docker-bg border border-docker-border rounded-xl w-full max-w-2xl h-[70vh] flex flex-col shadow-2xl">
            <div className="h-12 bg-docker-surface border-b border-docker-border px-4 flex items-center justify-between shrink-0">
              <span className="text-xs font-bold text-docker-text font-mono">Image Inspect: {inspectImage.Id?.substring(0, 19)}</span>
              <button onClick={() => setInspectImage(null)} className="text-docker-muted hover:text-docker-text">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4">
              <pre className="text-xs font-mono text-zinc-300 bg-docker-card p-3 rounded border border-docker-border select-text">
                {JSON.stringify(inspectImage, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        isOpen={pendingDeleteItems !== null}
        title={pendingDeleteItems && pendingDeleteItems.length > 1 ? `Delete ${pendingDeleteItems.length} Images` : 'Delete Image'}
        description={
          pendingDeleteItems && pendingDeleteItems.length > 1
            ? `Are you sure you want to remove the ${pendingDeleteItems.length} selected Docker images?`
            : 'Are you sure you want to remove this Docker image?'
        }
        items={pendingDeleteItems || []}
        confirmLabel={pendingDeleteItems && pendingDeleteItems.length > 1 ? `Delete ${pendingDeleteItems.length} Images` : 'Delete Image'}
        isDeleting={isDeleting}
        onCancel={() => !isDeleting && setPendingDeleteItems(null)}
        onConfirm={handleConfirmDelete}
      />

      <AlertModal alert={alertModal} onClose={() => setAlertModal(null)} />
    </div>
  );
};

// Modal for Running Container from Image
interface RunModalProps {
  image: ImageItem;
  onClose: () => void;
  onSubmit: (opts: RunImageOptions) => Promise<void>;
}

const RunImageModal: React.FC<RunModalProps> = ({ image, onClose, onSubmit }) => {
  const [name, setName] = useState('');
  const [ports, setPorts] = useState<Array<{ hostPort: string; containerPort: string }>>([
    { hostPort: '', containerPort: '' },
  ]);
  const [envs, setEnvs] = useState<Array<{ key: string; value: string }>>([
    { key: '', value: '' },
  ]);
  const [volumes, setVolumes] = useState<Array<{ hostPath: string; containerPath: string }>>([]);
  const [restartPolicy, setRestartPolicy] = useState<'no' | 'always' | 'on-failure' | 'unless-stopped'>('no');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);

    const mappedPorts = ports
      .filter((p) => p.hostPort && p.containerPort)
      .map((p) => ({
        hostPort: parseInt(p.hostPort, 10),
        containerPort: parseInt(p.containerPort, 10),
      }));

    const mappedEnv: Record<string, string> = {};
    for (const item of envs) {
      if (item.key) mappedEnv[item.key] = item.value;
    }

    const mappedVolumes = volumes.filter((v) => v.hostPath && v.containerPath);

    try {
      await onSubmit({
        imageId: image.id,
        name: name.trim() || undefined,
        ports: mappedPorts,
        env: mappedEnv,
        volumes: mappedVolumes,
        restartPolicy,
      });
    } catch (err: any) {
      alert(`Run failed: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-docker-bg border border-docker-border rounded-xl w-full max-w-xl max-h-[85vh] flex flex-col shadow-2xl">
        <div className="h-12 bg-docker-surface border-b border-docker-border px-5 flex items-center justify-between shrink-0">
          <div className="flex items-center space-x-2">
            <Play className="w-4 h-4 text-docker-blue fill-current" />
            <h3 className="text-xs font-bold text-docker-text">Run Image: {image.repoTags[0]}</h3>
          </div>
          <button onClick={onClose} className="text-docker-muted hover:text-docker-text">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {/* Container Name */}
          <div>
            <label className="block text-docker-muted mb-1 font-medium">Container Name (optional)</label>
            <input
              type="text"
              placeholder="e.g. my-awesome-container"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-docker-surface border border-docker-border rounded px-3 py-1.5 text-docker-text focus:outline-none focus:border-docker-blue"
            />
          </div>

          {/* Port Mappings */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-docker-muted font-medium">Port Mappings</label>
              <button
                type="button"
                onClick={() => setPorts([...ports, { hostPort: '', containerPort: '' }])}
                className="text-[11px] text-docker-blue hover:underline flex items-center space-x-1"
              >
                <Plus className="w-3 h-3" />
                <span>Add Port</span>
              </button>
            </div>
            {ports.map((p, idx) => (
              <div key={idx} className="flex items-center space-x-2 mb-2">
                <input
                  type="number"
                  placeholder="Host Port (e.g. 8080)"
                  value={p.hostPort}
                  onChange={(e) => {
                    const next = [...ports];
                    next[idx].hostPort = e.target.value;
                    setPorts(next);
                  }}
                  className="flex-1 bg-docker-surface border border-docker-border rounded px-2.5 py-1 text-docker-text focus:outline-none focus:border-docker-blue"
                />
                <span className="text-docker-muted">:</span>
                <input
                  type="number"
                  placeholder="Container Port (e.g. 80)"
                  value={p.containerPort}
                  onChange={(e) => {
                    const next = [...ports];
                    next[idx].containerPort = e.target.value;
                    setPorts(next);
                  }}
                  className="flex-1 bg-docker-surface border border-docker-border rounded px-2.5 py-1 text-docker-text focus:outline-none focus:border-docker-blue"
                />
                <button
                  type="button"
                  onClick={() => setPorts(ports.filter((_, i) => i !== idx))}
                  className="text-docker-muted hover:text-red-400 p-1"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          {/* Environment Variables */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-docker-muted font-medium">Environment Variables</label>
              <button
                type="button"
                onClick={() => setEnvs([...envs, { key: '', value: '' }])}
                className="text-[11px] text-docker-blue hover:underline flex items-center space-x-1"
              >
                <Plus className="w-3 h-3" />
                <span>Add Variable</span>
              </button>
            </div>
            {envs.map((env, idx) => (
              <div key={idx} className="flex items-center space-x-2 mb-2">
                <input
                  type="text"
                  placeholder="KEY (e.g. PORT)"
                  value={env.key}
                  onChange={(e) => {
                    const next = [...envs];
                    next[idx].key = e.target.value;
                    setEnvs(next);
                  }}
                  className="flex-1 bg-docker-surface border border-docker-border rounded px-2.5 py-1 text-docker-text focus:outline-none focus:border-docker-blue"
                />
                <span className="text-docker-muted">=</span>
                <input
                  type="text"
                  placeholder="VALUE"
                  value={env.value}
                  onChange={(e) => {
                    const next = [...envs];
                    next[idx].value = e.target.value;
                    setEnvs(next);
                  }}
                  className="flex-1 bg-docker-surface border border-docker-border rounded px-2.5 py-1 text-docker-text focus:outline-none focus:border-docker-blue"
                />
                <button
                  type="button"
                  onClick={() => setEnvs(envs.filter((_, i) => i !== idx))}
                  className="text-docker-muted hover:text-red-400 p-1"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          {/* Volume Mounts */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-docker-muted font-medium">Volume / Bind Mounts</label>
              <button
                type="button"
                onClick={() => setVolumes([...volumes, { hostPath: '', containerPath: '' }])}
                className="text-[11px] text-docker-blue hover:underline flex items-center space-x-1"
              >
                <Plus className="w-3 h-3" />
                <span>Add Mount</span>
              </button>
            </div>
            {volumes.map((vol, idx) => (
              <div key={idx} className="flex items-center space-x-2 mb-2">
                <input
                  type="text"
                  placeholder="Host path or volume (e.g. /host/data)"
                  value={vol.hostPath}
                  onChange={(e) => {
                    const next = [...volumes];
                    next[idx].hostPath = e.target.value;
                    setVolumes(next);
                  }}
                  className="flex-1 bg-docker-surface border border-docker-border rounded px-2.5 py-1 text-docker-text focus:outline-none focus:border-docker-blue font-mono text-[11px]"
                />
                <span className="text-docker-muted">:</span>
                <input
                  type="text"
                  placeholder="Container path (e.g. /app/data)"
                  value={vol.containerPath}
                  onChange={(e) => {
                    const next = [...volumes];
                    next[idx].containerPath = e.target.value;
                    setVolumes(next);
                  }}
                  className="flex-1 bg-docker-surface border border-docker-border rounded px-2.5 py-1 text-docker-text focus:outline-none focus:border-docker-blue font-mono text-[11px]"
                />
                <button
                  type="button"
                  onClick={() => setVolumes(volumes.filter((_, i) => i !== idx))}
                  className="text-docker-muted hover:text-red-400 p-1"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          {/* Restart Policy */}
          <div>
            <label className="block text-docker-muted mb-1 font-medium">Restart Policy</label>
            <select
              value={restartPolicy}
              onChange={(e) => setRestartPolicy(e.target.value as any)}
              className="w-full bg-docker-surface border border-docker-border rounded px-3 py-1.5 text-docker-text focus:outline-none focus:border-docker-blue"
            >
              <option value="no">no (do not automatically restart)</option>
              <option value="always">always (always restart container)</option>
              <option value="unless-stopped">unless-stopped (restart unless manually stopped)</option>
              <option value="on-failure">on-failure (restart only if exited with non-zero code)</option>
            </select>
          </div>

          {/* Footer Submit */}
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
              disabled={submitting}
              className="px-4 py-1.5 rounded bg-docker-blue hover:bg-docker-blue/80 text-black font-semibold flex items-center space-x-1.5 transition"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{submitting ? 'Starting...' : 'Run Container'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
