#!/usr/bin/env bash
# Run this YOURSELF after filling in .env.local. It copies every value in .env.local into the
# Vercel project's Production environment and the GitHub repo's Actions secrets.
# It never prints a secret value.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env.local ] || { echo "No .env.local found"; exit 1; }

missing=()
while IFS='=' read -r key value; do
  [[ -z "$key" || "$key" =~ ^# ]] && continue
  if [[ -z "$value" && "$key" != "PUBLIC_URL" ]]; then missing+=("$key"); fi
done < .env.local
if (( ${#missing[@]} )); then echo "Still empty in .env.local: ${missing[*]}"; exit 1; fi

grep -q '^ALPACA_BASE_URL=https://paper-api.alpaca.markets$' .env.local || { echo "ALPACA_BASE_URL must be the paper URL"; exit 1; }

echo "Pushing variables to Vercel (production)..."
while IFS='=' read -r key value; do
  [[ -z "$key" || "$key" =~ ^# || -z "$value" ]] && continue
  vercel env rm "$key" production --yes >/dev/null 2>&1 || true
  printf '%s' "$value" | vercel env add "$key" production >/dev/null
  echo "  set $key"
done < .env.local

if [ -n "${TICK_URL:-}" ]; then
  echo "Setting GitHub Actions secrets for the backup scheduler..."
  printf '%s' "$TICK_URL" | gh secret set TICK_URL
  grep '^CRON_SECRET=' .env.local | cut -d= -f2- | tr -d '\n' | gh secret set CRON_SECRET
fi
echo "Done. Redeploy with: vercel --prod"
