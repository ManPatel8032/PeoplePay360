/**
 * Auth state for the whole app.
 *
 * On mount we try one silent /auth/refresh. If the httpOnly refresh cookie is
 * still valid the user lands back where they were after a page reload; if not
 * they go to /login. Nothing is read from localStorage, so a reload cannot
 * resurrect a session the server has already revoked.
 */
import { createContext, useContext, useEffect, useMemo, useState, useCallback } from 'react';
import { api, refreshAccessToken, setAccessToken, setUnauthorizedHandler } from '../api.js';

const AuthContext = createContext(null);

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [permissions, setPermissions] = useState({});
  const [demo,setDemo]=useState(false);
  const [booting, setBooting] = useState(true);

  const clear = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    setPermissions({});
    setDemo(false);
  }, []);

  // A dead session anywhere in the app drops us back to logged-out state.
  useEffect(() => { setUnauthorizedHandler(clear); }, [clear]);

  const loadMe = useCallback(async () => {
    const me = await api.get('/auth/me', { skipCache: true });
    setUser(me.user);
    setPermissions(me.permissions || {});
    setDemo(!!me.demo);
    return me.user;
  }, []);

  // Silent restore on first paint.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await refreshAccessToken();
        if (alive) await loadMe();
      } catch {
        if (alive) clear();
      } finally {
        if (alive) setBooting(false);
      }
    })();
    return () => { alive = false; };
  }, [loadMe, clear]);

  const login = useCallback(async (email, password) => {
    const res = await api.post('/auth/login', { email, password });
    setAccessToken(res.accessToken);
    // Publish the user and permissions together so routing sees the correct role.
    await loadMe();
    return res.user;
  }, [loadMe]);

  const loginDemo = useCallback(async (profile) => {
    const res = await api.post('/auth/demo', { profile });
    setAccessToken(res.accessToken);
    await loadMe();
    return res.user;
  }, [loadMe]);

  const logout = useCallback(async () => {
    try { await api.post('/auth/logout'); } catch { /* revoke best-effort */ }
    clear();
  }, [clear]);

  const changePassword = useCallback(async (currentPassword, newPassword) => {
    await api.post('/auth/change-password', { currentPassword, newPassword });
    setUser((u) => (u ? { ...u, must_change_password: false } : u));
  }, []);

  /** Capability check per module and action: returns 'all' | 'own' | 'none' */
  const can = useCallback((module, action = 'read') => {
    if (!user) return 'none';
    const serverPerm = permissions?.[module]?.[action];
    if (serverPerm && typeof serverPerm === 'string' && ['all', 'own', 'none'].includes(serverPerm)) {
      return serverPerm;
    }
    const roleMatrix = ROLE_PERMISSIONS[user.role];
    if (roleMatrix?.[module]?.[action]) {
      return roleMatrix[module][action];
    }
    return 'none';
  }, [permissions, user]);

  /** Can the current role read this module? Drives the nav. */
  const canRead = useCallback((module) => {
    return can(module, 'read') !== 'none';
  }, [can]);

  const value = useMemo(
    () => ({ user, permissions, demo, booting, login, loginDemo, logout, changePassword, canRead, can }),
    [user, permissions, demo, booting, login, loginDemo, logout, changePassword, canRead, can]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * Fallback used only before /auth/me resolves. The server is the source of
 * truth — it sends the full per-role permission object on login, so this is a
 * deliberately closed default rather than a second copy of the matrix.
 */
export const ROLE_PERMISSIONS = {};
