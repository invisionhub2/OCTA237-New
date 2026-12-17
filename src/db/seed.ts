import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { eq } from 'drizzle-orm';
import { computeSyllabusChecksum } from '../domain/curriculum/syllabus-tree.ts';
import { extractSearchableText } from '../domain/questions/content-blocks.ts';
import { computeQuestionChecksum } from '../domain/questions/question-version.service.ts';
import { createDrizzleDb, getDatabasePool, type AppDatabase } from './index.ts';
import {
  questions,
  questionVersions,
  subjects,
  syllabusTopics,
  syllabusVersions,
} from './schema.ts';
import { INITIAL_JAMB_QUESTIONS, INITIAL_JAMB_SUBJECTS } from './seed-data.ts';

export async function runSeed(providedDb?: AppDatabase): Promise<void> {
  const db = providedDb ?? createDrizzleDb();

  const subjectByCode = new Map<string, { id: string; publishedVersionId: string | null }>();
  const topicIdByCode = new Map<string, string>();

  for (const subjectDef of INITIAL_JAMB_SUBJECTS) {
    const existing = await db
      .select()
      .from(subjects)
      .where(eq(subjects.code, subjectDef.code))
      .limit(1);

    if (existing.length > 0) {
      const subjectRow = existing[0]!;
      const [publishedVer] = await db
        .select()
        .from(syllabusVersions)
        .where(eq(syllabusVersions.subjectId, subjectRow.id))
        .limit(1);
      subjectByCode.set(subjectDef.code, {
        id: subjectRow.id,
        publishedVersionId: publishedVer?.id ?? null,
      });
      if (publishedVer) {
        const topicsRows = await db
          .select()
          .from(syllabusTopics)
          .where(eq(syllabusTopics.syllabusVersionId, publishedVer.id));
        for (const t of topicsRows) {
          topicIdByCode.set(t.topicCode, t.id);
        }
      }
      continue;
    }

    await db.transaction(async (tx) => {
      const [insertedSubject] = await tx
        .insert(subjects)
        .values({
          code: subjectDef.code,
          name: subjectDef.name,
          category: subjectDef.category,
          description: subjectDef.description,
          isActive: true,
        })
        .returning();

      if (!insertedSubject) {
        return;
      }

      const [insertedVersion] = await tx
        .insert(syllabusVersions)
        .values({
          subjectId: insertedSubject.id,
          versionNumber: 1,
          versionLabel: subjectDef.versionLabel,
          effectiveYear: subjectDef.effectiveYear,
          status: 'published',
          changeSummary: subjectDef.changeSummary,
          publishedAt: new Date(),
        })
        .returning();

      if (!insertedVersion) {
        return;
      }

      subjectByCode.set(subjectDef.code, {
        id: insertedSubject.id,
        publishedVersionId: insertedVersion.id,
      });

      const codeToId = new Map<string, string>();
      const codeToDepth = new Map<string, number>();
      const createdTopics = [];

      for (const topicDef of subjectDef.topics) {
        const parentId =
          topicDef.parentTopicCode !== null
            ? (codeToId.get(topicDef.parentTopicCode) ?? null)
            : null;
        const depth =
          topicDef.parentTopicCode !== null
            ? (codeToDepth.get(topicDef.parentTopicCode) ?? 0) + 1
            : 0;

        const [insertedTopic] = await tx
          .insert(syllabusTopics)
          .values({
            syllabusVersionId: insertedVersion.id,
            parentTopicId: parentId,
            topicCode: topicDef.topicCode,
            title: topicDef.title,
            description: topicDef.description,
            objectives: [...topicDef.objectives],
            recommendedTexts: [...topicDef.recommendedTexts],
            examWeightPercent: topicDef.examWeightPercent,
            sortOrder: topicDef.sortOrder,
            depth,
          })
          .returning();

        if (insertedTopic) {
          codeToId.set(topicDef.topicCode, insertedTopic.id);
          topicIdByCode.set(topicDef.topicCode, insertedTopic.id);
          codeToDepth.set(topicDef.topicCode, depth);
          createdTopics.push({
            id: insertedTopic.id,
            syllabusVersionId: insertedTopic.syllabusVersionId,
            parentTopicId: insertedTopic.parentTopicId,
            topicCode: insertedTopic.topicCode,
            title: insertedTopic.title,
            description: insertedTopic.description,
            objectives: insertedTopic.objectives,
            recommendedTexts: insertedTopic.recommendedTexts,
            examWeightPercent: insertedTopic.examWeightPercent,
            sortOrder: insertedTopic.sortOrder,
            depth: insertedTopic.depth,
            createdAt: insertedTopic.createdAt.toISOString(),
            updatedAt: insertedTopic.updatedAt.toISOString(),
          });
        }
      }

      const checksum = computeSyllabusChecksum(createdTopics);
      await tx
        .update(syllabusVersions)
        .set({ checksum })
        .where(eq(syllabusVersions.id, insertedVersion.id));
    });
  }

  for (const qDef of INITIAL_JAMB_QUESTIONS) {
    const existingQ = await db
      .select({ id: questions.id })
      .from(questions)
      .where(eq(questions.questionCode, qDef.questionCode))
      .limit(1);

    if (existingQ.length > 0) {
      continue;
    }

    const subjectInfo = subjectByCode.get(qDef.subjectCode);
    if (!subjectInfo) {
      continue;
    }

    await db.transaction(async (tx) => {
      const [insertedQuestion] = await tx
        .insert(questions)
        .values({
          questionCode: qDef.questionCode,
          subjectId: subjectInfo.id,
          syllabusVersionId: subjectInfo.publishedVersionId,
          topicId: topicIdByCode.get(qDef.topicCode) ?? null,
          examYear: qDef.examYear,
          paperType: qDef.paperType,
          difficulty: qDef.difficulty,
          sourceProvenance: qDef.sourceProvenance,
          isActive: true,
        })
        .returning();

      if (!insertedQuestion) {
        return;
      }

      const searchableText = extractSearchableText([
        ...qDef.stemBlocks,
        ...qDef.options.flatMap((o) => o.blocks),
        ...qDef.explanationBlocks,
      ]);

      const checksum = computeQuestionChecksum({
        sourceBlocks: qDef.sourceBlocks,
        stemBlocks: qDef.stemBlocks,
        options: qDef.options,
        correctOption: qDef.correctOption,
        explanationBlocks: qDef.explanationBlocks,
      });

      await tx.insert(questionVersions).values({
        questionId: insertedQuestion.id,
        versionNumber: 1,
        versionLabel: qDef.versionLabel,
        status: 'published',
        sourceBlocks: [...qDef.sourceBlocks],
        stemBlocks: [...qDef.stemBlocks],
        options: [...qDef.options],
        correctOption: qDef.correctOption,
        explanationBlocks: [...qDef.explanationBlocks],
        searchableText,
        checksum,
        publishedAt: new Date(),
      });
    });
  }

  const { DEFAULT_PLAN_DEFINITIONS } = await import('../domain/billing/entitlements.ts');
  const { examConfigs, subscriptionPlans } = await import('./schema.ts');

  for (const planDef of DEFAULT_PLAN_DEFINITIONS) {
    const existingPlan = await db
      .select({ id: subscriptionPlans.id })
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.code, planDef.code))
      .limit(1);
    if (existingPlan.length === 0) {
      await db.insert(subscriptionPlans).values({ ...planDef });
    }
  }

  for (const subjectDef of INITIAL_JAMB_SUBJECTS) {
    const subjectInfo = subjectByCode.get(subjectDef.code);
    if (!subjectInfo) {
      continue;
    }
    const seededQuestionCount = INITIAL_JAMB_QUESTIONS.filter(
      (q) => q.subjectCode === subjectDef.code,
    ).length;
    const slug = `${subjectDef.code.toLowerCase()}-utme-mock-1`;
    const existingCfg = await db
      .select({ id: examConfigs.id })
      .from(examConfigs)
      .where(eq(examConfigs.slug, slug))
      .limit(1);
    if (existingCfg.length === 0) {
      await db.insert(examConfigs).values({
        slug,
        title: `${subjectDef.name} UTME Timed Simulation`,
        subjectId: subjectInfo.id,
        mode: 'timed_mock',
        durationSeconds: 1800,
        questionCount: Math.max(1, Math.min(10, seededQuestionCount)),
        passMarkPercent: 50,
        topicFilterIds: [],
        isDeterministicSeeded: true,
        isActive: true,
      });
    }
  }

  if (!providedDb) {
    await getDatabasePool().end();
  }
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  (import.meta.url === pathToFileURL(process.argv[1]).href ||
    process.argv[1].endsWith('src/db/seed.ts'));

if (isDirectExecution) {
  runSeed()
    .then(() => {
      // eslint-disable-next-line no-console -- CLI seed feedback
      console.info(
        'JAMB curriculum, question bank, CBT configs, and subscription plans seed completed.',
      );
    })
    .catch((error: unknown) => {
      console.error('Seed failed:', error);
      process.exit(1);
    });
}
