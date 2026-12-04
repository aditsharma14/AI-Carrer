import { describe, it, expect } from 'vitest';
import { axiosClient } from './axiosClient';

// The API refuses /auth/refresh and /auth/logout without a custom header (CSRF defence,
// AUTH-03), so the client must always send one.
describe('axiosClient', () => {
  it('sends X-Requested-With on every request', () => {
    expect(axiosClient.defaults.headers['X-Requested-With']).toBe('XMLHttpRequest');
  });

  it('sends cookies (the refresh token travels as an httpOnly cookie)', () => {
    expect(axiosClient.defaults.withCredentials).toBe(true);
  });
});
