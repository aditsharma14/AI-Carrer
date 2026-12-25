import { describe, it, expect } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LoginPage } from './LoginPage';
import { AuthProvider } from './AuthContext';
import { axiosClient } from '../../shared/api/axiosClient';

// The real form, the real context and the real API module over a stand-in network: the server says "busy" once, the page says so,
// sends the same sign-in again by itself (once, not twice at the same time) and gets in.
const answer = (
  /** @type {any} */ config,
  /** @type {number} */ status,
  /** @type {any} */ data,
  headers = {}
) => Promise.resolve({ config, status, statusText: '', data, headers });
const refuse = (
  /** @type {any} */ config,
  /** @type {number} */ status,
  /** @type {any} */ data,
  headers = {}
) => {
  const error = new Error(`status ${status}`);
  Object.assign(error, { config, isAxiosError: true, response: { config, status, data, headers } });
  return Promise.reject(error);
};

describe('sign-in when the server is busy', () => {
  it('shows "Busy, trying again", sends the sign-in again by itself, and does not send two at once', async () => {
    /** @type {string[]} */
    const sent = [];
    /** @type {() => void} */
    let finishSecond = () => {};
    axiosClient.defaults.adapter = (config) => {
      if (config.url === '/auth/refresh') return refuse(config, 401, { code: 'UNAUTHORIZED' });
      if (config.url === '/auth/login') {
        sent.push(config.data);
        if (sent.length === 1)
          return refuse(config, 503, { code: 'BUSY', message: 'busy' }, { 'retry-after': '0.001' });
        return new Promise(
          (resolve) =>
            (finishSecond = () =>
              resolve({
                config,
                status: 200,
                statusText: '',
                headers: {},
                data: {
                  accessToken: 'token',
                  user: { id: 'u1', name: 'Student', email: 'a@example.test' },
                },
              }))
        );
      }
      return answer(config, 200, {});
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <AuthProvider>
            <LoginPage />
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );
    await userEvent.type(await screen.findByLabelText('Email'), 'a@example.test');
    await userEvent.type(screen.getByLabelText('Password'), 'a-long-enough-password');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    expect(await screen.findByText('Busy, trying again…')).toBeInTheDocument();
    await waitFor(() => expect(sent).toHaveLength(2)); // sent again by itself
    expect(sent[1]).toBe(sent[0]); // the same sign-in, not a new one
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toHaveLength(2); // still waiting for the second answer: nothing else was sent
    finishSecond();
    await waitFor(() => expect(screen.queryByText('Busy, trying again…')).not.toBeInTheDocument());
    expect(sent).toHaveLength(2);
  });
});
