# ZERO PyPI Supplier Policy – Batch 52

**Status:** policy defined; no publisher approved yet  
**Evidence snapshot:** CI artifact `zero-coreml-toolchain-audit`, workflow run `46180477977`, artifact ID `15277152267`, head `aedfe27490a7077bbefe11c96f5535922c6bbc66`  
**Lock:** 44 wheels, SHA-256 `65c739dadb4463d7d0c358c5e630b7c7f7161b2a174c5203860a0742a5db5acd`

## 1. Policy

A cryptographically valid PyPI attestation is necessary, but not sufficient, for a ZERO supplier approval. Evaluate each exact wheel independently.

| Gate | Required evidence | Meaning |
|---|---|---|
| S1 – Artifact binding | Sigstore bundle verifies; signed statement subject filename and SHA-256 equal the exact locked wheel | Proves the signed identity attested to this exact file |
| S2 – Publisher identity | Certificate issuer, repository, workflow path, ref and environment are parsed from the verified certificate/bundle | Identifies the CI publisher; does not by itself establish that the repository is the canonical upstream |
| S3 – Canonical project ownership | PyPI project metadata and the upstream project's own documentation point to the same repository; ownership/control is independently corroborated | Prevents approving a valid attestation from an unrelated or unexpected repository |
| S4 – Release workflow | Workflow at the attested ref demonstrably builds/tests and publishes this project to PyPI; release environment and OIDC permissions are scoped | Rejects test-only or unrelated workflow identities |
| S5 – Workflow integrity | Exact workflow source is reviewed; third-party actions are pinned to immutable full commit SHAs or separately justified; branch protection/release-tag policy is established | Reduces workflow takeover and mutable-reference risk |
| S6 – Build-to-artifact provenance | Prefer a verified SLSA/build-provenance attestation tying source commit and build process to the exact wheel; otherwise record the residual gap explicitly | PyPI Publish v1 proves the upload identity and file digest, not the entire build process |
| S7 – ZERO approval | All S1–S6 pass and an explicit, versioned ZERO supplier allowlist decision exists | Only this state can be called `ZERO_APPROVED` |

Decision states:
- `ATTESTATION_VERIFIED_POLICY_HOLD`: S1/S2 passed, but one or more supplier-policy gates are incomplete.
- `CONDITIONAL_REVIEW`: the release workflow is identifiable, but a specific branch, workflow, action, or identity mismatch needs additional review.
- `NO_ATTESTATION`: no PEP 740 attestation exists for this exact wheel.
- `VERIFICATION_FAILED`: a present bundle fails cryptographic verification.
- `ZERO_APPROVED`: all required gates passed and an explicit allowlist entry exists.

**No score or majority vote can waive a failed gate.** PyPI's JSON SHA-256 metadata is integrity evidence only. A GitHub signed tag authenticates the source tag/commit, not automatically a separately published wheel. A PyPI Publish v1 attestation binds the uploaded distribution to a Trusted Publisher identity but is not a substitute for SLSA build provenance.

## 2. Individual assessment of the 25 verified wheels

All 25 entries below have one present PEP 740 PyPI Publish v1 bundle. The Batch 51 verifier returned exit code 0 for each exact local wheel, with its filename and SHA-256 as the attestation subject. This is the **attestation result**, not a ZERO supplier approval.

| Package | Attested GitHub repository | Workflow / attested ref | Individual policy assessment |
|---|---|---|---|
| `anyio==4.16.0` | `agronholm/anyio` | `publish.yml` / tag `4.16.0` | `ATTESTATION_VERIFIED_POLICY_HOLD`; tag-scoped PyPI publisher workflow confirmed; canonical ownership and build provenance still require independent record |
| `attrs==26.1.0` | `python-attrs/attrs` | `pypi-package.yml` / tag `26.1.0` | `ATTESTATION_VERIFIED_POLICY_HOLD`; explicit `release-pypi` publish job and OIDC permission confirmed; remaining S3/S5/S6 evidence not approved |
| `cattrs==26.2.1` | `python-attrs/cattrs` | `pypi-package.yml` / tag `v26.2.1` | `ATTESTATION_VERIFIED_POLICY_HOLD`; explicit `release-pypi` publish job confirmed; remaining S3/S5/S6 evidence not approved |
| `click==8.5.1` | `pallets/click` | `publish.yaml` / tag `8.5.1` | `ATTESTATION_VERIFIED_POLICY_HOLD`; tag-triggered PyPI publish job and OIDC permission confirmed |
| `filelock==4.3.2` | `tox-dev/filelock` | `release.yaml` / tag `4.3.2` | `ATTESTATION_VERIFIED_POLICY_HOLD`; release workflow delegates build validation to pinned `tox-dev/github-workflows` revision and has PyPI OIDC publish job; transitive reusable workflow still needs policy review |
| `hf-xet==1.8.0` | `huggingface/xet-core` | `release.yml` / branch `main` | `CONDITIONAL_REVIEW`; explicit PyPI publish job exists, but identity is branch-based and manually dispatched; verify branch protections and exact release source commit |
| `httpcore2==2.16.2` | `pydantic/httpx2` | `publish.yml` / tag `v2.16.2` | `CONDITIONAL_REVIEW`; `uv publish --trusted-publishing always` and `astral-sh/attest-action@v0.0.7` produce the upload/attestation path; review the third-party action and pin it immutably before approval |
| `httpx2==2.16.2` | `pydantic/httpx2` | `publish.yml` / tag `v2.16.2` | `CONDITIONAL_REVIEW`; same `uv publish` + Astral attestation workflow as httpcore2; the exact file attestation verifies, but action/source integrity and canonical project mapping remain open |
| `huggingface-hub==2.5.0` | `huggingface/huggingface_hub` | `release.yml` / branch `main` | `CONDITIONAL_REVIEW`; documented release lifecycle and explicit PyPI OIDC publish job; branch-based identity requires protected-branch and exact source-commit review |
| `idna==3.20` | `kjd/idna` | `deploy.yml` / tag `v3.20` | `ATTESTATION_VERIFIED_POLICY_HOLD`; tag-gated PyPI publish job and OIDC permission confirmed; separate Sigstore job also present |
| `markdown-it-py==4.3.0` | `executablebooks/markdown-it-py` | `tests.yml` / tag `v4.3.0` | `ATTESTATION_VERIFIED_POLICY_HOLD`; despite generic workflow name, exact tag's workflow contains a distinct PyPI publish job with OIDC; retain exact-ref review |
| `Jinja2==3.1.6` | `pallets/jinja` | `publish.yaml` / tag `3.1.6` | `ATTESTATION_VERIFIED_POLICY_HOLD`; tag-scoped PyPI publishing job and OIDC permission confirmed |
| `MarkupSafe==3.0.4` | `pallets/markupsafe` | `publish.yaml` / tag `3.0.4` | `ATTESTATION_VERIFIED_POLICY_HOLD`; tag-scoped build and PyPI publish job confirmed |
| `networkx==3.7` | `networkx/networkx` | `release.yml` / tag `networkx-3.7` | `ATTESTATION_VERIFIED_POLICY_HOLD`; explicit build, SLSA artifact-attestation and PyPI publish steps exist; validate exact SLSA subject coverage before S6 can pass |
| `numpy==2.5.5` | `numpy/numpy-release` | `wheels.yml` / branch `maintenance/2.5.x` | `CONDITIONAL_REVIEW`; explicit PyPI publish job and OIDC permission exist; branch-based identity requires branch-protection and exact source commit evidence |
| `packaging==26.4` | `pypa/packaging` | `publish.yml` / branch `main` | `CONDITIONAL_REVIEW`; workflow checks a commit-SHA ref and publishes through PyPI OIDC, but certificate identity is branch-based; retain source-commit and branch-protection review |
| `pip==25.0.1` | `pypa/pip` | `release.yml` / tag `25.0.1` | `ATTESTATION_VERIFIED_POLICY_HOLD`; tag-based PyPI publish job and OIDC permission confirmed |
| `pydantic==2.14.4` | `pydantic/pydantic` | `ci.yml` / tag `v2.14.4` | `ATTESTATION_VERIFIED_POLICY_HOLD`; exact tag workflow contains release jobs, OIDC publishing and separate build attestations; confirm build attestation covers this exact wheel |
| `sympy==1.14.0` | `sympy/sympy` | `release.yml` / tag `sympy-1.14.0` | `ATTESTATION_VERIFIED_POLICY_HOLD`; distinct TestPyPI and PyPI jobs; production PyPI job uses OIDC |
| `tokenizers==0.23.3` | `huggingface/tokenizers` | `python-release.yml` / tag `v0.23.3` | `ATTESTATION_VERIFIED_POLICY_HOLD`; tag-based Python release and PyPI OIDC publish job confirmed |
| `tqdm==4.70.1` | `tqdm/tqdm` | `test.yml` / tag `v4.70.1` | `CONDITIONAL_REVIEW`; exact tag workflow's deploy job uploads only on tag pushes, but uses third-party `casperdcl/deploy-pypi@v3` rather than the standard PyPA action; action source/version and its upload/attestation behavior require independent review |
| `transformers==5.24.1` | `huggingface/transformers` | `release.yml` / tag `v5.24.1` | `CONDITIONAL_REVIEW`; tag-gated OIDC publisher exists, but step is named “Publish ... to TestPyPI” while no `repository-url` override is set (PyPA action default is PyPI); resolve naming/configuration inconsistency explicitly |
| `truststore==0.10.5` | `sethmlarson/truststore` | `deploy.yml` / tag `v0.10.5` | `ATTESTATION_VERIFIED_POLICY_HOLD`; version-tag-gated PyPI OIDC deploy job confirmed |
| `typing_extensions==4.16.0` | `python/typing_extensions` | `publish.yml` / tag `4.16.0` | `ATTESTATION_VERIFIED_POLICY_HOLD`; release-event PyPI publishing job and OIDC permission confirmed |
| `typing-inspection==0.4.5` | `pydantic/typing-inspection` | `ci.yml` / tag `v0.4.5` | `ATTESTATION_VERIFIED_POLICY_HOLD`; exact tag workflow contains a dedicated release environment and PyPI publishing job |

### Summary of the 25

- 25/25: exact wheel digest and PEP 740 publisher identity cryptographically verified.
- 21: attested ref is a version/release tag.
- 4: attested ref is a branch (`hf-xet`, `huggingface-hub`, `numpy`, `packaging`); these need branch protection and source-commit review.
- 23: workflow source contains the PyPA publishing action.
- 1 workflow (`pydantic/httpx2`, covering `httpcore2` and `httpx2`): `uv publish --trusted-publishing always` plus `astral-sh/attest-action@v0.0.7`; conditional pending immutable action/source review.
- 1 workflow (`tqdm`): third-party `casperdcl/deploy-pypi@v3`; conditional pending action review.
- `transformers`: tag-based OIDC publish identity, but the publish step label says TestPyPI while the action has no explicit TestPyPI repository URL; clarify the mismatch.
- 0/25: ZERO supplier allowlist approvals. This is intentional: no publisher is silently approved by cryptographic verification alone.

The 25 source workflow files were fetched at the ref stated in each verified certificate (tags for 21; branch refs for 4). This confirms that the identified workflow path exists at that ref and was inspected for a PyPI publishing job. It does not replace a full source-ownership review, GitHub branch-protection review, action dependency review, or SLSA subject verification.

## 3. Three critical wheels without PyPI attestations

### coremltools 9.0

- PyPI explicitly reports no provenance for the 9.0 release.
- The official `apple/coremltools` GitHub release v9.0 has a GitHub-verified signed release commit.
- The release page publishes the exact CPython 3.12 macOS ARM64 wheel digest `7079e8b6ff5a63f0e2c08eeeb8673e4eab8ca231d4b2eae4f7fb005e0d08a8cd`, equal to the committed lock's wheel digest.
- This is useful independent corroboration: a signed source release and publisher-controlled release page list the same digest. It is **not** a Sigstore/SLSA attestation or a detached signature over the wheel bytes. The release tag signature does not mathematically sign the asset digest.
- Decision: `ALTERNATIVE_CORROBORATION_ONLY`; exact PyPI publisher/build provenance remains open.

### torch 2.7.0

- PyPI explicitly reports no provenance for the 2.7.0 release.
- The official PyTorch v2.7.0 GitHub release tag is shown as GitHub-verified signed (GPG key ID `B5690EEEBB952194`).
- PyTorch's official previous-version installation instructions list `torch==2.7.0` for macOS/OSX.
- The inspected official release material does not bind the exact locked PyPI macOS ARM64 wheel SHA-256 to that signed source tag or publish a signed wheel manifest.
- Decision: `SOURCE_RELEASE_AUTHENTICATED_WHEEL_UNBOUND`; source tag is authenticated, exact wheel publisher/build provenance remains open.

### safetensors 0.8.0

- The official `safetensors/safetensors` v0.8.0 release tag is shown as signed with a verified committer signature (GPG key ID `8A2B84C1466CDF50`).
- The repository's `RELEASE.md` describes a Python wheel release workflow that is intended to produce build-provenance attestations.
- However, the exact PyPI macOS ARM64 wheel used by ZERO is displayed as **Without provenance** on the PyPI release page. Other platform wheels in the same release may show Trusted Publishing, but those attestations do not transfer to this macOS ARM64 wheel.
- No exact wheel-bound signed manifest or independently verified GitHub artifact attestation for the locked wheel was established in this audit.
- Decision: `SOURCE_RELEASE_AUTHENTICATED_WHEEL_UNBOUND`; the signed source tag and release documentation are corroboration only, not provenance for the exact locked wheel.

No alternative above is promoted to `CRYPTOGRAPHICALLY_VERIFIED` or `ZERO_APPROVED`. Do not replace these wheel hashes or install a different platform artifact to make a provenance indicator green.

## 4. Recommended closure work

1. Preserve the current exact wheels and lock; do not silently substitute versions or platforms.
2. For the 21 tag-scoped candidates, record canonical PyPI project links, repository owner identity, tag signer status, exact workflow blob SHA, workflow action pins, and release-environment protections.
3. For the four branch-based candidates, obtain evidence of protected branch settings and bind the actual publisher workflow run to an immutable commit SHA; otherwise keep them on hold.
4. Review the full source and immutable commit of `casperdcl/deploy-pypi@v3` used by tqdm, including how it publishes and creates the attestation.
5. Resolve the Transformers TestPyPI label/config mismatch by examining the attested run and exact workflow revision; do not infer from the step name alone.
6. For coremltools, torch, and safetensors, request or locate an upstream attestation for the exact wheel digest, or produce a reproducible ZERO-controlled build from an authenticated source revision and compare the resulting artifact byte-for-byte. A signed source tag alone is not enough.
7. Only then create a reviewed, version-controlled ZERO publisher allowlist with named package/repository/workflow/environment/ref constraints and expiry/review dates.

## 5. Scope and disposition

- This policy audit used the existing CI provenance artifact and fetched workflow source files at their attested refs. No model or tokenizer files were downloaded.
- No Core ML conversion, prediction, provider invocation, GPU reservation, signing-key creation, tensor-shape inference, merge, or deployment occurred.
- Production approval remains false.
- PR #123 remains Draft and unmerged; Issue #71 remains untouched.
