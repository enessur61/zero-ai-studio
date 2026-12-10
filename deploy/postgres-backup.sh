#!/usr/bin/env bash
# Run only from a trusted host already authorized to reach PostgreSQL.
set -euo pipefail
umask 077

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

check_passphrase() {
  [[ -f "$1" && ! -L "$1" && -O "$1" && -s "$1" ]] ||
    fail 'A private, non-empty passphrase file owned by the operator is required.'
  case "$(stat -c '%a' -- "$1")" in
    400|600) ;;
    *) fail 'Passphrase file permissions must be 0400 or 0600.' ;;
  esac
}

decrypt() {
  gpg --batch --no-symkey-cache --pinentry-mode loopback --passphrase-file "$2" \
    --decrypt -- "$1"
}

verify_archive() {
  # Render the full archive as SQL into /dev/null. No database connection is made.
  decrypt "$1" "$2" | pg_restore --exit-on-error --file=/dev/null
}

archive_sha256() {
  sha256sum < "$1" | cut -d ' ' -f 1
}

case "${1:-}" in
  create)
    [[ $# -eq 4 ]] || fail 'Usage: postgres-backup.sh create EXPECTED_DATABASE OUTPUT.gpg PASSPHRASE_FILE'
    expected=$2
    output=$3
    passphrase=$4
    [[ "$expected" =~ ^[A-Za-z0-9_][A-Za-z0-9_-]{0,62}$ && "${PGDATABASE:-}" == "$expected" ]] ||
      fail 'PGDATABASE must be the independently verified database name.'
    [[ -n "${PGHOST:-}" && "${PGSSLMODE:-}" == verify-full ]] ||
      fail 'PGHOST and PGSSLMODE=verify-full are required.'
    [[ "$output" == /*.gpg && ! -e "$output" && ! -L "$output" ]] ||
      fail 'Use an unused absolute .gpg path in private backup storage.'
    check_passphrase "$passphrase"

    export PGOPTIONS='-c default_transaction_read_only=on'
    actual=$(psql --no-password --no-psqlrc --tuples-only --no-align --set=ON_ERROR_STOP=1 \
      --command='SELECT current_database()' 2>/dev/null) ||
      fail 'Could not verify the PostgreSQL target.'
    [[ "$actual" == "$expected" ]] || fail 'PostgreSQL target does not match the expected database.'

    pending=$(mktemp -- "${output}.partial.XXXXXXXX")
    trap 'rm -f -- "$pending"' EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM
    if ! pg_dump --no-password --format=custom --no-owner --no-acl 2>/dev/null |
      gpg --batch --no-symkey-cache --pinentry-mode loopback --passphrase-file "$passphrase" \
        --symmetric --cipher-algo AES256 > "$pending"; then
      fail 'Encrypted PostgreSQL export failed.'
    fi
    verify_archive "$pending" "$passphrase" || fail 'Encrypted archive verification failed.'
    checksum=$(archive_sha256 "$pending")
    # Keep a verified archive only. Hard-link publication cannot overwrite an existing backup.
    ln -T -- "$pending" "$output"
    printf 'SHA-256 %s\n' "$checksum"
    ;;
  verify)
    [[ $# -eq 4 ]] || fail 'Usage: postgres-backup.sh verify ARCHIVE.gpg PASSPHRASE_FILE EXPECTED_SHA256'
    archive=$2
    passphrase=$3
    checksum=$4
    [[ "$checksum" =~ ^[a-fA-F0-9]{64}$ && -f "$archive" ]] ||
      fail 'An existing archive and its recorded SHA-256 are required.'
    check_passphrase "$passphrase"
    [[ "$(archive_sha256 "$archive")" == "${checksum,,}" ]] || fail 'Encrypted archive checksum mismatch.'
    verify_archive "$archive" "$passphrase" || fail 'Encrypted archive verification failed.'
    printf '%s\n' 'Archive verified without writing to a database.'
    ;;
  *) fail 'Usage: postgres-backup.sh create|verify ...' ;;
esac
