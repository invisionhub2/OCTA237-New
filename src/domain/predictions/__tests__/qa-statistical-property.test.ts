import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TopicHistoricalMetric } from '../../analytics/entities.ts';
import { createSeededRng, selectDeterministicQuestions } from '../../cbt/selection.ts';
import {
  BayesianKnowledgeTracingStrategy,
  ConfidenceAdjustedWeightedStrategy,
  rankTopicRecommendations,
} from '../../mastery/strategies.ts';
import { renderNotificationTemplate } from '../../notifications/templates.ts';
import {
  QuestionDifficulty,
  QuestionVersionStatus,
  type QuestionWithActiveVersion,
} from '../../questions/entities.ts';
import {
  CalibratedLogisticEnsembleStrategy,
  RecencyWeightedTrendStrategy,
  RollingFrequencyBaselineStrategy,
  engineerTopicFeatures,
  normalizeTopicFeatures,
  runRollingOriginBacktest,
} from '../strategies.ts';

function buildMetric(
  topicId: string,
  topicCode: string,
  series: readonly { readonly year: number; readonly share: number; readonly count: number }[],
): TopicHistoricalMetric {
  return {
    id: `metric-${topicId}`,
    datasetId: 'ds-1',
    subjectId: 'sub-1',
    topicId,
    topicCode,
    topicTitle: `Topic ${topicCode}`,
    observedYearsCount: series.length,
    missingYearsCount: 0,
    totalQuestionCount: series.reduce((sum, s) => sum + s.count, 0),
    meanQuestionsPerObservedYear:
      series.reduce((sum, s) => sum + s.count, 0) / Math.max(1, series.length),
    stdDevQuestions: 0,
    shareOfTotalPercent: series.reduce((sum, s) => sum + s.share, 0) / Math.max(1, series.length),
    linearTrendSlope: 0,
    easySharePercent: 30,
    mediumSharePercent: 50,
    hardSharePercent: 20,
    lastAppearedYear: series[series.length - 1]?.year ?? null,
    yearlySeries: series.map((item) => ({
      year: item.year,
      status: 'OBSERVED' as const,
      questionCount: item.count,
      avgDifficultyScore: 2,
      shareOfPaperPercent: item.share,
    })),
  };
}

describe('Phase 16 — Statistical Reference & Property-Based Verification', () => {
  it('matches independently hand-calculated OLS slope, exponential recency mean, and anti-leakage cutoff', () => {
    // Hand calculation for years [2021, 2022, 2023] with shares [0.10, 0.20, 0.30] and 2024=0.99 excluded by cutoff=2023:
    // meanX = 2022, meanY = 0.20
    // dx = [-1, 0, +1], dy = [-0.10, 0, +0.10] -> sum(dx*dy) = 0.20, sum(dx^2) = 2 -> OLS slope = +0.10/yr
    // recency weights at cutoff=2023 (lambda=0.25): w2021=e^-0.5, w2022=e^-0.25, w2023=1
    const metric = buildMetric('t-alg', 'ALG-01', [
      { year: 2021, share: 10, count: 4 },
      { year: 2022, share: 20, count: 8 },
      { year: 2023, share: 30, count: 12 },
      { year: 2024, share: 99, count: 40 }, // future year: MUST be ignored when cutoffYear = 2023
    ]);

    const vectors = engineerTopicFeatures({
      metrics: [metric],
      syllabusWeightByTopicId: new Map([['t-alg', 25]]),
      cutoffYear: 2023,
    });

    const vec = vectors[0]!;
    assert.equal(vec.observedYears, 3);
    assert.ok(Math.abs(vec.meanAnnualShare - 0.2) < 1e-9);
    assert.ok(Math.abs(vec.trendSlope - 0.1) < 1e-9);

    const w2021 = Math.exp(-0.5);
    const w2022 = Math.exp(-0.25);
    const w2023 = 1;
    const expectedRecency = (w2021 * 0.1 + w2022 * 0.2 + w2023 * 0.3) / (w2021 + w2022 + w2023);
    assert.ok(Math.abs(vec.recencyWeightedShare - expectedRecency) < 1e-9);
  });

  it('matches hand-calculated Beta(2,2) shrinkage and 90% Wilson score confidence bounds', () => {
    const strategy = new ConfidenceAdjustedWeightedStrategy();
    // n = 10 attempts, k = 8 correct:
    // posteriorMean = (8 + 2) / (10 + 4) = 10 / 14 = 0.714285... -> rounded 0.714
    // Wilson 90% (z = 1.645): p=0.8, denom = 1 + 2.706025/10 = 1.2706025
    // center = (0.8 + 0.13530125)/1.2706025 = 0.736108..., radius = (1.645 * sqrt(0.016 + 0.0067650625))/1.2706025 = 0.195224...
    // lower ~ 0.541, upper ~ 0.931
    const result = strategy.compute({ attemptsCount: 10, correctCount: 8 });
    assert.equal(result.rawAccuracy, 0.8);
    assert.equal(result.masteryScore, 0.714);
    assert.ok(Math.abs(result.confidenceLower - 0.541) <= 0.002);
    assert.ok(Math.abs(result.confidenceUpper - 0.931) <= 0.002);
    assert.equal(result.confidenceLevel, 'MODERATE');
  });

  it('matches step-by-step Bayesian Knowledge Tracing update calculations', () => {
    const bkt = new BayesianKnowledgeTracingStrategy();
    // Single correct observation:
    // pInit=0.25, pSlip=0.12, pGuess=0.25, pTransit=0.14
    // posterior = (0.25 * 0.88) / (0.25 * 0.88 + 0.75 * 0.25) = 0.22 / 0.4075 = 0.539877...
    // pKnown = 0.539877 + (1 - 0.539877) * 0.14 = 0.604294 -> 0.604
    const out = bkt.compute({ attemptsCount: 1, correctCount: 1, recentCorrectSequence: [true] });
    assert.equal(out.masteryScore, 0.604);
    assert.equal(out.confidenceLevel, 'INSUFFICIENT_DATA');
  });

  it('property test: normalization, probability calibration, and backtest bounds hold over 60 seeded cases', () => {
    const rng = createSeededRng('phase16-property-seed-2026');
    const strategies = [
      new RollingFrequencyBaselineStrategy(),
      new RecencyWeightedTrendStrategy(),
      new CalibratedLogisticEnsembleStrategy(),
    ];

    for (let trial = 0; trial < 60; trial += 1) {
      const metrics: TopicHistoricalMetric[] = [];
      const weights = new Map<string, number>();

      for (let t = 0; t < 4; t += 1) {
        const topicId = `topic-${trial}-${t}`;
        weights.set(topicId, Math.round(10 + rng() * 35));
        const series = [2019, 2020, 2021, 2022, 2023, 2024].map((year) => ({
          year,
          share: Math.round(rng() * 35 * 10) / 10,
          count: Math.floor(rng() * 14),
        }));
        metrics.push(buildMetric(topicId, `CODE-${t}`, series));
      }

      const raw = engineerTopicFeatures({
        metrics,
        syllabusWeightByTopicId: weights,
        cutoffYear: 2024,
      });
      const normalized = normalizeTopicFeatures(raw);

      for (const n of normalized) {
        assert.ok(n.normSyllabusWeight >= 0 && n.normSyllabusWeight <= 1);
        assert.ok(n.normMeanAnnualShare >= 0 && n.normMeanAnnualShare <= 1);
        assert.ok(n.normRecencyShare >= 0 && n.normRecencyShare <= 1);
        assert.ok(n.normTrendSlope >= 0 && n.normTrendSlope <= 1);
        assert.ok(n.normRecencyGap >= 0 && n.normRecencyGap <= 1);
      }

      for (const strategy of strategies) {
        const scored = strategy.scoreAndCalibrate(normalized);
        assert.equal(scored.length, 4);
        for (const s of scored) {
          assert.ok(s.calibratedProbability > 0 && s.calibratedProbability < 1);
          assert.ok(s.expectedQuestionSharePercent >= 0 && s.expectedQuestionSharePercent <= 100);
        }
      }

      const backtest = runRollingOriginBacktest({
        metrics,
        syllabusWeightByTopicId: weights,
        strategy: strategies[trial % strategies.length]!,
        minTrainYears: 3,
      });
      assert.equal(backtest.evaluationStatus, 'EVALUATED');
      assert.ok(
        backtest.brierScore !== null && backtest.brierScore >= 0 && backtest.brierScore <= 1,
      );
      assert.ok(
        backtest.top3HitRate !== null && backtest.top3HitRate >= 0 && backtest.top3HitRate <= 1,
      );
    }
  });

  it('property test: Wilson uncertainty shrinks as evidence increases and recommendations prioritize deficit', () => {
    const strategy = new ConfidenceAdjustedWeightedStrategy();
    const lowN = strategy.compute({ attemptsCount: 4, correctCount: 2 });
    const midN = strategy.compute({ attemptsCount: 20, correctCount: 10 });
    const highN = strategy.compute({ attemptsCount: 100, correctCount: 50 });

    assert.ok(lowN.uncertaintyWidth > midN.uncertaintyWidth);
    assert.ok(midN.uncertaintyWidth > highN.uncertaintyWidth);

    const ranked = rankTopicRecommendations({
      items: [
        {
          topicId: 'strong-low-prob',
          topicCode: 'T1',
          topicTitle: 'Mastered Minor Topic',
          studentMasteryScore: 0.92,
          studentUncertaintyWidth: 0.12,
          confidenceLevel: 'ESTABLISHED',
          attemptsCount: 30,
          historicalExamProbability: 0.2,
          syllabusWeightPercent: 10,
        },
        {
          topicId: 'weak-high-prob',
          topicCode: 'T2',
          topicTitle: 'Weak Core Topic',
          studentMasteryScore: 0.25,
          studentUncertaintyWidth: 0.45,
          confidenceLevel: 'LOW',
          attemptsCount: 6,
          historicalExamProbability: 0.88,
          syllabusWeightPercent: 35,
        },
      ],
    });
    assert.equal(ranked[0]?.topicId, 'weak-high-prob');
  });

  it('property test: deterministic question selection is permutation-invariant and never selects drafts', () => {
    const candidates: QuestionWithActiveVersion[] = Array.from({ length: 12 }, (_, idx) => {
      const isDraft = idx >= 10;
      const versionId = `ver-${idx}`;
      return {
        question: {
          id: `q-${idx}`,
          questionCode: `MTH-2024-${String(idx).padStart(3, '0')}`,
          subjectId: 'sub-math',
          syllabusVersionId: 'sv-1',
          topicId: 'topic-1',
          examYear: 2024,
          paperType: 'UTME',
          difficulty: QuestionDifficulty.MEDIUM,
          sourceProvenance: 'JAMB Past Paper',
          isActive: true,
          lockVersion: 1,
          createdBy: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        subjectCode: 'MTH',
        subjectName: 'Mathematics',
        topicCode: 'T-01',
        topicTitle: 'Algebra',
        activeVersion: {
          id: versionId,
          questionId: `q-${idx}`,
          versionNumber: 1,
          versionLabel: 'v1.0',
          status: isDraft ? QuestionVersionStatus.DRAFT : QuestionVersionStatus.PUBLISHED,
          sourceBlocks: [{ id: 's1', type: 'text', text: `Stem ${idx}` }],
          stemBlocks: [{ id: 'b1', type: 'text', text: `Stem ${idx}` }],
          options: [
            { key: 'A', blocks: [{ id: 'o1', type: 'text', text: '1' }] },
            { key: 'B', blocks: [{ id: 'o2', type: 'text', text: '2' }] },
          ],
          correctOption: 'A',
          explanationBlocks: [],
          searchableText: `Stem ${idx}`,
          checksum: `chk-${idx}`,
          publishedAt: isDraft ? null : '2026-01-01T00:00:00.000Z',
          publishedBy: null,
          lockVersion: 1,
          createdBy: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        versionCount: 1,
        hasDraft: isDraft,
        draftVersionId: isDraft ? versionId : null,
        publishedVersionId: isDraft ? null : versionId,
      };
    });

    const baseline = selectDeterministicQuestions({
      candidates,
      count: 6,
      seedKey: 'utme-repro-seed-1',
    });
    const reversed = selectDeterministicQuestions({
      candidates: [...candidates].reverse(),
      count: 6,
      seedKey: 'utme-repro-seed-1',
    });

    assert.equal(baseline.length, 6);
    assert.deepEqual(
      baseline.map((q) => q.question.id),
      reversed.map((q) => q.question.id),
    );
    assert.ok(baseline.every((q) => q.activeVersion.status === 'published'));
  });

  it('sanitizes HTML payloads inside rendered notification templates', () => {
    const rendered = renderNotificationTemplate({
      key: 'welcome_registered',
      fullName: '<script>alert("xss")</script> & "Ada"',
    });

    assert.equal(rendered.bodyHtml.includes('<script>'), false);
    assert.equal(
      rendered.bodyHtml.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'),
      true,
    );
  });
});
