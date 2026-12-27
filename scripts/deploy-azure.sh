#!/usr/bin/env bash
# Creates the Azure resources (first run) and deploys the current commit. Safe to run again.
# Secrets are read from .env.production, which git ignores, and stored as App Service settings.
set -euo pipefail
cd "$(dirname "$0")/.."

RG=ndr-rescue-rg
REGION=${REGION:-indiasouthcentral}
APP=${APP:-dellivery-ndr-rescue}
DB=${DB:-dellivery-ndr-rescue-db}
PLAN=ndr-rescue-plan
SECRETS=.env.production

[ -z "$(git status --porcelain)" ] || { echo "Commit your changes first: this deploys the last commit."; exit 1; }
[ -f "$SECRETS" ] || { echo "Create $SECRETS first (see README)."; exit 1; }
umask 077

for ns in Microsoft.Web Microsoft.DBforPostgreSQL; do az provider register -n "$ns" --wait; done
az group create -n "$RG" -l "$REGION" -o none

if ! az postgres flexible-server show -g "$RG" -n "$DB" -o none 2>/dev/null; then
  # The password is saved before the server is made, so a failed run can be repeated.
  grep -q '^DATABASE_URL=' "$SECRETS" || echo "DATABASE_URL=postgres://ndradmin:$(openssl rand -hex 24)@$DB.postgres.database.azure.com:5432/postgres?sslmode=verify-full" >> "$SECRETS"
  PASSWORD=$(sed -n 's#^DATABASE_URL=postgres://ndradmin:\([^@]*\)@.*#\1#p' "$SECRETS")
  # 0.0.0.0 lets other Azure services in, not the whole internet. TLS and the password are still needed.
  az postgres flexible-server create -g "$RG" -n "$DB" -l "$REGION" --tier Burstable --sku-name Standard_B1ms \
    --storage-size 32 --version 17 --admin-user ndradmin --admin-password "$PASSWORD" --public-access 0.0.0.0 --yes -o none
fi

az appservice plan show -g "$RG" -n "$PLAN" -o none 2>/dev/null || az appservice plan create -g "$RG" -n "$PLAN" -l "$REGION" --is-linux --sku B1 -o none
az webapp show -g "$RG" -n "$APP" -o none 2>/dev/null || az webapp create -g "$RG" -p "$PLAN" -n "$APP" --runtime "NODE:24-lts" -o none
az webapp update -g "$RG" -n "$APP" --https-only true --client-affinity-enabled false -o none
az webapp config set -g "$RG" -n "$APP" --always-on true --startup-file "node src/server.js" --min-tls-version 1.2 -o none

# Settings travel in a file, not on the command line, where other processes could read them.
SETTINGS=$(mktemp); BUILD=$(mktemp -d); trap 'rm -rf "$SETTINGS" "$BUILD"' EXIT
node -e '
  const env = require("util").parseEnv(require("fs").readFileSync(process.argv[1], "utf8"));
  Object.assign(env, { NODE_ENV: "production", SCM_DO_BUILD_DURING_DEPLOYMENT: "false" });
  process.stdout.write(JSON.stringify(Object.entries(env).filter(([, v]) => v).map(([name, value]) => ({ name, value, slotSetting: false }))));
' "$SECRETS" > "$SETTINGS"
az webapp config appsettings set -g "$RG" -n "$APP" --settings "@$SETTINGS" -o none

git archive HEAD | tar -x -C "$BUILD"
(cd "$BUILD" && npm ci --silent && npm run build --silent && npm prune --omit=dev --silent && zip -qr app.zip . -x 'test/*' '.github/*')
STARTED=$(date -u +%Y-%m-%dT%H:%M:%S)
# Saving settings restarts the upload service, which can cut this connection after the upload has landed.
# So on an error, wait for Azure's own record of the newest deployment: 4 means success, 3 means failed.
if ! az webapp deploy -g "$RG" -n "$APP" --type zip --src-path "$BUILD/app.zip" -o none; then
  echo "The upload reported an error; checking Azure's deployment record."
  for _ in $(seq 24); do
    STATUS=$(az webapp log deployment list -g "$RG" -n "$APP" --query "[?received_time>='$STARTED'] | [0].status" -o tsv 2>/dev/null || true)
    case "$STATUS" in 4) break ;; 3) echo "Deployment failed."; exit 1 ;; esac
    sleep 5
  done
  [ "$STATUS" = 4 ] || { echo "Azure has no successful deployment on record. Run this again."; exit 1; }
fi

HOST=$(az webapp show -g "$RG" -n "$APP" --query defaultHostName -o tsv)
for _ in $(seq 30); do curl -fsS -m 10 "https://$HOST/healthz" && { echo; echo "Live: https://$HOST"; exit 0; }; sleep 5; done
echo "Deployed, but https://$HOST/healthz is not answering yet. See: az webapp log tail -g $RG -n $APP"; exit 1
