import { Upload } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Permission } from '../../../domain/auth/rbac.ts';
import type { SubjectWithVersionSummary } from '../../../domain/curriculum/entities.ts';
import type { ImportFormat } from '../../../domain/curriculum/import-strategies.ts';
import { ClientGatewayError } from '../../../application/ports/browser-workspace.port.ts';
import {
  Button,
  EmptyState,
  Field,
  InlineAlert,
  Select,
  Textarea,
} from '../../design-system/primitives.tsx';
import { useBrowserServices } from '../../context/BrowserServicesContext.tsx';
import { useAuth } from '../auth/AuthContext.tsx';

const SAMPLE_JSON = JSON.stringify(
  [
    {
      topicCode: 'GOV-1',
      parentTopicCode: null,
      title: 'Elements of Government',
      description: 'Basic concepts, political power, authority, sovereignty, and legitimacy.',
      objectives: ['Define power, authority, and sovereignty', 'Differentiate state and nation'],
      recommendedTexts: ['Essential Government for SSS by C.C. Dibie'],
      examWeightPercent: 0,
      sortOrder: 1,
    },
    {
      topicCode: 'GOV-1.1',
      parentTopicCode: 'GOV-1',
      title: 'Systems & Forms of Government',
      description: 'Unitary, federal, confederal, presidential, and parliamentary systems.',
      objectives: ['Compare presidential and parliamentary executives'],
      recommendedTexts: ['Comprehensive Government for SSS'],
      examWeightPercent: 25,
      sortOrder: 1,
    },
    {
      topicCode: 'GOV-2',
      parentTopicCode: null,
      title: 'Nigerian Constitutional Development',
      description: 'Pre-independence and republican constitutions up to the 1999 Constitution.',
      objectives: ['Trace federalism milestones from 1922 to 1999'],
      recommendedTexts: ['Round-Up Government for SSCE & UTME'],
      examWeightPercent: 35,
      sortOrder: 2,
    },
  ],
  null,
  2,
);

const SAMPLE_CSV = [
  'topicCode,parentTopicCode,title,description,objectives,examWeightPercent,sortOrder',
  'GOV-1,,Elements of Government,Basic concepts of power and state,Define sovereignty|Distinguish state and nation,0,1',
  'GOV-1.1,GOV-1,Systems of Government,Unitary federal and parliamentary models,Compare presidential and parliamentary systems,25,1',
  'GOV-2,,Constitutional Development,Pre-independence through 1999 Constitution,Trace federalism milestones,35,2',
].join('\n');

interface BulkImportViewProps {
  readonly onOpenSyllabus: (subjectId: string, versionId: string) => void;
}

export default function BulkImportView({ onOpenSyllabus }: BulkImportViewProps) {
  const { workspaceGateway } = useBrowserServices();
  const { can, openAuthModal, user } = useAuth();
  const canImport = can(Permission.SYLLABUS_IMPORT_BULK);

  const [subjectsWithDraft, setSubjectsWithDraft] = useState<readonly SubjectWithVersionSummary[]>(
    [],
  );
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [format, setFormat] = useState<ImportFormat>('json');
  const [mode, setMode] = useState<'replace' | 'append'>('replace');
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<{ message: string; details?: string[] } | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!canImport) {
      return;
    }
    void (async () => {
      try {
        const page = await workspaceGateway.listSubjects({ limit: 100 });
        const withDraft = page.items.filter((s) => s.hasDraft && s.draftVersionId !== null);
        setSubjectsWithDraft(withDraft);
        if (withDraft[0] && !selectedSubjectId) {
          setSelectedSubjectId(withDraft[0].id);
        }
      } catch (err) {
        setError({
          message:
            err instanceof ClientGatewayError ? err.message : 'Unable to load draft versions.',
        });
      }
    })();
  }, [workspaceGateway, canImport, selectedSubjectId, user?.id]);

  if (!canImport) {
    return (
      <EmptyState
        title="Curriculum administrator access required"
        description="Bulk syllabus import writes directly to draft versions and is restricted to Curriculum Admin and Super Admin roles."
        action={user === null ? <Button onClick={openAuthModal}>Sign in</Button> : undefined}
      />
    );
  }

  const targetSubject = subjectsWithDraft.find((s) => s.id === selectedSubjectId) ?? null;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!targetSubject?.draftVersionId) {
      return;
    }
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const result = await workspaceGateway.bulkImportTopics(targetSubject.draftVersionId, {
        format,
        content,
        mode,
      });
      setSuccess(
        `Imported ${result.importedCount} validated topics (${result.totalWeightPercent}% total weight) into ${targetSubject.code} draft.`,
      );
    } catch (err) {
      if (err instanceof ClientGatewayError) {
        const rawErrors = err.details?.errors;
        setError({
          message: err.message,
          details: Array.isArray(rawErrors)
            ? rawErrors.filter((item): item is string => typeof item === 'string')
            : undefined,
        });
      } else {
        setError({ message: 'Bulk import failed.' });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Bulk Syllabus Import</h1>
        <p className="mt-1 text-sm text-muted">
          Validate and atomically import up to 500 hierarchical topics using JSON or CSV format
          strategies.
        </p>
      </div>

      {subjectsWithDraft.length === 0 ? (
        <EmptyState
          title="No open draft syllabus versions"
          description="Published versions are immutable. Open any subject in Syllabus Tree and click New draft before importing topics."
        />
      ) : (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-5 rounded-[var(--radius-surface)] border border-rule bg-surface p-6"
        >
          {error ? (
            <InlineAlert tone="error" message={error.message} details={error.details} />
          ) : null}
          {success && targetSubject?.draftVersionId ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] border border-accent/25 bg-accent-tint px-4 py-3 text-sm text-accent">
              <span className="font-medium">{success}</span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => onOpenSyllabus(targetSubject.id, targetSubject.draftVersionId!)}
              >
                Inspect imported tree
              </Button>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Field label="Target draft subject" htmlFor="imp-subject" required>
              <Select
                id="imp-subject"
                value={selectedSubjectId}
                onChange={(e) => setSelectedSubjectId(e.target.value)}
              >
                {subjectsWithDraft.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Import format" htmlFor="imp-format" required>
              <Select
                id="imp-format"
                value={format}
                onChange={(e) => setFormat(e.target.value as ImportFormat)}
              >
                <option value="json">JSON array strategy</option>
                <option value="csv">CSV tabular strategy</option>
              </Select>
            </Field>

            <Field label="Write mode" htmlFor="imp-mode" required>
              <Select
                id="imp-mode"
                value={mode}
                onChange={(e) => setMode(e.target.value as 'replace' | 'append')}
              >
                <option value="replace">Replace existing draft topics</option>
                <option value="append">Append new topics only</option>
              </Select>
            </Field>
          </div>

          <Field
            label={format === 'json' ? 'JSON payload' : 'CSV payload'}
            htmlFor="imp-content"
            required
            hint="Parent topic codes are verified, circular references are rejected, and total exam weight must not exceed 100%."
          >
            <Textarea
              id="imp-content"
              rows={12}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={
                format === 'json'
                  ? '[ { "topicCode": "MTH-1", ... } ]'
                  : 'topicCode,parentTopicCode,title,...'
              }
              className="font-mono text-xs leading-relaxed"
              required
            />
          </Field>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setFormat('json');
                  setContent(SAMPLE_JSON);
                  setError(null);
                }}
              >
                Load JSON sample
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setFormat('csv');
                  setContent(SAMPLE_CSV);
                  setError(null);
                }}
              >
                Load CSV sample
              </Button>
            </div>

            <Button type="submit" disabled={submitting || content.trim().length === 0}>
              <Upload className="h-4 w-4" aria-hidden="true" />
              {submitting ? 'Validating & importing...' : 'Validate and import'}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
