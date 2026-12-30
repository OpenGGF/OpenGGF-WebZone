import { games, kinds, type Gallery } from './mod-catalogue.ts';

export const maxPack = 32 * 1024 * 1024;
export const maxShot = 512 * 1024;
export const digestPattern = /^[0-9a-f]{64}$/;
export const idPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const statuses = {
  uploading: 'Uploading', checking: 'Checking', review: 'In review',
  cancelled: 'Cancelled', invalid: 'Needs a fix', changes: 'Changes requested', rejected: 'Declined', expired: 'Expired',
  approved: 'Approved', superseded: 'Newer version approved', withdrawn: 'Withdrawal requested',
};
export type State = keyof typeof statuses;

export const sentOn = (created: number, locale?: string) =>
  'Sent ' + new Date(created * 1000).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
export const oldCheck = (canSend: boolean) => 'This one didn’t make it through our old check.' +
  (canSend ? ' Send it again just as it is, and we’ll sort out the packaging.' : '');

/** Split off failed tries at a mod that has since been sent again and is waiting or out. */
export function foldOld<T extends { mod: string; state: State; created: number }>(items: T[]) {
  const old = items.filter(item => item.state === 'invalid' && items.some(other => other.mod === item.mod &&
    other.created >= item.created && ['checking', 'review', 'approved', 'superseded'].includes(other.state)));
  return { current: items.filter(item => !old.includes(item)), old };
}
/** `fix` marks a copy we repaired, stored beside the original. */
export interface Asset { size: number; sha256: string; fix?: number }
export interface Packaging {
  state: 'needed' | 'done'; changes: string[] | null; question: string | null; answer: string | null;
  // Reviewers only.
  reason?: string; detail?: string; attempt?: number; original?: (Asset | null)[] | null; diff?: string | null;
}
export interface Submission {
  mod: string; version: string; baseGame: keyof typeof games; kind: keyof typeof kinds;
  notes: string; licence: string; provenance: string; files: Asset[];
  /** The names players see. Missing if it was sent before we asked. */
  authors?: string[];
}
export interface Ticket extends Submission {
  ref: string; created: number; state: State; feedback: string | null;
  featured: number; reviewed: number | null; hidden?: number; packaging?: Packaging | null;
  /** Our old check sent it back for something we now fix ourselves. */
  again?: boolean;
}
export interface Review extends Ticket { account: string; login: string; own: number }
export interface ManagedRelease {
  ref: string; mod: string; version: string; sha256: string; state: 'approved' | 'superseded'; hidden: number;
  visibilityId: number; changedBy: string | null; reason: string | null;
}
export interface Report {
  ref: string; submission: string; mod: string; version: string;
  sha256: string; reason: string; created: number;
}
export interface Dashboard {
  queue: Pick<Ticket, 'ref' | 'created' | 'kind' | 'state'>[];
  user?: { login: string; moderator: boolean; admin: boolean };
  /** The server fixes packaging problems, so a check no longer sends a mod back. */
  packaging?: boolean;
  releases?: ManagedRelease[];
  mine?: Ticket[];
  reviews?: Review[];
  reports?: Report[];
  usage?: {
    checking: number; open: number; approved: number; bytes: number; activeBytes: number;
    maxOpen: number; storageLimit: number; approvalLimit: number;
  };
}

// The next version can be approved before it reaches the signed catalogue.
export function publication(item: Pick<Ticket, 'state' | 'files' | 'mod' | 'version'>, gallery: Gallery) {
  const digest = item.files[0].sha256;
  if (item.state === 'withdrawn' && gallery.revoked.has(digest)) return 'Withdrawn';
  if ((item.state === 'approved' || item.state === 'superseded') && gallery.packs.some(pack =>
    pack.id === item.mod && pack.version === item.version && pack.sha256 === digest)) return 'Published';
}

export function assetName(index: number) {
  return index === 0 ? 'pack.jar' : index + '.png';
}

export function validText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit && Boolean(value.trim()) &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff]/u.test(value);
}

// The same limits as the game's manifest and catalogue. Also no line breaks or
// characters that change the direction of the text around a name.
export function validAuthors(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 32 &&
    value.every(name => validText(name, 192) && name === name.trim() && !/[\t\r\n\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff\ufffe\uffff]/.test(name));
}
export const sameAuthors = (a: unknown, b: string[]) => Array.isArray(a) && a.length === b.length && a.every((name, i) => name === b[i]);

export function validAsset(a: Asset, index: number) {
  return a && typeof a.sha256 === 'string' && digestPattern.test(a.sha256) &&
    Number.isInteger(a.size) && a.size >= (index ? 33 : 24) && a.size <= (index ? maxShot : maxPack);
}

// Reject obvious mistakes before transferring a large file. Only the SDK checks the contents.
export function validHeader(header: ArrayBuffer, index: number) {
  if (header.byteLength < 24) return false;
  const view = new DataView(header);
  if (!index) return view.getUint32(0) === 0x504b0304;
  return view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a &&
    view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452 &&
    view.getUint32(16) > 0 && view.getUint32(16) <= 640 &&
    view.getUint32(20) > 0 && view.getUint32(20) <= 480;
}

export function versionProblem(version: unknown) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/.test(version)) return 'Use three whole numbers, like 1.0.0.';
  if (version.split('.').some(n => Number(n) > 2147483647)) return 'One of those numbers is too big.';
}

export function problem(s: Submission) {
  if (typeof s.mod !== 'string' || !idPattern.test(s.mod) || s.mod === 'openggf')
    return 'Copy the ID from the id: line in openggf-mod.yaml. It can only have lower-case letters, numbers and hyphens, like my-mod.';
  if (versionProblem(s.version)) return 'Enter the exact version from the pack, for example 1.0.0.';
  if (typeof s.baseGame !== 'string' || !Object.hasOwn(games, s.baseGame) ||
      typeof s.kind !== 'string' || !Object.hasOwn(kinds, s.kind)) return 'Choose the game and type of pack.';
  if (!validText(s.licence, 128) || !validText(s.notes, 1024) || !validText(s.provenance, 2048))
    return 'Include a licence, release notes and asset credits within the limits shown.';
  if (s.authors !== undefined && !validAuthors(s.authors))
    return 'Add the name players will see. You can list up to 32 names, each up to 192 characters.';
  if (!Array.isArray(s.files) || !s.files.length || s.files.length > 4 || !s.files.every(validAsset))
    return 'Choose a pack up to 32 MiB and up to three PNGs of 512 KiB each.';
  if (new Set(s.files.map(f => f.sha256)).size !== s.files.length) return 'Choose distinct files.';
}
