import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Permission, Role } from '../../../domain/auth/rbac.ts';
import { apiClient, setAuthToken } from '../../../infrastructure/http/api-client.ts';

export interface AuthUser {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly role: Role;
  readonly isActive: boolean;
}

interface AuthContextValue {
  readonly user: AuthUser | null;
  readonly permissions: ReadonlySet<Permission>;
  readonly needsAdminBootstrap: boolean;
  readonly isAuthModalOpen: boolean;
  readonly can: (permission: Permission) => boolean;
  readonly openAuthModal: () => void;
  readonly closeAuthModal: () => void;
  readonly login: (email: string, password: string) => Promise<void>;
  readonly register: (fullName: string, email: string, password: string) => Promise<void>;
  readonly bootstrapAdmin: (fullName: string, email: string, password: string) => Promise<void>;
  readonly logout: () => Promise<void>;
  readonly refreshBootstrapStatus: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { readonly children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [permissions, setPermissions] = useState<ReadonlySet<Permission>>(() => new Set());
  const [needsAdminBootstrap, setNeedsAdminBootstrap] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);

  const refreshBootstrapStatus = useCallback(async () => {
    try {
      const status = await apiClient.getBootstrapStatus();
      setNeedsAdminBootstrap(status.needsAdminBootstrap);
    } catch {
      // Leave default false if API is unavailable temporarily
    }
  }, []);

  useEffect(() => {
    let active = true;
    void apiClient
      .getBootstrapStatus()
      .then((status) => {
        if (active) {
          setNeedsAdminBootstrap(status.needsAdminBootstrap);
        }
      })
      .catch(() => {
        // Leave default false if API is unavailable temporarily
      });
    return () => {
      active = false;
    };
  }, []);

  const applySession = useCallback(
    (result: { token: string; user: AuthUser; permissions: readonly Permission[] }) => {
      setAuthToken(result.token);
      setUser(result.user);
      setPermissions(new Set(result.permissions));
      setIsAuthModalOpen(false);
    },
    [],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const result = await apiClient.login({ email, password });
      applySession(result);
    },
    [applySession],
  );

  const register = useCallback(
    async (fullName: string, email: string, password: string) => {
      const result = await apiClient.register({ fullName, email, password });
      applySession(result);
    },
    [applySession],
  );

  const bootstrapAdmin = useCallback(
    async (fullName: string, email: string, password: string) => {
      const result = await apiClient.bootstrapAdmin({ fullName, email, password });
      setNeedsAdminBootstrap(false);
      applySession(result);
    },
    [applySession],
  );

  const logout = useCallback(async () => {
    try {
      await apiClient.logout();
    } finally {
      setAuthToken(null);
      setUser(null);
      setPermissions(new Set());
    }
  }, []);

  const can = useCallback((permission: Permission) => permissions.has(permission), [permissions]);

  return (
    <AuthContext.Provider
      value={{
        user,
        permissions,
        needsAdminBootstrap,
        isAuthModalOpen,
        can,
        openAuthModal: () => setIsAuthModalOpen(true),
        closeAuthModal: () => setIsAuthModalOpen(false),
        login,
        register,
        bootstrapAdmin,
        logout,
        refreshBootstrapStatus,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx === null) {
    throw new Error('useAuth must be used inside AuthProvider.');
  }
  return ctx;
}
