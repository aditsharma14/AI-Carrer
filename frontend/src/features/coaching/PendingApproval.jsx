import { Check, X } from 'lucide-react';
import { Button } from '../../shared/components/Button';

// What the coach is asking permission to do. Nothing has happened yet: Approve makes the server do it (once), Reject drops it.
/**
 * @param {{ description: any; onDecide: (decision: any) => null; isDeciding?: boolean }} props
 */
export function PendingApproval(/** @type {any} */ { description, onDecide, isDeciding = false }) {
  return (
    <section
      role="group"
      aria-label="Approval needed"
      className="rounded-xl border border-amber-300 bg-amber-50 p-4"
    >
      <h2 className="text-sm font-semibold text-amber-900">
        The coach is asking for your approval
      </h2>
      <p className="mt-1 text-sm text-amber-900">{description}</p>
      <div className="mt-3 flex gap-2">
        <Button size="sm" onClick={() => onDecide('approve')} disabled={isDeciding}>
          <Check size={14} /> Approve
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => onDecide('reject')}
          disabled={isDeciding}
        >
          <X size={14} /> Reject
        </Button>
      </div>
    </section>
  );
}
