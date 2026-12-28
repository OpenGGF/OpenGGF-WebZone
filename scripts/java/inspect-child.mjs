// Runs in its own process with an empty environment, read access to two files
// and no network client. Prints one JSON line. A crash means "try again later".
import { readFileSync } from 'node:fs';
import { Rejected } from './archive.mjs';
import { inspect } from './inspect.mjs';

const [jar, source] = process.argv.slice(2).map(path => readFileSync(path));
try {
  console.log(JSON.stringify(inspect(jar, source)));
} catch (error) {
  if (!(error instanceof Rejected)) throw error;
  console.log(JSON.stringify({ issue: error.issue, message: error.message }));
}
