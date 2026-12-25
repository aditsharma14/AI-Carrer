import { useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate, useParams } from 'react-router-dom';
import { useEffect } from 'react';
import { m as motion } from 'framer-motion';
import { Plus, Trash2 } from 'lucide-react';
import { resumeBuilderSchema } from '../../shared/lib/schemas/resume.schema';
import { Input } from '../../shared/components/Input';
import { Button } from '../../shared/components/Button';
import { Card, CardHeader } from '../../shared/components/Card';
import { fadeUp } from '../../shared/lib/motion';
import { UnsavedChangesGuard } from '../../shared/components/UnsavedChangesGuard';
import { releaseEntry } from '../../shared/lib/unsavedHistory';
import { Skeleton } from '../../shared/components/Skeleton';
import { ErrorState } from '../../shared/components/ErrorState';
import { useCreateManualResume, useResume, useUpdateResume } from './hooks';
import { resumeToFormValues, formValuesToPayload } from './resumeForm';

// Layout: one column of section cards (Basics, Experience, Education, Skills)
// rather than a multi-step wizard — a resume's sections aren't sequential
// dependencies, so there's no reason to force seekers through steps one at a time.
//
// One page, two modes: /app/resumes/new creates a resume, /app/resumes/:resumeId/edit
// edits one (saving writes a new version on the server; earlier versions are kept).
export function ResumeBuilderPage() {
  const { resumeId } = useParams();
  const isEdit = Boolean(resumeId);
  const navigate = useNavigate();
  const createResume = useCreateManualResume();
  const updateResume = useUpdateResume(resumeId);
  const existing = useResume(isEdit ? resumeId : undefined);
  const saving = isEdit ? updateResume : createResume;

  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors, isDirty, isSubmitSuccessful },
  } = useForm(
    /** @type {any} */ ({
      resolver: /** @type {any} */ (zodResolver(resumeBuilderSchema)),
      defaultValues: { title: '', summary: '', skills: '', experience: [], education: [] },
    })
  );

  // Longest form in the app (Basics + repeatable Experience/Education) — the
  // one place losing unsaved work to an accidental refresh actually stings.

  // Fill the form once the resume being edited has loaded.
  useEffect(() => {
    if (isEdit && existing.data) reset(resumeToFormValues(existing.data));
  }, [isEdit, existing.data, reset]);

  const experience = useFieldArray({ control, name: 'experience' });
  const education = useFieldArray({ control, name: 'education' });

  async function onSubmit(/** @type {any} */ values) {
    try {
      const resume = await saving.mutateAsync(formValuesToPayload(values));
      await releaseEntry();
      navigate(`/app/resumes/${resume.id}`, { replace: true });
    } catch {
      // The failure is already on screen (the default mutation error handler); what was typed stays in the form.
    }
  }

  if (isEdit && existing.isLoading) return <Skeleton className="h-64 w-full max-w-2xl mx-auto" />;
  if (isEdit && (existing.isError || !existing.data))
    return <ErrorState onRetry={existing.refetch} />;

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="max-w-2xl mx-auto space-y-6">
      <UnsavedChangesGuard when={isDirty && !isSubmitSuccessful} />
      <motion.div variants={fadeUp} initial="hidden" animate="show">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          {isEdit ? 'Edit resume' : 'Build a resume'}
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          {isEdit
            ? 'Saving keeps your earlier versions.'
            : 'Fill in your details — you can edit this anytime.'}
        </p>
      </motion.div>

      <Card>
        <CardHeader title="Basics" />
        <div className="space-y-4">
          <Input
            label="Resume name"
            placeholder="e.g. Senior Backend Engineer"
            error={errors.title?.message}
            {...register('title')}
          />
          <div>
            <label htmlFor="summary" className="text-sm font-medium text-slate-700">
              Summary
            </label>
            <textarea
              id="summary"
              rows={3}
              className="mt-1.5 w-full resize-none rounded-lg border border-slate-300 px-3 py-2 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
              placeholder="A short professional summary..."
              {...register('summary')}
            />
          </div>
          <Input
            label="Skills (comma separated)"
            placeholder="React, Node.js, SQL"
            {...register('skills')}
          />
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Experience"
          action={
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() =>
                experience.append({
                  title: '',
                  company: '',
                  startDate: '',
                  endDate: '',
                  description: '',
                })
              }
            >
              <Plus size={14} /> Add
            </Button>
          }
        />
        <div className="space-y-4">
          {experience.fields.map((field, index) => (
            <div
              key={field.id}
              className="rounded-lg border border-slate-200 p-4 space-y-3 transition-colors hover:border-slate-300"
            >
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => experience.remove(index)}
                  aria-label={`Remove experience ${index + 1}`}
                  className="rounded-md p-1 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 size={15} />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="Title"
                  error={/** @type {any} */ (errors.experience)?.[index]?.title?.message}
                  {...register(`experience.${index}.title`)}
                />
                <Input
                  label="Company"
                  error={/** @type {any} */ (errors.experience)?.[index]?.company?.message}
                  {...register(`experience.${index}.company`)}
                />
                <Input
                  label="Start date"
                  placeholder="Jan 2022"
                  error={/** @type {any} */ (errors.experience)?.[index]?.startDate?.message}
                  {...register(`experience.${index}.startDate`)}
                />
                <Input
                  label="End date"
                  placeholder="Present"
                  {...register(`experience.${index}.endDate`)}
                />
              </div>
              <Input label="Description" {...register(`experience.${index}.description`)} />
            </div>
          ))}
          {experience.fields.length === 0 && (
            <p className="text-sm text-slate-400">No experience added yet.</p>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Education"
          action={
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => education.append({ school: '', degree: '', year: '' })}
            >
              <Plus size={14} /> Add
            </Button>
          }
        />
        <div className="space-y-4">
          {education.fields.map((field, index) => (
            <div
              key={field.id}
              className="rounded-lg border border-slate-200 p-4 space-y-3 transition-colors hover:border-slate-300"
            >
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => education.remove(index)}
                  aria-label={`Remove education ${index + 1}`}
                  className="rounded-md p-1 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 size={15} />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="School"
                  error={/** @type {any} */ (errors.education)?.[index]?.school?.message}
                  {...register(`education.${index}.school`)}
                />
                <Input
                  label="Degree"
                  error={/** @type {any} */ (errors.education)?.[index]?.degree?.message}
                  {...register(`education.${index}.degree`)}
                />
                <Input label="Year" {...register(`education.${index}.year`)} />
              </div>
            </div>
          ))}
          {education.fields.length === 0 && (
            <p className="text-sm text-slate-400">No education added yet.</p>
          )}
        </div>
      </Card>

      <div className="flex justify-end gap-2">
        <Button type="submit" loading={saving.isPending}>
          {isEdit ? 'Save changes' : 'Save resume'}
        </Button>
      </div>
    </form>
  );
}
