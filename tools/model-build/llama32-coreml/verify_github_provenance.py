"""Fail-closed verification for GitHub Actions SLSA build attestations.

Sigstore verifies the cryptographic bundle. This module binds the authenticated
in-toto/SLSA statement to the expected wheel and publisher identity. It never
grants ZERO supplier or production approval.
"""
from __future__ import annotations

import base64
import binascii
import json
import math
import os
import re
import signal
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping

SLSA_PREDICATE = "https://slsa.dev/provenance/v1"
INTOTO_STATEMENT = "https://in-toto.io/Statement/v1"
INTOTO_PAYLOAD_TYPE = "application/vnd.in-toto+json"
SIGSTORE_BUNDLE_MEDIA_TYPE = "application/vnd.dev.sigstore.bundle+json;version=0.3"
GITHUB_WORKFLOW_BUILD_TYPES = {
    "https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1",
    "https://actions.github.io/buildtypes/workflow/v1",
}
MAX_BUNDLE_BYTES = 10 * 1024 * 1024
MAX_JSON_DEPTH = 64
_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
_GIT_SHA_RE = re.compile(r"^[0-9a-f]{40}$")
_REPO_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")

# Capture the canonical interpreter path for child execution. This does not
# authenticate the interpreter or package; process exit never asserts crypto trust.
_TRUSTED_EXECUTABLE = os.path.realpath(sys.executable)
_TRUSTED_POPEN = subprocess.Popen
_TRUSTED_DEVNULL = subprocess.DEVNULL
_TRUSTED_TIMEOUT_EXPIRED = subprocess.TimeoutExpired


@dataclass(frozen=True)
class ExpectedBuild:
    repository: str
    workflow_path: str
    ref: str
    source_commit: str
    subject_sha256: str

    def validate(self) -> None:
        if not isinstance(self.repository, str) or not _REPO_RE.fullmatch(self.repository):
            raise ValueError("repository must be owner/name")
        if any(part in {".", ".."} for part in self.repository.split("/")):
            raise ValueError("invalid repository")
        if (not isinstance(self.workflow_path, str)
                or not self.workflow_path.startswith(".github/workflows/")
                or self.workflow_path.startswith("/")
                or ".." in self.workflow_path.split("/")
                or "\\" in self.workflow_path):
            raise ValueError("workflow_path must be a repository-relative GitHub workflow path")
        if (not isinstance(self.ref, str) or not self.ref.startswith("refs/")
                or any(c in self.ref for c in "\r\n\x00")):
            raise ValueError("ref must be a full Git ref")
        if not isinstance(self.source_commit, str) or not _GIT_SHA_RE.fullmatch(self.source_commit):
            raise ValueError("source_commit must be a lowercase 40-character Git SHA")
        if not isinstance(self.subject_sha256, str) or not _SHA256_RE.fullmatch(self.subject_sha256):
            raise ValueError("subject_sha256 must be a lowercase SHA-256 digest")

    @property
    def certificate_identity(self) -> str:
        return f"https://github.com/{self.repository}/{self.workflow_path}@{self.ref}"


@dataclass(frozen=True)
class VerificationResult:
    status: str
    detail: str
    cryptographically_verified: bool = False
    supplier_approved: bool = False
    production_approved: bool = False
    statement: Mapping[str, Any] | None = None
    process_succeeded: bool = False


def _result(status: str, detail: str, statement: Mapping[str, Any] | None = None) -> VerificationResult:
    return VerificationResult(status, detail, False, False, False, statement)


def _json_tree_is_safe(value: Any, depth: int = 0, active: set[int] | None = None) -> bool:
    """Accept only ordinary JSON values, bounded depth, and no cyclic containers."""
    if depth > MAX_JSON_DEPTH:
        return False
    if value is None or type(value) in (str, bool, int):
        return True
    if type(value) is float:
        return math.isfinite(value)
    if type(value) not in (dict, list):
        return False
    if active is None:
        active = set()
    identity = id(value)
    if identity in active:
        return False
    active.add(identity)
    try:
        if type(value) is dict:
            return all(type(key) is str and _json_tree_is_safe(item, depth + 1, active)
                       for key, item in value.items())
        return all(_json_tree_is_safe(item, depth + 1, active) for item in value)
    finally:
        active.remove(identity)


def _reject_json_constant(_value: str) -> None:
    raise ValueError("non-standard JSON numeric constant")


def _unique_json_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON object key")
        result[key] = value
    return result


def _snapshot_bundle(bundle: Any, max_bundle_bytes: int) -> tuple[bytes | None, str | None]:
    """Serialize once; every later check and the CLI consume these exact bytes."""
    if type(bundle) is not dict or not _json_tree_is_safe(bundle):
        return None, "bundle must contain only bounded, ordinary JSON values"
    try:
        snapshot = json.dumps(
            bundle, sort_keys=True, separators=(",", ":"),
            ensure_ascii=False, allow_nan=False,
        ).encode("utf-8")
    except (TypeError, ValueError, UnicodeEncodeError, RecursionError, OverflowError):
        return None, "bundle is not safely JSON serializable"
    if len(snapshot) > max_bundle_bytes:
        return None, "bundle exceeds configured size limit"
    return snapshot, None


def _decode_statement(snapshot: bytes) -> tuple[dict[str, Any] | None, str | None]:
    """Parse only the immutable snapshot that will be passed to Sigstore."""
    try:
        bundle = json.loads(snapshot.decode("utf-8"), parse_constant=_reject_json_constant, object_pairs_hook=_unique_json_object)
        if type(bundle) is not dict or not _json_tree_is_safe(bundle):
            return None, "bundle JSON is not a bounded object"
        if bundle.get("mediaType") != SIGSTORE_BUNDLE_MEDIA_TYPE:
            return None, "unsupported Sigstore bundle media type"
        material = bundle.get("verificationMaterial")
        if type(material) is not dict:
            return None, "bundle has no verification material"
        entries = material.get("tlogEntries")
        if type(entries) is not list or not entries:
            return None, "bundle has no transparency-log entry"
        envelope = bundle.get("dsseEnvelope")
        if type(envelope) is not dict:
            return None, "bundle has no DSSE envelope"
        if envelope.get("payloadType") != INTOTO_PAYLOAD_TYPE:
            return None, "unsupported DSSE payload type"
        signatures = envelope.get("signatures")
        if type(signatures) is not list or len(signatures) != 1 or type(signatures[0]) is not dict:
            return None, "DSSE envelope must contain exactly one signature"
        payload = envelope.get("payload")
        if not isinstance(payload, str):
            return None, "DSSE payload is missing"
        decoded = base64.b64decode(payload, validate=True)
        statement = json.loads(decoded.decode("utf-8"), parse_constant=_reject_json_constant, object_pairs_hook=_unique_json_object)
        if type(statement) is not dict or not _json_tree_is_safe(statement):
            return None, "in-toto statement is not a bounded JSON object"
        return statement, None
    except (binascii.Error, UnicodeDecodeError, json.JSONDecodeError,
            ValueError, TypeError, RecursionError, OverflowError):
        return None, "bundle or DSSE payload is malformed"


def _validate_statement(statement: Mapping[str, Any], expected: ExpectedBuild) -> tuple[str | None, str]:
    if statement.get("_type") != INTOTO_STATEMENT:
        return "POLICY_HOLD", "unexpected in-toto statement type"
    if statement.get("predicateType") != SLSA_PREDICATE:
        return "POLICY_HOLD", "attestation is not SLSA provenance v1"
    subjects = statement.get("subject")
    if not isinstance(subjects, list):
        return "SUBJECT_MISMATCH", "statement subject list is missing"
    matching = [
        item for item in subjects
        if isinstance(item, dict)
        and isinstance(item.get("digest"), dict)
        and item["digest"].get("sha256") == expected.subject_sha256
    ]
    if len(matching) != 1:
        return "SUBJECT_MISMATCH", "statement does not contain exactly one matching wheel SHA-256 subject"
    predicate = statement.get("predicate")
    build = predicate.get("buildDefinition") if isinstance(predicate, dict) else None
    if not isinstance(build, dict):
        return "POLICY_HOLD", "SLSA buildDefinition is missing"
    if build.get("buildType") not in GITHUB_WORKFLOW_BUILD_TYPES:
        return "POLICY_HOLD", "unsupported GitHub Actions SLSA buildType"
    params = build.get("externalParameters")
    workflow = params.get("workflow") if isinstance(params, dict) else None
    if not isinstance(workflow, dict):
        return "POLICY_HOLD", "external workflow identity is missing"
    if workflow.get("repository") != f"https://github.com/{expected.repository}":
        return "POLICY_HOLD", "SLSA workflow repository mismatch"
    if workflow.get("path") != expected.workflow_path:
        return "POLICY_HOLD", "SLSA workflow path mismatch"
    if workflow.get("ref") != expected.ref:
        return "POLICY_HOLD", "SLSA workflow ref mismatch"
    dependencies = build.get("resolvedDependencies")
    if not isinstance(dependencies, list):
        return "POLICY_HOLD", "SLSA resolvedDependencies is missing"
    expected_uri = f"git+https://github.com/{expected.repository}@{expected.ref}"
    source_matches = [
        item for item in dependencies
        if isinstance(item, dict)
        and item.get("uri") == expected_uri
        and isinstance(item.get("digest"), dict)
        and item["digest"].get("gitCommit") == expected.source_commit
    ]
    if len(source_matches) != 1:
        return "POLICY_HOLD", "SLSA source repository/ref/commit does not match the expected build"
    return None, "SLSA claims match the expected wheel and publisher build identity"


def _invoke_sigstore(snapshot_path: Path, expected: ExpectedBuild, temp_dir: str,
                     timeout_seconds: int) -> bool:
    """Return only whether the child process exited zero; never assert crypto trust."""
    if (not isinstance(_TRUSTED_EXECUTABLE, str)
            or not os.path.isabs(_TRUSTED_EXECUTABLE)
            or not os.path.isfile(_TRUSTED_EXECUTABLE)):
        return False
    args = [
        _TRUSTED_EXECUTABLE, "-I", "-m", "sigstore", "verify", "github",
        f"sha256:{expected.subject_sha256}",
        "--bundle", snapshot_path.as_posix(),
        "--cert-identity", expected.certificate_identity,
        "--repository", expected.repository,
        "--sha", expected.source_commit,
        "--ref", expected.ref,
    ]
    # No inherited PATH, PYTHON*, HOME, loader injection, proxy or credential
    # variables. -I ignores Python environment/user-site/current-directory paths.
    isolated_env = {
        "HOME": temp_dir,
        "TMPDIR": temp_dir,
        "LANG": "C.UTF-8",
    }
    process = None
    try:
        process = _TRUSTED_POPEN(
            args,
            cwd=temp_dir,
            env=isolated_env,
            stdin=_TRUSTED_DEVNULL,
            stdout=_TRUSTED_DEVNULL,
            stderr=_TRUSTED_DEVNULL,
            close_fds=True,
            shell=False,
            start_new_session=(os.name == "posix"),
        )
        return_code = process.wait(timeout=timeout_seconds)
        return type(return_code) is int and return_code == 0
    except _TRUSTED_TIMEOUT_EXPIRED:
        if process is not None:
            try:
                if os.name == "posix":
                    os.killpg(process.pid, signal.SIGKILL)
                else:
                    process.kill()
            except ProcessLookupError:
                pass
            except OSError:
                pass
            except Exception:
                pass
            try:
                process.wait(timeout=5)
            except Exception:
                pass
        return False
    except Exception:
        if process is not None:
            try:
                if os.name == "posix":
                    os.killpg(process.pid, signal.SIGKILL)
                else:
                    process.kill()
                process.wait(timeout=5)
            except Exception:
                pass
        return False


def verify_github_build_bundle(
    bundle: Mapping[str, Any],
    expected: ExpectedBuild,
    *,
    timeout_seconds: int = 90,
    max_bundle_bytes: int = MAX_BUNDLE_BYTES,
) -> VerificationResult:
    """Check SLSA claims and run Sigstore as an isolated child process.

    A zero child exit code is process-orchestration evidence only. A Python
    caller can replace process-launch primitives in its own interpreter, so
    this API NEVER promotes that result to cryptographic trust. A separately
    authenticated verifier receipt is required for that status.
    ZERO supplier and production approval always remain false here.
    """
    try:
        if type(expected) is not ExpectedBuild:
            return _result("POLICY_HOLD", "expected build policy has an invalid type")
        expected.validate()
    except Exception as exc:
        return _result("POLICY_HOLD", f"invalid expected build policy: {type(exc).__name__}")
    if not isinstance(timeout_seconds, int) or isinstance(timeout_seconds, bool) or not 1 <= timeout_seconds <= 300:
        return _result("PRESENT_NOT_VERIFIED", "invalid verifier timeout")
    if not isinstance(max_bundle_bytes, int) or isinstance(max_bundle_bytes, bool) or not 1024 <= max_bundle_bytes <= MAX_BUNDLE_BYTES:
        return _result("PRESENT_NOT_VERIFIED", "invalid bundle size limit")

    snapshot, error = _snapshot_bundle(bundle, max_bundle_bytes)
    if error or snapshot is None:
        return _result("PRESENT_NOT_VERIFIED", error or "bundle snapshot failed")
    statement, error = _decode_statement(snapshot)
    if error or statement is None:
        return _result("PRESENT_NOT_VERIFIED", error or "bundle decoding failed")
    try:
        status, detail = _validate_statement(statement, expected)
    except (AttributeError, TypeError, ValueError, RecursionError, OverflowError):
        return _result("PRESENT_NOT_VERIFIED", "SLSA statement validation failed")
    if status:
        return _result(status, detail, statement)

    try:
        with tempfile.TemporaryDirectory(prefix="zero-gh-attestation-") as temp_dir:
            bundle_path = Path(temp_dir) / "attestation.bundle.json"
            with bundle_path.open("xb") as handle:
                os.chmod(bundle_path, 0o600)
                handle.write(snapshot)
                handle.flush()
            # Verify that the exact file bytes still equal the checked snapshot.
            if bundle_path.read_bytes() != snapshot:
                return _result("VERIFICATION_FAILED", "immutable bundle snapshot changed before verification", statement)
            process_succeeded = _invoke_sigstore(bundle_path, expected, temp_dir, timeout_seconds)
            if not process_succeeded:
                return _result(
                    "VERIFICATION_FAILED",
                    "isolated Sigstore process failed, timed out, or could not complete",
                    statement,
                )
    except (OSError, ValueError, RecursionError, OverflowError):
        return _result("VERIFICATION_FAILED", "Sigstore verifier could not complete", statement)

    return VerificationResult(
        "VERIFIER_PROCESS_SUCCEEDED_UNCONFIRMED",
        "Sigstore child process exited zero and SLSA claims matched; cryptographic trust is NOT established by this Python orchestration result",
        False, False, False, statement, True,
    )
