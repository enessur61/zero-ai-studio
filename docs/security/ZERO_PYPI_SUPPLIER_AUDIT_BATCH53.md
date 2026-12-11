# ZERO PyPI Supplier Audit – Batch 53

**Decision:** `FAIL_CLOSED_EMPTY_ALLOWLIST`  
**Allowlist:** `docs/security/ZERO_PYPI_SUPPLIER_ALLOWLIST_V1.json`  
**Policy version:** 1.0.0  
**Lock:** 44 wheels, SHA-256 `65c739dadb4463d7d0c358c5e630b7c7f7161b2a174c5203860a0742a5db5acd`  
**Scope:** 25 PEP 740-verified publisher identities from the Batch 51/52 evidence set.

## 1. Decision

- 25/25 exact wheel PEP 740 publish attestations remain cryptographically verified (S1).
- 25/25 publisher identities remain cryptographically verified (S2).
- 0/25 pass the full ZERO supplier policy.
- The versioned allowlist therefore contains **zero approved publishers and zero approved wheels**.
- This is a deliberate fail-closed result, not a signature-verification failure.

The 24 distinct workflow files used by the 25 package rows were fetched at the attested tag or branch refs. Their exact Git blob SHA-1 identifiers are recorded per package in the JSON file. A Git blob SHA identifies the workflow content observed during this audit; it does not prove that the same file revision was executed by the historical publisher run. For the four branch-based identities, the PEP 740 publisher identity is branch-scoped and does not by itself bind the workflow blob or source commit.

## 2. Gate results

| Gate | Result | Reason |
|---|---|---|
| S1 – Exact wheel subject | PASS (25/25) | Verified PEP 740 subject filename and SHA-256 from the prior CI artifact and Sigstore verification |
| S2 – Publisher identity | PASS (25/25) | Verified Sigstore identity, repository, workflow path, ref and environment |
| S3 – Canonical PyPI project/repository ownership | NOT VERIFIED | The PyPI project metadata and independently controlled upstream ownership were not captured for every exact project/release in this batch |
| S4 – Release workflow and environment | PARTIAL | Exact workflow source was inspected at the attested ref and environment names recorded; historical run logs and environment protection/approval settings were not independently retrieved for every publisher |
| S5 – Workflow integrity and ref protection | NOT VERIFIED | Branch/tag protection, rulesets, required reviewers and immutable tag controls were not independently evidenced for all publishers; mutable refs remain in the special cases below |
| S6 – Build-to-exact-wheel provenance | NOT VERIFIED FOR APPROVAL | Several projects contain build-attestation steps, but this batch did not verify an attestation whose subject digest equals each exact locked wheel and tie it to the successful release run |
| S7 – ZERO authorization | NOT GRANTED | No publisher passed all preceding gates |

PyPI documents that a GitHub Trusted Publisher can cause matching GitHub project URLs to be marked verified. That verification only attests that the package owner controlled the URL at upload time; it does not establish current ownership or the ongoing safety of the destination. It is therefore useful corroboration, but not a substitute for the complete S3 ownership review.

## 3. Special publisher findings

### httpcore2 / httpx2 – Astral attest-action

Exact workflow ref: `pydantic/httpx2/.github/workflows/publish.yml@v2.16.2`  
Workflow blob SHA: `4691b12ffcf719f4a6a721d98add74902bc7d43e`

- The publish job has `id-token: write` and GitHub environment `pypi`.
- It runs `astral-sh/attest-action@v0.0.7`, then `uv publish --trusted-publishing always`.
- The action source at the observed ref is blob `8bd350d365a913aec88d4c8212761ddba4c8a99c`.
- Its own README calls the action early-stage and describes it as generating PEP 740 **publish** attestations. It explicitly distinguishes it from build provenance and recommends a separate build job.
- The action is referenced by a mutable version tag, not a full immutable commit SHA. Its internal uv bootstrap pins the setup action by SHA, but requests uv `>=0.9.12`; the parent workflow also uses version-tag action references.

**Decision:** `CONDITIONAL_REVIEW`; S5 and S6 remain open. The existing valid PEP 740 signatures are retained as S1/S2 evidence only.

### tqdm – casperdcl/deploy-pypi

Exact workflow ref: `tqdm/tqdm/.github/workflows/test.yml@v4.70.1`  
Workflow blob SHA: `7189586a581a4b7170ea79459938d180169519dd`

- The deploy job is associated with environment `pypi`, and the upload condition is limited to tag pushes.
- It uses `casperdcl/deploy-pypi@v3`, a mutable tag rather than a full commit SHA.
- Action source at the observed ref is blob `947697c2c6981f2c95a22344df0875c8c377b696`.
- The action implements OIDC token exchange and PEP 740 signing, but dynamically installs `twine`, `pypi-attestations`, `pyOpenSSL>=23.3` and `cryptography>=41` without an immutable dependency lock.
- Its attestation path is PyPI publish attestation, not a SLSA build attestation.

**Decision:** `CONDITIONAL_REVIEW`; immutable action pin, dependency integrity, exact release-run evidence and build-to-wheel provenance remain open.

### transformers – TestPyPI label discrepancy

Exact workflow ref: `huggingface/transformers/.github/workflows/release.yml@v5.24.1`  
Workflow blob SHA: `d2de5d30e987191d9e6e3df682f4ea5bb2fa74ef`

- The publish step is named “Publish package distributions to TestPyPI”.
- The step does **not** set `repository-url` to TestPyPI.
- PyPA's publishing action defaults to the main PyPI index when no alternate repository URL is provided.
- The verified PEP 740 attestation for the exact locked wheel identifies the PyPI publisher, corroborating that the observed upload was to PyPI.

**Conclusion:** the evidence indicates a misleading step label, not a demonstrated TestPyPI destination. This discrepancy is resolved as a documentation/configuration-label issue, not a provenance pass. The workflow still lacks an exact wheel-bound SLSA verification in this audit, so the package remains held.

## 4. Branch-based publisher identities

The four branch-based publisher identities are:

- `hf-xet==1.8.0` – `huggingface/xet-core`, `release.yml@main`
- `huggingface-hub==2.5.0` – `huggingface/huggingface_hub`, `release.yml@main`
- `numpy==2.5.5` – `numpy/numpy-release`, `wheels.yml@maintenance/2.5.x`
- `packaging==26.4` – `pypa/packaging`, `publish.yml@main`

The exact workflow file blob SHA for each is recorded in the JSON allowlist audit. The workflow inspection found:
- hf-xet currently includes a GitHub build-provenance generation step for `dist/*`, followed by PyPI Trusted Publishing. Exact release-run logs, subject digest match and branch protection still need verification.
- huggingface-hub currently defines a `pypi` environment and a full-SHA-pinned PyPA publisher; its workflow comments describe required reviewers. The actual environment reviewer configuration and historical run revision were not independently verified.
- NumPy separates TestPyPI and PyPI environments. The PyPI path is workflow-dispatch gated and checks that the selected source commit is a tag, but the attested workflow identity remains branch-based.
- packaging accepts a full commit SHA input, verifies it, derives a tag at that commit, and publishes only when the tag exists. This is a useful source-selection control, but does not bind the exact wheel to build provenance or establish branch protection.

No branch protection or ruleset state is assumed from workflow YAML or from the presence of a GitHub Environment.

## 5. Projects with candidate build-provenance workflows

The following reviewed workflow sources contain build-provenance-related steps:
- `attrs`: build-and-inspect action configured to produce GitHub build provenance.
- `hf-xet`: `actions/attest-build-provenance` for `dist/*`.
- `Jinja2`: SLSA generic provenance generator workflow.
- `networkx`: `actions/attest-build-provenance` for `dist/networkx-*`.
- `pydantic`: release job runs `gh attestation verify` for downloaded distributions with signer workflow, source ref and source digest before publishing.

These are **candidates for the next evidence pass**, not approvals. The missing step is to retrieve and cryptographically verify the attestation for the exact locked wheel digest and connect it to the successful release run. The existence of a build-provenance step in YAML alone is not proof that the locked wheel was its subject.

## 6. Other reviewed workflows and exact revisions

The machine-readable file records all 25 package rows, all 24 unique workflow blob SHA values, observed environment names, branch-vs-tag identity, and per-package exceptions. Among the inspected workflows:
- Several use full-SHA-pinned PyPA publish actions (including click, idna, pip, tokenizers, truststore and typing-extensions).
- Some use release tags for actions rather than immutable SHAs (including anyio, markdown-it-py and parts of the SymPy workflow).
- A full-SHA-pinned publisher action does not by itself establish protected release tags, protected source branches, or SLSA subject coverage.

The JSON file is the authoritative per-package decision record. Unknown evidence remains explicitly `NOT_VERIFIED`; no unknown is coerced to pass.

## 7. Critical toolchain wheels outside the 25 verified set

- `coremltools==9.0`: no PyPI attestation for the exact locked macOS ARM64 wheel. Signed release and published digest are corroboration only.
- `torch==2.7.0`: no exact wheel-bound provenance; a signed source tag does not bind the locked wheel digest.
- `safetensors==0.8.0`: the exact locked macOS ARM64 wheel has no attestation; evidence for other platform wheels does not transfer.

All three remain `NO_ATTESTATION` / fail-closed. No substitute wheel or version was introduced.

## 8. Scope and repository status

- No model weights, tokenizers or Core ML artifacts downloaded; no conversion or inference.
- No signing keys or tensor specifications created or inferred.
- No provider invocation or GPU reservation.
- Issue #71 was not touched.
- PR #123 remains Draft and unmerged.
- No production deployment or merge.
