#!/usr/bin/env bash
# Commit the current GitHub release list to master, which makes Cloudflare Pages rebuild the site.
#   refresh-releases.sh         once
#   refresh-releases.sh --wait  keep checking until the newest release has its Android app. The app is
#                               signed and uploaded by hand a few minutes after the rest of a release.
# Everything is in main() so that bash has read it all before `git reset` can replace this file.
set -euo pipefail

CACHE=src/data/releases.cache.json
TRIES=${TRIES:-60} PAUSE=${PAUSE:-60} RETRY_PAUSE=${RETRY_PAUSE:-10}

# One attempt from the tip of master, so a news post pushed meanwhile can't make our push fail.
attempt() {
  git fetch --quiet origin master && git reset --quiet --hard FETCH_HEAD || return 1
  report=$(node scripts/refresh-cache.mjs) || return 1
  echo "$report"
  git diff --quiet -- "$CACHE" && return 0
  git commit --quiet -m 'chore: refresh releases cache' -- "$CACHE" && git push --quiet origin HEAD:master || return 1
  echo 'Pushed the new release list.'
}

refresh() {
  for try in 1 2 3; do
    attempt && return 0
    echo "::warning::Refresh attempt $try failed."
    sleep "$RETRY_PAUSE"
  done
  return 1
}

main() {
  if [ -z "${CI:-}" ]; then echo 'CI only: this resets the checkout to master.' >&2; exit 2; fi
  if [ "${1:-}" != --wait ]; then refresh; exit; fi
  # The API can still list the previous release for a moment, so look at least three times.
  for ((i = 1; i <= TRIES; i++)); do
    if refresh && [ "$i" -ge 3 ] && [[ $report == *'Android app: yes'* ]]; then exit 0; fi
    sleep "$PAUSE"
  done
  echo '::error::The newest release still has no Android app. The hourly run will pick it up when it arrives.'
  exit 1
}
main "$@"
