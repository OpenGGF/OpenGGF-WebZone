// Runs in its own process with an empty environment, read access to two files
// and no network client. Prints one JSON line. A crash means "try again later".
import { existsSync, readFileSync } from 'node:fs';
import { Rejected } from './archive.mjs';
import { inspect, inspectSource, packAuthors } from './inspect.mjs';

const [jarPath, sourcePath, mode] = process.argv.slice(2);
const jar = existsSync(jarPath) ? readFileSync(jarPath) : null;
if (mode === 'authors') console.log(JSON.stringify({ authors: packAuthors(jar) }));
else {
  const source = readFileSync(sourcePath);
  try {
    console.log(JSON.stringify(mode === 'lenient' ? inspectSource(jar, source) : inspect(jar, source)));
  } catch (error) {
    if (!(error instanceof Rejected)) throw error;
    console.log(JSON.stringify({ issue: error.issue, unsafe: error.unsafe, detail: error.message.slice(0, 600) }));
  }
}
