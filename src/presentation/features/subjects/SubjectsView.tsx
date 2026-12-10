import { Archive, ChevronRight, ClipboardCheck, Plus, RotateCcw, Search } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Permission } from '../../../domain/auth/rbac.ts';
import {
  SUBJECT_CATEGORY_LABELS,
  SubjectCategory,
  SyllabusVersionStatus,
  type SubjectWithVersionSummary,
} from '../../../domain/curriculum/entities.ts';
import { ClientGatewayError } from '../../../application/ports/browser-workspace.port.ts';
import {
  Button,
  EmptyState,
  Field,
  InlineAlert,
  Input,
  Modal,
  Select,
  SkeletonRows,
  Textarea,
} from '../../design-system/primitives.tsx';
import { useBrowserServices } from '../../context/BrowserServicesContext.tsx';
import { useAuth } from '../auth/AuthContext.tsx';

interface SubjectsViewProps {
  readonly onOpenSyllabus: (subjectId: string, preferredVersionId?: string | null) => void;
  readonly onPracticeSubject?: (subjectId: string) => void;
  readonly isCreateOpen: boolean;
  readonly onOpenCreate: () => void;
  readonly onCloseCreate: () => void;
}

const CATEGORY_FILTERS: ReadonlyArray<{
  readonly value: 'all' | SubjectCategory;
  readonly label: string;
}> = [
  { value: 'all', label: 'All' },
  { value: SubjectCategory.CORE, label: 'Core' },
  { value: SubjectCategory.SCIENCE, label: 'Sciences' },
  { value: SubjectCategory.COMMERCIAL, label: 'Commercial' },
  { value: SubjectCategory.ARTS, label: 'Arts' },
];

export default function SubjectsView({
  onOpenSyllabus,
  onPracticeSubject,
  isCreateOpen,
  onOpenCreate,
  onCloseCreate,
}: SubjectsViewProps) {
  const { curriculum } = useBrowserServices();
  const { can, user } = useAuth();
  const canWrite = can(Permission.SUBJECT_WRITE);
  const canArchive = can(Permission.SUBJECT_ARCHIVE);

  const [subjects, setSubjects] = useState<readonly SubjectWithVersionSummary[]>([]);
  const [versionCounts, setVersionCounts] = useState<
    Readonly<Record<SyllabusVersionStatus, number>>
  >({
    [SyllabusVersionStatus.PUBLISHED]: 0,
    [SyllabusVersionStatus.DRAFT]: 0,
    [SyllabusVersionStatus.ARCHIVED]: 0,
  });
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [category, setCategory] = useState<'all' | SubjectCategory>('all');
  const [search, setSearch] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [newCategory, setNewCategory] = useState<SubjectCategory>(SubjectCategory.SCIENCE);
  const [description, setDescription] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const setIsCreateOpen = (open: boolean) => {
    setFormError(null);
    if (open) {
      onOpenCreate();
    } else {
      onCloseCreate();
    }
  };

  const loadSubjects = useCallback(
    async (cursor?: string) => {
      if (cursor) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const [page, overview] = await Promise.all([
          curriculum.listSubjects({
            cursor,
            limit: 20,
            category: category === 'all' ? undefined : category,
            search: search.trim() || undefined,
            includeInactive: canWrite && includeInactive,
          }),
          cursor ? Promise.resolve(null) : curriculum.getOverview(),
        ]);

        setSubjects((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setNextCursor(page.nextCursor);
        setHasMore(page.hasMore);
        if (overview !== null) {
          setVersionCounts(overview.versionCounts);
        }
      } catch (err) {
        setError(err instanceof ClientGatewayError ? err.message : 'Unable to load subjects.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [curriculum, category, search, includeInactive, canWrite],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSubjects();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [loadSubjects, user?.id]);

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      await curriculum.createSubject({
        code: code.trim().toUpperCase(),
        name: name.trim(),
        category: newCategory,
        description: description.trim(),
      });
      setIsCreateOpen(false);
      setCode('');
      setName('');
      setDescription('');
      await loadSubjects();
    } catch (err) {
      setFormError(err instanceof ClientGatewayError ? err.message : 'Failed to create subject.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (subject: SubjectWithVersionSummary) => {
    setError(null);
    try {
      await curriculum.updateSubject(subject.id, {
        isActive: !subject.isActive,
        expectedLockVersion: subject.lockVersion,
      });
      await loadSubjects();
    } catch (err) {
      setError(
        err instanceof ClientGatewayError ? err.message : 'Failed to update subject status.',
      );
    }
  };

  const shownPublishedTopics = subjects.reduce((sum, s) => sum + s.publishedTopicCount, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">UTME Subject Registry</h1>
        <p className="text-sm text-muted">
          Canonical subject definitions linked to immutable published syllabus versions and CBT
          simulations.
        </p>
      </div>

      {/* 4-column flat metric strip with 1px structural dividers */}
      <section
        aria-label="Curriculum overview metrics"
        className="grid grid-cols-2 divide-x divide-y divide-rule overflow-hidden rounded-[var(--radius-surface)] border border-rule bg-surface shadow-[var(--shadow-surface)] lg:grid-cols-4 lg:divide-y-0"
      >
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-muted">Shown subjects{hasMore ? '+' : ''}</p>
          <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-ink">
            {subjects.length}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-muted">Published syllabuses</p>
          <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-state-published">
            {versionCounts[SyllabusVersionStatus.PUBLISHED]}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-muted">Active drafts</p>
          <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-state-draft">
            {versionCounts[SyllabusVersionStatus.DRAFT]}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-muted">Published topics (listed)</p>
          <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-ink">
            {shownPublishedTopics}
          </p>
        </div>
      </section>

      {/* Filter & search toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="group"
          aria-label="Filter by subject category"
          className="inline-flex flex-wrap items-center gap-1 rounded-[var(--radius-control)] border border-rule bg-surface-subtle p-1"
        >
          {CATEGORY_FILTERS.map((item) => {
            const selected = category === item.value;
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={selected}
                onClick={() => setCategory(item.value)}
                className={`min-h-[34px] rounded-[4px] px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  selected
                    ? 'border border-rule bg-surface text-ink shadow-[var(--shadow-surface)]'
                    : 'border border-transparent text-muted hover:text-ink'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {canWrite ? (
            <label className="flex items-center gap-2 text-xs text-ink-secondary whitespace-nowrap">
              <input
                type="checkbox"
                checked={includeInactive}
                onChange={(e) => setIncludeInactive(e.target.checked)}
                className="h-4 w-4 accent-accent"
              />
              Show archived
            </label>
          ) : null}
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <Input
              aria-label="Search subjects by code or name"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code or name..."
              className="pl-9"
            />
          </div>
        </div>
      </div>

      {error ? (
        <InlineAlert
          tone="error"
          message={error}
          action={
            <Button variant="secondary" size="sm" onClick={() => void loadSubjects()}>
              Retry
            </Button>
          }
        />
      ) : null}

      {loading ? (
        <SkeletonRows rows={6} columns={5} label="Loading UTME subjects..." />
      ) : subjects.length === 0 ? (
        <EmptyState
          title="No matching subjects"
          description="Try clearing your search or category filter, or add a new UTME subject to begin building its syllabus."
          action={
            search || category !== 'all' ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setSearch('');
                  setCategory('all');
                }}
              >
                Clear filters
              </Button>
            ) : canWrite ? (
              <Button onClick={() => setIsCreateOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add subject
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* Mobile responsive card list */}
          <div className="space-y-3 md:hidden">
            {subjects.map((subject) => (
              <article
                key={subject.id}
                className="rounded-[var(--radius-surface)] border border-rule bg-surface p-4 shadow-[var(--shadow-surface)] space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-semibold text-accent">{subject.code}</span>
                      <span className="text-muted">·</span>
                      <span className="text-ink-secondary">
                        {SUBJECT_CATEGORY_LABELS[subject.category]}
                      </span>
                      {!subject.isActive ? (
                        <>
                          <span className="text-muted">·</span>
                          <span className="text-muted">Archived</span>
                        </>
                      ) : null}
                    </div>
                    <h2 className="mt-1 text-base font-semibold text-ink">{subject.name}</h2>
                  </div>
                  <span className="shrink-0 font-mono text-xs tabular-nums text-ink-secondary">
                    {subject.publishedTopicCount} topics
                  </span>
                </div>

                {subject.description ? (
                  <p className="line-clamp-2 text-xs leading-relaxed text-muted">
                    {subject.description}
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-3">
                  <div className="text-xs">
                    {subject.publishedVersionLabel ? (
                      <span className="font-mono tabular-nums text-state-published">
                        Published v{subject.publishedVersionLabel}
                      </span>
                    ) : (
                      <span className="text-muted">Unpublished</span>
                    )}
                    {subject.hasDraft ? (
                      <span className="ml-2 text-state-draft">· Draft open</span>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        onOpenSyllabus(
                          subject.id,
                          subject.publishedVersionId ?? subject.draftVersionId,
                        )
                      }
                    >
                      Syllabus
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                    {onPracticeSubject && subject.isActive ? (
                      <Button size="sm" onClick={() => onPracticeSubject(subject.id)}>
                        <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        Practice
                      </Button>
                    ) : null}
                  </div>
                </div>
              </article>
            ))}
          </div>

          {/* Desktop structured registry table */}
          <div className="hidden overflow-x-auto rounded-[var(--radius-surface)] border border-rule bg-surface shadow-[var(--shadow-surface)] md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-rule bg-surface-subtle/60 text-xs font-medium text-muted">
                  <th scope="col" className="px-5 py-3 font-medium">
                    Code
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    Subject
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    Category
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    Active syllabus
                  </th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">
                    Topics
                  </th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {subjects.map((subject) => (
                  <tr
                    key={subject.id}
                    className="transition-colors duration-100 hover:bg-surface-subtle/50"
                  >
                    <td className="px-5 py-3.5 font-mono text-xs font-medium text-ink">
                      {subject.code}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-ink">
                        {subject.name}
                        {!subject.isActive ? (
                          <span className="ml-2 text-xs font-normal text-muted">· Archived</span>
                        ) : null}
                      </div>
                      {subject.description ? (
                        <p className="mt-0.5 line-clamp-1 max-w-md text-xs text-muted">
                          {subject.description}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-ink-secondary whitespace-nowrap">
                      {SUBJECT_CATEGORY_LABELS[subject.category]}
                    </td>
                    <td className="px-5 py-3.5 text-xs whitespace-nowrap">
                      {subject.publishedVersionLabel ? (
                        <span className="font-mono tabular-nums text-state-published">
                          v{subject.publishedVersionLabel}
                        </span>
                      ) : (
                        <span className="text-muted">Unpublished</span>
                      )}
                      {subject.hasDraft ? (
                        <span className="ml-2 text-state-draft">· Draft open</span>
                      ) : null}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono text-xs tabular-nums text-ink-secondary">
                      {subject.publishedTopicCount}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            onOpenSyllabus(
                              subject.id,
                              subject.publishedVersionId ?? subject.draftVersionId,
                            )
                          }
                        >
                          Syllabus
                          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                        {onPracticeSubject && subject.isActive ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => onPracticeSubject(subject.id)}
                          >
                            Practice
                          </Button>
                        ) : null}
                        {canArchive ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => void handleToggleActive(subject)}
                            title={subject.isActive ? 'Archive subject' : 'Restore subject'}
                            aria-label={
                              subject.isActive
                                ? `Archive ${subject.name}`
                                : `Restore ${subject.name}`
                            }
                          >
                            {subject.isActive ? (
                              <Archive className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                            ) : (
                              <RotateCcw className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                            )}
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {hasMore && nextCursor ? (
        <div className="flex justify-center">
          <Button
            variant="secondary"
            loading={loadingMore}
            onClick={() => void loadSubjects(nextCursor)}
          >
            {loadingMore ? 'Loading more...' : 'Load more subjects'}
          </Button>
        </div>
      ) : null}

      <Modal
        open={isCreateOpen}
        title="Add UTME subject"
        description="Register a canonical subject before authoring and publishing its syllabus versions."
        onClose={() => setIsCreateOpen(false)}
      >
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
          {formError ? <InlineAlert tone="error" message={formError} /> : null}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Subject code" htmlFor="subj-code" required hint="e.g. GOV, LIT, CRS">
              <Input
                id="subj-code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="GOV"
                required
                minLength={2}
                maxLength={16}
                className="font-mono uppercase"
              />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Subject name" htmlFor="subj-name" required>
                <Input
                  id="subj-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Government"
                  required
                  minLength={2}
                  maxLength={120}
                />
              </Field>
            </div>
          </div>

          <Field label="Category" htmlFor="subj-category" required>
            <Select
              id="subj-category"
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as SubjectCategory)}
            >
              {Object.values(SubjectCategory).map((cat) => (
                <option key={cat} value={cat}>
                  {SUBJECT_CATEGORY_LABELS[cat]}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Description" htmlFor="subj-desc">
            <Textarea
              id="subj-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="High-level scope and examination focus for this paper."
              maxLength={1500}
            />
          </Field>

          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" onClick={() => setIsCreateOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Create subject
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
