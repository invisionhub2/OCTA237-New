import { Permission, Role } from '../../domain/auth/rbac.ts';

export type WorkspaceRoute =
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

export type NavSection =
  'Practice & Intelligence' | 'Curriculum' | 'Account & Offline' | 'Governance';

export type RouteAccessLevel = 'public' | 'student' | 'admin';

export type PublicAuthViewKind = 'login' | 'register' | 'forgot-password' | 'verify-email';

export type PublicInfoPageKind = 'about' | 'contact' | 'privacy' | 'terms';

export interface RouteDefinition {
  readonly id: WorkspaceRoute;
  readonly path: string;
  readonly label: string;
  readonly section: NavSection;
  readonly accessLevel: RouteAccessLevel;
  readonly requiredPermission?: Permission;
  readonly deniedTitle?: string;
  readonly deniedDescription?: string;
}

export const WORKSPACE_ROUTES: readonly RouteDefinition[] = [
  {
    id: 'cbt',
    path: '/cbt',
    label: 'Practice & CBT',
    section: 'Practice & Intelligence',
    accessLevel: 'student',
    requiredPermission: Permission.EXAM_PRACTICE,
    deniedTitle: 'Sign in to launch CBT practice',
    deniedDescription:
      'Server-timed UTME simulations, deterministic question sets, and automated mastery tracking require an authenticated session with practice access.',
  },
  {
    id: 'analytics',
    path: '/analytics',
    label: 'Historical Analytics',
    section: 'Practice & Intelligence',
    accessLevel: 'student',
    requiredPermission: Permission.ANALYTICS_READ,
    deniedTitle: 'Analytics access required',
    deniedDescription:
      'Versioned multi-year UTME topic frequencies and gap audits require an authenticated account with analytics read permission.',
  },
  {
    id: 'predictions',
    path: '/predictions',
    label: 'Topic Predictions',
    section: 'Practice & Intelligence',
    accessLevel: 'student',
    requiredPermission: Permission.PREDICTION_READ,
    deniedTitle: 'Topic prediction access required',
    deniedDescription:
      'Rolling-origin backtested topic probabilities and calibration curves require an authenticated account with prediction read access.',
  },
  {
    id: 'mastery',
    path: '/mastery',
    label: 'Mastery & Study Plan',
    section: 'Practice & Intelligence',
    accessLevel: 'student',
    requiredPermission: Permission.MASTERY_READ,
    deniedTitle: 'Sign in for personalized topic mastery',
    deniedDescription:
      'Track confidence-weighted topic proficiency and prioritized UTME study recommendations based on your CBT practice history.',
  },
  {
    id: 'subjects',
    path: '/subjects',
    label: 'Subjects',
    section: 'Curriculum',
    accessLevel: 'public',
  },
  {
    id: 'syllabus',
    path: '/syllabus',
    label: 'Syllabus Tree',
    section: 'Curriculum',
    accessLevel: 'public',
  },
  {
    id: 'import',
    path: '/import',
    label: 'Bulk Import',
    section: 'Curriculum',
    accessLevel: 'admin',
    requiredPermission: Permission.SYLLABUS_IMPORT_BULK,
    deniedTitle: 'Curriculum administrator access required',
    deniedDescription:
      'Bulk syllabus import writes directly to draft versions and is restricted to Curriculum Admin and Super Admin roles.',
  },
  {
    id: 'versions',
    path: '/versions',
    label: 'Version History',
    section: 'Curriculum',
    accessLevel: 'public',
  },
  {
    id: 'billing',
    path: '/billing',
    label: 'Subscriptions',
    section: 'Account & Offline',
    accessLevel: 'student',
    requiredPermission: Permission.BILLING_READ_OWN,
    deniedTitle: 'Sign in to manage subscriptions',
    deniedDescription:
      'Server-evaluated access tiers, Paystack/Flutterwave checkout, and offline pack quotas require authentication.',
  },
  {
    id: 'offline',
    path: '/offline',
    label: 'Offline & Sync',
    section: 'Account & Offline',
    accessLevel: 'student',
    requiredPermission: Permission.OFFLINE_SYNC,
    deniedTitle: 'Sign in to manage offline packs & sync',
    deniedDescription:
      'Download entitled UTME subject packs into IndexedDB and reconcile offline CBT outbox mutations.',
  },
  {
    id: 'notifications',
    path: '/notifications',
    label: 'Notifications & Health',
    section: 'Governance',
    accessLevel: 'student',
    requiredPermission: Permission.NOTIFICATION_READ,
    deniedTitle: 'Sign in to view notifications',
    deniedDescription:
      'Exam grading summaries, subscription receipts, and curriculum publish alerts appear here once signed in.',
  },
  {
    id: 'access',
    path: '/access',
    label: 'Access & Roles',
    section: 'Governance',
    accessLevel: 'admin',
    requiredPermission: Permission.USER_READ,
    deniedTitle: 'Super Admin access required',
    deniedDescription:
      'Viewing and managing user role assignments requires Super Admin privileges enforced by the backend policy layer.',
  },
  {
    id: 'audit',
    path: '/audit',
    label: 'Audit Trail',
    section: 'Governance',
    accessLevel: 'admin',
    requiredPermission: Permission.AUDIT_READ,
    deniedTitle: 'Reviewer or administrator access required',
    deniedDescription:
      'The append-only audit trail records all privileged curriculum publishing, bulk imports, and role updates.',
  },
];

const PATH_TO_ROUTE = new Map<string, WorkspaceRoute>(
  WORKSPACE_ROUTES.map((r) => [r.path, r.id] as const),
);

const PATH_TO_AUTH_VIEW = new Map<string, PublicAuthViewKind>([
  ['/login', 'login'],
  ['/signup', 'register'],
  ['/register', 'register'],
  ['/forgot-password', 'forgot-password'],
  ['/verify-email', 'verify-email'],
]);

const PATH_TO_INFO_PAGE = new Map<string, PublicInfoPageKind>([
  ['/about', 'about'],
  ['/contact', 'contact'],
  ['/privacy', 'privacy'],
  ['/terms', 'terms'],
]);

const ROUTE_BY_ID = new Map<WorkspaceRoute, RouteDefinition>(
  WORKSPACE_ROUTES.map((r) => [r.id, r]),
);

export type WorkspaceLocationState =
  | {
      readonly kind: 'landing';
      readonly subjectId: string | null;
      readonly versionId: string | null;
    }
  | {
      readonly kind: 'matched';
      readonly route: WorkspaceRoute;
      readonly subjectId: string | null;
      readonly versionId: string | null;
    }
  | {
      readonly kind: 'auth';
      readonly authView: PublicAuthViewKind;
      readonly token: string | null;
      readonly subjectId: string | null;
      readonly versionId: string | null;
    }
  | {
      readonly kind: 'info';
      readonly infoPage: PublicInfoPageKind;
      readonly subjectId: string | null;
      readonly versionId: string | null;
    }
  | {
      readonly kind: 'not-found';
      readonly requestedPath: string;
      readonly subjectId: string | null;
      readonly versionId: string | null;
    };

function normalizePathname(rawPathname: string): string {
  const trimmed = rawPathname.trim();
  if (!trimmed || trimmed === '/') {
    return '/';
  }
  const withoutTrailing = trimmed.replace(/\/+$/, '');
  return withoutTrailing.startsWith('/') ? withoutTrailing : `/${withoutTrailing}`;
}

function readOptionalParam(params: URLSearchParams, key: string): string | null {
  const val = params.get(key)?.trim();
  return val && val.length > 0 ? val : null;
}

export function parseWorkspaceLocation(pathname: string, search = ''): WorkspaceLocationState {
  const normalized = normalizePathname(pathname);
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const subjectId = readOptionalParam(params, 'subjectId');
  const versionId = readOptionalParam(params, 'versionId');

  if (normalized === '/') {
    return {
      kind: 'landing',
      subjectId,
      versionId,
    };
  }

  const authView = PATH_TO_AUTH_VIEW.get(normalized);
  if (authView) {
    return {
      kind: 'auth',
      authView,
      token: readOptionalParam(params, 'token'),
      subjectId,
      versionId,
    };
  }

  const infoPage = PATH_TO_INFO_PAGE.get(normalized);
  if (infoPage) {
    return {
      kind: 'info',
      infoPage,
      subjectId,
      versionId,
    };
  }

  const route = PATH_TO_ROUTE.get(normalized);
  if (!route) {
    return {
      kind: 'not-found',
      requestedPath: normalized,
      subjectId,
      versionId,
    };
  }

  return {
    kind: 'matched',
    route,
    subjectId,
    versionId,
  };
}

export function buildInfoUrl(infoPage: PublicInfoPageKind): string {
  return `/${infoPage}`;
}

export function getDefaultRouteForSession(
  role: Role | null | undefined,
  permissions: readonly Permission[] | ReadonlySet<Permission>,
): WorkspaceRoute {
  const permSet = permissions instanceof Set ? permissions : new Set(permissions);
  if (role === Role.STUDENT && permSet.has(Permission.EXAM_PRACTICE)) {
    return 'cbt';
  }
  if (permSet.has(Permission.USER_READ)) {
    return 'access';
  }
  if (permSet.has(Permission.AUDIT_READ)) {
    return 'audit';
  }
  if (permSet.has(Permission.SYLLABUS_IMPORT_BULK)) {
    return 'import';
  }
  if (permSet.has(Permission.ANALYTICS_READ)) {
    return 'analytics';
  }
  return 'subjects';
}

export function buildAuthUrl(authView: PublicAuthViewKind, token?: string | null): string {
  const basePath =
    authView === 'register'
      ? '/signup'
      : authView === 'forgot-password'
        ? '/forgot-password'
        : authView === 'verify-email'
          ? '/verify-email'
          : '/login';
  if (token && token.trim().length > 0) {
    const params = new URLSearchParams({ token: token.trim() });
    return `${basePath}?${params.toString()}`;
  }
  return basePath;
}

const SUBJECT_CONTEXT_ROUTES = new Set<WorkspaceRoute>([
  'syllabus',
  'versions',
  'cbt',
  'analytics',
  'predictions',
  'mastery',
]);

export function buildWorkspaceUrl(
  route: WorkspaceRoute,
  context?: { readonly subjectId?: string | null; readonly versionId?: string | null },
): string {
  const def = ROUTE_BY_ID.get(route);
  const basePath = def ? def.path : '/subjects';
  const params = new URLSearchParams();

  if (SUBJECT_CONTEXT_ROUTES.has(route) && context?.subjectId) {
    params.set('subjectId', context.subjectId);
    if (route === 'syllabus' && context.versionId) {
      params.set('versionId', context.versionId);
    }
  }

  const query = params.toString();
  return query ? `${basePath}?${query}` : basePath;
}

export function getRouteDefinition(route: WorkspaceRoute): RouteDefinition {
  return ROUTE_BY_ID.get(route) ?? WORKSPACE_ROUTES[4]!;
}
