import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TopicHistoricalMetric } from '../../analytics/entities.ts';
import {
  evaluateServerEntitlements,
  DEFAULT_PLAN_DEFINITIONS,
} from '../../billing/entitlements.ts';
import { assertSubscriptionTransition, SubscriptionStatus } from '../../billing/state-machine.ts';
import { selectDeterministicQuestions } from '../../cbt/selection.ts';
import { assertExamTransition, ExamSessionStatus } from '../../cbt/state-machine.ts';
import { ConflictError } from '../../errors/app-error.ts';
import {
  BayesianKnowledgeTracingStrategy,
  ConfidenceAdjustedWeightedStrategy,
  rankTopicRecommendations,
} from '../../mastery/strategies.ts';
import {
  QuestionDifficulty,
  QuestionVersionStatus,
  type QuestionWithActiveVersion,
} from '../../questions/entities.ts';
import { evaluateVersionConflict } from '../../sync/conflict.ts';
import {
  engineerTopicFeatures,
  getPredictionStrategy,
  normalizeTopicFeatures,
  runRollingOriginBacktest,
} from '../strategies.ts';

function makeQuestion(idx: number, topicId: string): QuestionWithActiveVersion {
  const id = `q-${idx}`;
  return {
    question: {
      id,
      subjectId: 'sub-math',
      syllabusVersionId: 'sv-1',
      topicId,
      questionCode: `MTH-${String(idx).padStart(3, '0')}`,
      examYear: 2022,
      paperType: 'UTME',
      difficulty: QuestionDifficulty.MEDIUM,
      sourceProvenance: 'UTME 2022',
      isActive: true,
      lockVersion: 1,
      createdBy: 'u-1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    subjectCode: 'MTH',
    subjectName: 'Mathematics',
    topicCode: topicId.toUpperCase(),
    topicTitle: `Topic ${topicId}`,
    versionCount: 1,
    hasDraft: false,
    draftVersionId: null,
    publishedVersionId: `qv-${idx}`,
    activeVersion: {
      id: `qv-${idx}`,
      questionId: id,
      versionNumber: 1,
      versionLabel: 'v1',
      status: QuestionVersionStatus.PUBLISHED,
      sourceBlocks: [{ id: `src-${idx}`, type: 'text', text: `Sample question ${idx}` }],
      stemBlocks: [{ id: `stem-${idx}`, type: 'text', text: `Sample question ${idx}` }],
      options: [
        { key: 'A', blocks: [{ id: `opt-a-${idx}`, type: 'text', text: 'Opt A' }] },
        { key: 'B', blocks: [{ id: `opt-b-${idx}`, type: 'text', text: 'Opt B' }] },
        { key: 'C', blocks: [{ id: `opt-c-${idx}`, type: 'text', text: 'Opt C' }] },
        { key: 'D', blocks: [{ id: `opt-d-${idx}`, type: 'text', text: 'Opt D' }] },
      ],
      correctOption: 'B',
      explanationBlocks: [{ id: `exp-${idx}`, type: 'text', text: 'B is right.' }],
      searchableText: `Sample question ${idx}`,
      checksum: `chk-${idx}`,
      publishedBy: 'u-2',
      lockVersion: 1,
      createdBy: 'u-1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      publishedAt: '2026-01-01T00:00:00Z',
    },
  };
}

function makeMetric(topicId: string, countsByYear: Record<number, number>): TopicHistoricalMetric {
  const years = [2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];
  let totalQuestions = 0;
  const yearlySeries = years.map((year) => {
    if (year === 2020) {
      return {
        year,
        status: 'MISSING_EXPLICIT' as const,
        questionCount: 0,
        shareOfPaperPercent: null,
        avgDifficultyScore: null,
      };
    }
    const qCount = countsByYear[year] ?? 0;
    totalQuestions += qCount;
    return {
      year,
      status: 'OBSERVED' as const,
      questionCount: qCount,
      shareOfPaperPercent: (qCount / 20) * 100,
      avgDifficultyScore: 2,
    };
  });

  const appearedYears = yearlySeries.filter((y) => y.status === 'OBSERVED' && y.questionCount > 0);
  return {
    id: `metric-${topicId}`,
    datasetId: 'ds-1',
    subjectId: 'sub-math',
    topicId,
    topicCode: topicId.toUpperCase(),
    topicTitle: `Topic ${topicId}`,
    observedYearsCount: 10,
    missingYearsCount: 1,
    totalQuestionCount: totalQuestions,
    meanQuestionsPerObservedYear: totalQuestions / 10,
    stdDevQuestions: 1.5,
    shareOfTotalPercent: (totalQuestions / 200) * 100,
    linearTrendSlope: 0.01,
    easySharePercent: 30,
    mediumSharePercent: 50,
    hardSharePercent: 20,
    lastAppearedYear:
      appearedYears.length > 0 ? appearedYears[appearedYears.length - 1]!.year : null,
    yearlySeries,
  };
}

describe('Phases 9-14 Domain Rules & Statistical Algorithms', () => {
  it('enforces CBT exam state machine and deterministic seeded question selection', () => {
    assertExamTransition('sess-1', ExamSessionStatus.CREATED, ExamSessionStatus.IN_PROGRESS);
    assertExamTransition('sess-1', ExamSessionStatus.IN_PROGRESS, ExamSessionStatus.SUBMITTED);
    assertExamTransition('sess-1', ExamSessionStatus.SUBMITTED, ExamSessionStatus.GRADED);

    assert.throws(
      () => assertExamTransition('sess-1', ExamSessionStatus.GRADED, ExamSessionStatus.IN_PROGRESS),
      (err: unknown) => err instanceof ConflictError,
    );

    const pool = Array.from({ length: 12 }, (_, idx) => makeQuestion(idx + 1, `t-${idx % 3}`));
    const runA = selectDeterministicQuestions({
      candidates: pool,
      count: 6,
      seedKey: 'seed-utme-2026-student-1',
    });
    const runB = selectDeterministicQuestions({
      candidates: pool,
      count: 6,
      seedKey: 'seed-utme-2026-student-1',
    });
    const runOtherSeed = selectDeterministicQuestions({
      candidates: pool,
      count: 6,
      seedKey: 'seed-utme-2026-student-999',
    });

    assert.deepEqual(
      runA.map((q) => q.question.questionCode),
      runB.map((q) => q.question.questionCode),
    );
    assert.notDeepEqual(
      runA.map((q) => q.question.questionCode),
      runOtherSeed.map((q) => q.question.questionCode),
    );
  });

  it('prevents future-data leakage, normalizes features in [0,1], and runs calibrated rolling-origin backtesting', () => {
    const metrics = [
      makeMetric('t-alg', {
        2015: 6,
        2016: 7,
        2017: 6,
        2018: 8,
        2019: 9,
        2021: 10,
        2022: 10,
        2023: 11,
        2024: 12,
        2025: 13,
      }),
      makeMetric('t-geo', {
        2015: 5,
        2016: 5,
        2017: 4,
        2018: 4,
        2019: 3,
        2021: 3,
        2022: 2,
        2023: 2,
        2024: 2,
        2025: 1,
      }),
      makeMetric('t-rare', {
        2015: 1,
        2016: 0,
        2017: 0,
        2018: 1,
        2019: 0,
        2021: 0,
        2022: 0,
        2023: 1,
        2024: 8,
        2025: 9,
      }),
    ];
    const weights = new Map([
      ['t-alg', 35],
      ['t-geo', 25],
      ['t-rare', 15],
    ]);

    // Anti-leakage check: cutoff at 2022 must ignore the 2024-2025 surge in 't-rare'
    const features2022 = engineerTopicFeatures({
      metrics,
      syllabusWeightByTopicId: weights,
      cutoffYear: 2022,
    });
    const rare2022 = features2022.find((f) => f.topicId === 't-rare')!;
    const rare2025 = engineerTopicFeatures({
      metrics,
      syllabusWeightByTopicId: weights,
      cutoffYear: 2025,
    }).find((f) => f.topicId === 't-rare')!;
    assert.ok(rare2025.recencyWeightedShare > rare2022.recencyWeightedShare * 2);

    const normalized = normalizeTopicFeatures(features2022);
    for (const vec of normalized) {
      assert.ok(vec.normSyllabusWeight >= 0 && vec.normSyllabusWeight <= 1);
      assert.ok(vec.normMeanAnnualShare >= 0 && vec.normMeanAnnualShare <= 1);
      assert.ok(vec.normRecencyShare >= 0 && vec.normRecencyShare <= 1);
      assert.ok(vec.normTrendSlope >= 0 && vec.normTrendSlope <= 1);
      assert.ok(vec.normRecencyGap >= 0 && vec.normRecencyGap <= 1);
    }

    const strategy = getPredictionStrategy('calibrated_logistic_ensemble');
    const scored = strategy.scoreAndCalibrate(normalized);
    for (const pred of scored) {
      assert.ok(pred.calibratedProbability > 0 && pred.calibratedProbability < 1);
    }

    const backtest = runRollingOriginBacktest({
      metrics,
      syllabusWeightByTopicId: weights,
      strategy,
    });
    assert.equal(backtest.evaluationStatus, 'EVALUATED');
    assert.ok(backtest.foldsEvaluated >= 2);
    assert.ok(backtest.brierScore !== null && backtest.brierScore >= 0 && backtest.brierScore <= 1);
    assert.ok(backtest.logLoss !== null && backtest.logLoss > 0);
    assert.equal(backtest.calibrationCurve.length, 3);
  });

  it('shrinks small-sample mastery estimates with Wilson uncertainty and ranks separated features', () => {
    const weighted = new ConfidenceAdjustedWeightedStrategy();
    const bkt = new BayesianKnowledgeTracingStrategy();

    // 1/1 = 100% raw accuracy must NEVER claim certainty (masteryScore < 0.75 and INSUFFICIENT_DATA)
    const smallSample = weighted.compute({ attemptsCount: 1, correctCount: 1 });
    assert.equal(smallSample.rawAccuracy, 1);
    assert.ok(smallSample.masteryScore < 0.75);
    assert.equal(smallSample.confidenceLevel, 'INSUFFICIENT_DATA');
    assert.ok(smallSample.uncertaintyWidth > 0.5);

    const established = weighted.compute({ attemptsCount: 25, correctCount: 22 });
    assert.equal(established.confidenceLevel, 'ESTABLISHED');
    assert.ok(established.uncertaintyWidth < smallSample.uncertaintyWidth);

    const bktOut = bkt.compute({
      attemptsCount: 5,
      correctCount: 4,
      recentCorrectSequence: [false, true, true, true, true],
    });
    assert.ok(bktOut.masteryScore > 0.5 && bktOut.masteryScore < 1);

    const ranked = rankTopicRecommendations({
      items: [
        {
          topicId: 't-high-prob-weak',
          topicCode: 'MTH-1',
          topicTitle: 'Quadratic Equations',
          studentMasteryScore: 0.25,
          studentUncertaintyWidth: 0.4,
          confidenceLevel: 'LOW',
          attemptsCount: 4,
          historicalExamProbability: 0.85,
          syllabusWeightPercent: 30,
        },
        {
          topicId: 't-strong-low-prob',
          topicCode: 'MTH-2',
          topicTitle: 'Binary Bases',
          studentMasteryScore: 0.9,
          studentUncertaintyWidth: 0.12,
          confidenceLevel: 'ESTABLISHED',
          attemptsCount: 24,
          historicalExamProbability: 0.2,
          syllabusWeightPercent: 10,
        },
      ],
    });
    assert.equal(ranked[0]?.topicId, 't-high-prob-weak');
  });

  it('validates subscription state transitions, server entitlements, and offline version conflict checks', () => {
    assertSubscriptionTransition('sub-1', SubscriptionStatus.PENDING, SubscriptionStatus.ACTIVE);
    assertSubscriptionTransition('sub-1', SubscriptionStatus.ACTIVE, SubscriptionStatus.CANCELLED);
    assert.throws(
      () =>
        assertSubscriptionTransition(
          'sub-1',
          SubscriptionStatus.PENDING,
          SubscriptionStatus.PAST_DUE,
        ),
      (err: unknown) => err instanceof ConflictError,
    );

    const plans = new Map(
      DEFAULT_PLAN_DEFINITIONS.map((p, idx) => [p.code, { ...p, id: `plan-${idx}` }]),
    );
    const freeEnt = evaluateServerEntitlements({
      userId: 'u-1',
      subscription: null,
      planByCode: plans,
      signToken: (p) => `sig:${p.length}`,
    });
    assert.equal(freeEnt.planCode, 'free');
    assert.equal(freeEnt.maxOfflinePacks, 1);
    assert.equal(freeEnt.dailyCbtSessionLimit, 5);

    assert.equal(
      evaluateVersionConflict({
        baseVersion: 1,
        currentServerVersion: 2,
        isImmutableOnServer: false,
      }).hasConflict,
      true,
    );
    assert.equal(
      evaluateVersionConflict({
        baseVersion: 2,
        currentServerVersion: 2,
        isImmutableOnServer: true,
      }).hasConflict,
      true,
    );
    assert.equal(
      evaluateVersionConflict({
        baseVersion: 2,
        currentServerVersion: 2,
        isImmutableOnServer: false,
      }).hasConflict,
      false,
    );
  });
});
