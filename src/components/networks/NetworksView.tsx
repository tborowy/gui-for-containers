import React, { useState, useMemo, useEffect } from 'react';
import {
  Network as NetworkIcon,
  Plus,
  Trash2,
  Sparkles,
  RefreshCw,
  X,
  Box,
} from 'lucide-react';
import { BatchRemoveResult, NetworkItem } from '../../types/docker';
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

const PREDEFINED_NETWORKS = new Set(['bridge', 'host', 'none']);

interface NetworksViewProps {
  networks: NetworkItem[];
  searchQuery: string;
  onRefresh: () => void;
  onCreateNetwork: (name: string, driver?: string) => Promise<void>;
  onRemoveNetworks: (ids: string[]) => Promise<BatchRemoveResult>;
  onPruneNetworks: () => Promise<void>;
}

export const NetworksView: React.FC<NetworksViewProps> = ({
  networks,
  searchQuery,
  onRefresh,
  onCreateNetwork,
  onRemoveNetworks,
  onPruneNetworks,
}) => {
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newNetworkName, setNewNetworkName] = useState('');
  const [newNetworkDriver, setNewNetworkDriver] = useState('bridge');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [pendingDeleteItems, setPendingDeleteItems] = useState<DeleteTargetItem[] | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [alertModal, setAlertModal] = useState<AlertModalState | null>(null);

  type NetworkSortKey = 'name' | 'driver' | 'scope' | 'subnet' | 'containers';
  const [sortKey, setSortKey] = useState<NetworkSortKey>('name');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

  useEffect(() => {
    const deletableIds = new Set(networks.filter((n) => !PREDEFINED_NETWORKS.has(n.name)).map((n) => n.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (deletableIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [networks]);

  const handleSort = (key: NetworkSortKey) => {
    if (sortKey === key) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortOrder('asc');
    }
  };

  const filtered = useMemo(() => {
    let list = networks;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = networks.filter(
        (n) =>
          n.name.toLowerCase().includes(q) ||
          n.driver.toLowerCase().includes(q) ||
          n.shortId.toLowerCase().includes(q)
      );
    }
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'name') {
        cmp = a.name.localeCompare(b.name);
      } else if (sortKey === 'driver') {
        cmp = (a.driver || '').localeCompare(b.driver || '');
      } else if (sortKey === 'scope') {
        cmp = (a.scope || '').localeCompare(b.scope || '');
      } else if (sortKey === 'subnet') {
        const subA = a.ipam?.config?.[0]?.subnet || '';
        const subB = b.ipam?.config?.[0]?.subnet || '';
        cmp = subA.localeCompare(subB);
      } else if (sortKey === 'containers') {
        cmp = (a.containers?.length || 0) - (b.containers?.length || 0);
      }
      return sortOrder === 'asc' ? cmp : -cmp;
    });
  }, [networks, searchQuery, sortKey, sortOrder]);

  const selectableFiltered = useMemo(
    () => filtered.filter((n) => !PREDEFINED_NETWORKS.has(n.name)),
    [filtered]
  );

  const allVisibleSelected =
    selectableFiltered.length > 0 && selectableFiltered.every((n) => selectedIds.has(n.id));
  const someVisibleSelected =
    selectableFiltered.some((n) => selectedIds.has(n.id)) && !allVisibleSelected;

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const n of selectableFiltered) next.delete(n.id);
      } else {
        for (const n of selectableFiltered) next.add(n.id);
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

  const toDeleteTarget = (net: NetworkItem): DeleteTargetItem => ({
    id: net.id,
    label: net.name,
    sublabel: net.shortId,
  });

  const handleOpenBulkDelete = () => {
    const items = networks
      .filter((n) => !PREDEFINED_NETWORKS.has(n.name) && selectedIds.has(n.id))
      .map(toDeleteTarget);
    if (items.length > 0) {
      setPendingDeleteItems(items);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteItems || pendingDeleteItems.length === 0 || isDeleting) return;
    const itemsToDelete = pendingDeleteItems;
    setIsDeleting(true);
    try {
      const res = await onRemoveNetworks(itemsToDelete.map((i) => i.id));
      if (res.deleted.length > 0) {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (const id of res.deleted) next.delete(id);
          return next;
        });
      }
      setPendingDeleteItems(null);
      if (res.failed.length > 0) {
        setAlertModal(buildBatchRemoveErrorAlert('Networks', itemsToDelete, res));
      }
    } catch (err) {
      setPendingDeleteItems(null);
      setAlertModal({
        title: 'Failed to Delete Networks',
        message: formatIpcError(err),
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNetworkName.trim()) return;
    setIsSubmitting(true);
    try {
      await onCreateNetwork(newNetworkName.trim(), newNetworkDriver);
      setShowCreateModal(false);
      setNewNetworkName('');
    } catch (err: any) {
      alert(`Create network failed: ${err.message}`);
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
            <span>Networks</span>
            <span className="text-xs px-2 py-0.5 rounded-full bg-docker-hover text-docker-muted font-normal">
              {filtered.length}
            </span>
          </h1>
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
            title={selectedIds.size > 0 ? `Delete ${selectedIds.size} selected network(s)` : 'Select custom networks to delete'}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{selectedIds.size > 0 ? `Delete Selected (${selectedIds.size})` : 'Delete Selected'}</span>
          </button>

          <div className="h-4 w-[1px] bg-docker-border mx-1" />

          <button
            onClick={() => setShowCreateModal(true)}
            className="px-2.5 py-1 rounded bg-docker-blue hover:bg-docker-blue/90 text-black font-semibold text-xs flex items-center space-x-1.5 transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create Network</span>
          </button>

          <button
            onClick={onPruneNetworks}
            className="px-2.5 py-1 rounded bg-docker-surface hover:bg-docker-hover border border-docker-border text-docker-muted hover:text-docker-text text-xs flex items-center space-x-1.5 transition"
            title="Prune unused networks"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Prune Unused</span>
          </button>

          <button
            onClick={onRefresh}
            className="p-1.5 rounded-md bg-docker-surface hover:bg-docker-hover border border-docker-border text-docker-muted hover:text-docker-text transition"
            title="Refresh networks"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Unused networks summary */}
      <ReclaimableBar
        label="Custom Networks"
        reclaimableBytes={0}
        unusedCount={
          networks.filter(
            (n) => !['bridge', 'host', 'none'].includes(n.name) && (!n.containers || n.containers.length === 0)
          ).length
        }
        unusedLabel="unused"
        accentColor="#06b6d4"
        actionLabel="Prune Unused Networks"
        confirmMessage="Remove all unused custom networks?"
        onReclaim={onPruneNetworks}
      />

      {/* Networks Table */}
      <div className="flex-1 min-h-0 flex flex-col p-4">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-docker-muted space-y-3">
            <NetworkIcon className="w-12 h-12 text-zinc-600" />
            <p className="text-sm">No networks found.</p>
          </div>
        ) : (
          <div className="bg-docker-card border border-docker-border rounded-lg shadow-sm flex flex-col min-h-0 max-h-full overflow-hidden">
            <div
              tabIndex={0}
              role="region"
              aria-label="Networks table"
              className="overflow-auto flex-1 min-h-0 scroll-pt-10 focus:outline-none"
            >
              <table className="w-full text-left text-xs border-separate border-spacing-0">
                <thead className="sticky top-0 z-10">
                  <tr className="bg-[#232933] text-docker-muted uppercase text-[10px] font-semibold tracking-wider">
                    <th className="w-10 px-3 py-2.5 bg-[#232933] border-b border-docker-border">
                      <SelectCheckbox
                        checked={allVisibleSelected}
                        indeterminate={someVisibleSelected}
                        disabled={selectableFiltered.length === 0}
                        onChange={toggleSelectAllVisible}
                        ariaLabel="Select all visible custom networks"
                        title={selectableFiltered.length === 0 ? 'No custom networks to select' : 'Select all visible custom networks'}
                      />
                    </th>
                    <SortableTh
                      label="Name"
                      column="name"
                      activeColumn={sortKey}
                      sortOrder={sortOrder}
                      onSort={handleSort}
                      className="px-4 py-2.5 bg-[#232933] border-b border-docker-border"
                    />
                    <SortableTh
                      label="Driver"
                      column="driver"
                      activeColumn={sortKey}
                      sortOrder={sortOrder}
                      onSort={handleSort}
                      className="px-4 py-2.5 bg-[#232933] border-b border-docker-border"
                    />
                    <SortableTh
                      label="Scope"
                      column="scope"
                      activeColumn={sortKey}
                      sortOrder={sortOrder}
                      onSort={handleSort}
                      className="px-4 py-2.5 bg-[#232933] border-b border-docker-border"
                    />
                    <SortableTh
                      label="Subnet / Gateway"
                      column="subnet"
                      activeColumn={sortKey}
                      sortOrder={sortOrder}
                      onSort={handleSort}
                      className="px-4 py-2.5 bg-[#232933] border-b border-docker-border"
                    />
                    <SortableTh
                      label="Connected Containers"
                      column="containers"
                      activeColumn={sortKey}
                      sortOrder={sortOrder}
                      onSort={handleSort}
                      className="px-4 py-2.5 bg-[#232933] border-b border-docker-border"
                    />
                    <th className="px-4 py-2.5 text-right bg-[#232933] border-b border-docker-border">Actions</th>
                  </tr>
                </thead>
                <tbody className="[&>tr:not(:last-child)>td]:border-b [&>tr:not(:last-child)>td]:border-docker-border/50 text-docker-text font-normal">
                  {filtered.map((net) => {
                    const ipam = net.ipam.config[0];
                    const isPredefined = PREDEFINED_NETWORKS.has(net.name);
                    const isSelected = !isPredefined && selectedIds.has(net.id);

                    return (
                      <tr
                        key={net.id}
                        className={`transition ${
                          isSelected ? 'bg-docker-blue/10 hover:bg-docker-blue/15' : 'hover:bg-docker-hover/40'
                        }`}
                      >
                        <td className="w-10 px-3 py-3">
                          <SelectCheckbox
                            checked={isSelected}
                            disabled={isPredefined}
                            onChange={() => toggleSelectOne(net.id)}
                            ariaLabel={`Select network ${net.name}`}
                            title={isPredefined ? 'Predefined network cannot be deleted' : undefined}
                          />
                        </td>
                        <td className={getSortedCellClass(sortKey === 'name', 'px-4 py-3')}>
                          <div className="flex items-center space-x-2">
                            <NetworkIcon className="w-4 h-4 text-docker-blue shrink-0" />
                            <div>
                              <span className="font-medium text-docker-text">{net.name}</span>
                              <span className="ml-2 font-mono text-[10px] text-docker-muted">
                                {net.shortId}
                              </span>
                            </div>
                          </div>
                        </td>
                        <td className={getSortedCellClass(sortKey === 'driver', 'px-4 py-3 font-mono text-docker-muted')}>{net.driver}</td>
                        <td className={getSortedCellClass(sortKey === 'scope', 'px-4 py-3 text-docker-muted capitalize')}>{net.scope}</td>
                        <td className={getSortedCellClass(sortKey === 'subnet', 'px-4 py-3 font-mono text-zinc-400')}>
                          {ipam?.subnet ? (
                            <div className="flex flex-col">
                              <span>{ipam.subnet}</span>
                              {ipam.gateway && (
                                <span className="text-[10px] text-docker-muted">gw: {ipam.gateway}</span>
                              )}
                            </div>
                          ) : (
                            <span className="text-zinc-600">-</span>
                          )}
                        </td>
                        <td className={getSortedCellClass(sortKey === 'containers', 'px-4 py-3')}>
                          {net.containers.length > 0 ? (
                            <div className="flex flex-wrap gap-1 max-w-xs">
                              {[...net.containers]
                                .sort((a, b) => (a.name || '').localeCompare(b.name || ''))
                                .map((c) => (
                                  <span
                                    key={c.id || c.name}
                                    className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-docker-surface border border-docker-border text-docker-muted flex items-center space-x-1"
                                    title={`IP: ${c.ipv4Address || 'None'}`}
                                  >
                                    <Box className="w-2.5 h-2.5 text-green-400" />
                                    <span className="truncate max-w-[100px]">{c.name}</span>
                                  </span>
                                ))}
                            </div>
                          ) : (
                            <span className="text-zinc-500 text-[11px]">None</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {!isPredefined && (
                            <button
                              onClick={() => setPendingDeleteItems([toDeleteTarget(net)])}
                              className="p-1 rounded text-docker-muted hover:text-red-400 hover:bg-docker-surface transition"
                              title="Delete network"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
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

      {/* Create Network Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-docker-bg border border-docker-border rounded-xl w-full max-w-md p-5 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-docker-border">
              <h3 className="text-xs font-bold text-docker-text flex items-center gap-2">
                <NetworkIcon className="w-4 h-4 text-docker-blue" />
                <span>Create New Docker Network</span>
              </h3>
              <button onClick={() => setShowCreateModal(false)} className="text-docker-muted hover:text-docker-text">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="mt-4 space-y-4 text-xs">
              <div>
                <label className="block text-docker-muted mb-1 font-medium">Network Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. app-network, my-bridge"
                  value={newNetworkName}
                  onChange={(e) => setNewNetworkName(e.target.value)}
                  className="w-full bg-docker-surface border border-docker-border rounded px-3 py-1.5 text-docker-text focus:outline-none focus:border-docker-blue"
                />
              </div>

              <div>
                <label className="block text-docker-muted mb-1 font-medium">Driver</label>
                <select
                  value={newNetworkDriver}
                  onChange={(e) => setNewNetworkDriver(e.target.value)}
                  className="w-full bg-docker-surface border border-docker-border rounded px-3 py-1.5 text-docker-text focus:outline-none focus:border-docker-blue"
                >
                  <option value="bridge">bridge (default local bridge)</option>
                  <option value="host">host (host networking)</option>
                  <option value="overlay">overlay (multi-host / swarm)</option>
                  <option value="macvlan">macvlan</option>
                  <option value="ipvlan">ipvlan</option>
                </select>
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
                  <span>{isSubmitting ? 'Creating...' : 'Create Network'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        isOpen={pendingDeleteItems !== null}
        title={pendingDeleteItems && pendingDeleteItems.length > 1 ? `Delete ${pendingDeleteItems.length} Networks` : 'Delete Network'}
        description={
          pendingDeleteItems && pendingDeleteItems.length > 1
            ? `Are you sure you want to remove the ${pendingDeleteItems.length} selected Docker networks?`
            : 'Are you sure you want to remove this Docker network?'
        }
        items={pendingDeleteItems || []}
        confirmLabel={pendingDeleteItems && pendingDeleteItems.length > 1 ? `Delete ${pendingDeleteItems.length} Networks` : 'Delete Network'}
        isDeleting={isDeleting}
        onCancel={() => !isDeleting && setPendingDeleteItems(null)}
        onConfirm={handleConfirmDelete}
      />

      <AlertModal alert={alertModal} onClose={() => setAlertModal(null)} />
    </div>
  );
};
