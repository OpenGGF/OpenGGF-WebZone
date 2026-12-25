import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, statSync, rmSync, copyFileSync } from 'node:fs';
import { join, dirname, resolve, posix } from 'node:path';
import { orderFor } from './docs-order.mjs';

function arg(name) { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : undefined; }
const enginePath = resolve(arg('--engine-path') || process.env.OPENGGF_ENGINE_PATH || '../sonic-engine');
// Engine branch or tag that links to files on GitHub use. For a release, pass its tag:
// the release may hold files that develop doesn't have yet.
const REF = arg('--ref') || 'develop';
const OUT = resolve(arg('--out-dir') || 'src/content/docs');   // overridable so tests never touch the tracked dir

// Validation: directory must exist and look like the engine (has docs/guide/).
if (!existsSync(enginePath) || !existsSync(join(enginePath, 'docs/guide'))) {
  console.error(`sync-docs: engine repo not found at "${enginePath}". ` +
    `Pass --engine-path or set OPENGGF_ENGINE_PATH.`);
  process.exit(1);
}

// Soft branch check (spec: log + warn, never fail). Skips silently when not a git
// checkout (e.g. test fixtures) or when a release tag is checked out deliberately.
try {
  const { execFileSync } = await import('node:child_process');
  const branch = execFileSync('git', ['-C', enginePath, 'rev-parse', '--abbrev-ref', 'HEAD'],
    { encoding: 'utf8' }).trim();
  console.log(`sync-docs: engine branch "${branch}"`);
  if (branch && branch !== 'develop' && branch !== 'HEAD') {
    console.warn(`sync-docs: expected branch "develop" but found "${branch}" — syncing anyway.`);
  }
} catch { /* not a git repo / git unavailable — skip the check */ }

// Allowlist: globs of public dirs/files (paths relative to engine root).
const ALLOW_DIRS = ['docs/guide'];
const ALLOW_FILES = ['CONFIGURATION.md', 'ROADMAP.md', 'CREDITS.md', 'CONTRIBUTING.md'];

// Denylist: skip any markdown file whose basename (uppercased, no .md) matches one of these.
const DENY_BASENAMES = new Set(['PLAN', 'TODO', 'DRAFT', 'WIP', 'INTERNAL', 'SCRATCH', 'NOTES']);

const isDenied = (name) => DENY_BASENAMES.has(name.replace(/\.md$/i, '').toUpperCase());

const groupFor = (rel) => {
  if (rel.includes('/playing/')) return 'Players';
  if (rel.includes('/contributing/')) return 'Contributors';
  if (rel.includes('/cross-referencing/')) return 'Cross-referencing';
  return 'Reference';
};
const titleFor = (txt, rel) => {
  const h1 = txt.match(/^#\s+(.+)$/m);
  return h1 ? h1[1].trim() : rel.split('/').pop().replace(/\.md$/, '');
};

// ─── Pass A: collect all synced files into a repoPath→slug map ─────────────
// repoPath: POSIX path relative to engine root, e.g. "docs/guide/playing/controls.md"
// slug:     output route WITHOUT .md, e.g. "guide/playing/controls"
//           guide files: strip leading "docs/"; root files: "reference/<lowercased-basename>"

/** @type {Array<{absSrc: string, repoPath: string, slug: string}>} */
const records = [];
/** @type {Map<string, string>} repoPath (with .md) → slug (no .md) */
const repoPathToSlug = new Map();
// Images under the synced guide dirs are copied beside their pages (same relative layout),
// so the guide's relative image links keep working and Astro can optimise them.
const IMAGE_RE = /\.(png|jpe?g|gif|webp|avif|svg)$/i;
/** @type {Map<string, string>} image repoPath → output path relative to OUT */
const assetRepoPathToOut = new Map();

function collectDir(absDir, relDir) {
  for (const name of readdirSync(absDir)) {
    if (isDenied(name)) continue;
    const abs = join(absDir, name);
    const rel = join(relDir, name).replace(/\\/g, '/');  // keep POSIX
    if (statSync(abs).isDirectory()) collectDir(abs, rel);
    else if (IMAGE_RE.test(name)) assetRepoPathToOut.set(rel, rel.replace(/^docs\//, ''));
    else if (name.endsWith('.md')) {
      // repoPath = rel (e.g. "docs/guide/playing/controls.md")
      // slug = strip leading "docs/" then strip ".md"
      const slug = rel.replace(/^docs\//, '').replace(/\.md$/, '');
      records.push({ absSrc: abs, repoPath: rel, slug });
      repoPathToSlug.set(rel, slug);
    }
  }
}

for (const d of ALLOW_DIRS) {
  const abs = join(enginePath, d);
  if (existsSync(abs)) collectDir(abs, d);
}
for (const f of ALLOW_FILES) {
  if (isDenied(f)) continue;
  const abs = join(enginePath, f);
  if (existsSync(abs)) {
    // root files: slug = "reference/<lowercased-basename-no-md>"
    const slug = 'reference/' + f.toLowerCase().replace(/\.md$/, '');
    const repoPath = f;  // e.g. "CONTRIBUTING.md"
    records.push({ absSrc: abs, repoPath, slug });
    repoPathToSlug.set(repoPath, slug);
  }
}

// ─── Pass B: rewrite links, inject frontmatter, write output ───────────────

/**
 * Rewrite relative links, resolved against the source file's directory. Protocol,
 * site-absolute and anchor-only links are left alone, as are links to images.
 * - Synced page      → /docs/<slug>[hash]
 * - Other file       → its GitHub page, extension included (GitHub 404s without it)
 * - Directory (…/)   → its GitHub tree
 * - Inside a submodule → the same, in the submodule's own repository
 */
const GITHUB = 'https://github.com/OpenGGF/OpenGGF';
const LINK_RE = /\]\(((?!https?:|mailto:|\/|#)[^)\s#]+?(?:\.\w+|\/))(#[^)]*)?\)/g;

const gitmodules = join(enginePath, '.gitmodules');
/** @type {Array<[string, string]>} submodule path → repository URL */
const submodules = existsSync(gitmodules)
  ? [...readFileSync(gitmodules, 'utf8').matchAll(/path = (\S+)\s+url = (\S+?)(?:\.git)?\s/g)].map((m) => [m[1], m[2]])
  : [];

function githubUrl(repoPath, kind) {
  const sub = submodules.find(([path]) => repoPath.startsWith(path + '/'));
  return sub ? `${sub[1]}/${kind}/HEAD/${repoPath.slice(sub[0].length + 1)}`
    : `${GITHUB}/${kind}/${REF}/${repoPath}`;
}

// Relative image references: markdown `![alt](path "title")` and HTML `<img src="path">`.
const RAW_BASE = `https://raw.githubusercontent.com/OpenGGF/OpenGGF/${REF}/`;
const MD_IMG_RE = /(!\[[^\]]*\]\()((?!https?:|data:|\/|#)[^)\s]+)((?:\s+"[^"]*")?\))/g;
const HTML_IMG_RE = /(<img\b[^>]*?\bsrc=")((?!https?:|data:|\/|#)[^"]+)(")/gi;

/**
 * Keep an image link relative when the image is synced to the same relative place as the
 * page (guide pages and their images keep the engine's layout); otherwise point at the raw
 * file on GitHub so it still renders (e.g. a root-level page, or an image outside the guide).
 */
function rewriteImages(txt, repoPath, slug) {
  const srcDir = posix.dirname(repoPath);
  const outDir = posix.dirname(slug);
  const fix = (pre, p, post) => {
    const targetRepo = posix.normalize(posix.join(srcDir, p));
    const out = assetRepoPathToOut.get(targetRepo);
    if (out) {
      const rel = posix.relative(outDir, out);
      return pre + (rel.startsWith('.') ? rel : './' + rel) + post;
    }
    return pre + RAW_BASE + targetRepo + post;
  };
  return txt.replace(MD_IMG_RE, (_, a, p, b) => fix(a, p, b))
            .replace(HTML_IMG_RE, (_, a, p, b) => fix(a, p, b));
}

function rewriteLinks(txt, repoPath) {
  const srcDir = posix.dirname(repoPath);
  return txt.replace(LINK_RE, (link, p, hash = '') => {
    if (IMAGE_RE.test(p)) return link;
    const target = posix.normalize(posix.join(srcDir, p));
    const slug = repoPathToSlug.get(target);
    if (slug) return `](/docs/${slug}${hash})`;
    return `](${githubUrl(target, p.endsWith('/') ? 'tree' : 'blob')}${hash})`;
  });
}

// Prune stale output: regenerate the vendored docs from scratch each run so deleted,
// renamed, or newly-excluded files never linger in the published site.
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

let count = 0;
for (const { absSrc, repoPath, slug } of records) {
  const dest = join(OUT, slug + '.md');
  const raw = readFileSync(absSrc, 'utf8');
  const title = titleFor(raw, slug);
  const group = groupFor('/' + slug);
  const body = rewriteImages(rewriteLinks(raw, repoPath), repoPath, slug);
  const fm = `---\ntitle: ${JSON.stringify(title)}\ngroup: ${JSON.stringify(group)}\norder: ${orderFor(slug)}\n---\n\n`;
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, fm + body);
  count++;
}
let assets = 0;
for (const [repoPath, out] of assetRepoPathToOut) {
  const dest = join(OUT, out);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(join(enginePath, repoPath), dest);
  assets++;
}
console.log(`sync-docs: synced ${count} docs and ${assets} images from ${enginePath}`);
