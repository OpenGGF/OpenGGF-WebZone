// Invalid submissions retain the creator-facing feedback, not the checker code.
// Keep the write and read paths together. Never pass free text back to the desk.
export const uploadFailure = 'The upload could not be verified.';

const unsafe = 'We can’t open this file safely. It isn’t an ordinary zip or JAR. Make it again and send the new one.';

export const packIssues: Record<string, string> = {
  unsafe,
  identity: 'Check that the ID and version match the manifest inside the JAR.',
  type: 'The game or pack type does not match the JAR. Check both before resubmitting.',
  images: 'The SDK could not accept these screenshots. Check their size and format or remove them.',
  pack: 'The SDK rejected the pack or listing. Check the manifest and run ggfmod catalogue check before resubmitting.',
};

export const javaIssues: Record<string, string> = {
  unsafe,
  identity: 'The form, JAR and source zip don’t agree. In openggf-mod.yaml, check the id, the version and baseGame: use any if you ticked more than one game, or tick only the game it names. Then build the JAR again and zip the same source.',
  jar: 'We couldn’t accept the JAR. Build it with ggfmod package and leave out other archives and compiled Android code.',
  source: 'We couldn’t accept the source zip. Zip your project folder with src/main/java and src/main/resources. Leave out build output, JARs and other archives.',
  data: 'This JAR has no Java code. Submit it as music, a reskin or a campaign instead.',
};

const reasons = new Map<string, string>([
  [uploadFailure, 'upload'],
  // Previous versions of the Java identity message can still be in the seven-day window.
  ['Check that the ID, version and games match the manifest in both the JAR and the source.', 'identity'],
  ['Check that the ID, version and games match the manifest, and that the JAR and source have the same manifest.', 'identity'],
]);
for (const issues of [packIssues, javaIssues]) {
  for (const [code, text] of Object.entries(issues)) reasons.set(text, code);
}

// We used to send these back. Now they wait for our repair instead, so nobody
// should follow the old advice. Keep the text of any other: the creator has to act.
const ours = new Set(['identity', 'type', 'images', 'pack', 'jar', 'source', 'data']);
export const repairable = (feedback: string | null) => ours.has(failureReason(feedback));

export function failureReason(feedback: string | null) {
  return reasons.get(feedback ?? '') ?? 'unknown';
}
