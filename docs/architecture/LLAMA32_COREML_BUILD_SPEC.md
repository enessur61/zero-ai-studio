# ZERO Llama 3.2 1B / 3B – Reproducible CPU-only Core ML Build Specification

**Status:** Design specification only; not an implementation or production approval.  
**Applies to:** Meta Llama 3.2 1B Instruct and 3B Instruct, as two separate build targets.  
**Repository baseline reviewed:** PR #123 head `c71575960592cec02cf30ae2700d7d3ca66e5704`.  
**Security posture:** Fail closed. No model weights, Core ML artifacts, signing keys, or tensor contracts are supplied by this document.

## 1. Purpose and non-goals

Define an auditable build that can, after separate authorization and lawful source acquisition, convert an immutable official Meta source revision into a ZERO-controlled Core ML package. The build must bind source weights, source configuration, tokenizer, conversion code, toolchain, license notices, output inventory, and release signature into one provenance record.

This document does **not**:
- download or install model weights;
- perform a conversion or create an `.mlpackage` / `.mlmodelc`;
- assert any model input, output, state, KV-cache, attention-mask, dtype, shape, or sequence-length specification;
- create, select, or embed a public/private key;
- claim Meta has signed or endorsed a third-party Core ML conversion;
- enable a model in the application or relax `LlamaCoreMLModelContract`;
- authorize GPU, Neural Engine, provider, or production deployment activity.

## 2. Existing repository boundaries (reviewed)

The following existing files were inspected at the baseline commit:

| Existing path | Observed responsibility | Rule for this specification |
|---|---|---|
| `ios/ZeroCoreML/Tests/Fixtures/generate_stateful_fixture.py` | Generates a tiny synthetic stateful Core ML fixture for XCTest | Test fixture only; never repurpose as Llama converter |
| `.github/workflows/ios-app.yml` | Native ARM64 iOS build; installs Python 3.12 and CoreMLTools 8.3.0 for the fixture | Keep model conversion in a separate workflow |
| `ios/ZeroCoreML/Package.swift` | Swift 6 package, iOS 18 / macOS 15 platform declarations | Do not mix Python build dependencies into Swift package |
| `ios/ZEROAIStudio/project.yml` | iOS 18 target; trust-anchor Info.plist entry deliberately empty | Do not populate trust anchor from this spec |
| `ios/ZeroCoreML/Sources/ZeroCoreML/LlamaCoreMLModelContract.swift` | Production evidence fields intentionally nil and readiness false | Remains fail-closed until evidence is extracted from actual output artifacts |
| `ios/ZeroCoreML/Sources/ZeroCoreML/CoreMLArtifactImportStore.swift` | Signed manifest, package inventory and hash verification | Build output must conform to its eventual, separately verified import contract |

No existing Llama conversion pipeline, Python dependency lock for Core ML conversion, real model package, concrete Llama tokenizer implementation, or model-specific tensor evidence was found in the reviewed tree.

## 3. Trust and source-of-truth hierarchy

Each model size is an independent build subject. Do not mix 1B and 3B files or revisions.

1. **Upstream model source:** official Meta repository/download channel only. Record the exact repository identifier, immutable 40-character source commit/revision, access/download timestamp, and every acquired file's byte length and SHA-256. A mutable branch name or a model-card label is insufficient.
2. **License source:** retain the exact license text, Acceptable Use Policy and any applicable notices from the source revision. Record their hashes and the acceptance/authorization record outside the public build log. A successful download is not proof of license compliance.
3. **Tokenizer source:** acquire tokenizer/config/template assets from the same official model family and immutable revision as the weights. Bind every tokenizer file by relative path, byte length and SHA-256. Do not silently substitute a community tokenizer, a newer revision, or a tokenizer inferred from a similarly named model.
4. **Conversion toolchain:** pin the converter source revision and every binary/package dependency. Record provenance separately from upstream model provenance.
5. **ZERO release signature:** a detached signature made by an authorized ZERO release signer attests to the exact produced manifest bytes. It does not represent a Meta signature, does not certify Meta's endorsement, and must not be described as such.

If official source revision, licensing rights, tokenizer correspondence, or source file integrity cannot be established, stop before conversion.

## 4. Target matrix

| Field | 1B target | 3B target |
|---|---|---|
| Model identity | Llama 3.2 1B Instruct | Llama 3.2 3B Instruct |
| Upstream publisher | Meta | Meta |
| Official source repository/revision | Must be recorded and immutable; currently unset | Must be recorded and immutable; currently unset |
| License / AUP evidence | Exact acquired text and hashes required | Exact acquired text and hashes required |
| Tokenizer | Same model family + exact immutable source revision; hashes required | Same model family + exact immutable source revision; hashes required |
| Conversion profile | Separate profile and output | Separate profile and output |
| Artifact evidence | Extract from actual built package only | Extract from actual built package only |
| Production status | Blocked | Blocked |

No source commit, tokenizer hash, model digest, tensor contract, or artifact digest is pre-populated because none has been verified for an acquired source package.

## 5. Toolchain and dependency locking

### 5.1 Known baseline versus required final pins

| Component | Current repository observation | Required release-build rule |
|---|---|---|
| CoreMLTools | Fixture workflow installs `coremltools==8.3.0` | Start from 8.3.0 only as a candidate; validate the actual Llama graph and freeze exact wheel hash before approving |
| Python | Workflow requests `3.12` | Pin exact patch version and implementation/build; record `python --version` and executable/platform metadata |
| PyTorch | Not pinned in the inspected fixture workflow | Select only after converter compatibility test; exact version + wheel SHA-256 mandatory |
| torchvision / torchaudio | Not established as required | Include only if dependency analysis proves they are needed; exact version + hash |
| transformers / safetensors / tokenizers | No conversion lock found | Pin exact versions and wheel hashes; record upstream source revision separately |
| pip / build frontend | Not pinned by current fixture command | Pin installer/build tools and record versions |
| macOS runner | `macos-15` label | Label is mutable; record actual image version/build and architecture. Release build requires an immutable runner image or explicit image-version acceptance |
| Xcode | CI reports actual version dynamically; no fixed version in workflow | Pin exact Xcode build/version and SDK; fail if actual version differs |
| Swift | Swift 6 language mode; actual compiler supplied by Xcode | Record exact `swift --version` output and bind it to the Xcode build |
| XcodeGen | 2.46.0 source commit pinned | Retain exact source commit and verify produced binary provenance/hash |
| Actions | Existing workflow uses full action commit SHAs | Continue full-SHA pinning for every action |

**Important:** `macos-15`, Python `3.12`, and an Xcode major/minor label are not immutable pins. They are insufficient alone for a reproducibility claim.

### 5.2 Lock format

Use one dedicated, reviewed lock for the conversion environment (for example, a hash-enforced pip-tools requirements lock or an equivalently verifiable lock format). The committed lock must:
- pin every direct and transitive dependency to an exact version;
- contain accepted SHA-256 hashes for every installable wheel/sdist;
- reject unhashed dependencies and unpinned VCS URLs;
- define the supported platform/Python ABI for the build runner;
- be generated from a separately reviewed input file;
- be installed in hash-checking mode (e.g. `pip install --require-hashes`);
- be accompanied by the lock generator version and generation procedure.

Do not invent package hashes or select PyTorch/Transformers versions by guesswork. Resolve and verify them only in a later, authorized toolchain-validation task. Prefer a retained, hash-verified wheelhouse for release builds. Network access should be limited to the approved acquisition stage; the conversion stage should consume only the verified local inputs and locked wheelhouse.

### 5.3 Reproducibility definition

Distinguish:
- **Input reproducibility:** exact same source files, tokenizer files, license notices, toolchain and conversion source.
- **Process reproducibility:** same declared build commands, environment variables, hardware/OS image and conversion options.
- **Artifact integrity:** exact SHA-256 inventory of the produced package.
- **Bit-for-bit reproducibility:** identical package bytes on independent rebuilds.

Do not claim bit-for-bit reproducibility until two clean independent builds produce identical canonical package inventories and hashes. If Core ML compilation embeds nondeterministic metadata, document that limitation and retain both raw package hashes plus a canonical content inventory; do not normalize away executable content or security-relevant metadata.

## 6. Build isolation and CPU-only policy

Use a dedicated workflow separate from `.github/workflows/ios-app.yml`. It must have read-only repository permissions by default and must not possess deployment credentials, provider credentials, or model-release signing private keys.

Stages:
1. **Acquire (separately authorized):** retrieve only the approved official source revision, tokenizer assets and license materials. No third-party model mirrors as an implicit fallback.
2. **Verify inputs:** check immutable source revision, expected file inventory, file sizes and SHA-256; reject missing, extra, duplicate, symlink, traversal or path-collision entries.
3. **Prepare locked environment:** install only from the hash-locked wheelhouse/lock.
4. **Convert:** run the reviewed converter on native Apple Silicon/macOS using CPU-based conversion operations. No cloud inference endpoint, provider, hosted generation service, GPU worker or GPU reservation.
5. **Inspect:** inspect the resulting package and Core ML model description; capture actual metadata without synthesizing or guessing missing values.
6. **Validate:** run deterministic structural checks and CPU-only Core ML smoke tests using an explicitly CPU-only compute-unit configuration where prediction is performed.
7. **Package evidence:** produce manifest, license notices, source provenance, dependency lock, SBOM and test report.
8. **Sign:** only in a separately authorized release-signing stage, after review, using the organization's actual protected signing key. Never expose private keys to pull-request builds.

Core ML Tools' `compute_units=CPU_ONLY` is a model execution/prediction setting; it is not proof that the conversion compiler itself has selected a CPU-only execution backend. For conversion, enforce the CPU-only environment operationally: no GPU/provider job, no external inference, no GPU reservation, no prediction on GPU/Neural Engine. If the selected Core ML Tools API supports `skip_model_load=True` for the conversion path, use it to avoid implicit post-conversion model loading, then perform a separate explicit CPU-only validation stage. Confirm behavior against the exact pinned CoreMLTools release before implementation.

A CPU-only build may still run on a host that physically contains a GPU. The audit evidence must therefore show that no GPU/Neural Engine compute path, provider or reservation was invoked; do not claim hardware absence unless independently established.

## 7. Converter implementation contract

The converter must be a new, isolated tool (proposed location: `tools/model-build/llama32-coreml/`) with separate 1B and 3B target configuration files. This is a proposed location, not an existing repository path.

It must:
- accept only a verified local source directory and a declared immutable source revision;
- validate the expected upstream file inventory before loading model code;
- load model code in a restricted environment; do not execute arbitrary remote repository code or enable remote-code trust implicitly;
- record all conversion flags, precision choices, deployment target, graph-export method and pass-pipeline settings;
- fail on unsupported operators, unconverted graph nodes, unexpected inputs/outputs, missing state, warnings elevated to errors, or package validation failures;
- never hardcode guessed input/output/state tensor names or shapes;
- never infer attention-mask semantics from a model name or community model card;
- not perform quantization, pruning, weight conversion or tokenizer rewriting unless a separately reviewed profile explicitly specifies it;
- emit a package only into a clean, per-run output directory, never directly into the app's installation directory.

PyTorch graph capture (TorchScript or `torch.export`) and Core ML conversion are candidate mechanisms documented by Apple. The actual choice is a validation decision for the pinned model implementation and toolchain, not a pre-decided assumption. Core ML ML Programs are saved as `.mlpackage`; a compiled `.mlmodelc` is a platform/runtime compilation result and must be recorded separately from the source package.

## 8. Tokenizer binding

The tokenizer is a first-class model dependency, not an interchangeable app utility.

The manifest must bind:
- upstream model identifier and immutable revision;
- tokenizer repository/source identifier and immutable revision;
- hashes and sizes for every tokenizer/config/template/vocabulary/merges asset actually used;
- tokenizer library name and exact version;
- chat-template bytes/hash and selected template identifier, if applicable;
- special-token configuration and normalization behavior as observed from source;
- a compatibility test report proving the loaded tokenizer files correspond to the same declared model revision.

The converter must not silently download a tokenizer during build. It must load only from the verified local input directory. If any expected tokenizer file is missing, extra, changed or sourced from another revision, stop.

## 9. Provenance manifest

Emit UTF-8 canonical JSON (RFC 8785/JCS canonicalization or an equivalently specified deterministic canonicalization) as `zero-model-manifest.json`. The signature covers the exact canonical manifest bytes, not a re-serialized approximation.

Required top-level sections:
- `schema_version`
- `model`: model family, variant, upstream publisher, repository identifier, immutable source revision
- `license`: license identifier, license/AUP/notice file inventory and SHA-256, authorization record reference
- `tokenizer`: source/revision, implementation/version, exact file inventory and hashes
- `toolchain`: runner image identity, OS build, architecture, Xcode/SDK, Swift, Python, PyTorch, CoreMLTools, converter source revision, lockfile SHA-256
- `conversion`: command/profile identifier, declared options, graph capture method, deployment target, precision profile, pass pipeline, timestamps
- `inputs`: exact relative path, byte length and SHA-256 for every model/config/tokenizer/license input
- `outputs`: exact relative path, byte length and SHA-256 for every output package file
- `coreml_evidence`: actual extracted model type, model-description inventory, input/output/state metadata and extraction tool version; absent evidence must be represented as absent and must block readiness
- `validation`: test suite revision, test results, CPU-only execution evidence and report hashes
- `reproducibility`: build identifier, independent rebuild comparison, raw package digest and canonical inventory digest
- `signing`: algorithm, key identifier/fingerprint, signature file path and signer provenance; never private key material

Illustrative shape only (placeholders are deliberately non-values and cannot be accepted by a validator):

```json
{
  "schema_version": 1,
  "model": {
    "publisher": "Meta",
    "model_id": "<exact-official-model-id>",
    "variant": "<1B-or-3B>",
    "source_revision": "<immutable-40-hex-revision>"
  },
  "license": {
    "license_id": "<verified-license-id>",
    "files": []
  },
  "tokenizer": {
    "source_revision": "<same-verified-model-revision>",
    "files": []
  },
  "toolchain": {
    "runner_image": "<immutable-image-identity>",
    "xcode_build": "<exact-build>",
    "python": "<exact-patch-version>",
    "pytorch": "<exact-version>",
    "coremltools": "<exact-version>",
    "lock_sha256": "<64-lowercase-hex>"
  },
  "inputs": [],
  "outputs": [],
  "coreml_evidence": {
    "extracted_from_artifact": true,
    "inputs": [],
    "outputs": [],
    "states": []
  },
  "validation": {
    "cpu_only": true,
    "tests": []
  },
  "signing": {
    "algorithm": "Ed25519",
    "key_id": "<authorized-zero-release-key-id>",
    "signature_file": "zero-model-manifest.sig"
  }
}
```

This example is a schema illustration, not a valid manifest. Angle-bracket placeholders, empty required evidence arrays, unknown revisions and missing signatures must fail validation.

The final import envelope must be adapted to the exact schema and path constraints implemented by `CoreMLArtifactImportStore.swift`. Do not assume the illustrative manifest can be fed directly to the current installer. Schema compatibility must be established by tests before any production import.

## 10. Signing and key custody

- Upstream source authenticity and ZERO artifact release signing are separate trust statements.
- Do not claim an upstream Ed25519 signature exists unless the publisher actually provides a verifiable signature and authenticated public-key distribution.
- A ZERO signature is allowed only after an authorized key custodian supplies an existing approved public-key identity and signing process.
- The private key must remain outside source control, build logs, pull-request workflows and model artifacts.
- The public key must be pinned through an independently reviewed trust-anchor change; no key may be generated or substituted as part of this specification.
- Missing key, unknown key ID, invalid signature, manifest mismatch or revoked signer means reject.
- Signature verification must cover exact manifest bytes and be repeated at install/runtime according to the existing signed-import design.

## 11. Fail-closed acceptance gates

A model target is **not build-approved** unless all applicable gates pass:

| Gate | Required evidence | Failure behavior |
|---|---|---|
| G01 Source identity | Official Meta source + immutable revision | Stop |
| G02 Source integrity | Complete inventory, sizes and SHA-256 | Stop |
| G03 License | Exact license/AUP/notice and documented authorization | Stop |
| G04 Tokenizer binding | Same model revision, complete hashed files, compatibility tests | Stop |
| G05 Toolchain | Exact tool versions, runner/Xcode identity, hash lock | Stop |
| G06 CPU-only isolation | Workflow evidence: no provider, GPU or Neural Engine execution/reservation | Stop |
| G07 Conversion | Reviewed graph capture and successful Core ML conversion | Stop |
| G08 Artifact inventory | Complete package inventory, no symlinks/path collisions/unexpected files | Stop |
| G09 Runtime metadata | Actual Core ML model description and state metadata extracted from artifact | Stop |
| G10 Runtime validation | CPU-only structural/prediction tests and tokenizer tests | Stop |
| G11 Reproducibility | Independent rebuild comparison and documented result | Stop or mark non-bit-reproducible; never claim deterministic bytes |
| G12 ZERO signature | Valid authorized detached signature and trusted key | Stop |
| G13 Installer compatibility | Exact envelope/schema/path tests against current import store | Stop |
| G14 Device evidence | Real physical iPhone load/inference test for the exact signed artifact | Production remains disabled until passed |

No gate can be waived by a model-card statement, a successful synthetic fixture, a successful compile, or a CI green check unrelated to the real model artifact.

## 12. Required CI split

Proposed future workflows (not created here):
1. **Source/provenance validation:** validates declared source revision, license records, tokenizer inventory and hashes without conversion.
2. **CPU-only model build:** consumes only previously verified local inputs and the locked wheelhouse; no secrets, providers or GPU reservations.
3. **Artifact inspection/tests:** extracts actual Core ML metadata and runs structural plus CPU-only tests.
4. **Release signing:** protected, separately approved workflow; no PR-triggered signing.
5. **Device acceptance:** separately records real iPhone test evidence; does not automatically publish or enable the model.

Pull-request CI must never have access to signing secrets. Workflow permissions should be minimal, with `contents: read` for build/test jobs. Artifact upload must be access-controlled, time-limited, and must not expose Meta-licensed weights to unauthorized users.

## 13. Implementation sequence after explicit authorization

1. Approve lawful acquisition and access to official Meta model source files.
2. Select and verify immutable source revisions for both model sizes.
3. Resolve the converter toolchain on the supported Apple Silicon runner; produce and review the complete hash lock.
4. Implement source/license/tokenizer verification only.
5. Implement a converter prototype in an isolated tool directory; no app/runtime changes.
6. Validate graph capture and conversion separately for 1B and 3B.
7. Extract actual Core ML metadata from each resulting artifact; review before updating any production contract.
8. Establish independent rebuild comparison.
9. Obtain the actual authorized ZERO signing trust anchor through the proper key custodian.
10. Add installer compatibility and runtime/device acceptance evidence.
11. Only after all gates pass, propose a separate production-contract change. No automatic enablement, merge or deployment.

## 14. Current disposition

- This specification does not download weights or produce model artifacts.
- No tensor names, shapes, dtypes, state layouts or attention-mask semantics are asserted.
- No signing key is created, selected or changed.
- No provider, GPU or Neural Engine reservation is performed.
- No production model readiness flag is changed.
- PR #123 must remain Draft and unmerged; Issue #71 is out of scope.
- A future implementation must be a separate reviewed change, not an implicit consequence of this document.

## 15. Reference documentation

- Apple Core ML Tools – [PyTorch conversion workflow](https://apple.github.io/coremltools/docs-guides/source/convert-pytorch-workflow.html)
- Apple Core ML Tools – [Convert models to ML Programs](https://apple.github.io/coremltools/docs-guides/source/convert-to-ml-program.html)
- Apple Core ML Tools 8.3 API – [Unified conversion API](https://apple.github.io/coremltools/docs/source/coremltools.converters.convert.html)
- Apple Core ML Tools – [Installing Core ML Tools](https://apple.github.io/coremltools/docs-guides/source/installing-coremltools.html)
- Meta – official Llama 3.2 license and model source documentation must be retained from the exact authorized upstream revision used by a future build.


## 16. Implemented offline source-provenance validator (non-production)

The isolated standard-library-only validator lives at `tools/model-build/llama32-coreml/validate_source_provenance.py`. It remains separate from the synthetic Core ML fixture generator and iOS app/runtime.

### Local-only inputs and execution

The CLI requires three already-local inputs:
- `--root`: existing source-file directory;
- `--manifest`: existing local UTF-8 JSON provenance manifest;
- `--git-repo`: existing local Git clone with the source commit and tree objects already present.

The validator performs no network access and does not fetch, download, install, copy, convert, sign, delete, or modify source files. Its Git subprocess explicitly disables lazy fetch, denies all Git protocols, disables prompts, and disables replacement objects; it invokes only local Git object/config inspection commands against already-present objects. It hashes files by streaming and prints JSON to stdout. Exit code 0 means the local checks passed; exit code 2 means validation failed.

### Revision-to-bytes binding

The validator checks:
- model variant and exact official Meta repository identifier for 1B or 3B;
- local `origin` URL equals the canonical HTTPS Hugging Face URL for that repository (read from local Git config; no remote request);
- the full lowercase 40-character revision resolves to that exact existing Git commit object;
- commit tree is readable and each declared source path is a regular Git blob in that commit;
- each local file matches the bytes of its committed Git blob;
- for Git LFS files, the committed standard LFS pointer's SHA-256 and size match the locally materialized file;
- tokenizer repository and revision exactly equal the model source repository and revision;
- exact local file inventory, declared byte sizes, SHA-256, path safety, symlink rejection, and case/Unicode collision rejection.

The Git clone is not fetched or updated. A missing commit object is a hard failure. A passing check proves only that local files match the selected local commit tree and configured origin string. The origin string is mutable local configuration and is not publisher authentication; a commit hash authenticates object contents, not who published them. No Meta signing key is assumed or fabricated. `publisher_signature_verified` remains false.

### License and AUP content checks

The manifest must explicitly identify `license.license_document` and `license.aup_document`, and both paths must match inventory roles `license` and `aup`. The validator reads the actual local UTF-8 text and requires identity markers:
- Llama Community License: `llama 3.2`, `community license`, and `meta platforms`;
- Acceptable Use Policy: `acceptable use policy` and `meta`.

Both documents must also be present in the exact source commit tree and match the local bytes. These markers catch obvious wrong or placeholder documents but are not proof of official authenticity, completeness, legal sufficiency, or user acceptance. The `license.acceptance_record` remains a recorded reference, not a verified consent receipt. The JSON report exposes `license_acceptance_claimed` and `license_acceptance_reference_present` as manifest declarations only, and always sets `license_acceptance_verified=false`; it does not inspect an authoritative consent receipt. Missing/mismatched content fails closed.

### Explicit limitations

A passing report does not establish:
- upstream publisher authenticity or a Meta signature;
- legal sufficiency of license acceptance;
- correctness of tokenizer semantics or chat template;
- Core ML package validity, model tensor/state metadata, or runtime compatibility;
- any Ed25519 signature or ZERO trust-anchor verification;
- production readiness.

The report always sets `production_approval=false`, `publisher_signature_verified=false`, `signature_verified=false`, and `coreml_artifact_verified=false`. A successful local validation must never populate `LlamaCoreMLModelContract` or enable a model.

### Synthetic test policy

`test_validate_source_provenance.py` creates a temporary synthetic Git repository with a synthetic commit, synthetic model-byte fixture, synthetic LFS pointer, and synthetic license/AUP text. These are not Meta files, not model weights, not actual legal documents, and not provenance evidence. Tests cover local commit existence, origin binding, commit-tree byte equality, Git LFS pointer digest/size binding, license content markers, tokenizer revision mismatch, tampering, undeclared files, path traversal, license rejection, symlinks, wrong repository, case collisions, malformed tokenizer paths, and 1B/3B identity.

Run from the validator directory with `python3 -m unittest -v`. The suite uses only Python's standard library and local Git. The existing general CI `verify` job runs these tests immediately after checkout, before dependency installation or any network-dependent CI steps. The validator test step itself has no provider credentials, GPU reservation, model download, conversion operation, or network access.


## 17. Implemented signed provenance envelope (Batch 46)

The importer now requires provenance evidence inside the exact Ed25519-signed import-manifest payload:

- provenanceJSON carries the complete UTF-8 provenance document as bytes.
- provenanceSHA256 is a lowercase SHA-256 digest of those exact bytes.
- Both fields are covered by the detached signature because they are part of the signed import-manifest JSON.
- Import rejects absent provenance, absent/invalid digest, digest mismatch, missing required sections, wrong model variant, malformed source revision, tokenizer/source revision mismatch, missing license/tokenizer/input/output inventories, incomplete toolchain evidence, missing lock hash, missing Core ML input/output evidence, missing CPU-only validation evidence, or missing Ed25519 signing identity.
- The installer writes the exact verified provenance bytes as provenance.json in the same atomic installation envelope.
- Runtime verification rechecks the signed import manifest, validates its provenance document and digest, and compares the installed provenance.json byte-for-byte with the signed embedded bytes before package verification. Runtime snapshots repeat the same verification after copying.
- The import contract does not infer a real Meta signature, legal acceptance, actual tensor specifications, or production readiness. Synthetic fixtures explicitly label their model/toolchain/license values as test-only and cannot populate LlamaCoreMLModelContract.

The Swift regression suite adds cases for missing provenance, an incorrect provenance digest, model/tokenizer revision disagreement, incomplete toolchain evidence, and post-install provenance-file tampering. The source-revision format check only validates a 40-character hexadecimal revision; publisher authenticity remains a separate evidence gate and is not established by synthetic tests.

Important boundary: The present schema validator checks the required provenance sections and core consistency fields. It is not a full RFC 8785/JCS implementation and does not claim legal sufficiency, upstream publisher authentication, real model metadata, or reproducible conversion. Those gates remain closed until genuine evidence is supplied and independently reviewed.

## 18. Batch 47 provenance-schema completeness audit

The Batch 46 review identified structural gaps in the signed Swift import validator. The validator previously required the top-level `conversion` and `reproducibility` objects but did not inspect their evidence fields; it accepted any non-empty `model_id`; it did not require a separate license-acceptance reference; it did not require Core ML state metadata; and it did not bind the provenance output inventory to the signed package file inventory.

The importer now rejects those gaps before installation and repeats the same validation at runtime:

- **Model identity:** `model_id` must exactly match the official Meta repository identifier for the selected 1B or 3B variant. The source revision and converter revision must be lowercase 40-character hexadecimal identifiers; this does not authenticate Meta as publisher.
- **License declaration:** `accepted` must be explicitly true and `acceptance_record` must be a non-empty reference. These are signed manifest declarations only. The importer does not inspect an authoritative consent receipt and never reports legal consent as verified.
- **Toolchain:** requires Python, PyTorch, CoreMLTools, Xcode build, SDK, Swift, OS build, architecture, runner image, lock SHA-256 and converter source revision. Values are recorded as supplied evidence; non-empty fields and a lock digest do not prove that the environment was immutable or independently reproduced.
- **Conversion:** requires command, profile, graph-capture method, deployment target, precision profile, pass-pipeline description and an options object. The schema does not prescribe or invent conversion values.
- **Core ML evidence:** requires extraction-tool version plus non-empty input, output and state metadata. Every input/output/state metadata record must include a name, data type and shape field. The validator checks structural presence, not the truth of claimed metadata; real values must be extracted from the actual artifact.
- **Inventory binding:** license and tokenizer records must match their path/size/hash records in the provenance input inventory. Provenance outputs must match the signed import manifest's package file inventory exactly.
- **Validation:** each declared CPU-only test must have a name, pass result and SHA-256 report reference.
- **Signer identity:** `signing.key_id` must equal `sha256:<lowercase SHA-256 of the exact 32-byte Ed25519 public key pinned in the signed app bundle>`. The importer checks this binding both before installation and during runtime revalidation; a free-form or substituted key identifier is rejected.
- **Reproducibility:** requires distinct primary/comparison build identifiers, two package SHA-256 values, a canonical inventory SHA-256, a comparison-report SHA-256 and an explicit `identical` or `different` result. The result must agree with the two package hashes. A non-identical rebuild is recorded as different, not silently normalized into a reproducibility claim. Missing independent-build evidence blocks import.

The added Swift synthetic regression cases cover wrong model ID, missing license-acceptance reference, absent and malformed Core ML state metadata, incomplete conversion evidence, absent independent rebuild evidence, output-inventory mismatch and a signer key identifier that does not match the pinned Ed25519 key. The existing fixtures remain explicitly synthetic and do not constitute model, license, toolchain, conversion or reproducibility evidence.

### Toolchain gate disposition after Batch 47

No toolchain pin was changed because no verified immutable replacement evidence was available. The following gates remain open:

1. Python is selected by the `3.12` minor line, not an immutable patch build.
2. CoreMLTools is installed as `8.3.0` without a complete transitive dependency lock and wheel hashes.
3. PyTorch, torchvision, Transformers, safetensors and tokenizer dependencies do not yet have a validated exact version/hash lock.
4. The `macos-15` runner label is mutable; recording the observed runner image is useful evidence but does not pin the future runner image.
5. The exact Xcode/SDK build is observed in CI, not selected from an immutable toolchain image.
6. XcodeGen source revision is pinned, but the produced binary is not yet independently attested by a committed, verified binary digest.
7. No independent clean 1B/3B conversion builds exist, and no genuine Core ML artifact metadata is available.

The native iOS workflow's CoreMLTools installation and synthetic stateful fixture generation are test infrastructure, not a Llama conversion pipeline. Do not resolve these gates by guessing package versions, hashes, Xcode builds or tensor specifications. A future toolchain-lock batch must obtain exact package artifacts and hashes from authoritative package metadata, verify them, and test the complete locked environment before committing pins.

The signed import schema is stricter after this batch, but it remains an evidence-shape and consistency gate. It does not create missing upstream signatures, legal consent receipts, model files, actual tensor metadata, immutable build infrastructure or independent conversion results.


## 19. Batch 48 observed toolchain evidence (2026-11-28)

This section records only facts observed in the completed CI logs and authoritative package metadata. It is an audit snapshot, not an approved Llama conversion lock.

### 19.1 Native CI execution snapshot

Source: Native iOS workflow run `46166896060`, job `141046320077`, PR head `45a8c89db6a27d32cffc13a067e4ea40a4f8ffde`.

| Component | Exact observed evidence | Gate assessment |
|---|---|---|
| Runner label | Workflow requests `macos-15`; actual image reported `macos-15-arm64` | Mutable label; not a future immutable pin |
| Runner image | `20261123.0558.1`; image release `macos-15-arm64/20261123.0558` | Exact for this run only; image version is logged, not selected in workflow |
| OS | Runner image release reports macOS `15.8.2 (24H232)` | Snapshot only |
| Architecture | Native `arm64` | Observed |
| Python | CPython `3.12.10`, arm64 | Exact resolved version in this run; workflow still asks for `3.12`, so next run can resolve differently |
| Xcode | `16.4 (16F6)`; `XCODE_PRODUCT_BUILD_VERSION=16F6` and `--xcode-version 16F6` appear in build logs | Exact observed build; workflow does not enforce it as a pin |
| iOS SDK | iOS `18.5 (22F76)` for simulator and device builds | Exact observed SDK build; workflow does not enforce it as a pin |
| Swift | `swift-driver 1.120.5` | Driver version observed; full `swift --version` output/build identity not emitted |
| XcodeGen | `2.46.0`; source commit `8445e778451c7e44237b90281bde622d764b0084` | Source revision and reported version pinned; executable SHA-256 not emitted |
| XcodeGen cache | This run restored a cache hit for the source-commit/toolchain-derived cache key | Cache hit does not independently prove cached binary bytes were built from the stated source revision |
| CoreMLTools | `8.3.0`; wheel tag `cp312-none-macosx_11_0_arm64` | Exact package artifact observed for this run; not yet installed through a hash-enforced lock |

The runner image release record is published at https://github.com/actions/runner-images/releases/tag/macos-15-arm64%2F20261123.0558. It identifies image version `20261123.0558.1` and macOS `15.8.2 (24H232)`. The workflow still uses the mutable `macos-15` label.

The Xcode 16.4 build identifier `16F6` is present in the generated build command arguments and `XCODE_PRODUCT_BUILD_VERSION`; the SDK version/build `iOS 18.5 (22F76)` is present in the SDK path and SDK stat-cache name. These are exact observed values for this run, but the workflow does not enforce them as fixed requirements, and no SDK/Xcode package digest is retained. The workflow currently computes a short cache-key prefix from `xcodebuild -version` and `swift --version`, but does not print or retain those full outputs as build provenance.

### 19.2 CoreMLTools wheel evidence

The actual install log records the macOS ARM64 CPython 3.12 wheel:

- Filename: `coremltools-8.3.0-cp312-none-macosx_11_0_arm64.whl`
- Package version: `8.3.0`
- Official PyPI SHA-256: `e8a70ca3b34676cbcb61f70e1192593062eb85a9a64e29e03268d6f280b2c86e`
- Official release file metadata: https://pypi.org/project/coremltools/8.3.0/

This hash is a verified package-file checksum from the PyPI release metadata. It is recorded as candidate artifact evidence only; it is **not** yet a committed lock entry and does not establish that CoreMLTools 8.3.0 is compatible with a real Llama conversion graph. The native fixture CI did successfully install and execute this package for the synthetic stateful fixture.

### 19.3 Resolved packages observed in the fixture environment

The completed job log records the following exact resolved versions for the CoreMLTools fixture environment:

| Package | Observed version | Wheel SHA-256 in committed lock |
|---|---:|---|
| coremltools | 8.3.0 | No committed lock; candidate wheel checksum recorded above |
| numpy | 2.5.5 | Missing |
| protobuf | 7.36.2 | Missing |
| sympy | 1.14.0 | Missing |
| tqdm | 4.70.1 | Missing |
| packaging | 26.4 | Missing |
| attrs | 26.1.0 | Missing |
| cattrs | 26.2.1 | Missing |
| pyaml | 26.7.0 | Missing |
| PyYAML | 6.0.4 | Missing |
| mpmath | 1.3.0 | Missing |
| typing-extensions | 4.16.0 | Missing |

These are observed resolver results from one run, not approved compatibility pins. The workflow installs CoreMLTools with an unconstrained transitive resolver and does not use `pip --require-hashes`. No dependency wheel hashes are committed.

### 19.4 Llama conversion dependencies not established

The inspected native workflow does not install or exercise PyTorch, Transformers, safetensors or the Hugging Face `tokenizers` package for Llama conversion. The synthetic fixture uses CoreMLTools MIL builders directly and is not evidence of a PyTorch-to-Core-ML Llama conversion path.

Accordingly, no exact PyTorch, Transformers, safetensors or tokenizers version is selected in this audit. No wheel SHA-256 for those packages is accepted as a ZERO pin. Picking a currently available PyPI release without validating the complete converter graph, Python ABI, Apple Silicon wheel availability and transitive constraints would be guesswork and is explicitly rejected.

### 19.5 XcodeGen binary provenance gap

The workflow pins XcodeGen source commit `8445e778451c7e44237b90281bde622d764b0084`, builds from that revision on a cache miss, and checks that the executable reports version `2.46.0`. The current run restored a pre-existing cache hit, and the workflow does not calculate, emit, compare or retain the executable's SHA-256. Thus:

- source revision is pinned;
- reported version is checked;
- executable content identity is **not** independently verified;
- cache provenance is not cryptographically attested.

Do not convert the Git source commit into an assumed binary hash. A future fix must either build from the pinned source on every clean toolchain image or validate a reviewed, independently produced binary digest and emit the actual digest in CI.

### 19.6 Batch 48 disposition

No package versions or hashes were added to the production conversion lock because a complete, tested dependency set does not yet exist. The only newly verified wheel checksum is the CoreMLTools 8.3.0 ARM64 wheel checksum above. Remaining hard blockers:

1. Select and test a compatible exact PyTorch release and its actual macOS ARM64 wheel.
2. Select and test exact Transformers, safetensors and tokenizer dependencies against that PyTorch/CoreMLTools combination.
3. Resolve every transitive package and record hashes for every accepted wheel/sdist; enforce `pip --require-hashes`.
4. Pin CPython 3.12.10 (or a separately validated exact patch) and attest the interpreter distribution/build; the current workflow still requests only `3.12`.
5. Enforce the observed Xcode build `16F6` and iOS SDK build `18.5 (22F76)` as explicit workflow requirements, and retain full toolchain output/digests; current workflow merely runs with whatever the mutable image supplies.
6. Make runner image selection immutable or document and approve the exact image version for each release build.
7. Emit and verify XcodeGen executable SHA-256 and close the cache-origin ambiguity.
8. Build and compare real Llama 1B and 3B conversion outputs in two independent clean builds before claiming artifact reproducibility.

No model weights were downloaded, no Llama conversion was run, no model artifacts or tensor contracts were created, and no signing key was introduced in Batch 48. The existing fail-closed production posture remains mandatory.


## 20. Batch 49 – Candidate Python conversion stack (metadata audit only)

This is a candidate matrix for an isolated dependency-resolution and compatibility job. It is **not** an approved lock. The initial audit fetched only Python package wheels and their PyPI metadata into a disposable CI runner; it did not fetch any model or tokenizer assets. SHA-256 values below are official PyPI release-file checksums for exact macOS ARM64 / CPython 3.12-compatible wheels. A checksum authenticates bytes against PyPI metadata; it does not by itself prove the publisher or validate model conversion.

### 20.1 Candidate direct wheels

| Package | Candidate version | Exact compatible wheel | PyPI SHA-256 | Release provenance | Status |
|---|---:|---|---|---|---|
| Bootstrap pip | 25.0.1 | `pip-25.0.1-py3-none-any.whl` | `c46efd13b6aa8279f33f2864459c8ce587ea6a1a59ee20de055868d8f7688f7f` | PyPI page reports no Trusted Publishing provenance | Locked resolver |\n| CoreMLTools | 9.0 | `coremltools-9.0-cp312-none-macosx_11_0_arm64.whl` | `7079e8b6ff5a63f0e2c08eeeb8673e4eab8ca231d4b2eae4f7fb005e0d08a8cd` | PyPI page reports no Trusted Publishing provenance | Candidate |
| PyTorch | 2.7.0 | `torch-2.7.0-cp312-none-macosx_11_0_arm64.whl` | `30b7688a87239a7de83f269333651d8e582afffce6f591fff08c046f7787296e` | PyPI page reports no Trusted Publishing provenance | Candidate; runtime-tested version for CoreMLTools 9.0 |
| Transformers | 5.24.1 | `transformers-5.24.1-py3-none-any.whl` | `505b39d3e45a3715f3acb81b858eb245ce1a462373b7f99e26f0dcd41ed4cd0f` | PyPI Trusted Publishing attestation present | Candidate |
| safetensors | 0.8.0 | `safetensors-0.8.0-cp310-abi3-macosx_11_0_arm64.whl` | `c80201d22cbf405b80647a60ada77bba06c8fba2da2743ba1e89cdcc39a81f25` | PyPI page reports no Trusted Publishing provenance | Candidate |
| tokenizers | 0.23.3 | `tokenizers-0.23.3-cp310-abi3-macosx_11_0_arm64.whl` | `68649e97d5b43c44c031d8d848874a6eecae8f8fe40ea989aa777a5a83aca716` | PyPI Trusted Publishing attestation present | Candidate |

The `cp310-abi3` safetensors and tokenizers wheels declare the stable CPython limited ABI and are tagged for macOS 11+ ARM64; they are compatible at wheel-tag level with CPython 3.12. This is a packaging compatibility statement, not an end-to-end import or conversion test.

### 20.2 Why this is a coherent candidate, not yet a proven toolchain

- CoreMLTools 9.0 release notes explicitly add PyTorch 2.7 support. The exact 9.0 CPython 3.12 ARM64 wheel exists on PyPI.
- PyTorch 2.7.0 publishes an exact CPython 3.12 macOS ARM64 wheel. CoreMLTools 9.0's runtime warning identifies 2.7.0 as its most recently tested PyTorch release.
- Transformers 5.24.1 declares Python 3.11+ and PyTorch 2.6+; PyTorch 2.7.0 satisfies that declared minimum.
- safetensors 0.8.0 and tokenizers 0.23.3 declare Python >=3.10 and publish macOS ARM64 `abi3` wheels.
- Apple documents PyTorch graph capture via `torch.jit.trace` or `torch.export`, followed by the CoreMLTools Unified Conversion API. This establishes the supported integration path, not successful conversion of Llama 3.2.

These facts support trying the candidate combination in an isolated resolver/import test. They do **not** establish that the real Llama 3.2 graph, its attention/cache operators, dynamic shapes, or state representation convert successfully. No model-specific compatibility claim is made.

### 20.3 Exact artifacts and source records

- CoreMLTools 9.0 PyPI release: https://pypi.org/project/coremltools/9.0/
- CoreMLTools 9.0 signed GitHub release notes and PyTorch 2.7 support statement: https://github.com/apple/coremltools/releases/tag/9.0
- PyTorch 2.7.0 PyPI release: https://pypi.org/project/torch/2.7.0/
- Transformers 5.24.1 PyPI release and Trusted Publishing provenance: https://pypi.org/project/transformers/5.24.1/
- safetensors 0.8.0 PyPI release: https://pypi.org/project/safetensors/0.8.0/
- tokenizers 0.23.3 PyPI release and provenance: https://pypi.org/project/tokenizers/0.23.3/
- Apple PyTorch conversion workflow: https://apple.github.io/coremltools/docs-guides/source/convert-pytorch-workflow.html
- Python 3.12.10 release: https://www.python.org/downloads/release/python-31210/

### 20.4 Python runtime artifact gap

The dedicated audit enforces CPython `3.12.10` ARM64, bootstrap pip `25.0.1`, and the installed base-runtime tree SHA-256 `12804118f39a03ccb6056d15d10c28c4a88e2ec15a634c16dba4e2d1191bbd8b`. Two independent CI runs produced the same tree fingerprint. The workflow now fails closed if it changes. This is a fingerprint of the exact installed runtime tree, not an independently published Python.org installer checksum or upstream signature; publisher-origin attestation for the interpreter distribution remains a separate supply-chain gap.

### 20.5 Remaining Batch 49 work before a lock can be approved

1. Keep the committed 44-wheel lock in sync with the pinned top-level inputs; the resolver job now fails closed if PyPI resolves a different dependency graph.
2. Retain the CPython base-runtime tree hash and XcodeGen binary SHA-256 as enforced fingerprints; obtain upstream publisher attestation for the Python distribution if a signed-origin chain is required.
3. Preserve the runner image, Xcode build and SDK build assertions; the hosted runner label itself remains mutable but image drift fails closed.
4. Verify the Transformers Llama configuration and tokenizer APIs without fetching weights or tokenizer assets; the next run adds an explicit `LlamaTokenizer` import check.
5. Actual Llama graph conversion, attention/cache operator support, dynamic-shape behavior, real artifact metadata, signed provenance, and physical-device inference remain unverified and separately gated.

The candidate matrix itself was metadata-only. Subsequent Batch 49 CI fetched and installed Python package wheels only; no model weights or tokenizer assets were fetched, and no Llama conversion or GPU/provider operation was run.


## 21. Batch 49 first resolver and XcodeGen provenance run

Run `46169836114`, Native iOS workflow, job `141055566761`, PR head `70342e7c21932647a1e0c9a17543b35664f64786`, completed successfully on 2026-11-28.

### 21.1 Observed environment

- Runner: `macos-15-arm64`, ImageOS `macos15`, ImageVersion `20261123.0558.1`, macOS 15.8.2, ARM64.
- Xcode: `16.4 (16F6)`; iOS SDK `18.5 (22F76)`. The dedicated workflow checks these exact values and fails closed on drift.
- Python: CPython `3.12.10`, ARM64; bootstrap pip `25.0.1`.
- Base Python runtime tree SHA-256: `12804118f39a03ccb6056d15d10c28c4a88e2ec15a634c16dba4e2d1191bbd8b`. This is a run-specific tree fingerprint, not a publisher-signed installer checksum.

### 21.2 First candidate resolution result (PyTorch 2.7.1 – rejected)

The first run resolved 43 binary wheels, verified each wheel's local SHA-256 against its exact PyPI file record, generated a complete hash lock, installed from the wheelhouse with `--no-index --require-hashes`, and reported `pip check: No broken requirements found`.

Import checks passed for CoreMLTools 9.0, PyTorch 2.7.1, Transformers 5.24.1, safetensors 0.8.0 and tokenizers 0.23.3. `LlamaConfig` imported and a CPU tensor smoke test returned 6. The converter API was imported but never invoked.

**Compatibility qualification:** CoreMLTools 9.0 emitted the explicit runtime warning: `Torch version 2.7.1 has not been tested with coremltools ... Torch 2.7.0 is the most recent version that has been tested.` Consequently PyTorch 2.7.1 is not an accepted candidate despite the successful imports. The next candidate is PyTorch 2.7.0, whose exact CPython 3.12 ARM64 wheel SHA-256 is recorded in section 20.1. Bootstrap pip 25.0.1 is also being added to the direct lock inputs.

The first generated 43-wheel lock SHA-256 was `d0c2a1e6820e1aff0318311c325d9e17f7fb4ef06517187589a0cdda84435d27`. It is not approved because of the PyTorch warning and is not committed.

### 21.3 Clean XcodeGen source build

The audit built XcodeGen from pinned source commit `8445e778451c7e44237b90281bde622d764b0084`, with no cache restore. The binary reported version `2.46.0` and its observed SHA-256 was:

`4b1f269d7acb37dde467682b92c397d7065ccb6e7091b92154800bd28bb1e2ef`

This binds the executable fingerprint to a clean build of the pinned source revision. Section 22 records a second independent clean build with the same hash.

Audit artifact: ID `15272807954`; ZIP SHA-256 `cb6170ae23a3c916570a5e5a14f51d38b342df62670a8d4699de4464bf739abd`. It contains the candidate requirements lock, JSON toolchain report and XcodeGen binary checksum.

No model weights or tokenizer assets were downloaded, no model conversion was invoked, and no provider, GPU, signing key or tensor specification was used.


## 22. Batch 49 – Locked candidate and independent rebuild confirmation

Run `46170554525`, Native iOS workflow, toolchain audit job `141057773238`, PR head `b7baeafd63bc02614d10a6f2ceada88606e25d75`, completed successfully on 2026-11-28.

### 22.1 Final candidate Python wheel lock

The second resolver run used CPython `3.12.10`, bootstrap pip `25.0.1`, CoreMLTools `9.0`, PyTorch `2.7.0`, Transformers `5.24.1`, safetensors `0.8.0` and tokenizers `0.23.3`.

- 44 compatible wheels resolved; no source distributions or platform-mismatched wheels.
- Every wheel SHA-256 matched the exact PyPI file metadata.
- Offline installation with `--no-index --require-hashes` passed.
- `pip check`: `No broken requirements found.`
- Imports for CoreMLTools, PyTorch, Transformers, safetensors, tokenizers and `LlamaConfig` passed.
- CPU tensor smoke test returned 6.
- No CoreMLTools warning about an untested PyTorch release was emitted for PyTorch 2.7.0.
- The lock SHA-256 is `65c739dadb4463d7d0c358c5e630b7c7f7161b2a174c5203860a0742a5db5acd`.

The exact 44-wheel lock is committed at `tools/model-build/llama32-coreml/requirements-macos-arm64-py312.lock`. The audit script now regenerates the dependency graph, verifies all PyPI wheel hashes, compares the result byte-for-byte with this committed lock, and fails closed on drift.

### 22.2 Python runtime fingerprint

The second independent run produced the same CPython base-runtime tree SHA-256:

`12804118f39a03ccb6056d15d10c28c4a88e2ec15a634c16dba4e2d1191bbd8b`

The audit script now enforces this exact value. It is an installed-runtime fingerprint, not a publisher-signed Python installer checksum.

### 22.3 XcodeGen reproducibility

A second independent clean build from XcodeGen source commit `8445e778451c7e44237b90281bde622d764b0084` again reported version `2.46.0` and produced the exact same executable SHA-256:

`4b1f269d7acb37dde467682b92c397d7065ccb6e7091b92154800bd28bb1e2ef`

The pinned source commit includes `Package.resolved` with ten exact Swift package revisions (AEXML, ArtifactBundleGen, JSONUtilities, PathKit, Rainbow, Spectre, SwiftCLI, Version, XcodeProj and Yams). The workflow now verifies the executable hash and fails closed on mismatch. Two independent clean builds have therefore reproduced the same XcodeGen binary bytes for this runner/Xcode image.

### 22.4 Artifact and remaining boundary

- Audit artifact ID: `15273309528`
- Artifact ZIP SHA-256: `6302facebf8b67f4df8cb348b8c24248842f8bfa46dc2b3840bc4f2f5d16f4aa`
- Candidate lock file SHA-256: `65c739dadb4463d7d0c358c5e630b7c7f7161b2a174c5203860a0742a5db5acd`

The next audit adds an import-only check for the Transformers `LlamaTokenizer` class. No tokenizer files are loaded. The current successful checks prove the package resolver, wheel integrity, offline install, package imports, CPU tensor execution and XcodeGen build identity only. They do not prove actual Llama 3.2 conversion or runtime inference.

No Llama model weights or tokenizer assets were downloaded, no model conversion was invoked, and no provider, GPU, signing key or tensor specification was used.


## 23. Batch 50 – Publisher provenance and CPython installer-origin audit

This section records an evidence-only audit. It does not change the wheel lock, download a Python installer, install a different interpreter, fetch model assets, or invoke conversion.

### 23.1 PyPI Trusted Publishing attestations – 44-wheel result

The successful toolchain audit artifact from Native iOS workflow run `46171418269`, artifact `15274484566`, contains the exact generated `requirements.lock` and `toolchain-audit.json`. The report contains 44 wheel records. Every record has `pypi_provenance: false` (0/44 with a PyPI provenance object in the JSON file metadata queried by the audit).

This means the existing audit establishes:
- each downloaded wheel's SHA-256 equals the SHA-256 in the corresponding PyPI JSON file record;
- the generated 44-entry lock exactly matches the committed lock;
- offline `--require-hashes` installation succeeds.

It does **not** establish Trusted Publisher identity or build provenance for any of the 44 wheels. No PyPI publish attestation or SLSA attestation was present in the report's per-file metadata. Therefore the PyPI publisher-provenance gate remains **open for all 44 wheels**. Absence of an attestation is not evidence that a package is malicious; it means the file origin cannot be cryptographically verified through a PyPI attestation.

PyPI's documented verification route is the Integrity API plus `pypi-attestations verify pypi --repository <expected-repository> <wheel-url>`. The verifier checks the attestation signature and the expected Trusted Publisher repository identity. The current audit does not invoke that verifier; it only records the truthiness of the PyPI JSON `provenance` field. Do not mark this gate complete based on a matching file hash alone.

The CoreMLTools 9.0 release page independently publishes the CPython 3.12 macOS ARM64 wheel digest:
`7079e8b6ff5a63f0e2c08eeeb8673e4eab8ca231d4b2eae4f7fb005e0d08a8cd`.
This matches the CoreMLTools wheel hash in the committed lock. Its GitHub release is marked as a verified GitHub-signed release. This is useful corroborating evidence for that one wheel's integrity and release origin, but it does not close PyPI Trusted Publishing verification for the complete 44-wheel graph, nor replace verification of the exact PyPI distribution through its own attestation.

### 23.2 CPython 3.12.10 ARM64 installer origin

The current CI workflow uses the pinned `actions/setup-python` action with `python-version: 3.12.10` and `architecture: arm64`. The full successful job log shows the interpreter path:
`/Users/runner/hostedtoolcache/Python/3.12.10/arm64`.
The runtime tree SHA-256 is a stable observed fingerprint in two clean runs, but it is not a publisher signature or an installer-origin proof. The job log does not identify a downloaded, authenticated python.org installer. Thus the interpreter actually used by the current audit is runner-tool-cache supplied, not demonstrated to originate from the python.org macOS installer.

Python.org does publish an official Python 3.12.10 macOS 64-bit universal2 installer (43.6 MB) and links both a Sigstore bundle (`.sigstore`) and an OpenPGP signature (`.asc`). The release's documented Sigstore identity for the Python 3.12 release manager is `thomas@python.org`, with OIDC issuer `https://accounts.google.com`. Python.org documents the macOS installer Developer ID as `Python Software Foundation (BMM5U3QVKW)`.

A future CI verification can use the official Sigstore command:
`python -m sigstore verify identity --bundle python-3.12.10-macos11.pkg.sigstore --cert-identity thomas@python.org --cert-oidc-issuer https://accounts.google.com python-3.12.10-macos11.pkg`
and independently run:
`pkgutil --check-signature python-3.12.10-macos11.pkg`
The resulting package should also be checked with macOS Gatekeeper assessment and its architecture slices inspected before use. The expected Team ID above is sourced from Python.org documentation; it must be asserted against the actual `pkgutil` output, not merely printed.

No installer or Sigstore bundle was downloaded or verified in Batch 50. The Python.org installer SHA-256 was not available as a visible SHA-256 value on the 3.12.10 release page; the page displays an MD5 checksum, which is not sufficient as the ZERO artifact pin. Do not convert the MD5 to or substitute it for SHA-256. A cryptographically verified Sigstore bundle can authenticate the installer digest, after which CI can record the locally computed SHA-256 as the pinned artifact digest.

Accordingly:
- official Python.org installer availability and expected Sigstore/Apple signer identities are documented;
- the actual CI interpreter's python.org installer provenance is **not yet verified**;
- the installed runtime fingerprint remains an integrity fingerprint only;
- no Python installer SHA-256 or publisher verification result is asserted.

### 23.3 CoreMLTools 9.0 / PyTorch 2.7.0 compatibility boundary

The CoreMLTools 9.0 upstream release notes explicitly list support for PyTorch 2.7. The previous CoreMLTools runtime warning identified PyTorch 2.7.0 as the most recent tested version and warned for 2.7.1. The selected lock therefore uses PyTorch 2.7.0, not 2.7.1.

The current CI evidence confirms:
- the exact CPython 3.12 macOS ARM64 PyTorch 2.7.0 wheel resolves and its SHA-256 matches PyPI file metadata;
- CoreMLTools 9.0, PyTorch 2.7.0, Transformers 5.24.1, safetensors 0.8.0 and tokenizers 0.23.3 install from the 44-wheel offline lock;
- package imports, `LlamaConfig` and `LlamaTokenizer` class imports, and a CPU tensor smoke test pass;
- the CoreMLTools conversion API is imported but never invoked.

This is package-level compatibility and import evidence only. It does not prove that Transformers 5.24.1's Llama graph/export path converts successfully, that CoreMLTools accepts the actual Llama model's operators, dynamic dimensions or state layout, or that the resulting ML Program is valid on iPhone. Those questions require a separately authorized conversion and real artifact metadata inspection; both remain outside this batch.

### 23.4 Batch 50 disposition

- PyPI Trusted Publisher / SLSA provenance: **OPEN**, 0/44 wheel attestations present in the audited report.
- CPython python.org installer origin for the CI interpreter: **OPEN**; official verification materials and expected identities are known, but no installer was downloaded or verified.
- CoreMLTools 9.0 + PyTorch 2.7.0 package compatibility: **PASS at import/smoke-test level only**; model conversion compatibility remains untested.
- No dependency hashes, installer hashes, keys, tensor specifications, model revisions or provenance claims were invented.
- No model/tokenizer downloads, model conversion, provider calls, GPU reservations, merge or deployment occurred.
- PR #123 remains Draft; Issue #71 was not modified.

References:
- PyPI provenance and attestation semantics: https://docs.pypi.org/using-pypi/package-security/provenance/
- PyPI attestation verification: https://docs.pypi.org/attestations/consuming-attestations/
- PyPI publish attestation: https://docs.pypi.org/attestations/publish/v1/
- CPython 3.12.10 release files: https://www.python.org/downloads/release/python-31210/
- CPython Sigstore release-manager identities: https://www.python.org/downloads/metadata/sigstore/
- Python.org macOS installer signing identity: https://www.python.org/downloads/
- CoreMLTools 9.0 release notes and wheel hashes: https://github.com/apple/coremltools/releases


## 24. Batch 51 – Authenticated CPython installer and per-wheel PyPI provenance

### 24.1 Official CPython 3.12.10 macOS installer

The native macOS ARM64 workflow downloads only the official Python.org universal2 installer and its adjacent Sigstore bundle:
- `python-3.12.10-macos11.pkg`
- `python-3.12.10-macos11.pkg.sigstore`

A separate verifier virtual environment uses a complete hash-locked dependency graph based on the upstream `sigstore-python` lock at commit `181074f4dc11b7e85ef44556e25248ef14fcb554`, with explicit verified version/hash updates for `sigstore==4.6.0`, `pypi-attestations==0.0.32`, `cryptography==50.0.2`, `certifi==2026.11.20`, `pyopenssl==26.4.0`, `packaging==26.4`, and `rfc3986==2.0.0`. The resulting full lock is committed at `tools/model-build/llama32-coreml/sigstore-verifier-requirements.lock`; it is adapted from, not byte-identical to, the upstream lock.

The audit requires all three independent checks before expanding the package:
1. Sigstore bundle verification with exact certificate identity `thomas@python.org` and OIDC issuer `https://accounts.google.com`.
2. `pkgutil --check-signature` requiring `Developer ID Installer: Python Software Foundation (BMM5U3QVKW)`.
3. Gatekeeper `spctl --assess --type install` acceptance with `Notarized Developer ID` source.

A missing or failed check aborts the job; no hash-only fallback exists.

### 24.2 Runtime fingerprint from the verified installer

After verification, `pkgutil --expand-full` extracts the installer into a temporary directory. The workflow does not execute package installation scripts or install CPython system-wide. It reconstructs the canonical temporary `Python.framework` layout, confirms both universal2 slices (`arm64` and `x86_64`), and executes the extracted CPython 3.12.10 with an isolated `PYTHONHOME`.

The exact `Python.framework` tree SHA-256 is checked before and after the toolchain smoke test. The framework remains immutable. Dependency wheels are installed into a separate temporary `site-packages` target by a separate pinned runner pip helper; imports and CPU tensor smoke execute under the extracted, verified CPython runtime. This avoids a venv `pyvenv.cfg` fallback to the runner's global framework and avoids modifying the verified framework.

### 24.3 PEP 740 PyPI Trusted Publishing verification

For every one of the 44 resolved wheels, the audit:
- confirms the downloaded wheel SHA-256 against PyPI file metadata;
- queries the exact wheel's PEP 740 Integrity API endpoint;
- for each returned attestation bundle, writes an isolated provenance file and invokes the hash-locked `pypi-attestations` CLI against the local wheel and the bundle's publisher identity;
- records verifier exit code and output; all bundles for a wheel must pass.

The pinned verifier is `pypi-attestations==0.0.32` with `sigstore==4.6.0`. Unsupported publisher kinds and failed signature/transparency/wheel-binding checks fail closed. The CLI is described upstream as experimental; its exact version and transitive dependencies are pinned and the bundle-level evidence is preserved in the workflow artifact.

Matrix statuses:
- `NO_ATTESTATION`: Integrity API returns 404 or an empty bundle list.
- `CRYPTOGRAPHICALLY_VERIFIED`: every attestation bundle for the exact local wheel passes.
- `VERIFICATION_FAILED`: any bundle fails or the publisher kind is unsupported.

The matrix keeps `repository_policy_approved=false` separately. A verified Sigstore certificate establishes the signed Trusted Publisher identity and wheel binding; it does not mean ZERO has independently approved that repository as a dependency supplier.

### 24.4 Batch 51 final verified evidence

Native workflow run `46179649828`, toolchain job `141086175700`; General CI run `46179649869`. All completed successfully.

**CPython installer**
- Package SHA-256: `8373e58da4ea146b3eb1c1f9834f19a319440b6b679b06050b1f9ee3237aa8e4`
- Sigstore: verified for `thomas@python.org` / `https://accounts.google.com`
- Apple Developer ID: verified for `BMM5U3QVKW`
- Gatekeeper: accepted, `Notarized Developer ID`
- CPython: 3.12.10, arm64 runtime; universal2 arm64+x86_64 slices
- Extracted framework SHA-256: `cb71043cddcce96fa11b962a82fcaab58c8aa22a1c3195b165219175e6491fec`

**44-wheel provenance**
- Exact committed lock SHA-256: `65c739dadb4463d7d0c358c5e630b7c7f7161b2a174c5203860a0742a5db5acd`
- 25/44: PEP 740 attestations cryptographically verified
- 19/44: no PyPI attestation; not marked as passed
- 0 verification failures among present bundles
- 0 repositories independently approved by a ZERO publisher allowlist

The no-attestation group includes the important conversion packages `coremltools==9.0`, `torch==2.7.0`, and `safetensors==0.8.0`. Their SHA-256 values match PyPI file metadata, but publisher provenance remains unverified. These gates are still open.

**Runtime compatibility**
- `pip check`: no broken requirements.
- CoreMLTools 9.0, PyTorch 2.7.0, Transformers 5.24.1, safetensors 0.8.0, tokenizers 0.23.3 imported.
- `LlamaConfig` and `LlamaTokenizer` imports passed; CPU tensor smoke returned 6.
- XcodeGen 2.46.0 clean-build binary SHA-256: `4b1f269d7acb37dde467682b92c397d7065ccb6e7091b92154800bd28bb1e2ef`.

No model/tokenizer assets were downloaded, no Core ML conversion or prediction was invoked, and no provider/GPU inference was invoked. Production approval remains false. CI smoke tests are not a physical iPhone model-inference test and are not a production deployment.


## 25. Batch 52 – ZERO Supplier Policy and individual publisher assessment

The full policy and 25-entry evidence matrix are maintained in `docs/security/ZERO_PYPI_SUPPLIER_POLICY_BATCH52.md`.

The policy separates (1) exact-wheel PEP 740 cryptographic verification, (2) publisher/workflow identity, (3) canonical upstream ownership, (4) release workflow semantics, (5) workflow/action integrity and branch protection, (6) source-to-wheel build provenance, and (7) an explicit ZERO allowlist decision. A valid PyPI Publish v1 attestation proves the exact uploaded file was published by the signed Trusted Publisher identity; it does not, alone, prove the complete build process or approve that repository as a ZERO supplier.

Batch 52 re-opened CI artifact `15277152267` and independently inspected the 25 bundle statements/certificates and the workflow files at the attested tag or branch refs. Results:
- 25/25 exact wheel attestations remained cryptographically valid.
- 21 publisher identities used release/version tags; four used branch refs (`huggingface/xet-core`, `huggingface/huggingface_hub`, `numpy/numpy-release`, `pypa/packaging`).
- 23 workflows contained the PyPA publishing action. The `pydantic/httpx2` workflow (for `httpcore2` and `httpx2`) uses `uv publish --trusted-publishing always` plus `astral-sh/attest-action@v0.0.7`; it remains conditional pending immutable action/source review. `tqdm` uses third-party `casperdcl/deploy-pypi@v3` and remains conditional pending action review.
- `transformers` workflow had a TestPyPI-labelled step with no explicit TestPyPI repository URL; the mismatch is recorded for exact-run review.
- 0/25 suppliers are ZERO-approved. This is a deliberate fail-closed result, not a cryptographic failure.

Alternative evidence for the three critical wheels:
- `coremltools==9.0`: official Apple GitHub release v9.0 has a verified signed release commit and its macOS ARM64 CPython 3.12 asset digest matches the locked wheel SHA-256. This corroborates the exact digest but is not a signature/attestation over the wheel bytes.
- `torch==2.7.0`: official PyTorch v2.7.0 release tag is GitHub-verified signed and official installation docs identify the macOS package version; no exact locked wheel digest is bound to the signed tag. Wheel provenance remains open.
- `safetensors==0.8.0`: official source tag is signed and release documentation describes provenance generation, but PyPI marks the exact macOS ARM64 wheel used by ZERO as Without provenance. Attestations for other platform wheels do not transfer to this wheel.

None of these alternative signals is promoted to PyPI cryptographic provenance or ZERO approval. The three critical package gates remain open. No model assets or tokenizer were downloaded; no conversion, inference, provider or GPU operation occurred. Production approval remains false; PR #123 remains Draft/unmerged and Issue #71 untouched.
