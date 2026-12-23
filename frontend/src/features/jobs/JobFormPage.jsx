import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState } from 'react';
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
import { useCreateJob, useJob, useUpdateJob } from './hooks';

const TYPE_OPTIONS = [
  { value: 'full_time', label: 'Full-time' },
  { value: 'part_time', label: 'Part-time' },
  { value: 'contract', label: 'Contract' },
  { value: 'internship', label: 'Internship' },
];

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
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors },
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

  useEffect(() => {
    if (existing) {
      reset({
        title: existing.title,
        location: existing.location ?? '',
        employmentType: existing.employmentType || 'full_time',
        description: existing.description,
        status: existing.status,
      });
    }
  }, [existing, reset]);

  async function create(/** @type {any} */ values, /** @type {'draft' | 'open'} */ status) {
    const job = await createJob.mutateAsync({ ...values, status });
    navigate(`/app/jobs/${job.id}`);
  }

  async function save(/** @type {any} */ values) {
    // The status is not part of an edit: it changes from the job page.
    const fields = {
      title: values.title,
      location: values.location,
      employmentType: values.employmentType,
      description: values.description,
    };
    setSaveError(null);
    try {
      await updateJob.mutateAsync(fields);
    } catch (error) {
      // The typed text stays in the form; nothing was saved, so say so and what to do.
      const reason = error instanceof Error && error.message ? ` ${error.message}` : '';
      setSaveError(
        `Your changes were not saved.${reason} Copy your text if you need it, then reload the page.`
      );
      return;
    }
    navigate(`/app/jobs/${jobId}`);
  }

  if (editing && isLoading) return <Skeleton className="h-64 w-full max-w-2xl mx-auto" />;
  if (editing && (isError || !existing)) return <ErrorState onRetry={refetch} />;

  return (
    <form
      onSubmit={handleSubmit(editing ? save : (values) => create(values, 'draft'))}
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
              onClick={() => navigate(`/app/jobs/${jobId}`)}
            >
              Cancel
            </Button>
            <Button type="submit" loading={updateJob.isPending}>
              Save changes
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              variant="secondary"
              loading={createJob.isPending}
              onClick={handleSubmit((values) => create(values, 'draft'))}
            >
              Save as draft
            </Button>
            <Button
              type="button"
              loading={createJob.isPending}
              onClick={handleSubmit((values) => create(values, 'open'))}
            >
              Publish
            </Button>
          </>
        )}
      </div>
    </form>
  );
}
