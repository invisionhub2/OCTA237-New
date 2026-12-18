import {
  BarChart3,
  Bell,
  BookOpen,
  ClipboardCheck,
  CreditCard,
  FileClock,
  GitBranch,
  HardDriveDownload,
  History,
  Lock,
  LogIn,
  LogOut,
  Menu,
  Plus,
  Shield,
  Target,
  TrendingUp,
  Upload,
} from 'lucide-react';
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
} from 'react';
import { Permission, ROLE_LABELS, Role } from '../../domain/auth/rbac.ts';
import { OfflineIndicator } from '../components/OfflineIndicator.tsx';
import { PWAInstallButton } from '../components/PWAInstallButton.tsx';
import {
  AccessDeniedState,
  Button,
  ConfirmDialog,
  Drawer,
  EmptyState,
  InlineAlert,
  SkeletonRows,
} from '../design-system/primitives.tsx';
import { useAuth, type AuthSessionSummary } from '../features/auth/AuthContext.tsx';
import { AuthModal } from '../features/auth/AuthModal.tsx';
import { PublicAuthView } from '../features/auth/PublicAuthView.tsx';
import { LandingPage } from '../features/landing/LandingPage.tsx';
import { PUBLIC_INFO_PAGES } from '../features/landing/landing-data.ts';
import { PublicInfoView } from '../features/landing/PublicInfoView.tsx';
import {
  WORKSPACE_ROUTES,
  buildAuthUrl,
  buildInfoUrl,
  buildWorkspaceUrl,
  getDefaultRouteForSession,
  getRouteDefinition,
  parseWorkspaceLocation,
  type NavSection,
  type PublicAuthViewKind,
  type PublicInfoPageKind,
  type WorkspaceLocationState,
  type WorkspaceRoute,
} from '../routing/workspace-routes.ts';

const SubjectsView = lazy(() => import('../features/subjects/SubjectsView.tsx'));
const SyllabusExplorerView = lazy(() => import('../features/syllabus/SyllabusExplorerView.tsx'));
const BulkImportView = lazy(() => import('../features/syllabus/BulkImportView.tsx'));
const VersionHistoryView = lazy(() => import('../features/syllabus/VersionHistoryView.tsx'));
const AccessControlView = lazy(() => import('../features/governance/AccessControlView.tsx'));
const AuditLogView = lazy(() => import('../features/governance/AuditLogView.tsx'));
const PracticeCbtView = lazy(() => import('../features/cbt/PracticeCbtView.tsx'));
const HistoricalAnalyticsView = lazy(
  () => import('../features/analytics/HistoricalAnalyticsView.tsx'),
);
const PredictionEngineView = lazy(() => import('../features/predictions/PredictionEngineView.tsx'));
const PersonalisationView = lazy(() => import('../features/mastery/PersonalisationView.tsx'));
const BillingView = lazy(() => import('../features/billing/BillingView.tsx'));
const OfflineCenterView = lazy(() => import('../features/offline/OfflineCenterView.tsx'));
const NotificationsAndMonitoringView = lazy(
  () => import('../features/monitoring/NotificationsAndMonitoringView.tsx'),
);

const ROUTE_ICONS: Readonly<
  Record<WorkspaceRoute, ComponentType<{ className?: string; 'aria-hidden'?: boolean }>>
> = {
  cbt: ClipboardCheck,
  analytics: BarChart3,
  predictions: TrendingUp,
  mastery: Target,
  subjects: BookOpen,
  syllabus: GitBranch,
  import: Upload,
  versions: History,
  billing: CreditCard,
  offline: HardDriveDownload,
  notifications: Bell,
  access: Shield,
  audit: FileClock,
};

const NAV_SECTIONS: readonly NavSection[] = [
  'Practice & Intelligence',
  'Curriculum',
  'Account & Offline',
  'Governance',
];

function readBrowserLocation(): WorkspaceLocationState {
  if (typeof window === 'undefined') {
    return { kind: 'landing', subjectId: null, versionId: null };
  }
  return parseWorkspaceLocation(window.location.pathname, window.location.search);
}

interface PendingNavigation {
  readonly target: WorkspaceLocationState;
  readonly replaceHistoryOnConfirm: boolean;
}

export function WorkspaceShell() {
  const {
    user,
    permissions,
    can,
    needsAdminBootstrap,
    isRestoringSession,
    sessionError,
    clearSessionError,
    openAuthModal,
    logout,
  } = useAuth();
  const [locationState, setLocationState] = useState<WorkspaceLocationState>(readBrowserLocation);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isCreateSubjectOpen, setIsCreateSubjectOpen] = useState(false);
  const [hasActiveCbtSession, setHasActiveCbtSession] = useState(false);
  const [pendingNav, setPendingNav] = useState<PendingNavigation | null>(null);

  const mainRef = useRef<HTMLElement>(null);
  const drawerTriggerRef = useRef<HTMLButtonElement>(null);

  const currentRoute: WorkspaceRoute | null =
    locationState.kind === 'matched' ? locationState.route : null;
  const selectedSubjectId = locationState.subjectId;
  const selectedVersionId = locationState.versionId;

  const commitLocation = useCallback(
    (nextLocation: WorkspaceLocationState, options?: { readonly replace?: boolean }) => {
      const nextUrl =
        nextLocation.kind === 'landing'
          ? '/'
          : nextLocation.kind === 'info'
            ? buildInfoUrl(nextLocation.infoPage)
            : nextLocation.kind === 'matched'
              ? buildWorkspaceUrl(nextLocation.route, {
                  subjectId: nextLocation.subjectId,
                  versionId: nextLocation.versionId,
                })
              : nextLocation.kind === 'auth'
                ? buildAuthUrl(nextLocation.authView, nextLocation.token)
                : (() => {
                    const params = new URLSearchParams();
                    if (nextLocation.subjectId) {
                      params.set('subjectId', nextLocation.subjectId);
                    }
                    if (nextLocation.versionId) {
                      params.set('versionId', nextLocation.versionId);
                    }
                    const query = params.toString();
                    return query
                      ? `${nextLocation.requestedPath}?${query}`
                      : nextLocation.requestedPath;
                  })();

      if (typeof window !== 'undefined') {
        const currentFull = `${window.location.pathname}${window.location.search}`;
        if (currentFull !== nextUrl) {
          if (options?.replace) {
            window.history.replaceState(null, '', nextUrl);
          } else {
            window.history.pushState(null, '', nextUrl);
          }
        }
      }

      setLocationState(nextLocation);
      setMobileMenuOpen(false);
    },
    [],
  );

  const commitNavigation = useCallback(
    (
      nextRoute: WorkspaceRoute,
      options?: {
        readonly subjectId?: string | null;
        readonly versionId?: string | null;
        readonly replace?: boolean;
      },
    ) => {
      const nextSubjectId =
        options && 'subjectId' in options ? (options.subjectId ?? null) : selectedSubjectId;
      const nextVersionId =
        options && 'versionId' in options ? (options.versionId ?? null) : selectedVersionId;

      commitLocation(
        {
          kind: 'matched',
          route: nextRoute,
          subjectId: nextSubjectId,
          versionId: nextVersionId,
        },
        { replace: options?.replace },
      );
    },
    [selectedSubjectId, selectedVersionId, commitLocation],
  );

  const shouldGuardCbtExit = useCallback(
    (nextLocation: WorkspaceLocationState): boolean => {
      if (!hasActiveCbtSession || currentRoute !== 'cbt') {
        return false;
      }
      return nextLocation.kind !== 'matched' || nextLocation.route !== 'cbt';
    },
    [hasActiveCbtSession, currentRoute],
  );

  useEffect(() => {
    const handlePopState = () => {
      const incoming = readBrowserLocation();
      if (shouldGuardCbtExit(incoming)) {
        const currentCommittedUrl = buildWorkspaceUrl('cbt', {
          subjectId: selectedSubjectId,
          versionId: selectedVersionId,
        });
        if (typeof window !== 'undefined') {
          const browserNow = `${window.location.pathname}${window.location.search}`;
          if (browserNow !== currentCommittedUrl) {
            window.history.pushState(null, '', currentCommittedUrl);
          }
        }
        setPendingNav({ target: incoming, replaceHistoryOnConfirm: true });
        setMobileMenuOpen(false);
        return;
      }

      setPendingNav(null);
      setLocationState(incoming);
      setMobileMenuOpen(false);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [shouldGuardCbtExit, selectedSubjectId, selectedVersionId]);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    if (locationState.kind === 'landing') {
      document.title = 'OCTA237 — JAMB Examination Intelligence Platform';
      return;
    }
    if (locationState.kind === 'info') {
      const infoTitle = PUBLIC_INFO_PAGES[locationState.infoPage].title;
      document.title = `${infoTitle} — OCTA237`;
      return;
    }
    if (locationState.kind === 'not-found') {
      document.title = 'Page Not Found — JAMB Examination Intelligence Platform';
      return;
    }
    if (locationState.kind === 'auth') {
      const authTitle =
        locationState.authView === 'register'
          ? 'Create Account'
          : locationState.authView === 'forgot-password'
            ? 'Password Recovery'
            : locationState.authView === 'verify-email'
              ? 'Verify Email'
              : 'Sign In';
      document.title = `${authTitle} — OCTA237`;
      return;
    }
    const def = getRouteDefinition(locationState.route);
    document.title = `${def.label} — JAMB Examination Intelligence Platform`;
  }, [locationState]);

  const navigateTo = useCallback(
    (
      nextRoute: WorkspaceRoute,
      options?: {
        readonly subjectId?: string | null;
        readonly versionId?: string | null;
        readonly replace?: boolean;
      },
    ) => {
      const nextSubjectId =
        options && 'subjectId' in options ? (options.subjectId ?? null) : selectedSubjectId;
      const nextVersionId =
        options && 'versionId' in options ? (options.versionId ?? null) : selectedVersionId;
      const targetLocation: WorkspaceLocationState = {
        kind: 'matched',
        route: nextRoute,
        subjectId: nextSubjectId,
        versionId: nextVersionId,
      };

      if (shouldGuardCbtExit(targetLocation)) {
        setPendingNav({
          target: targetLocation,
          replaceHistoryOnConfirm: Boolean(options?.replace),
        });
        setMobileMenuOpen(false);
        return;
      }

      commitLocation(targetLocation, { replace: options?.replace });
    },
    [selectedSubjectId, selectedVersionId, shouldGuardCbtExit, commitLocation],
  );

  const navigateToAuth = useCallback(
    (authView: PublicAuthViewKind, token?: string | null) => {
      const targetLocation: WorkspaceLocationState = {
        kind: 'auth',
        authView,
        token: token ?? null,
        subjectId: selectedSubjectId,
        versionId: selectedVersionId,
      };
      if (shouldGuardCbtExit(targetLocation)) {
        setPendingNav({ target: targetLocation, replaceHistoryOnConfirm: false });
        setMobileMenuOpen(false);
        return;
      }
      commitLocation(targetLocation);
    },
    [selectedSubjectId, selectedVersionId, shouldGuardCbtExit, commitLocation],
  );

  const navigateToLanding = useCallback(() => {
    const targetLocation: WorkspaceLocationState = {
      kind: 'landing',
      subjectId: null,
      versionId: null,
    };
    if (shouldGuardCbtExit(targetLocation)) {
      setPendingNav({ target: targetLocation, replaceHistoryOnConfirm: false });
      setMobileMenuOpen(false);
      return;
    }
    commitLocation(targetLocation);
  }, [shouldGuardCbtExit, commitLocation]);

  const navigateToInfo = useCallback(
    (infoPage: PublicInfoPageKind) => {
      const targetLocation: WorkspaceLocationState = {
        kind: 'info',
        infoPage,
        subjectId: null,
        versionId: null,
      };
      if (shouldGuardCbtExit(targetLocation)) {
        setPendingNav({ target: targetLocation, replaceHistoryOnConfirm: false });
        setMobileMenuOpen(false);
        return;
      }
      commitLocation(targetLocation);
    },
    [shouldGuardCbtExit, commitLocation],
  );

  const handleAuthSuccessRedirect = useCallback(
    (session: AuthSessionSummary) => {
      const nextRoute = getDefaultRouteForSession(session.user.role, session.permissions);
      navigateTo(nextRoute, { subjectId: null, versionId: null, replace: true });
    },
    [navigateTo],
  );

  const handleLogout = useCallback(async () => {
    setHasActiveCbtSession(false);
    setPendingNav(null);
    setIsCreateSubjectOpen(false);
    await logout();
  }, [logout]);

  const handleOpenSyllabus = useCallback(
    (subjectId: string, versionId?: string | null) => {
      navigateTo('syllabus', { subjectId, versionId: versionId ?? null });
    },
    [navigateTo],
  );

  const handlePracticeSubject = useCallback(
    (subjectId: string) => {
      navigateTo('cbt', { subjectId, versionId: null });
    },
    [navigateTo],
  );

  const handleSelectContext = useCallback(
    (subjectId: string, versionId: string | null) => {
      if (currentRoute) {
        commitNavigation(currentRoute, { subjectId, versionId, replace: true });
      }
    },
    [currentRoute, commitNavigation],
  );

  const activeNavDef = currentRoute ? getRouteDefinition(currentRoute) : null;
  const requiresAuthCheck =
    locationState.kind === 'matched' && activeNavDef?.requiredPermission !== undefined;
  const isRouteLocked =
    requiresAuthCheck && !isRestoringSession && !can(activeNavDef.requiredPermission!);

  const renderNavSection = (sectionTitle: NavSection) => {
    const items = WORKSPACE_ROUTES.filter((item) => item.section === sectionTitle);
    return (
      <div key={sectionTitle}>
        <p className="px-3 text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
          {sectionTitle}
        </p>
        <ul className="mt-1.5 space-y-0.5">
          {items.map((item) => {
            const Icon = ROUTE_ICONS[item.id];
            const isActive = currentRoute === item.id;
            const isLocked = item.requiredPermission !== undefined && !can(item.requiredPermission);
            const href = buildWorkspaceUrl(item.id, {
              subjectId: selectedSubjectId,
              versionId: item.id === 'syllabus' ? selectedVersionId : null,
            });
            return (
              <li key={item.id}>
                <a
                  href={href}
                  onClick={(event) => {
                    if (
                      event.metaKey ||
                      event.ctrlKey ||
                      event.shiftKey ||
                      event.altKey ||
                      event.button !== 0
                    ) {
                      return;
                    }
                    event.preventDefault();
                    navigateTo(item.id);
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  aria-label={isLocked ? `${item.label} (locked)` : item.label}
                  className={`flex w-full items-center justify-between gap-2.5 rounded-[var(--radius-control)] border px-3 py-2 text-sm whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brand-cyan)] ${
                    isActive
                      ? 'border-white/20 bg-white/15 font-semibold text-white shadow-[var(--shadow-surface)]'
                      : isLocked
                        ? 'border-transparent text-[#94A3B8] hover:bg-white/10 hover:text-white'
                        : 'border-transparent text-[#E2E8F0] hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? 'text-[var(--color-brand-cyan)]' : ''
                      }`}
                      aria-hidden={true}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {isLocked ? (
                    <Lock className="h-3.5 w-3.5 shrink-0 text-[#94A3B8]" aria-hidden={true} />
                  ) : null}
                </a>
              </li>
            );
          })}
        </ul>
      </div>
    );
  };

  const renderUserFooter = () =>
    user ? (
      <div className="space-y-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-white">{user.fullName}</p>
          <p className="truncate text-xs text-[#CBD5E1]">
            {ROLE_LABELS[user.role]} · {user.email}
          </p>
          <p className="mt-0.5 truncate text-xs text-[#CBD5E1]">
            {user.role === Role.STUDENT ? 'Student Workspace' : 'Administrator Workspace'}
            {user.emailVerified === false ? (
              <>
                {' · '}
                <a
                  href="/verify-email"
                  onClick={(e) => {
                    e.preventDefault();
                    navigateToAuth('verify-email');
                  }}
                  className="font-semibold text-[var(--color-brand-amber)] hover:underline"
                >
                  Verify email
                </a>
              </>
            ) : null}
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="w-full border border-white/25 bg-white/10 text-white hover:border-white/40 hover:bg-white/20 hover:text-white"
          onClick={() => void handleLogout()}
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          Sign out
        </Button>
      </div>
    ) : (
      <Button
        variant="ghost"
        size="sm"
        className="w-full border border-white/25 bg-white/10 text-white hover:border-white/40 hover:bg-white/20 hover:text-white"
        onClick={openAuthModal}
      >
        <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
        {needsAdminBootstrap ? 'Admin setup / Sign in' : 'Sign in'}
      </Button>
    );

  const defaultDashboardRoute = user
    ? getDefaultRouteForSession(user.role, permissions)
    : 'subjects';

  if (locationState.kind === 'landing') {
    return (
      <>
        <LandingPage
          defaultDashboardRoute={defaultDashboardRoute}
          onNavigateWorkspace={(route, context) =>
            navigateTo(route, { subjectId: context?.subjectId ?? null, versionId: null })
          }
          onNavigateAuth={(authView) => navigateToAuth(authView)}
          onNavigateInfo={navigateToInfo}
          onLogout={handleLogout}
        />
        <AuthModal />
      </>
    );
  }

  if (locationState.kind === 'auth' || locationState.kind === 'info') {
    return (
      <div className="glow-grad-atmospheric flex min-h-screen flex-col overflow-x-clip text-ink">
        <a
          href="#main-content"
          onClick={(e) => {
            e.preventDefault();
            mainRef.current?.focus();
          }}
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-[var(--color-brand-amber)] focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-[var(--color-brand-navy)]"
        >
          Skip to main content
        </a>

        <header className="glow-dark-surface border-b border-white/15 bg-[var(--color-brand-navy)]/95 text-white backdrop-blur-md">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                navigateToLanding();
              }}
              className="font-display text-xl font-bold tracking-tight text-white whitespace-nowrap"
            >
              OCTA237
            </a>

            <nav aria-label="Public page navigation" className="flex items-center gap-3 sm:gap-5">
              <a
                href="/subjects"
                onClick={(e) => {
                  e.preventDefault();
                  navigateTo('subjects');
                }}
                className="hidden text-sm font-medium text-[#CBD5E1] hover:text-white sm:inline-block"
              >
                Explore subjects
              </a>
              {user ? (
                <>
                  <button
                    type="button"
                    onClick={() => navigateTo(defaultDashboardRoute)}
                    className="glow-grad-achievement inline-flex min-h-[40px] items-center justify-center rounded-lg px-4 py-2 text-sm font-bold text-[var(--color-brand-navy)] whitespace-nowrap hover:brightness-105"
                  >
                    Open dashboard
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLogout()}
                    className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-white/25 px-3 py-2 text-sm font-semibold text-white whitespace-nowrap hover:bg-white/10"
                  >
                    Sign out
                  </button>
                </>
              ) : (
                <>
                  {locationState.kind === 'auth' && locationState.authView === 'login' ? null : (
                    <a
                      href="/login"
                      onClick={(e) => {
                        e.preventDefault();
                        navigateToAuth('login');
                      }}
                      className="inline-flex min-h-[40px] items-center justify-center px-3 py-2 text-sm font-semibold text-white whitespace-nowrap hover:text-[var(--color-brand-amber)]"
                    >
                      Log in
                    </a>
                  )}
                  {locationState.kind === 'auth' && locationState.authView === 'register' ? null : (
                    <a
                      href="/signup"
                      onClick={(e) => {
                        e.preventDefault();
                        navigateToAuth('register');
                      }}
                      className="glow-grad-achievement inline-flex min-h-[40px] items-center justify-center rounded-lg px-4 py-2 text-sm font-bold text-[var(--color-brand-navy)] whitespace-nowrap hover:brightness-105"
                    >
                      Start free
                    </a>
                  )}
                </>
              )}
            </nav>
          </div>
        </header>

        <main
          id="main-content"
          ref={mainRef}
          tabIndex={-1}
          className="flex flex-1 flex-col justify-center px-4 py-10 focus:outline-none sm:px-6"
        >
          {sessionError ? (
            <div className="mx-auto mb-6 w-full max-w-4xl">
              <InlineAlert
                tone="warning"
                message={sessionError}
                action={
                  <Button variant="secondary" size="sm" onClick={clearSessionError}>
                    Dismiss
                  </Button>
                }
              />
            </div>
          ) : null}

          {locationState.kind === 'auth' ? (
            <PublicAuthView
              key={locationState.authView}
              view={locationState.authView}
              initialToken={locationState.token}
              onNavigateAuth={navigateToAuth}
              onSuccessRedirect={handleAuthSuccessRedirect}
            />
          ) : (
            <PublicInfoView kind={locationState.infoPage} onBackHome={navigateToLanding} />
          )}
        </main>

        <footer className="glow-dark-surface border-t border-white/15 bg-[var(--color-brand-navy)] py-6 text-white">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 text-xs text-[#CBD5E1] sm:px-6 lg:px-8">
            <p>© 2026 OCTA237. All rights reserved.</p>
            <div className="flex flex-wrap gap-4">
              <a
                href="/about"
                onClick={(e) => {
                  e.preventDefault();
                  navigateToInfo('about');
                }}
                className="hover:text-white"
              >
                About
              </a>
              <a
                href="/privacy"
                onClick={(e) => {
                  e.preventDefault();
                  navigateToInfo('privacy');
                }}
                className="hover:text-white"
              >
                Privacy
              </a>
              <a
                href="/terms"
                onClick={(e) => {
                  e.preventDefault();
                  navigateToInfo('terms');
                }}
                className="hover:text-white"
              >
                Terms
              </a>
            </div>
          </div>
        </footer>

        <AuthModal />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-canvas text-ink">
      <a
        href="#main-content"
        onClick={(e) => {
          e.preventDefault();
          mainRef.current?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-[var(--radius-control)] focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-[var(--shadow-elevated)]"
      >
        Skip to main content
      </a>

      {/* Midnight Navy Desktop Sidebar (248px fixed) */}
      <aside className="glow-dark-surface hidden w-[248px] shrink-0 flex-col border-r border-white/15 bg-[var(--color-brand-navy)] text-white lg:flex">
        <div className="flex h-16 items-center justify-between border-b border-white/15 px-5">
          <a
            href="/subjects"
            onClick={(e) => {
              e.preventDefault();
              navigateTo('subjects');
            }}
            className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap rounded-[var(--radius-control)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brand-cyan)]"
          >
            OCTA237
          </a>
          <span className="rounded bg-white/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#A5F3FC]">
            UTME
          </span>
        </div>

        <nav
          aria-label="Workspace navigation"
          className="flex-1 space-y-6 overflow-y-auto px-3 py-5"
        >
          {NAV_SECTIONS.map((section) => renderNavSection(section))}
        </nav>

        <div className="border-t border-white/15 p-4">{renderUserFooter()}</div>
      </aside>

      {/* Accessible Midnight Navy Mobile Navigation Drawer */}
      <Drawer
        id="mobile-workspace-nav"
        open={mobileMenuOpen}
        title="OCTA237 Workspace"
        tone="navy"
        onClose={() => setMobileMenuOpen(false)}
        className="lg:hidden"
        footer={renderUserFooter()}
      >
        <nav aria-label="Mobile workspace navigation" className="space-y-6 px-3 py-5">
          {NAV_SECTIONS.map((section) => renderNavSection(section))}
        </nav>
      </Drawer>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-rule bg-white/85 px-4 backdrop-blur-md sm:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              ref={drawerTriggerRef}
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-workspace-nav"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm truncate">
              <span className="text-muted whitespace-nowrap">
                {activeNavDef ? activeNavDef.section : 'Navigation'}
              </span>
              <span className="text-rule-strong" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-ink truncate whitespace-nowrap">
                {activeNavDef ? activeNavDef.label : 'Not Found'}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <OfflineIndicator />
            <PWAInstallButton />
            {currentRoute === 'subjects' && can(Permission.SUBJECT_WRITE) ? (
              <Button variant="gradient" size="sm" onClick={() => setIsCreateSubjectOpen(true)}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add subject
              </Button>
            ) : !user ? (
              <Button variant="gradient" size="sm" onClick={openAuthModal}>
                {needsAdminBootstrap ? 'Set up admin' : 'Sign in'}
              </Button>
            ) : null}
          </div>
        </header>

        <main
          id="main-content"
          ref={mainRef}
          tabIndex={-1}
          className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-8 focus:outline-none sm:px-8"
        >
          {sessionError ? (
            <div className="mb-6">
              <InlineAlert
                tone="warning"
                message={sessionError}
                action={
                  <Button variant="secondary" size="sm" onClick={clearSessionError}>
                    Dismiss
                  </Button>
                }
              />
            </div>
          ) : null}

          {user &&
          user.role === Role.STUDENT &&
          !hasActiveCbtSession &&
          !isRouteLocked &&
          (currentRoute === 'cbt' ||
            currentRoute === 'mastery' ||
            currentRoute === 'analytics' ||
            currentRoute === 'billing') ? (
            <div className="glow-dark-surface glow-grad-brand mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/15 px-5 py-3.5 text-white shadow-[var(--shadow-gloss)]">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#A5F3FC]">
                  {ROLE_LABELS[user.role]} Study Workspace
                </p>
                <p className="text-sm font-bold text-white">
                  Ready to build momentum, {user.fullName.split(' ')[0]}?
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {currentRoute !== 'cbt' ? (
                  <button
                    type="button"
                    onClick={() => navigateTo('cbt')}
                    className="glow-grad-achievement inline-flex min-h-[34px] items-center justify-center rounded-lg px-3 py-1.5 text-xs font-bold text-[var(--color-brand-navy)] hover:brightness-105"
                  >
                    Launch CBT
                  </button>
                ) : null}
                {currentRoute !== 'mastery' ? (
                  <button
                    type="button"
                    onClick={() => navigateTo('mastery')}
                    className="inline-flex min-h-[34px] items-center justify-center rounded-lg border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
                  >
                    View Mastery Plan
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {locationState.kind === 'not-found' ? (
            <EmptyState
              title={`Page not found (${locationState.requestedPath})`}
              description="The requested workspace route does not exist. Select a valid section from the navigation or return to the subject registry."
              action={
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <Button onClick={() => navigateTo('subjects')}>Browse subjects</Button>
                  <Button variant="secondary" onClick={() => navigateTo('cbt')}>
                    Practice &amp; CBT
                  </Button>
                </div>
              }
            />
          ) : requiresAuthCheck && isRestoringSession ? (
            <SkeletonRows rows={6} columns={4} label="Verifying session..." />
          ) : isRouteLocked && activeNavDef ? (
            <AccessDeniedState
              title={activeNavDef.deniedTitle ?? 'Access restricted'}
              description={
                activeNavDef.deniedDescription ??
                'Your current account role does not grant permission to view this section.'
              }
              isAuthenticated={user !== null}
              onSignIn={openAuthModal}
              onGoHome={() => navigateTo('subjects')}
            />
          ) : (
            <Suspense fallback={<SkeletonRows rows={6} columns={4} label="Loading view..." />}>
              {currentRoute === 'cbt' ? (
                <PracticeCbtView
                  initialSubjectId={selectedSubjectId}
                  onActiveSessionChange={setHasActiveCbtSession}
                />
              ) : currentRoute === 'analytics' ? (
                <HistoricalAnalyticsView initialSubjectId={selectedSubjectId} />
              ) : currentRoute === 'predictions' ? (
                <PredictionEngineView initialSubjectId={selectedSubjectId} />
              ) : currentRoute === 'mastery' ? (
                <PersonalisationView
                  initialSubjectId={selectedSubjectId}
                  onPracticeSubject={handlePracticeSubject}
                />
              ) : currentRoute === 'billing' ? (
                <BillingView />
              ) : currentRoute === 'offline' ? (
                <OfflineCenterView />
              ) : currentRoute === 'subjects' ? (
                <SubjectsView
                  onOpenSyllabus={handleOpenSyllabus}
                  onPracticeSubject={
                    can(Permission.EXAM_PRACTICE) ? handlePracticeSubject : undefined
                  }
                  isCreateOpen={isCreateSubjectOpen}
                  onOpenCreate={() => setIsCreateSubjectOpen(true)}
                  onCloseCreate={() => setIsCreateSubjectOpen(false)}
                />
              ) : currentRoute === 'syllabus' ? (
                <SyllabusExplorerView
                  selectedSubjectId={selectedSubjectId}
                  selectedVersionId={selectedVersionId}
                  onSelectContext={handleSelectContext}
                  onPracticeSubject={
                    can(Permission.EXAM_PRACTICE) ? handlePracticeSubject : undefined
                  }
                />
              ) : currentRoute === 'import' ? (
                <BulkImportView onOpenSyllabus={handleOpenSyllabus} />
              ) : currentRoute === 'versions' ? (
                <VersionHistoryView
                  selectedSubjectId={selectedSubjectId}
                  onInspectVersion={handleOpenSyllabus}
                />
              ) : currentRoute === 'notifications' ? (
                <NotificationsAndMonitoringView />
              ) : currentRoute === 'access' ? (
                <AccessControlView />
              ) : (
                <AuditLogView />
              )}
            </Suspense>
          )}
        </main>
      </div>

      <ConfirmDialog
        open={pendingNav !== null}
        title="Leave active CBT simulation?"
        description="Your selected answers have been autosaved, and the server exam timer continues running until submission or expiration."
        confirmLabel="Leave simulation"
        cancelLabel="Stay in exam"
        onConfirm={() => {
          const pending = pendingNav;
          setPendingNav(null);
          setHasActiveCbtSession(false);
          if (pending) {
            commitLocation(pending.target, { replace: pending.replaceHistoryOnConfirm });
          }
        }}
        onClose={() => setPendingNav(null)}
      />

      <AuthModal />
    </div>
  );
}
