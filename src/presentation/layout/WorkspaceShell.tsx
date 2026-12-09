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
  LogIn,
  LogOut,
  Menu,
  Plus,
  Shield,
  Target,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import { Suspense, lazy, useCallback, useState, type ComponentType } from 'react';
import { Permission, ROLE_LABELS } from '../../domain/auth/rbac.ts';
import { OfflineIndicator } from '../components/OfflineIndicator.tsx';
import { PWAInstallButton } from '../components/PWAInstallButton.tsx';
import { Button, SkeletonRows } from '../design-system/primitives.tsx';
import { useAuth } from '../features/auth/AuthContext.tsx';
import { AuthModal } from '../features/auth/AuthModal.tsx';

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

type WorkspaceRoute =
  | 'subjects'
  | 'syllabus'
  | 'import'
  | 'versions'
  | 'cbt'
  | 'analytics'
  | 'predictions'
  | 'mastery'
  | 'billing'
  | 'offline'
  | 'notifications'
  | 'access'
  | 'audit';

interface NavItem {
  readonly id: WorkspaceRoute;
  readonly label: string;
  readonly section: 'Practice & Intelligence' | 'Curriculum' | 'Account & Offline' | 'Governance';
  readonly icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  readonly requiredPermission?: Permission;
}

const NAV_ITEMS: readonly NavItem[] = [
  {
    id: 'cbt',
    label: 'Practice & CBT',
    section: 'Practice & Intelligence',
    icon: ClipboardCheck,
    requiredPermission: Permission.EXAM_PRACTICE,
  },
  {
    id: 'analytics',
    label: 'Historical Analytics',
    section: 'Practice & Intelligence',
    icon: BarChart3,
    requiredPermission: Permission.ANALYTICS_READ,
  },
  {
    id: 'predictions',
    label: 'Topic Predictions',
    section: 'Practice & Intelligence',
    icon: TrendingUp,
    requiredPermission: Permission.PREDICTION_READ,
  },
  {
    id: 'mastery',
    label: 'Mastery & Study Plan',
    section: 'Practice & Intelligence',
    icon: Target,
    requiredPermission: Permission.MASTERY_READ,
  },
  { id: 'subjects', label: 'Subjects', section: 'Curriculum', icon: BookOpen },
  { id: 'syllabus', label: 'Syllabus Tree', section: 'Curriculum', icon: GitBranch },
  {
    id: 'import',
    label: 'Bulk Import',
    section: 'Curriculum',
    icon: Upload,
    requiredPermission: Permission.SYLLABUS_IMPORT_BULK,
  },
  { id: 'versions', label: 'Version History', section: 'Curriculum', icon: History },
  {
    id: 'billing',
    label: 'Subscriptions',
    section: 'Account & Offline',
    icon: CreditCard,
    requiredPermission: Permission.BILLING_MANAGE,
  },
  {
    id: 'offline',
    label: 'Offline & Sync',
    section: 'Account & Offline',
    icon: HardDriveDownload,
    requiredPermission: Permission.OFFLINE_SYNC,
  },
  {
    id: 'notifications',
    label: 'Notifications & Health',
    section: 'Governance',
    icon: Bell,
    requiredPermission: Permission.NOTIFICATION_READ,
  },
  {
    id: 'access',
    label: 'Access & Roles',
    section: 'Governance',
    icon: Shield,
    requiredPermission: Permission.USER_READ,
  },
  {
    id: 'audit',
    label: 'Audit Trail',
    section: 'Governance',
    icon: FileClock,
    requiredPermission: Permission.AUDIT_READ,
  },
];

export function WorkspaceShell() {
  const { user, can, needsAdminBootstrap, openAuthModal, logout } = useAuth();
  const [route, setRoute] = useState<WorkspaceRoute>('subjects');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [isCreateSubjectOpen, setIsCreateSubjectOpen] = useState(false);

  const activeNav = NAV_ITEMS.find((item) => item.id === route) ?? NAV_ITEMS[0]!;

  const handleOpenSyllabus = useCallback((subjectId: string, versionId?: string | null) => {
    setSelectedSubjectId(subjectId);
    setSelectedVersionId(versionId ?? null);
    setRoute('syllabus');
    setMobileMenuOpen(false);
  }, []);

  const handleSelectContext = useCallback((subjectId: string, versionId: string | null) => {
    setSelectedSubjectId(subjectId);
    setSelectedVersionId(versionId);
  }, []);

  const intelligenceNav = NAV_ITEMS.filter((i) => i.section === 'Practice & Intelligence');
  const curriculumNav = NAV_ITEMS.filter((i) => i.section === 'Curriculum');
  const accountNav = NAV_ITEMS.filter((i) => i.section === 'Account & Offline');
  const governanceNav = NAV_ITEMS.filter((i) => i.section === 'Governance');

  const renderNavSection = (title: string, items: readonly NavItem[]) => (
    <div>
      <p className="px-3 text-xs font-medium text-muted">{title}</p>
      <ul className="mt-1.5 space-y-0.5">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = route === item.id;
          const isLocked = item.requiredPermission !== undefined && !can(item.requiredPermission);
          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => {
                  setRoute(item.id);
                  setMobileMenuOpen(false);
                }}
                aria-current={isActive ? 'page' : undefined}
                className={`flex w-full items-center gap-2.5 rounded-[var(--radius-control)] px-3 py-2 text-sm whitespace-nowrap transition-colors duration-150 ${
                  isActive
                    ? 'bg-accent-tint font-semibold text-accent'
                    : isLocked
                      ? 'text-muted/75 hover:bg-surface-subtle hover:text-ink-secondary'
                      : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden={true} />
                <span className="truncate">{item.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-canvas text-ink">
      {/* Desktop Sidebar (248px fixed) */}
      <aside className="hidden w-[248px] shrink-0 flex-col border-r border-rule bg-surface lg:flex">
        <div className="flex h-16 items-center border-b border-rule px-5">
          <button
            type="button"
            onClick={() => setRoute('subjects')}
            className="font-display text-base font-bold tracking-tight text-ink whitespace-nowrap"
          >
            JAMB Intelligence
          </button>
        </div>

        <nav
          aria-label="Workspace navigation"
          className="flex-1 space-y-6 overflow-y-auto px-3 py-5"
        >
          {renderNavSection('Practice & Intelligence', intelligenceNav)}
          {renderNavSection('Curriculum', curriculumNav)}
          {renderNavSection('Account & Offline', accountNav)}
          {renderNavSection('Governance', governanceNav)}
        </nav>

        <div className="border-t border-rule p-4">
          {user ? (
            <div className="space-y-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-ink">{user.fullName}</p>
                <p className="truncate text-xs text-muted">
                  {ROLE_LABELS[user.role]} · {user.email}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                className="w-full"
                onClick={() => void logout()}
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
          )}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-ink/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex w-[264px] flex-col border-r border-rule bg-surface">
            <div className="flex h-14 items-center justify-between border-b border-rule px-4">
              <span className="font-display text-base font-bold tracking-tight text-ink">
                JAMB Intelligence
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="flex h-9 w-9 items-center justify-center rounded text-muted hover:bg-surface-subtle"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
              {renderNavSection('Practice & Intelligence', intelligenceNav)}
              {renderNavSection('Curriculum', curriculumNav)}
              {renderNavSection('Account & Offline', accountNav)}
              {renderNavSection('Governance', governanceNav)}
            </nav>
            <div className="border-t border-rule p-4">
              {user ? (
                <Button
                  variant="secondary"
                  size="sm"
                  className="w-full"
                  onClick={() => void logout()}
                >
                  Sign out
                </Button>
              ) : (
                <Button variant="primary" size="sm" className="w-full" onClick={openAuthModal}>
                  Sign in
                </Button>
              )}
            </div>
          </aside>
        </div>
      ) : null}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-rule bg-surface px-4 sm:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-control)] text-ink-secondary hover:bg-surface-subtle lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm truncate">
              <span className="text-muted whitespace-nowrap">{activeNav.section}</span>
              <span className="text-rule-strong" aria-hidden="true">
                /
              </span>
              <span className="font-medium text-ink truncate whitespace-nowrap">
                {activeNav.label}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <OfflineIndicator />
            <PWAInstallButton />
            {route === 'subjects' && can(Permission.SUBJECT_WRITE) ? (
              <Button size="sm" onClick={() => setIsCreateSubjectOpen(true)}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add subject
              </Button>
            ) : !user ? (
              <Button size="sm" onClick={openAuthModal}>
                {needsAdminBootstrap ? 'Set up admin' : 'Sign in'}
              </Button>
            ) : null}
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-8 sm:px-8">
          <Suspense fallback={<SkeletonRows rows={6} columns={4} />}>
            {route === 'cbt' ? (
              <PracticeCbtView />
            ) : route === 'analytics' ? (
              <HistoricalAnalyticsView />
            ) : route === 'predictions' ? (
              <PredictionEngineView />
            ) : route === 'mastery' ? (
              <PersonalisationView />
            ) : route === 'billing' ? (
              <BillingView />
            ) : route === 'offline' ? (
              <OfflineCenterView />
            ) : route === 'subjects' ? (
              <SubjectsView
                onOpenSyllabus={handleOpenSyllabus}
                isCreateOpen={isCreateSubjectOpen}
                onOpenCreate={() => setIsCreateSubjectOpen(true)}
                onCloseCreate={() => setIsCreateSubjectOpen(false)}
              />
            ) : route === 'syllabus' ? (
              <SyllabusExplorerView
                selectedSubjectId={selectedSubjectId}
                selectedVersionId={selectedVersionId}
                onSelectContext={handleSelectContext}
              />
            ) : route === 'import' ? (
              <BulkImportView onOpenSyllabus={handleOpenSyllabus} />
            ) : route === 'versions' ? (
              <VersionHistoryView
                selectedSubjectId={selectedSubjectId}
                onInspectVersion={handleOpenSyllabus}
              />
            ) : route === 'notifications' ? (
              <NotificationsAndMonitoringView />
            ) : route === 'access' ? (
              <AccessControlView />
            ) : (
              <AuditLogView />
            )}
          </Suspense>
        </main>
      </div>

      <AuthModal />
    </div>
  );
}
