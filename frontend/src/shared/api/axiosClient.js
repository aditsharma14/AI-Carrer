import axios from 'axios';
import {
  getAccessToken,
  setAccessToken,
  clearAccessToken,
  clearSessionHint,
} from '../../features/auth/tokenStore';
import { getActiveOrgId, reportNotMember } from '../../features/organizations/orgStore';
import { toApiError } from './apiError';

const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000/api/v1';

export const axiosClient = axios.create({
  baseURL: BASE_URL,
  withCredentials: true, // refresh token travels as an httpOnly cookie
  // The API requires a custom header on the cookie routes (refresh, logout) so a page on
  // another site cannot trigger them with the user's cookie (CSRF). Any value will do.
  headers: { 'X-Requested-With': 'XMLHttpRequest' },
});

axiosClient.interceptors.request.use((config) => {
  // A filter that is not set is not sent. `status=` is not a value the API's validators accept, so a page that sent its empty filter
  // got a 400 and showed "Something went wrong"; undefined and null are already skipped by axios, the empty string was not.
  if (config.params) config.params = withoutEmptyValues(config.params);

  const token = getAccessToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;

  const orgId = getActiveOrgId();
  if (orgId) config.headers['X-Org-Id'] = orgId;

  return config;
});

/** @param {Record<string, unknown>} params */
export function withoutEmptyValues(params) {
  return Object.fromEntries(
    Object.entries(params).filter(
      ([, value]) => value !== '' && value !== null && value !== undefined
    )
  );
}

/** @type {any} */
let refreshPromise = null;

// Only the server saying "401: this session is not valid" ends a session. A refused-for-now answer (429, 503, any 5xx) or no answer at all
// (offline, a dropped connection, a proxy timeout) says nothing about the session: the person stays on the page with whatever they have
// typed, the client waits for the time the server named in Retry-After, and tries again. After a few tries the failed request reports its
// error and the page still stays; the next request that needs a token starts again.
const REFRESH_ATTEMPTS = 4;
const DEFAULT_WAIT_MS = 2000;
const LONGEST_WAIT_MS = 30000;

/**
 * @param {any} error
 * @param {number} attempt
 */
function waitBeforeRetry(error, attempt) {
  const seconds = Number(error?.response?.headers?.['retry-after']);
  const asked =
    Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : DEFAULT_WAIT_MS * attempt;
  return Math.min(asked, LONGEST_WAIT_MS);
}

async function requestNewToken() {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const res = await axios.post(
        `${BASE_URL}/auth/refresh`,
        {},
        { withCredentials: true, headers: { 'X-Requested-With': 'XMLHttpRequest' } }
      );
      setAccessToken(res.data.accessToken);
      return res.data.accessToken;
    } catch (error) {
      if (/** @type {any} */ (error)?.response?.status === 401 || attempt >= REFRESH_ATTEMPTS)
        throw error;
      await new Promise((resolve) => setTimeout(resolve, waitBeforeRetry(error, attempt)));
    }
  }
}

async function refreshAccessToken() {
  // Dedupe concurrent 401s into a single refresh call instead of firing one
  // refresh request per failed request.
  if (!refreshPromise) {
    refreshPromise = requestNewToken().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

// A 401 from these calls is not "the access token expired": there is no session yet (refresh), the password is wrong (login), or the
// link is bad. Refreshing and redirecting on it made every anonymous visitor reload /login in a loop, one refresh per turn, until the
// auth rate limit answered 429. The resend call is not listed: it needs a session, so its 401 does mean an expired token.
const NO_SESSION_REFRESH =
  /^\/auth\/(refresh|login|signup|forgot-password|reset-password|verify-email)$/;

export const SESSION_ENDED = 'signedOut';
export const NOT_A_MEMBER = 'User is not a member of the requested organization';

axiosClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    if (
      error.response?.status === 401 &&
      !original._retried &&
      !NO_SESSION_REFRESH.test(original.url || '')
    ) {
      original._retried = true;
      try {
        const token = await refreshAccessToken();
        original.headers.Authorization = `Bearer ${token}`;
        return axiosClient(original);
      } catch (refreshError) {
        // Not a 401 from the refresh itself: the session may be fine, so the page, its form and its token state stay as they are.
        if (/** @type {any} */ (refreshError)?.response?.status !== 401)
          return Promise.reject(toApiError(refreshError));
        clearAccessToken();
        clearSessionHint();
        // The login page says why the person is there; an explicit sign-out never sets this.
        sessionStorage.setItem(SESSION_ENDED, 'expired');
        window.location.assign('/login');
        return Promise.reject(toApiError(error));
      }
    }
    // The organization the page works in no longer has this person as a member: the organization context says so and moves on.
    if (error.response?.status === 403 && error.response.data?.message === NOT_A_MEMBER) {
      const orgId = original?.headers?.['X-Org-Id'];
      if (orgId) reportNotMember(orgId);
    }
    return Promise.reject(toApiError(error));
  }
);
