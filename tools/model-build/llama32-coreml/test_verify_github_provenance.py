"""Synthetic offline tests for isolated GitHub Sigstore/SLSA verification."""
import base64
import json
import inspect
import os
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from verify_github_provenance import (
    ExpectedBuild,
    SIGSTORE_BUNDLE_MEDIA_TYPE,
    INTOTO_PAYLOAD_TYPE,
    verify_github_build_bundle as _verify_github_build_bundle,
    _TRUSTED_EXECUTABLE,
)


class FakeCompleted:
    def __init__(self, returncode=0):
        self.returncode = returncode
        self.killed = False
        self.wait_calls = []
        self.pid = 4242

    def wait(self, timeout=None):
        self.wait_calls.append(timeout)
        return self.returncode

    def kill(self):
        self.killed = True
        self.returncode = -9


class FakeRunner:
    def __init__(self, returncode=0, on_call=None):
        self.returncode = returncode
        self.on_call = on_call
        self.calls = []
        self.processes = []
        self.cwd_exists_at_call = []

    def __call__(self, args, **kwargs):
        self.calls.append((args, kwargs))
        if "cwd" in kwargs:
            self.cwd_exists_at_call.append(Path(kwargs["cwd"]).is_dir())
        if self.on_call:
            self.on_call(args, kwargs)
        process = FakeCompleted(self.returncode)
        self.processes.append(process)
        return process


class GitHubBundleVerificationTests(unittest.TestCase):
    REPO = "example/publisher"
    WORKFLOW = ".github/workflows/release.yml"
    REF = "refs/tags/v1.2.3"
    COMMIT = "1" * 40
    DIGEST = "a" * 64

    def setUp(self):
        self.runner = FakeRunner(0)
        self.patch_runner = patch("verify_github_provenance._TRUSTED_POPEN", self.runner)
        self.patch_runner.start()
        self.addCleanup(self.patch_runner.stop)

    def verify(self, bundle, expected, runner=None, **kwargs):
        if runner is None:
            return _verify_github_build_bundle(bundle, expected, **kwargs)
        with patch("verify_github_provenance._TRUSTED_POPEN", runner):
            return _verify_github_build_bundle(bundle, expected, **kwargs)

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

    def test_public_api_does_not_expose_process_or_interpreter_injection(self):
        parameters = inspect.signature(_verify_github_build_bundle).parameters
        self.assertNotIn("runner", parameters)
        self.assertNotIn("python_executable", parameters)
        with self.assertRaises(TypeError):
            _verify_github_build_bundle(self.bundle(), self.expected(), runner=FakeRunner(0))
        with self.assertRaises(TypeError):
            _verify_github_build_bundle(self.bundle(), self.expected(), python_executable="/tmp/fake")

    def test_valid_synthetic_statement_uses_isolated_sigstore_command(self):
        result = self.verify(self.bundle(), self.expected())
        self.assertEqual(result.status, "VERIFIER_PROCESS_SUCCEEDED_UNCONFIRMED")
        self.assertTrue(result.process_succeeded)
        self.assertFalse(result.cryptographically_verified)
        self.assertFalse(result.supplier_approved)
        self.assertFalse(result.production_approved)
        args, kwargs = self.runner.calls[0]
        self.assertEqual(args[0], _TRUSTED_EXECUTABLE)
        self.assertEqual(args[1:4], ["-I", "-m", "sigstore"])
        self.assertIn("verify", args)
        self.assertIn("github", args)
        self.assertIn("--cert-identity", args)
        self.assertIn(f"https://github.com/{self.REPO}/{self.WORKFLOW}@{self.REF}", args)
        self.assertIn("--repository", args)
        self.assertIn(self.REPO, args)
        self.assertIn("--sha", args)
        self.assertIn(self.COMMIT, args)
        self.assertIn("--ref", args)
        self.assertEqual(kwargs["shell"], False)
        self.assertTrue(kwargs["start_new_session"])
        self.assertEqual(kwargs["close_fds"], True)
        self.assertNotIn("PATH", kwargs["env"])
        self.assertNotIn("PYTHONPATH", kwargs["env"])
        self.assertNotIn("LD_PRELOAD", kwargs["env"])
        self.assertEqual(kwargs["stdin"], subprocess.DEVNULL)
        self.assertEqual(kwargs["stdout"], subprocess.DEVNULL)
        self.assertEqual(kwargs["stderr"], subprocess.DEVNULL)
        self.assertEqual(self.runner.cwd_exists_at_call, [True])

    def test_runtime_interpreter_and_subprocess_module_mutations_do_not_change_captured_boundary(self):
        replacement = FakeRunner(0)
        with patch("verify_github_provenance._TRUSTED_POPEN", replacement), \
             patch("verify_github_provenance.sys.executable", "/tmp/attacker-python"), \
             patch("verify_github_provenance.subprocess.Popen", side_effect=AssertionError("module Popen used")), \
             patch.dict(os.environ, {
                 "PYTHONPATH": "/tmp/attacker-modules",
                 "PYTHONHOME": "/tmp/attacker-home",
                 "LD_PRELOAD": "/tmp/attacker.so",
                 "DYLD_INSERT_LIBRARIES": "/tmp/attacker.dylib",
             }, clear=False):
            result = _verify_github_build_bundle(self.bundle(), self.expected())
        self.assertEqual(result.status, "VERIFIER_PROCESS_SUCCEEDED_UNCONFIRMED")
        self.assertTrue(result.process_succeeded)
        self.assertFalse(result.cryptographically_verified)
        args, kwargs = replacement.calls[0]
        self.assertEqual(args[0], _TRUSTED_EXECUTABLE)
        self.assertIn("-I", args)
        self.assertNotIn("PYTHONPATH", kwargs["env"])
        self.assertNotIn("PYTHONHOME", kwargs["env"])
        self.assertNotIn("LD_PRELOAD", kwargs["env"])
        self.assertNotIn("DYLD_INSERT_LIBRARIES", kwargs["env"])

    def test_nonzero_exit_code_fails_closed(self):
        result = self.verify(self.bundle(), self.expected(), runner=FakeRunner(1))
        self.assertEqual(result.status, "VERIFICATION_FAILED")
        self.assertFalse(result.cryptographically_verified)

    def test_boolean_or_non_integer_exit_code_fails_closed(self):
        for code in (True, "0", None):
            with self.subTest(code=code):
                runner = FakeRunner(code)
                result = self.verify(self.bundle(), self.expected(), runner=runner)
                self.assertEqual(result.status, "VERIFICATION_FAILED")
                self.assertFalse(result.cryptographically_verified)

    def test_timeout_kills_process_and_fails_closed(self):
        class TimeoutProcess(FakeCompleted):
            def wait(self, timeout=None):
                self.wait_calls.append(timeout)
                raise subprocess.TimeoutExpired("sigstore", timeout)
        class TimeoutRunner(FakeRunner):
            def __call__(self, args, **kwargs):
                self.calls.append((args, kwargs))
                process = TimeoutProcess(0)
                self.processes.append(process)
                return process
        runner = TimeoutRunner()
        with patch("verify_github_provenance.os.killpg") as killpg:
            result = self.verify(self.bundle(), self.expected(), runner=runner)
        self.assertEqual(result.status, "VERIFICATION_FAILED")
        self.assertEqual(runner.processes[0].wait_calls[-1], 5)
        killpg.assert_called_once_with(4242, __import__("signal").SIGKILL)

    def test_fake_zero_exit_never_produces_cryptographic_success(self):
        fake = FakeRunner(0)
        result = self.verify(self.bundle(), self.expected(), runner=fake)
        self.assertEqual(result.status, "VERIFIER_PROCESS_SUCCEEDED_UNCONFIRMED")
        self.assertTrue(result.process_succeeded)
        self.assertFalse(result.cryptographically_verified)
        self.assertFalse(result.supplier_approved)
        self.assertFalse(result.production_approved)

    def test_timeout_uses_process_group_kill_and_bounded_reap(self):
        class TimeoutProcess(FakeCompleted):
            def wait(self, timeout=None):
                self.wait_calls.append(timeout)
                if timeout == 5:
                    return -9
                raise subprocess.TimeoutExpired("sigstore", timeout)
        class TimeoutRunner(FakeRunner):
            def __call__(self, args, **kwargs):
                self.calls.append((args, kwargs))
                process = TimeoutProcess(0)
                self.processes.append(process)
                return process
        runner = TimeoutRunner()
        with patch("verify_github_provenance.os.killpg") as killpg:
            result = self.verify(self.bundle(), self.expected(), runner=runner)
        self.assertEqual(result.status, "VERIFICATION_FAILED")
        self.assertEqual(runner.processes[0].wait_calls, [90, 5])
        killpg.assert_called_once_with(4242, __import__("signal").SIGKILL)

    def test_process_creation_error_fails_closed(self):
        def broken_popen(*args, **kwargs):
            raise OSError("synthetic process creation failure")
        result = self.verify(self.bundle(), self.expected(), runner=broken_popen)
        self.assertEqual(result.status, "VERIFICATION_FAILED")

    def test_process_wait_error_fails_closed(self):
        class BrokenProcess(FakeCompleted):
            def wait(self, timeout=None):
                raise RuntimeError("synthetic wait failure")
        class BrokenRunner(FakeRunner):
            def __call__(self, args, **kwargs):
                self.calls.append((args, kwargs))
                return BrokenProcess(0)
        result = self.verify(self.bundle(), self.expected(), runner=BrokenRunner())
        self.assertEqual(result.status, "VERIFICATION_FAILED")

    def test_missing_transparency_log_entry_is_rejected_before_process(self):
        bundle = self.bundle()
        bundle["verificationMaterial"]["tlogEntries"] = []
        result = self.verify(bundle, self.expected())
        self.assertEqual(result.status, "PRESENT_NOT_VERIFIED")
        self.assertEqual(self.runner.calls, [])

    def test_subject_digest_mismatch_is_rejected(self):
        statement = self.statement()
        statement["subject"][0]["digest"]["sha256"] = "b" * 64
        result = self.verify(self.bundle(statement), self.expected())
        self.assertEqual(result.status, "SUBJECT_MISMATCH")
        self.assertEqual(self.runner.calls, [])

    def test_wrong_repository_is_policy_hold(self):
        statement = self.statement()
        statement["predicate"]["buildDefinition"]["externalParameters"]["workflow"]["repository"] = "https://github.com/attacker/repo"
        self.assertEqual(self.verify(self.bundle(statement), self.expected()).status, "POLICY_HOLD")

    def test_wrong_workflow_path_is_policy_hold(self):
        statement = self.statement()
        statement["predicate"]["buildDefinition"]["externalParameters"]["workflow"]["path"] = ".github/workflows/other.yml"
        self.assertEqual(self.verify(self.bundle(statement), self.expected()).status, "POLICY_HOLD")

    def test_wrong_ref_is_policy_hold(self):
        statement = self.statement()
        statement["predicate"]["buildDefinition"]["externalParameters"]["workflow"]["ref"] = "refs/heads/main"
        self.assertEqual(self.verify(self.bundle(statement), self.expected()).status, "POLICY_HOLD")

    def test_wrong_source_commit_is_policy_hold(self):
        statement = self.statement()
        statement["predicate"]["buildDefinition"]["resolvedDependencies"][0]["digest"]["gitCommit"] = "2" * 40
        self.assertEqual(self.verify(self.bundle(statement), self.expected()).status, "POLICY_HOLD")

    def test_wrong_predicate_type_is_policy_hold(self):
        statement = self.statement()
        statement["predicateType"] = "https://example.invalid/predicate"
        self.assertEqual(self.verify(self.bundle(statement), self.expected()).status, "POLICY_HOLD")

    def test_wrong_build_type_is_policy_hold(self):
        statement = self.statement()
        statement["predicate"]["buildDefinition"]["buildType"] = "https://example.invalid/build"
        self.assertEqual(self.verify(self.bundle(statement), self.expected()).status, "POLICY_HOLD")

    def test_malformed_bundle_fails_closed(self):
        self.assertEqual(self.verify({"mediaType": "wrong"}, self.expected()).status, "PRESENT_NOT_VERIFIED")

    def test_malformed_base64_fails_closed(self):
        bundle = self.bundle()
        bundle["dsseEnvelope"]["payload"] = "%%%"
        self.assertEqual(self.verify(bundle, self.expected()).status, "PRESENT_NOT_VERIFIED")

    def test_multiple_dsse_signatures_rejected(self):
        bundle = self.bundle()
        bundle["dsseEnvelope"]["signatures"].append(bundle["dsseEnvelope"]["signatures"][0])
        self.assertEqual(self.verify(bundle, self.expected()).status, "PRESENT_NOT_VERIFIED")

    def test_oversized_bundle_rejected(self):
        bundle = self.bundle()
        bundle["extra"] = "x" * 2048
        self.assertEqual(
            self.verify(bundle, self.expected(), max_bundle_bytes=1024).status,
            "PRESENT_NOT_VERIFIED",
        )

    def test_non_json_values_and_cycles_are_rejected(self):
        bundle = self.bundle()
        bundle["extra"] = float("nan")
        self.assertEqual(self.verify(bundle, self.expected()).status, "PRESENT_NOT_VERIFIED")
        cyclic = self.bundle()
        cyclic["cycle"] = cyclic
        self.assertEqual(self.verify(cyclic, self.expected()).status, "PRESENT_NOT_VERIFIED")

    def test_excessive_json_depth_is_rejected(self):
        bundle = self.bundle()
        nested = {}
        cursor = nested
        for _ in range(70):
            cursor["next"] = {}
            cursor = cursor["next"]
        bundle["extra"] = nested
        self.assertEqual(self.verify(bundle, self.expected()).status, "PRESENT_NOT_VERIFIED")

    def test_duplicate_json_keys_in_dsse_statement_are_rejected(self):
        duplicate_payload = b'{"_type":"wrong","_type":"https://in-toto.io/Statement/v1"}'
        bundle = self.bundle()
        bundle["dsseEnvelope"]["payload"] = base64.b64encode(duplicate_payload).decode()
        result = self.verify(bundle, self.expected())
        self.assertEqual(result.status, "PRESENT_NOT_VERIFIED")
        self.assertEqual(self.runner.calls, [])

    def test_parser_recursion_error_is_fail_closed(self):
        deep_payload = b'[' * 2000 + b'0' + b']' * 2000
        bundle = self.bundle()
        bundle["dsseEnvelope"]["payload"] = base64.b64encode(deep_payload).decode()
        self.assertEqual(self.verify(bundle, self.expected()).status, "PRESENT_NOT_VERIFIED")

    def test_bundle_is_serialized_once_and_same_snapshot_reaches_process(self):
        bundle = self.bundle()
        original_snapshot = json.dumps(bundle, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()
        observed = {}
        def mutate_after_snapshot(args, kwargs):
            bundle["dsseEnvelope"]["payload"] = "attacker-mutated"
            path = Path(args[args.index("--bundle") + 1])
            observed["during_exists"] = path.is_file()
            observed["bytes"] = path.read_bytes()
            observed["mode"] = path.stat().st_mode & 0o777
            observed["path"] = path
        runner = FakeRunner(0, on_call=mutate_after_snapshot)
        with patch("verify_github_provenance.subprocess.Popen", runner), \
             patch("verify_github_provenance.json.dumps", wraps=json.dumps) as dumps:
            result = _verify_github_build_bundle(bundle, self.expected())
        self.assertEqual(result.status, "VERIFIER_PROCESS_SUCCEEDED_UNCONFIRMED")
        self.assertFalse(result.cryptographically_verified)
        self.assertEqual(dumps.call_count, 1)
        self.assertTrue(observed["during_exists"])
        self.assertEqual(observed["bytes"], original_snapshot)
        self.assertEqual(observed["mode"], 0o600)
        self.assertFalse(observed["path"].exists())

    def test_bundle_file_is_created_inside_private_temp_directory(self):
        observed = {}
        def inspect_path(args, kwargs):
            path = Path(args[args.index("--bundle") + 1])
            observed["path"] = path
            observed["cwd"] = Path(kwargs["cwd"])
            observed["directory_mode"] = observed["cwd"].stat().st_mode & 0o777
        result = self.verify(self.bundle(), self.expected(), runner=FakeRunner(0, on_call=inspect_path))
        self.assertEqual(result.status, "VERIFIER_PROCESS_SUCCEEDED_UNCONFIRMED")
        self.assertFalse(result.cryptographically_verified)
        self.assertEqual(observed["path"].parent, observed["cwd"])
        self.assertEqual(observed["directory_mode"], 0o700)
        self.assertFalse(observed["path"].exists())

    def test_invalid_expected_digest_rejected(self):
        result = self.verify(self.bundle(), self.expected(subject_sha256="A" * 64))
        self.assertEqual(result.status, "POLICY_HOLD")

    def test_invalid_expected_workflow_path_rejected(self):
        result = self.verify(self.bundle(), self.expected(workflow_path="../workflow.yml"))
        self.assertEqual(result.status, "POLICY_HOLD")

    def test_boolean_timeout_and_size_values_are_rejected(self):
        self.assertEqual(self.verify(self.bundle(), self.expected(), timeout_seconds=True).status, "PRESENT_NOT_VERIFIED")
        self.assertEqual(self.verify(self.bundle(), self.expected(), max_bundle_bytes=True).status, "PRESENT_NOT_VERIFIED")

    def test_invalid_expected_object_fails_closed(self):
        self.assertEqual(self.verify(self.bundle(), object()).status, "POLICY_HOLD")


if __name__ == "__main__":
    unittest.main(verbosity=2)
