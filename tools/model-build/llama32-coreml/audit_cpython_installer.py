#!/usr/bin/env python3
"""Verify the official CPython 3.12.10 macOS installer and fingerprint its payload.

The package is verified before extraction. It is never installed system-wide.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

VERSION = "3.12.10"
IDENTITY = "thomas@python.org"
OIDC_ISSUER = "https://accounts.google.com"
APPLE_SIGNER = "Developer ID Installer: Python Software Foundation (BMM5U3QVKW)"
BASE_URL = "https://www.python.org/ftp/python/3.12.10/"
PACKAGE_NAME = "python-3.12.10-macos11.pkg"


def run(args: list[str], *, env: dict[str, str] | None = None) -> str:
    result = subprocess.run(args, check=False, text=True, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, env=env)
    if result.returncode != 0:
        raise RuntimeError(
            f"Command failed ({result.returncode}): {args!r}\\n{result.stdout}"
        )
    return result.stdout


def require_apple_signer(output: str) -> None:
    if APPLE_SIGNER not in output:
        raise RuntimeError("Installer certificate does not match the pinned Python.org Developer ID Team ID")
    if "Status:" not in output or "trusted" not in output.lower() or "not trusted" in output.lower():
        raise RuntimeError("Apple installer signature chain is not reported as trusted")


def require_notarized_gatekeeper(output: str) -> None:
    lowered = output.lower()
    accepted_line = any(
        line.strip().endswith(": accepted")
        for line in lowered.splitlines()
    )
    if (
        not accepted_line
        or "source=notarized developer id" not in lowered
        or "rejected" in lowered
    ):
        raise RuntimeError("Gatekeeper did not report an accepted Notarized Developer ID installer")


def classify_attestation(provenance: dict | None, *, http_status: int = 200) -> dict:
    if http_status == 404 or provenance is None:
        return {"status": "NO_ATTESTATION", "bundle_count": 0,
                "cryptographically_verified": False, "publisher_provenance_passed": False}
    bundles = provenance.get("attestation_bundles", [])
    if not bundles:
        return {"status": "NO_ATTESTATION", "bundle_count": 0,
                "cryptographically_verified": False, "publisher_provenance_passed": False}
    return {"status": "PRESENT_NOT_VERIFIED", "bundle_count": len(bundles),
            "cryptographically_verified": False, "publisher_provenance_passed": False}


def download(url: str, destination: Path, *, max_bytes: int) -> None:
    request = urllib.request.Request(url, headers={"User-Agent": "ZERO-CPython-Origin-Audit/1.0"})
    with urllib.request.urlopen(request, timeout=90) as response, destination.open("wb") as target:
        if response.geturl().split(":", 1)[0] != "https":
            raise RuntimeError("Refusing non-HTTPS Python.org download")
        total = 0
        while True:
            chunk = response.read(1024 * 1024)
            if not chunk:
                break
            total += len(chunk)
            if total > max_bytes:
                raise RuntimeError(f"Download exceeded configured size bound: {destination.name}")
            target.write(chunk)
    if destination.stat().st_size == 0:
        raise RuntimeError(f"Downloaded empty file: {destination.name}")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def tree_sha256(root: Path) -> str:
    digest = hashlib.sha256()
    for path in sorted(root.rglob("*")):
        relative = path.relative_to(root).as_posix()
        if path.is_symlink():
            digest.update(b"L\0" + relative.encode() + b"\0" + os.readlink(path).encode())
        elif path.is_file():
            digest.update(b"F\0" + relative.encode() + b"\0")
            with path.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                    digest.update(chunk)
    return digest.hexdigest()


def verifier_python_path(value: str) -> Path:
    # Keep the venv's bin/python symlink intact: Path.resolve() follows it to
    # the base interpreter and bypasses the venv's installed site-packages.
    return Path(os.path.abspath(value))


def find_python_framework_runtime(expanded: Path) -> tuple[Path, Path, Path]:
    candidates = [
        item for item in expanded.rglob("python3.12")
        if item.is_file()
        and item.parent.name == "bin"
        and item.parent.parent.name == "3.12"
        and item.parent.parent.parent.name == "Versions"
    ]
    if len(candidates) != 1:
        nearby = [
            item.relative_to(expanded).as_posix()
            for item in expanded.rglob("*")
            if item.name in {"Python.framework", "python3.12", "Python", "Versions"}
        ][:120]
        raise RuntimeError(
            f"Expected exactly one CPython 3.12 framework executable, found {len(candidates)}; "
            f"expanded package paths: {nearby}"
        )
    executable = candidates[0]
    framework_payload_root = executable.parents[3]
    return executable, framework_payload_root, framework_payload_root / "Versions" / "3.12"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--python", required=True, help="Python executable in the isolated, hash-locked Sigstore verifier venv")
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    verifier_python = verifier_python_path(args.python)
    if not verifier_python.is_file():
        raise RuntimeError("Pinned Sigstore verifier Python executable is missing")
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise RuntimeError(f"Expected macOS ARM64 runner, got {platform.system()} {platform.machine()}")

    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    package = output / PACKAGE_NAME
    bundle = output / (PACKAGE_NAME + ".sigstore")
    download(BASE_URL + PACKAGE_NAME, package, max_bytes=100 * 1024 * 1024)
    download(BASE_URL + PACKAGE_NAME + ".sigstore", bundle, max_bytes=5 * 1024 * 1024)

    sigstore_output = run([
        str(verifier_python), "-m", "sigstore", "verify", "identity",
        "--bundle", str(bundle), "--cert-identity", IDENTITY,
        "--cert-oidc-issuer", OIDC_ISSUER, str(package),
    ])
    apple_output = run(["pkgutil", "--check-signature", str(package)])
    require_apple_signer(apple_output)
    gatekeeper_output = run(["spctl", "--assess", "--type", "install", "--verbose=4", str(package)])
    require_notarized_gatekeeper(gatekeeper_output)

    # Expand only after both cryptographic publisher identity and Apple package
    # signature/notarization checks pass. No installer script is executed.
    expanded = output / "expanded-installer"
    if expanded.exists():
        shutil.rmtree(expanded)
    run(["pkgutil", "--expand-full", str(package), str(expanded)])
    _expanded_executable, framework_payload_root, _expanded_version_root = find_python_framework_runtime(expanded)
    # Recreate the framework at its canonical .framework path. This preserves
    # @rpath/@executable_path behavior while remaining entirely under RUNNER_TEMP.
    framework_root = output / "runtime-layout" / "Library" / "Frameworks" / "Python.framework"
    framework_root.parent.mkdir(parents=True, exist_ok=True)
    if framework_root.exists():
        shutil.rmtree(framework_root)
    shutil.copytree(framework_payload_root, framework_root, symlinks=True)
    version_root = framework_root / "Versions" / "3.12"
    executable = version_root / "bin" / "python3.12"
    if not executable.is_file():
        raise RuntimeError(f"Copied framework is missing its CPython executable: {executable}")
    file_output = run(["file", str(executable)])
    if "arm64" not in file_output or "x86_64" not in file_output:
        raise RuntimeError("Extracted CPython executable is not a universal2 arm64+x86_64 binary")

    runtime_env = os.environ.copy()
    for key in ("PYTHONPATH", "PYTHONHOME", "PYTHONEXECUTABLE", "PYTHONUSERBASE"):
        runtime_env.pop(key, None)
    runtime_env.update({
        "PYTHONHOME": str(version_root),
        "PYTHONNOUSERSITE": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
    })
    probe = (
        "import json,platform,sys; "
        "print(json.dumps({'version':sys.version,'implementation':platform.python_implementation(),"
        "'machine':platform.machine(),'prefix':sys.prefix,'base_prefix':sys.base_prefix}))"
    )
    runtime_output = run([str(executable), "-c", probe], env=runtime_env)
    runtime = json.loads(runtime_output.strip().splitlines()[-1])
    if runtime["implementation"] != "CPython" or not runtime["version"].startswith(VERSION + " "):
        raise RuntimeError(f"Extracted installer runtime is not CPython {VERSION}: {runtime}")
    if runtime["machine"] != "arm64":
        raise RuntimeError(f"Extracted universal2 runtime did not execute as arm64: {runtime}")

    framework_sha = tree_sha256(framework_root)
    package_sha = sha256_file(package)
    report = {
        "schema_version": 1,
        "package": PACKAGE_NAME,
        "package_sha256": package_sha,
        "package_size_bytes": package.stat().st_size,
        "sigstore_bundle": bundle.name,
        "sigstore": {
            "verified": True, "certificate_identity": IDENTITY,
            "oidc_issuer": OIDC_ISSUER, "output": sigstore_output.strip(),
        },
        "apple_installer_signature": {
            "verified": True, "expected_signer": APPLE_SIGNER,
            "output": apple_output.strip(),
        },
        "gatekeeper_notarization": {
            "accepted": True, "output": gatekeeper_output.strip(),
        },
        "runtime": {
            **runtime,
            "architecture_slices": file_output.strip(),
            "extracted_framework_root": str(framework_root),
            "framework_tree_sha256": framework_sha,
            "fingerprint_scope": "Python.framework extracted from the Sigstore- and Apple-verified installer; not the runner toolcache",
            "installed_system_wide": False,
        },
        "production_approval": False,
    }
    (output / "installer-origin-audit.json").write_text(
        json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    (output / "installer.sha256").write_text(
        f"{package_sha}  {PACKAGE_NAME}\n", encoding="utf-8"
    )
    (output / "runtime-framework.sha256").write_text(
        f"{framework_sha}  Python.framework\n", encoding="utf-8"
    )
    print(json.dumps({
        "sigstore_verified": True, "apple_signature_verified": True,
        "gatekeeper_notarized": True, "package_sha256": package_sha,
        "runtime_framework_sha256": framework_sha, "runtime": runtime,
        "installed_system_wide": False, "production_approval": False,
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
