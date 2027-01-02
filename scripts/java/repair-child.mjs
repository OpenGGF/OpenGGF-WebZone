// Runs only in the sandbox that scripts/mod-repair.mjs makes. Reads one
// upload and writes a repaired copy with a list of what changed.
//
//   node repair-child.mjs <job.json> <upload> <output folder>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repair } from '../../src/lib/mod-repair.ts';
import { sameAuthors } from '../../src/lib/mod-submission.ts';
import { Rejected } from './archive.mjs';
import { inspectSource, matchesListing } from './inspect.mjs';

const [job, upload, out] = process.argv.slice(2);
const { row, api, fixes } = JSON.parse(readFileSync(job, 'utf8'));
const { file, ...report } = await repair(new Blob([readFileSync(upload)]), row, api, fixes);
let bytes = file && Buffer.from(await file.arrayBuffer());
// Don't use up a try on a copy the checker would refuse.
if (bytes && row.kind === 'JAVA') try {
  const { identity, authors } = inspectSource(null, bytes);
  if (!matchesListing({ ...row, ...report.listing }, identity)) throw new Rejected('identity', 'The listing still doesn’t match.');
  if (row.authors && !sameAuthors(authors, row.authors)) throw new Rejected('identity', 'The display name still doesn’t match.');
} catch (error) {
  if (!(error instanceof Rejected)) throw error;
  report.stuck.push(error.message.replace(/\p{C}/gu, '?').slice(0, 300));
  bytes = undefined;
}
if (bytes) writeFileSync(join(out, 'fixed.zip'), bytes);
writeFileSync(join(out, 'report.json'), JSON.stringify(report));
