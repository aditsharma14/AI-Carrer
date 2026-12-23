import { Modal } from './Modal';
import { Button } from './Button';

// A yes/no question in a dialog, for actions that are hard to take back or that other people notice (closing a job, removing a member,
// withdrawing an application). Built on Modal, so focus, Escape and the hidden page behind it are already handled.
/**
 * @param {{ open: boolean; title: string; children: import('react').ReactNode; confirmLabel: string; cancelLabel?: string; destructive?: boolean; loading?: boolean; onConfirm: () => void; onCancel: () => void }} props
 */
export function ConfirmDialog(
  /** @type {any} */ {
    open,
    title,
    children,
    confirmLabel,
    cancelLabel = 'Cancel',
    destructive = false,
    loading = false,
    onConfirm,
    onCancel,
  }
) {
  return (
    <Modal open={open} onClose={onCancel} title={title}>
      <div className="space-y-3 text-sm text-slate-600">{children}</div>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button
          variant={destructive ? 'destructive' : 'primary'}
          loading={loading}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
