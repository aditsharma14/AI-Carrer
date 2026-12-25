import { useForm, useWatch, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { m as motion } from 'framer-motion';
import { jobPostingSchema } from '../../shared/lib/schemas/job.schema';
import { Input } from '../../shared/components/Input';
import { Button } from '../../shared/components/Button';
import { Card, CardHeader } from '../../shared/components/Card';
import { FilterSelect } from '../../shared/components/FilterSelect';
import { fadeUp } from '../../shared/lib/motion';
import { Skeleton } from '../../shared/components/Skeleton';
import { ErrorState } from '../../shared/components/ErrorState';
import { UnsavedChangesGuard } from '../../shared/components/UnsavedChangesGuard';
import { releaseEntry } from '../../shared/lib/unsavedHistory';
import { loadDraft, saveDraft, clearDraft } from '../../shared/lib/drafts';
import { useAuth } from '../auth/AuthContext';
import { useCreateJob, useJob, useUpdateJob } from './hooks';

const TYPE_OPTIONS = [
  { value: 'full_time', label: 'Full-time' },
  { value: 'part_time', label: 'Part-time' },
  { value: 'contract', label: 'Contract' },
  { value: 'internship', label: 'Internship' },
];

const DRAFT = 'job:new';
const FIELDS = ['title', 'location', 'employmentType', 'description'];
const FIELD_LABEL = {
  title: 'Job title',
  location: 'Location',
  employmentType: 'Employment type',
  description: 'Description',
};
const TYPE_LABEL = Object.fromEntries(TYPE_OPTIONS.map((o) => [o.value, o.label]));
/** @param {string} field @param {any} value */
const shown = (field, value) =>
  (field === 'employmentType' ? (TYPE_LABEL[value] ?? value) : value) || '(empty)';
/** The form's values as the server stores them, for comparing. @param {any} job */
const asValues = (job) => ({
  title: job.title,
  location: job.location ?? '',
  employmentType: job.employmentType || 'full_time',
  description: job.description,
});

// One form for a new job and for editing a saved one (/app/jobs/:jobId/edit). A new job is saved as a draft or published at once; an edit
// never touches the status, which is changed from the job page (publish, close, reopen).
export function JobFormPage() {
  const { jobId } = useParams();
  const editing = Boolean(jobId);
  const { data: existing, isLoading, isError, refetch } = useJob(editing ? jobId : undefined);
  const navigate = useNavigate();
  const createJob = useCreateJob();
  const updateJob = useUpdateJob(jobId);
  const [saveError, setSaveError] = useState(/** @type {string | null} */ (null));
  // The saved job the form was filled from: what "changed" is measured against, and the revision the save names.
  const [base, setBase] = useState(/** @type {any} */ (null));
  // Someone saved first (409 STALE_EDIT): their job, and for each field BOTH people changed my text, waiting for an answer.
  const [conflict, setConflict] = useState(/** @type {any} */ (null));
  const adopted = useRef(/** @type {any} */ (null)); // the copy of the job the form was last filled from
  const left = useRef(false); // a save went through and the page is being left
  const busy = useRef(false); // set at once (validation is async), so two clicks in one tick cannot send two requests
  const conflictRef = useRef(/** @type {HTMLElement | null} */ (null));
  const {
    register,
    control,
    handleSubmit,
    reset,
    setValue,
    formState: { errors, isDirty },
  } = useForm(
    /** @type {any} */ ({
      resolver: /** @type {any} */ (zodResolver(jobPostingSchema)),
      defaultValues: {
        title: '',
        location: '',
        employmentType: 'full_time',
        description: '',
        status: 'draft',
      },
    })
  );

  // What was typed into a new job and not saved comes back after a reload, a removed membership or an ended session (P2-06, P2-07). It is
  // kept for this person only and cleared when the job is saved or they sign out.
  const { user } = useAuth();
  const userId = /** @type {any} */ (user)?.id;
  const [restored] = useState(() => !editing && !!loadDraft(userId, DRAFT));
  useEffect(() => {
    if (editing) return;
    const draft = loadDraft(userId, DRAFT);
    if (draft) {
      reset({ ...draft, status: 'draft' }, { keepDefaultValues: true });
    }
  }, [editing, userId, reset]);
  const typed = useWatch({ control });
  useEffect(() => {
    if (editing || left.current) return;
    const { title, location, employmentType, description } = typed;
    if (!title && !location && !description) clearDraft(userId, DRAFT);
    else saveDraft(userId, DRAFT, { title, location, employmentType, description });
  }, [editing, userId, typed]);

  // Filled from the saved job when it arrives, and again when a newer copy arrives while nothing has been typed. Never while the form
  // holds changes: a background re-read must not wipe what someone is typing.
  useEffect(() => {
    if (existing && existing !== adopted.current && (!adopted.current || !isDirty)) {
      adopted.current = existing;
      reset({ ...asValues(existing), status: existing.status });
      setBase(existing);
    }
  }, [existing, reset, isDirty]);

  useEffect(() => {
    if (conflict) conflictRef.current?.focus();
  }, [conflict]);

  async function create(/** @type {any} */ values, /** @type {'draft' | 'open'} */ status) {
    try {
      const job = await createJob.mutateAsync({ ...values, status });
      left.current = true;
      clearDraft(userId, DRAFT);
      await releaseEntry(); // the guard's extra history entry goes first, so one Back from the saved job leaves the form
      navigate(`/app/jobs/${job.id}`, { replace: true }); // a saved form is not a page to come Back to
    } catch {
      // The failure is already on screen (the default mutation error handler) and the form keeps what was typed.
    }
  }

  async function save(/** @type {any} */ values) {
    // Only what this person changed, against the version the form was filled from; the status is not part of an edit.
    const was = asValues(base);
    const changed = Object.fromEntries(
      FIELDS.filter((f) => values[f] !== /** @type {any} */ (was)[f]).map((f) => [f, values[f]])
    );
    if (Object.keys(changed).length === 0) {
      left.current = true;
      await releaseEntry();
      navigate(`/app/jobs/${jobId}`, { replace: true }); // nothing to save
      return;
    }
    setSaveError(null);
    try {
      await updateJob.mutateAsync({ ...changed, contentRev: base.contentRev ?? 0 });
    } catch (error) {
      const current =
        /** @type {any} */ (error)?.code === 'STALE_EDIT'
          ? /** @type {any} */ (error).details?.current
          : null;
      if (current) {
        // The typed text stays. What only they changed is taken, what only this person changed is kept, and what both changed is asked.
        const theirs = asValues(current);
        const asked = FIELDS.filter((f) => {
          const t = /** @type {any} */ (theirs)[f] !== /** @type {any} */ (was)[f];
          const m = /** @type {any} */ (changed)[f] !== undefined;
          return t && m && /** @type {any} */ (changed)[f] !== /** @type {any} */ (theirs)[f];
        });
        for (const f of FIELDS) {
          if (
            /** @type {any} */ (theirs)[f] !== /** @type {any} */ (was)[f] &&
            /** @type {any} */ (changed)[f] === undefined
          )
            setValue(/** @type {any} */ (f), /** @type {any} */ (theirs)[f]);
        }
        setBase(current);
        setConflict({
          current: theirs,
          mine: Object.fromEntries(asked.map((f) => [f, /** @type {any} */ (changed)[f]])),
          asked,
          chosen: {},
        });
        return;
      }
      // The typed text stays in the form; nothing was saved, so say so and what to do.
      const reason = error instanceof Error && error.message ? ` ${error.message}` : '';
      setSaveError(
        `Your changes were not saved.${reason} Copy your text if you need it, then reload the page.`
      );
      return;
    }
    left.current = true;
    await releaseEntry();
    navigate(`/app/jobs/${jobId}`, { replace: true });
  }

  // Runs a submit handler unless one is still running. The button's own `loading` state arrives a render late.
  async function once(/** @type {any} */ event, /** @type {() => any} */ run) {
    if (busy.current) {
      event?.preventDefault?.();
      return;
    }
    busy.current = true;
    try {
      await run();
    } finally {
      busy.current = left.current; // after a successful save the form is on its way out: it stays closed to clicks
    }
  }

  /** @param {string} field @param {'mine' | 'theirs'} which */
  function choose(field, which) {
    setValue(
      /** @type {any} */ (field),
      which === 'mine' ? conflict.mine[field] : conflict.current[field],
      { shouldDirty: true }
    );
    setConflict({ ...conflict, chosen: { ...conflict.chosen, [field]: which } });
  }
  const unanswered = conflict
    ? conflict.asked.filter((/** @type {string} */ f) => !conflict.chosen[f])
    : [];

  if (editing && isLoading) return <Skeleton className="h-64 w-full max-w-2xl mx-auto" />;
  if (editing && (isError || !existing)) return <ErrorState onRetry={refetch} />;

  return (
    <form
      onSubmit={(event) =>
        once(event, () => handleSubmit(editing ? save : (values) => create(values, 'draft'))(event))
      }
      className="max-w-2xl mx-auto space-y-6"
    >
      <motion.div variants={fadeUp} initial="hidden" animate="show">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          {editing ? 'Edit job posting' : 'New job posting'}
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Requirements and seniority are extracted from the description automatically once saved.
        </p>
      </motion.div>

      <UnsavedChangesGuard when={isDirty} />
      {restored && (
        <p
          role="status"
          className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm text-indigo-800"
        >
          Restored what you had typed here last time. Nothing has been saved yet.
        </p>
      )}

      {conflict && (
        <section
          ref={conflictRef}
          tabIndex={-1}
          aria-labelledby="conflict-title"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 space-y-3"
        >
          <h2 id="conflict-title" className="font-semibold">
            This job was changed by someone else after you opened it
          </h2>
          {conflict.asked.length === 0 ? (
            <p>
              Your other changes are kept, and what they changed is now in the form. Nothing was
              saved yet: review the form, then save.
            </p>
          ) : (
            <p>
              Nothing was saved. You both changed the fields below: choose which text to keep for
              each one. What only they changed is already in the form, and what only you changed is
              kept.
            </p>
          )}
          {conflict.asked.map((/** @type {string} */ field) => (
            <fieldset key={field} className="rounded-md border border-amber-200 bg-white p-3">
              <legend className="px-1 font-medium">
                {/** @type {any} */ (FIELD_LABEL)[field]}
              </legend>
              <label className="flex flex-wrap items-start gap-2 py-1">
                <input
                  type="radio"
                  name={`choice-${field}`}
                  checked={conflict.chosen[field] === 'mine'}
                  onChange={() => choose(field, 'mine')}
                />
                <span className="font-medium">Keep mine</span>
                <span className="block w-full whitespace-pre-wrap pl-6 text-slate-700">
                  {shown(field, conflict.mine[field])}
                </span>
              </label>
              <label className="flex flex-wrap items-start gap-2 py-1">
                <input
                  type="radio"
                  name={`choice-${field}`}
                  checked={conflict.chosen[field] === 'theirs'}
                  onChange={() => choose(field, 'theirs')}
                />
                <span className="font-medium">Use theirs</span>
                <span className="block w-full whitespace-pre-wrap pl-6 text-slate-700">
                  {shown(field, conflict.current[field])}
                </span>
              </label>
            </fieldset>
          ))}
          {unanswered.length > 0 && (
            <p>
              Choose for:{' '}
              {unanswered
                .map((/** @type {string} */ f) => /** @type {any} */ (FIELD_LABEL)[f])
                .join(', ')}
              .
            </p>
          )}
        </section>
      )}

      {saveError && (
        <p
          role="alert"
          className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-sm text-rose-700"
        >
          {saveError}
        </p>
      )}

      <Card>
        <CardHeader title="Details" />
        <div className="space-y-5">
          <Input label="Job title" error={errors.title?.message} {...register('title')} />
          <Input label="Location" placeholder="Remote" {...register('location')} />

          <div>
            <label htmlFor="employmentType" className="text-sm font-medium text-slate-700">
              Employment type
            </label>
            <Controller
              control={control}
              name="employmentType"
              render={({ field }) => (
                <FilterSelect
                  id="employmentType"
                  className="mt-1.5 w-full"
                  value={field.value}
                  onChange={field.onChange}
                  options={TYPE_OPTIONS}
                />
              )}
            />
          </div>

          <div>
            <label htmlFor="description" className="text-sm font-medium text-slate-700">
              Description
            </label>
            <textarea
              id="description"
              rows={8}
              aria-invalid={!!errors.description}
              aria-describedby={errors.description ? 'description-error' : undefined}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
              placeholder="Responsibilities, requirements, nice-to-haves..."
              {...register('description')}
            />
            {errors.description && (
              <p id="description-error" className="text-xs text-rose-600 mt-1">
                {/** @type {any} */ (errors.description).message}
              </p>
            )}
          </div>
        </div>
      </Card>

      <div className="flex justify-end gap-2">
        {editing ? (
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={() => releaseEntry().then(() => navigate(`/app/jobs/${jobId}`))}
            >
              Cancel
            </Button>
            <Button type="submit" loading={updateJob.isPending} disabled={unanswered.length > 0}>
              Save changes
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              variant="secondary"
              loading={createJob.isPending}
              onClick={(/** @type {any} */ event) =>
                once(event, () => handleSubmit((values) => create(values, 'draft'))(event))
              }
            >
              Save as draft
            </Button>
            <Button
              type="button"
              loading={createJob.isPending}
              onClick={(/** @type {any} */ event) =>
                once(event, () => handleSubmit((values) => create(values, 'open'))(event))
              }
            >
              Publish
            </Button>
          </>
        )}
      </div>
    </form>
  );
}
