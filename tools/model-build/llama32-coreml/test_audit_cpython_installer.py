import unittest

from audit_cpython_installer import (
    APPLE_SIGNER, IDENTITY, OIDC_ISSUER, classify_attestation,
    require_apple_signer, require_notarized_gatekeeper,
)


class CPythonInstallerAuditTests(unittest.TestCase):
    def test_release_manager_identity_is_exact(self):
        self.assertEqual(IDENTITY, "thomas@python.org")
        self.assertEqual(OIDC_ISSUER, "https://accounts.google.com")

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


if __name__ == "__main__":
    unittest.main()
