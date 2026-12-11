"""Fail-closed, standard-library-only GitHub REST read client.

This module deliberately supports only public GitHub REST GET endpoints needed
for publisher attestation metadata and deployment-environment policy metadata.
It does not download attestation bundles or perform cryptographic verification.
"""
from __future__ import annotations

import ipaddress
import json
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any, Mapping, Protocol

API_HOST = "api.github.com"
API_BASE = f"https://{API_HOST}"
API_VERSION = "2022-11-28"
DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024
MAX_OWNER_REPO_LENGTH = 100
_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
_REPO_PART_RE = re.compile(r"^[A-Za-z0-9_.-]+$")
_ENV_RE = re.compile(r"^[A-Za-z0-9_. -]{1,255}$")
_ATTESTATION_PATH_RE = re.compile(
    r"^/repos/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/attestations/[0-9a-f]{64}$"
)
_ENVIRONMENTS_PATH_RE = re.compile(
    r"^/repos/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/environments(?:/(?:[A-Za-z0-9_.-]|%20)+)?$"
)


class ReadClientError(Exception):
    """Base error for a rejected or unavailable read operation."""


class RequestRejected(ReadClientError):
    """The request violates the fixed public GitHub GET policy."""


class ResponseRejected(ReadClientError):
    """The response is malformed, oversized, or unsafe."""


class RedirectRejected(ReadClientError):
    """Redirects are intentionally not followed."""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise RedirectRejected("GitHub API redirects are not followed")


class ResponseLike(Protocol):
    status: int
    headers: Any

    def read(self, size: int = -1) -> bytes: ...
    def close(self) -> None: ...


class OpenerLike(Protocol):
    def open(self, request: urllib.request.Request, timeout: float = ...) -> ResponseLike: ...


@dataclass(frozen=True)
class ReadResult:
    status: str
    http_status: int | None
    data: Mapping[str, Any] | None
    detail: str


def _validate_repository(repository: str) -> tuple[str, str]:
    if not isinstance(repository, str) or len(repository) > MAX_OWNER_REPO_LENGTH:
        raise RequestRejected("repository must be owner/name")
    parts = repository.split("/")
    if len(parts) != 2 or any(not _REPO_PART_RE.fullmatch(p) for p in parts):
        raise RequestRejected("repository must be a canonical owner/name pair")
    if parts[0] in {".", ".."} or parts[1] in {".", ".."}:
        raise RequestRejected("invalid repository component")
    return parts[0], parts[1]


def _validate_digest(digest: str) -> str:
    if not isinstance(digest, str) or not _SHA256_RE.fullmatch(digest):
        raise RequestRejected("subject digest must be lowercase SHA-256 hex")
    return digest


def _validate_environment_name(name: str) -> str:
    if not isinstance(name, str) or not _ENV_RE.fullmatch(name):
        raise RequestRejected("invalid environment name")
    if name in {".", ".."} or "/" in name or "\\" in name:
        raise RequestRejected("invalid environment path component")
    return name


def _validate_api_url(url: str) -> urllib.parse.SplitResult:
    """Reject arbitrary hosts, credentials, IP literals, and non-HTTPS URLs."""
    try:
        parsed = urllib.parse.urlsplit(url)
        port = parsed.port
    except (TypeError, ValueError) as exc:
        raise RequestRejected("malformed API URL") from exc
    if parsed.scheme != "https" or parsed.hostname != API_HOST or port not in (None, 443):
        raise RequestRejected("only https://api.github.com is allowed")
    if parsed.username is not None or parsed.password is not None:
        raise RequestRejected("URL credentials are forbidden")
    if parsed.fragment or parsed.query:
        raise RequestRejected("caller-supplied query strings and fragments are forbidden")
    try:
        ipaddress.ip_address(parsed.hostname)
    except ValueError:
        pass
    else:
        raise RequestRejected("IP-literal hosts are forbidden")
    if parsed.path.startswith("//") or "\\" in parsed.path:
        raise RequestRejected("ambiguous URL path")
    if not (_ATTESTATION_PATH_RE.fullmatch(parsed.path)
            or _ENVIRONMENTS_PATH_RE.fullmatch(parsed.path)):
        raise RequestRejected("endpoint is outside the public GitHub GET allowlist")
    return parsed


def _validate_resolved_addresses(host: str) -> None:
    """Fail closed if DNS resolves the fixed API host to a non-global address."""
    try:
        records = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise RequestRejected("GitHub API host DNS resolution failed") from exc
    if not records:
        raise RequestRejected("GitHub API host has no DNS addresses")
    for record in records:
        address = record[4][0].split("%", 1)[0]
        try:
            ip = ipaddress.ip_address(address)
        except ValueError as exc:
            raise RequestRejected("invalid DNS address") from exc
        if not ip.is_global:
            raise RequestRejected("GitHub API DNS resolved to a non-public address")


def _default_opener() -> OpenerLike:
    return urllib.request.build_opener(_NoRedirect())


class GitHubReadClient:
    """GET-only reader for a narrow set of public GitHub REST endpoints."""

    def __init__(
        self,
        *,
        opener: OpenerLike | None = None,
        max_response_bytes: int = DEFAULT_MAX_RESPONSE_BYTES,
        timeout_seconds: float = 15.0,
        resolve_dns: bool = True,
    ) -> None:
        if not isinstance(max_response_bytes, int) or not 1 <= max_response_bytes <= 10 * 1024 * 1024:
            raise ValueError("max_response_bytes must be between 1 and 10 MiB")
        if not isinstance(timeout_seconds, (int, float)) or not 0 < timeout_seconds <= 60:
            raise ValueError("timeout_seconds must be between 0 and 60")
        self._opener = opener or _default_opener()
        self._max_bytes = max_response_bytes
        self._timeout = float(timeout_seconds)
        self._resolve_dns = resolve_dns

    def get_attestations(self, repository: str, subject_sha256: str) -> ReadResult:
        owner, repo = _validate_repository(repository)
        digest = _validate_digest(subject_sha256)
        path = f"/repos/{owner}/{repo}/attestations/{digest}"
        return self._get(path, query={"predicate_type": "provenance"}, kind="attestations")

    def get_environments(self, repository: str) -> ReadResult:
        owner, repo = _validate_repository(repository)
        return self._get(f"/repos/{owner}/{repo}/environments", kind="environments")

    def get_environment(self, repository: str, environment_name: str) -> ReadResult:
        owner, repo = _validate_repository(repository)
        name = _validate_environment_name(environment_name)
        encoded = urllib.parse.quote(name, safe="._-")
        return self._get(
            f"/repos/{owner}/{repo}/environments/{encoded}",
            kind="environment",
        )

    def _get(
        self,
        path: str,
        *,
        kind: str,
        query: Mapping[str, str] | None = None,
    ) -> ReadResult:
        query_string = urllib.parse.urlencode(query or {})
        url = f"{API_BASE}{path}" + (f"?{query_string}" if query_string else "")
        # Validate the base URL and exact allowlisted path before adding our own
        # fixed query parameter.
        parsed = _validate_api_url(f"{API_BASE}{path}")
        if self._resolve_dns:
            _validate_resolved_addresses(parsed.hostname or "")
        request = urllib.request.Request(
            url,
            headers={
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": API_VERSION,
                "User-Agent": "ZERO-Supply-Chain-Audit/1.0",
            },
            method="GET",
        )
        response = None
        try:
            response = self._opener.open(request, timeout=self._timeout)
            status = int(response.status)
            if status != 200:
                return ReadResult("NOT_VERIFIED", status, None, "GitHub returned a non-success status")
            length = response.headers.get("Content-Length")
            if length is not None:
                try:
                    if int(length) < 0 or int(length) > self._max_bytes:
                        raise ResponseRejected("response Content-Length exceeds configured limit")
                except ValueError as exc:
                    raise ResponseRejected("invalid response Content-Length") from exc
            body = response.read(self._max_bytes + 1)
            if len(body) > self._max_bytes:
                raise ResponseRejected("response body exceeds configured limit")
            payload = json.loads(body.decode("utf-8"))
            normalized = self._normalize(payload, kind)
            if kind == "attestations" and not normalized.get("attestations"):
                return ReadResult("NO_ATTESTATION", status, normalized, "No attestation records returned")
            return ReadResult("PRESENT_NOT_VERIFIED", status, normalized, "Metadata retrieved; no cryptographic verification performed")
        except urllib.error.HTTPError as exc:
            exc.close()
            # A 404 may mean a missing repository, endpoint, or attestation;
            # never promote it to a verified absence.
            return ReadResult("NOT_VERIFIED", exc.code, None, "GitHub HTTP error; absence is not established")
        except RedirectRejected:
            return ReadResult("NOT_VERIFIED", None, None, "Redirect refused by policy")
        except (urllib.error.URLError, TimeoutError, OSError):
            return ReadResult("NOT_VERIFIED", None, None, "GitHub read failed")
        except (UnicodeDecodeError, json.JSONDecodeError, ResponseRejected, RequestRejected):
            return ReadResult("NOT_VERIFIED", None, None, "Response rejected by fail-closed validation")
        finally:
            if response is not None:
                response.close()

    @staticmethod
    def _normalize(payload: Any, kind: str) -> dict[str, Any]:
        if not isinstance(payload, dict):
            raise ResponseRejected("expected a JSON object")
        if kind == "attestations":
            records = payload.get("attestations")
            if not isinstance(records, list):
                raise ResponseRejected("attestations response has no list")
            clean = []
            for item in records:
                if not isinstance(item, dict):
                    raise ResponseRejected("invalid attestation record")
                clean.append({
                    "id": item.get("id"),
                    "created_at": item.get("created_at"),
                    "updated_at": item.get("updated_at"),
                    "bundle": item.get("bundle") if isinstance(item.get("bundle"), dict) else None,
                    "bundle_url": item.get("bundle_url") if isinstance(item.get("bundle_url"), str) else None,
                    "repository_id": item.get("repository_id"),
                    "workflow": item.get("workflow") if isinstance(item.get("workflow"), dict) else None,
                })
            return {"attestations": clean}
        if kind == "environments":
            environments = payload.get("environments")
            if not isinstance(environments, list):
                raise ResponseRejected("environment response has no list")
            clean = []
            for item in environments:
                if not isinstance(item, dict) or not isinstance(item.get("name"), str):
                    raise ResponseRejected("invalid environment record")
                clean.append({
                    "name": item["name"],
                    "html_url": item.get("html_url") if isinstance(item.get("html_url"), str) else None,
                    "protection_rules": item.get("protection_rules") if isinstance(item.get("protection_rules"), list) else [],
                    "deployment_branch_policy": item.get("deployment_branch_policy") if isinstance(item.get("deployment_branch_policy"), dict) else None,
                })
            return {"environments": clean}
        if kind == "environment":
            if not isinstance(payload.get("name"), str):
                raise ResponseRejected("environment detail has no name")
            rules = payload.get("protection_rules", [])
            if not isinstance(rules, list):
                raise ResponseRejected("invalid environment protection rules")
            policy = payload.get("deployment_branch_policy")
            if policy is not None and not isinstance(policy, dict):
                raise ResponseRejected("invalid deployment branch policy")
            return {
                "name": payload["name"],
                "protection_rules": rules,
                "deployment_branch_policy": policy,
            }
        raise ResponseRejected("unsupported response type")
