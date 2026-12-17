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
import { useAuth } from '../features/auth/AuthContext.tsx';
import { AuthModal } from '../features/auth/AuthModal.tsx';
import { PublicAuthView } from '../features/auth/PublicAuthView.tsx';
import {
  WORKSPACE_ROUTES,
  buildAuthUrl,
  buildWorkspaceUrl,
  getRouteDefinition,
  parseWorkspaceLocation,
  type NavSection,
  type PublicAuthViewKind,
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
    return { kind: 'matched', route: 'subjects', subjectId: null, versionId: null };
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
        nextLocation.kind === 'matched'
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
      document.title = `${authTitle} — JAMB Examination Intelligence Platform`;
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
        <p className="px-3 text-xs font-semibold text-muted">{sectionTitle}</p>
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
                  className={`flex w-full items-center justify-between gap-2.5 rounded-[var(--radius-control)] px-3 py-2 text-sm whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                    isActive
                      ? 'bg-accent-tint font-semibold text-accent'
                      : isLocked
                        ? 'text-muted hover:bg-surface-subtle hover:text-ink-secondary'
                        : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" aria-hidden={true} />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {isLocked ? (
                    <Lock className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden={true} />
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
          <p className="truncate text-sm font-medium text-ink">{user.fullName}</p>
          <p className="truncate text-xs text-muted">
            {ROLE_LABELS[user.role]} · {user.email}
          </p>
          <p className="mt-0.5 truncate text-xs text-ink-secondary">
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
                  className="font-medium text-accent hover:underline"
                >
                  Verify email
                </a>
              </>
            ) : null}
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          className="w-full"
          onClick={() => void handleLogout()}
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          Sign out
        </Button>
      </div>
    ) : (
      <Button variant="secondary" size="sm" className="w-full" onClick={openAuthModal}>
        <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
        {needsAdminBootstrap ? 'Admin setup / Sign in' : 'Sign in'}
      </Button>
    );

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

      {/* Desktop Sidebar (248px fixed) */}
      <aside className="hidden w-[248px] shrink-0 flex-col border-r border-rule bg-surface lg:flex">
        <div className="flex h-16 items-center border-b border-rule px-5">
          <a
            href="/subjects"
            onClick={(e) => {
              e.preventDefault();
              navigateTo('subjects');
            }}
            className="font-display text-base font-bold tracking-tight text-ink whitespace-nowrap rounded-[var(--radius-control)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            JAMB Intelligence
          </a>
        </div>

        <nav
          aria-label="Workspace navigation"
          className="flex-1 space-y-6 overflow-y-auto px-3 py-5"
        >
          {NAV_SECTIONS.map((section) => renderNavSection(section))}
        </nav>

        <div className="border-t border-rule p-4">{renderUserFooter()}</div>
      </aside>

      {/* Accessible Mobile Navigation Drawer */}
      <Drawer
        id="mobile-workspace-nav"
        open={mobileMenuOpen}
        title="JAMB Intelligence"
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
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-rule bg-surface px-4 sm:px-8">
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
                {locationState.kind === 'auth'
                  ? 'Account'
                  : activeNavDef
                    ? activeNavDef.section
                    : 'Navigation'}
              </span>
              <span className="text-rule-strong" aria-hidden="true">
                /
              </span>
              <span className="font-medium text-ink truncate whitespace-nowrap">
                {locationState.kind === 'auth'
                  ? locationState.authView === 'register'
                    ? 'Create Account'
                    : locationState.authView === 'forgot-password'
                      ? 'Password Recovery'
                      : locationState.authView === 'verify-email'
                        ? 'Verify Email'
                        : 'Sign In'
                  : activeNavDef
                    ? activeNavDef.label
                    : 'Not Found'}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <OfflineIndicator />
            <PWAInstallButton />
            {currentRoute === 'subjects' && can(Permission.SUBJECT_WRITE) ? (
              <Button size="sm" onClick={() => setIsCreateSubjectOpen(true)}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add subject
              </Button>
            ) : !user && locationState.kind !== 'auth' ? (
              <Button size="sm" onClick={openAuthModal}>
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
          ) : locationState.kind === 'auth' ? (
            <PublicAuthView
              view={locationState.authView}
              initialToken={locationState.token}
              onNavigateAuth={navigateToAuth}
              onSuccessRedirect={() => navigateTo('subjects', { replace: true })}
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
