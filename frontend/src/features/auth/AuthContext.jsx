import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { authApi } from './api';
import { announceJoinedOrg, rememberOrgId } from '../organizations/orgStore';
import { clearDraftsOf } from '../../shared/lib/drafts';
import {
  getAccessToken,
  setAccessToken,
  clearAccessToken,
  hasSessionHint,
  setSessionHint,
  clearSessionHint,
} from './tokenStore';

const RECONNECT_FIRST_WAIT_MS = 2000;
const RECONNECT_LONGEST_WAIT_MS = 30000;

const AuthContext = createContext(/** @type {any} */ (null));

// Rarely-changing, cross-cutting global (current user) — exactly the case
// React Context is for. Everything else (resumes, jobs, candidates) is server
// state and goes through React Query instead.
/**
 * @param {{ children: import('react').ReactNode }} props
 */
export function AuthProvider(/** @type {any} */ { children }) {
  const [user, setUser] = useState(/** @type {any} */ (null));
  // loading | authenticated | anonymous | reconnecting (the server could not be asked, or said "not now": the session is not known to be over)
  const [status, setStatus] = useState('loading');
  // How many times in a row the server could not be asked while reconnecting: it sets how long to wait before the next try.
  const [failedTries, setFailedTries] = useState(0);

  // Asks the server whether this browser still has a session. ONLY a 401 means it has not: a 429, a 503, any other server error or no
  // answer at all says nothing about the session, so the person is not sent to the sign-in page and the hint stays (a reload or a new tab
  // during a busy moment must not look like being signed out).
  const restoreSession = useCallback(() => {
    // while reconnecting the page stays as it is (no flash of the loading screen on every try)
    setStatus((current) => (current === 'reconnecting' ? current : 'loading'));
    return authApi
      .refresh()
      .then(async (data) => {
        setAccessToken(data.accessToken);
        const me = await authApi.me();
        setUser(me);
        setFailedTries(0);
        setStatus('authenticated');
      })
      .catch((/** @type {any} */ error) => {
        if (error?.status === 401) {
          clearSessionHint();
          setStatus('anonymous');
        } else {
          setFailedTries((n) => n + 1);
          setStatus('reconnecting');
        }
      });
  }, []);

  // Reconnecting retries by itself: after 2 s, then 4, 8, 16 and never more than 30 s apart, and at once when the browser says it is back
  // online. The Try again button stays for people who do not want to wait. A 401 ends it (the sign-in page), a success ends it.
  useEffect(() => {
    if (status !== 'reconnecting') return undefined;
    const timer = setTimeout(
      restoreSession,
      Math.min(
        RECONNECT_FIRST_WAIT_MS * 2 ** Math.max(failedTries - 1, 0),
        RECONNECT_LONGEST_WAIT_MS
      )
    );
    window.addEventListener('online', restoreSession);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', restoreSession);
    };
  }, [status, failedTries, restoreSession]);

  useEffect(() => {
    // A browser that never signed in here has no session to restore: do not ask (the answer is a 401 in the console).
    if (!hasSessionHint()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one state change at start-up, nothing to wait for
      setStatus('anonymous');
      return;
    }
    restoreSession();
  }, [restoreSession]);

  const login = useCallback(async (/** @type {any} */ credentials) => {
    const data = await authApi.login(credentials);
    setAccessToken(data.accessToken);
    setSessionHint();
    setUser(data.user);
    setStatus('authenticated');
    return data.user;
  }, []);

  const demoLogin = useCallback(async (/** @type {any} */ account) => {
    const data = await authApi.demoLogin(account);
    setAccessToken(data.accessToken);
    setSessionHint();
    setUser(data.user);
    setStatus('authenticated');
    return data.user;
  }, []);

  const signup = useCallback(async (/** @type {any} */ payload) => {
    const data = await authApi.signup(payload);
    // Real email is connected: the form answers the same for every address and nobody is signed in by typing one (ADR 0047).
    if (data.status === 'check_your_email') return null;
    // Signed up from an invitation link: open the organization they were invited to, and say so.
    if (data.joinedOrgId) {
      rememberOrgId(data.user.id, data.joinedOrgId);
      announceJoinedOrg(data.joinedOrgId);
    }
    setAccessToken(data.accessToken);
    setSessionHint();
    setUser(data.user);
    setStatus('authenticated');
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    await authApi.logout().catch(() => {});
    clearDraftsOf(user?.id); // the next person on this computer must not see what this one typed
    clearAccessToken();
    clearSessionHint();
    setUser(null);
    setStatus('anonymous');
  }, [user?.id]);

  return (
    <AuthContext.Provider
      value={{
        user,
        status,
        retrySession: restoreSession,
        login,
        demoLogin,
        signup,
        logout,
        hasToken: !!getAccessToken(),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- context + its hook are co-located intentionally
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
