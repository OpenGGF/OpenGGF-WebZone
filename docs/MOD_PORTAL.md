# Mod submissions

Anyone with a GitHub account can submit at `/mods/submit/` once the portal
is enabled. Creators upload a pack directly. They don't need a repository,
a release URL or a Git client. Every version goes through the same checks.

The creator chooses a file or a folder and answers what no file can tell us.
Their browser finds the mod in it, reads `openggf-mod.yaml`, leaves out build
output, ROMs and other clutter, and makes a small clean zip or JAR to send.
Pictures of any size become PNGs that fit the limits. None of this is trusted:
the server and the checker apply their own rules to every upload.

With `MOD_PACKAGING_ENABLED` on, packaging problems are ours to fix. The form
accepts anything that plausibly holds a mod and says "We'll take it from here".
See [Fix packaging for the creator](#fix-packaging-for-the-creator).

The portal is **off by default**. The website can still show a signed gallery
or link to an external submission guide. The Pages Function handles only
`/api/mods/*`, as specified by [the routing file](../public/_routes.json).
The public queue contains the submission reference, type, date and status.
It never lists unreviewed descriptions, filenames, creators or files.

## Set up a staging environment first

1. Use a dedicated HTTPS origin. Create a separate, scope-free
   [GitHub OAuth app](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)
   with the exact callback `https://<host>/api/mods/callback`. The Function uses
   state and PKCE, looks up the GitHub user once and discards the access token.
   The browser gets a 12-hour, Secure, HttpOnly session cookie. D1 stores its hash.
2. Create a dedicated D1 database and a **private** R2 bucket. Keep public
   access, custom domains and public development URLs off on this bucket.
   Apply the [numbered migrations](../migrations/) in order using
   [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/).
   For an existing portal, apply `0002_mod_visibility.sql` and
   `0003_java_mods.sql` first. This version also needs `0004_packaging.sql`,
   even with packaging switched off. `0003` and `0004` only add objects, so
   the previous version keeps working after them. Pause exports during the upgrade. Older code ignores hides,
   so keep exports paused if you roll back the application.
   Bind them as `MOD_DB` and `MOD_FILES` in
   [Pages Functions](https://developers.cloudflare.com/pages/functions/bindings/).
3. Configure these variables only for the intended environment. Give untrusted
   preview builds no bindings, credentials or access to the signing environment.
   Never put the catalogue signing key in WebZone.

| Setting | Where and what |
| --- | --- |
| `PUBLIC_MOD_PORTAL_ENABLED` | Build and Function variable. Exactly `true` enables the portal, including the Mods link before the first catalogue. |
| `MOD_PORTAL_ORIGIN` | Function and operator clients. Exact HTTPS origin, without path or trailing slash. Other hosts receive 404. |
| `MOD_GITHUB_ID`, `MOD_GITHUB_SECRET` | OAuth client ID and secret. Store the secret as a Function secret. |
| `MOD_REVIEWERS` | Numeric GitHub user IDs for moderators. They can only review other people's work. |
| `MOD_ADMINS` | Optional numeric GitHub user IDs for administrators. They can also review their own work and hide or restore mods. |
| `MOD_VALIDATOR_TOKEN` | Separate random secret for the Function and validation host. Can fetch pending candidates, record check results and run cleanup. |
| `MOD_EXPORT_TOKEN` | Different random secret for the Function and export host. Read-only access to approved packs and withdrawals. |
| `PUBLIC_MOD_JAVA_ENABLED` | Build and Function variable. Exactly `true` lets creators submit Java mods. Reviews and exports work either way. |
| `MOD_JAVA_EXPORT_TOKEN` | Optional third secret for the Function and Java build host. Read-only access to approved Java mods and their source. |
| `MOD_PACKAGING_ENABLED` | Function variable. Exactly `true` keeps fixable submissions with us and lets creators send a Java project without a JAR. Update both checkers and the desk first. |
| `MOD_REPAIR_TOKEN` | Optional separate secret for the Function and the desk. Can only send a repaired copy of a waiting submission. It can't read, approve or publish. |

Set at least one reviewer or admin. Use comma-separated IDs without spaces.
One admin can run the whole review queue. Leave `MOD_ADMINS` unset and appoint
two or more moderators for independent review. Verify each account ID before
granting access. These lists are local to the portal and do not sync with
GitHub organisation roles. Remove departing accounts and redeploy. Existing
sessions use the new lists on their next request.

Generate each operator token independently from at least 32 random bytes.
Supply secrets through the hosting environment's secret store. Keep them
out of command arguments, build logs, Git and all `PUBLIC_` variables.

4. Set the variables for this environment, build and redeploy after changing bindings or flags. The API also checks
   the enable flag, exact origin and full configuration on every request.
   Use a current Workers compatibility date. The local rehearsal used
   `2026-12-01`. Configure edge rate limits on login, upload and report paths,
   monitor D1, R2 and Functions usage, and exclude the API from cache rules.
5. Connect the [public gallery](DEPLOYMENT.md#mod-gallery) independently
   when ready. The engine and WebZone must use the same trusted public pin.
   No public feed is required for submissions.

## Rehearse with public submissions closed

This uses real storage and a disposable release. Choose a unique pack ID and
original, redistributable test assets. The ID, digest and audit trail survive
withdrawal. A withdrawn digest stays in future exports. Never sign the test
export or reuse real release bytes for the trial.

1. Finish the private bindings above, including both operator secrets and
   numeric `MOD_ADMINS`. Keep `PUBLIC_MOD_PORTAL_ENABLED=false`. Set the
   production-only variable `MOD_REHEARSAL_START` to the current ten-digit
   Unix time in seconds (`date +%s`) and redeploy. The hour starts at that
   timestamp, including build time. An expired, future or invalid value, or
   setting the public flag at the same time, closes the API to everyone.
2. From an unsigned browser, confirm that `/mods/submit/` is offline and
   `/api/mods/dashboard` and `/api/mods/login` return 404. Visit
   `/api/mods/rehearsal/start` on the configured HTTPS origin to sign in with
   GitHub. Only current admins can obtain a rehearsal session or reach the
   private form. An ordinary creator, moderator or previous session cannot use
   the window. The browser must keep cookies enabled.
3. Check the empty queue and private export first. Submit one test pack,
   run the production validator and test the exact checked file in OpenGGF.
   Approve it for signing only after verifying the licence and behaviour.
   Verify the private export against the checked digest. Hide and restore
   the listing to verify visibility, then withdraw it and run the validator
   again. Check that the file is gone from the export, its digest is withdrawn
   and the storage total returns to its starting value.
4. Sign out, stop the validator, **remove** `MOD_REHEARSAL_START` and redeploy
   with the public flag still false. Check the private entry point, dashboard,
   validator and exporter are offline. If the hour ends before cleanup, leave
   intake closed and finish in another authorised window. Never open the
   public portal to complete a rehearsal.

The [Pages asset binding](https://developers.cloudflare.com/pages/functions/api-reference/#envassetsfetch)
serves the static form under `/api/mods/rehearsal/`. It contains no private
data. The Function checks the exact origin and window on every request,
rechecks the current administrator list for browser access and keeps each
operator limited to its own role. Keep `/api/mods/*` in the Function routes
and outside any cache rules.

## Check the queue

Use Node 24.5+, a POSIX shell, Java 25 and a trusted, pinned build of the
extracted OpenGGF creator kit with `ggfmod catalogue check`. It also needs
`scripts/java/`, which reads the names in a pack. Run the validator under a
low-privilege account on a disposable host with bounded resources. Keep ROMs,
hosting credentials and signing keys off it. Supply `MOD_PORTAL_ORIGIN`
and `MOD_VALIDATOR_TOKEN`, then run the check from the WebZone checkout.

```sh
node scripts/mod-portal.mjs check /path/to/creator-kit
```

One pass validates all waiting submissions in order and cleans up old files.
Run it regularly, including when the queue is empty. The website doesn't
start or schedule this process. If it stops, submissions stay in **Checking**. Alert on repeated failures or a growing backlog.

The operator downloads each file under a fixed name in a private temporary
directory, verifies its length and SHA-256 and gives the matching JAR,
listing and numbered PNGs to the SDK. It never runs the submitted JAR.
Only a recognised content error settles a check. With packaging on, that
sends the pack to us with the SDK's message. An unsafe archive still goes
back to the creator, and so does every failure with packaging off. A transport
error, changed file, storage failure or unfamiliar SDK diagnostic leaves the
check pending for retry.
Neither service token grants moderation rights.

## The name players see

With packaging repairs on, the form asks for a display name: 1 to 32 names of
up to 192 characters, with no control characters. It starts with the names in
the mod, or the ones this person used last. It never suggests a GitHub login.
What they send is kept as `authors` on the submission's main file inside the
`files` column, so it needs no migration. The dashboard, the desk and
the checker's listing get it as `authors`.

The checker reports the names it read in the mod, and the portal compares them.
If they differ, the submission waits as **Packaging to fix** and our repair
writes the chosen names into `openggf-mod.yaml`. The Marketplace, the gallery and
the Discord notices all read them from there. A submission with no chosen names
keeps the mod's own. If the mod has none either, it waits for our help. Until
the checker is updated, a submission with chosen names stays in **Checking**.

The GitHub login is private. Only its owner, reviewers and the desk get it.
Never put it in a manifest, an ID or a notice.

## Fix packaging for the creator

A failed check waits in the moderator queue as **Packaging to fix**, with the
checker's own message. The creator sees **With us** and does nothing. Their
upload never changes. We send a repaired copy beside it, and that copy goes
through the same check, build and review as any other.

- `POST [java/]repairs/<ref>` with the repair token describes the copy:
  `{ replaces, file: { size, sha256 }, changes, diff, listing }`. `replaces` is
  the SHA-256 of the file it repairs, `changes` has 1 to 20 short lines and
  `diff` is up to 128 KiB of text. `listing` is optional and can only correct
  the ID, version and games (or the game and type of a data pack).
- `PUT [java/]repairs/<ref>` sends its bytes once. The check starts again.
  A submission can have five repairs, and each must be checked before the next.
- `GET [java/]originals/<ref>` returns what the creator sent, to the desk or a
  moderator. Reviewers see the changes and the diff. They must confirm the
  repair doesn't change how the mod plays or looks before they can approve it.
- `POST [java/]ask/<ref>` lets a moderator ask the creator one question, once.
  Use it for missing source, unclear rights or a real bug, never for packaging.
  The creator answers on the same page with `POST [java/]answer/<ref>`.

Submissions that failed before packaging was on keep their old message in the
database. For anything we now repair, the creator's page leaves that message out
and asks them to send the mod again. It keeps the message for an unsafe file
or a broken upload. A failed try is folded under **Earlier tries** once a newer
submission with the same ID is waiting or approved.

The review desk makes the copy with `scripts/mod-repair.mjs`. The rules are in
`src/lib/mod-repair.ts` and run in the same sandbox as our Java build:

```sh
npx rolldown scripts/java/repair-child.mjs -p node -f esm --transform.define __SONIC_CD_OUT__:true -o repair-child.mjs
node scripts/mod-repair.mjs /path/to/creator-kit /path/to/jdk-25 repair-child.mjs listing.json source.zip /private/result
```

It may fix `openggf-mod.yaml`, move files and leave files out. Every other file
has to match one the creator sent, byte for byte. For a data pack that still
holds its pictures as PNGs, the creator kit converts them. It writes
`repair.json` with each change and the diff, and `fixed.zip` when nothing is
left for a person. It never runs or edits code, and it has no token. An ID used
in the code, two mods in one zip, a missing picture or an unreadable manifest
stops it with the reason. A person can then answer with a `fixes.json` as the
last argument: `set` (manifest settings), `authors` and `leaveOut` (paths).
The display name always wins over `authors` in that file.

`detail`, `changes`, `diff`, `question` and `answer` can quote a submission.
Treat them as untrusted text. Show them as plain text and never put them in
an agent's prompt.

[Switch on packaging repairs](MOD_PORTAL_GO_LIVE.md) has the commands in order,
with a check and a way back for each. To switch it off, unset the flag and
redeploy. Submissions already waiting for a repair stay in the queue. A reviewer
can still request changes or decline.

`scripts/rehearse-packaging.mjs` runs all of this locally with made-up mods.

## Optional read-only review desk

Set a separate Function secret `MOD_DESK_TOKEN` (at least 32 random bytes)
and redeploy. Leave it unset to keep access off. Reusing an operator secret
blocks that credential. Use only a private client with a Bearer header,
without cookies or Origin. Under `/api/mods/`, GET `desk` returns a
`queue` of refs, creation times, kinds and states. The state is `review`, or
`packaging` for one waiting for our repair. GET `desk/<ref>` returns
the listing, display name (`authors`, when given), GitHub login and ID, file
sizes and SHA-256s and any `packaging` record. GET
`files/<ref>/<index>` returns one file. For kind `JAVA`, prefix both
detail and file paths with `java/`. The listing includes checker facts.
File zero is the JAR, followed by Java source if applicable, then PNGs.
File zero of a Java mod is `null` when the creator sent only their project,
and `facts` is `null` until a check passes. Listings and files are only
available while a submission is in `queue`. Only people make decisions.

GET `desk` also returns `failed`, the newest 64 invalid submissions created
in the last seven days across both queues, newest first. The portal records
creation time but no separate failure time. Each entry has only `ref`,
`created`, `kind`, `mod`, `version`, `login` and `reason`. The reason is
`upload`, `identity`, `type`, `images`, `pack`, `jar`, `source`, `data`,
`unsafe` or `unknown` for unrecognised feedback. Java identity failures don't
specify which fields differed. Invalid files remain inaccessible.

`approved` has the newest 64 mods approved in the last 30 days, latest approval
first, with only `ref`, `created`, `kind`, `mod` and `version`. It leaves out
hidden and withdrawn mods. Its limit is separate from the other two lists.

Remove the secret and redeploy to revoke access.

## Review and publish

1. Sign in and open **Moderator queue**. Compare the display name with the GitHub
   account next to it, in case it's somebody else's name. Then compare the
   credits, licence and screenshots. Download the checked bytes and test in
   an isolated OpenGGF profile. A reviewer can request changes, decline or
   approve for signing. Only a reviewer can feature a release. Feedback
   goes to the creator. Corrections start a fresh submission and check.
   For a Java mod, the licence also says whether the source may be
   released. Never publish source marked `for review only`, or source
   without an open licence. Submissions from before 29 December 2026 have
   a typed licence, so ask the creator if it is unclear.
2. First approval reserves the ID for the numeric GitHub account. Updates
   must keep the ID, game and pack type and raise the numeric version.
   A withdrawal preserves that history. Admins can approve, feature or
   withdraw their own releases and dismiss reports about them. Their submissions are marked
   **Your submission**. The SDK check and in-engine test still apply. The
   portal records the acting GitHub account, including on self-approval.
3. On a trusted export host supply `MOD_PORTAL_ORIGIN` and
   `MOD_EXPORT_TOKEN`, then choose a fresh private directory.

```sh
node scripts/mod-portal.mjs export /path/to/creator-kit /private/reviewed
```

The operator fetches the current approval for each visible ID and the
cumulative withdrawal list. It checks the combined set with the SDK and
re-reads the queue to catch a change during export. Keep all of
`/private/reviewed` private. It includes provenance.

4. Compare the export with the previous trusted release, including all
   prior withdrawals. The portal assumes a new catalogue. If adopting an
   existing feed, reconcile its owners, version history and withdrawals
   before the first export. Back up the database and approved objects
   together. Stop and re-export if a decision changes before publication.
5. Transfer the checked inputs to the isolated signing environment. Use the
   [engine's catalogue procedure](https://github.com/OpenGGF/OpenGGF/blob/next/docs/modding/formats/catalogue.md)
   with a strictly higher revision and a future UTC expiry. Run the checks
   from a trusted WebZone checkout with the paths supplied separately.

```sh
sh "$kit/ggfmod" catalogue build --input "$reviewed/input" \
  --listings "$reviewed/listings" --revoke-file "$reviewed/withdrawn.txt" \
  --out "$distribution" --revision "$revision" --expires "$expires" \
  --signing-key "$signing_key"
sh "$kit/ggfmod" catalogue verify --repo "$distribution" --public-key "$pin" --state "$state"
node scripts/check-mod-catalogue.mjs "$distribution" "$pin"
```

Publish only the verified distribution. Put immutable objects on the
separate public host first, then publish the metadata pair together.
Keep previously advertised objects available until prior indices expire,
except for withdrawn files. Renew before expiry. The portal confirms
publication and withdrawal from a freshly verified signed feed. Approval
alone never makes a file public. After approval of an update, the previous
release still shows **Published** while its exact version and digest remain
in that feed.

## Java mods

A mod with Java code runs with the same access as the game, so it takes a
separate path from data packs. Creators send their project, and their JAR if they have
one. With packaging off, the portal needs both. We build the mod from that source, and only our build can be published. It goes
on the Marketplace, never in the data-pack gallery.

Java mods have their own tables (`java_submissions`, `java_reports` and
`java_visibility`), storage prefix (`java/`) and routes (`/api/mods/java/*`).
The data-pack export reads only `submissions`, so a Java mod can't enter that
feed in any state. Accounts, daily limits, storage and IDs are shared.

### Switch it on

1. Back up the database, then apply `0003_java_mods.sql`. The site that's
   already deployed keeps working.
2. Deploy this version with `PUBLIC_MOD_JAVA_ENABLED` unset. Data packs carry on,
   and an older installed checker needs no change. It is never offered a Java mod.
3. Install the Java check on the validation host and see it pass an empty queue.
4. Set `MOD_JAVA_EXPORT_TOKEN`, set `PUBLIC_MOD_JAVA_ENABLED=true` and redeploy.

To stop new Java mods, unset the flag and redeploy. After a rollback to the
previous version, Java mods wait untouched, but that version can't see their
IDs. Compare IDs before approving a data pack in that time.

### Check

```sh
node scripts/java-mods.mjs check
```

Run it after each data-pack pass with the same two settings. It needs Node and
these files: `scripts/java-mods.mjs`, `scripts/java/archive.mjs`,
`scripts/java/manifest.mjs`, `scripts/java/class-file.mjs`, `scripts/java/inspect.mjs`,
`scripts/java/inspect-child.mjs`, `scripts/mod-portal.mjs`,
`src/lib/java-submission.ts`, `src/lib/mod-submission.ts` and
`src/lib/mod-catalogue.ts`. It doesn't use Java or the creator kit. The host
must allow `POST java/checks`, `GET java/candidates/<ref>`,
`GET java/files/<ref>/<n>` and `POST java/checks/<ref>`.

The check never loads or runs a class. A separate Node process with no
environment, no child processes and read access to only its own scripts and the
upload reads both archives in memory. It refuses links, unsafe or repeated
names, hidden data, nested archives, compiled code in the source, over 8,192
entries, over 128 MiB expanded, and a ratio over 100 past 16 MiB. BizHawk
`.bk2` movies are archives too. With packaging off, the JAR and source must
have the same manifest values. With it on, only the source counts. The JAR is
kept for comparison, and without one the list below comes from the source text. The seven it reads, such as `id` and `name`, must each be on one line,
without YAML tags or backslashes. It then lists names found in the class files.
**That list is a reading aid, not a safety result.** Code can hide what it does,
so an empty list proves nothing.

### Build and review

Use a disposable Linux host with `bwrap`, `prlimit` and a Java 25 JDK. Keep
tokens, signing keys and ROMs off it. The script stops if it sees a portal
token in its environment.

```sh
node scripts/java-mod-build.mjs fetch /private/kit
node scripts/java-mod-build.mjs build /private/kit /path/to/jdk-25 \
  submitted.jar source.zip /private/result
```

Use `-` in place of `submitted.jar` if the creator didn't send one.

`fetch` downloads the creator kit pinned in `scripts/java/kit.json` and checks
its SHA-256. Nothing after it uses the network. `build` compiles with our own
fixed steps in a sandbox without a network, home, environment or host files. It
never runs the submission's build files, plugins, annotation processors, tests
or scripts. The result is `built.jar` and `build-report.json`, which compares
our build with the submitted JAR, if there is one. There is no `built.jar` when
a step fails or when the game's own reader refuses our build. The same files,
kit and JDK give the same result each time.

Pictures in `src/main/mod` are converted by the kit's own commands. Every
`<name>.png` with a `<name>-sheet.yaml` becomes `art/<name>.ggfp`, or
`art/<name>.ggfs` if its sheet has no `animations`. The code decides if it asks
for one of the two by name. `level-source` becomes the one level the code asks
for, or `levels/sample`. Names with anything but plain letters, numbers, spaces,
dots, dashes and underscores are left for a person, and so is anything past 32
pictures. A finished file in `src/main/resources` is kept, except for the
starters' own `sample` and `runner`.

Some projects make data files with their own scripts, which we never run. When
our build lacks such a file, it is taken from the submitted JAR if the ID and
version match. Code and settings never are. The report lists these files under
`fromSubmittedJar`, so look at each one. Also check `comparedWithSubmitted` for
files the scripts would have changed.

`needsOurHelp` lists what is still missing: files under `art/`, `audio/` or
`levels/` that the compiled code names in full, pictures that couldn't be
converted, and names we don't convert. The check shows the same kind of list to
the reviewer as **Packaging needs our help**. It is ours to sort out, not the
creator's, and they never see it. It doesn't stop a build or an approval,
because the mod may not need the file. An empty list doesn't prove that nothing
is missing. A name put together while the mod runs can't be read this way.

1. Read the source. Use the list and the build report to decide where to look.
2. Test `built.jar` in an isolated OpenGGF profile. Never run the submitted JAR.
3. Tick **I read the source** and **Our own build from this source was tested**,
   confirm the rights and enter the SHA-256 of our build. The API and the
   database both refuse an approval without them.

### Export for the Marketplace

With `MOD_PORTAL_ORIGIN` and `MOD_JAVA_EXPORT_TOKEN`, save the approved mods.
Then build them on the build host, without the token.

```sh
node scripts/java-mods.mjs export /private/java-mods
node scripts/java-mod-build.mjs build-all /private/kit /path/to/jdk-25 /private/java-mods
```

Each folder gets a `build` folder beside `submitted.jar`. The command fails if a
build differs from the one the reviewer tested or from its listing. Nothing here signs or publishes.
Publishing a Java mod is a separate decision for the project owner. Hiding or
withdrawing one here doesn't remove a published build, so withdraw that build
from the Marketplace too. `withdrawn.json` lists what to withdraw.

## Hide or restore a mod

In **Moderator queue → Manage approved mods**, find an ID, version or digest.
Open the entry, enter an admin-only reason and choose **Hide mod**. Use
**Restore mod** to make it eligible again. Each decision records the release,
account, time and reason. Refresh after a conflicting decision. A replacement
version stays hidden until an admin restores the mod. Hidden approvals still
reserve their ID and count towards the storage and catalogue limits.

The portal drops hidden mods from exports immediately. On the next page load
the portal-enabled gallery also checks the digests in its verified index
against the portal and filters out hidden mods and withdrawn releases.
Only matching digests are returned. If that check fails, the gallery waits
for a successful check before showing packs. A site built without the portal
uses only the signed catalogue.

Publish a fresh signed revision to update Discover. A hide leaves installed
copies usable. To block a specific release, choose **Disable release…**,
check its digest and complete the permanent withdrawal below. Restoring
visibility never clears a withdrawal or brings back a superseded approval.
If the latest approval was withdrawn, the most recent earlier version that
hasn’t been withdrawn stays in the admin list. You can still hide it from
a signed gallery or withdraw that digest. It stays out of exports.

## Reports and emergency withdrawal

Use **Report this release** under a gallery entry. A moderator can also
look up a SHA-256 directly, even if the report queue is full. Check the
exact version and digest and record the reason. Withdrawal excludes that
digest from export and adds it to all future revocation lists, including
when no packs remain. **Remove access to the public object and cached
copies immediately, then sign and publish the new revision.** A portal
decision cannot recall copies already downloaded. Verify both clients.

## Capacity and retention

- Each submission can have one data-only JAR up to 32 MiB and three
  distinct PNGs up to 640 × 480 and 512 KiB each. The title, description
  and authors come from the manifest. The portal accepts music, reskins
  and campaigns. Reviewers check permission to distribute the assets.
- A Java mod can have a JAR up to 32 MiB, a source zip up to 24 MiB and the
  same three PNGs.
- Each account can start five submissions per rolling 24 hours and have
  two open at once. Failed and cancelled ones don't count towards the five,
  up to 12 attempts in all. The portal allows 128 starts per day and 64 open.
  Reports have a separate limit of five per account per day and 256 open.
- The private store reserves up to 8 GiB including uploads and pending
  deletions. Current approvals can use 7 GiB across 512 IDs, leaving
  headroom for replacements. Reviewers see both totals. These application
  limits don't cap provider charges or cover public hosting and backups.
- On a validator pass, unfinished uploads expire after one hour and
  pending checks, repairs or reviews after 30 days. Each pass reclaims up to 32
  expired, cancelled, failed, returned, declined, replaced or withdrawn
  file sets. Failed deletions remain charged until a retry succeeds.
  Don't apply an automatic expiry rule to all objects. The current
  approved set is needed for the next export.
- Closed reports and unsuccessful submissions are pruned on a pass
  after 30 days from creation, once files have been reclaimed. Approved
  release history, ownership, review evidence, visibility decisions and withdrawals persist.
  Plan for the engine's 4,096-withdrawal and 2 MiB signed index limits.
- To stop intake, turn off `PUBLIC_MOD_PORTAL_ENABLED` for Functions and
  builds and redeploy. This also stops the operator clients and the live
  visibility check. Publish a signed catalogue reflecting all hides and
  withdrawals before switching the gallery to signed-only operation.

## Verify without production access

`npm test` exercises the handlers with SQLite, in-memory objects and stubbed
OAuth. Set `OPENGGF_TEST_KIT` to a fetched kit and `OPENGGF_TEST_JDK` to a Java
25 JDK to include the real build sandbox. `npm run build` checks the disabled
site. Set only the public enable flag for a static build of the form. Astro's development server doesn't run
Pages Functions. Before launch, rehearse sign-in, submission, validation,
review, publication and final withdrawal on a separate Pages origin with
test identities, separate storage and a disposable signing key.
