import axios from 'axios';
import { getAccessToken, setAccessToken, clearAccessToken } from '../../features/auth/tokenStore';
import { getActiveOrgId } from '../../features/organizations/orgStore';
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
  // A filter that is not set is not sent (P2-01). `status=` is not a value the API's validators accept, so a page that sent its empty filter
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

async function refreshAccessToken() {
  // Dedupe concurrent 401s into a single refresh call instead of firing one
  // refresh request per failed request.
  if (!refreshPromise) {
    refreshPromise = axios
      .post(
        `${BASE_URL}/auth/refresh`,
        {},
        { withCredentials: true, headers: { 'X-Requested-With': 'XMLHttpRequest' } }
      )
      .then((res) => {
        setAccessToken(res.data.accessToken);
        return res.data.accessToken;
      })
      .finally(() => {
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
      } catch {
        clearAccessToken();
        window.location.assign('/login');
        return Promise.reject(toApiError(error));
      }
    }
    return Promise.reject(toApiError(error));
  }
);
