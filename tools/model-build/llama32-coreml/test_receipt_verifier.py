"""Real cryptographic offline tests. All keys are ephemeral test-only keys."""
import base64
import hashlib
import json
import sqlite3
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

import receipt_verifier as rv


def b64(raw):
    return base64.b64encode(raw).decode("ascii")


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def signed_document(payload_type, payload, key_id, private_key):
    raw = canonical(payload)
    signature = private_key.sign(rv.dsse_pae(payload_type, raw))
    return canonical({
        "payloadType": payload_type,
        "payload": b64(raw),
        "keyid": key_id,
        "sig": b64(signature),
    })


class MemoryReplay:
    def __init__(self):
        self.challenges = set()
        self.receipts = set()
        self.nonces = set()
        self.lock = threading.Lock()

    def consume(self, challenge_id, receipt_id, nonce_sha256, expires_at):
        with self.lock:
            if challenge_id in self.challenges or receipt_id in self.receipts or nonce_sha256 in self.nonces:
                return False
            self.challenges.add(challenge_id)
            self.receipts.add(receipt_id)
            self.nonces.add(nonce_sha256)
            return True


class BrokenReplay:
    def consume(self, *args):
        raise RuntimeError("store offline")


class ReceiptVerifierTests(unittest.TestCase):
    NOW = datetime(2026, 11, 29, 10, 0, tzinfo=timezone.utc)

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp.name) / "replay.sqlite3"
        self.replay = rv.SQLiteReplayStore(self.db_path)
        self.bootstrap = Ed25519PrivateKey.generate()
        self.challenge_signer = Ed25519PrivateKey.generate()
        self.receipt_signer = Ed25519PrivateKey.generate()
        self.bootstrap_public = self.bootstrap.public_key().public_bytes(
            serialization.Encoding.Raw, serialization.PublicFormat.Raw
        )
        self.challenge_public = self.challenge_signer.public_key().public_bytes(
            serialization.Encoding.Raw, serialization.PublicFormat.Raw
        )
        self.receipt_public = self.receipt_signer.public_key().public_bytes(
            serialization.Encoding.Raw, serialization.PublicFormat.Raw
        )
        self.root_payload = {
            "schemaVersion": 1,
            "rootVersion": 7,
            "issuedAt": "2026-11-01T00:00:00Z",
            "expiresAt": "2027-01-01T00:00:00Z",
            "challengeAuthority": {
                "keyId": "zero-challenge-v7",
                "publicKey": b64(self.challenge_public),
            },
            "receiptKeys": [{
                "keyId": "zero-receipt-v7",
                "publicKey": b64(self.receipt_public),
                "verifierId": "https://zero.example/verifiers/github-slsa/v1",
                "signerIdentity": "https://zero.example/workflows/verifier.yml@refs/heads/main",
                "oidcIssuer": "https://token.actions.githubusercontent.com",
                "rootVersion": 7,
                "notBefore": "2026-11-01T00:00:00Z",
                "notAfter": "2027-01-01T00:00:00Z",
                "status": "ACTIVE",
            }],
        }
        self.root_envelope = signed_document(
            rv.TRUST_ROOT_PAYLOAD_TYPE, self.root_payload, "zero-bootstrap-test", self.bootstrap
        )
        self.context = rv._load_trust_context(
            self.root_envelope, b64(self.bootstrap_public), self.NOW, 7
        )
        self.artifact = b"synthetic wheel bytes only"
        self.bundle = b"synthetic GitHub attestation bundle bytes only"
        self.challenge = {
            "challengeId": "challenge-0001",
            "requestNonce": base64.urlsafe_b64encode(b"R" * 32).decode().rstrip("="),
            "artifactPurl": "pkg:pypi/networkx@3.7",
            "artifactSha256": hashlib.sha256(self.artifact).hexdigest(),
            "bundleSha256": hashlib.sha256(self.bundle).hexdigest(),
            "policyUri": "https://zero.example/policies/pypi-supplier/v1.1.0",
            "policySha256": "c" * 64,
            "verifierId": "https://zero.example/verifiers/github-slsa/v1",
            "verifierVersion": "1.0.0",
            "runtimeImageDigest": "sha256:" + "d" * 64,
            "repositoryId": "123456",
            "repository": "networkx/networkx",
            "workflowPath": ".github/workflows/release.yml",
            "workflowRef": "refs/tags/networkx-3.7",
            "sourceCommit": "e" * 40,
            "signerIdentity": "https://zero.example/workflows/verifier.yml@refs/heads/main",
            "signerOidcIssuer": "https://token.actions.githubusercontent.com",
            "callerIdentity": "zero-toolchain-audit",
            "issuedAt": "2026-11-29T09:57:00Z",
            "expiresAt": "2026-11-29T10:02:00Z",
        }
        self.challenge_envelope = signed_document(
            rv.CHALLENGE_PAYLOAD_TYPE, self.challenge, "zero-challenge-v7", self.challenge_signer
        )

    def tearDown(self):
        self.tmp.cleanup()

    def statement(self, **overrides):
        challenge = self.challenge
        extension = {
            "receiptId": "receipt-0001",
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
        predicate = {
            "verifier": {
                "id": challenge["verifierId"],
                "version": {
                    "verifier_version": challenge["verifierVersion"],
                    "verifier_image": challenge["runtimeImageDigest"],
                },
            },
            "timeVerified": "2026-11-29T09:59:00Z",
            "resourceUri": challenge["artifactPurl"],
            "policy": {
                "uri": challenge["policyUri"],
                "digest": {"sha256": challenge["policySha256"]},
            },
            "inputAttestations": [{
                "uri": "urn:sha256:" + challenge["bundleSha256"],
                "digest": {"sha256": challenge["bundleSha256"]},
            }],
            "verificationResult": "PASSED",
            "verifiedLevels": [rv.VSA_UNEVALUATED],
            "slsaVersion": rv.VSA_SLSA_VERSION,
            rv.ZERO_EXTENSION: extension,
        }
        predicate.update(overrides)
        return {
            "_type": rv.STATEMENT_TYPE,
            "subject": [{
                "name": challenge["artifactPurl"],
                "digest": {"sha256": challenge["artifactSha256"]},
            }],
            "predicateType": rv.VSA_TYPE,
            "predicate": predicate,
        }

    def receipt(self, statement=None, signer=None):
        raw = canonical(statement or self.statement())
        signature = (signer or self.receipt_signer).sign(rv.dsse_pae(rv.PAYLOAD_TYPE, raw))
        return canonical({
            "payloadType": rv.PAYLOAD_TYPE,
            "payload": b64(raw),
            "signatures": [{
                "keyid": "zero-receipt-v7",
                "sig": b64(signature),
            }],
        })

    def verify(self, receipt=None, **kwargs):
        return rv._verify_receipt_for_offline_tests(
            receipt or self.receipt(),
            kwargs.get("challenge", self.challenge_envelope),
            kwargs.get("artifact", self.artifact),
            kwargs.get("bundle", self.bundle),
            kwargs.get("context", self.context),
            kwargs.get("replay", self.replay),
            kwargs.get("now", self.NOW),
            kwargs.get("caller", "zero-toolchain-audit"),
        )

    def test_offline_ed25519_checks_pass_without_claiming_trust(self):
        result = self.verify()
        self.assertEqual(result.status, rv.OFFLINE_VALID_STATUS)
        self.assertFalse(result.cryptographically_verified)
        self.assertFalse(result.supplier_approved)
        self.assertFalse(result.production_approved)

    def test_production_entrypoint_fails_closed_without_provisioned_anchors(self):
        with patch.object(rv, "TRUST_ROOT_PUBLIC_KEY_B64", "attacker", create=True), \
             patch.object(rv, "TRUST_ROOT_ENVELOPE_PATH", "/tmp/attacker", create=True), \
             patch.object(rv, "MIN_TRUST_ROOT_VERSION", 1, create=True), \
             patch.object(rv, "REPLAY_DB_PATH", "/tmp/attacker", create=True):
            result = rv.verify_receipt(
                self.receipt(), self.challenge_envelope, self.artifact, self.bundle
            )
        self.assertEqual(result.status, "POLICY_HOLD")
        self.assertFalse(result.cryptographically_verified)

    def test_challenge_signature_tampering_rejected(self):
        tampered = bytearray(self.challenge_envelope)
        tampered[-3] = ord("A") if tampered[-3] != ord("A") else ord("B")
        self.assertIn(
            self.verify(challenge=bytes(tampered)).status,
            {"POLICY_HOLD", "RECEIPT_SIGNATURE_INVALID"},
        )

    def test_wrong_challenge_signer_rejected(self):
        wrong = signed_document(
            rv.CHALLENGE_PAYLOAD_TYPE, self.challenge, "attacker-key", Ed25519PrivateKey.generate()
        )
        self.assertEqual(self.verify(challenge=wrong).status, "POLICY_HOLD")

    def test_artifact_bytes_are_hashed_not_trusted_from_caller_claim(self):
        self.assertEqual(self.verify(artifact=b"other wheel").status, "SUBJECT_MISMATCH")

    def test_bundle_bytes_are_hashed_not_trusted_from_caller_claim(self):
        self.assertEqual(self.verify(bundle=b"other bundle").status, "SUBJECT_MISMATCH")

    def test_receipt_signature_tampering_rejected(self):
        statement = self.statement()
        bad = self.receipt(statement, signer=Ed25519PrivateKey.generate())
        self.assertEqual(self.verify(bad).status, "RECEIPT_SIGNATURE_INVALID")

    def test_unknown_receipt_key_rejected(self):
        envelope = json.loads(self.receipt())
        envelope["signatures"][0]["keyid"] = "attacker-key"
        self.assertEqual(self.verify(canonical(envelope)).status, "RECEIPT_IDENTITY_MISMATCH")

    def test_root_signature_tampering_rejected(self):
        damaged = bytearray(self.root_envelope)
        damaged[-3] = ord("A") if damaged[-3] != ord("A") else ord("B")
        with self.assertRaises((ValueError, InvalidSignature)):
            rv._load_trust_context(bytes(damaged), b64(self.bootstrap_public), self.NOW, 7)

    def test_old_root_version_below_pinned_minimum_rejected(self):
        with self.assertRaises(ValueError):
            rv._load_trust_context(self.root_envelope, b64(self.bootstrap_public), self.NOW, 8)

    def test_expired_root_rejected(self):
        root = dict(self.root_payload)
        root["expiresAt"] = "2026-11-28T00:00:00Z"
        envelope = signed_document(rv.TRUST_ROOT_PAYLOAD_TYPE, root, "root", self.bootstrap)
        with self.assertRaises(ValueError):
            rv._load_trust_context(envelope, b64(self.bootstrap_public), self.NOW, 7)

    def test_challenge_ttl_over_five_minutes_rejected(self):
        challenge = dict(self.challenge)
        challenge["expiresAt"] = "2026-11-29T10:03:00Z"
        envelope = signed_document(
            rv.CHALLENGE_PAYLOAD_TYPE, challenge, "zero-challenge-v7", self.challenge_signer
        )
        self.assertEqual(self.verify(challenge=envelope).status, "POLICY_HOLD")

    def test_wrong_caller_identity_rejected(self):
        result = self.verify(caller="different-audit-client")
        self.assertEqual(result.status, "RECEIPT_IDENTITY_MISMATCH")
        self.assertFalse(result.cryptographically_verified)

    def test_expired_challenge_rejected(self):
        now = datetime(2026, 11, 29, 10, 6, tzinfo=timezone.utc)
        self.assertEqual(self.verify(now=now).status, "POLICY_HOLD")

    def test_future_challenge_rejected(self):
        challenge = dict(self.challenge)
        challenge["issuedAt"] = "2026-11-29T10:01:00Z"
        envelope = signed_document(
            rv.CHALLENGE_PAYLOAD_TYPE, challenge, "zero-challenge-v7", self.challenge_signer
        )
        self.assertEqual(self.verify(challenge=envelope).status, "POLICY_HOLD")

    def test_vsa_time_before_challenge_rejected(self):
        statement = self.statement()
        statement["predicate"]["timeVerified"] = "2026-11-29T09:54:00Z"
        self.assertEqual(self.verify(self.receipt(statement)).status, "RECEIPT_EXPIRED")

    def test_key_expiry_at_current_verification_time_rejected(self):
        root = dict(self.root_payload)
        record = dict(root["receiptKeys"][0])
        record["notAfter"] = "2026-11-29T09:59:30Z"
        root["receiptKeys"] = [record]
        envelope = signed_document(rv.TRUST_ROOT_PAYLOAD_TYPE, root, "root", self.bootstrap)
        context = rv._load_trust_context(envelope, b64(self.bootstrap_public), self.NOW, 7)
        self.assertEqual(self.verify(context=context).status, "RECEIPT_IDENTITY_MISMATCH")

    def test_retiring_key_rejected(self):
        root = dict(self.root_payload)
        record = dict(root["receiptKeys"][0])
        record["status"] = "RETIRING"
        root["receiptKeys"] = [record]
        envelope = signed_document(rv.TRUST_ROOT_PAYLOAD_TYPE, root, "root", self.bootstrap)
        context = rv._load_trust_context(envelope, b64(self.bootstrap_public), self.NOW, 7)
        self.assertEqual(self.verify(context=context).status, "RECEIPT_IDENTITY_MISMATCH")

    def test_wrong_vsa_policy_digest_rejected(self):
        statement = self.statement()
        statement["predicate"]["policy"]["digest"]["sha256"] = "f" * 64
        self.assertEqual(self.verify(self.receipt(statement)).status, "POLICY_HOLD")

    def test_wrong_vsa_nonce_rejected(self):
        statement = self.statement()
        statement["predicate"][rv.ZERO_EXTENSION]["requestNonce"] = "X" * 43
        self.assertEqual(self.verify(self.receipt(statement)).status, "POLICY_HOLD")

    def test_unexpected_vsa_field_rejected(self):
        statement = self.statement()
        statement["predicate"]["unexpected"] = True
        self.assertEqual(self.verify(self.receipt(statement)).status, "RECEIPT_SCHEMA_INVALID")

    def test_wrong_slsa_version_rejected(self):
        statement = self.statement()
        statement["predicate"]["slsaVersion"] = "99.0"
        self.assertEqual(self.verify(self.receipt(statement)).status, "POLICY_HOLD")

    def test_failed_vsa_rejected(self):
        statement = self.statement()
        statement["predicate"]["verificationResult"] = "FAILED"
        self.assertEqual(self.verify(self.receipt(statement)).status, "VERIFICATION_FAILED")

    def test_duplicate_json_keys_rejected(self):
        self.assertEqual(self.verify(b'{"payloadType":"x","payloadType":"y"}').status, "POLICY_HOLD")

    def test_noncanonical_vsa_payload_rejected(self):
        statement = self.statement()
        raw = json.dumps(statement).encode()
        signature = self.receipt_signer.sign(rv.dsse_pae(rv.PAYLOAD_TYPE, raw))
        envelope = canonical({
            "payloadType": rv.PAYLOAD_TYPE,
            "payload": b64(raw),
            "signatures": [{"keyid": "zero-receipt-v7", "sig": b64(signature)}],
        })
        self.assertEqual(self.verify(envelope).status, "RECEIPT_SCHEMA_INVALID")

    def test_memory_replay_rejects_challenge_or_receipt_reuse(self):
        store = MemoryReplay()
        self.assertTrue(store.consume("c-1", "r-1", "a" * 64, "2026-11-29T10:05:00Z"))
        self.assertFalse(store.consume("c-1", "r-2", "b" * 64, "2026-11-29T10:05:00Z"))
        self.assertFalse(store.consume("c-2", "r-1", "c" * 64, "2026-11-29T10:05:00Z"))
        self.assertFalse(store.consume("c-2", "r-3", "a" * 64, "2026-11-29T10:05:00Z"))

    def test_sqlite_replay_survives_store_reopen(self):
        self.assertTrue(self.replay.consume("c-1", "r-1", "a" * 64, "2026-11-29T10:05:00Z"))
        reopened = rv.SQLiteReplayStore(self.db_path)
        self.assertFalse(reopened.consume("c-1", "r-2", "b" * 64, "2026-11-29T10:05:00Z"))
        self.assertFalse(reopened.consume("c-2", "r-1", "c" * 64, "2026-11-29T10:05:00Z"))
        self.assertFalse(reopened.consume("c-2", "r-3", "a" * 64, "2026-11-29T10:05:00Z"))

    def test_sqlite_replay_concurrent_consume_has_single_winner(self):
        def consume(_):
            store = rv.SQLiteReplayStore(self.db_path)
            return store.consume("c-race", "r-race", "d" * 64, "2026-11-29T10:05:00Z")
        with ThreadPoolExecutor(max_workers=8) as pool:
            outcomes = list(pool.map(consume, range(8)))
        self.assertEqual(outcomes.count(True), 1)
        self.assertEqual(outcomes.count(False), 7)

    def test_sqlite_replay_rejects_symlink_database(self):
        target = Path(self.tmp.name) / "target.sqlite"
        target.touch()
        link = Path(self.tmp.name) / "link.sqlite"
        link.symlink_to(target)
        with self.assertRaises(ValueError):
            rv.SQLiteReplayStore(link)

    def test_sqlite_replay_rejects_tampered_schema_trigger(self):
        connection = sqlite3.connect(self.db_path)
        try:
            connection.execute(
                "CREATE TRIGGER forged AFTER INSERT ON consumed_receipts "
                "BEGIN DELETE FROM consumed_receipts; END"
            )
            connection.commit()
        finally:
            connection.close()
        with self.assertRaises(ValueError):
            rv.SQLiteReplayStore(self.db_path)

    def test_sqlite_replay_rejects_world_readable_database(self):
        self.db_path.chmod(0o644)
        with self.assertRaises(ValueError):
            rv.SQLiteReplayStore(self.db_path)

    def test_injected_context_and_always_accepting_replay_never_yield_production_status(self):
        class AlwaysAccept:
            def consume(self, *args):
                return True
        result = self.verify(replay=AlwaysAccept())
        self.assertEqual(result.status, rv.OFFLINE_VALID_STATUS)
        self.assertFalse(result.cryptographically_verified)
        self.assertFalse(result.supplier_approved)
        self.assertFalse(result.production_approved)

    def test_replay_outage_fails_closed(self):
        result = self.verify(replay=BrokenReplay())
        self.assertEqual(result.status, "POLICY_HOLD")
        self.assertFalse(result.cryptographically_verified)


if __name__ == "__main__":
    unittest.main()
