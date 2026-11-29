"""Independent ZERO DSSE/VSA receipt verifier; offline and fail-closed."""
from __future__ import annotations
import base64, binascii, hashlib, json, re
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Protocol
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

PAYLOAD_TYPE = "application/vnd.in-toto+json"
STATEMENT_TYPE = "https://in-toto.io/Statement/v1"
VSA_TYPE = "https://slsa.dev/verification_summary/v1"
VSA_UNEVALUATED = "SLSA_BUILD_LEVEL_UNEVALUATED"
ZERO_EXTENSION = "https://zero.example/attestation/v1"
MAX_ENVELOPE_BYTES, MAX_PAYLOAD_BYTES, MAX_DEPTH = 1024*1024, 512*1024, 32
SHA = re.compile(r"^[0-9a-f]{64}$")
KEY_ID = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")

@dataclass(frozen=True)
class ExpectedReceipt:
    receipt_id: str
    challenge_id: str
    nonce: str
    artifact_purl: str
    artifact_sha256: str
    bundle_sha256: str
    policy_uri: str
    policy_sha256: str
    verifier_id: str
    verifier_version: str
    runtime_image_digest: str
    repository_id: str
    repository: str
    workflow_path: str
    workflow_ref: str
    source_commit: str
    signer_identity: str
    signer_oidc_issuer: str
    issued_after: str
    valid_until: str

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
    status: str = "ACTIVE"

@dataclass(frozen=True)
class VerificationResult:
    status: str
    detail: str
    cryptographically_verified: bool = False
    supplier_approved: bool = False
    production_approved: bool = False
    receipt_sha256: str | None = None

class RootStore(Protocol):
    """Externally provisioned trust store; version state must be durable and monotonic."""
    def current_version(self) -> int: ...
    def get_key(self, key_id: str) -> TrustedReceiptKey | None: ...

class ReplayStore(Protocol):
    """Durable atomic consume: reject any previously used challenge_id OR receipt_id."""
    def consume(self, challenge_id: str, receipt_id: str, nonce_sha256: str, expires_at: str) -> bool: ...

def _result(status: str, detail: str, digest: str | None = None) -> VerificationResult:
    return VerificationResult(status, detail, False, False, False, digest)

def _time(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value.endswith("Z"): return None
    try: return datetime.fromisoformat(value[:-1] + "+00:00")
    except (ValueError, OverflowError): return None

def _unique(pairs):
    out = {}
    for key, value in pairs:
        if key in out: raise ValueError("duplicate JSON key")
        out[key] = value
    return out

def _constant(value): raise ValueError("non-standard JSON constant: " + value)

def _json(data: bytes, limit: int):
    if type(data) is not bytes or len(data) > limit: raise ValueError("input size/type invalid")
    value = json.loads(data.decode("utf-8"), object_pairs_hook=_unique, parse_constant=_constant)
    def walk(item, depth=0):
        if depth > MAX_DEPTH: raise ValueError("JSON depth exceeded")
        if item is None or type(item) in (str, bool, int): return
        if type(item) is float:
            if item != item or item in (float("inf"), float("-inf")): raise ValueError("non-finite number")
            return
        if type(item) is list:
            for child in item: walk(child, depth+1)
            return
        if type(item) is dict:
            for key, child in item.items():
                if type(key) is not str: raise ValueError("invalid key")
                walk(child, depth+1)
            return
        raise ValueError("non-JSON value")
    walk(value)
    return value

def dsse_pae(payload_type: str, payload: bytes) -> bytes:
    if type(payload_type) is not str or not payload_type or type(payload) is not bytes: raise ValueError("invalid PAE input")
    ptype = payload_type.encode("utf-8")
    return b"DSSEv1 " + str(len(ptype)).encode() + b" " + ptype + b" " + str(len(payload)).encode() + b" " + payload

def _validate_expected(e: ExpectedReceipt):
    if type(e) is not ExpectedReceipt: raise ValueError("wrong expected type")
    for field in ("artifact_sha256", "bundle_sha256", "policy_sha256"):
        if not isinstance(getattr(e, field), str) or not SHA.fullmatch(getattr(e, field)): raise ValueError("invalid " + field)
    if not isinstance(e.nonce, str) or len(e.nonce) < 32: raise ValueError("nonce too short")
    for field in ("receipt_id","challenge_id","artifact_purl","policy_uri","verifier_id","verifier_version",
                  "runtime_image_digest","repository_id","repository","workflow_path","workflow_ref",
                  "source_commit","signer_identity","signer_oidc_issuer"):
        value = getattr(e, field)
        if not isinstance(value, str) or not value or any(c in value for c in "\r\n\x00"): raise ValueError("invalid " + field)
    if not SHA.fullmatch(e.runtime_image_digest.removeprefix("sha256:")): raise ValueError("invalid runtime digest")
    if not re.fullmatch(r"[0-9a-f]{40}", e.source_commit): raise ValueError("invalid source commit")
    if _time(e.issued_after) is None or _time(e.valid_until) is None: raise ValueError("invalid validity window")

def _validate_vsa(s, e, key, now):
    if type(s) is not dict or s.get("_type") != STATEMENT_TYPE or s.get("predicateType") != VSA_TYPE: return "RECEIPT_SCHEMA_INVALID"
    subjects = s.get("subject")
    if type(subjects) is not list or len(subjects) != 1: return "SUBJECT_MISMATCH"
    sub = subjects[0]
    if type(sub) is not dict or sub.get("name") != e.artifact_purl or type(sub.get("digest")) is not dict or sub["digest"].get("sha256") != e.artifact_sha256: return "SUBJECT_MISMATCH"
    p = s.get("predicate")
    if type(p) is not dict: return "RECEIPT_SCHEMA_INVALID"
    v = p.get("verifier")
    if type(v) is not dict or v.get("id") != e.verifier_id or v.get("id") != key.verifier_id or type(v.get("version")) is not dict: return "RECEIPT_IDENTITY_MISMATCH"
    if v["version"].get("verifier_version") != e.verifier_version or v["version"].get("verifier_image") != e.runtime_image_digest: return "RECEIPT_IDENTITY_MISMATCH"
    if p.get("resourceUri") != e.artifact_purl: return "SUBJECT_MISMATCH"
    policy = p.get("policy")
    if type(policy) is not dict or policy.get("uri") != e.policy_uri or type(policy.get("digest")) is not dict or policy["digest"].get("sha256") != e.policy_sha256: return "POLICY_HOLD"
    inputs = p.get("inputAttestations")
    if type(inputs) is not list or len(inputs) != 1 or type(inputs[0]) is not dict or type(inputs[0].get("digest")) is not dict or inputs[0]["digest"].get("sha256") != e.bundle_sha256: return "SUBJECT_MISMATCH"
    if p.get("verificationResult") != "PASSED": return "VERIFICATION_FAILED"
    if type(p.get("verifiedLevels")) is not list or VSA_UNEVALUATED not in p["verifiedLevels"]: return "POLICY_HOLD"
    tv = _time(p.get("timeVerified"))
    start, end = _time(e.issued_after), _time(e.valid_until)
    if tv is None or start is None or end is None or not start <= tv <= end or not start <= now <= end or tv > now: return "RECEIPT_EXPIRED"
    ext = p.get(ZERO_EXTENSION)
    expected = {
        "receiptId":e.receipt_id,"challengeId":e.challenge_id,"requestNonce":e.nonce,"validUntil":e.valid_until,
        "repositoryId":e.repository_id,"repository":e.repository,"workflowPath":e.workflow_path,
        "workflowRef":e.workflow_ref,"sourceCommit":e.source_commit,"signerIdentity":e.signer_identity,
        "signerOidcIssuer":e.signer_oidc_issuer,"bundleSha256":e.bundle_sha256,
        "runtimeImageDigest":e.runtime_image_digest,"supplierApproval":"NOT_GRANTED"
    }
    if type(ext) is not dict: return "RECEIPT_SCHEMA_INVALID"
    if set(ext) != set(expected): return "RECEIPT_SCHEMA_INVALID"
    if any(ext.get(k) != val for k,val in expected.items()): return "POLICY_HOLD"
    if key.status != "ACTIVE": return "RECEIPT_IDENTITY_MISMATCH"
    ks, ke = _time(key.not_before), _time(key.not_after)
    if ks is None or ke is None or not ks <= tv <= ke: return "RECEIPT_IDENTITY_MISMATCH"
    if key.signer_identity != e.signer_identity or key.oidc_issuer != e.signer_oidc_issuer: return "RECEIPT_IDENTITY_MISMATCH"
    return None

def verify_receipt(envelope_bytes: bytes, expected: ExpectedReceipt, roots: RootStore,
                   replay_store: ReplayStore, *, now: datetime | None = None) -> VerificationResult:
    """Verify DSSE signature, VSA bindings, trust-root version and one-time challenge."""
    digest = hashlib.sha256(envelope_bytes).hexdigest() if type(envelope_bytes) is bytes else None
    try:
        _validate_expected(expected)
        current = now or datetime.now(timezone.utc)
        if current.tzinfo is None: return _result("POLICY_HOLD", "clock must be timezone-aware", digest)
        env = _json(envelope_bytes, MAX_ENVELOPE_BYTES)
        if type(env) is not dict or set(env) != {"payloadType","payload","signatures"} or env["payloadType"] != PAYLOAD_TYPE: return _result("RECEIPT_SCHEMA_INVALID","invalid DSSE envelope",digest)
        sigs = env["signatures"]
        if type(sigs) is not list or len(sigs) != 1 or type(sigs[0]) is not dict or set(sigs[0]) != {"keyid","sig"}: return _result("RECEIPT_SCHEMA_INVALID","exactly one signature is required",digest)
        kid, sigtext = sigs[0]["keyid"], sigs[0]["sig"]
        if not isinstance(kid,str) or not KEY_ID.fullmatch(kid) or not isinstance(sigtext,str): return _result("RECEIPT_SCHEMA_INVALID","invalid signature metadata",digest)
        payload = base64.b64decode(env["payload"], validate=True)
        if len(payload) > MAX_PAYLOAD_BYTES: return _result("RECEIPT_SCHEMA_INVALID","payload too large",digest)
        statement = _json(payload, MAX_PAYLOAD_BYTES)
        version = roots.current_version()
        key = roots.get_key(kid)
        if key is None: return _result("RECEIPT_IDENTITY_MISMATCH","untrusted signing key",digest)
        if type(version) is not int or version < 1 or key.root_version != version: return _result("POLICY_HOLD","stale or rolled-back trust root",digest)
        if key.key_id != kid: return _result("RECEIPT_IDENTITY_MISMATCH","trusted key identifier mismatch",digest)
        if key.status != "ACTIVE" or key.verifier_id != expected.verifier_id or key.signer_identity != expected.signer_identity or key.oidc_issuer != expected.signer_oidc_issuer: return _result("RECEIPT_IDENTITY_MISMATCH","trusted signer identity mismatch",digest)
        if type(key.public_key) is not bytes or len(key.public_key) != 32: return _result("POLICY_HOLD","malformed trusted public key",digest)
        try:
            Ed25519PublicKey.from_public_bytes(key.public_key).verify(base64.b64decode(sigtext,validate=True), dsse_pae(PAYLOAD_TYPE,payload))
        except (InvalidSignature, ValueError, TypeError, binascii.Error): return _result("RECEIPT_SIGNATURE_INVALID","DSSE signature invalid",digest)
        status = _validate_vsa(statement,expected,key,current)
        if status: return _result(status,"VSA claim or trust binding mismatch",digest)
        nonce_hash = hashlib.sha256(expected.nonce.encode("utf-8")).hexdigest()
        if replay_store.consume(expected.challenge_id,expected.receipt_id,nonce_hash,expected.valid_until) is not True: return _result("RECEIPT_REPLAYED","challenge or receipt already consumed",digest)
        return VerificationResult("CRYPTOGRAPHICALLY_VERIFIED","DSSE signature, VSA, trust root, identities, digests and challenge verified",True,False,False,digest)
    except (ValueError,TypeError,KeyError,AttributeError,OverflowError,RecursionError,binascii.Error,UnicodeDecodeError):
        return _result("POLICY_HOLD","malformed receipt or invalid expected trust data",digest)
    except Exception:
        return _result("POLICY_HOLD","trust-root or replay service unavailable",digest)
