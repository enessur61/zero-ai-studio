#!/usr/bin/env python3
"""Resolve, PyPI-hash-verify, install offline, and import-test a CPU-only Core ML toolchain.

This audit never downloads model/tokenizer assets and never invokes model conversion.
Only Python package wheels and their metadata are fetched from PyPI.
"""
from __future__ import annotations

import email
import hashlib
import json
import os
import platform
import subprocess
import sys
import urllib.parse
import urllib.error
import urllib.request
import zipfile
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parent

EXPECTED_BASE_RUNTIME_TREE_SHA256 = None


def verify_installer_runtime(framework_root: Path, expected_sha256: str, executable_path: Path) -> str:
    """Bind the running interpreter executable to the extracted, verified installer."""
    framework_root = framework_root.resolve()
    expected_base = (framework_root / "Versions" / "3.12").resolve()
    executable = executable_path.resolve()
    if framework_root.name != "Python.framework" or not expected_base.is_dir():
        raise RuntimeError(f"Unexpected verified Python framework layout: {framework_root}")
    exists = executable.is_file()
    contained = executable.is_relative_to(expected_base)
    if not exists or not contained:
        raise RuntimeError(
            f"Running Python executable is outside the verified installer runtime: "
            f"{executable} (expected beneath {expected_base}; is_file={exists}; "
            f"is_relative_to_base={contained})"
        )
    actual = runtime_tree_sha256(framework_root)
    if not expected_sha256 or actual != expected_sha256:
        raise RuntimeError(
            f"Verified installer framework fingerprint mismatch: {actual} != {expected_sha256}"
        )
    return actual


def verified_pip_executable() -> str:
    """Use pip only through the already verified CPython interpreter."""
    executable = Path(sys.executable)
    if not executable.is_file():
        raise RuntimeError("Verified installer CPython executable is unavailable for pip")
    return str(executable)


def verified_pip_environment(output: Path) -> tuple[str, dict[str, str]]:
    """Bootstrap pip from the verified runtime into an isolated temporary user site."""
    pip_env = os.environ.copy()
    for key in ("PYTHONPATH", "PYTHONEXECUTABLE"):
        pip_env.pop(key, None)
    for key in (
        "PIP_EXTRA_INDEX_URL", "PIP_TRUSTED_HOST", "PIP_FIND_LINKS",
        "PIP_CONSTRAINT", "PIP_REQUIRE_VIRTUALENV",
    ):
        pip_env.pop(key, None)
    pip_env.pop("PYTHONNOUSERSITE", None)
    pip_env["PYTHONUSERBASE"] = str(output / "verified-pip-user")
    pip_env["PIP_CONFIG_FILE"] = os.devnull
    pip_env["PIP_INDEX_URL"] = "https://pypi.org/simple"
    pip_env["PIP_NO_INPUT"] = "1"
    pip_env["PIP_DISABLE_PIP_VERSION_CHECK"] = "1"
    pip_env["PIP_NO_CACHE_DIR"] = "1"
    return verified_pip_executable(), pip_env


def run(args: list[str], *, env: dict[str, str] | None = None) -> str:
    completed = subprocess.run(
        args, check=True, text=True, stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT, env=env
    )
    return completed.stdout


def runtime_tree_sha256(root: Path) -> str:
    digest = hashlib.sha256()
    for path in sorted(root.rglob("*")):
        relative = path.relative_to(root).as_posix()
        if path.is_symlink():
            digest.update(b"L\0" + relative.encode() + b"\0")
            digest.update(os.readlink(path).encode())
        elif path.is_file():
            digest.update(b"F\0" + relative.encode() + b"\0")
            with path.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                    digest.update(chunk)
    return digest.hexdigest()


def wheel_metadata(path: Path) -> tuple[str, str]:
    # PEP 427 wheel filenames begin with normalized distribution and version.
    # Select that wheel's own .dist-info record rather than assuming an archive
    # can contain only one METADATA file (vendored packages may add others).
    parts = path.name[:-4].split("-")
    if len(parts) < 5 or not path.name.endswith(".whl"):
        raise RuntimeError(f"Invalid wheel filename: {path.name}")
    canonical_metadata = f"{parts[0]}-{parts[1]}.dist-info/METADATA"
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        matches = [name for name in names if name == canonical_metadata]
        if len(matches) != 1:
            candidates = [name for name in names if name.endswith(".dist-info/METADATA")]
            raise RuntimeError(
                f"Expected canonical wheel METADATA {canonical_metadata} in "
                f"{path.name}; found {candidates}"
            )
        message = email.message_from_bytes(archive.read(matches[0]))
    name, version = message.get("Name"), message.get("Version")
    if not name or not version:
        raise RuntimeError(f"Missing Name/Version metadata in {path.name}")
    return name, version


def pypi_file_metadata(name: str, version: str, filename: str) -> dict:
    project = urllib.parse.quote(name, safe="")
    release = urllib.parse.quote(version, safe="")
    url = f"https://pypi.org/pypi/{project}/{release}/json"
    request = urllib.request.Request(
        url, headers={"User-Agent": "ZERO-CoreML-Toolchain-Audit/1.0"}
    )
    with urllib.request.urlopen(request, timeout=45) as response:
        payload = json.load(response)
    matches = [item for item in payload.get("urls", []) if item.get("filename") == filename]
    if len(matches) != 1:
        raise RuntimeError(f"PyPI did not return one exact file record for {filename}")
    return matches[0]


def classify_integrity_payload(payload: dict | None, *, http_status: int) -> dict:
    if http_status == 404 or payload is None:
        return {
            "status": "NO_ATTESTATION", "attestation_bundle_count": 0,
            "publisher_identities": [], "cryptographically_verified": False,
            "publisher_provenance_passed": False, "integrity_api_http_status": http_status,
            "payload": None,
        }
    if http_status != 200:
        raise RuntimeError(f"Unexpected PyPI Integrity API HTTP status: {http_status}")
    bundles = payload.get("attestation_bundles", [])
    publishers = [bundle.get("publisher", {}) for bundle in bundles]
    return {
        "status": "PRESENT_NOT_VERIFIED" if bundles else "NO_ATTESTATION",
        "attestation_bundle_count": len(bundles), "publisher_identities": publishers,
        "cryptographically_verified": False, "publisher_provenance_passed": False,
        "integrity_api_http_status": 200, "payload": payload,
    }


def pypi_integrity_provenance(name: str, version: str, filename: str) -> dict:
    project = re.sub(r"[-_.]+", "-", name).lower()
    url = (
        "https://pypi.org/integrity/"
        + urllib.parse.quote(project, safe="-") + "/"
        + urllib.parse.quote(version, safe="") + "/"
        + urllib.parse.quote(filename, safe="") + "/provenance"
    )
    request = urllib.request.Request(
        url, headers={
            "User-Agent": "ZERO-CoreML-Wheel-Provenance-Audit/1.0",
            "Accept": "application/vnd.pypi.integrity.v1+json",
        }
    )
    try:
        with urllib.request.urlopen(request, timeout=45) as response:
            payload = json.load(response)
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return classify_integrity_payload(None, http_status=404)
        raise
    return classify_integrity_payload(payload, http_status=200)


def publisher_verification_args(publisher: dict) -> list[str]:
    kind = publisher.get("kind")
    if kind == "GitHub":
        repository = publisher.get("repository")
        if not repository or repository.count("/") < 1:
            raise RuntimeError(f"Malformed GitHub Trusted Publisher repository: {publisher!r}")
        return ["--repository", f"https://github.com/{repository}"]
    # The pinned pypi-attestations CLI exposes a repository-based verifier.
    # Do not invent flags for other PEP 740 publisher kinds: report them as
    # unsupported and keep their cryptographic status false.
    raise RuntimeError(
        f"Unsupported publisher kind for the pinned verifier CLI: {kind!r}"
    )


def serialize_provenance_bundle(payload: dict, bundle: dict) -> str:
    return json.dumps(
        {"version": payload.get("version", 1), "attestation_bundles": [bundle]},
        indent=2, sort_keys=True,
    ) + "\n"


def verify_pypi_attestations(
    wheel: Path, payload: dict, evidence_dir: Path, cli_path: str
) -> dict:
    bundles = payload.get("attestation_bundles", [])
    if not bundles:
        return {
            "status": "NO_ATTESTATION", "cryptographically_verified": False,
            "publisher_provenance_passed": False, "publisher_verification_results": [],
        }
    cli = Path(cli_path)
    if not cli.is_file():
        raise RuntimeError(f"pypi-attestations verifier executable is missing: {cli_path}")
    evidence_dir.mkdir(parents=True, exist_ok=True)
    results = []
    for index, bundle in enumerate(bundles):
        publisher = bundle.get("publisher", {})
        bundle_file = evidence_dir / f"{wheel.name}.bundle-{index + 1}.provenance.json"
        bundle_file.write_text(
            serialize_provenance_bundle(payload, bundle),
            encoding="utf-8",
        )
        try:
            publisher_args = publisher_verification_args(publisher)
        except RuntimeError as error:
            results.append({
                "publisher": publisher, "return_code": None,
                "cryptographically_verified": False,
                "output": str(error), "provenance_file": bundle_file.name,
                "status": "UNSUPPORTED_PUBLISHER_KIND",
            })
            continue
        command = [
            str(cli), "verify", "pypi",
            *publisher_args,
            "--provenance-file", str(bundle_file), str(wheel),
        ]
        completed = subprocess.run(
            command, check=False, text=True, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
        results.append({
            "publisher": publisher, "return_code": completed.returncode,
            "cryptographically_verified": completed.returncode == 0,
            "output": completed.stdout.strip()[-6000:],
            "provenance_file": bundle_file.name,
            "status": "VERIFIED" if completed.returncode == 0 else "VERIFICATION_FAILED",
        })
    verified = len(results) == len(bundles) and all(
        item["cryptographically_verified"] for item in results
    )
    return {
        "status": "CRYPTOGRAPHICALLY_VERIFIED" if verified else "VERIFICATION_FAILED",
        "cryptographically_verified": verified, "publisher_provenance_passed": verified,
        "publisher_verification_results": results, "repository_policy_approved": False,
    }


def main() -> int:
    if sys.version_info[:3] != (3, 12, 10):
        raise RuntimeError(f"Expected CPython 3.12.10, got {sys.version}")
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise RuntimeError(
            f"Expected macOS ARM64, got {platform.system()} {platform.machine()}"
        )

    framework_text = os.environ.get("ZERO_VERIFIED_PYTHON_FRAMEWORK", "")
    expected_framework_sha256 = os.environ.get("ZERO_VERIFIED_PYTHON_FRAMEWORK_SHA256", "")
    if not framework_text or not expected_framework_sha256:
        raise RuntimeError("Verified installer framework path and SHA-256 are required")
    runtime_sha256 = verify_installer_runtime(
        Path(framework_text), expected_framework_sha256, Path(sys.executable)
    )

    output = Path(os.environ["RUNNER_TEMP"]) / "zero-coreml-toolchain-audit"
    wheelhouse = output / "wheelhouse"
    install_target = output / "site-packages"
    output.mkdir(parents=True, exist_ok=True)
    wheelhouse.mkdir(parents=True, exist_ok=True)
    install_target.mkdir(parents=True, exist_ok=True)
    lock_path = output / "requirements.lock"
    report_path = output / "toolchain-audit.json"

    # The signed installer ships ensurepip but not an installed pip module.
    # Bootstrap only from that runtime's bundled wheel into a temporary user site;
    # never fall back to the hosted runner's Python or pip executable.
    pip_python, pip_env = verified_pip_environment(output)
    run(
        [pip_python, "-m", "ensurepip", "--upgrade", "--user", "--default-pip"],
        env=pip_env,
    )
    pip_version = run([pip_python, "-m", "pip", "--version"], env=pip_env).strip()
    if not pip_version.startswith("pip "):
        raise RuntimeError(f"Verified installer CPython pip bootstrap failed: {pip_version}")
    run([
        pip_python, "-m", "pip", "download",
        "--disable-pip-version-check", "--no-cache-dir",
        "--only-binary=:all:", "--dest", str(wheelhouse),
        "-r", str(ROOT / "candidate-requirements.in"),
    ], env=pip_env)

    wheel_records = []
    seen = set()
    for wheel in sorted(wheelhouse.glob("*.whl")):
        name, version = wheel_metadata(wheel)
        normalized = name.lower().replace("_", "-").replace(".", "-")
        if normalized in seen:
            raise RuntimeError(f"More than one wheel selected for {name}")
        seen.add(normalized)
        actual_hash = hashlib.sha256(wheel.read_bytes()).hexdigest()
        pypi = pypi_file_metadata(name, version, wheel.name)
        expected_hash = pypi.get("digests", {}).get("sha256")
        if not expected_hash or actual_hash != expected_hash:
            raise RuntimeError(f"PyPI SHA-256 mismatch for {wheel.name}")
        integrity = pypi_integrity_provenance(name, version, wheel.name)
        if integrity["status"] == "PRESENT_NOT_VERIFIED":
            cli_path = os.environ.get("ZERO_PYPI_ATTESTATIONS_CLI", "")
            if not cli_path:
                raise RuntimeError("ZERO_PYPI_ATTESTATIONS_CLI is required to verify present PyPI attestations")
            verification = verify_pypi_attestations(
                wheel, integrity["payload"], output / "provenance", cli_path
            )
            integrity.pop("payload", None)
            integrity.update(verification)
        else:
            integrity.pop("payload", None)
            integrity.update({
                "publisher_provenance_passed": False,
                "repository_policy_approved": False,
                "publisher_verification_results": [],
            })
        wheel_records.append({
            "name": name, "version": version, "filename": wheel.name,
            "sha256": actual_hash, "size_bytes": wheel.stat().st_size,
            "pypi_upload_time": pypi.get("upload_time_iso_8601"),
            "pypi_json_provenance_present": bool(pypi.get("provenance")),
            "pypi_integrity_api": integrity,
        })

    if not wheel_records:
        raise RuntimeError("Resolver produced no wheels")
    lock_path.write_text(
        "".join(
            f"{item['name']}=={item['version']} --hash=sha256:{item['sha256']}\n"
            for item in sorted(wheel_records, key=lambda x: x["name"].lower())
        ),
        encoding="utf-8",
    )
    committed_lock = ROOT / "requirements-macos-arm64-py312.lock"
    if not committed_lock.is_file() or committed_lock.read_bytes() != lock_path.read_bytes():
        raise RuntimeError("Resolved wheel graph differs from the committed hash lock")

    run([
        pip_python, "-m", "pip", "install",
        "--disable-pip-version-check", "--no-index",
        "--find-links", str(wheelhouse), "--require-hashes",
        "--target", str(install_target),
        "-r", str(lock_path),
    ], env=pip_env)
    package_env = pip_env.copy()
    package_env["PYTHONPATH"] = str(install_target)
    pip_check = run(
        [pip_python, "-m", "pip", "check"], env=package_env
    ).strip()

    offline_env = os.environ.copy()
    offline_env["PYTHONPATH"] = str(install_target)
    offline_env.update({
        "HF_HUB_OFFLINE": "1",
        "TRANSFORMERS_OFFLINE": "1",
        "HF_HUB_DISABLE_TELEMETRY": "1",
        "CUDA_VISIBLE_DEVICES": "",
        "PYTORCH_ENABLE_MPS_FALLBACK": "0",
    })
    import_test = r'''
import coremltools
import torch
import transformers
import safetensors
import tokenizers
from transformers.models.llama.configuration_llama import LlamaConfig
from transformers.models.llama.tokenization_llama import LlamaTokenizer

assert coremltools.__version__ == "9.0", coremltools.__version__
assert torch.__version__.split("+")[0] == "2.7.0", torch.__version__
assert transformers.__version__ == "5.24.1", transformers.__version__
assert safetensors.__version__ == "0.8.0", safetensors.__version__
assert tokenizers.__version__ == "0.23.3", tokenizers.__version__
assert LlamaConfig.__name__ == "LlamaConfig"
assert LlamaTokenizer.__name__ == "LlamaTokenizer"
cpu_result = torch.tensor([1, 2, 3], device="cpu").sum().item()
assert cpu_result == 6, cpu_result
assert callable(coremltools.convert)
print({
    "coremltools": coremltools.__version__,
    "torch": torch.__version__,
    "transformers": transformers.__version__,
    "safetensors": safetensors.__version__,
    "tokenizers": tokenizers.__version__,
    "llama_config_import": "passed",
    "llama_tokenizer_import": "passed",
    "cpu_tensor_smoke": cpu_result,
    "coreml_convert_api_imported_not_invoked": True,
    "model_assets_downloaded": False,
    "conversion_invoked": False,
    "gpu_provider_invoked": False,
})
'''
    import_output = run([sys.executable, "-c", import_test], env=offline_env)
    final_runtime_sha256 = runtime_tree_sha256(Path(framework_text))
    if final_runtime_sha256 != runtime_sha256:
        raise RuntimeError(
            "Verified CPython.framework changed during toolchain audit: "
            f"{runtime_sha256} -> {final_runtime_sha256}"
        )

    provenance_matrix = {
        "schema_version": 1,
        "purpose": "per-wheel PEP 740 Integrity API evidence with Sigstore verification for every present attestation bundle",
        "wheel_count": len(wheel_records),
        "summary": {
            "no_attestation": sum(1 for item in wheel_records if item["pypi_integrity_api"]["status"] == "NO_ATTESTATION"),
            "cryptographically_verified": sum(1 for item in wheel_records if item["pypi_integrity_api"]["cryptographically_verified"]),
            "verification_failed": sum(1 for item in wheel_records if item["pypi_integrity_api"]["status"] == "VERIFICATION_FAILED"),
            "publisher_provenance_passed": sum(1 for item in wheel_records if item["pypi_integrity_api"]["publisher_provenance_passed"]),
            "repository_policy_approved": 0,
        },
        "wheels": [
            {key: item[key] for key in ("name", "version", "filename", "sha256", "pypi_integrity_api")}
            for item in wheel_records
        ],
    }
    matrix_path = output / "wheel-provenance-matrix.json"
    matrix_path.write_text(json.dumps(provenance_matrix, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    report = {
        "schema_version": 1,
        "purpose": "candidate toolchain resolver and import compatibility audit only",
        "python": {
            "version": sys.version,
            "implementation": platform.python_implementation(),
            "machine": platform.machine(),
            "base_prefix": sys.base_prefix,
            "base_runtime_tree_sha256": runtime_sha256,
            "pip": pip_version,
            "pip_executable": str(Path(sys.executable)),
            "pip_bootstrap": "verified CPython ensurepip bundled wheel installed to isolated temporary user site",
            "pip_execution_scope": "verified CPython 3.12.10; wheel resolution, hash-locked offline installation and pip check use the verified installer runtime",
        },
        "platform": platform.platform(),
        "wheel_count": len(wheel_records),
        "wheels": wheel_records,
        "requirements_lock_sha256": hashlib.sha256(lock_path.read_bytes()).hexdigest(),
        "wheel_provenance_matrix": str(matrix_path),
        "wheel_provenance_summary": provenance_matrix["summary"],
        "pip_check": pip_check,
        "import_test_output": import_output,
        "model_assets_downloaded": False,
        "conversion_invoked": False,
        "gpu_or_provider_invoked": False,
        "production_approval": False,
    }
    report_path.write_text(
        json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    print(json.dumps({
        "wheel_count": len(wheel_records),
        "requirements_lock": str(lock_path),
        "requirements_lock_sha256": report["requirements_lock_sha256"],
        "runtime_tree_sha256": report["python"]["base_runtime_tree_sha256"],
        "import_test_output": import_output,
        "report": str(report_path),
        "wheel_provenance_matrix": str(matrix_path),
        "wheel_provenance_summary": provenance_matrix["summary"],
        "production_approval": False,
    }, indent=2))
    if provenance_matrix["summary"]["verification_failed"] > 0:
        raise RuntimeError(
            f"{provenance_matrix['summary']['verification_failed']} PyPI wheel attestation bundle(s) failed cryptographic verification"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
