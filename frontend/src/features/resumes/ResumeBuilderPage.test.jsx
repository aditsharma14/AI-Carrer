import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

vi.mock('./hooks', () => ({
  useCreateManualResume: vi.fn(),
  useUpdateResume: vi.fn(),
  useResume: vi.fn(),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { useCreateManualResume, useUpdateResume, useResume } from './hooks';
import { ResumeBuilderPage } from './ResumeBuilderPage';
import { resumeToFormValues, formValuesToPayload } from './resumeForm';

const existing = {
  id: 'r1',
  title: 'Backend CV',
  structuredData: {
    summary: 'Builds APIs',
    skills: ['go', 'node.js'],
    experience: [
      { _id: 'x', title: 'Dev', company: 'Acme', startDate: '2020', endDate: '', description: '' },
    ],
    education: [{ school: 'MIT', degree: 'BSc', year: '2019' }],
  },
};

const createMutateAsync = vi.fn();
const updateMutateAsync = vi.fn();

function renderAt(/** @type {any} */ path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/app/resumes/new" element={<ResumeBuilderPage />} />
        <Route path="/app/resumes/:resumeId/edit" element={<ResumeBuilderPage />} />
        <Route path="/app/resumes/:resumeId" element={<p>resume detail page</p>} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  /** @type {any} */ (useCreateManualResume).mockReturnValue({
    mutateAsync: createMutateAsync,
    isPending: false,
  });
  /** @type {any} */ (useUpdateResume).mockReturnValue({
    mutateAsync: updateMutateAsync,
    isPending: false,
  });
  /** @type {any} */ (useResume).mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
  });
  createMutateAsync.mockResolvedValue({ id: 'new-1' });
  updateMutateAsync.mockResolvedValue({ id: 'r1' });
});

describe('ResumeBuilderPage edit mode', () => {
  it('loads the existing resume into the form', async () => {
    /** @type {any} */ (useResume).mockReturnValue({
      data: existing,
      isLoading: false,
      isError: false,
    });
    renderAt('/app/resumes/r1/edit');

    expect(await screen.findByRole('heading', { name: 'Edit resume' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Resume name')).toHaveValue('Backend CV'));
    expect(screen.getByLabelText(/Skills/)).toHaveValue('go, node.js');
    expect(screen.getByLabelText('Company')).toHaveValue('Acme');
    expect(screen.getByLabelText('School')).toHaveValue('MIT');
  });

  it('saves with an UPDATE (not a create), sending the edited fields, then returns to the resume', async () => {
    /** @type {any} */ (useResume).mockReturnValue({
      data: existing,
      isLoading: false,
      isError: false,
    });
    renderAt('/app/resumes/r1/edit');
    const title = await screen.findByLabelText('Resume name');
    await waitFor(() => expect(title).toHaveValue('Backend CV'));

    await userEvent.clear(title);
    await userEvent.type(title, 'Renamed CV');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalledTimes(1));
    const payload = updateMutateAsync.mock.calls[0][0];
    expect(payload.title).toBe('Renamed CV');
    expect(payload.skills).toEqual(['go', 'node.js']);
    expect(payload.experience[0]).toMatchObject({ title: 'Dev', company: 'Acme' });
    expect(createMutateAsync).not.toHaveBeenCalled();
    expect(await screen.findByText('resume detail page')).toBeInTheDocument();
  });

  it('shows a skeleton while the resume loads and does not render the form', () => {
    /** @type {any} */ (useResume).mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
    });
    renderAt('/app/resumes/r1/edit');
    expect(screen.queryByLabelText('Resume name')).not.toBeInTheDocument();
  });

  it('create mode still creates', async () => {
    renderAt('/app/resumes/new');
    await userEvent.type(await screen.findByLabelText('Resume name'), 'Fresh CV');
    await userEvent.click(screen.getByRole('button', { name: 'Save resume' }));

    await waitFor(() => expect(createMutateAsync).toHaveBeenCalledTimes(1));
    expect(createMutateAsync.mock.calls[0][0]).toMatchObject({ title: 'Fresh CV', skills: [] });
    expect(updateMutateAsync).not.toHaveBeenCalled();
  });
});

describe('form value helpers', () => {
  it('round-trips a resume through the form shape', () => {
    const values = resumeToFormValues(existing);
    expect(values.skills).toBe('go, node.js');
    expect(values.experience[0]).not.toHaveProperty('_id');
    expect(formValuesToPayload(values).skills).toEqual(['go', 'node.js']);
    expect(formValuesToPayload({ ...values, skills: '' }).skills).toEqual([]);
  });
});
