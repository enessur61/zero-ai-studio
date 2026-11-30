# ZERO PyPI Supplier / Core ML Toolchain Audit – Batch 55

**CI run:** [#46367540831](https://github.com/enessur61/zero-ai-studio/actions/runs/46367540831)  
**Audit job:** `Audit hash-locked CPU-only Core ML Python toolchain` – success  
**Artifact:** `zero-coreml-toolchain-audit` (ID `15353570672`)  
**Artifact SHA-256 is not asserted here; the report records the exact embedded lock digest and per-wheel digests.**  
**Policy decision:** `FAIL_CLOSED_EMPTY_ALLOWLIST`  
**Production approval:** `false`

## 1. Scope and integrity

The audit used the repository's exact 44-wheel lock, SHA-256:

`65c739dadb4463d7d0c358c5e630b7c7f7161b2a174c5203860a0742a5db5acd`

The lock embedded in the CI artifact has the same SHA-256. All 44 locked name/version/SHA-256 tuples match the 44 rows in `toolchain-audit.json` exactly: **44/44 matched, 0 missing, 0 digest mismatches**.

| Result | Count |
|---|---:|
| Locked wheels audited | 44 |
| PyPI Integrity API attestations cryptographically verified | 25 |
| PyPI Integrity API returned no attestation (HTTP 404) | 19 |
| Attestation verification failures | 0 |
| Repository policy approved | 0 |
| ZERO allowlist approvals | 0 |

For each of the 25 returned attestations, Sigstore verification completed successfully and the publisher identity was extracted. This is evidence for the exact locked wheel's PyPI publisher attestation; it is **not** by itself a complete ZERO supplier approval. The artifact reports `repository_policy_approved=false` for every wheel, and S7 authorization remains `NOT_GRANTED`.

## 2. The 25 cryptographically verified PyPI publisher attestations

The exact locked wheels with successful Sigstore verification are:

- `anyio==4.16.0`
- `attrs==26.1.0`
- `cattrs==26.2.1`
- `click==8.5.1`
- `filelock==4.3.2`
- `hf-xet==1.8.0`
- `httpcore2==2.16.2`
- `httpx2==2.16.2`
- `huggingface-hub==2.5.0`
- `idna==3.20`
- `Jinja2==3.1.6`
- `markdown-it-py==4.3.0`
- `MarkupSafe==3.0.4`
- `networkx==3.7`
- `numpy==2.5.5`
- `packaging==26.4`
- `pip==25.0.1`
- `pydantic==2.14.4`
- `sympy==1.14.0`
- `tokenizers==0.23.3`
- `tqdm==4.70.1`
- `transformers==5.24.1`
- `truststore==0.10.5`
- `typing-extensions==4.16.0`
- `typing-inspection==0.4.5`

The artifact contains one verified publisher identity for each of these 25 exact wheels. Existing Batch 54 supplier-gate findings remain in force; this batch does not promote partial S3–S6 evidence to PASS and does not grant S7.

## 3. Nineteen wheels without a PyPI Integrity API attestation

The PyPI Integrity API returned HTTP 404 for the following 19 exact locked wheels. Their SHA-256 values were nevertheless checked against the lock and matched:

| Package | Version | Locked SHA-256 |
|---|---:|---|
| annotated-doc | 0.0.7 | `6bc31bbbec6dfaaedc1676dbc11dbda96fe22a2b5c400e9ebad113fec44a9dc6` |
| annotated-types | 0.8.0 | `f072f4d804ea359e4eaf198b1af7a8b0943881a87f31bb764f8bf219bb9419e0` |
| coremltools | 9.0 | `7079e8b6ff5a63f0e2c08eeeb8673e4eab8ca231d4b2eae4f7fb005e0d08a8cd` |
| fsspec | 2026.9.0 | `8dd6e646e99ea382bd85f97a45e6b526a442d79423a7dc673f1e2756d05fcb5f` |
| h11 | 0.16.0 | `63cf8bbe7522de3bf65932fda1d9c2772064ffb3dae62d55932da54b31cb6c86` |
| mdurl | 0.1.2 | `84008a41e51615a49fc9966191ff91509e3c40b939176e643fd50a5c2196b8f8` |
| mpmath | 1.3.0 | `a0b2b9fe80bbcd81a6647ff13108738cfb482d481d826cc0e02f5b35e5c88d2c` |
| protobuf | 7.36.2 | `cbc70b17ee27e28894c7fee8bb04be1abead49e936bc70eb60052531eee2079e` |
| pyaml | 26.7.0 | `cfa382780c43ae660669b87d394d550a41856ef175f5749f51f753e12d7077ac` |
| pydantic-core | 2.50.5 | `a9bcf23628860d5a90cacdc188ee3b7d0547a38eb985214f03e7002a6ca0e558` |
| Pygments | 2.21.0 | `2363c69b61c4a97c838da3b130dcd6468f4848992b21a82f2a63ec34377137d9` |
| PyYAML | 6.0.4 | `4d30c2f186612bd2f9f07c08a4c96721af59cfc8da3ec7cb27dfa2834e8bb019` |
| regex | 2026.11.25 | `544c87eb49bdef2069561c678ad7ed81998a4f026f9349db9e1cd09dfbb2968f` |
| rich | 15.0.0 | `33bd4ef74232fb73fe9279a257718407f169c09b78a87ad3d296f548e27de0bb` |
| safetensors | 0.8.0 | `c80201d22cbf405b80647a60ada77bba06c8fba2da2743ba1e89cdcc39a81f25` |
| setuptools | 84.2.1 | `ca140b45d5325a9478f880e351484f62fef15f336462e449ca0c03c873d589c2` |
| shellingham | 1.5.4 | `7ecfff8f2fd72616f7481040475a65b2bf8af90a56c89140852d1120324e8686` |
| torch | 2.7.0 | `30b7688a87239a7de83f269333651d8e582afffce6f591fff08c046f7787296e` |
| typer | 0.29.3 | `1fd37275046faecc86caa2e0e313978c10db71533fc0fe1a48f4e03a60efc23c` |

### 3.1 Three explicit critical exclusions

- `coremltools==9.0`
- `torch==2.7.0`
- `safetensors==0.8.0`

These remain explicitly excluded: no exact locked-wheel publisher attestation was returned by the PyPI Integrity API. No exception or fallback approval is inferred.

### 3.2 Sixteen previously unclassified dependencies

The remaining 16 packages are now explicitly identified as `UNCLASSIFIED_NO_PYPI_ATTESTATION`, not approved and not silently treated as covered by the 25 attested entries:

- `annotated-doc==0.0.7`
- `annotated-types==0.8.0`
- `fsspec==2026.9.0`
- `h11==0.16.0`
- `mdurl==0.1.2`
- `mpmath==1.3.0`
- `protobuf==7.36.2`
- `pyaml==26.7.0`
- `pydantic-core==2.50.5`
- `Pygments==2.21.0`
- `PyYAML==6.0.4`
- `regex==2026.11.25`
- `rich==15.0.0`
- `setuptools==84.2.1`
- `shellingham==1.5.4`
- `typer==0.29.3`

This is a classification/documentation result only. It does not claim that these projects lack all other forms of provenance; it records that this exact PyPI Integrity API query returned no PEP 740 attestation for the locked distributions.

## 4. Verified CPython installer and runtime

The audit ran on macOS 15.8.2 ARM64 with the exact CPython 3.12.10 installer:

- Installer: `python-3.12.10-macos11.pkg`
- Installer SHA-256: `8373e58da4ea146b3eb1c1f9834f19a319440b6b679b06050b1f9ee3237aa8e4`
- Apple Developer ID Installer signature: verified; signer is Python Software Foundation.
- Apple notarization / Gatekeeper: accepted.
- Sigstore: verified; certificate identity `thomas@python.org`, issuer `https://accounts.google.com`.
- Extracted Python.framework tree SHA-256: `cb71043cddcce96fa11b962a82fcaab58c8aa22a1c3195b165219175e6491fec`.
- Runtime architecture: arm64; CPython 3.12.10.
- Hash-locked install used this verified runtime, not the runner toolcache.
- `pip check`: `No broken requirements found.`

## 5. Offline toolchain compatibility checks

The candidate environment completed the following checks:

- Imports: `coremltools 9.0`, `torch 2.7.0`, `transformers 5.24.1`, `safetensors 0.8.0`, and `tokenizers 0.23.3`.
- Llama configuration and tokenizer module imports passed.
- CPU tensor smoke result: `6`.
- Core ML conversion API was imported but **not invoked**.
- XcodeGen source build completed successfully without using a cached binary.
- No model assets or weights were downloaded.
- No model conversion, inference, GPU reservation, or AI provider invocation occurred.

This proves candidate toolchain installation/import compatibility on the CI macOS ARM64 runner only. It is not production approval, a real Llama model conversion, or an iPhone runtime test.

## 6. Final policy decision

- Keep `approved_publishers=[]` and `approved_wheels=[]`.
- Keep the 25 attested wheels on policy hold until every required supplier gate, including explicit S7 authorization, is independently satisfied.
- Keep the three critical packages excluded.
- Keep the 16 additional packages explicitly unclassified and fail-closed.
- Do not download model weights or start conversion as part of this audit.

The CI evidence is additive. It does not change the Batch 54 supplier-gate decisions or authorize production use.
