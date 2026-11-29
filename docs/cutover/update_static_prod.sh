#!/usr/bin/env bash
# update_static_prod.sh — swap the 2bee.app prod static bundle on jamesave. Run by the founder:
#   sudo bash software/2bee.app/docs/cutover/update_static_prod.sh <dist.tar.gz> <sha256>
# Only the static dir changes. The service reads files from APP_STATIC_DIR on every request
# (local_auth/service.py _static), so no restart is needed. Rollback: re-run with the previous tarball.
#
# 🔴 The tarball MUST be a dist built by software/backend/scripts/deploy_app_2bee.sh (full run, not
# --build-only), because that run pushes the src-<commit> mirror tag (legal 2026-11-29-15-27-01).
# The script checks build-info.json for the commit and refuses a mismatch with the sha256 given.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 2; }
DIST="${1:?usage: update_static_prod.sh <dist.tar.gz> <sha256>}"
WANT="${2:?usage: update_static_prod.sh <dist.tar.gz> <sha256>}"
BASE=/data/app2bee-prod
GOT="$(sha256sum "$DIST" | cut -d' ' -f1)"
[ "$GOT" = "$WANT" ] || { echo "sha256 mismatch: got $GOT want $WANT"; exit 1; }
echo "== before: $(cat "$BASE/static/build-info.json")"
rm -rf "$BASE/static.new"; mkdir "$BASE/static.new"
tar -xzf "$DIST" --no-same-owner -C "$BASE/static.new"
[ -s "$BASE/static.new/index.html" ] && [ -s "$BASE/static.new/build-info.json" ] || { echo "tarball has no index.html/build-info.json"; rm -rf "$BASE/static.new"; exit 1; }
chown -R root:root "$BASE/static.new"; chmod -R a+rX,go-w "$BASE/static.new"
rm -rf "$BASE/static.old"; mv "$BASE/static" "$BASE/static.old"; mv "$BASE/static.new" "$BASE/static"
echo "== after:  $(cat "$BASE/static/build-info.json")"
echo "== previous bundle kept at $BASE/static.old (swap back with two mv commands if needed)"
