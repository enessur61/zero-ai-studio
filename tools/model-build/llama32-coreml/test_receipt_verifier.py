"""Offline synthetic security tests; never use test keys as production trust roots."""
import base64, json, unittest
from datetime import datetime, timezone
from unittest.mock import patch
from dataclasses import replace
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization
from verify_receipt import *

class Roots:
    def __init__(self,key): self.key=key
    def current_version(self): return 3
    def get_key(self,kid): return self.key if kid == self.key.key_id else None

class Replay:
    def __init__(self): self.used=set()
    def consume(self,c,r,n,e):
        token=(c,r,n)
        if token in self.used: return False
        self.used.add(token); return True

class BrokenReplay:
    def consume(self,*args): raise RuntimeError("offline simulated outage")

class ReceiptTests(unittest.TestCase):
    NOW=datetime(2026,11,29,10,0,tzinfo=timezone.utc)
    def setUp(self):
        self.private=Ed25519PrivateKey.generate()
        pub=self.private.public_key().public_bytes(serialization.Encoding.Raw,serialization.PublicFormat.Raw)
        self.e=ExpectedReceipt("r-1","c-1","N"*48,"pkg:pypi/networkx@3.7","a"*64,"b"*64,
            "https://zero.example/policies/pypi-supplier/v1.1.0","c"*64,
            "https://zero.example/verifiers/github-slsa/v1","1.0.0","sha256:"+"d"*64,
            "123456","networkx/networkx",".github/workflows/release.yml","refs/tags/networkx-3.7","e"*40,
            "https://zero.example/workflows/verifier.yml@refs/heads/main",
            "https://token.actions.githubusercontent.com","2026-11-29T09:55:00Z","2026-11-29T10:05:00Z")
        self.key=TrustedReceiptKey("zero-key-3",pub,self.e.verifier_id,self.e.signer_identity,
            self.e.signer_oidc_issuer,3,"2026-11-01T00:00:00Z","2027-01-01T00:00:00Z")
        self.roots=Roots(self.key); self.replay=Replay()
    def statement(self):
        e=self.e
        return {"_type":STATEMENT_TYPE,"subject":[{"name":e.artifact_purl,"digest":{"sha256":e.artifact_sha256}}],
          "predicateType":VSA_TYPE,"predicate":{
            "verifier":{"id":e.verifier_id,"version":{"verifier_version":e.verifier_version,"verifier_image":e.runtime_image_digest}},
            "timeVerified":"2026-11-29T09:59:00Z","resourceUri":e.artifact_purl,
            "policy":{"uri":e.policy_uri,"digest":{"sha256":e.policy_sha256}},
            "inputAttestations":[{"uri":"urn:sha256:"+e.bundle_sha256,"digest":{"sha256":e.bundle_sha256}}],
            "verificationResult":"PASSED","verifiedLevels":[VSA_UNEVALUATED],
            ZERO_EXTENSION:{"receiptId":e.receipt_id,"challengeId":e.challenge_id,"requestNonce":e.nonce,
              "validUntil":e.valid_until,"repositoryId":e.repository_id,"repository":e.repository,
              "workflowPath":e.workflow_path,"workflowRef":e.workflow_ref,"sourceCommit":e.source_commit,
              "signerIdentity":e.signer_identity,"signerOidcIssuer":e.signer_oidc_issuer,
              "bundleSha256":e.bundle_sha256,"runtimeImageDigest":e.runtime_image_digest,
              "supplierApproval":"NOT_GRANTED"}}}
    def envelope(self,stmt=None,private=None):
        payload=json.dumps(stmt or self.statement(),sort_keys=True,separators=(",",":")).encode()
        sig=(private or self.private).sign(dsse_pae(PAYLOAD_TYPE,payload))
        return json.dumps({"payloadType":PAYLOAD_TYPE,"payload":base64.b64encode(payload).decode(),
          "signatures":[{"keyid":self.key.key_id,"sig":base64.b64encode(sig).decode()}]},
          sort_keys=True,separators=(",",":")).encode()
    def verify(self,data=None,**kw):
        return verify_receipt(data or self.envelope(),self.e,self.roots,self.replay,**kw)
    def test_valid_signature_and_claims_do_not_approve_supplier(self):
        r=self.verify(); self.assertEqual(r.status,"CRYPTOGRAPHICALLY_VERIFIED")
        self.assertTrue(r.cryptographically_verified); self.assertFalse(r.supplier_approved); self.assertFalse(r.production_approved)
    def test_replay_rejected(self):
        self.assertEqual(self.verify().status,"CRYPTOGRAPHICALLY_VERIFIED")
        self.assertEqual(self.verify().status,"RECEIPT_REPLAYED")
    def test_receipt_id_reuse_across_challenges_rejected_by_replay_store(self):
        self.assertTrue(self.replay.consume("c-1","r-1","n-1","2026-11-29T10:05:00Z"))
        self.assertFalse(self.replay.consume("c-2","r-1","n-2","2026-11-29T10:05:00Z"))
    def test_signature_tampering_rejected(self):
        x=json.loads(self.envelope()); x["signatures"][0]["sig"]=base64.b64encode(b"x"*64).decode()
        self.assertEqual(self.verify(json.dumps(x).encode()).status,"RECEIPT_SIGNATURE_INVALID")
    def test_unknown_key_rejected(self):
        self.roots.get_key=lambda _k:None
        self.assertEqual(self.verify().status,"RECEIPT_IDENTITY_MISMATCH")
    def test_root_rollback_rejected(self):
        self.roots.current_version=lambda:2
        self.assertEqual(self.verify().status,"POLICY_HOLD")
    def test_root_version_mismatch_rejected(self):
        self.roots.key=replace(self.key,root_version=2)
        self.assertEqual(self.verify().status,"POLICY_HOLD")
    def test_trust_store_key_id_mismatch_rejected(self):
        self.roots.key=replace(self.key,key_id="other-key")
        self.roots.get_key=lambda _kid:self.roots.key
        self.assertEqual(self.verify().status,"RECEIPT_IDENTITY_MISMATCH")
    def test_revoked_key_rejected(self):
        self.roots.key=replace(self.key,status="REVOKED")
        self.assertEqual(self.verify().status,"RECEIPT_IDENTITY_MISMATCH")
    def test_wrong_artifact_digest_rejected(self):
        s=self.statement(); s["subject"][0]["digest"]["sha256"]="f"*64
        self.assertEqual(self.verify(self.envelope(s)).status,"SUBJECT_MISMATCH")
    def test_wrong_policy_digest_rejected(self):
        s=self.statement(); s["predicate"]["policy"]["digest"]["sha256"]="f"*64
        self.assertEqual(self.verify(self.envelope(s)).status,"POLICY_HOLD")
    def test_wrong_bundle_digest_rejected(self):
        s=self.statement(); s["predicate"]["inputAttestations"][0]["digest"]["sha256"]="f"*64
        self.assertEqual(self.verify(self.envelope(s)).status,"SUBJECT_MISMATCH")
    def test_wrong_nonce_rejected(self):
        s=self.statement(); s["predicate"][ZERO_EXTENSION]["requestNonce"]="X"*48
        self.assertEqual(self.verify(self.envelope(s)).status,"POLICY_HOLD")
    def test_wrong_repository_rejected(self):
        s=self.statement(); s["predicate"][ZERO_EXTENSION]["repository"]="attacker/repo"
        self.assertEqual(self.verify(self.envelope(s)).status,"POLICY_HOLD")
    def test_wrong_signer_identity_rejected(self):
        self.roots.key=replace(self.key,signer_identity="attacker")
        self.assertEqual(self.verify().status,"RECEIPT_IDENTITY_MISMATCH")
    def test_failed_vsa_rejected(self):
        s=self.statement(); s["predicate"]["verificationResult"]="FAILED"
        self.assertEqual(self.verify(self.envelope(s)).status,"VERIFICATION_FAILED")
    def test_expired_receipt_rejected(self):
        late=datetime(2026,11,29,10,6,tzinfo=timezone.utc)
        self.assertEqual(verify_receipt(self.envelope(),replace(self.e,issued_after="2026-11-29T09:00:00Z",valid_until="2026-11-29T09:30:00Z"),self.roots,Replay()).status,"RECEIPT_EXPIRED")
    def test_key_expiry_rejected(self):
        self.roots.key=replace(self.key,not_after="2026-11-29T09:00:00Z")
        self.assertEqual(self.verify().status,"RECEIPT_IDENTITY_MISMATCH")
    def test_missing_extension_rejected(self):
        s=self.statement(); del s["predicate"][ZERO_EXTENSION]
        self.assertEqual(self.verify(self.envelope(s)).status,"RECEIPT_SCHEMA_INVALID")
    def test_unknown_extension_field_rejected(self):
        s=self.statement(); s["predicate"][ZERO_EXTENSION]["unknown"]=True
        self.assertEqual(self.verify(self.envelope(s)).status,"RECEIPT_SCHEMA_INVALID")
    def test_duplicate_json_key_rejected(self):
        self.assertEqual(self.verify(b'{"payloadType":"x","payloadType":"y"}').status,"POLICY_HOLD")
    def test_wrong_payload_type_rejected(self):
        x=json.loads(self.envelope()); x["payloadType"]="text/plain"
        self.assertEqual(self.verify(json.dumps(x).encode()).status,"RECEIPT_SCHEMA_INVALID")
    def test_multiple_signatures_rejected(self):
        x=json.loads(self.envelope()); x["signatures"].append(x["signatures"][0])
        self.assertEqual(self.verify(json.dumps(x).encode()).status,"RECEIPT_SCHEMA_INVALID")
    def test_oversized_envelope_rejected(self):
        self.assertEqual(self.verify(b"x"*(MAX_ENVELOPE_BYTES+1)).status,"POLICY_HOLD")
    def test_replay_store_outage_fails_closed(self):
        r=verify_receipt(self.envelope(),self.e,self.roots,BrokenReplay(),now=self.NOW)
        self.assertEqual(r.status,"POLICY_HOLD"); self.assertFalse(r.cryptographically_verified)
    def test_root_store_outage_fails_closed(self):
        class Down:
            def current_version(self): raise RuntimeError()
            def get_key(self,_k): return None
        self.assertEqual(verify_receipt(self.envelope(),self.e,Down(),Replay()).status,"POLICY_HOLD")
    def test_clock_failure_fails_closed(self):
        with patch("verify_receipt.datetime") as clock:
            clock.now.side_effect=RuntimeError("clock unavailable")
            self.assertEqual(self.verify().status,"POLICY_HOLD")
    def test_invalid_expected_digest_fails_closed(self):
        bad=replace(self.e,artifact_sha256="bad")
        self.assertEqual(verify_receipt(self.envelope(),bad,self.roots,Replay(),now=self.NOW).status,"POLICY_HOLD")

if __name__ == "__main__": unittest.main()
