import { useState } from 'react';
import { Badge } from '../../shared/components/Badge';
import { Button } from '../../shared/components/Button';
import { STATUS_LABEL, STATUS_VARIANT, allowedNext } from '../pipeline/transitions';
import { useUpdateApplicationStatus } from './hooks';
import { useOrg } from '../organizations/OrgContext';
import { can } from '../../shared/access/access';

// Shows where a candidate is in the pipeline and, unless that stage is final, offers only
// the moves the server will accept. A move is chosen, then confirmed with a button, so a
// stray click cannot change a hiring decision.
/**
 * @param {{ jobId: string; applicationId: any; status: any }} props
 */
export function ApplicationStatusControl(/** @type {any} */ { jobId, applicationId, status }) {
  const [target, setTarget] = useState('');
  const update = useUpdateApplicationStatus(jobId);
  const { role } = useOrg();
  // Only a role that may move candidates is offered the move (a hiring manager is refused it, S-1); where the candidate stands is shown to all.
  const options = can(role, 'candidate.move') ? allowedNext(status) : null;

  if (!applicationId || !status) return null;

  function move() {
    if (!target) return;
    update.mutate(/** @type {any} */ ({ applicationId, status: target, expectedStatus: status }), {
      onSuccess: () => setTarget(''),
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant={/** @type {any} */ (STATUS_VARIANT)[status] || 'neutral'}>
        {/** @type {any} */ (STATUS_LABEL)[status] || status}
      </Badge>
      {options === null ? null : options.length === 0 ? (
        <span className="text-xs text-slate-400">Final</span>
      ) : (
        <>
          <label className="sr-only" htmlFor={`move-${applicationId}`}>
            Move to stage
          </label>
          <select
            id={`move-${applicationId}`}
            value={target}
            onChange={(event) => setTarget(event.target.value)}
            className="h-8 rounded-lg border border-slate-300 bg-white px-2 text-sm"
          >
            <option value="">Move to…</option>
            {options.map((/** @type {any} */ next) => (
              <option key={next} value={next}>
                {/** @type {any} */ (STATUS_LABEL)[next]}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            variant="secondary"
            disabled={!target}
            loading={update.isPending}
            onClick={move}
          >
            Move
          </Button>
        </>
      )}
    </div>
  );
}
