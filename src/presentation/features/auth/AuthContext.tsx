import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { ClientGatewayError } from '../../../application/ports/browser-workspace.port.ts';
import type { Permission, Role } from '../../../domain/auth/rbac.ts';
import { useBrowserServices } from '../../context/BrowserServicesContext.tsx';

export interface AuthUser {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly role: Role;
  readonly isActive: boolean;
  readonly emailVerified?: boolean;
}

export interface AuthSessionSummary {
  readonly user: AuthUser;
  readonly permissions: readonly Permission[];
}

interface AuthContextValue {
  readonly user: AuthUser | null;
  readonly permissions: ReadonlySet<Permission>;
  readonly needsAdminBootstrap: boolean;
  readonly isRestoringSession: boolean;
  readonly sessionError: string | null;
  readonly isAuthModalOpen: boolean;
  readonly can: (permission: Permission) => boolean;
  readonly openAuthModal: () => void;
  readonly closeAuthModal: () => void;
  readonly clearSessionError: () => void;
  readonly login: (email: string, password: string) => Promise<AuthSessionSummary>;
  readonly register: (
    fullName: string,
    email: string,
    password: string,
  ) => Promise<AuthSessionSummary>;
  readonly bootstrapAdmin: (
    fullName: string,
    email: string,
    password: string,
  ) => Promise<AuthSessionSummary>;
  readonly requestEmailVerification: () => Promise<{
    readonly status: 'SENT' | 'ALREADY_VERIFIED' | 'SANDBOX_PREVIEW';
    readonly deliveryMode: 'live' | 'sandbox';
    readonly verificationToken?: string;
  }>;
  readonly confirmEmailVerification: (token: string) => Promise<void>;
  readonly requestPasswordReset: (email: string) => Promise<{
    readonly accepted: true;
    readonly message: string;
    readonly deliveryMode?: 'live' | 'sandbox';
    readonly resetToken?: string;
  }>;
  readonly confirmPasswordReset: (token: string, newPassword: string) => Promise<void>;
  readonly logout: () => Promise<void>;
  readonly refreshBootstrapStatus: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { readonly children: ReactNode }) {
  const { auth, offlineSync } = useBrowserServices();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [permissions, setPermissions] = useState<ReadonlySet<Permission>>(() => new Set());
  const [needsAdminBootstrap, setNeedsAdminBootstrap] = useState(false);
  const [isRestoringSession, setIsRestoringSession] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);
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

    void auth
      .restoreSession()
      .then((session) => {
        if (!active) {
          return;
        }
        setSessionError(null);
        if (session) {
          setUser(session.user);
          setPermissions(new Set(session.permissions));
          offlineSync.setSessionActive?.(true);
        } else {
          setUser(null);
          setPermissions(new Set());
          offlineSync.setSessionActive?.(false);
        }
      })
      .catch((err: unknown) => {
        if (!active) {
          return;
        }
        setUser(null);
        setPermissions(new Set());
        offlineSync.setSessionActive?.(false);
        if (err instanceof ClientGatewayError) {
          const ref = err.correlationId ? ` (Ref: ${err.correlationId})` : '';
          setSessionError(`${err.message}${ref}`);
        } else {
          setSessionError('Unable to verify session with server.');
        }
      })
      .finally(() => {
        if (active) {
          setIsRestoringSession(false);
        }
      });

    return () => {
      active = false;
    };
  }, [auth, offlineSync]);

  const applySession = useCallback(
    (result: { user: AuthUser; permissions: readonly Permission[] }) => {
      setUser(result.user);
      setPermissions(new Set(result.permissions));
      setSessionError(null);
      setIsAuthModalOpen(false);
      offlineSync.setSessionActive?.(true);
    },
    [offlineSync],
  );

  const login = useCallback(
    async (email: string, password: string): Promise<AuthSessionSummary> => {
      const result = await auth.login(email, password);
      applySession(result);
      return { user: result.user, permissions: result.permissions };
    },
    [auth, applySession],
  );

  const register = useCallback(
    async (fullName: string, email: string, password: string): Promise<AuthSessionSummary> => {
      const result = await auth.register(fullName, email, password);
      applySession(result);
      return { user: result.user, permissions: result.permissions };
    },
    [auth, applySession],
  );

  const bootstrapAdmin = useCallback(
    async (fullName: string, email: string, password: string): Promise<AuthSessionSummary> => {
      const result = await auth.bootstrapAdmin(fullName, email, password);
      setNeedsAdminBootstrap(false);
      applySession(result);
      return { user: result.user, permissions: result.permissions };
    },
    [auth, applySession],
  );

  const requestEmailVerification = useCallback(
    async () => await auth.requestEmailVerification(),
    [auth],
  );

  const confirmEmailVerification = useCallback(
    async (token: string) => {
      const res = await auth.confirmEmailVerification(token);
      setUser((prev) => (prev ? { ...prev, ...res.user } : res.user));
    },
    [auth],
  );

  const requestPasswordReset = useCallback(
    async (email: string) => await auth.requestPasswordReset(email),
    [auth],
  );

  const confirmPasswordReset = useCallback(
    async (token: string, newPassword: string) => {
      await auth.confirmPasswordReset(token, newPassword);
      setUser(null);
      setPermissions(new Set());
      offlineSync.setSessionActive?.(false);
    },
    [auth, offlineSync],
  );

  const logout = useCallback(async () => {
    try {
      await auth.logout();
    } finally {
      setUser(null);
      setPermissions(new Set());
      setSessionError(null);
      offlineSync.setSessionActive?.(false);
    }
  }, [auth, offlineSync]);

  const can = useCallback((permission: Permission) => permissions.has(permission), [permissions]);

  return (
    <AuthContext.Provider
      value={{
        user,
        permissions,
        needsAdminBootstrap,
        isRestoringSession,
        sessionError,
        isAuthModalOpen,
        can,
        openAuthModal: () => setIsAuthModalOpen(true),
        closeAuthModal: () => setIsAuthModalOpen(false),
        clearSessionError: () => setSessionError(null),
        login,
        register,
        bootstrapAdmin,
        requestEmailVerification,
        confirmEmailVerification,
        requestPasswordReset,
        confirmPasswordReset,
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
