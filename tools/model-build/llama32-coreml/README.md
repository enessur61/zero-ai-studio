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

The native iOS workflow has a separate, hash-locked verifier environment. Its dependency set is based on the upstream `sigstore-python` lock at commit `181074f4dc11b7e85ef44556e25248ef14fcb554`, then explicitly updated and hash-pinned for `sigstore==4.6.0`, `pypi-attestations==0.0.32`, `cryptography==50.0.2`, `certifi==2026.11.20`, and compatible supporting packages. The complete verifier lock is `sigstore-verifier-requirements.lock`; it is not claimed to be byte-identical to the upstream lock.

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


### Batch 51 final CI evidence (2026-11-28)

Native workflow run `46179649828`, toolchain job `141086175700`, and General CI run `46179649869` completed successfully. The final audit artifact is `zero-coreml-toolchain-audit`.

**CPython installer**
- Official package: `python-3.12.10-macos11.pkg`
- Package SHA-256: `8373e58da4ea146b3eb1c1f9834f19a319440b6b679b06050b1f9ee3237aa8e4`
- Sigstore verified: `thomas@python.org`, issuer `https://accounts.google.com`
- Apple signer verified: `Developer ID Installer: Python Software Foundation (BMM5U3QVKW)`
- Gatekeeper: `accepted / source=Notarized Developer ID`
- Extracted universal2 runtime: CPython 3.12.10, arm64 execution; both arm64 and x86_64 slices present
- Extracted `Python.framework` tree SHA-256: `cb71043cddcce96fa11b962a82fcaab58c8aa22a1c3195b165219175e6491fec`
- The framework is expanded and run under a temporary canonical framework path, not installed system-wide. Its fingerprint is checked again after the toolchain smoke test; the framework remains unchanged.

**44-wheel PyPI matrix**
- Exact 44-entry lock SHA-256: `65c739dadb4463d7d0c358c5e630b7c7f7161b2a174c5203860a0742a5db5acd`
- 25/44 wheels: PEP 740 attestations cryptographically verified using `pypi-attestations==0.0.32` and `sigstore==4.6.0`
- 19/44 wheels: no PyPI attestation was returned; none is marked as a provenance pass
- 0 verification failures among the 25 present bundles
- 0 repositories independently approved by a ZERO publisher allowlist; the cryptographically verified repository identity is recorded, but supplier-policy approval remains a separate open gate.

The missing-attestation group includes the critical conversion dependencies `coremltools==9.0`, `torch==2.7.0`, and `safetensors==0.8.0`. Their wheel hashes match PyPI file metadata, but that is only integrity evidence, not authenticated publisher provenance. Do not treat their provenance gates as closed.

**Runtime compatibility boundary**
- Verified installer CPython 3.12.10 was the interpreter used for imports and CPU tensor smoke.
- `pip check`: no broken requirements.
- CoreMLTools 9.0, PyTorch 2.7.0, Transformers 5.24.1, safetensors 0.8.0 and tokenizers 0.23.3 imported; `LlamaConfig` and `LlamaTokenizer` imports passed; CPU tensor result 6.
- No tokenizer/model assets downloaded, no Core ML conversion invoked, no provider/GPU inference invoked.
- XcodeGen 2.46.0 clean-build binary SHA-256 remains `4b1f269d7acb37dde467682b92c397d7065ccb6e7091b92154800bd28bb1e2ef`.

The Native iOS build, toolchain audit, General CI lint/tests/build, offline ARM64 Piper CPU synthesis, PostgreSQL integration tests, Compose/Caddy validation and production-server smoke test all passed. These CI smoke tests are not a physical iPhone model-inference test and are not a production deployment.
