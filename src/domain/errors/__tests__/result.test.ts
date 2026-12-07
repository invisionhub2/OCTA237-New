import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ValidationError,
  err,
  flatMapResult,
  isErr,
  isOk,
  mapResult,
  ok,
  unwrapOr,
  type Result,
} from '../index.ts';

describe('Result utilities', () => {
  it('constructs and narrows Ok results', () => {
    const result: Result<number> = ok(312);
    assert.equal(isOk(result), true);
    assert.equal(isErr(result), false);
    assert.equal(unwrapOr(result, 0), 312);
  });

  it('constructs and narrows Err results', () => {
    const failure = new ValidationError('Out of bounds');
    const result: Result<number> = err(failure);
    assert.equal(isOk(result), false);
    assert.equal(isErr(result), true);
    assert.equal(unwrapOr(result, 0), 0);
  });

  it('maps Ok values and short-circuits Err values', () => {
    const doubled = mapResult(ok(50), (n) => n * 2);
    assert.deepEqual(doubled, ok(100));

    const failure = new ValidationError('Invalid');
    let invoked = false;
    const skipped = mapResult(err(failure), (n: number) => {
      invoked = true;
      return n * 2;
    });
    assert.equal(invoked, false);
    assert.equal(isErr(skipped) && skipped.error, failure);
  });

  it('chains fallible computations via flatMapResult', () => {
    const parseScore = (raw: number): Result<number> =>
      raw >= 0 && raw <= 400 ? ok(raw) : err(new ValidationError('Score must be 0–400'));

    const valid = flatMapResult(ok(285), parseScore);
    assert.deepEqual(valid, ok(285));

    const invalid = flatMapResult(ok(450), parseScore);
    assert.equal(isErr(invalid), true);
  });
});
