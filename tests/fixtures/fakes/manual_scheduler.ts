import type { Scheduler } from '../../../src/application/ports/system/scheduler';

// A scheduler on a manual clock: delayed work runs only when the test advances time past its delay.
export function manualScheduler() {
  let now = 0;
  let tasks: { due: number; run: () => void; cancelled: boolean }[] = [];
  const scheduler: Scheduler = {
    after(ms, run) {
      const task = { due: now + ms, run, cancelled: false };
      tasks.push(task);
      return () => { task.cancelled = true; };
    },
  };
  function advance(ms: number) {
    now += ms;
    const due = tasks.filter(task => task.due <= now);
    tasks = tasks.filter(task => task.due > now);
    for (const task of due) if (!task.cancelled) task.run();
  }
  return { scheduler, advance, runDue: () => advance(Number.MAX_SAFE_INTEGER / 2) };
}

export async function settle(rounds = 8) {
  for (let i = 0; i < rounds; i++) await new Promise(resolve => setImmediate(resolve));
}
