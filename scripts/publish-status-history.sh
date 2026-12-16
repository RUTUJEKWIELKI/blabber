#!/usr/bin/env bash
# Publish only generated, public status measurements to a dedicated branch.
set -euo pipefail

ref='refs/heads/status-history'
marker='.incommon-status-history'
state=$(mktemp -d)
trap 'rm -rf -- "$state"' EXIT
printf 'incommon-public-status-history-v1\n' >"$state/marker"

previous=''
if remote=$(git ls-remote --exit-code origin "$ref"); then
  previous=${remote%%$'\t'*}
  git fetch --no-tags --depth=1 origin "$ref"
  if [[ $(git rev-parse FETCH_HEAD) != "$previous" ]]; then
    echo 'The status history branch moved during fetch; refusing to publish.' >&2
    exit 1
  fi
  if ! git show "$previous:$marker" | cmp -s - "$state/marker"; then
    echo 'Existing status-history branch is not marked for this collector; refusing to publish.' >&2
    exit 1
  fi
  git show "$previous:history.json" >"$state/previous.json"
else
  rc=$?
  if [[ "$rc" != '2' ]]; then
    echo 'Could not verify the status history branch; refusing to publish.' >&2
    exit "$rc"
  fi
fi

node scripts/status-history.mjs "$state/previous.json" "$state/next.json"
[[ -s "$state/next.json" ]] || exit 0

# No branch checkout, worktree mutation, force push or default branch update.
# The publication tree contains only the generated data and opt-out config,
# and the current data commit is its parent for a non-force push.
export GIT_INDEX_FILE="$state/index"
git read-tree --empty
add_file() {
  local digest
  digest=$(git hash-object -w "$1")
  git update-index --add --cacheinfo "100644,$digest,$2"
}
add_file "$state/marker" "$marker"
add_file "$state/next.json" 'history.json'
printf '%s\n' '{"git":{"deploymentEnabled":{"status-history":false}}}' >"$state/vercel.json"
add_file "$state/vercel.json" 'vercel.json'
add_file "$state/vercel.json" 'apps/status/vercel.json'

tree=$(git write-tree)
parents=()
if [[ -n "$previous" ]]; then parents=(-p "$previous"); fi
commit=$(git -c user.name='github-actions[bot]' \
  -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  commit-tree "$tree" "${parents[@]}" -m 'Record public incommon status observation [skip ci]')
git push origin "$commit:$ref"
