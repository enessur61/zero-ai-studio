#!/bin/sh
# Offline, read-only verification of the encrypted ZERO Preview archive.
# No database connection, no restore, no cloud/provider call.
# A temporary plaintext copy is placed only in a private local directory
# and removed on normal exit, errors and catchable termination signals.
set -eu
umask 077

if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then
  echo 'NUTZUNG: sh verify-zero-backup.sh /pfad/ZERO_NEON_FINAL_*.age [/root/zero_backup_identity.txt]' >&2
  exit 2
fi
ARCHIVE=$1
IDENTITY=${2:-/root/zero_backup_identity.txt}

fail() { printf 'BACKUP_PRUEFUNG_FEHLGESCHLAGEN: %s\n' "$1" >&2; exit 1; }
for executable in age pg_restore mktemp grep wc rm sha256sum; do
  command -v "$executable" >/dev/null 2>&1 || fail "Programm fehlt: $executable"
done
[ -f "$ARCHIVE" ] && [ -r "$ARCHIVE" ] && [ -s "$ARCHIVE" ] || fail 'Archiv fehlt oder ist leer'
[ -f "$IDENTITY" ] && [ -r "$IDENTITY" ] && [ -s "$IDENTITY" ] || fail 'Entschluesselungsschluessel fehlt'
case "$ARCHIVE" in *.age) ;; *) fail 'Nur verschluesselte .age-Dateien' ;; esac

# Limit resource abuse on a small iPhone filesystem, without relying on filename.
# 650 MiB covers the existing <=500 MiB source archive plus metadata overhead.
ARCHIVE_BYTES=$(wc -c < "$ARCHIVE") || fail 'Archivgroesse nicht lesbar'
[ "$ARCHIVE_BYTES" -le 681574400 ] || fail 'Archiv zu gross fuer die lokale Pruefung'

# Use the private home, not iCloud, and avoid reusing existing filenames.
TEMP_PARENT=${ZERO_BACKUP_AUDIT_TMP_PARENT:-/root}
[ -d "$TEMP_PARENT" ] && [ -w "$TEMP_PARENT" ] || fail 'Privates Arbeitsverzeichnis fehlt'
TEMPDIR=$(mktemp -d "$TEMP_PARENT/.zero-backup-audit.XXXXXXXX") || fail 'Kein geschuetztes Arbeitsverzeichnis erstellbar'
DUMP=$TEMPDIR/archive.dump
INVENTORY=$TEMPDIR/inventory.txt
cleanup() { rm -f "$DUMP" "$INVENTORY" "$TEMPDIR/decrypt.err" "$TEMPDIR/restore.err"; rmdir "$TEMPDIR" 2>/dev/null || :; }
trap 'cleanup' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

printf '%s\n' '[1/5] Verschluesselung und Schluessel pruefen'
# No plaintext dump or secret is printed to stdout; age verifies encrypted bytes.
if ! age -d -i "$IDENTITY" -o "$DUMP" "$ARCHIVE" 2> "$TEMPDIR/decrypt.err"; then
  fail 'Datei oder Schluessel ungueltig, age konnte nicht sicher entschluesseln'
fi
[ -s "$DUMP" ] || fail 'Entschluesseltes Archiv ist leer'

printf '%s\n' '[2/5] PostgreSQL-Inhaltsverzeichnis pruefen'
if ! pg_restore --list "$DUMP" > "$INVENTORY" 2> "$TEMPDIR/restore.err"; then
  fail 'PostgreSQL-Archiv ungueltig'
fi
# The pg_dump custom-format header identifies the original database.
grep -Eq '^;[[:space:]]*dbname:[[:space:]]*zero_preview_recovery[[:space:]]*$' "$INVENTORY" ||
  fail 'PostgreSQL-Archiv stammt nicht erkennbar aus zero_preview_recovery'

# TOC lines: dump_id; catalog_oid object_oid TABLE schema table_name owner
require_table() {
  if ! grep -Eq "^[0-9]+;[[:space:]].*[[:space:]]TABLE[[:space:]]$1[[:space:]]$2([[:space:]]|$)" "$INVENTORY"; then
    fail "Erforderliche Tabelle fehlt: $1.$2"
  fi
}
printf '%s\n' '[3/5] Datenbank- und Wiederherstellungstabellen pruefen'
require_table public zero_app_state
require_table public zero_project_video_assets
require_table zero_final_checkpoint_20261211 checkpoint_manifest
require_table zero_final_checkpoint_20261211 zero_app_state
require_table zero_cutover_backup_20261211 previous_video_assets

printf '%s\n' '[4/5] Gespeicherte Objekte ohne Datenbankzugriff lesen'
if ! pg_restore --file=/dev/null "$DUMP" 2> "$TEMPDIR/restore.err"; then
  fail 'Archivdaten koennen nicht vollstaendig gelesen werden'
fi
printf '%s\n' '[5/5] Pruefsumme berechnen'
DUMP_HASH=$(sha256sum "$DUMP") || fail 'Pruefsumme nicht verfuegbar'
DUMP_HASH=${DUMP_HASH%% *}
case "$DUMP_HASH" in
  *[!0-9a-f]*|'') fail 'Ungueltige Archivpruefsumme' ;;
esac
[ "${#DUMP_HASH}" -eq 64 ] || fail 'Ungueltige Archivpruefsumme'

printf 'ZERO_BACKUP_OFFLINE_VERIFIZIERT\nArchiv-SHA256: %s\n' "$DUMP_HASH"
printf '%s\n' 'Hinweis: 33 zero_trust-Tabellen gehoeren zur separat gesicherten Trust-Sicherung.'
printf '%s\n' 'Es wurde KEIN Restore ausgefuehrt und KEINE Datenbank veraendert.'
