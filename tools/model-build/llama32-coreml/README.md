# Offline Llama 3.2 source provenance validator

This directory contains a standard-library-only, read-only validator for locally supplied provenance metadata and files. It does not access the network: Git lazy-fetch is disabled and all Git protocols are denied in its subprocess environment. It does not fetch Git objects, download, install, copy, convert, sign, or modify model assets. Git inspection is restricted to an already-existing local clone and its already-present object database. The tool emits a JSON report to stdout only.

## Run

```bash
python3 validate_source_provenance.py \
  --root /path/to/local/source-files \
  --manifest /path/to/local/provenance.json \
  --git-repo /path/to/already-cloned/local-huggingface-repository
```

Exit code 0 means the declared local source inventory, Git commit/tree membership, file bytes, tokenizer revision binding, and license/AUP document markers passed. Exit code 2 means validation failed.

## Checks

- exact official Meta model repository identifier for the declared 1B/3B variant;
- canonical local Git origin URL for that repository, read from local Git config only;
- full 40-character revision resolves to an existing commit object in the local object database;
- every declared source path is a regular file in that exact commit tree;
- local file bytes match the commit blob, or (for Git LFS) the committed LFS pointer's SHA-256 and size;
- exact local file inventory, byte length, SHA-256, tokenizer repository/revision binding;
- license and AUP paths are explicitly identified and their text contains required Llama Community License / Meta Acceptable Use Policy identity markers;
- no symlinks, path traversal, Unicode/case collisions or undeclared files.

## Trust boundary

A passing report is **not** an upstream signature verification, cryptographic proof that Meta published the local Git remote, a legal opinion, proof that an account holder accepted the license, Core ML artifact verification, or production approval. A local Git remote URL is configurable metadata; a Git commit hash authenticates object contents only relative to the object ID and does not authenticate its publisher. The validator intentionally does not invent or pin an upstream public key. Publisher signature status is always reported as false. The JSON report distinguishes a manifest claim (`license_acceptance_claimed`) and a non-empty reference (`license_acceptance_reference_present`) from verified consent; `license_acceptance_verified` is always false because this tool does not inspect an authoritative consent receipt.

The license marker checks detect obvious wrong/placeholder documents; they do not prove the documents are authentic or complete. `license.acceptance_record` is a recorded reference, not a verified consent receipt. Production approval, signature verification, and Core ML artifact verification always remain false.

## Tests

```bash
python3 -m unittest -v
```

All test assets and the local Git repository are generated synthetically in temporary directories. The synthetic weights bytes are not model weights; the synthetic license/AUP text is not official legal text; the synthetic commit is not a Meta commit. Tests require only Python's standard library and a local Git executable. No test accesses the network.


## CPython 3.12.10 installer-origin audit (macOS ARM64 CI)

The native iOS workflow has a separate, hash-locked Sigstore verifier environment sourced from the upstream `sigstore-python` dependency lock at commit `181074f4dc11b7e85ef44556e25248ef14fcb554`. The lock is committed as `sigstore-verifier-requirements.lock`; the pinned upstream lock currently selects `sigstore==4.4.0`.

The installer audit downloads only the official Python.org CPython 3.12.10 universal2 installer and its adjacent `.sigstore` bundle:
- `https://www.python.org/ftp/python/3.12.10/python-3.12.10-macos11.pkg`
- `https://www.python.org/ftp/python/3.12.10/python-3.12.10-macos11.pkg.sigstore`

It requires all of the following before inspecting the payload:
1. Sigstore identity verification for `thomas@python.org` and OIDC issuer `https://accounts.google.com`.
2. `pkgutil --check-signature` output containing the exact Developer ID Installer identity `Python Software Foundation (BMM5U3QVKW)` and a trusted certificate-chain status.
3. Gatekeeper `spctl --assess --type install` acceptance explicitly reporting `Notarized Developer ID`.

Only after all three checks pass does it expand the package into the runner temp directory. It does not execute package scripts or install system-wide. It locates the packaged `Python.framework`, confirms the executable contains both universal2 architecture slices, runs the extracted interpreter with an isolated `PYTHONHOME`, and computes a deterministic SHA-256 tree fingerprint for the extracted framework. This fingerprint is distinct from the existing GitHub runner toolcache fingerprint. It is an extracted-payload fingerprint, not a post-install filesystem fingerprint.

The audit writes `installer-origin-audit.json`, `installer.sha256`, and `runtime-framework.sha256` into the native workflow artifact. The installer package itself is not re-published as a workflow artifact.

## PyPI wheel provenance matrix

The toolchain audit queries the PEP 740 PyPI Integrity API for every exact wheel filename and SHA-256. For every returned attestation bundle it invokes the separately hash-locked `pypi-attestations` verifier against the locally downloaded wheel and the publisher identity carried by the signed bundle. All bundles for a wheel must verify successfully before that wheel is marked `CRYPTOGRAPHICALLY_VERIFIED`.

The matrix `wheel-provenance-matrix.json` records each of the 44 wheels independently: filename, version, SHA-256, attestation count, publisher identity, verifier exit status and output, plus explicit cryptographic and publisher-provenance booleans.

Fail-closed states:
- `NO_ATTESTATION`: the Integrity API returns 404 or an empty bundle list.
- `CRYPTOGRAPHICALLY_VERIFIED`: every attestation bundle for the exact local wheel passes the pinned verifier.
- `VERIFICATION_FAILED`: any bundle fails verification or uses a publisher kind unsupported by the pinned CLI. No partial success is promoted to pass.

The separate repository-policy field remains false: cryptographic verification proves the bundle's signed publisher identity and artifact binding, but does not mean ZERO has independently approved that publisher as a software supplier. A PyPI JSON checksum match alone is file-integrity evidence, never publisher provenance. The pinned `pypi-attestations` CLI is explicitly experimental upstream; the lock pins its complete dependency graph and CI captures exact command output for audit.

Unit tests cover CPython signer/issuer constants, Apple Team ID and trusted chain, Gatekeeper notarization and false-positive rejection, extracted universal2 framework layout, venv symlink preservation, and unsupported/absent/present PyPI publisher states. No model assets are downloaded and no Core ML conversion is invoked.
