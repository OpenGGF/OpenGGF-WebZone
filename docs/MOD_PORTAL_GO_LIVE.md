# Switch on packaging repairs

One session, in this order. Each step works with the one before it, so you can
stop after any of them. Creators see no change until step 6. The background is
in [Fix packaging for the creator](MOD_PORTAL.md#fix-packaging-for-the-creator).

Before you start: the simple form (stage 1) is live and you're signed in to
Cloudflare on the PC that runs the desk. Set these first. The private desk
checkout's README has the values for that PC.

```sh
web=        # a checkout of this branch, up to date, packages installed
desk=       # the live desk checkout
keys=       # the desk's private key folder
jdk=        # a Java 25 JDK
project=    # the Cloudflare Pages project
db=         # the name wrangler shows for MOD_DB:  bunx wrangler@4 d1 list
checker=    # user@host of the validation host
release=    # the folder there that its service runs from
```

## 1. Update the review desk

It works with today's site and does nothing new yet.

```sh
cd "$desk"
rm state/LIVE                                    # the poller stops at its next run
systemctl --user is-active moddesk.service       # wait for "inactive"
git status --short                               # expect nothing
git tag before-packaging
cp -a runtime/java runtime/java.before && cp -a runtime/java-mod-build.mjs runtime/java-mod-build.mjs.before
git merge --ff-only feature/ai-packaging-desk
cp -r "$web/scripts/java" "$web/scripts/java-mod-build.mjs" "$web/scripts/mod-repair.mjs" runtime/
(cd "$web" && node node_modules/rolldown/bin/cli.mjs scripts/java/repair-child.mjs -p node -f esm \
  --transform.define __SONIC_CD_OUT__:true -o "$desk/runtime/repair-child.mjs")
```

Add “or packaging fix” to the standing instruction of the desk's T3 webhook:
*Prepare only the private review, failed-check notice **or packaging fix** for
the batch named in the webhook.*

**Check**

```sh
python3 -I test_desk.py && python3 test_notice.py
python3 -I review.py probe                       # "Network unreachable, home absent, no audio device"
touch state/LIVE && sleep 70
journalctl --user -u moddesk.service -u openggf-modnotice.service --since -2min   # no "deferred"
```

**Roll back**

```sh
rm state/LIVE; git reset --keep before-packaging
rm -r runtime/java runtime/java-mod-build.mjs
mv runtime/java.before runtime/java && mv runtime/java-mod-build.mjs.before runtime/java-mod-build.mjs
touch state/LIVE
```

## 2. Add the database table

It only adds a table. The site that's live keeps working.

```sh
cd "$web"
bunx wrangler@4 d1 export "$db" --remote --output ~/openggf-mods-before-packaging.sql   # private, keep off Git
bunx wrangler@4 d1 execute "$db" --remote --file migrations/0004_packaging.sql
```

**Check** — one row, and the page still lists the queue:

```sh
bunx wrangler@4 d1 execute "$db" --remote --command "SELECT name FROM sqlite_master WHERE name='packaging'"
curl -s -o /dev/null -w '%{http_code}\n' https://openggf.com/api/mods/dashboard          # 200
```

**Roll back** — nothing to do. Leave the empty table.

## 3. Deploy the site with packaging off

```sh
gh pr ready 27 --repo OpenGGF/OpenGGF-WebZone
gh pr merge 27 --repo OpenGGF/OpenGGF-WebZone --merge      # this deploys openggf.com
```

**Check** when the deployment is done: the same `curl` gives 200, sign in, the
form opens, and the moderator queue shows what it showed before. A Java project
without a JAR is still asked for its JAR.

**Roll back** — in Cloudflare Pages, open the previous deployment and choose
**Rollback**. Safe until step 6.

## 4. Update the checker

The new checker does the same as the old one until the site says packaging is on.
Copy exactly these files. The data-pack check needs only `mod-portal.mjs` and `src/lib`.

```sh
cd "$web"
tar czf /tmp/openggf-checker.tgz scripts/mod-portal.mjs scripts/java-mods.mjs \
  scripts/java/{archive,manifest,class-file,inspect,inspect-child}.mjs \
  src/lib/{java-submission,mod-submission,mod-catalogue}.ts
scp /tmp/openggf-checker.tgz "$checker:"
ssh "$checker" "cp -a '$release' '$release.before' && tar xzf openggf-checker.tgz -C '$release'"
```

If that host keeps numbered releases, unpack into a new one and switch to it instead.
Its service has to allow the same requests as before. There are no new ones.

**Check** — its next pass finishes without errors, for data packs and Java.

**Roll back** — switch to the old folder. Do step 7 first if packaging is on.

## 5. Give the site and the desk the repair key

The key can only send a repaired copy of a mod that's waiting for one.

```sh
umask 077; key=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n')
printf %s "$key" > "$keys/repair-token"
printf %s "$key" | bunx wrangler@4 pages secret put MOD_REPAIR_TOKEN --project-name "$project"
unset key
```

It takes effect with the deployment in step 6.

**Check** — `stat -c '%a %s' "$keys/repair-token"` gives `600 43`.

**Roll back** — delete the file and `bunx wrangler@4 pages secret delete MOD_REPAIR_TOKEN --project-name "$project"`.

## 6. Switch it on

```sh
printf true | bunx wrangler@4 pages secret put MOD_PACKAGING_ENABLED --project-name "$project"
```

Then open the newest production deployment in Cloudflare Pages and choose
**Retry deployment**, so it picks up both values.

**Check** the whole path with one broken mod of your own. Pause the Discord
notices first, or it gets announced.

```sh
rm "$desk/state/NOTICE"
work=$(mktemp -d); kit="$desk/runtime/kit"
"$jdk/bin/java" -cp "$kit/engine.jar:$kit/sdk.jar" com.openggf.tools.modsdk.GgfModCli \
  init "$work/mod" --id packaging-test --kind music --game s2
sed -i '/^dependencies/d; s/^version: .*/version: 1.0/' "$work/mod/src/main/resources/META-INF/openggf-mod.yaml"
(cd "$work" && python3 -m zipfile -c packaging-test.zip mod)
```

1. Choose `packaging-test.zip` in the form. It says there's something to tidy up
   and that you don't need to do anything. Send it.
2. After the checker's next pass, **Your submissions** says **With us** and the
   moderator queue says **Packaging to fix**.
3. Within a minute `ls "$desk"/repairs/*/0` shows `sent` and `result`.
4. After the next pass it's an ordinary review. The review shows the changes and
   the diff, and the desk thread wakes for it once.
5. Cancel it under **Your submissions**, then `touch "$desk/state/NOTICE"` and
   delete `$work`.

## 7. Switch it off

This is the rollback once creators have used it. Nobody has to send anything again.

```sh
bunx wrangler@4 pages secret delete MOD_PACKAGING_ENABLED --project-name "$project"
```

Then **Retry deployment**. New failures go back to the creator as they did before.
Projects already accepted without a JAR still get their check and review. Mods that
wait for a repair stay in the moderator queue. The desk can't send copies while it's
off, so it reports `submission deferred` each minute until you decide them, switch
packaging back on or stop the desk.

Keep the new site and the new checker while it's off. The older checker can't read
a project that came without a JAR, so before going back to either, make sure none is
waiting for a check:

```sh
bunx wrangler@4 d1 execute "$db" --remote --command \
  "SELECT count(*) FROM java_submissions WHERE state IN ('uploading','checking') AND files LIKE '[null%'"
```

## Rehearsed on 30 December 2026

`scripts/rehearse-packaging.mjs` runs the built site, its Functions, a local
database and storage, both checkers, the desk and the form in Chromium on one PC
with no network. **Today's site** is what creators get now for the same files.
Every mod that reached review could also be built or repacked by the desk.

| What the creator sent | Today's site | Older page, new server | New form |
| --- | --- | --- | --- |
| The form has another version than the JAR | returned | repaired, review | review |
| The JAR is from an older build than the source | returned | review | review |
| The form has another game than the mod | returned | repaired, review | review |
| A music pack whose manifest lacks two lines | returned | repaired, review | repaired, review |
| A reskin sent as its project, pictures not converted | returned | repaired, review | repaired, review |
| `gradle-wrapper.jar` in the source | returned | repaired, review | review |
| Compiled files in the source | returned | repaired, review | review |
| The whole project folder with its build output | refused | repaired, review | review |
| A data pack with typos in its manifest | returned | repaired, review | repaired, review |
| A project with no JAR | refused | review | review |
| A version number that is already out | refused | refused | repaired, review |

The first seven are the shapes that failed on the live site in its first days.
The one refusal is an old page left open. Reloading it gives the new form.
