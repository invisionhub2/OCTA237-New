import { Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { PublicUser } from '../../../application/ports/auth.repository.port.ts';
import { Permission, ROLE_LABELS, Role } from '../../../domain/auth/rbac.ts';
import { ClientGatewayError } from '../../../application/ports/browser-workspace.port.ts';
import {
  Button,
  EmptyState,
  InlineAlert,
  Input,
  Select,
  SkeletonRows,
} from '../../design-system/primitives.tsx';
import { useBrowserServices } from '../../context/BrowserServicesContext.tsx';
import { useAuth } from '../auth/AuthContext.tsx';

export default function AccessControlView() {
  const { workspaceGateway } = useBrowserServices();
  const { user, can, openAuthModal } = useAuth();
  const canReadUsers = can(Permission.USER_READ);
  const canManageRoles = can(Permission.USER_MANAGE_ROLES);

  const [users, setUsers] = useState<readonly PublicUser[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [roleFilter, setRoleFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadUsers = useCallback(
    async (cursor?: string) => {
      if (!canReadUsers) {
        setLoading(false);
        return;
      }
      if (!cursor) {
        setLoading(true);
      }
      setError(null);
      try {
        const page = await workspaceGateway.listUsers({
          cursor,
          limit: 20,
          role: roleFilter ? (roleFilter as Role) : undefined,
          search: search.trim() || undefined,
        });
        setUsers((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setNextCursor(page.nextCursor);
        setHasMore(page.hasMore);
      } catch (err) {
        setError(err instanceof ClientGatewayError ? err.message : 'Unable to load users.');
      } finally {
        setLoading(false);
      }
    },
    [workspaceGateway, canReadUsers, roleFilter, search],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadUsers();
    }, 140);
    return () => window.clearTimeout(timer);
  }, [loadUsers]);

  if (!canReadUsers) {
    return (
      <EmptyState
        title="Super Admin access required"
        description="Viewing and managing user role assignments requires Super Admin privileges enforced by the backend policy layer."
        action={user === null ? <Button onClick={openAuthModal}>Sign in</Button> : undefined}
      />
    );
  }

  const handleRoleChange = async (target: PublicUser, nextRole: Role) => {
    setError(null);
    setFeedback(null);
    try {
      const updated = await workspaceGateway.updateUserRole(target.id, {
        role: nextRole,
        expectedLockVersion: target.lockVersion,
      });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setFeedback(`Updated ${updated.email} to ${ROLE_LABELS[updated.role]}.`);
    } catch (err) {
      setError(err instanceof ClientGatewayError ? err.message : 'Unable to update role.');
    }
  };

  const handleToggleStatus = async (target: PublicUser) => {
    setError(null);
    setFeedback(null);
    try {
      const updated = await workspaceGateway.updateUserStatus(target.id, {
        isActive: !target.isActive,
        expectedLockVersion: target.lockVersion,
      });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setFeedback(
        updated.isActive
          ? `Reactivated ${updated.email}.`
          : `Deactivated ${updated.email} and revoked active sessions.`,
      );
    } catch (err) {
      setError(
        err instanceof ClientGatewayError ? err.message : 'Unable to update account status.',
      );
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Access &amp; Roles</h1>
        <p className="mt-1 text-sm text-muted">
          Least-privilege role-based access control evaluated centrally on every API mutation.
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="w-52">
          <Select
            aria-label="Filter by role"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
          >
            <option value="">All roles</option>
            {Object.values(Role).map((role) => (
              <option key={role} value={role}>
                {ROLE_LABELS[role]}
              </option>
            ))}
          </Select>
        </div>
        <div className="relative w-full sm:w-64">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted"
            aria-hidden="true"
          />
          <Input
            aria-label="Search users"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name or email..."
            className="pl-9"
          />
        </div>
      </div>

      {error ? <InlineAlert tone="error" message={error} /> : null}
      {feedback ? <InlineAlert tone="success" message={feedback} /> : null}

      {loading ? (
        <SkeletonRows rows={4} columns={5} />
      ) : users.length === 0 ? (
        <EmptyState
          title="No users found"
          description="Try adjusting the role filter or search term."
        />
      ) : (
        <div className="overflow-x-auto rounded-[var(--radius-surface)] border border-rule bg-surface">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-rule bg-surface-subtle/60 text-xs font-medium text-muted">
                <th className="px-5 py-3 font-medium">User</th>
                <th className="px-5 py-3 font-medium">Role</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium">Created</th>
                <th className="px-5 py-3 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule">
              {users.map((entry) => {
                const isSelf = entry.id === user?.id;
                return (
                  <tr key={entry.id} className="hover:bg-surface-subtle/50">
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-ink">
                        {entry.fullName}
                        {isSelf ? <span className="ml-2 text-xs text-muted">· You</span> : null}
                      </div>
                      <p className="text-xs text-muted">{entry.email}</p>
                    </td>
                    <td className="px-5 py-3.5">
                      {canManageRoles && !isSelf ? (
                        <Select
                          aria-label={`Role for ${entry.email}`}
                          value={entry.role}
                          onChange={(e) => void handleRoleChange(entry, e.target.value as Role)}
                          className="max-w-[180px] min-h-[34px] py-1 text-xs"
                        >
                          {Object.values(Role).map((role) => (
                            <option key={role} value={role}>
                              {ROLE_LABELS[role]}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <span className="text-xs font-medium text-ink-secondary">
                          {ROLE_LABELS[entry.role]}
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-xs">
                      <span
                        className={
                          entry.isActive
                            ? 'text-state-published font-medium'
                            : 'text-state-danger font-medium'
                        }
                      >
                        {entry.isActive ? 'Active' : 'Deactivated'}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs tabular-nums text-muted whitespace-nowrap">
                      {new Date(entry.createdAt).toLocaleDateString()}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      {canManageRoles && !isSelf ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleToggleStatus(entry)}
                        >
                          {entry.isActive ? 'Deactivate' : 'Reactivate'}
                        </Button>
                      ) : (
                        <span className="text-xs text-muted">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {hasMore && nextCursor ? (
        <div className="flex justify-center">
          <Button variant="secondary" onClick={() => void loadUsers(nextCursor)}>
            Load more users
          </Button>
        </div>
      ) : null}
    </div>
  );
}
