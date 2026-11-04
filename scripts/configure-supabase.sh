#!/usr/bin/env bash
# Applies the app's Supabase settings with the Management API, using the token saved by `supabase login`.
# Usage: scripts/configure-supabase.sh <project-ref> <site-url>
set -euo pipefail
REF="${1:?project ref}"; SITE="${2:?site url, e.g. https://portal.amkorholdings.com}"
cd "$(dirname "$0")/.."
TOKEN_FILE="$HOME/.supabase/access-token"
[ -f "$TOKEN_FILE" ] || { echo "Run 'supabase login' first"; exit 1; }
API="https://api.supabase.com/v1/projects/$REF"
auth() { curl -sS -H "Authorization: Bearer $(cat "$TOKEN_FILE")" -H "Content-Type: application/json" "$@"; }

echo "== Running migrations"
for f in supabase/migrations/*.sql; do
  echo "-- $f"
  python3 - "$f" <<'PY' > /tmp/q.json
import json,sys; print(json.dumps({"query": open(sys.argv[1]).read()}))
PY
  out=$(auth -X POST "$API/database/query" --data @/tmp/q.json)
  echo "$out" | head -c 300; echo
  echo "$out" | grep -qi '"message"' && { echo "!! migration failed"; exit 1; }
done

echo "== Auth settings"
python3 - "$SITE" <<'PY' > /tmp/auth.json
import json,sys
site=sys.argv[1]
t=lambda n: open(f"supabase/email-templates/{n}.html").read()
print(json.dumps({
  "site_url": site,
  "uri_allow_list": f"{site}/**,https://*.vercel.app/**,http://localhost:3000/**",
  "mailer_subjects_confirmation": "Confirm your Amkor Holdings account",
  "mailer_templates_confirmation_content": t("confirm-signup"),
  "mailer_subjects_invite": "Your Amkor Holdings resident portal",
  "mailer_templates_invite_content": t("invite"),
  "mailer_subjects_magic_link": "Sign in to Amkor Holdings",
  "mailer_templates_magic_link_content": t("magic-link"),
  "mailer_subjects_recovery": "Reset your Amkor Holdings password",
  "mailer_templates_recovery_content": t("recovery"),
}))
PY
auth -X PATCH "$API/config/auth" --data @/tmp/auth.json | python3 -c "import json,sys; d=json.load(sys.stdin); print({k:d.get(k) for k in ('site_url','uri_allow_list','mailer_subjects_invite')})"
echo "done"
