# ZERO PyPI Supplier Audit – Batch 54

**Policy / allowlist version:** 1.1.0  
**Machine-readable decision:** `FAIL_CLOSED_EMPTY_ALLOWLIST`  
**Allowlist file:** [ZERO_PYPI_SUPPLIER_ALLOWLIST_V1_1.json](./ZERO_PYPI_SUPPLIER_ALLOWLIST_V1_1.json)  
**Previous version:** [ZERO_PYPI_SUPPLIER_ALLOWLIST_V1.json](./ZERO_PYPI_SUPPLIER_ALLOWLIST_V1.json)  
**Lock:** 44 wheels, SHA-256 `65c739dadb4463d7d0c358c5e630b7c7f7161b2a174c5203860a0742a5db5acd`.

## 1. Decision

Five of the 25 previously PEP-740-verified packages were audited against the exact locked wheel digest and their actual release workflows:

- `pydantic==2.14.4`
- `networkx==3.7`
- `hf-xet==1.8.0`
- `attrs==26.1.0`
- `Jinja2==3.1.6`

Results:
- Canonical PyPI project → GitHub repository mapping: **5/5 PASS**.
- Exact PyPI publish-attestation subject digest matches the locked wheel: **5/5 PASS**.
- Exact GitHub/SLSA build provenance independently verified against the locked wheel: **1/5 PASS** (pydantic).
- GitHub build provenance generated but exact bundle subject not independently retrieved: **3/5 PARTIAL** (networkx, hf-xet, attrs).
- Historical SLSA run/subject not verifiable from available evidence: **1/5 NOT VERIFIED** (Jinja2).
- Full ZERO supplier approvals: **0/5**.
- Total allowlist approvals across all 25 locked packages: **0**.

The new JSON is an evidence update, not an approval. No package is enabled by it.

## 2. Exact wheel and repository matrix

| Package | Locked wheel | Locked SHA-256 | Canonical PyPI project → GitHub repository |
|---|---|---|---|
| pydantic 2.14.4 | `pydantic-2.14.4-py3-none-any.whl` | `653a2ad9f6d8858529c77c72717d0ea991d6c6837fe683246b2f4b2bbfc3fadc` | [PyPI](https://pypi.org/project/pydantic/2.14.4/) → [pydantic/pydantic](https://github.com/pydantic/pydantic) |
| networkx 3.7 | `networkx-3.7-py3-none-any.whl` | `e3fd2c13a7814cee3746340d8d7f8598a67f16a58bf47fb7f8793fab6efca1b0` | [PyPI](https://pypi.org/project/networkx/3.7/) → [networkx/networkx](https://github.com/networkx/networkx) |
| hf-xet 1.8.0 | `hf_xet-1.8.0-cp38-abi3-macosx_11_0_arm64.whl` | `3e8934784425781f0f779b91044df441f3a7af4dab47375d7e3aeaecbb8eecb4` | [PyPI](https://pypi.org/project/hf-xet/1.8.0/) → [huggingface/xet-core](https://github.com/huggingface/xet-core) |
| attrs 26.1.0 | `attrs-26.1.0-py3-none-any.whl` | `c647aa4a12dfbad9333ca4e71fe62ddc36f4e63b2d260a37a8b83d2f043ac309` | [PyPI](https://pypi.org/project/attrs/26.1.0/) → [python-attrs/attrs](https://github.com/python-attrs/attrs) |
| Jinja2 3.1.6 | `jinja2-3.1.6-py3-none-any.whl` | `85ece4451f492d0c13c5dd7c13a64681a86afae63a5f347908daf103ce6d2f67` | [PyPI](https://pypi.org/project/Jinja2/3.1.6/) → [pallets/jinja](https://github.com/pallets/jinja) |

PyPI project pages mark the source/project-link information as verified by PyPI at upload time. This supports the canonical mapping gate for these five package releases. It is not a permanent guarantee about repository control after the upload.

## 3. Build-to-wheel evidence

### 3.1 pydantic – exact SLSA verification PASS

- Actual workflow run: [44523393575](https://github.com/pydantic/pydantic/actions/runs/44523393575), tag `v2.14.4`, source commit `1642a816171707dd8c58da6fff8061a59348402c`.
- Build job `build-pydantic` succeeded and created GitHub Build Provenance attestation **69639210** for the wheel and sdist.
- Release job `release-pydantic` (job ID `135575653769`) succeeded.
- Its release script downloaded the exact build artifact, then ran `gh attestation verify "$f"` for every file with:
  - repository `pydantic/pydantic`;
  - signer workflow `.github/workflows/ci.yml`;
  - source ref `refs/tags/v2.14.4`;
  - source digest `1642a816171707dd8c58da6fff8061a59348402c`;
  - `--deny-self-hosted-runners`.
- The shell uses `bash -e`; it continued to subsequent validation and PyPI upload, so the verification loop completed successfully for the exact local wheel.
- PyPI publish DSSE subject in the successful release job is `pydantic-2.14.4-py3-none-any.whl` with SHA-256 exactly equal to the ZERO lock.
- Therefore S6 passes for this exact pydantic wheel.

Important run-status nuance: the overall CI run conclusion is **failure** because the separate `Send tweet` job failed (`uv sync --only-group tweet` could not find a `pyproject.toml` in that job's working directory). The package build and `release-pydantic` jobs succeeded; the unrelated social-post job failure does not invalidate their recorded results.

### 3.2 networkx – signed build attestation generated; subject bundle not independently verified

- Actual run: [35627519430](https://github.com/networkx/networkx/actions/runs/35627519430), event `push`, tag `networkx-3.7`, commit `49ca2290b80c1389eb4d8d8e49dcba73f8fec016`; overall success.
- Release job `upload release to PyPI` succeeded.
- Workflow at the exact release commit uses full-SHA-pinned `actions/attest-build-provenance@4d101475d8b20a2381f78447822ac1eab6504dd8` with `subject-path: dist/networkx-*`.
- GitHub Build Provenance attestation **48991767** was created for two subjects, Sigstore-signed and uploaded to Rekor (log index `2906418592`).
- The same job subsequently published the files from `dist`; the PyPI publish statement identifies the exact locked wheel filename and SHA-256.
- The build-attestation bundle payload itself was not retrievable through the available GitHub integration, so its exact subject digest was not independently inspected. S6 remains PARTIAL rather than PASS.

### 3.3 hf-xet – signed build attestation generated; subject bundle not independently verified

- Actual run: [41036139993](https://github.com/huggingface/xet-core/actions/runs/41036139993), event `workflow_dispatch`, branch `main`, source commit `e551f0a75f989b8ee1a474c5f83c80ad4903f84d`; overall success.
- Release job `Release PyPi` succeeded.
- The job generated GitHub Build Provenance attestation **61703158** for 17 subjects using `subject-path: dist/*`; Sigstore signature and Rekor upload succeeded.
- The release job then published the same `dist` directory. Its PEP 740 statement explicitly names the exact locked macOS ARM64 wheel and the matching SHA-256.
- The run's `release` environment shows a manual approval by `seanses` on 30 October 2026.
- The GitHub SLSA bundle subject payload was not independently retrieved, so the exact build subject digest cannot be called verified. S6 remains PARTIAL.
- The macOS ARM64 build job completed successfully on `macos-14` / aarch64.

### 3.4 attrs – build attestation configured; historical logs unavailable

- Actual run: [23299546967](https://github.com/python-attrs/attrs/actions/runs/23299546967), release event, head ref `26.1.0`, source commit `7bfc49e9b22d5ba25b6e429524c3d49fee27cb36`; overall success.
- `Build & verify package` and `Publish released package to pypi.org` both succeeded; the TestPyPI job was skipped.
- Exact workflow uses `hynek/build-and-inspect-python-package` pinned to commit `efb823f52190ad02594531168b7a2d5790e66516`.
- The pinned action source confirms `attest-build-provenance-github: true` invokes `actions/attest-build-provenance` pinned to `977bb373ede98d70efdf65b84cb5f73e068dcc2a` with `subject-path: /tmp/baipp/dist/*`.
- Historical build/publish job log retrieval returned HTTP 410. The exact build-attestation bundle and locked wheel subject digest could not be inspected. S6 remains PARTIAL.

### 3.5 Jinja2 – SLSA workflow exists; historical run unavailable

- Exact release workflow at commit `15206881c006c79667fe5154fe80c01c65410679` computes SHA-256 values for `dist/*` and invokes `slsa-framework/slsa-github-generator/.github/workflows/generator_generic_slsa3.yml@v2.0.0`.
- The SLSA reusable workflow is referenced by mutable version tag `v2.0.0`, not an immutable commit SHA.
- PyPI's exact publish attestation subject matches the locked wheel digest.
- The historical workflow run/job API returned HTTP 404; no release-run conclusion or generated SLSA subject bundle could be inspected.
- S6 remains NOT VERIFIED; a workflow definition alone is not proof that the exact wheel was covered by a valid SLSA statement.

## 4. Branch/tag rulesets and bypass controls

The ruleset API was queried with parent rulesets included. Direct branch-protection API reads returned HTTP 403 `Resource not accessible by integration`; that is an access limitation and is not interpreted as absence of protection.

### networkx

- Active tag ruleset **9443346**, named `Release tags protection`.
- Scope: `refs/tags/networkx-*`.
- Rules: creation, update, deletion and non-fast-forward.
- `current_user_can_bypass: never`.
- This covers the actual `networkx-3.7` release tag and satisfies the tag-protection portion of S5.

### Jinja

- Active tag ruleset **2379003**, `protect all tags`, scope `~ALL`.
- Rules: creation, update, deletion and non-fast-forward; bypass `never`.
- Branch ruleset **2379002** covers default branch and `stable`, but only deletion and non-fast-forward; it does not specify required status checks or pull-request review requirements.
- S5 remains PARTIAL because the SLSA reusable workflow is mutable and the branch controls are limited.

### pydantic

- Active default-branch ruleset **9552763**.
- Requires status check `check`, linear history, blocks deletion/non-fast-forward; pull-request rule has zero required approving reviews.
- No tag ruleset was returned for the `v2.14.4` release tag. The legacy tag-protection endpoint is not available through this integration.
- S5 remains PARTIAL; do not infer that the tag is protected.

### hf-xet and attrs

- No active repository/parent rulesets were returned.
- Direct branch-protection reads were denied with HTTP 403.
- This does not prove that no legacy branch/tag protection exists. The protection state remains NOT VERIFIED.

## 5. Release environment evidence

- `pydantic`: release job succeeded under environment `release`; environment protection configuration/reviewer policy was not independently readable.
- `networkx`: successful release job uses environment `release`; reviewer policy/configuration was not independently retrieved.
- `hf-xet`: environment `release`; a reviewer approval is visible for this exact run, but the complete environment configuration and bypass policy were not independently retrieved.
- `attrs`: successful PyPI publish job uses `release-pypi`; environment protection configuration/reviewer policy was not independently retrieved.
- `Jinja2`: workflow defines environment `publish`; historical run status and approval details unavailable.

## 6. Gate decisions for the five audited packages

| Package | S1 exact wheel | S2 identity | S3 mapping | S4 release env | S5 refs/actions | S6 build provenance | S7 ZERO approval |
|---|---|---|---|---|---|---|---|
| pydantic | PASS | PASS | PASS | PARTIAL | PARTIAL | PASS | NOT GRANTED |
| networkx | PASS | PASS | PASS | PARTIAL | PASS | PARTIAL | NOT GRANTED |
| hf-xet | PASS | PASS | PASS | PARTIAL | NOT VERIFIED | PARTIAL | NOT GRANTED |
| attrs | PASS | PASS | PASS | PARTIAL | NOT VERIFIED | PARTIAL | NOT GRANTED |
| Jinja2 | PASS | PASS | PASS | NOT VERIFIED | PARTIAL | NOT VERIFIED | NOT GRANTED |

No publisher passes all gates. The 20 other package rows retain their Batch 53 gate decisions; no evidence was inferred for them.

## 7. Other packages and operational boundaries

- `coremltools==9.0`, `torch==2.7.0`, and `safetensors==0.8.0` remain excluded because no exact locked-wheel provenance was established.
- No model weights, tokenizers or Core ML artifacts were downloaded; no conversion or inference occurred.
- No signing keys or tensor specifications were created or inferred.
- No provider invocation or GPU reservation.
- No GitHub Actions or cloud CI was started in ZERO; all queried runs are upstream publisher runs that already existed.
- Issue #71 was not changed.
- PR #123 remains Draft and unmerged; no deployment or merge.
