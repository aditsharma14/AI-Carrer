import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../shared/api/axiosClient', () => ({
  axiosClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

import { axiosClient } from '../../shared/api/axiosClient';
import { resumesApi } from './api';

// The API-01 contract in the browser: these are the exact requests the backend routes accept.
describe('resumesApi', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    /** @type {any} */ (axiosClient.post).mockResolvedValue({ data: { ok: true } });
    /** @type {any} */ (axiosClient.patch).mockResolvedValue({ data: { ok: true } });
    /** @type {any} */ (axiosClient.delete).mockResolvedValue({ data: '' });
  });

  it('upload posts to /resumes/upload with the multipart field "resume" (not "file")', async () => {
    const file = new File(['%PDF-1.4'], 'cv.pdf', { type: 'application/pdf' });
    await resumesApi.upload(file);

    const [url, form] = /** @type {any} */ (axiosClient.post).mock.calls[0];
    expect(url).toBe('/resumes/upload');
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('resume')).toBe(file);
    expect(form.has('file')).toBe(false);
  });

  it('manual create posts to /resumes (there is no /resumes/manual route)', async () => {
    const payload = { title: 'CV', skills: [] };
    await resumesApi.createManual(payload);
    expect(axiosClient.post).toHaveBeenCalledWith('/resumes', payload);
  });

  it('update patches /resumes/:id and remove deletes it', async () => {
    await resumesApi.update('r1', { title: 'New' });
    expect(axiosClient.patch).toHaveBeenCalledWith('/resumes/r1', { title: 'New' });
    await resumesApi.remove('r1');
    expect(axiosClient.delete).toHaveBeenCalledWith('/resumes/r1');
  });
});
