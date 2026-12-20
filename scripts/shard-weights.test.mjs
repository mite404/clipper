import { describe, expect, it } from 'vitest';
import { cut, groupsInShardOrder } from './shard-weights.mjs';

describe('shard weights', () => {
  it('groups a file split by another worker hash back into one group, in first-seen order', () => {
    const times = { 'e|a.spec.ts:1|x': 1, 'e|b.spec.ts:1|y': 5, 'e|a.spec.ts:9|z': 2 };
    const lines = ['e|a.spec.ts:1|x\tH1', 'e|b.spec.ts:1|y\tH2', 'e|a.spec.ts:9|z\tH1'];
    const groups = groupsInShardOrder(lines, (key) => times[key]);
    expect(groups.map(({ file, count, time }) => [file, count, time])).toEqual([
      ['a.spec.ts', 2, 3],
      ['b.spec.ts', 1, 5],
    ]);
  });

  it('splits by time, not by test count', () => {
    // Equal counts would give 3:2; four 1s balance against the one 4.
    const groups = [1, 1, 1, 1, 4].map((time) => ({ count: 1, time }));
    expect(cut(groups, 2)).toEqual([4, 1]);
  });
});
