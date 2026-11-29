"""Fail-closed ZERO DSSE/VSA receipt verifier prototype.

No in-process trust configuration can establish independent production
identity or rollback-resistant replay. The production entry point therefore
always returns POLICY_HOLD. Private helpers are exclusively offline test
machinery and their positive result is explicitly untrusted.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import json
import os
import re
import sqlite3
import stat
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Protocol

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

PAYLOAD_TYPE = "application/vnd.in-toto+json"
TRUST_ROOT_PAYLOAD_TYPE = "application/vnd.zero.trust-root+json"
CHALLENGE_PAYLOAD_TYPE = "application/vnd.zero.challenge+json"
STATEMENT_TYPE = "https://in-toto.io/Statement/v1"
VSA_TYPE = "https://slsa.dev/verification_summary/v1"
VSA_UNEVALUATED = "SLSA_BUILD_LEVEL_UNEVALUATED"
VSA_SLSA_VERSION = "1.0"
ZERO_EXTENSION = "https://zero.example/attestation/v1"
MAX_ENVELOPE_BYTES = 1024 * 1024
MAX_PAYLOAD_BYTES = 512 * 1024
MAX_CHALLENGE_BYTES = 64 * 1024
MAX_ROOT_BYTES = 256 * 1024
MAX_DEPTH = 32
MAX_CHALLENGE_TTL_SECONDS = 300
OFFLINE_VALID_STATUS = "OFFLINE_TEST_ONLY_RECEIPT_VALID_UNTRUSTED"
SHA = re.compile(r"^[0-9a-f]{64}$")
KEY_ID = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
IDENTIFIER = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
NONCE = re.compile(r"^[A-Za-z0-9_-]{43}$")

# There is deliberately no in-process production trust configuration.
# A Python module variable, file path, or caller-provided object is not an
# independently authenticated trust anchor. Production verification remains
# disabled until a separately authenticated verifier service exists.


@dataclass(frozen=True)
class TrustedReceiptKey:
    key_id: str
    public_key: bytes
    verifier_id: str
    signer_identity: str
    oidc_issuer: str
    root_version: int
    not_before: str
    not_after: str
    status: str


@dataclass(frozen=True)
class TrustContext:
    root_version: int
    root_expires_at: str
    challenge_key_id: str
    challenge_public_key: bytes
    receipt_keys: tuple[TrustedReceiptKey, ...]
    root_sha256: str

    def receipt_key(self, key_id: str) -> TrustedReceiptKey | None:
        for key in self.receipt_keys:
            if key.key_id == key_id:
                return key
        return None


@dataclass(frozen=True)
class VerificationResult:
    status: str
    detail: str
    cryptographically_verified: bool = False
    supplier_approved: bool = False
    production_approved: bool = False
    receipt_sha256: str | None = None


class ReplayStore(Protocol):
    def consume(
        self, challenge_id: str, receipt_id: str, nonce_sha256: str, expires_at: str
    ) -> bool: ...


class SQLiteReplayStore:
    """Hardened local replay prototype; never a production rollback authority."""

    _COLUMNS = (
        ("challenge_id", "TEXT", 0, 1),
        ("receipt_id", "TEXT", 1, 0),
        ("nonce_sha256", "TEXT", 1, 0),
        ("expires_at", "TEXT", 1, 0),
        ("consumed_at", "TEXT", 1, 0),
    )

    def __init__(self, database_path: str | os.PathLike[str]):
        requested = Path(os.path.abspath(os.fspath(database_path)))
        requested.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if requested.parent.is_symlink() or not requested.parent.is_dir():
            raise ValueError("replay database parent must be a real directory")
        if requested.parent.stat().st_mode & 0o022:
            raise ValueError("replay database parent must not be group/world writable")
        self.path = requested.parent.resolve(strict=True) / requested.name
        flags = os.O_CREAT | os.O_EXCL | os.O_RDWR
        if not hasattr(os, "O_NOFOLLOW"):
            raise ValueError("platform lacks no-follow file creation")
        flags |= os.O_NOFOLLOW
        try:
            fd = os.open(self.path, flags, 0o600)
        except FileExistsError:
            self._check_file()
        except OSError as exc:
            raise ValueError("replay database could not be opened without following links") from exc
        else:
            try:
                info = os.fstat(fd)
                if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                    raise ValueError("replay database must be a single-link regular file")
                os.fchmod(fd, 0o600)
            finally:
                os.close(fd)
        connection = self._connect()
        try:
            connection.execute(
                """CREATE TABLE IF NOT EXISTS consumed_receipts (
                    challenge_id TEXT PRIMARY KEY,
                    receipt_id TEXT NOT NULL UNIQUE,
                    nonce_sha256 TEXT NOT NULL UNIQUE,
                    expires_at TEXT NOT NULL,
                    consumed_at TEXT NOT NULL
                )"""
            )
            connection.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS consumed_receipt_id "
                "ON consumed_receipts(receipt_id)"
            )
            connection.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS consumed_nonce_sha256 "
                "ON consumed_receipts(nonce_sha256)"
            )
            self._validate_schema(connection)
        finally:
            connection.close()

    def _check_file(self):
        info = self.path.lstat()
        if (
            not stat.S_ISREG(info.st_mode)
            or info.st_nlink != 1
            or info.st_mode & 0o077
            or (hasattr(os, "getuid") and info.st_uid != os.getuid())
        ):
            raise ValueError("replay database must be private, regular, and single-link")

    def _connect(self):
        self._check_file()
        before = self.path.stat()
        connection = sqlite3.connect(
            str(self.path), timeout=10.0, isolation_level=None
        )
        try:
            after = self.path.stat()
            if (before.st_dev, before.st_ino) != (after.st_dev, after.st_ino):
                raise ValueError("replay database changed during open")
            connection.execute("PRAGMA trusted_schema=OFF")
            connection.execute("PRAGMA journal_mode=DELETE")
            connection.execute("PRAGMA synchronous=FULL")
            connection.execute("PRAGMA foreign_keys=ON")
            self._check_file()
            return connection
        except Exception:
            connection.close()
            raise

    def _validate_schema(self, connection):
        objects = connection.execute(
            "SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'"
        ).fetchall()
        if any(kind in ("trigger", "view") for kind, _ in objects):
            raise ValueError("replay database must not contain triggers or views")
        tables = [name for kind, name in objects if kind == "table"]
        if tables != ["consumed_receipts"]:
            raise ValueError("unexpected replay database schema")
        table_sql = connection.execute(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='consumed_receipts'"
        ).fetchone()[0]
        normalized_sql = " ".join(table_sql.split()).casefold()
        expected_sql = (
            "create table consumed_receipts ( challenge_id text primary key, "
            "receipt_id text not null unique, nonce_sha256 text not null unique, "
            "expires_at text not null, consumed_at text not null )"
        )
        expected_sql_if = expected_sql.replace(
            "create table consumed_receipts", "create table if not exists consumed_receipts"
        )
        if normalized_sql not in (expected_sql, expected_sql_if):
            raise ValueError("replay database DDL does not match the ZERO schema")
        columns = connection.execute("PRAGMA table_info(consumed_receipts)").fetchall()
        actual = tuple((row[1], row[2].upper(), row[3], row[5]) for row in columns)
        if actual != self._COLUMNS:
            raise ValueError("replay database columns do not match the ZERO schema")
        indexes = connection.execute("PRAGMA index_list(consumed_receipts)").fetchall()
        unique_columns = set()
        for index in indexes:
            if index[2] == 1 and index[4] == 0:
                quoted = '"' + index[1].replace('"', '""') + '"'
                names = tuple(
                    row[2] for row in connection.execute(
                        "PRAGMA index_info(" + quoted + ")"
                    ).fetchall()
                )
                unique_columns.add(names)
        if not {("challenge_id",), ("receipt_id",), ("nonce_sha256",)}.issubset(unique_columns):
            raise ValueError("replay database uniqueness constraints are incomplete")
        if connection.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise ValueError("replay database integrity check failed")

    def consume(
        self, challenge_id: str, receipt_id: str, nonce_sha256: str, expires_at: str
    ) -> bool:
        if (
            not isinstance(challenge_id, str)
            or not IDENTIFIER.fullmatch(challenge_id)
            or not isinstance(receipt_id, str)
            or not IDENTIFIER.fullmatch(receipt_id)
            or not isinstance(nonce_sha256, str)
            or not SHA.fullmatch(nonce_sha256)
            or _time(expires_at) is None
        ):
            raise ValueError("invalid replay record")
        connection = self._connect()
        try:
            connection.execute("BEGIN IMMEDIATE")
            self._validate_schema(connection)
            connection.execute(
                """INSERT INTO consumed_receipts
                   (challenge_id, receipt_id, nonce_sha256, expires_at, consumed_at)
                   VALUES (?, ?, ?, ?, ?)""",
                (
                    challenge_id,
                    receipt_id,
                    nonce_sha256,
                    expires_at,
                    datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                ),
            )
            connection.execute("COMMIT")
            return True
        except sqlite3.IntegrityError:
            if connection.in_transaction:
                connection.execute("ROLLBACK")
            return False
        except Exception:
            if connection.in_transaction:
                connection.execute("ROLLBACK")
            raise
        finally:
            connection.close()


def _result(status: str, detail: str, digest: str | None = None) -> VerificationResult:
    return VerificationResult(status, detail, False, False, False, digest)


def _time(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value.endswith("Z"):
        return None
    try:
        parsed = datetime.fromisoformat(value[:-1] + "+00:00")
        return parsed if parsed.tzinfo is not None else None
    except (ValueError, OverflowError):
        return None


def _unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key")
        result[key] = value
    return result


def _reject_constant(value):
    raise ValueError("non-standard JSON constant: " + value)


def _json(data: bytes, limit: int):
    if type(data) is not bytes or len(data) > limit:
        raise ValueError("input size/type invalid")
    value = json.loads(
        data.decode("utf-8"),
        object_pairs_hook=_unique,
        parse_constant=_reject_constant,
    )

    def walk(item, depth=0):
        if depth > MAX_DEPTH:
            raise ValueError("JSON depth exceeded")
        if item is None or type(item) in (str, bool, int):
            return
        if type(item) is float:
            if item != item or item in (float("inf"), float("-inf")):
                raise ValueError("non-finite number")
            return
        if type(item) is list:
            for child in item:
                walk(child, depth + 1)
            return
        if type(item) is dict:
            for key, child in item.items():
                if type(key) is not str:
                    raise ValueError("invalid JSON key")
                walk(child, depth + 1)
            return
        raise ValueError("non-JSON value")

    walk(value)
    return value


def _canonical_json(value: Any) -> bytes:
    return json.dumps(
        value,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    ).encode("utf-8")


def dsse_pae(payload_type: str, payload: bytes) -> bytes:
    if type(payload_type) is not str or not payload_type or type(payload) is not bytes:
        raise ValueError("invalid PAE input")
    encoded_type = payload_type.encode("utf-8")
    return (
        b"DSSEv1 "
        + str(len(encoded_type)).encode("ascii")
        + b" "
        + encoded_type
        + b" "
        + str(len(payload)).encode("ascii")
        + b" "
        + payload
    )


def _decode_b64(value: Any, expected_length: int | None = None) -> bytes:
    if not isinstance(value, str):
        raise ValueError("base64 value must be text")
    decoded = base64.b64decode(value, validate=True)
    if expected_length is not None and len(decoded) != expected_length:
        raise ValueError("unexpected decoded length")
    return decoded


def _verify_signed_document(
    envelope_bytes: bytes, payload_type: str, public_key: bytes, max_bytes: int
) -> tuple[dict, bytes]:
    envelope = _json(envelope_bytes, max_bytes)
    if type(envelope) is not dict or set(envelope) != {"payloadType", "payload", "keyid", "sig"}:
        raise ValueError("invalid signed document envelope")
    if envelope["payloadType"] != payload_type or not isinstance(envelope["keyid"], str):
        raise ValueError("signed document type/key mismatch")
    payload = _decode_b64(envelope["payload"])
    signature = _decode_b64(envelope["sig"], 64)
    if len(payload) > max_bytes:
        raise ValueError("signed payload too large")
    parsed = _json(payload, max_bytes)
    if type(parsed) is not dict or _canonical_json(parsed) != payload:
        raise ValueError("signed payload is not canonical JSON")
    Ed25519PublicKey.from_public_bytes(public_key).verify(
        signature, dsse_pae(payload_type, payload)
    )
    return parsed, payload


def _load_trust_context(
    root_envelope: bytes, bootstrap_public_key_b64: str, now: datetime,
    minimum_root_version: int,
) -> TrustContext:
    """Parse synthetic/offline trust roots only; never a production anchor."""
    bootstrap = _decode_b64(bootstrap_public_key_b64, 32)
    root, payload = _verify_signed_document(
        root_envelope, TRUST_ROOT_PAYLOAD_TYPE, bootstrap, MAX_ROOT_BYTES
    )
    required = {
        "schemaVersion",
        "rootVersion",
        "issuedAt",
        "expiresAt",
        "challengeAuthority",
        "receiptKeys",
    }
    if set(root) != required or root["schemaVersion"] != 1:
        raise ValueError("invalid trust-root schema")
    version = root["rootVersion"]
    issued, expires = _time(root["issuedAt"]), _time(root["expiresAt"])
    if (
        type(minimum_root_version) is not int
        or minimum_root_version < 1
        or type(version) is not int
        or version < minimum_root_version
        or issued is None
        or expires is None
    ):
        raise ValueError("invalid trust-root metadata or rollback")
    if not issued <= now <= expires:
        raise ValueError("trust root not currently valid")
    challenge = root["challengeAuthority"]
    if type(challenge) is not dict or set(challenge) != {"keyId", "publicKey"}:
        raise ValueError("invalid challenge authority")
    challenge_id = challenge["keyId"]
    if not isinstance(challenge_id, str) or not KEY_ID.fullmatch(challenge_id):
        raise ValueError("invalid challenge key id")
    challenge_key = _decode_b64(challenge["publicKey"], 32)
    records = root["receiptKeys"]
    if type(records) is not list or not records or len(records) > 32:
        raise ValueError("invalid receipt key set")
    keys = []
    seen = set()
    fields = {
        "keyId",
        "publicKey",
        "verifierId",
        "signerIdentity",
        "oidcIssuer",
        "rootVersion",
        "notBefore",
        "notAfter",
        "status",
    }
    for record in records:
        if type(record) is not dict or set(record) != fields:
            raise ValueError("invalid receipt key record")
        kid = record["keyId"]
        if not isinstance(kid, str) or not KEY_ID.fullmatch(kid) or kid in seen:
            raise ValueError("duplicate/invalid receipt key id")
        seen.add(kid)
        if type(record["rootVersion"]) is not int or record["rootVersion"] != version:
            raise ValueError("receipt key root version mismatch")
        if type(record["status"]) is not str or record["status"] not in ("ACTIVE", "RETIRING", "REVOKED"):
            raise ValueError("invalid receipt key status")
        for field in ("verifierId", "signerIdentity", "oidcIssuer"):
            if (
                not isinstance(record[field], str)
                or not record[field]
                or any(c in record[field] for c in "\r\n\x00")
            ):
                raise ValueError("invalid receipt key identity")
        before, after = _time(record["notBefore"]), _time(record["notAfter"])
        if before is None or after is None or before > after:
            raise ValueError("invalid receipt key validity")
        keys.append(
            TrustedReceiptKey(
                kid,
                _decode_b64(record["publicKey"], 32),
                record["verifierId"],
                record["signerIdentity"],
                record["oidcIssuer"],
                version,
                record["notBefore"],
                record["notAfter"],
                record["status"],
            )
        )
    return TrustContext(
        version,
        root["expiresAt"],
        challenge_id,
        challenge_key,
        tuple(keys),
        hashlib.sha256(payload).hexdigest(),
    )


CHALLENGE_FIELDS = {
    "challengeId",
    "requestNonce",
    "artifactPurl",
    "artifactSha256",
    "bundleSha256",
    "policyUri",
    "policySha256",
    "verifierId",
    "verifierVersion",
    "runtimeImageDigest",
    "repositoryId",
    "repository",
    "workflowPath",
    "workflowRef",
    "sourceCommit",
    "signerIdentity",
    "signerOidcIssuer",
    "callerIdentity",
    "issuedAt",
    "expiresAt",
}


def _verify_challenge(challenge_envelope: bytes, context: TrustContext, now: datetime) -> dict:
    """Verify a signed offline challenge against an untrusted in-process context."""
    envelope = _json(challenge_envelope, MAX_CHALLENGE_BYTES)
    if type(envelope) is not dict or envelope.get("keyid") != context.challenge_key_id:
        raise ValueError("challenge signer mismatch")
    challenge, _ = _verify_signed_document(
        challenge_envelope,
        CHALLENGE_PAYLOAD_TYPE,
        context.challenge_public_key,
        MAX_CHALLENGE_BYTES,
    )
    if set(challenge) != CHALLENGE_FIELDS:
        raise ValueError("invalid challenge schema")
    if not isinstance(challenge["challengeId"], str) or not IDENTIFIER.fullmatch(challenge["challengeId"]):
        raise ValueError("invalid challenge id")
    if not isinstance(challenge["requestNonce"], str) or not NONCE.fullmatch(challenge["requestNonce"]):
        raise ValueError("invalid nonce encoding")
    nonce_bytes = base64.urlsafe_b64decode(challenge["requestNonce"] + "=")
    if (
        len(nonce_bytes) != 32
        or base64.urlsafe_b64encode(nonce_bytes).decode("ascii").rstrip("=")
        != challenge["requestNonce"]
    ):
        raise ValueError("nonce must be canonical 256-bit base64url")
    for field in ("artifactSha256", "bundleSha256", "policySha256"):
        if not isinstance(challenge[field], str) or not SHA.fullmatch(challenge[field]):
            raise ValueError("invalid challenge digest")
    if not SHA.fullmatch(challenge["runtimeImageDigest"].removeprefix("sha256:")):
        raise ValueError("invalid runtime image digest")
    if not re.fullmatch(r"[0-9a-f]{40}", challenge["sourceCommit"]):
        raise ValueError("invalid source commit")
    for field in CHALLENGE_FIELDS - {
        "artifactSha256", "bundleSha256", "policySha256", "runtimeImageDigest",
        "sourceCommit", "issuedAt", "expiresAt", "requestNonce",
    }:
        if not isinstance(challenge[field], str) or not challenge[field] or any(
            c in challenge[field] for c in "\r\n\x00"
        ):
            raise ValueError("invalid challenge field: " + field)
    issued, expires = _time(challenge["issuedAt"]), _time(challenge["expiresAt"])
    if (
        issued is None or expires is None or issued >= expires
        or (expires - issued).total_seconds() > MAX_CHALLENGE_TTL_SECONDS
        or not issued <= now <= expires
    ):
        raise ValueError("challenge expired, overlong, or not yet valid")
    return challenge


def _validate_vsa(statement: dict, challenge: dict, key: TrustedReceiptKey, now: datetime) -> str | None:
    if type(statement) is not dict or set(statement) != {"_type", "subject", "predicateType", "predicate"}:
        return "RECEIPT_SCHEMA_INVALID"
    if statement["_type"] != STATEMENT_TYPE or statement["predicateType"] != VSA_TYPE:
        return "RECEIPT_SCHEMA_INVALID"
    subjects = statement["subject"]
    if type(subjects) is not list or len(subjects) != 1:
        return "SUBJECT_MISMATCH"
    subject = subjects[0]
    if type(subject) is not dict or set(subject) != {"name", "digest"}:
        return "RECEIPT_SCHEMA_INVALID"
    if subject["name"] != challenge["artifactPurl"] or type(subject["digest"]) is not dict:
        return "SUBJECT_MISMATCH"
    if set(subject["digest"]) != {"sha256"} or subject["digest"]["sha256"] != challenge["artifactSha256"]:
        return "SUBJECT_MISMATCH"

    predicate = statement["predicate"]
    required = {
        "verifier", "timeVerified", "resourceUri", "policy", "inputAttestations",
        "verificationResult", "verifiedLevels", "slsaVersion", ZERO_EXTENSION,
    }
    if type(predicate) is not dict or set(predicate) != required:
        return "RECEIPT_SCHEMA_INVALID"
    verifier = predicate["verifier"]
    if type(verifier) is not dict or set(verifier) != {"id", "version"}:
        return "RECEIPT_SCHEMA_INVALID"
    version = verifier["version"]
    if type(version) is not dict or set(version) != {"verifier_version", "verifier_image"}:
        return "RECEIPT_SCHEMA_INVALID"
    if (
        type(verifier["id"]) is not str
        or type(version["verifier_version"]) is not str
        or type(version["verifier_image"]) is not str
        or verifier["id"] != challenge["verifierId"]
        or verifier["id"] != key.verifier_id
        or version["verifier_version"] != challenge["verifierVersion"]
        or version["verifier_image"] != challenge["runtimeImageDigest"]
    ):
        return "RECEIPT_IDENTITY_MISMATCH"
    if predicate["resourceUri"] != challenge["artifactPurl"]:
        return "SUBJECT_MISMATCH"
    if predicate["slsaVersion"] != VSA_SLSA_VERSION:
        return "POLICY_HOLD"
    policy = predicate["policy"]
    if type(policy) is not dict or set(policy) != {"uri", "digest"}:
        return "RECEIPT_SCHEMA_INVALID"
    if (
        policy["uri"] != challenge["policyUri"]
        or type(policy["digest"]) is not dict
        or set(policy["digest"]) != {"sha256"}
        or policy["digest"]["sha256"] != challenge["policySha256"]
    ):
        return "POLICY_HOLD"
    inputs = predicate["inputAttestations"]
    if type(inputs) is not list or len(inputs) != 1 or type(inputs[0]) is not dict:
        return "RECEIPT_SCHEMA_INVALID"
    if set(inputs[0]) != {"uri", "digest"} or type(inputs[0]["digest"]) is not dict:
        return "RECEIPT_SCHEMA_INVALID"
    if (
        inputs[0]["digest"].get("sha256") != challenge["bundleSha256"]
        or set(inputs[0]["digest"]) != {"sha256"}
        or inputs[0]["uri"] != "urn:sha256:" + challenge["bundleSha256"]
    ):
        return "SUBJECT_MISMATCH"
    if predicate["verificationResult"] != "PASSED":
        return "VERIFICATION_FAILED"
    if predicate["verifiedLevels"] != [VSA_UNEVALUATED]:
        return "POLICY_HOLD"

    verified_at = _time(predicate["timeVerified"])
    issued, expires = _time(challenge["issuedAt"]), _time(challenge["expiresAt"])
    if (
        verified_at is None or issued is None or expires is None
        or not issued <= verified_at <= now <= expires
    ):
        return "RECEIPT_EXPIRED"

    extension = predicate[ZERO_EXTENSION]
    extension_fields = {
        "receiptId", "challengeId", "requestNonce", "validUntil", "repositoryId",
        "repository", "workflowPath", "workflowRef", "sourceCommit", "signerIdentity",
        "signerOidcIssuer", "bundleSha256", "runtimeImageDigest", "supplierApproval",
    }
    if type(extension) is not dict or set(extension) != extension_fields:
        return "RECEIPT_SCHEMA_INVALID"
    expected_extension = {
        "challengeId": challenge["challengeId"],
        "requestNonce": challenge["requestNonce"],
        "validUntil": challenge["expiresAt"],
        "repositoryId": challenge["repositoryId"],
        "repository": challenge["repository"],
        "workflowPath": challenge["workflowPath"],
        "workflowRef": challenge["workflowRef"],
        "sourceCommit": challenge["sourceCommit"],
        "signerIdentity": challenge["signerIdentity"],
        "signerOidcIssuer": challenge["signerOidcIssuer"],
        "bundleSha256": challenge["bundleSha256"],
        "runtimeImageDigest": challenge["runtimeImageDigest"],
        "supplierApproval": "NOT_GRANTED",
    }
    if any(extension.get(name) != value for name, value in expected_extension.items()):
        return "POLICY_HOLD"
    if not isinstance(extension["receiptId"], str) or not IDENTIFIER.fullmatch(extension["receiptId"]):
        return "RECEIPT_SCHEMA_INVALID"
    key_start, key_end = _time(key.not_before), _time(key.not_after)
    if (
        key.status != "ACTIVE" or key_start is None or key_end is None
        or not key_start <= verified_at <= key_end
        or not key_start <= now <= key_end
    ):
        return "RECEIPT_IDENTITY_MISMATCH"
    if key.signer_identity != challenge["signerIdentity"] or key.oidc_issuer != challenge["signerOidcIssuer"]:
        return "RECEIPT_IDENTITY_MISMATCH"
    return None


def _verify_receipt_for_offline_tests(
    envelope_bytes: bytes,
    challenge_envelope_bytes: bytes,
    artifact_bytes: bytes,
    bundle_bytes: bytes,
    context: TrustContext,
    replay_store: ReplayStore,
    now: datetime,
    expected_caller_identity: str,
) -> VerificationResult:
    """Test-only cryptographic exercise; never yields a production trust status."""
    digest = hashlib.sha256(envelope_bytes).hexdigest() if type(envelope_bytes) is bytes else None
    try:
        if now.tzinfo is None or now.utcoffset() is None:
            return _result("POLICY_HOLD", "verification clock must be timezone-aware", digest)
        if type(artifact_bytes) is not bytes or type(bundle_bytes) is not bytes:
            return _result("POLICY_HOLD", "artifact and bundle bytes are required", digest)
        if (
            not isinstance(expected_caller_identity, str)
            or not expected_caller_identity
            or any(c in expected_caller_identity for c in "\r\n\x00")
        ):
            return _result("POLICY_HOLD", "expected caller identity is required", digest)
        challenge = _verify_challenge(challenge_envelope_bytes, context, now)
        if challenge["callerIdentity"] != expected_caller_identity:
            return _result("RECEIPT_IDENTITY_MISMATCH", "challenge caller identity mismatch", digest)
        if hashlib.sha256(artifact_bytes).hexdigest() != challenge["artifactSha256"]:
            return _result("SUBJECT_MISMATCH", "artifact bytes do not match signed challenge", digest)
        if hashlib.sha256(bundle_bytes).hexdigest() != challenge["bundleSha256"]:
            return _result("SUBJECT_MISMATCH", "bundle bytes do not match signed challenge", digest)

        envelope = _json(envelope_bytes, MAX_ENVELOPE_BYTES)
        if type(envelope) is not dict or set(envelope) != {"payloadType", "payload", "signatures"}:
            return _result("RECEIPT_SCHEMA_INVALID", "invalid DSSE envelope", digest)
        if envelope["payloadType"] != PAYLOAD_TYPE:
            return _result("RECEIPT_SCHEMA_INVALID", "wrong DSSE payload type", digest)
        signatures = envelope["signatures"]
        if type(signatures) is not list or len(signatures) != 1:
            return _result("RECEIPT_SCHEMA_INVALID", "exactly one DSSE signature is required", digest)
        signature_record = signatures[0]
        if type(signature_record) is not dict or set(signature_record) != {"keyid", "sig"}:
            return _result("RECEIPT_SCHEMA_INVALID", "invalid DSSE signature record", digest)
        key_id = signature_record["keyid"]
        if not isinstance(key_id, str) or not KEY_ID.fullmatch(key_id):
            return _result("RECEIPT_SCHEMA_INVALID", "invalid receipt key id", digest)
        key = context.receipt_key(key_id)
        if key is None or key.root_version != context.root_version:
            return _result("RECEIPT_IDENTITY_MISMATCH", "receipt signer is not trusted", digest)
        if key.status != "ACTIVE":
            return _result("RECEIPT_IDENTITY_MISMATCH", "receipt signing key is not active", digest)
        payload = _decode_b64(envelope["payload"])
        if len(payload) > MAX_PAYLOAD_BYTES:
            return _result("RECEIPT_SCHEMA_INVALID", "VSA payload too large", digest)
        statement = _json(payload, MAX_PAYLOAD_BYTES)
        if _canonical_json(statement) != payload:
            return _result("RECEIPT_SCHEMA_INVALID", "VSA payload is not canonical JSON", digest)
        signature = _decode_b64(signature_record["sig"], 64)
        Ed25519PublicKey.from_public_bytes(key.public_key).verify(
            signature, dsse_pae(PAYLOAD_TYPE, payload)
        )
        status = _validate_vsa(statement, challenge, key, now)
        if status:
            return _result(status, "VSA claim or trust binding mismatch", digest)
        extension = statement["predicate"][ZERO_EXTENSION]
        nonce_hash = hashlib.sha256(challenge["requestNonce"].encode("ascii")).hexdigest()
        if replay_store.consume(
            challenge["challengeId"], extension["receiptId"], nonce_hash, challenge["expiresAt"]
        ) is not True:
            return _result("RECEIPT_REPLAYED", "challenge or receipt already consumed", digest)
        return VerificationResult(
            OFFLINE_VALID_STATUS,
            "offline cryptographic checks passed; trust context and replay state are not production-authenticated",
            False,
            False,
            False,
            digest,
        )
    except InvalidSignature:
        return _result("RECEIPT_SIGNATURE_INVALID", "Ed25519 signature invalid", digest)
    except (ValueError, TypeError, KeyError, AttributeError, OverflowError, RecursionError,
            binascii.Error, UnicodeDecodeError):
        return _result("POLICY_HOLD", "malformed receipt, challenge or trust data", digest)
    except Exception:
        return _result("POLICY_HOLD", "trust or replay service unavailable", digest)


def verify_receipt(
    envelope_bytes: bytes,
    challenge_envelope_bytes: bytes,
    artifact_bytes: bytes,
    bundle_bytes: bytes,
) -> VerificationResult:
    """Production entry point: intentionally fail-closed in this in-process prototype."""
    digest = hashlib.sha256(envelope_bytes).hexdigest() if type(envelope_bytes) is bytes else None
    return _result(
        "POLICY_HOLD",
        "independent ZERO verifier identity and rollback-resistant trust/replay services are not provisioned",
        digest,
    )
