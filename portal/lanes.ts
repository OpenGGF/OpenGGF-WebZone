import { assetName, validHeader, type Asset } from '../src/lib/mod-submission';
import { javaAssetName, validJavaHeader } from '../src/lib/java-submission';

// Data packs and Java mods follow the same steps in separate tables and storage
// paths. Table names only ever come from these two constants.
export interface Lane {
  table: 'submissions' | 'java_submissions'; listings: 'mod_listings' | 'java_listings';
  reports: 'reports' | 'java_reports'; visibility: 'mod_visibility' | 'java_visibility';
  digests: string[]; prefix: string;
  name(index: number): string;
  header(bytes: ArrayBuffer, index: number): boolean;
}
// The display names sit on the file we repair, inside the JSON in the `files`
// column. That column is private, and earlier code ignores what it doesn't know.
export const mainFile = (lane: Lane) => lane === java ? 1 : 0;
export function openFiles<T extends Asset | null = Asset>(text: string): { files: T[]; authors?: string[] } {
  const stored = JSON.parse(text) as (Asset & { authors?: string[] } | null)[];
  const authors = stored.find(file => file?.authors)?.authors;
  return { files: stored.map(file => {
    if (!file) return file;
    const { authors: _, ...asset } = file;
    return asset;
  }) as T[], ...(authors && { authors }) };
}
export const packs: Lane = {
  table: 'submissions', listings: 'mod_listings', reports: 'reports', visibility: 'mod_visibility',
  digests: ['sha256'], prefix: 'private/', name: assetName, header: validHeader,
};
// Players get our build, never the submitted JAR. Accept either digest for
// reports, look-ups and withdrawals.
export const java: Lane = {
  table: 'java_submissions', listings: 'java_listings', reports: 'java_reports', visibility: 'java_visibility',
  digests: ['sha256', 'build_sha256'], prefix: 'java/', name: javaAssetName, header: validJavaHeader,
};
