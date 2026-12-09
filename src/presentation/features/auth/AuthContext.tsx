import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Permission, Role } from '../../../domain/auth/rbac.ts';
import { useBrowserServices } from '../../context/BrowserServicesContext.tsx';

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
  const { auth } = useBrowserServices();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [permissions, setPermissions] = useState<ReadonlySet<Permission>>(() => new Set());
  const [needsAdminBootstrap, setNeedsAdminBootstrap] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);

  const refreshBootstrapStatus = useCallback(async () => {
    try {
      const status = await auth.getBootstrapStatus();
      setNeedsAdminBootstrap(status.needsAdminBootstrap);
    } catch {
      // Leave default false if API is unavailable temporarily
    }
  }, [auth]);

  useEffect(() => {
    let active = true;
    void auth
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
  }, [auth]);

  const applySession = useCallback(
    (result: { user: AuthUser; permissions: readonly Permission[] }) => {
      setUser(result.user);
      setPermissions(new Set(result.permissions));
      setIsAuthModalOpen(false);
    },
    [],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const result = await auth.login(email, password);
      applySession(result);
    },
    [auth, applySession],
  );

  const register = useCallback(
    async (fullName: string, email: string, password: string) => {
      const result = await auth.register(fullName, email, password);
      applySession(result);
    },
    [auth, applySession],
  );

  const bootstrapAdmin = useCallback(
    async (fullName: string, email: string, password: string) => {
      const result = await auth.bootstrapAdmin(fullName, email, password);
      setNeedsAdminBootstrap(false);
      applySession(result);
    },
    [auth, applySession],
  );

  const logout = useCallback(async () => {
    try {
      await auth.logout();
    } finally {
      setUser(null);
      setPermissions(new Set());
    }
  }, [auth]);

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
