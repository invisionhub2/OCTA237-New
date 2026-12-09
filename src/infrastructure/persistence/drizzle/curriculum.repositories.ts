import { and, asc, desc, eq, gt, ilike, inArray, or, sql } from 'drizzle-orm';
import type {
  CreateSubjectInput,
  CreateTopicInput,
  SubjectRepository,
  SyllabusRepository,
  UpdateSubjectInput,
  UpdateTopicInput,
} from '../../../application/ports/curriculum.repository.port.ts';
import type { AppDatabase } from '../../../db/index.ts';
import { subjects, syllabusTopics, syllabusVersions } from '../../../db/schema.ts';
import {
  SyllabusVersionStatus,
  type Subject,
  type SubjectCategory,
  type SubjectWithVersionSummary,
  type SyllabusTopic,
  type SyllabusVersion,
} from '../../../domain/curriculum/entities.ts';
import type { ParsedTopicImportRow } from '../../../domain/curriculum/import-strategies.ts';
import { ConflictError, InternalError } from '../../../domain/errors/app-error.ts';
import {
  clampPageLimit,
  decodeCursor,
  encodeCursor,
  type CursorPage,
} from '../../../domain/pagination/cursor.ts';

function mapSubjectRow(row: typeof subjects.$inferSelect): Subject {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    category: row.category as SubjectCategory,
    description: row.description,
    isActive: row.isActive,
    lockVersion: row.lockVersion,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapVersionRow(row: typeof syllabusVersions.$inferSelect): SyllabusVersion {
  return {
    id: row.id,
    subjectId: row.subjectId,
    versionNumber: row.versionNumber,
    versionLabel: row.versionLabel,
    effectiveYear: row.effectiveYear,
    status: row.status as SyllabusVersionStatus,
    changeSummary: row.changeSummary,
    checksum: row.checksum,
    publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
    publishedBy: row.publishedBy,
    lockVersion: row.lockVersion,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapTopicRow(row: typeof syllabusTopics.$inferSelect): SyllabusTopic {
  return {
    id: row.id,
    syllabusVersionId: row.syllabusVersionId,
    parentTopicId: row.parentTopicId,
    topicCode: row.topicCode,
    title: row.title,
    description: row.description,
    objectives: row.objectives,
    recommendedTexts: row.recommendedTexts,
    examWeightPercent: row.examWeightPercent,
    sortOrder: row.sortOrder,
    depth: row.depth,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function getPgErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const direct = (error as { code?: unknown }).code;
  if (typeof direct === 'string') {
    return direct;
  }
  const cause = (error as { cause?: unknown }).cause;
  if (
    typeof cause === 'object' &&
    cause !== null &&
    typeof (cause as { code?: unknown }).code === 'string'
  ) {
    return (cause as { code: string }).code;
  }
  return undefined;
}

export class DrizzleSubjectRepository implements SubjectRepository {
  private readonly db: AppDatabase;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  public async findById(id: string): Promise<Subject | null> {
    try {
      const [row] = await this.db.select().from(subjects).where(eq(subjects.id, id)).limit(1);
      return row ? mapSubjectRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to fetch subject.', error);
    }
  }

  public async findByCode(code: string): Promise<Subject | null> {
    try {
      const [row] = await this.db
        .select()
        .from(subjects)
        .where(eq(subjects.code, code.toUpperCase()))
        .limit(1);
      return row ? mapSubjectRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to fetch subject by code.', error);
    }
  }

  public async create(input: CreateSubjectInput): Promise<Subject> {
    try {
      const [row] = await this.db
        .insert(subjects)
        .values({
          code: input.code.toUpperCase(),
          name: input.name,
          category: input.category,
          description: input.description,
          createdBy: input.createdBy,
        })
        .returning();
      if (!row) {
        throw new InternalError('Subject insert returned no record.');
      }
      return mapSubjectRow(row);
    } catch (error) {
      if (getPgErrorCode(error) === '23505') {
        throw new ConflictError(`Subject code '${input.code.toUpperCase()}' already exists.`);
      }
      throw new InternalError('Failed to create subject.', error);
    }
  }

  public async update(id: string, input: UpdateSubjectInput): Promise<Subject | null> {
    try {
      const [row] = await this.db
        .update(subjects)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.category !== undefined ? { category: input.category } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          lockVersion: sql`${subjects.lockVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(subjects.id, id), eq(subjects.lockVersion, input.expectedLockVersion)))
        .returning();
      return row ? mapSubjectRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to update subject.', error);
    }
  }

  public async listPaginated(params: {
    readonly cursor?: string;
    readonly limit: number;
    readonly category?: SubjectCategory;
    readonly search?: string;
    readonly includeInactive?: boolean;
  }): Promise<CursorPage<SubjectWithVersionSummary>> {
    const limit = clampPageLimit(params.limit);
    const conditions = [];

    if (!params.includeInactive) {
      conditions.push(eq(subjects.isActive, true));
    }
    if (params.category !== undefined) {
      conditions.push(eq(subjects.category, params.category));
    }
    if (params.search && params.search.trim().length > 0) {
      const pattern = `%${params.search.trim()}%`;
      conditions.push(or(ilike(subjects.code, pattern), ilike(subjects.name, pattern)));
    }
    if (params.cursor) {
      const decoded = decodeCursor(params.cursor);
      conditions.push(
        or(
          gt(subjects.code, decoded.sortValue),
          and(eq(subjects.code, decoded.sortValue), gt(subjects.id, decoded.id)),
        ),
      );
    }

    try {
      const rows = await this.db
        .select()
        .from(subjects)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(asc(subjects.code), asc(subjects.id))
        .limit(limit + 1);

      const hasMore = rows.length > limit;
      const sliced = hasMore ? rows.slice(0, limit) : rows;
      const subjectIds = sliced.map((s) => s.id);

      // Batch fetch version summaries (avoids N+1 queries)
      const versionRows =
        subjectIds.length > 0
          ? await this.db
              .select()
              .from(syllabusVersions)
              .where(inArray(syllabusVersions.subjectId, subjectIds))
          : [];

      const publishedIds = versionRows.filter((v) => v.status === 'published').map((v) => v.id);

      const topicCountsRaw =
        publishedIds.length > 0
          ? await this.db
              .select({
                versionId: syllabusTopics.syllabusVersionId,
                count: sql<number>`count(*)::int`,
              })
              .from(syllabusTopics)
              .where(inArray(syllabusTopics.syllabusVersionId, publishedIds))
              .groupBy(syllabusTopics.syllabusVersionId)
          : [];

      const topicCountByVersion = new Map<string, number>();
      for (const tc of topicCountsRaw) {
        topicCountByVersion.set(tc.versionId, tc.count);
      }

      const items: SubjectWithVersionSummary[] = sliced.map((subjectRow) => {
        const versions = versionRows.filter((v) => v.subjectId === subjectRow.id);
        const published = versions.find((v) => v.status === 'published');
        const draft = versions.find((v) => v.status === 'draft');

        return {
          ...mapSubjectRow(subjectRow),
          publishedVersionLabel: published?.versionLabel ?? null,
          publishedVersionId: published?.id ?? null,
          publishedTopicCount: published ? (topicCountByVersion.get(published.id) ?? 0) : 0,
          hasDraft: draft !== undefined,
          draftVersionId: draft?.id ?? null,
          versionCount: versions.length,
        };
      });

      const last = sliced[sliced.length - 1];
      return {
        items,
        hasMore,
        nextCursor: hasMore && last ? encodeCursor({ sortValue: last.code, id: last.id }) : null,
      };
    } catch (error) {
      throw new InternalError('Failed to list subjects.', error);
    }
  }
}

interface RawRecursiveTopicRow {
  id: string;
  syllabus_version_id: string;
  parent_topic_id: string | null;
  topic_code: string;
  title: string;
  description: string;
  objectives: string[];
  recommended_texts: string[];
  exam_weight_percent: number;
  sort_order: number;
  computed_depth: number;
  created_at: Date | string;
  updated_at: Date | string;
}

export class DrizzleSyllabusRepository implements SyllabusRepository {
  private readonly db: AppDatabase;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  public async findVersionById(id: string): Promise<SyllabusVersion | null> {
    try {
      const [row] = await this.db
        .select()
        .from(syllabusVersions)
        .where(eq(syllabusVersions.id, id))
        .limit(1);
      return row ? mapVersionRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to fetch syllabus version.', error);
    }
  }

  public async listVersionsBySubject(
    subjectId: string,
    includeDrafts: boolean,
  ): Promise<readonly SyllabusVersion[]> {
    try {
      const condition = includeDrafts
        ? eq(syllabusVersions.subjectId, subjectId)
        : and(
            eq(syllabusVersions.subjectId, subjectId),
            or(eq(syllabusVersions.status, 'published'), eq(syllabusVersions.status, 'archived')),
          );

      const rows = await this.db
        .select()
        .from(syllabusVersions)
        .where(condition)
        .orderBy(desc(syllabusVersions.versionNumber));
      return rows.map(mapVersionRow);
    } catch (error) {
      throw new InternalError('Failed to list syllabus versions.', error);
    }
  }

  public async findPublishedVersion(subjectId: string): Promise<SyllabusVersion | null> {
    try {
      const [row] = await this.db
        .select()
        .from(syllabusVersions)
        .where(
          and(eq(syllabusVersions.subjectId, subjectId), eq(syllabusVersions.status, 'published')),
        )
        .limit(1);
      return row ? mapVersionRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to fetch published syllabus version.', error);
    }
  }

  public async findDraftVersion(subjectId: string): Promise<SyllabusVersion | null> {
    try {
      const [row] = await this.db
        .select()
        .from(syllabusVersions)
        .where(and(eq(syllabusVersions.subjectId, subjectId), eq(syllabusVersions.status, 'draft')))
        .limit(1);
      return row ? mapVersionRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to fetch draft syllabus version.', error);
    }
  }

  public async createDraftVersion(params: {
    readonly subjectId: string;
    readonly versionLabel: string;
    readonly effectiveYear: number;
    readonly changeSummary: string;
    readonly cloneFromVersionId: string | null;
    readonly createdBy: string;
  }): Promise<SyllabusVersion> {
    try {
      return await this.db.transaction(async (tx) => {
        const [latest] = await tx
          .select({
            maxVersion: sql<number>`coalesce(max(${syllabusVersions.versionNumber}), 0)::int`,
          })
          .from(syllabusVersions)
          .where(eq(syllabusVersions.subjectId, params.subjectId));

        const nextVersionNumber = (latest?.maxVersion ?? 0) + 1;

        const [draft] = await tx
          .insert(syllabusVersions)
          .values({
            subjectId: params.subjectId,
            versionNumber: nextVersionNumber,
            versionLabel: params.versionLabel,
            effectiveYear: params.effectiveYear,
            status: 'draft',
            changeSummary: params.changeSummary,
            createdBy: params.createdBy,
          })
          .returning();

        if (!draft) {
          throw new InternalError('Failed to insert draft syllabus version.');
        }

        if (params.cloneFromVersionId !== null) {
          const sourceTopics = await tx
            .select()
            .from(syllabusTopics)
            .where(eq(syllabusTopics.syllabusVersionId, params.cloneFromVersionId))
            .orderBy(asc(syllabusTopics.depth), asc(syllabusTopics.sortOrder));

          const oldToNewId = new Map<string, string>();
          for (const source of sourceTopics) {
            const newParentId =
              source.parentTopicId !== null ? (oldToNewId.get(source.parentTopicId) ?? null) : null;
            const [cloned] = await tx
              .insert(syllabusTopics)
              .values({
                syllabusVersionId: draft.id,
                parentTopicId: newParentId,
                topicCode: source.topicCode,
                title: source.title,
                description: source.description,
                objectives: [...source.objectives],
                recommendedTexts: [...source.recommendedTexts],
                examWeightPercent: source.examWeightPercent,
                sortOrder: source.sortOrder,
                depth: source.depth,
              })
              .returning();
            if (cloned) {
              oldToNewId.set(source.id, cloned.id);
            }
          }
        }

        return mapVersionRow(draft);
      });
    } catch (error) {
      if (getPgErrorCode(error) === '23505') {
        throw new ConflictError('A draft syllabus version already exists for this subject.');
      }
      throw new InternalError('Failed to create draft syllabus version.', error);
    }
  }

  /**
   * Atomically archives any previously published version for the subject and promotes
   * the target draft version to immutable `published` status with optimistic locking.
   */
  public async publishVersionAtomically(params: {
    readonly versionId: string;
    readonly subjectId: string;
    readonly checksum: string;
    readonly publishedBy: string;
    readonly expectedLockVersion: number;
  }): Promise<SyllabusVersion> {
    try {
      return await this.db.transaction(async (tx) => {
        await tx
          .update(syllabusVersions)
          .set({
            status: 'archived',
            lockVersion: sql`${syllabusVersions.lockVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(syllabusVersions.subjectId, params.subjectId),
              eq(syllabusVersions.status, 'published'),
            ),
          );

        const [published] = await tx
          .update(syllabusVersions)
          .set({
            status: 'published',
            checksum: params.checksum,
            publishedAt: new Date(),
            publishedBy: params.publishedBy,
            lockVersion: sql`${syllabusVersions.lockVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(syllabusVersions.id, params.versionId),
              eq(syllabusVersions.status, 'draft'),
              eq(syllabusVersions.lockVersion, params.expectedLockVersion),
            ),
          )
          .returning();

        if (!published) {
          throw new ConflictError(
            'Syllabus version was modified concurrently or is no longer a draft. Refresh and try again.',
          );
        }

        return mapVersionRow(published);
      });
    } catch (error) {
      if (error instanceof ConflictError) {
        throw error;
      }
      throw new InternalError('Failed to publish syllabus version.', error);
    }
  }

  /**
   * Retrieves the hierarchical adjacency-list syllabus tree using a parameterized
   * PostgreSQL recursive CTE bounded at depth <= 5 to guard against malformed loops.
   */
  public async listTopicsByVersion(versionId: string): Promise<readonly SyllabusTopic[]> {
    try {
      const result = await this.db.execute(sql`
        WITH RECURSIVE topic_tree AS (
          SELECT
            id,
            syllabus_version_id,
            parent_topic_id,
            topic_code,
            title,
            description,
            objectives,
            recommended_texts,
            exam_weight_percent,
            sort_order,
            0 AS computed_depth,
            created_at,
            updated_at
          FROM syllabus_topics
          WHERE syllabus_version_id = ${versionId}
            AND parent_topic_id IS NULL

          UNION ALL

          SELECT
            child.id,
            child.syllabus_version_id,
            child.parent_topic_id,
            child.topic_code,
            child.title,
            child.description,
            child.objectives,
            child.recommended_texts,
            child.exam_weight_percent,
            child.sort_order,
            tt.computed_depth + 1 AS computed_depth,
            child.created_at,
            child.updated_at
          FROM syllabus_topics child
          INNER JOIN topic_tree tt ON child.parent_topic_id = tt.id
          WHERE child.syllabus_version_id = ${versionId}
            AND tt.computed_depth < 5
        )
        SELECT *
        FROM topic_tree
        ORDER BY computed_depth ASC, sort_order ASC, topic_code ASC
      `);

      const rows = result.rows as unknown as RawRecursiveTopicRow[];
      return rows.map((row) => ({
        id: row.id,
        syllabusVersionId: row.syllabus_version_id,
        parentTopicId: row.parent_topic_id,
        topicCode: row.topic_code,
        title: row.title,
        description: row.description,
        objectives: Array.isArray(row.objectives) ? row.objectives : [],
        recommendedTexts: Array.isArray(row.recommended_texts) ? row.recommended_texts : [],
        examWeightPercent: Number(row.exam_weight_percent),
        sortOrder: Number(row.sort_order),
        depth: Number(row.computed_depth),
        createdAt:
          row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
        updatedAt:
          row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
      }));
    } catch (error) {
      throw new InternalError('Failed to fetch syllabus topic tree.', error);
    }
  }

  public async findTopicById(topicId: string): Promise<SyllabusTopic | null> {
    try {
      const [row] = await this.db
        .select()
        .from(syllabusTopics)
        .where(eq(syllabusTopics.id, topicId))
        .limit(1);
      return row ? mapTopicRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to fetch syllabus topic.', error);
    }
  }

  public async createTopic(input: CreateTopicInput): Promise<SyllabusTopic> {
    try {
      const [row] = await this.db
        .insert(syllabusTopics)
        .values({
          syllabusVersionId: input.syllabusVersionId,
          parentTopicId: input.parentTopicId,
          topicCode: input.topicCode.toUpperCase(),
          title: input.title,
          description: input.description,
          objectives: [...input.objectives],
          recommendedTexts: [...input.recommendedTexts],
          examWeightPercent: input.examWeightPercent,
          sortOrder: input.sortOrder,
          depth: input.depth,
        })
        .returning();
      if (!row) {
        throw new InternalError('Topic insert returned no record.');
      }
      return mapTopicRow(row);
    } catch (error) {
      if (getPgErrorCode(error) === '23505') {
        throw new ConflictError(`Topic code '${input.topicCode}' already exists in this version.`);
      }
      throw new InternalError('Failed to create syllabus topic.', error);
    }
  }

  public async updateTopic(
    topicId: string,
    input: UpdateTopicInput,
  ): Promise<SyllabusTopic | null> {
    try {
      const [row] = await this.db
        .update(syllabusTopics)
        .set({
          ...(input.parentTopicId !== undefined ? { parentTopicId: input.parentTopicId } : {}),
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.objectives !== undefined ? { objectives: [...input.objectives] } : {}),
          ...(input.recommendedTexts !== undefined
            ? { recommendedTexts: [...input.recommendedTexts] }
            : {}),
          ...(input.examWeightPercent !== undefined
            ? { examWeightPercent: input.examWeightPercent }
            : {}),
          ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
          ...(input.depth !== undefined ? { depth: input.depth } : {}),
          updatedAt: new Date(),
        })
        .where(eq(syllabusTopics.id, topicId))
        .returning();
      return row ? mapTopicRow(row) : null;
    } catch (error) {
      throw new InternalError('Failed to update syllabus topic.', error);
    }
  }

  public async deleteTopic(topicId: string): Promise<boolean> {
    try {
      const deleted = await this.db
        .delete(syllabusTopics)
        .where(eq(syllabusTopics.id, topicId))
        .returning({ id: syllabusTopics.id });
      return deleted.length > 0;
    } catch (error) {
      throw new InternalError('Failed to delete syllabus topic.', error);
    }
  }

  public async replaceTopicsBulkAtomically(params: {
    readonly versionId: string;
    readonly rows: readonly ParsedTopicImportRow[];
    readonly mode: 'replace' | 'append';
  }): Promise<readonly SyllabusTopic[]> {
    try {
      return await this.db.transaction(async (tx) => {
        const codeToId = new Map<string, string>();

        if (params.mode === 'replace') {
          await tx
            .delete(syllabusTopics)
            .where(eq(syllabusTopics.syllabusVersionId, params.versionId));
        } else {
          const existing = await tx
            .select({ id: syllabusTopics.id, topicCode: syllabusTopics.topicCode })
            .from(syllabusTopics)
            .where(eq(syllabusTopics.syllabusVersionId, params.versionId));
          for (const row of existing) {
            codeToId.set(row.topicCode, row.id);
          }
        }

        const inserted: SyllabusTopic[] = [];
        for (const row of params.rows) {
          const parentId =
            row.parentTopicCode !== null ? (codeToId.get(row.parentTopicCode) ?? null) : null;
          const [created] = await tx
            .insert(syllabusTopics)
            .values({
              syllabusVersionId: params.versionId,
              parentTopicId: parentId,
              topicCode: row.topicCode,
              title: row.title,
              description: row.description,
              objectives: [...row.objectives],
              recommendedTexts: [...row.recommendedTexts],
              examWeightPercent: row.examWeightPercent,
              sortOrder: row.sortOrder,
              depth: row.depth,
            })
            .returning();
          if (created) {
            codeToId.set(created.topicCode, created.id);
            inserted.push(mapTopicRow(created));
          }
        }

        return inserted;
      });
    } catch (error) {
      if (getPgErrorCode(error) === '23505') {
        throw new ConflictError(
          'Bulk import contains a topicCode that already exists in this draft.',
        );
      }
      throw new InternalError('Bulk topic import failed.', error);
    }
  }

  public async countVersionsByStatus(): Promise<Readonly<Record<SyllabusVersionStatus, number>>> {
    try {
      const rows = await this.db
        .select({
          status: syllabusVersions.status,
          count: sql<number>`count(*)::int`,
        })
        .from(syllabusVersions)
        .groupBy(syllabusVersions.status);

      const counts: Record<SyllabusVersionStatus, number> = {
        [SyllabusVersionStatus.DRAFT]: 0,
        [SyllabusVersionStatus.PUBLISHED]: 0,
        [SyllabusVersionStatus.ARCHIVED]: 0,
      };
      for (const row of rows) {
        counts[row.status as SyllabusVersionStatus] = row.count;
      }
      return counts;
    } catch (error) {
      throw new InternalError('Failed to aggregate syllabus version counts.', error);
    }
  }
}
