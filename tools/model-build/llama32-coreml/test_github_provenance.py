"""Synthetic offline security tests for github_provenance.py."""
import json
import unittest
import urllib.error
from email.message import Message

from github_provenance import (
    GitHubReadClient,
    RequestRejected,
    _validate_api_url,
)


class FakeResponse:
    def __init__(self, payload, status=200, headers=None):
        self.status = status
        self.headers = Message()
        for key, value in (headers or {}).items():
            self.headers[key] = str(value)
        self._body = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
        self.closed = False
        self.read_sizes = []

    def read(self, size=-1):
        self.read_sizes.append(size)
        if size < 0:
            return self._body
        result, self._body = self._body[:size], self._body[size:]
        return result

    def close(self):
        self.closed = True


class FakeOpener:
    def __init__(self, response=None, error=None):
        self.response = response
        self.error = error
        self.requests = []

    def open(self, request, timeout=15):
        self.requests.append((request, timeout))
        if self.error:
            raise self.error
        return self.response


class GitHubReadClientTests(unittest.TestCase):
    DIGEST = "a" * 64

    def client(self, payload, **kwargs):
        response = payload if isinstance(payload, FakeResponse) else FakeResponse(payload)
        opener = FakeOpener(response=response)
        return GitHubReadClient(opener=opener, resolve_dns=False, **kwargs), opener, response

    def test_attestation_endpoint_is_exact_and_get_only(self):
        client, opener, _ = self.client({"attestations": []})
        result = client.get_attestations("owner/repo", self.DIGEST)
        request, _ = opener.requests[0]
        self.assertEqual(request.method, "GET")
        self.assertEqual(request.full_url, f"https://api.github.com/repos/owner/repo/attestations/{self.DIGEST}?predicate_type=provenance")
        self.assertNotIn("Authorization", request.headers)
        self.assertEqual(result.status, "NO_ATTESTATION")

    def test_attestation_record_normalization_does_not_verify(self):
        payload = {"attestations": [{"id": 7, "bundle_url": "https://example.invalid/bundle", "bundle": {"mediaType": "x"}}]}
        client, _, response = self.client(payload)
        result = client.get_attestations("owner/repo", self.DIGEST)
        self.assertEqual(result.status, "PRESENT_NOT_VERIFIED")
        self.assertEqual(result.data["attestations"][0]["id"], 7)
        self.assertEqual(result.data["attestations"][0]["bundle_url"], "https://example.invalid/bundle")
        self.assertTrue(response.closed)

    def test_environment_list_normalization(self):
        client, _, _ = self.client({"environments": [{
            "name": "release", "protection_rules": [{"type": "required_reviewers"}],
            "deployment_branch_policy": {"protected_branches": True}
        }]})
        result = client.get_environments("owner/repo")
        self.assertEqual(result.status, "PRESENT_NOT_VERIFIED")
        self.assertEqual(result.data["environments"][0]["name"], "release")

    def test_environment_detail_normalization(self):
        client, _, _ = self.client({"name": "release", "protection_rules": [], "deployment_branch_policy": None})
        result = client.get_environment("owner/repo", "release")
        self.assertEqual(result.data["name"], "release")

    def test_environment_name_is_encoded(self):
        client, opener, _ = self.client({"name": "release candidate"})
        client.get_environment("owner/repo", "release candidate")
        self.assertIn("/environments/release%20candidate", opener.requests[0][0].full_url)

    def test_invalid_repo_rejected_before_io(self):
        client, opener, _ = self.client({"attestations": []})
        with self.assertRaises(RequestRejected):
            client.get_environments("owner/../repo")
        self.assertEqual(opener.requests, [])

    def test_invalid_digest_rejected_before_io(self):
        client, opener, _ = self.client({"attestations": []})
        with self.assertRaises(RequestRejected):
            client.get_attestations("owner/repo", "A" * 64)
        self.assertEqual(opener.requests, [])

    def test_invalid_environment_name_rejected_before_io(self):
        client, opener, _ = self.client({"name": "release"})
        with self.assertRaises(RequestRejected):
            client.get_environment("owner/repo", "../secrets")
        self.assertEqual(opener.requests, [])

    def test_external_host_rejected(self):
        for url in ("http://api.github.com/repos/o/r/environments",
                    "https://evil.example/repos/o/r/environments",
                    "https://127.0.0.1/repos/o/r/environments",
                    "https://user@api.github.com/repos/o/r/environments"):
            with self.subTest(url=url), self.assertRaises(RequestRejected):
                _validate_api_url(url)

    def test_unlisted_endpoint_rejected(self):
        with self.assertRaises(RequestRejected):
            _validate_api_url("https://api.github.com/repos/o/r/actions/secrets")

    def test_query_and_fragment_rejected_for_caller_url(self):
        with self.assertRaises(RequestRejected):
            _validate_api_url("https://api.github.com/repos/o/r/environments?x=1")

    def test_oversized_content_length_rejected_and_closed(self):
        response = FakeResponse({"environments": []}, headers={"Content-Length": 1000})
        client, _, _ = self.client(response, max_response_bytes=100)
        result = client.get_environments("owner/repo")
        self.assertEqual(result.status, "NOT_VERIFIED")
        self.assertTrue(response.closed)

    def test_oversized_stream_rejected_and_closed(self):
        response = FakeResponse(b"x" * 101)
        client, _, _ = self.client(response, max_response_bytes=100)
        result = client.get_environments("owner/repo")
        self.assertEqual(result.status, "NOT_VERIFIED")
        self.assertTrue(response.closed)
        self.assertEqual(response.read_sizes, [101])

    def test_malformed_json_fails_closed(self):
        client, _, _ = self.client(b"{")
        result = client.get_environments("owner/repo")
        self.assertEqual(result.status, "NOT_VERIFIED")
        self.assertIsNone(result.data)

    def test_wrong_response_shape_fails_closed(self):
        client, _, _ = self.client({"unexpected": []})
        self.assertEqual(client.get_attestations("owner/repo", self.DIGEST).status, "NOT_VERIFIED")

    def test_http_404_is_not_claimed_as_absence(self):
        opener = FakeOpener(error=urllib.error.HTTPError("url", 404, "Not Found", {}, None))
        client = GitHubReadClient(opener=opener, resolve_dns=False)
        result = client.get_attestations("owner/repo", self.DIGEST)
        self.assertEqual(result.status, "NOT_VERIFIED")

    def test_http_403_fails_closed(self):
        opener = FakeOpener(error=urllib.error.HTTPError("url", 403, "Forbidden", {}, None))
        client = GitHubReadClient(opener=opener, resolve_dns=False)
        self.assertEqual(client.get_environments("owner/repo").status, "NOT_VERIFIED")

    def test_network_error_fails_closed(self):
        opener = FakeOpener(error=OSError("offline"))
        client = GitHubReadClient(opener=opener, resolve_dns=False)
        self.assertEqual(client.get_environments("owner/repo").status, "NOT_VERIFIED")

    def test_response_headers_are_read_only_and_non_authorized(self):
        client, opener, _ = self.client({"environments": []})
        client.get_environments("owner/repo")
        request, _ = opener.requests[0]
        self.assertEqual(request.get_method(), "GET")
        self.assertEqual(request.get_header("Accept"), "application/vnd.github+json")
        self.assertIsNone(request.get_header("Authorization"))

    def test_no_attestation_is_only_successful_empty_list(self):
        client, _, _ = self.client({"attestations": []})
        self.assertEqual(client.get_attestations("owner/repo", self.DIGEST).status, "NO_ATTESTATION")

    def test_constructor_limits_are_validated(self):
        with self.assertRaises(ValueError):
            GitHubReadClient(max_response_bytes=0, resolve_dns=False)
        with self.assertRaises(ValueError):
            GitHubReadClient(timeout_seconds=0, resolve_dns=False)


class NetworkBoundaryTests(unittest.TestCase):
    def test_redirect_is_never_followed(self):
        from github_provenance import RedirectRejected
        opener = FakeOpener(error=RedirectRejected("redirect"))
        client = GitHubReadClient(opener=opener, resolve_dns=False)
        self.assertEqual(client.get_environments("owner/repo").status, "NOT_VERIFIED")
        self.assertEqual(len(opener.requests), 1)

    def test_private_dns_resolution_is_rejected(self):
        from unittest.mock import patch
        from github_provenance import _validate_resolved_addresses
        record = (2, 1, 6, "", ("127.0.0.1", 443))
        with patch("github_provenance.socket.getaddrinfo", return_value=[record]):
            with self.assertRaises(RequestRejected):
                _validate_resolved_addresses("api.github.com")

    def test_public_dns_resolution_is_accepted(self):
        from unittest.mock import patch
        from github_provenance import _validate_resolved_addresses
        record = (2, 1, 6, "", ("140.82.112.5", 443))
        with patch("github_provenance.socket.getaddrinfo", return_value=[record]):
            _validate_resolved_addresses("api.github.com")

    def test_bad_content_length_fails_closed(self):
        response = FakeResponse({"environments": []}, headers={"Content-Length": "not-a-number"})
        client = GitHubReadClient(opener=FakeOpener(response=response), resolve_dns=False)
        result = client.get_environments("owner/repo")
        self.assertEqual(result.status, "NOT_VERIFIED")
        self.assertTrue(response.closed)


if __name__ == "__main__":
    unittest.main()
