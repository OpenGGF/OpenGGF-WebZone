import { assetName, validHeader } from '../src/lib/mod-submission';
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
