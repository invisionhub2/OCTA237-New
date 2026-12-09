import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getSyllabusImportStrategy } from '../import-strategies.ts';

describe('Syllabus import strategies', () => {
  it('parses JSON topics and orders parents before children', () => {
    const strategy = getSyllabusImportStrategy('json');
    const result = strategy.parse(
      JSON.stringify([
        {
          topicCode: 'BIO-1.1',
          parentTopicCode: 'BIO-1',
          title: 'Cell Structure',
          examWeightPercent: 15,
          sortOrder: 1,
        },
        {
          topicCode: 'BIO-1',
          parentTopicCode: null,
          title: 'Living Cells',
          examWeightPercent: 0,
          sortOrder: 1,
        },
      ]),
    );
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.value[0]?.topicCode, 'BIO-1');
      assert.equal(result.value[0]?.depth, 0);
      assert.equal(result.value[1]?.topicCode, 'BIO-1.1');
      assert.equal(result.value[1]?.depth, 1);
    }
  });

  it('parses CSV topics including pipe-delimited objectives', () => {
    const strategy = getSyllabusImportStrategy('csv');
    const csv = [
      'topicCode,parentTopicCode,title,description,objectives,examWeightPercent,sortOrder',
      'ECO-1,,Microeconomics,Price theory,Define elasticity|Analyze equilibrium,30,1',
    ].join('\n');
    const result = strategy.parse(csv);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.deepEqual(result.value[0]?.objectives, ['Define elasticity', 'Analyze equilibrium']);
      assert.equal(result.value[0]?.examWeightPercent, 30);
    }
  });

  it('rejects circular parent references and weights exceeding 100%', () => {
    const strategy = getSyllabusImportStrategy('json');
    const cyclic = strategy.parse(
      JSON.stringify([
        { topicCode: 'A', parentTopicCode: 'B', title: 'Node A', examWeightPercent: 10 },
        { topicCode: 'B', parentTopicCode: 'A', title: 'Node B', examWeightPercent: 10 },
      ]),
    );
    assert.equal(cyclic.ok, false);

    const overweight = strategy.parse(
      JSON.stringify([
        { topicCode: 'A', parentTopicCode: null, title: 'Part A', examWeightPercent: 70 },
        { topicCode: 'B', parentTopicCode: null, title: 'Part B', examWeightPercent: 40 },
      ]),
    );
    assert.equal(overweight.ok, false);
  });
});
