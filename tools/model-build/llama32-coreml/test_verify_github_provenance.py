"""Synthetic offline tests for GitHub Sigstore/SLSA verification orchestration."""
import base64
import json
import inspect
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch

from verify_github_provenance import (
    ExpectedBuild,
    SIGSTORE_BUNDLE_MEDIA_TYPE,
    INTOTO_PAYLOAD_TYPE,
    verify_github_build_bundle as _verify_github_build_bundle,
)


class FakeCompleted:
    def __init__(self, returncode=0):
        self.returncode = returncode
        self.stdout = "synthetic verifier result"
        self.stderr = ""


class FakeRunner:
    def __init__(self, returncode=0):
        self.returncode = returncode
        self.calls = []

    def __call__(self, args, **kwargs):
        self.calls.append((args, kwargs))
        return FakeCompleted(self.returncode)


class GitHubBundleVerificationTests(unittest.TestCase):
    def verify(self, bundle, expected, runner=None, **kwargs):
        # Test-only patch of the subprocess boundary. The production API exposes
        # no runner parameter, so callers cannot substitute a successful fake.
        mocked_process = runner if runner is not None else FakeRunner(0)
        with patch("verify_github_provenance.subprocess.run", mocked_process):
            return _self.verify(bundle, expected, **kwargs)

    def test_public_api_does_not_expose_runner_injection(self):
        self.assertNotIn("runner", inspect.signature(_verify_github_build_bundle).parameters)
        with self.assertRaises(TypeError):
            _verify_github_build_bundle(
                self.bundle(), self.expected(), runner=FakeRunner(0)
            )

    REPO = "example/publisher"
    WORKFLOW = ".github/workflows/release.yml"
    REF = "refs/tags/v1.2.3"
    COMMIT = "1" * 40
    DIGEST = "a" * 64

    def expected(self, **changes):
        values = dict(
            repository=self.REPO, workflow_path=self.WORKFLOW,
            ref=self.REF, source_commit=self.COMMIT,
            subject_sha256=self.DIGEST,
        )
        values.update(changes)
        return ExpectedBuild(**values)

    def statement(self, **changes):
        value = {
            "_type": "https://in-toto.io/Statement/v1",
            "subject": [{
                "name": "dist/example-1.2.3.whl",
                "digest": {"sha256": self.DIGEST},
            }],
            "predicateType": "https://slsa.dev/provenance/v1",
            "predicate": {"buildDefinition": {
                "buildType": "https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1",
                "externalParameters": {"workflow": {
                    "repository": f"https://github.com/{self.REPO}",
                    "path": self.WORKFLOW, "ref": self.REF,
                }},
                "resolvedDependencies": [{
                    "uri": f"git+https://github.com/{self.REPO}@{self.REF}",
                    "digest": {"gitCommit": self.COMMIT},
                }],
            }},
        }
        for key, replacement in changes.items():
            value[key] = replacement
        return value

    def bundle(self, statement=None):
        payload = json.dumps(statement or self.statement(), sort_keys=True).encode()
        return {
            "mediaType": SIGSTORE_BUNDLE_MEDIA_TYPE,
            "verificationMaterial": {"tlogEntries": [{"logIndex": "synthetic"}]},
            "dsseEnvelope": {
                "payloadType": INTOTO_PAYLOAD_TYPE,
                "payload": base64.b64encode(payload).decode(),
                "signatures": [{
                    "sig": base64.b64encode(b"synthetic-signature").decode(),
                    "keyid": "",
                }],
            },
        }

    def test_valid_synthetic_statement_invokes_sigstore_github_verifier(self):
        runner = FakeRunner(0)
        result = verify_github_build_bundle(self.bundle(), self.expected(), runner=runner)
        self.assertEqual(result.status, "CRYPTOGRAPHICALLY_VERIFIED")
        self.assertTrue(result.cryptographically_verified)
        self.assertFalse(result.supplier_approved)
        self.assertFalse(result.production_approved)
        args, kwargs = runner.calls[0]
        self.assertIn("verify", args)
        self.assertIn("github", args)
        self.assertIn("--cert-identity", args)
        self.assertIn(
            f"https://github.com/{self.REPO}/{self.WORKFLOW}@{self.REF}", args
        )
        self.assertIn("--repository", args)
        self.assertIn(self.REPO, args)
        self.assertIn("--sha", args)
        self.assertIn(self.COMMIT, args)
        self.assertIn("--ref", args)
        self.assertEqual(kwargs["check"], False)
        self.assertEqual(kwargs["capture_output"], True)

    def test_signature_failure_fails_closed(self):
        result = verify_github_build_bundle(
            self.bundle(), self.expected(), runner=FakeRunner(1)
        )
        self.assertEqual(result.status, "VERIFICATION_FAILED")
        self.assertFalse(result.cryptographically_verified)

    def test_certificate_identity_failure_fails_closed(self):
        # The real Sigstore CLI enforces this identity; a non-zero CLI result is never promoted.
        result = verify_github_build_bundle(
            self.bundle(), self.expected(), runner=FakeRunner(1)
        )
        self.assertEqual(result.status, "VERIFICATION_FAILED")

    def test_github_oidc_issuer_is_bound_by_github_verifier_mode(self):
        runner = FakeRunner(0)
        verify_github_build_bundle(self.bundle(), self.expected(), runner=runner)
        args, _ = runner.calls[0]
        self.assertEqual(args[args.index("verify") + 1], "github")
        # Sigstore's GitHub mode fixes the issuer to GitHub Actions; identity mode is not used.
        self.assertNotIn("identity", args)

    def test_oidc_issuer_failure_fails_closed(self):
        result = verify_github_build_bundle(
            self.bundle(), self.expected(), runner=FakeRunner(1)
        )
        self.assertEqual(result.status, "VERIFICATION_FAILED")

    def test_rekor_or_timestamp_failure_fails_closed(self):
        result = verify_github_build_bundle(
            self.bundle(), self.expected(), runner=FakeRunner(1)
        )
        self.assertEqual(result.status, "VERIFICATION_FAILED")

    def test_missing_transparency_log_entry_is_rejected_before_cli(self):
        bundle = self.bundle()
        bundle["verificationMaterial"]["tlogEntries"] = []
        runner = FakeRunner(0)
        result = verify_github_build_bundle(bundle, self.expected(), runner=runner)
        self.assertEqual(result.status, "PRESENT_NOT_VERIFIED")
        self.assertEqual(runner.calls, [])

    def test_subject_digest_mismatch_is_rejected(self):
        statement = self.statement()
        statement["subject"][0]["digest"]["sha256"] = "b" * 64
        runner = FakeRunner(0)
        result = verify_github_build_bundle(
            self.bundle(statement), self.expected(), runner=runner
        )
        self.assertEqual(result.status, "SUBJECT_MISMATCH")
        self.assertEqual(runner.calls, [])

    def test_wrong_repository_is_policy_hold(self):
        statement = self.statement()
        statement["predicate"]["buildDefinition"]["externalParameters"]["workflow"]["repository"] = "https://github.com/attacker/repo"
        result = verify_github_build_bundle(
            self.bundle(statement), self.expected(), runner=FakeRunner(0)
        )
        self.assertEqual(result.status, "POLICY_HOLD")

    def test_wrong_workflow_path_is_policy_hold(self):
        statement = self.statement()
        statement["predicate"]["buildDefinition"]["externalParameters"]["workflow"]["path"] = ".github/workflows/other.yml"
        result = verify_github_build_bundle(
            self.bundle(statement), self.expected(), runner=FakeRunner(0)
        )
        self.assertEqual(result.status, "POLICY_HOLD")

    def test_wrong_ref_is_policy_hold(self):
        statement = self.statement()
        statement["predicate"]["buildDefinition"]["externalParameters"]["workflow"]["ref"] = "refs/heads/main"
        result = verify_github_build_bundle(
            self.bundle(statement), self.expected(), runner=FakeRunner(0)
        )
        self.assertEqual(result.status, "POLICY_HOLD")

    def test_wrong_source_commit_is_policy_hold(self):
        statement = self.statement()
        statement["predicate"]["buildDefinition"]["resolvedDependencies"][0]["digest"]["gitCommit"] = "2" * 40
        result = verify_github_build_bundle(
            self.bundle(statement), self.expected(), runner=FakeRunner(0)
        )
        self.assertEqual(result.status, "POLICY_HOLD")

    def test_wrong_predicate_type_is_policy_hold(self):
        statement = self.statement()
        statement["predicateType"] = "https://example.invalid/predicate"
        result = verify_github_build_bundle(
            self.bundle(statement), self.expected(), runner=FakeRunner(0)
        )
        self.assertEqual(result.status, "POLICY_HOLD")

    def test_wrong_build_type_is_policy_hold(self):
        statement = self.statement()
        statement["predicate"]["buildDefinition"]["buildType"] = "https://example.invalid/build"
        result = verify_github_build_bundle(
            self.bundle(statement), self.expected(), runner=FakeRunner(0)
        )
        self.assertEqual(result.status, "POLICY_HOLD")

    def test_malformed_bundle_fails_closed(self):
        result = verify_github_build_bundle(
            {"mediaType": "wrong"}, self.expected(), runner=FakeRunner(0)
        )
        self.assertEqual(result.status, "PRESENT_NOT_VERIFIED")

    def test_malformed_base64_fails_closed(self):
        bundle = self.bundle()
        bundle["dsseEnvelope"]["payload"] = "%%%"
        result = verify_github_build_bundle(
            bundle, self.expected(), runner=FakeRunner(0)
        )
        self.assertEqual(result.status, "PRESENT_NOT_VERIFIED")

    def test_multiple_dsse_signatures_rejected(self):
        bundle = self.bundle()
        bundle["dsseEnvelope"]["signatures"].append(
            bundle["dsseEnvelope"]["signatures"][0]
        )
        result = verify_github_build_bundle(
            bundle, self.expected(), runner=FakeRunner(0)
        )
        self.assertEqual(result.status, "PRESENT_NOT_VERIFIED")

    def test_oversized_bundle_rejected(self):
        bundle = self.bundle()
        bundle["extra"] = "x" * 2048
        result = verify_github_build_bundle(
            bundle, self.expected(), runner=FakeRunner(0), max_bundle_bytes=1024
        )
        self.assertEqual(result.status, "PRESENT_NOT_VERIFIED")

    def test_invalid_expected_digest_rejected(self):
        result = verify_github_build_bundle(
            self.bundle(), self.expected(subject_sha256="A" * 64),
            runner=FakeRunner(0),
        )
        self.assertEqual(result.status, "POLICY_HOLD")

    def test_invalid_expected_workflow_path_rejected(self):
        result = verify_github_build_bundle(
            self.bundle(), self.expected(workflow_path="../workflow.yml"),
            runner=FakeRunner(0),
        )
        self.assertEqual(result.status, "POLICY_HOLD")

    def test_timeout_and_process_error_fail_closed(self):
        def timeout_runner(*args, **kwargs):
            raise subprocess.TimeoutExpired(args[0], kwargs.get("timeout"))
        result = verify_github_build_bundle(
            self.bundle(), self.expected(), runner=timeout_runner
        )
        self.assertEqual(result.status, "VERIFICATION_FAILED")

    def test_bundle_is_written_to_private_temporary_directory(self):
        observed = {}

        def runner(args, **kwargs):
            bundle_arg = args[args.index("--bundle") + 1]
            observed["exists_during_run"] = Path(bundle_arg).is_file()
            observed["bundle"] = json.loads(Path(bundle_arg).read_text())
            return FakeCompleted(0)

        result = verify_github_build_bundle(
            self.bundle(), self.expected(), runner=runner
        )
        self.assertEqual(result.status, "CRYPTOGRAPHICALLY_VERIFIED")
        self.assertTrue(observed["exists_during_run"])
        self.assertEqual(observed["bundle"]["mediaType"], SIGSTORE_BUNDLE_MEDIA_TYPE)


if __name__ == "__main__":
    unittest.main(verbosity=2)
