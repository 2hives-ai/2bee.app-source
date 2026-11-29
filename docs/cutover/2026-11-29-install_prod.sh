#!/usr/bin/env bash
# Prod 2bee.app passkey service on jamesave. Founder order 2026-11-29 ("do it now!"), written by 2bee_app.
# Mirrors the stage install (2bee-app-auth) with cyber 14-34-31 conditions 1-3 and 6:
#   own user app2bee-prod, own Postgres CLUSTER (role names are fixed in schema.sql and roles are
#   cluster-wide, so a prod DB in the stage cluster would share and reset stage's roles), own socket,
#   own body dir; tunnel = the cf-2bee tunnel (User=cf-2bee); data copied from AWS read-only.
# It does NOT touch DNS. 2bee.app keeps resolving to CloudFront until a separate API call.
# Idempotent: re-running skips what exists. Any failed check exits non-zero and stops.
#   sudo bash install_prod.sh <repo-root> <dist-tarball> <scratch-dir>
set -euo pipefail
REPO="${1:-/home/gbacs/hives/2bee.farm}"; DIST="${2:-/home/gbacs/2bee-app-stage/2bee-app-dist-9436393056.tar.gz}"; OUT="${3:-/tmp/claude-1000/-home-gbacs-hives-2bee-farm-software-2bee-app/e75626a4-8b2f-4416-a4ce-3dee4250fb6e/scratchpad}"
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 2; }
U=app2bee-prod; BASE=/data/app2bee-prod; ETC=/etc/app2bee-prod
PGV=18; PGC=app2beeprod; PGPORT=5433; PGDATA=/data/app2bee-prod-pg; PGSOCK=/run/postgresql-app2bee-prod
DB=app2bee_prod; UNIT=2bee-app-prod.service; RUN=/run/app2bee-prod; SOCK=$RUN/app.sock
CF=/etc/cf-2bee/config.yml
step() { echo; echo "== $*"; }
fail() { echo "FAILED: $*"; exit 1; }

step "0. inputs"
echo "$DIST sha256: $(sha256sum "$DIST" | cut -d' ' -f1)"
tar -xOzf "$DIST" ./build-info.json; echo
git -C "$REPO" rev-parse HEAD

step "1. service user (cyber condition 1: not the stage user)"
id "$U" >/dev/null 2>&1 || useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin --no-create-home "$U"
usermod -aG "$U" cf-2bee           # the tunnel user is the ONLY other member of the socket's group
id "$U"; id cf-2bee

step "2. own Postgres cluster $PGV/$PGC on a unix socket only"
echo "d $PGSOCK 0755 postgres postgres -" > /etc/tmpfiles.d/postgresql-app2bee-prod.conf
systemd-tmpfiles --create /etc/tmpfiles.d/postgresql-app2bee-prod.conf
if ! pg_lsclusters -h | awk '{print $1"/"$2}' | grep -qx "$PGV/$PGC"; then
  pg_createcluster "$PGV" "$PGC" -p "$PGPORT" -d "$PGDATA" -s "$PGSOCK" -- --auth-local=peer --auth-host=reject
fi
conf=/etc/postgresql/$PGV/$PGC
sed -i "s|^#\?listen_addresses.*|listen_addresses = ''|" "$conf/postgresql.conf"
cat > "$conf/pg_hba.conf" <<HBA
# 2bee.app prod: unix socket only. postgres by peer; the two app roles by password on the app DB; nothing else.
local all             postgres                     peer
local $DB      app_auth_api,app_auth_cli    scram-sha-256
local all             all                          reject
HBA
systemctl enable --now "postgresql@$PGV-$PGC"
systemctl restart "postgresql@$PGV-$PGC"
pg_lsclusters | grep -E "$PGC" || fail "cluster not listed"

step "3. code + venv (root-owned, read-only to the service)"
mkdir -p "$BASE"/{app,static,bodies} "$ETC"
chown "$U:$U" "$BASE/bodies"; chmod 0700 "$BASE/bodies"
rm -rf "$BASE/app.new"; mkdir "$BASE/app.new"
git -C "$REPO" archive HEAD software/backend/local_auth software/backend/deploy_local_auth software/backend/scripts/app_users.py \
  | tar -x -C "$BASE/app.new" --strip-components=2
rm -rf "$BASE/app"; mv "$BASE/app.new" "$BASE/app"
[ -x "$BASE/venv/bin/waitress-serve" ] || {
  python3 -m venv "$BASE/venv"
  "$BASE/venv/bin/pip" install -q --require-hashes --no-deps -r "$BASE/app/local_auth/requirements.lock"; }
# Operator venv for the AWS copy only (boto3). Root-only; the service never gets boto3.
[ -x "$BASE/opvenv/bin/python" ] || {
  python3 -m venv "$BASE/opvenv"
  "$BASE/opvenv/bin/pip" install -q --require-hashes --no-deps -r "$BASE/app/local_auth/requirements.lock"
  "$BASE/opvenv/bin/pip" install -q --require-hashes --no-deps -r "$BASE/app/local_auth/requirements-ship.lock"; }
chmod 0700 "$BASE/opvenv"
"$BASE/venv/bin/python" -m pip list 2>/dev/null | grep -iE 'webauthn|psycopg|waitress|boto3' || true

step "4. static bundle"
rm -rf "$BASE/static.new"; mkdir "$BASE/static.new"; tar -xzf "$DIST" --no-same-owner -C "$BASE/static.new"
# --no-same-owner: as root, tar keeps the archive's owner (gbacs, who built it), so the service user's "root-owned,
# must not be able to write what it serves" rule broke on 29 Nov (home 15-25-46 found it and chowned to root).
chown -R root:root "$BASE/static.new"
rm -rf "$BASE/static"; mv "$BASE/static.new" "$BASE/static"; chmod -R a+rX,go-w "$BASE/static"
cat "$BASE/static/build-info.json"; echo

step "5. database, roles, DSNs (passwords generated here, never printed)"
if [ ! -s "$ETC/dsn" ]; then
  t=$(mktemp -d); chown postgres "$t"; chmod 0700 "$t"
  head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' > "$t/api"; head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' > "$t/cli"
  chown postgres "$t"/*; chmod 0400 "$t"/*
  sudo -u postgres env PGHOST="$PGSOCK" PGPORT="$PGPORT" bash "$BASE/app/deploy_local_auth/provision_db.sh" "$DB" "$t/api" "$t/cli"
  ( umask 077
    echo "host=$PGSOCK port=$PGPORT dbname=$DB user=app_auth_api password=$(cat "$t/api")" > "$ETC/dsn"
    echo "host=$PGSOCK port=$PGPORT dbname=$DB user=app_auth_cli password=$(cat "$t/cli")" > "$ETC/dsn-cli" )
  chmod 0400 "$ETC/dsn" "$ETC/dsn-cli"; rm -rf "$t"
fi
ls -l "$ETC"

step "6. unit $UNIT (from the repo template, names and origin replaced, device ingest left out)"
sed -e 's#app2bee-auth#app2bee-prod#g' \
    -e 's#/run/postgresql-app2bee\([^-]\|$\)#/run/postgresql-app2bee-prod\1#g' \
    -e 's#APP_AUTH_RP_ID=stage\.2bee\.app#APP_AUTH_RP_ID=2bee.app#' \
    -e 's#APP_AUTH_ORIGIN=https://stage\.2bee\.app#APP_AUTH_ORIGIN=https://2bee.app#' \
    -e 's#^Description=.*#Description=2bee.app passkey sign-in (PRODUCTION, RP 2bee.app)#' \
    -e 's#^After=.*#After=network.target postgresql@18-app2beeprod.service#' \
    -e '/APP_DEVICE_/d' -e '/device-dsn/d' \
    "$BASE/app/deploy_local_auth/2bee-app-auth.service" > /etc/systemd/system/$UNIT
grep -nE 'stage|app2bee-auth|postgresql-app2bee([^-]|$)' /etc/systemd/system/$UNIT | grep -v '^\s*[0-9]*:#' && fail "unit still names stage" || true
grep -E '^(User|Environment=APP_AUTH|ExecStart|LoadCredential|BindReadOnlyPaths|ReadWritePaths)' /etc/systemd/system/$UNIT
# Filesystem drop-in (cyber 15-23-31 point 2, 15-28-52 point 4; backend 15-30-12): hide every other tree, bind back only
# this service's own. Installed BEFORE the first start, so a rebuild never runs a single request without it.
FSH="$BASE/app/deploy_local_auth/2bee-app-prod.fs-harden.conf"
[ -s "$FSH" ] || fail "missing $FSH (backend 2764fe7376 or later is required)"
install -d -m 755 /etc/systemd/system/$UNIT.d
install -m 644 "$FSH" /etc/systemd/system/$UNIT.d/fs-harden.conf
echo "fs-harden.conf sha256: $(sha256sum /etc/systemd/system/$UNIT.d/fs-harden.conf | cut -d' ' -f1)"
systemctl daemon-reload
systemctl enable "$UNIT"; systemctl restart "$UNIT"
for i in $(seq 1 20); do [ -S "$SOCK" ] && break; sleep 0.5; done
systemctl is-active "$UNIT" || { journalctl -u "$UNIT" -n 30 --no-pager; fail "unit not active"; }

step "7. socket checks (cyber condition 2)"
stat -c '%A %U:%G %n' "$RUN" "$SOCK"
[ "$(stat -c %a "$RUN")" = 750 ] || fail "run dir mode is not 750"
[ "$(stat -c %G "$RUN")" = "$U" ] || fail "run dir group is not $U"
sm=$(stat -c %a "$SOCK"); [ "$sm" = 660 ] || [ "$sm" = 600 ] || fail "socket mode $sm"
if sudo -u gbacs curl -s -m 5 --unix-socket "$SOCK" http://x/api/auth/session >/dev/null 2>&1; then fail "gbacs reached the prod socket"; fi
echo "ok: gbacs is refused at the prod socket"
r=$(sudo -u cf-2bee curl -s -m 5 -H 'Host: 2bee.app' -o /dev/null -w '%{http_code} %{content_type}' --unix-socket "$SOCK" http://x/api/auth/session)
echo "cf-2bee -> /api/auth/session: $r"; case "$r" in "401 application/json"*) ;; *) fail "expected 401 JSON";; esac

step "8. plant test on the prod unit (sandbox read from the unit file)"
sed -e 's#app2bee-auth#app2bee-prod#g' -e 's#/run/postgresql-app2bee\([^-]\|$\)#/run/postgresql-app2bee-prod\1#g' \
  "$BASE/app/deploy_local_auth/plant_test.sh" > "$OUT/plant_test_prod.sh"
set +e; bash "$OUT/plant_test_prod.sh" /etc/systemd/system/$UNIT; prc=$?; set -e
echo "plant_test exit $prc"; [ "$prc" = 0 ] || fail "plant test not clean (exit $prc)"

step "9. tunnel ingress 2bee.app on the cf-2bee tunnel (cyber condition 3). DNS is NOT changed here."
systemctl cat cloudflared-2bee-stage.service | grep -E '^User='
if ! grep -q 'hostname: 2bee.app$' "$CF"; then
  cp -a "$CF" "$CF.bak-prod-$(date +%Y%m%d%H%M%S)"
  python3 - "$CF" <<'PY'
import sys; p=sys.argv[1]; s=open(p).read()
add="  - hostname: 2bee.app\n    service: unix:/run/app2bee-prod/app.sock\n"
i=s.index("  - service: http_status:404"); open(p,"w").write(s[:i]+add+s[i:])
PY
fi
# The tunnel unit grants socket access through SupplementaryGroups, not /etc/group: add the prod group, and hide the
# prod Postgres socket from the tunnel as the stage one already is.
mkdir -p /etc/systemd/system/cloudflared-2bee-stage.service.d
cat > /etc/systemd/system/cloudflared-2bee-stage.service.d/prod-2bee-app.conf <<'DROP'
[Service]
SupplementaryGroups=app2bee-prod
InaccessiblePaths=-/run/postgresql-app2bee-prod
DROP
systemctl daemon-reload
cloudflared tunnel --config "$CF" ingress validate
cloudflared tunnel --config "$CF" ingress rule https://2bee.app/
cloudflared tunnel --config "$CF" ingress rule https://stage.2bee.app/
systemctl restart cloudflared-2bee-stage.service; sleep 3; systemctl is-active cloudflared-2bee-stage.service

step "10. header parity (cyber condition 5): CloudFront today vs this instance"
curl -sI https://2bee.app/ | tr -d '\r' | grep -iE '^(content-security-policy|strict-transport-security|x-frame-options|referrer-policy|permissions-policy|x-content-type-options|cache-control):' | sort > "$OUT/hdr-cloudfront.txt"
sudo -u cf-2bee curl -sI -H 'Host: 2bee.app' --unix-socket "$SOCK" http://x/ | tr -d '\r' | grep -iE '^(content-security-policy|strict-transport-security|x-frame-options|referrer-policy|permissions-policy|x-content-type-options|cache-control):' | sort > "$OUT/hdr-jamesave.txt"
diff "$OUT/hdr-cloudfront.txt" "$OUT/hdr-jamesave.txt" || true
chmod a+r "$OUT"/hdr-*.txt

step "11. data (cyber condition 6): admins from Cognito, then documents; AWS read only"
AWSENV=(env HOME=/home/gbacs AWS_CONFIG_FILE=/home/gbacs/.aws/config AWS_SHARED_CREDENTIALS_FILE=/home/gbacs/.aws/credentials)
CLI_DSN="$(cat "$ETC/dsn-cli")"
# The document copy uses the API role: schema_docs.sql grants app_docs only to app_auth_api, not to app_auth_cli.
API_DSN="$(cat "$ETC/dsn")"
cd "$BASE/app"
"${AWSENV[@]}" APP_AUTH_CLI_DSN="$CLI_DSN" "$BASE/opvenv/bin/python" scripts/app_users.py import-from-cognito --profile 696
"${AWSENV[@]}" APP_AUTH_CLI_DSN="$CLI_DSN" "$BASE/opvenv/bin/python" scripts/app_users.py list
dry=$("${AWSENV[@]}" APP_AUTH_CLI_DSN="$API_DSN" "$BASE/opvenv/bin/python" -m local_auth.migrate_docs \
      --bucket two-bee-app-docs-696616821268 --body-dir "$BASE/bodies")
echo "$dry"
python3 -c "import json,sys;d=json.loads(sys.argv[1]);sys.exit(0 if d['body_missing']==0 and d['skipped_unknown_kind']==0 else 1)" "$dry" \
  || fail "dry run shows missing bodies or unknown kinds; not applying"
"${AWSENV[@]}" APP_AUTH_CLI_DSN="$API_DSN" "$BASE/opvenv/bin/python" -m local_auth.migrate_docs \
      --bucket two-bee-app-docs-696616821268 --body-dir "$BASE/bodies" --apply
chown -R "$U:$U" "$BASE/bodies"
# local census: kind#doc version sha256(data as stored), plus a canonical-JSON hash so a re-serialisation shows as such
APP_AUTH_CLI_DSN="$API_DSN" "$BASE/opvenv/bin/python" - > "$OUT/census-local.txt" <<'PY'
import os, json, hashlib, psycopg
c = psycopg.connect(os.environ["APP_AUTH_CLI_DSN"])
for kind, doc, ver, data in c.execute("select kind, doc_id, version, data_json from app_docs.docs order by kind||'#'||doc_id"):
    raw = data or ""
    canon = json.dumps(json.loads(raw), sort_keys=True, separators=(",", ":")) if raw else ""
    print(f"{kind}#{doc}", ver, hashlib.sha256(raw.encode()).hexdigest(), hashlib.sha256(canon.encode()).hexdigest())
PY
chmod a+r "$OUT/census-local.txt"; wc -l < "$OUT/census-local.txt"

step "DONE. prod instance up, tunnel route in place, data copied. DNS still on CloudFront."
