import { CheckCircle2, ChevronDown, ChevronRight, Lock, Pencil, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { SyllabusTreeResponse } from '../../../application/services/curriculum.service.ts';
import { Permission } from '../../../domain/auth/rbac.ts';
import {
  SYLLABUS_STATUS_LABELS,
  SyllabusVersionStatus,
  type SubjectWithVersionSummary,
  type SyllabusTopicNode,
  type SyllabusVersion,
} from '../../../domain/curriculum/entities.ts';
import { flattenVisibleTree } from '../../../domain/curriculum/syllabus-tree.ts';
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

interface SyllabusExplorerViewProps {
  readonly selectedSubjectId: string | null;
  readonly selectedVersionId: string | null;
  readonly onSelectContext: (subjectId: string, versionId: string | null) => void;
}

const STATUS_TEXT_CLASS: Readonly<Record<SyllabusVersionStatus, string>> = {
  [SyllabusVersionStatus.PUBLISHED]: 'text-state-published',
  [SyllabusVersionStatus.DRAFT]: 'text-state-draft',
  [SyllabusVersionStatus.ARCHIVED]: 'text-state-archived',
};

export default function SyllabusExplorerView({
  selectedSubjectId,
  selectedVersionId,
  onSelectContext,
}: SyllabusExplorerViewProps) {
  const { workspaceGateway } = useBrowserServices();
  const { can, user } = useAuth();
  const canEditDraft = can(Permission.SYLLABUS_WRITE_DRAFT);
  const canPublish = can(Permission.SYLLABUS_PUBLISH);

  const [subjects, setSubjects] = useState<readonly SubjectWithVersionSummary[]>([]);
  const [versions, setVersions] = useState<readonly SyllabusVersion[]>([]);
  const [treeData, setTreeData] = useState<SyllabusTreeResponse | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [activeTopicId, setActiveTopicId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Create draft modal
  const [draftModalOpen, setDraftModalOpen] = useState(false);
  const [draftLabel, setDraftLabel] = useState(`${new Date().getFullYear()}.2`);
  const [draftYear, setDraftYear] = useState(new Date().getFullYear());
  const [draftSummary, setDraftSummary] = useState('');
  const [clonePublished, setClonePublished] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Publish confirmation modal
  const [publishModalOpen, setPublishModalOpen] = useState(false);

  // Add / edit topic modal
  const [topicModalOpen, setTopicModalOpen] = useState(false);
  const [editingTopic, setEditingTopic] = useState<SyllabusTopicNode | null>(null);
  const [topicCode, setTopicCode] = useState('');
  const [topicParentId, setTopicParentId] = useState<string>('');
  const [topicTitle, setTopicTitle] = useState('');
  const [topicDesc, setTopicDesc] = useState('');
  const [topicObjectives, setTopicObjectives] = useState('');
  const [topicTexts, setTopicTexts] = useState('');
  const [topicWeight, setTopicWeight] = useState(0);
  const [topicOrder, setTopicOrder] = useState(1);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const page = await workspaceGateway.listSubjects({ limit: 100 });
        if (!active) {
          return;
        }
        setSubjects(page.items);
        if (selectedSubjectId === null && page.items[0]) {
          onSelectContext(
            page.items[0].id,
            page.items[0].publishedVersionId ?? page.items[0].draftVersionId,
          );
        }
      } catch (err) {
        if (active) {
          setError(err instanceof ClientGatewayError ? err.message : 'Unable to load subjects.');
          setLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [workspaceGateway, selectedSubjectId, onSelectContext, user?.id]);

  const loadVersionsAndTree = useCallback(async () => {
    if (!selectedSubjectId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const versionResp = await workspaceGateway.listSubjectVersions(selectedSubjectId);
      setVersions(versionResp.versions);

      const resolvedVersionId =
        selectedVersionId && versionResp.versions.some((v) => v.id === selectedVersionId)
          ? selectedVersionId
          : (versionResp.versions.find((v) => v.status === SyllabusVersionStatus.PUBLISHED)?.id ??
            versionResp.versions[0]?.id ??
            null);

      if (resolvedVersionId !== selectedVersionId) {
        onSelectContext(selectedSubjectId, resolvedVersionId);
      }

      if (resolvedVersionId) {
        const tree = await workspaceGateway.getVersionTree(resolvedVersionId);
        setTreeData(tree);
        setExpandedIds(new Set(tree.flatTopics.map((t) => t.id)));
        setActiveTopicId((prev) =>
          prev && tree.flatTopics.some((t) => t.id === prev) ? prev : (tree.tree[0]?.id ?? null),
        );
      } else {
        setTreeData(null);
        setActiveTopicId(null);
      }
    } catch (err) {
      setError(err instanceof ClientGatewayError ? err.message : 'Unable to load syllabus tree.');
      setTreeData(null);
    } finally {
      setLoading(false);
    }
  }, [workspaceGateway, selectedSubjectId, selectedVersionId, onSelectContext]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadVersionsAndTree();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadVersionsAndTree, user?.id]);

  const currentVersion = treeData?.version ?? null;
  const isDraft = currentVersion?.status === SyllabusVersionStatus.DRAFT;
  const hasExistingDraft = versions.some((v) => v.status === SyllabusVersionStatus.DRAFT);

  const flatRows = treeData ? flattenVisibleTree(treeData.tree, expandedIds) : [];
  const activeTopic =
    flatRows.find((r) => r.node.id === activeTopicId)?.node ??
    treeData?.flatTopics.find((t) => t.id === activeTopicId) ??
    null;

  const toggleExpand = (topicId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(topicId)) {
        next.delete(topicId);
      } else {
        next.add(topicId);
      }
      return next;
    });
  };

  const openAddTopicModal = (defaultParentId: string | null) => {
    setEditingTopic(null);
    setTopicCode('');
    setTopicParentId(defaultParentId ?? '');
    setTopicTitle('');
    setTopicDesc('');
    setTopicObjectives('');
    setTopicTexts('');
    setTopicWeight(0);
    setTopicOrder((treeData?.totalTopics ?? 0) + 1);
    setError(null);
    setTopicModalOpen(true);
  };

  const openEditTopicModal = (node: SyllabusTopicNode) => {
    setEditingTopic(node);
    setTopicCode(node.topicCode);
    setTopicParentId(node.parentTopicId ?? '');
    setTopicTitle(node.title);
    setTopicDesc(node.description);
    setTopicObjectives(node.objectives.join('\n'));
    setTopicTexts(node.recommendedTexts.join('\n'));
    setTopicWeight(node.examWeightPercent);
    setTopicOrder(node.sortOrder);
    setError(null);
    setTopicModalOpen(true);
  };

  const handleCreateDraft = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedSubjectId) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const created = await workspaceGateway.createDraftVersion(selectedSubjectId, {
        versionLabel: draftLabel.trim(),
        effectiveYear: Number(draftYear),
        changeSummary: draftSummary.trim(),
        cloneFromPublished: clonePublished,
      });
      setDraftModalOpen(false);
      setDraftSummary('');
      setFeedback(`Draft v${created.versionLabel} created.`);
      onSelectContext(selectedSubjectId, created.id);
    } catch (err) {
      setError(err instanceof ClientGatewayError ? err.message : 'Unable to create draft version.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveTopic = async (event: FormEvent) => {
    event.preventDefault();
    if (!currentVersion) {
      return;
    }
    setSubmitting(true);
    setError(null);
    const objectives = topicObjectives
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const recommendedTexts = topicTexts
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      if (editingTopic) {
        await workspaceGateway.updateTopic(editingTopic.id, {
          parentTopicId: topicParentId || null,
          title: topicTitle.trim(),
          description: topicDesc.trim(),
          objectives,
          recommendedTexts,
          examWeightPercent: Number(topicWeight),
          sortOrder: Number(topicOrder),
        });
        setFeedback(`Updated topic ${editingTopic.topicCode}.`);
      } else {
        const created = await workspaceGateway.createTopic(currentVersion.id, {
          parentTopicId: topicParentId || null,
          topicCode: topicCode.trim().toUpperCase(),
          title: topicTitle.trim(),
          description: topicDesc.trim(),
          objectives,
          recommendedTexts,
          examWeightPercent: Number(topicWeight),
          sortOrder: Number(topicOrder),
        });
        setActiveTopicId(created.id);
        setFeedback(`Added topic ${created.topicCode}.`);
      }
      setTopicModalOpen(false);
      await loadVersionsAndTree();
    } catch (err) {
      setError(err instanceof ClientGatewayError ? err.message : 'Failed to save topic.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteTopic = async (topicId: string, code: string) => {
    setError(null);
    try {
      await workspaceGateway.deleteTopic(topicId);
      setFeedback(`Removed topic ${code} and its subtopics.`);
      await loadVersionsAndTree();
    } catch (err) {
      setError(err instanceof ClientGatewayError ? err.message : 'Failed to delete topic.');
    }
  };

  const handlePublish = async () => {
    if (!currentVersion) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const published = await workspaceGateway.publishVersion(
        currentVersion.id,
        currentVersion.lockVersion,
      );
      setPublishModalOpen(false);
      setFeedback(
        `Version v${published.versionLabel} published and locked (checksum ${published.checksum}).`,
      );
      await loadVersionsAndTree();
    } catch (err) {
      setError(err instanceof ClientGatewayError ? err.message : 'Publishing failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & selectors */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Syllabus Tree Explorer</h1>
          <p className="mt-1 text-sm text-muted">
            Hierarchical adjacency-list curriculum structure with immutable published versions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="w-52">
            <Select
              aria-label="Select subject"
              value={selectedSubjectId ?? ''}
              onChange={(e) => onSelectContext(e.target.value, null)}
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </Select>
          </div>

          <div className="w-52">
            <Select
              aria-label="Select syllabus version"
              value={selectedVersionId ?? ''}
              onChange={(e) => {
                if (selectedSubjectId) {
                  onSelectContext(selectedSubjectId, e.target.value || null);
                }
              }}
              disabled={versions.length === 0}
            >
              {versions.length === 0 ? (
                <option value="">No versions yet</option>
              ) : (
                versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    v{v.versionLabel} ({SYLLABUS_STATUS_LABELS[v.status]})
                  </option>
                ))
              )}
            </Select>
          </div>

          {canEditDraft && !hasExistingDraft && selectedSubjectId ? (
            <Button variant="secondary" onClick={() => setDraftModalOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              New draft
            </Button>
          ) : null}

          {canPublish && isDraft && currentVersion ? (
            <Button onClick={() => setPublishModalOpen(true)}>
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Publish version
            </Button>
          ) : null}
        </div>
      </div>

      {error ? <InlineAlert tone="error" message={error} /> : null}
      {feedback ? <InlineAlert tone="success" message={feedback} /> : null}

      {loading ? (
        <SkeletonRows rows={7} columns={4} />
      ) : !treeData || !currentVersion ? (
        <EmptyState
          title="No syllabus versions available"
          description="Create a draft syllabus version for this subject to author topics or run a bulk JSON/CSV import."
          action={
            canEditDraft && selectedSubjectId ? (
              <Button onClick={() => setDraftModalOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Create initial draft
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* Quiet unboxed metadata strip */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-y border-rule py-3 text-xs text-muted">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`font-semibold ${STATUS_TEXT_CLASS[currentVersion.status]}`}>
                {SYLLABUS_STATUS_LABELS[currentVersion.status]}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-ink">
                v{currentVersion.versionLabel} (#{currentVersion.versionNumber})
              </span>
              <span aria-hidden="true">·</span>
              <span>Effective {currentVersion.effectiveYear}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{treeData.totalTopics} topics</span>
              <span aria-hidden="true">·</span>
              <span
                className={`font-mono tabular-nums ${
                  treeData.totalWeightPercent > 100 ? 'text-state-danger font-medium' : 'text-ink'
                }`}
              >
                {treeData.totalWeightPercent}% total weight
              </span>
              {currentVersion.checksum ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">SHA {currentVersion.checksum}</span>
                </>
              ) : null}
            </div>

            <div className="flex items-center gap-3">
              {!isDraft ? (
                <span className="inline-flex items-center gap-1 text-muted">
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  Immutable record
                </span>
              ) : null}
              <button
                type="button"
                onClick={() => setExpandedIds(new Set(treeData.flatTopics.map((t) => t.id)))}
                className="text-ink-secondary hover:text-ink underline-offset-2 hover:underline"
              >
                Expand all
              </button>
              <button
                type="button"
                onClick={() => setExpandedIds(new Set())}
                className="text-ink-secondary hover:text-ink underline-offset-2 hover:underline"
              >
                Collapse all
              </button>
              {canEditDraft && isDraft ? (
                <Button size="sm" variant="secondary" onClick={() => openAddTopicModal(null)}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add root topic
                </Button>
              ) : null}
            </div>
          </div>

          {/* 2-column split: Tree list + Topic detail inspector */}
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            <div className="overflow-hidden rounded-[var(--radius-surface)] border border-rule bg-surface lg:col-span-7">
              {flatRows.length === 0 ? (
                <div className="px-6 py-12 text-center text-sm text-muted">
                  This draft has no topics yet. Add a root topic or use Bulk Import.
                </div>
              ) : (
                <ul
                  role="tree"
                  aria-label="Syllabus topic hierarchy"
                  className="divide-y divide-rule"
                >
                  {flatRows.map(({ node, hasChildren, isExpanded }) => {
                    const isSelected = node.id === activeTopicId;
                    return (
                      <li
                        key={node.id}
                        role="treeitem"
                        aria-expanded={hasChildren ? isExpanded : undefined}
                        aria-selected={isSelected}
                        className={`flex items-center justify-between gap-3 px-4 py-2.5 text-sm transition-colors ${
                          isSelected ? 'bg-accent-tint/70' : 'hover:bg-surface-subtle/60'
                        }`}
                        style={{ paddingLeft: `${16 + node.depth * 22}px` }}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          {hasChildren ? (
                            <button
                              type="button"
                              onClick={() => toggleExpand(node.id)}
                              aria-label={
                                isExpanded ? `Collapse ${node.title}` : `Expand ${node.title}`
                              }
                              className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted hover:bg-surface-subtle hover:text-ink"
                            >
                              {isExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                            </button>
                          ) : (
                            <span className="inline-block h-6 w-6 shrink-0" aria-hidden="true" />
                          )}

                          <button
                            type="button"
                            onClick={() => setActiveTopicId(node.id)}
                            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                          >
                            <span className="shrink-0 font-mono text-xs text-muted">
                              {node.topicCode}
                            </span>
                            <span
                              className={`truncate ${
                                node.depth === 0 ? 'font-semibold text-ink' : 'text-ink-secondary'
                              }`}
                            >
                              {node.title}
                            </span>
                          </button>
                        </div>

                        <div className="flex shrink-0 items-center gap-3">
                          <span className="font-mono text-xs tabular-nums text-muted">
                            {node.children.length > 0 && node.examWeightPercent === 0
                              ? `${node.subtreeWeightPercent}%`
                              : `${node.examWeightPercent}%`}
                          </span>
                          {canEditDraft && isDraft ? (
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => openAddTopicModal(node.id)}
                                title="Add child topic"
                                aria-label={`Add child under ${node.topicCode}`}
                                className="flex h-7 w-7 items-center justify-center rounded text-muted hover:bg-surface-subtle hover:text-ink"
                              >
                                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditTopicModal(node)}
                                title="Edit topic"
                                aria-label={`Edit ${node.topicCode}`}
                                className="flex h-7 w-7 items-center justify-center rounded text-muted hover:bg-surface-subtle hover:text-ink"
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteTopic(node.id, node.topicCode)}
                                title="Delete topic"
                                aria-label={`Delete ${node.topicCode}`}
                                className="flex h-7 w-7 items-center justify-center rounded text-muted hover:bg-state-danger-tint hover:text-state-danger"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Detail inspector */}
            <aside className="rounded-[var(--radius-surface)] border border-rule bg-surface p-6 lg:col-span-5">
              {activeTopic ? (
                <div className="space-y-5">
                  <div>
                    <p className="font-mono text-xs text-muted">
                      {activeTopic.topicCode} · Depth {activeTopic.depth} · Order{' '}
                      {activeTopic.sortOrder}
                    </p>
                    <h2 className="mt-1.5 text-lg font-semibold text-ink">{activeTopic.title}</h2>
                    {activeTopic.description ? (
                      <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                        {activeTopic.description}
                      </p>
                    ) : null}
                  </div>

                  <div className="border-t border-rule pt-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-muted">Declared exam weight</span>
                      <span className="font-mono font-medium tabular-nums text-ink">
                        {activeTopic.examWeightPercent}%
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
                      <div
                        className="h-full bg-accent transition-all duration-150"
                        style={{ width: `${Math.min(100, activeTopic.examWeightPercent)}%` }}
                      />
                    </div>
                  </div>

                  <div className="border-t border-rule pt-4">
                    <h3 className="text-xs font-semibold text-ink">Learning objectives</h3>
                    {activeTopic.objectives.length > 0 ? (
                      <ul className="mt-2.5 list-disc space-y-1.5 pl-4 text-sm text-ink-secondary">
                        {activeTopic.objectives.map((obj, idx) => (
                          <li key={idx}>{obj}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2 text-xs text-muted">
                        No objectives recorded for this node.
                      </p>
                    )}
                  </div>

                  <div className="border-t border-rule pt-4">
                    <h3 className="text-xs font-semibold text-ink">Recommended texts</h3>
                    {activeTopic.recommendedTexts.length > 0 ? (
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-muted">
                        {activeTopic.recommendedTexts.map((txt, idx) => (
                          <li key={idx}>{txt}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2 text-xs text-muted">None specified.</p>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted">
                  Select any topic node to inspect objectives and weights.
                </p>
              )}
            </aside>
          </div>
        </>
      )}

      {/* Create Draft Modal */}
      <Modal
        open={draftModalOpen}
        title="Create draft syllabus version"
        description="Published versions remain immutable. Author edits in a draft version before publishing."
        onClose={() => setDraftModalOpen(false)}
      >
        <form onSubmit={(e) => void handleCreateDraft(e)} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <Field
              label="Version label"
              htmlFor="draft-label"
              required
              hint="e.g. 2026.2 or 2027.1"
            >
              <Input
                id="draft-label"
                value={draftLabel}
                onChange={(e) => setDraftLabel(e.target.value)}
                required
                maxLength={32}
                className="font-mono"
              />
            </Field>
            <Field label="Effective year" htmlFor="draft-year" required>
              <Input
                id="draft-year"
                type="number"
                min={1978}
                max={2100}
                value={draftYear}
                onChange={(e) => setDraftYear(Number(e.target.value))}
                required
                className="font-mono"
              />
            </Field>
          </div>

          <Field label="Change summary" htmlFor="draft-summary">
            <Textarea
              id="draft-summary"
              rows={3}
              value={draftSummary}
              onChange={(e) => setDraftSummary(e.target.value)}
              placeholder="Summarize curriculum revisions or re-weighted objectives."
            />
          </Field>

          <label className="flex items-center gap-2 text-sm text-ink-secondary">
            <input
              type="checkbox"
              checked={clonePublished}
              onChange={(e) => setClonePublished(e.target.checked)}
              className="h-4 w-4 accent-accent"
            />
            Clone topics from currently published syllabus version
          </label>

          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" onClick={() => setDraftModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Creating...' : 'Create draft'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add / Edit Topic Modal */}
      <Modal
        open={topicModalOpen}
        title={editingTopic ? `Edit topic ${editingTopic.topicCode}` : 'Add syllabus topic'}
        onClose={() => setTopicModalOpen(false)}
      >
        <form onSubmit={(e) => void handleSaveTopic(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Topic code" htmlFor="t-code" required>
              <Input
                id="t-code"
                value={topicCode}
                onChange={(e) => setTopicCode(e.target.value.toUpperCase())}
                placeholder="MTH-2.4"
                required
                disabled={editingTopic !== null}
                className="font-mono uppercase"
              />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Parent topic" htmlFor="t-parent">
                <Select
                  id="t-parent"
                  value={topicParentId}
                  onChange={(e) => setTopicParentId(e.target.value)}
                >
                  <option value="">None (root topic)</option>
                  {(treeData?.flatTopics ?? [])
                    .filter((t) => t.id !== editingTopic?.id)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {'— '.repeat(t.depth)}
                        {t.topicCode}: {t.title}
                      </option>
                    ))}
                </Select>
              </Field>
            </div>
          </div>

          <Field label="Title" htmlFor="t-title" required>
            <Input
              id="t-title"
              value={topicTitle}
              onChange={(e) => setTopicTitle(e.target.value)}
              required
              minLength={2}
              maxLength={200}
            />
          </Field>

          <Field label="Description" htmlFor="t-desc">
            <Textarea
              id="t-desc"
              rows={2}
              value={topicDesc}
              onChange={(e) => setTopicDesc(e.target.value)}
            />
          </Field>

          <div className="grid grid-cols-2 gap-4">
            <Field label="Exam weight (%)" htmlFor="t-weight" hint="0–100 integer">
              <Input
                id="t-weight"
                type="number"
                min={0}
                max={100}
                value={topicWeight}
                onChange={(e) => setTopicWeight(Number(e.target.value))}
                className="font-mono"
              />
            </Field>
            <Field label="Sort order" htmlFor="t-order">
              <Input
                id="t-order"
                type="number"
                min={0}
                max={10000}
                value={topicOrder}
                onChange={(e) => setTopicOrder(Number(e.target.value))}
                className="font-mono"
              />
            </Field>
          </div>

          <Field label="Learning objectives" htmlFor="t-obj" hint="One objective per line">
            <Textarea
              id="t-obj"
              rows={3}
              value={topicObjectives}
              onChange={(e) => setTopicObjectives(e.target.value)}
            />
          </Field>

          <Field label="Recommended texts" htmlFor="t-txt" hint="One text per line">
            <Textarea
              id="t-txt"
              rows={2}
              value={topicTexts}
              onChange={(e) => setTopicTexts(e.target.value)}
            />
          </Field>

          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" onClick={() => setTopicModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : editingTopic ? 'Save changes' : 'Add topic'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Publish Confirmation Modal */}
      <Modal
        open={publishModalOpen}
        title="Publish syllabus version"
        description="Publishing executes inside a database transaction: any previously published version is archived, this version becomes strictly immutable, and the published syllabus cache is rotated."
        onClose={() => setPublishModalOpen(false)}
      >
        {currentVersion && treeData ? (
          <div className="space-y-4">
            <div className="rounded-[var(--radius-control)] border border-rule bg-surface-subtle px-4 py-3 text-xs text-ink-secondary space-y-1">
              <p>
                Version:{' '}
                <span className="font-mono font-medium text-ink">
                  v{currentVersion.versionLabel}
                </span>
              </p>
              <p>
                Topics included:{' '}
                <span className="font-mono font-medium tabular-nums text-ink">
                  {treeData.totalTopics}
                </span>
              </p>
              <p>
                Combined exam weight:{' '}
                <span className="font-mono font-medium tabular-nums text-ink">
                  {treeData.totalWeightPercent}%
                </span>
              </p>
            </div>
            <div className="flex justify-end gap-3">
              <Button variant="secondary" onClick={() => setPublishModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={() => void handlePublish()} disabled={submitting}>
                {submitting ? 'Publishing...' : 'Confirm publish'}
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
