// Rules for mods with Java code. Keep them out of `kinds` in mod-catalogue.ts:
// that list belongs to the signed gallery of data packs.
import { games, kinds } from './mod-catalogue.ts';
import { digestPattern, maxPack, maxShot, problem, validHeader, validText,
  type Asset, type Dashboard, type ManagedRelease, type Packaging, type Report, type Review, type State, type Submission, type Ticket } from './mod-submission.ts';

export const maxSource = 24 * 1024 * 1024;
export const maxFacts = 20 * 1024;
// `any` in a manifest covers several games. A standalone mod is its own game.
export const javaGames = { ...games, own: 'Its own standalone game' };
export type JavaGame = keyof typeof javaGames;

// Choosing an open licence is what lets us publish a creator's source. The
// answer is kept as the licence text, so reviewers and the export show it.
export const openLicences = ['MIT', 'Apache-2.0', 'GPL-3.0-only', 'CC0-1.0'];
export const privateSource = 'All rights reserved. Source for review only, not for release';
export const otherLicence = 'Other open licence: ';

export interface JavaSubmission {
  mod: string; version: string; games: JavaGame[]; notes: string; licence: string; provenance: string;
  repository: string | null;
  authors?: string[];
  /** The JAR is empty when a creator only sent their project. We build from the source either way. */
  files: [Asset | null, ...Asset[]];
}

// What the checker saw in the files. These are facts for a reviewer to follow
// up in the source. Nothing here says a mod is safe.
export const uses = {
  network: 'Network',
  files: 'Files outside the mod API',
  processes: 'Starting other programs',
  reflection: 'Reflection and class loading',
  native: 'Native libraries',
  threads: 'Threads',
  exit: 'Closing the game (System.exit)',
  system: 'System settings and environment',
};
export type Use = keyof typeof uses;
export interface Facts {
  name: string; api: string; type: string; baseGame: string | null; entrypoint: string;
  classes: number; javaVersion: number; packages: string[];
  uses: Partial<Record<Use, { count: number; examples: string[] }>>;
  addresses: string[]; nativeFiles: string[]; noSource: string[]; notRun: string[];
  jarFiles: number; sourceFiles: number; javaFiles: number;
  /** Read from the source text, because there was no matching JAR. */
  basis?: 'source';
  /** Files the code asks for that neither the files nor our build would have. Ours to sort out. */
  missing?: string[];
}

export function javaAssetName(index: number) {
  return index === 0 ? 'mod.jar' : index === 1 ? 'source.zip' : index - 1 + '.png';
}

// Both archives start with an ordinary ZIP entry. Screenshots follow the pack rules.
export function validJavaHeader(header: ArrayBuffer, index: number) {
  return validHeader(header, Math.max(0, index - 1));
}

function validJavaAsset(a: Asset, index: number) {
  return a && typeof a.sha256 === 'string' && digestPattern.test(a.sha256) && Number.isInteger(a.size) &&
    a.size >= (index > 1 ? 33 : 24) && a.size <= (index > 1 ? maxShot : index ? maxSource : maxPack);
}

export function validRepository(value: unknown) {
  if (value === null) return true;
  if (typeof value !== 'string' || value.length > 200 || !/^https:\/\/[\x21-\x7e]+$/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.href === value && !url.username && !url.password && !url.port && url.hostname.includes('.');
  } catch {
    return false;
  }
}

export function javaProblem(s: JavaSubmission) {
  const { files, games: list } = s;
  if (!Array.isArray(list) || !list.length || list.length > 4 || new Set(list).size !== list.length ||
      !list.every(g => typeof g === 'string' && Object.hasOwn(javaGames, g)) || (list.includes('own') && list.length > 1))
    return 'Choose the games your mod is for, or choose its own standalone game.';
  if (!Array.isArray(files) || files.length < 2 || files.length > 5 || !files.every((a, i) => a === null && !i || validJavaAsset(a!, i)))
    return 'Choose a JAR up to 32 MiB, a source zip up to 24 MiB and up to three PNGs of 512 KiB each.';
  if (new Set(files.map(f => f?.sha256)).size !== files.length) return 'Choose distinct files.';
  if (!validRepository(s.repository)) return 'Use a full https:// link to your public repository, or leave it out.';
  // The ID, version and text fields follow the same rules as a data pack.
  return problem({ ...s, baseGame: 's1', kind: 'MUSIC', files: [files[0] ?? files[1]] } as Submission);
}

const line = (value: unknown, limit: number): value is string => validText(value, limit) && !/[\r\n]/.test(value);
const lines = (value: unknown, count: number, limit = 200): value is string[] =>
  Array.isArray(value) && value.length <= count && value.every(v => line(v, limit));
const amount = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;

// The checker reads hostile files, so its report gets the same distrust.
export function validFacts(value: unknown): value is Facts {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const f = value as Facts;
  const keys = ['name', 'api', 'type', 'baseGame', 'entrypoint', 'classes', 'javaVersion', 'packages', 'uses', 'addresses',
    'nativeFiles', 'noSource', 'notRun', 'jarFiles', 'sourceFiles', 'javaFiles'];
  return Object.keys(f).length === keys.length + Number(f.basis === 'source') + Number(f.missing !== undefined) && keys.every(k => Object.hasOwn(f, k)) &&
    line(f.name, 200) && line(f.api, 100) && line(f.type, 20) && (f.baseGame === null || line(f.baseGame, 20)) &&
    line(f.entrypoint, 200) &&
    [f.classes, f.javaVersion, f.jarFiles, f.sourceFiles, f.javaFiles].every(amount) &&
    [f.packages, f.addresses, f.nativeFiles, f.noSource, f.notRun, f.missing ?? []].every(v => lines(v, 12)) &&
    Boolean(f.uses) && typeof f.uses === 'object' && !Array.isArray(f.uses) &&
    Object.entries(f.uses).every(([key, use]) => Object.hasOwn(uses, key) && use && Object.keys(use).length === 2 &&
      amount(use.count) && use.count > 0 && lines(use.examples, 8) && use.examples.length > 0) &&
    new TextEncoder().encode(JSON.stringify(f)).length <= maxFacts;
}

export interface JavaTicket extends JavaSubmission {
  kind: 'JAVA'; ref: string; created: number; state: State; feedback: string | null;
  reviewed: number | null; hidden?: number; packaging?: Packaging | null; again?: boolean; buildSha256: string | null; facts?: Facts | null;
}
export interface JavaReview extends JavaTicket { account: string; login: string; own: number }

// The dashboard lists both kinds together. Only Java mods carry kind JAVA in
// reports and releases, so data-pack entries stay as they were.
export interface PortalDashboard extends Omit<Dashboard, 'queue' | 'mine' | 'reviews' | 'reports' | 'releases'> {
  queue: { ref: string; created: number; kind: Submission['kind'] | 'JAVA'; state: State }[];
  mine?: (Ticket | JavaTicket)[];
  reviews?: (Review | JavaReview)[];
  reports?: (Report & { kind?: 'JAVA' })[];
  releases?: (ManagedRelease & { kind?: 'JAVA' })[];
}
export const isJava = (item: { kind?: string }) => item.kind === 'JAVA';
export const kindName = (kind: Submission['kind'] | 'JAVA') => kind === 'JAVA' ? 'Java mod' : kinds[kind];
