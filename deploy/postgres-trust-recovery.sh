#!/usr/bin/env bash
set -euo pipefail
umask 077

fail() { printf '%s\n' "$*" >&2; exit 1; }

[[ $# == 3 ]] || fail 'Usage: postgres-trust-recovery.sh render-export-after-approval|neon-manifest OUTPUT.gpg PASSPHRASE_FILE'
mode=$1
output=$2
passphrase=$3

case "$mode" in
  render-export-after-approval)
    expected_database=zero_ai_studio_pr115_preview_db
    expected_role=zero_ai_studio_pr115_preview_db_user
    include_rows=true
    ;;
  neon-manifest)
    expected_database=zero_preview_recovery
    expected_role=neondb_owner
    [[ "${PGHOST:-}" == ep-dark-unit-b9gqgsmi.c-7.eu-central-1.aws.neon.tech ]] ||
      fail 'Use the direct, verified Neon recovery endpoint.'
    include_rows=false
    ;;
  *) fail 'Unknown recovery mode.' ;;
esac
[[ "${PGDATABASE:-}" == "$expected_database" && "${PGUSER:-}" == "$expected_role" ]] ||
  fail 'The expected database and login must be configured explicitly.'
[[ "${PGHOST:-}" =~ ^[A-Za-z0-9][A-Za-z0-9.-]+$ && -z "${PGHOSTADDR:-}" &&
   -z "${PGSERVICE:-}" && "${PGSSLMODE:-}" == verify-full ]] ||
  fail 'Use an independently verified direct hostname with TLS verify-full.'
[[ "$output" == /*.gpg && ! -e "$output" && ! -L "$output" ]] ||
  fail 'Use an unused absolute .gpg path in private backup storage.'
[[ -f "$passphrase" && ! -L "$passphrase" && -O "$passphrase" && -s "$passphrase" ]] ||
  fail 'Use a nonempty private passphrase file owned by the operator.'
case "$(stat -c '%a' -- "$passphrase")" in
  400|600) ;;
  *) fail 'Passphrase file permissions must be 0400 or 0600.' ;;
esac

pending=$(mktemp -- "${output}.partial.XXXXXXXX")
trap 'rm -f -- "$pending"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
export PGOPTIONS='-c search_path=pg_catalog -c TimeZone=UTC -c DateStyle=ISO,YMD -c bytea_output=hex'

if ! psql --no-password --no-psqlrc --quiet --tuples-only --no-align \
  --set=ON_ERROR_STOP=1 --set=include_rows="$include_rows" \
  --set=expected_database="$expected_database" --set=expected_role="$expected_role" \
  2>/dev/null <<'SQL' |
\if :include_rows
BEGIN ISOLATION LEVEL REPEATABLE READ READ WRITE;
\else
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
\endif
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
SET LOCAL idle_in_transaction_session_timeout = '30s';
SET LOCAL row_security = off;
SELECT current_database() = :'expected_database'
  AND session_user = :'expected_role' AND current_user = session_user
  AND (SELECT count(*) = 33 AND bool_and(c.relkind = 'r' AND c.relrowsecurity
    AND c.relforcerowsecurity AND c.relowner = to_regrole(session_user))
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'zero_trust' AND c.relkind IN ('r', 'p')) AS verified_target \gset
\if :verified_target
\else
SELECT 1 / 0;
\endif
\if :include_rows
-- These owner-only changes are locked and rolled back within this session.
SELECT format('ALTER TABLE %I.%I NO FORCE ROW LEVEL SECURITY', n.nspname, c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'zero_trust' AND c.relkind = 'r'
ORDER BY c.relname \gexec
\endif
SELECT format($query$
  SELECT jsonb_build_object(
    'table', %L, 'count', count(*),
    'sha256', encode(sha256(convert_to(coalesce(string_agg(
      encode(sha256(convert_to(body::text, 'UTF8')), 'hex'), ''
      ORDER BY encode(sha256(convert_to(body::text, 'UTF8')), 'hex') COLLATE "C"), ''), 'UTF8')), 'hex')
    %s
  )
  FROM (SELECT to_jsonb(t) AS body FROM %I.%I AS t) capture_rows
$query$, c.relname, CASE WHEN :include_rows THEN
  ', ''rows'', coalesce(jsonb_agg(body ORDER BY body::text COLLATE "C"), ''[]''::jsonb)'
  ELSE '' END, n.nspname, c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'zero_trust' AND c.relkind = 'r'
ORDER BY c.relname \gexec
ROLLBACK;
SQL
  gpg --batch --no-symkey-cache --pinentry-mode loopback --passphrase-file "$passphrase" \
    --symmetric --cipher-algo AES256 > "$pending"; then
  fail 'Trust capture failed. Verify the approved endpoint, owner, table inventory and connection.'
fi

if ! gpg --batch --no-symkey-cache --pinentry-mode loopback --passphrase-file "$passphrase" \
  --decrypt -- "$pending" | python3 -c '
import json
import re
import sys

try:
    has_rows = sys.argv[1] == "true"
    expected_fields = {"table", "count", "sha256", "rows"} if has_rows else {"table", "count", "sha256"}
    seen = set()
    for line in sys.stdin:
        entry = json.loads(line)
        name = entry["table"]
        count = entry["count"]
        if (set(entry) != expected_fields or not re.fullmatch(r"[a-z_]+", name)
                or name in seen or type(count) is not int or count < 0
                or not re.fullmatch(r"[a-f0-9]{64}", entry["sha256"])
                or (has_rows and (not isinstance(entry["rows"], list) or len(entry["rows"]) != count))):
            raise ValueError()
        seen.add(name)
    if len(seen) != 33:
        raise ValueError()
except (KeyError, TypeError, ValueError):
    sys.exit("Invalid or incomplete ZERO trust capture.")
' "$include_rows"; then
  fail 'Encrypted trust capture could not be verified.'
fi

ln -T -- "$pending" "$output"
printf 'SHA-256 %s\n' "$(sha256sum < "$pending" | cut -d ' ' -f 1)"
