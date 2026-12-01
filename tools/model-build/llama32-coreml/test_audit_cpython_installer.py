import unittest
import tempfile
import os
from unittest.mock import patch
from pathlib import Path

from audit_toolchain import (
    classify_integrity_payload, publisher_verification_args, serialize_provenance_bundle,
    runtime_tree_sha256, verify_installer_runtime, verified_pip_executable, verified_pip_environment,
)
from audit_cpython_installer import (
    APPLE_SIGNER, IDENTITY, OIDC_ISSUER, classify_attestation,
    find_python_framework_runtime, require_apple_signer, require_notarized_gatekeeper, verifier_python_path,
)


class CPythonInstallerAuditTests(unittest.TestCase):
    def test_pip_bootstrap_environment_isolated_and_uses_official_pypi(self):
        with tempfile.TemporaryDirectory() as temporary:
            verified = Path(temporary) / "verified-python"
            verified.write_text("verified interpreter")
            with patch("audit_toolchain.sys.executable", str(verified)), patch.dict(
                os.environ,
                {
                    "PYTHONPATH": "/tmp/attacker-modules",
                    "PYTHONHOME": "/verified/runtime",
                    "PYTHONNOUSERSITE": "1",
                    "PIP_INDEX_URL": "https://attacker.invalid/simple",
                    "PIP_EXTRA_INDEX_URL": "https://attacker.invalid/extra",
                },
                clear=False,
            ):
                executable, env = verified_pip_environment(Path(temporary))
        self.assertEqual(executable, str(verified))
        self.assertEqual(env["PYTHONUSERBASE"], str(Path(temporary) / "verified-pip-user"))
        self.assertNotIn("PYTHONPATH", env)
        self.assertNotIn("PYTHONNOUSERSITE", env)
        self.assertEqual(env["PYTHONHOME"], "/verified/runtime")
        self.assertEqual(env["PIP_INDEX_URL"], "https://pypi.org/simple")
        self.assertEqual(env["PIP_CONFIG_FILE"], os.devnull)
        self.assertNotIn("PIP_EXTRA_INDEX_URL", env)

    def test_pip_uses_verified_interpreter_not_runner_override(self):
        with tempfile.TemporaryDirectory() as temporary:
            verified = Path(temporary) / "verified-python"
            runner = Path(temporary) / "runner-python"
            verified.write_text("verified interpreter")
            runner.write_text("runner helper")
            with patch("audit_toolchain.sys.executable", str(verified)), patch.dict(
                os.environ, {"ZERO_PIP_EXECUTABLE": str(runner)}
            ):
                self.assertEqual(verified_pip_executable(), str(verified))

    def test_release_manager_identity_is_exact(self):
        self.assertEqual(IDENTITY, "thomas@python.org")
        self.assertEqual(OIDC_ISSUER, "https://accounts.google.com")

    def test_toolchain_runtime_must_match_verified_installer_framework(self):
        with tempfile.TemporaryDirectory() as temporary:
            framework = Path(temporary) / "Python.framework"
            version = framework / "Versions" / "3.12"
            (version / "bin").mkdir(parents=True)
            (version / "bin" / "python3.12").write_text("verified runtime")
            expected = runtime_tree_sha256(framework)
            actual = verify_installer_runtime(framework, expected, version / "bin" / "python3.12")
            self.assertEqual(actual, expected)

    def test_toolchain_runtime_rejects_mismatched_framework_digest(self):
        with tempfile.TemporaryDirectory() as temporary:
            framework = Path(temporary) / "Python.framework"
            version = framework / "Versions" / "3.12"
            (version / "bin").mkdir(parents=True)
            executable = version / "bin" / "python3.12"
            executable.write_text("verified runtime")
            with self.assertRaisesRegex(RuntimeError, "fingerprint mismatch"):
                verify_installer_runtime(framework, "0" * 64, executable)

    def test_toolchain_runtime_rejects_executable_outside_verified_framework(self):
        with tempfile.TemporaryDirectory() as temporary:
            framework = Path(temporary) / "Python.framework"
            version = framework / "Versions" / "3.12"
            version.mkdir(parents=True)
            outside = Path(temporary) / "python"
            outside.write_text("unverified interpreter")
            expected = runtime_tree_sha256(framework)
            with self.assertRaisesRegex(RuntimeError, "outside the verified installer runtime"):
                verify_installer_runtime(framework, expected, outside)

    def test_toolchain_runtime_rejects_different_base_interpreter(self):
        with tempfile.TemporaryDirectory() as temporary:
            framework = Path(temporary) / "Python.framework"
            version = framework / "Versions" / "3.12"
            version.mkdir(parents=True)
            other = Path(temporary) / "other-python"
            other.mkdir()
            expected = runtime_tree_sha256(framework)
            with self.assertRaisesRegex(RuntimeError, "outside the verified installer runtime"):
                verify_installer_runtime(framework, expected, other / "python")

    def test_verifier_venv_symlink_is_not_resolved_to_base_python(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            base = root / "base-python"
            base.write_text("#!/bin/sh\\n")
            venv_bin = root / "venv" / "bin"
            venv_bin.mkdir(parents=True)
            venv_python = venv_bin / "python"
            venv_python.symlink_to(base)
            selected = verifier_python_path(str(venv_python))
            self.assertEqual(selected, Path(str(venv_python)))
            self.assertTrue(selected.is_symlink())

    def test_extracted_pkg_payload_framework_layout_is_resolved(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            executable = root / "Python_Framework.pkg" / "Payload" / "Versions" / "3.12" / "bin" / "python3.12"
            executable.parent.mkdir(parents=True)
            executable.write_text("#!/bin/sh\\n")
            framework_root = root / "Python_Framework.pkg" / "Payload"
            (framework_root / "Python").symlink_to("Versions/Current/Python")
            found, payload, version_root = find_python_framework_runtime(root)
            self.assertEqual(found, executable)
            self.assertEqual(payload, framework_root)
            self.assertEqual(version_root, framework_root / "Versions" / "3.12")

    def test_extracted_pkg_rejects_ambiguous_runtime_executables(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for name in ("Python_Framework.pkg", "Duplicate_Framework.pkg"):
                executable = root / name / "Payload" / "Versions" / "3.12" / "bin" / "python3.12"
                executable.parent.mkdir(parents=True)
                executable.write_text("#!/bin/sh\\n")
            with self.assertRaises(RuntimeError):
                find_python_framework_runtime(root)

    def test_apple_team_identifier_is_required(self):
        require_apple_signer(
            "Status: signed by a certificate trusted by macOS\n"
            f"1. {APPLE_SIGNER}"
        )

    def test_wrong_apple_team_is_rejected(self):
        with self.assertRaises(RuntimeError):
            require_apple_signer(
                "Status: signed by a certificate trusted by macOS\n"
                "Developer ID Installer: Other Publisher (AAAAAAAAAA)"
            )

    def test_untrusted_apple_chain_is_rejected(self):
        with self.assertRaises(RuntimeError):
            require_apple_signer(
                "Status: signed by a certificate not trusted by macOS\n"
                f"{APPLE_SIGNER}"
            )

    def test_gatekeeper_notarization_is_required(self):
        require_notarized_gatekeeper(
            "python-3.12.10-macos11.pkg: accepted\nsource=Notarized Developer ID"
        )

    def test_gatekeeper_rejection_is_rejected(self):
        with self.assertRaises(RuntimeError):
            require_notarized_gatekeeper("rejected (source=no usable signature)")

    def test_gatekeeper_not_accepted_substring_is_not_mistaken_for_acceptance(self):
        with self.assertRaises(RuntimeError):
            require_notarized_gatekeeper(
                "python-3.12.10-macos11.pkg: not accepted\\n"
                "source=Notarized Developer ID"
            )

    def test_missing_pypi_attestation_is_not_a_pass(self):
        result = classify_attestation(None, http_status=404)
        self.assertEqual(result["status"], "NO_ATTESTATION")
        self.assertFalse(result["cryptographically_verified"])
        self.assertFalse(result["publisher_provenance_passed"])

    def test_present_pypi_attestation_is_not_a_pass_without_verifier(self):
        result = classify_attestation({"attestation_bundles": [{"attestations": [{}]}]})
        self.assertEqual(result["status"], "PRESENT_NOT_VERIFIED")
        self.assertFalse(result["cryptographically_verified"])
        self.assertFalse(result["publisher_provenance_passed"])

    def test_integrity_api_404_is_explicitly_absent_not_verified(self):
        result = classify_integrity_payload(None, http_status=404)
        self.assertEqual(result["status"], "NO_ATTESTATION")
        self.assertFalse(result["cryptographically_verified"])
        self.assertFalse(result["publisher_provenance_passed"])

    def test_integrity_api_attestation_bundle_requires_external_crypto_verification(self):
        result = classify_integrity_payload(
            {"attestation_bundles": [{"attestations": [{"envelope": {}}]}]},
            http_status=200,
        )
        self.assertEqual(result["status"], "PRESENT_NOT_VERIFIED")
        self.assertEqual(result["attestation_bundle_count"], 1)
        self.assertFalse(result["cryptographically_verified"])
        self.assertFalse(result["publisher_provenance_passed"])

    def test_integrity_api_empty_bundle_list_is_not_a_pass(self):
        result = classify_integrity_payload({"attestation_bundles": []}, http_status=200)
        self.assertEqual(result["status"], "NO_ATTESTATION")
        self.assertFalse(result["publisher_provenance_passed"])

    def test_provenance_bundle_serialization_is_valid_json(self):
        bundle = {"publisher": {"kind": "GitHub", "repository": "pypa/packaging"}, "attestations": []}
        encoded = serialize_provenance_bundle({"version": 1}, bundle)
        decoded = __import__("json").loads(encoded)
        self.assertEqual(decoded, {"version": 1, "attestation_bundles": [bundle]})

    def test_github_publisher_verification_uses_signed_repository_claim(self):
        self.assertEqual(
            publisher_verification_args({"kind": "GitHub", "repository": "pypa/packaging"}),
            ["--repository", "https://github.com/pypa/packaging"],
        )

    def test_non_github_publisher_kinds_fail_closed(self):
        for publisher in (
            {"kind": "GitLab", "repository": "group/project"},
            {"kind": "Google", "email": "builder@example.com"},
            {"kind": "CircleCI", "project_id": "project", "pipeline_definition_id": "pipeline"},
        ):
            with self.subTest(publisher=publisher):
                with self.assertRaises(RuntimeError):
                    publisher_verification_args(publisher)

    def test_unknown_publisher_kind_fails_closed(self):
        with self.assertRaises(RuntimeError):
            publisher_verification_args({"kind": "Unknown"})


if __name__ == "__main__":
    unittest.main()
