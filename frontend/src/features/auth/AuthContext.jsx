import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { authApi } from './api';
import { getAccessToken, setAccessToken, clearAccessToken } from './tokenStore';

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
    authApi
      .refresh()
      .then(async (data) => {
        setAccessToken(data.accessToken);
        const me = await authApi.me();
        setUser(me);
        setStatus('authenticated');
      })
      .catch(() => {
        setStatus('anonymous');
      });
  }, []);

  const login = useCallback(async (/** @type {any} */ credentials) => {
    const data = await authApi.login(credentials);
    setAccessToken(data.accessToken);
    setUser(data.user);
    setStatus('authenticated');
    return data.user;
  }, []);

  const demoLogin = useCallback(async (/** @type {any} */ account) => {
    const data = await authApi.demoLogin(account);
    setAccessToken(data.accessToken);
    setUser(data.user);
    setStatus('authenticated');
    return data.user;
  }, []);

  const signup = useCallback(async (/** @type {any} */ payload) => {
    const data = await authApi.signup(payload);
    setAccessToken(data.accessToken);
    setUser(data.user);
    setStatus('authenticated');
    return data.user;
  }, []);

  const logout = useCallback(async () => {
    await authApi.logout().catch(() => {});
    clearAccessToken();
    setUser(null);
    setStatus('anonymous');
  }, []);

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
