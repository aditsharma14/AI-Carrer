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

const AuthContext = createContext(/** @type {any} */ (null));

// Rarely-changing, cross-cutting global (current user) — exactly the case
// React Context is for. Everything else (resumes, jobs, candidates) is server
// state and goes through React Query instead.
/**
 * @param {{ children: import('react').ReactNode }} props
 */
export function AuthProvider(/** @type {any} */ { children }) {
  const [user, setUser] = useState(/** @type {any} */ (null));
  const [status, setStatus] = useState('loading'); // loading | authenticated | anonymous

  useEffect(() => {
    // A browser that never signed in here has no session to restore: do not ask (the answer is a 401 in the console, P2-19).
    if (!hasSessionHint()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one state change at start-up, nothing to wait for
      setStatus('anonymous');
      return;
    }
    authApi
      .refresh()
      .then(async (data) => {
        setAccessToken(data.accessToken);
        const me = await authApi.me();
        setUser(me);
        setStatus('authenticated');
      })
      .catch(() => {
        clearSessionHint();
        setStatus('anonymous');
      });
  }, []);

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
    // Signed up from an invitation link: open the organization they were invited to, and say so (P2-03).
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
    clearDraftsOf(user?.id); // the next person on this computer must not see what this one typed (P2-07)
    clearAccessToken();
    clearSessionHint();
    setUser(null);
    setStatus('anonymous');
  }, [user?.id]);

  return (
    <AuthContext.Provider
      value={{ user, status, login, demoLogin, signup, logout, hasToken: !!getAccessToken() }}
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
