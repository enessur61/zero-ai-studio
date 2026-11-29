"""Fail-closed verification for GitHub Actions SLSA build attestations.

The Sigstore CLI performs certificate, signature, OIDC identity, SCT and Rekor
verification. This module then validates the authenticated in-toto/SLSA claims
against an exact expected wheel and publisher build identity. It never grants
ZERO supplier or production approval.
"""
from __future__ import annotations

import base64
import binascii
import json
import re
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Mapping

SLSA_PREDICATE = "https://slsa.dev/provenance/v1"
INTOTO_STATEMENT = "https://in-toto.io/Statement/v1"
INTOTO_PAYLOAD_TYPE = "application/vnd.in-toto+json"
SIGSTORE_BUNDLE_MEDIA_TYPE = "application/vnd.dev.sigstore.bundle+json;version=0.3"
GITHUB_WORKFLOW_BUILD_TYPES = {
    "https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1",
    "https://actions.github.io/buildtypes/workflow/v1",
}
MAX_BUNDLE_BYTES = 10 * 1024 * 1024
_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
_GIT_SHA_RE = re.compile(r"^[0-9a-f]{40}$")
_REPO_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")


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


def _result(status: str, detail: str, statement: Mapping[str, Any] | None = None) -> VerificationResult:
    return VerificationResult(status, detail, False, False, False, statement)


def _decode_statement(bundle: Mapping[str, Any], max_bundle_bytes: int) -> tuple[dict[str, Any] | None, str | None]:
    try:
        raw_bundle = json.dumps(bundle, sort_keys=True, separators=(",", ":")).encode("utf-8")
    except (TypeError, ValueError, UnicodeEncodeError):
        return None, "bundle is not JSON serializable"
    if len(raw_bundle) > max_bundle_bytes:
        return None, "bundle exceeds configured size limit"
    if bundle.get("mediaType") != SIGSTORE_BUNDLE_MEDIA_TYPE:
        return None, "unsupported Sigstore bundle media type"
    material = bundle.get("verificationMaterial")
    if not isinstance(material, dict):
        return None, "bundle has no verification material"
    entries = material.get("tlogEntries")
    if not isinstance(entries, list) or not entries:
        return None, "bundle has no transparency-log entry"
    envelope = bundle.get("dsseEnvelope")
    if not isinstance(envelope, dict):
        return None, "bundle has no DSSE envelope"
    if envelope.get("payloadType") != INTOTO_PAYLOAD_TYPE:
        return None, "unsupported DSSE payload type"
    signatures = envelope.get("signatures")
    if not isinstance(signatures, list) or len(signatures) != 1 or not isinstance(signatures[0], dict):
        return None, "DSSE envelope must contain exactly one signature"
    payload = envelope.get("payload")
    if not isinstance(payload, str):
        return None, "DSSE payload is missing"
    try:
        decoded = base64.b64decode(payload, validate=True)
        statement = json.loads(decoded.decode("utf-8"))
    except (binascii.Error, UnicodeDecodeError, json.JSONDecodeError, ValueError):
        return None, "DSSE payload is not valid base64-encoded JSON"
    if not isinstance(statement, dict):
        return None, "in-toto statement must be a JSON object"
    return statement, None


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


def verify_github_build_bundle(
    bundle: Mapping[str, Any],
    expected: ExpectedBuild,
    *,
    runner: Callable[..., Any] = subprocess.run,
    python_executable: str = sys.executable,
    timeout_seconds: int = 90,
    max_bundle_bytes: int = MAX_BUNDLE_BYTES,
) -> VerificationResult:
    """Verify a GitHub Sigstore bundle and its exact SLSA provenance claims.

    The pinned sigstore==4.6.0 CLI's `verify github` mode validates the
    certificate chain, GitHub OIDC issuer/identity, DSSE signature, SCT and
    Rekor transparency-log inclusion. The authenticated statement is then
    checked locally against the expected repository, workflow, ref, commit,
    and exact wheel digest. No ZERO supplier approval is inferred.
    """
    try:
        expected.validate()
    except (AttributeError, TypeError, ValueError) as exc:
        return _result("POLICY_HOLD", f"invalid expected build policy: {exc}")
    if not isinstance(bundle, Mapping):
        return _result("PRESENT_NOT_VERIFIED", "bundle must be a JSON object")
    if not isinstance(timeout_seconds, int) or not 1 <= timeout_seconds <= 300:
        return _result("PRESENT_NOT_VERIFIED", "invalid verifier timeout")
    if not isinstance(max_bundle_bytes, int) or not 1024 <= max_bundle_bytes <= MAX_BUNDLE_BYTES:
        return _result("PRESENT_NOT_VERIFIED", "invalid bundle size limit")

    statement, error = _decode_statement(bundle, max_bundle_bytes)
    if error:
        return _result("PRESENT_NOT_VERIFIED", error)
    status, detail = _validate_statement(statement, expected)
    if status:
        return _result(status, detail, statement)

    try:
        with tempfile.TemporaryDirectory(prefix="zero-gh-attestation-") as temp_dir:
            bundle_path = Path(temp_dir) / "attestation.bundle.json"
            bundle_path.write_text(
                json.dumps(bundle, sort_keys=True, separators=(",", ":")),
                encoding="utf-8",
            )
            args = [
                python_executable, "-m", "sigstore", "verify", "github",
                f"sha256:{expected.subject_sha256}",
                "--bundle", bundle_path.as_posix(),
                "--cert-identity", expected.certificate_identity,
                "--repository", expected.repository,
                "--sha", expected.source_commit,
                "--ref", expected.ref,
            ]
            completed = runner(
                args, check=False, capture_output=True, text=True,
                timeout=timeout_seconds,
            )
            if int(getattr(completed, "returncode", 1)) != 0:
                return _result(
                    "VERIFICATION_FAILED",
                    "Sigstore rejected signature, certificate identity/issuer, timestamp, or transparency-log proof",
                    statement,
                )
    except (OSError, subprocess.SubprocessError, TimeoutError, ValueError):
        return _result("VERIFICATION_FAILED", "Sigstore verifier could not complete")

    return VerificationResult(
        "CRYPTOGRAPHICALLY_VERIFIED",
        "Sigstore GitHub verification and exact SLSA subject/source/workflow checks passed; ZERO supplier approval remains separate",
        True, False, False, statement,
    )
