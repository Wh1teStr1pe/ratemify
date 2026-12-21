import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transportBudget } from '../../../../src/infrastructure/external/cub/transport_budget';

test('physical attempt budget matches the integer debt model for bursts, idle time and refill boundaries', () => {
  const descriptor = Object.getOwnPropertyDescriptor(performance, 'now');
  let now = 0, debt = 0, seed = 123;
  Object.defineProperty(performance, 'now', { value: () => now, configurable: true });
  try {
    const take = transportBudget();
    const boundaries = [...Array<number>(14).fill(0), 19, 1, 2000];
    for (let index = 0; index < 10000; index++) {
      const elapsed = boundaries[index] ?? ((seed = (seed * 16807) % 2147483647) % 31);
      now += elapsed;
      debt = Math.max(0, debt - elapsed);
      const wait = Math.max(0, debt - 220);
      if (!wait) debt += 20;
      assert.equal(take(), wait, 'mismatch at step ' + index);
    }
  } finally {
    if (descriptor) Object.defineProperty(performance, 'now', descriptor);
    else Reflect.deleteProperty(performance, 'now');
  }
});
