#!/usr/bin/env bash
# update_static_prod.sh — swap the 2bee.app prod static bundle on jamesave. Run by the founder:
#   sudo bash software/2bee.app/docs/cutover/update_static_prod.sh <dist.tar.gz> <sha256>
# Only the static dir changes, then the unit restarts (a few seconds down).
# 🔴 A restart IS needed. The unit bind-mounts the dir (BindReadOnlyPaths=/data/app2bee-prod/static),
# and that mount pins the directory it found at start. After the mv swap the service kept serving the
# old dir, now static.old (measured 2026-11-29 22:58: disk f1ab188b2f, served 9436393056, DYNAMIC).
# Rollback: re-run with the previous tarball, or swap static.old back and restart.
#
# 🔴 The tarball MUST be a dist built by software/backend/scripts/deploy_app_2bee.sh (full run, not
# --build-only), because that run pushes the src-<commit> mirror tag (legal 2026-11-29-15-27-01).
# The script checks only the tarball sha256 you pass; it prints build-info.json before and after.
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
systemctl restart 2bee-app-prod.service
systemctl is-active 2bee-app-prod.service
echo "== previous bundle kept at $BASE/static.old"
