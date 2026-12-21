import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

let sequence = 0;
export function record(source: string, counters: unknown) {
  const dir = process.env.RATINGS_COUNTERS;
  if (dir && counters) writeFileSync(join(dir, source + '-' + process.pid + '-' + sequence++ + '.json'), JSON.stringify(counters));
}
