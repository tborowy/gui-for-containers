import React, { useEffect, useId, useRef } from 'react';
import { AlertCircle, AlertTriangle, Loader2, Trash2, X } from 'lucide-react';
import { BatchRemoveResult } from '../../types/docker';

export interface DeleteTargetItem {
  id: string;
  label: string;
  sublabel?: string;
}

export interface AlertErrorItem {
  id?: string;
  label: string;
  message: string;
}

export interface AlertModalState {
  title: string;
  summary?: string;
  message?: string;
  errors?: AlertErrorItem[];
  variant?: 'error' | 'warning';
}

export function formatIpcError(err: unknown): string {
  const raw =
    typeof err === 'object' && err !== null && 'message' in err && typeof (err as any).message === 'string'
      ? (err as any).message
      : String(err ?? 'Unknown error');
  return raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '').trim() || 'Unknown error';
}

export function buildBatchRemoveErrorAlert(
  resourcePlural: string,
  items: DeleteTargetItem[],
  res: BatchRemoveResult
): AlertModalState {
  const itemMap = new Map(items.map((item) => [item.id, item]));
  const total = items.length;
  const deletedCount = res.deleted.length;
  const failedCount = res.failed.length;

  return {
    title: `Failed to Delete ${failedCount === 1 ? resourcePlural.replace(/s$/, '') : resourcePlural}`,
    summary:
      deletedCount > 0
        ? `Deleted ${deletedCount} of ${total} ${resourcePlural.toLowerCase()}. Docker returned errors for ${failedCount} item(s):`
        : undefined,
    errors: res.failed.map((f) => {
      const target = itemMap.get(f.id);
      return {
        id: f.id,
        label: target ? (target.sublabel ? `${target.label} (${target.sublabel})` : target.label) : f.id,
        message: f.error,
      };
    }),
  };
}

interface NativeModalDialogProps {
  isOpen: boolean;
  onClose: () => void;
  preventClose?: boolean;
  titleId: string;
  children: React.ReactNode;
}

const NativeModalDialog: React.FC<NativeModalDialogProps> = ({
  isOpen,
  onClose,
  preventClose = false,
  titleId,
  children,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);
  const preventCloseRef = useRef(preventClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    preventCloseRef.current = preventClose;
  }, [preventClose]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleCancel = (e: Event) => {
      if (preventCloseRef.current) {
        e.preventDefault();
      }
    };

    const handleClose = () => {
      dialog.returnValue = '';
      onCloseRef.current();
    };

    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('close', handleClose);

    // Fallback for runtimes without native <dialog closedby="any">
    let cleanupBackdrop: (() => void) | undefined;
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const isOutside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      const onPointerDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e);
      };
      const onPointerUp = (e: PointerEvent) => {
        if (!preventCloseRef.current && pressedOutside && isOutside(e)) {
          dialog.close();
        }
        pressedOutside = false;
      };
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
      cleanupBackdrop = () => {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    }

    return () => {
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('close', handleClose);
      cleanupBackdrop?.();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="app-dialog"
      aria-labelledby={titleId}
      {...({ closedby: preventClose ? 'none' : 'any' } as any)}
    >
      {isOpen ? children : null}
    </dialog>
  );
};

interface ConfirmDeleteModalProps {
  isOpen: boolean;
  title: string;
  description: string;
  items: DeleteTargetItem[];
  warningText?: string;
  confirmLabel?: string;
  isDeleting?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  isOpen,
  title,
  description,
  items,
  warningText,
  confirmLabel = 'Delete',
  isDeleting = false,
  onCancel,
  onConfirm,
}) => {
  const titleId = useId();

  return (
    <NativeModalDialog isOpen={isOpen} onClose={onCancel} preventClose={isDeleting} titleId={titleId}>
      <div className="bg-docker-bg border border-docker-border rounded-xl w-[min(92vw,30rem)] shadow-2xl overflow-hidden text-xs text-docker-text">
        <div className="h-12 bg-docker-surface border-b border-docker-border px-4 flex items-center justify-between">
          <h1 id={titleId} className="text-sm font-bold text-docker-text flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-red-400 shrink-0" />
            <span>{title}</span>
          </h1>
          <button
            type="button"
            disabled={isDeleting}
            onClick={onCancel}
            aria-label="Close"
            className="text-docker-muted hover:text-docker-text disabled:opacity-40 transition p-1 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <p className="text-docker-muted leading-relaxed">{description}</p>

          {items.length > 0 && (
            <div className="bg-docker-card border border-docker-border rounded-lg max-h-48 overflow-y-auto divide-y divide-docker-border/50">
              {items.map((item) => (
                <div key={item.id} className="px-3 py-2 flex items-center justify-between gap-3">
                  <span className="font-mono font-medium text-docker-text truncate" title={item.label}>
                    {item.label}
                  </span>
                  {item.sublabel && (
                    <span className="font-mono text-[11px] text-docker-muted shrink-0" title={item.sublabel}>
                      {item.sublabel}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {warningText && (
            <div className="flex items-start gap-2 text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-md p-2.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{warningText}</span>
            </div>
          )}
        </div>

        <div className="bg-docker-surface border-t border-docker-border px-4 py-3 flex justify-end gap-2">
          <button
            type="button"
            autoFocus
            disabled={isDeleting}
            onClick={onCancel}
            className="px-3 py-1.5 rounded bg-docker-card hover:bg-docker-hover border border-docker-border text-docker-text text-xs disabled:opacity-50 transition"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isDeleting}
            onClick={onConfirm}
            className="px-3.5 py-1.5 rounded bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white font-semibold text-xs flex items-center gap-1.5 transition"
          >
            {isDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            <span>{isDeleting ? 'Deleting...' : confirmLabel}</span>
          </button>
        </div>
      </div>
    </NativeModalDialog>
  );
};

interface AlertModalProps {
  alert: AlertModalState | null;
  onClose: () => void;
}

export const AlertModal: React.FC<AlertModalProps> = ({ alert, onClose }) => {
  const titleId = useId();
  const isWarning = alert?.variant === 'warning';

  return (
    <NativeModalDialog isOpen={alert !== null} onClose={onClose} titleId={titleId}>
      {alert && (
        <div className="bg-docker-bg border border-docker-border rounded-xl w-[min(92vw,36rem)] shadow-2xl overflow-hidden text-xs text-docker-text">
          <div className="h-12 bg-docker-surface border-b border-docker-border px-4 flex items-center justify-between">
            <h1 id={titleId} className="text-sm font-bold text-docker-text flex items-center gap-2">
              {isWarning ? (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
              )}
              <span>{alert.title}</span>
            </h1>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="text-docker-muted hover:text-docker-text transition p-1 rounded"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-4 space-y-3">
            {alert.summary && (
              <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
                {alert.summary}
              </div>
            )}

            {alert.message && (
              <div className="bg-red-500/10 border border-red-500/30 rounded-lg p-3 text-xs text-red-300 font-mono whitespace-pre-wrap break-words select-text max-h-64 overflow-y-auto">
                {alert.message}
              </div>
            )}

            {alert.errors && alert.errors.length > 0 && (
              <div className="max-h-72 overflow-y-auto space-y-2">
                {alert.errors.map((errItem, idx) => (
                  <div
                    key={errItem.id ?? `${errItem.label}-${idx}`}
                    className="bg-docker-card border border-red-500/30 rounded-lg p-3 space-y-1"
                  >
                    <div className="font-mono font-semibold text-docker-text break-all">{errItem.label}</div>
                    <div className="text-red-300 text-[11px] font-mono whitespace-pre-wrap break-words select-text">
                      {errItem.message}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-docker-surface border-t border-docker-border px-4 py-3 flex justify-end">
            <button
              type="button"
              autoFocus
              onClick={onClose}
              className="px-4 py-1.5 rounded bg-docker-blue hover:bg-docker-blue/90 text-black font-semibold text-xs transition"
            >
              OK
            </button>
          </div>
        </div>
      )}
    </NativeModalDialog>
  );
};
