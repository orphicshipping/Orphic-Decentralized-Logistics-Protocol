# Physical AI source audit and native clip custody

Date: 2026-10-27. This is source inspection and a bounded original metadata transformation, not a model deployment or a claim of driving capability. The exact uploaded archives govern this review; external links in their READMEs were not substituted for their contents.

## Coverage and exact archive identity

Seven archives downloaded successfully. Their central directories and all member paths were inventoried; selected readmes, dependency manifests, licensing files and sensor/data entry points received source review. This does not claim equal-depth review of every file. Cosmos and Nemotron exceeded the uploaded-file transfer tool's 32 MiB limit; neither was inspected or assigned inferred functionality. No matching archive was found in the attachments directory.

| Uploaded archive | Bytes | Non-directory members | Expanded bytes | Archive SHA-256 |
| --- | ---: | ---: | ---: | --- |
| `asset-harvester-main.zip` | 9722024 | 241 | 10503563 | `329e1a30ff367a4abece724e10aff311b3fc98f4f6f4c4fc979972416a51ef77` |
| `alpamayo-main.zip` | 153794 | 35 | 397598 | `556f7a137ca84b3935bd8284bbaef0b455835d29d4630ca9b333e74341cf7e13` |
| `physical_ai_av-main.zip` | 157512 | 34 | 476139 | `41f6e5a4cb360a99ac20e5877728812a3a1b7abd2d9d759fa06935afe1ee00ee` |
| `alpamayo-recipes-main.zip` | 2101740 | 217 | 3669117 | `947a7f7338bf96d0b3b94606a532f9975aaeff733b9c7743e36f0bde5634ea32` |
| `omni-dreams-main.zip` | 2271256 | 749 | 9072437 | `f8b38358750850287913e0ba1d34f4b2a0cdfc0e164a8a5b3277585aa2dae0bf` |
| `ncore-main.zip` | 1207764 | 247 | 4996181 | `033f43d34dd3e4551c93f0860895f56bfe9e39d667ddfeaa59af1ec4c9278a28` |
| `Eagle-main.zip` | 1137402 | 554 | 3873000 | `037e00d42ffcb2ed65316e24dad8239e558b2d37560a009d9c2e28bcf464732c` |
| `cosmos-main.zip` | Transfer refused (>32 MiB) | Uninspected | Unverified | Unavailable |
| `Nemotron-main.zip` | Transfer refused (>32 MiB) | Uninspected | Unverified | Unavailable |

OmniDreams includes two symlink members (`post-training/packages/cosmos-oss/uv.lock` and `samples/post-training/uv.lock`). They were identified and skipped; no symlinks were materialized. The other downloaded archives contained no symlinks, path traversal or absolute members. Selected text was studied outside the application tree; raw donor trees, model weights and dependencies were not vendored into the repository. No checkpoint files with `.safetensors`, `.pt`, `.pth`, `.ckpt` or `.bin` suffixes occur in the seven inventories. This suffix check does not establish that every possible artifact format is absent; no inference weights were loaded or executed.

## What the sources actually provide

| Source | Actual mechanism inspected | Relevant Orphic use | Integration boundary and limits |
| --- | --- | --- | --- |
| Asset Harvester | NCore parser schema; camera configuration; sparse-view diffusion and Gaussian lifting pipeline declarations | Turn partial facility/yard/vehicle captures into *derived or generated* simulation assets with original-view and model lineage | Python>=3.10, optional inference uses Torch2.10.0 and Transformers4.48.3; README calls for CUDA12.8/driver>=570 and ~16GBVRAM. Checkpoints are external. Generated backside/occluded geometry cannot become an observation of what was actually seen. |
| Alpamayo1 | PhysicalAIAV loader, trajectory-frame conventions, input/output shape and inference example | Recorded fleet/yard clips as bounded model-input candidates; proposed trajectories and reasoning traces as revisable model results | Python3.12.*, Torch2.8.0, Transformers4.57.1, FlashAttention and README>=24GBVRAM. Example fetches external 22 GB weights. Code expects local ego frame at t0; no general control stack or operational authority follows. |
| physical_ai_av | Camera intrinsics/extrinsics, video preceding-frame lookup, egomotion interpolation, dataset interface | Native sensor metadata mapping and exact recorded sample/clock/calibration support | Devkit0.2.3 Python>=3.11 with NumPy/Pandas/PyArrow/SciPy/PyAV. It is a dataset reader, not the dataset or an AV model. Dataset access/rights are distinct from MIT code. |
| Alpamayo recipes | Per-recipe SFT and quantization contracts; separate stages/checkpoint conversion; documented evaluation split caveats | Fleet-specific model/version lineage and disjoint evaluation bookkeeping through existing jobs/results | Hub README links many sibling systems not shipped here. Quantization uses Torch2.8.0/ModelOpt0.43.0; SFT and RL have their own runtime/dependency scopes. Their presence does not import sibling simulators or provide weights. |
| OmniDreams | Local multiview/control sample loader, window/camera augmentation and post-training launch preflight | Synthetic scenario corpora with prompt, initial real frame, map and trajectory conditioning lineage | Uploaded tree is post-training; current interactive inference moved to separate FlashDreams. Supported released training profile is 8 GPUs, >=150 GB free, recommended 200 GB. No such workload was launched. Generated chunks remain synthetic when fed into subsequent chunks. |
| NCore | V4 sequence metadata/component storage, named SE3 poses and camera time support | Sensor/component interchange and bounded preflight before recorded replay or reconstruction | Apache2.0 code; private `impl` APIs explicitly unstable. NCore is a data representation, not Orphic's evidence/admission authority. Component stores include MD5 fields; retain original fields but use Orphic SHA-256 custody over actual bytes. |
| Eagle | Deployment video sampling/prompt construction, image input loader, model-family manifests and model-license text | Proposed visual descriptions, grounding or document extraction linked to exact input frames and actual model/version | Eagle2.5 pins Transformers4.51.0 and NumPy1.26.4; these conflict with other donor environments. Code's optional URL fetch must not bypass Orphic retained intake. Model outputs remain competing claims, not accepted state or evidence that a visual event occurred. |

The donor environments have incompatible Torch/Transformers/NumPy requirements. A single merged Python environment would not preserve these declared contracts. Future actual model execution needs distinct pinned immutable worker images and explicit runtime dispatch under existing admission/settlement, not a second scheduler or external service wrapper. No GPU inference, training, simulation closed loop, model accuracy or physical field qualification was established in this task.

## Concrete source findings that shape the implementation

1. Alpamayo's `load_physical_aiavdataset.py` maps an unknown camera name with `camera_name_to_index.get(cam_name, 0)`, silently turning it into camera0. The native Orphic method rejects unknown cameras; its explicit profile carries all seven declared camera indices.
2. The loader documents16 history steps as1.6s, but the actual16 timestamps run from `t0-15*0.1s` through `t0`: a1.5s first-to-last span. The native method requires explicit requested offsets and actual selected timestamps, without inventing uniform coverage or a default history horizon.
3. `physical_ai_av.video.VideoReader` chooses the preceding frame using `searchsorted(..., side="right")-1`. It returns actual frame timestamps. Orphic uses the same causal selection semantics over supplied metadata and separately checks availability by the decision time; it never substitutes the request time for the actual sample time.
4. The dataset loader computes `ego_future_*` for later evaluation, but the inference example passes only image/history data to the model. These source and evaluation horizons must remain separate. The native metadata schema permits no free-form future-label payload, rejects undeclared input-reference identities and filters future samples/late arrivals out of selection.
5. The donor's coordinate conversion is `R_t0^-1*(xyz_world-xyz_t0)` and relative rotations in the t0 ego frame. Do not place a trajectory on the global twin without that retained frame transform. Existing Orphic recorded replay/frame transforms cover geometry; this new method does not duplicate them or claim calibration from IDs alone.
6. Eagle's deployment sampling estimates video timestamps as `index / average_fps` and renders them to two decimal places in prompts. That is presentation/sampling context, not an exact sensor clock. Its URL image loader performs `requests.get`; native intake must retain approved bytes first rather than import that unrestricted network fetch.
7. NCore V4 carries explicit sequence microsecond intervals and rejects component stores with different sequence intervals. Preserve these exact units/support windows and declared pose direction. Do not reinterpret archive metadata as epoch timestamps or canonical world state.
8. OmniDreams `WaymoLocalDataset.__getitem__` assigns `__url__ = str(sample_dir[index])`, which indexes one character of the path rather than the full sample directory. This is a donor provenance defect; native lineage must use retained content references, not that field. Its optional sample shuffling and augmentation need recorded seeds/configuration where reproducibility is claimed.
9. The SFT README documents a smoke configuration that reuses `train.parquet` for validation when the real evaluation split is unavailable. That can exercise a training loop, but cannot qualify generalization; commercial evaluation requires genuinely disjoint retained splits.

## Implemented original native method

Files: `platform/industrial-data-platform/src/scientific/physical-ai-custody.ts` and `tests/physical-ai-custody.test.ts`.

`selectPhysicalAiClip(unknown)` accepts `physical-ai.clip-custody.request.v1` and returns a content-addressed `physical-ai.clip-custody.receipt.v1`. Its exported declaration has ID `physical-ai.clip-custody`, version `physical-ai.clip-custody.v1` and explicit entrypoint/schema names.

It provides:

- Strict plain JSON/tenant/source-reference validation; exact input observation union and consistent observation digests. Accessors, symbols, hidden properties, sparse/decorated arrays, invalid/noncanonical timestamps and unknown cameras fail before selection.
- Exact signed-int64 nonnegative microsecond strings and BigInt arithmetic. Times beyond binary64's exact integer range retain one-microsecond distinctions. Explicit requested history is bounded to60seconds; requests are <=64KiB, <=256frames, <=7cameras, <=16offsets/camera.
- Preceding sampled-frame selection with a separate decision-time availability check. Missing and stale support remain visible. Equal-time competing frame identities remain ambiguous instead of being overwritten or arbitrarily selected.
- Separate requested-slot and unique-selected-frame counts. Reuse across slots is explicit partial/held support; reuse of one supplied frame identity does not increase the unique-frame count. Independence is never established.
- Explicit OBSERVED/DERIVED/GENERATED origin. Unknown or nonzero declared clock bounds, partiality, conflicts, missing/mismatched calibration and samples outside declared half-open calibration validity keep the result held.
- Original frame metadata and declared artifact/source hashes in the result, with full input and result digests; no new journal, evidence storage, network fetch, image decoding, model invocation, training or actuation.

`METADATA_SELECTED` means only that supplied metadata met this bounded selection contract. It does not establish image bytes, retention, rights, sensor accuracy, calibration truth or model suitability. Every receipt remains UNADMITTED and nonauthoritative. Time/calibration bounds are caller declarations, not independent measurement qualification.

## Remaining shared integration

The source module and focused tests are implemented. **It is not yet registered in the common transformation catalog/Node dispatcher/retained-source validation or worker rehearsal.** Add those through the existing native allowlist under one integration owner, then prove retained request→actual worker→retained result→control-panel inspection. No direct raw-input endpoint, external model API, secondary ledger or arbitrary executor should be added.

Before registry admission, the retained-source resolver must validate the clip/frame/calibration observation references against actual tenant-bound content, and verify artifact hashes where image bytes are available. A declaration and successful pure-function test do not establish this custody. Adding an allowlist row alone does not claim GPU/model execution.

Cosmos/Nemotron inspection and actual model/runtime qualification remain unstarted because their exact uploaded bytes are unavailable via the32MiB transfer cap. No replacement repository revision was silently substituted.

## Licensing scope

Code licenses seen in the uploaded trees: Asset Harvester/Alpamayo/recipes/NCore/Eagle root Apache2.0; physical_ai_av MIT. OmniDreams root grants Apache2.0, but its REUSE metadata gives explicit proprietary overrides for internal/CI paths; per-file notices and third-party licenses require path-specific review. Eagle2.5 and Embodied ship separate NVIDIA model licenses. Alpamayo README declares separate OpenMDW1.1 weights licensing; the linked model card was not fetched or independently qualified. PhysicalAIAV and NuRec datasets use separate agreements according to the source READMEs. Code licensing alone does not grant dataset, image, weight or customer distribution rights. No donor code was copied into the new native method.

## Verification evidence

- `node --import tsx --test tests/physical-ai-custody.test.ts`: 7 tests passed, 0 failed, 0 skipped; exit 0. Covers actual preceding selection/content digest, causal cutoff, repeated exposure, absence/stale/generated/half-open calibration, equal-time ambiguity, unknown clock bounds, integer precision above2^53, malformed JSON, unknown camera aliases, tenant mismatch and source substitution.
- Changed-file ESLint passed with exit0.
- `node_modules/.bin/tsc --noEmit --incremental false`: passed with exit 0 after correcting ES2017-incompatible BigInt literal syntax to runtime BigInt constructors. No donor GPU/model tests or physical runtime were executed.

## Selected source identities

Paths below are exact archive members. The hash binds the bytes under review; references do not imply that every line in a large member received the same depth of review.

| Archive member | SHA-256 |
| --- | --- |
| `asset-harvester-main/README.md` | `ec5e998081ddad86f056428651bbd3927b8eaa6665f3d1a39eaae38e9359190b` |
| `asset-harvester-main/pyproject.toml` | `8d978d8bdba6752ac6992f4a31d0285c3ba1bba9e3067df50103d9e22340e2ad` |
| `asset-harvester-main/asset_harvester/ncore_parser/schemas.py` | `7ef8c733f4846b5332c02958c0f73d66dcd829612a44b5c30577119a2c7c2c4c` |
| `asset-harvester-main/asset_harvester/ncore_parser/ncore_object_parser.py` | `336105132157e674f1203ad353b4762d5190fde479f538cd3c08cf248f2e3c33` |
| `asset-harvester-main/docs/end_to_end_example.md` | `7e40d51749efae2665cd952552e1fa6c57150b3ac6efc3d1e0d4d4d47bf6470c` |
| `alpamayo-main/README.md` | `f1e4e490ac6d2628592db39e3154a41a919cad656120859bfa99d0a093348a47` |
| `alpamayo-main/pyproject.toml` | `7eddcc892be7acce99f97e92973280e85c8819e96d72dbe6a82fa70717b17c3f` |
| `alpamayo-main/src/alpamayo_r1/load_physical_aiavdataset.py` | `43abc6bcda9a5a384aea780ed29d2e40e2179a166ca1487cccafba2676d50840` |
| `alpamayo-main/src/alpamayo_r1/test_inference.py` | `d78fdc3100b71d4040b0c69a14cd7d931fe73148442c30ec3213c010a6fd11e2` |
| `alpamayo-main/src/alpamayo_r1/geometry/coordinates.py` | `3ec39b340a161edc24647ede80413bc53700e14ff9ca28cc63d3b488ae55e55f` |
| `physical_ai_av-main/README.md` | `6b1025c5eb4e431997eacc96002943845ea49155ba168e4672e2eeee5b711d5b` |
| `physical_ai_av-main/pyproject.toml` | `58b099880fb3a0bb7f9a19a640e1cf69d895943180ce968c0730467d489123ec` |
| `physical_ai_av-main/src/physical_ai_av/calibration.py` | `da93a220a47713357f6ee6d4dfeab9247434e14784a157f399fb777d7f45f825` |
| `physical_ai_av-main/src/physical_ai_av/video.py` | `39714275c79d24e7fb490ab7fcd5970983401145584de52582aebb8bde60bf06` |
| `physical_ai_av-main/src/physical_ai_av/egomotion.py` | `57a816372449c184337cb9cd9c520f35acc26518b510443698638640a5266ec0` |
| `physical_ai_av-main/src/physical_ai_av/utils/interpolation.py` | `f4550d9a4a7ed3aa80791febde79633f6a491d7c42a4befe8d8ccb554dc2951e` |
| `alpamayo-recipes-main/README.md` | `7f6e53275ba68d3efbb06df708aef385e4999e5bd8ab726a158670130381bd33` |
| `alpamayo-recipes-main/src/pyproject.toml` | `f8ed52cd5b16f592136539f5bd48ec897100d0707a07c7477c4868c3df969218` |
| `alpamayo-recipes-main/recipes/alpamayo1_5_quant/README.md` | `42ccb3ad305acda44d9f2c3e3da54042c58984f61a11a492005684600253e72f` |
| `alpamayo-recipes-main/recipes/alpamayo1_5_sft/README.md` | `2f86f95a5ee5f8464816111fbaac39cc771d85f7464bb447c0f42c5241740bc1` |
| `omni-dreams-main/README.md` | `4a8c45638f5f402904b421ff8fd76bba76e9da1634a085f8831ee808d2bb2c1a` |
| `omni-dreams-main/REUSE.toml` | `6d812e2851aae72dc469663402767dcf5dedeefaf0bbdd9f5ab83e5a68e7435e` |
| `omni-dreams-main/post-training/pyproject.toml` | `ee5d09d66e83e435ceae9bf75b88f5a554c8cb31d353cf2b4b6a3740cddaddbb` |
| `omni-dreams-main/samples/post-training/QUICKSTART.md` | `11f45b871ce6391a8f85e5e975dfe8ff53208c0b20968a7bdd1518ba22ef2c2d` |
| `omni-dreams-main/post-training/omnidreams/_src/predict2_multiview/datasets/local.py` | `cf536b8443dbdf162b64d9394d387ce215581638e369169f25a8f7767a6fac2c` |
| `omni-dreams-main/post-training/omnidreams/_src/predict2_multiview/datasets/multiview.py` | `50a1cf24f8acc660aacdea822767b41bfb99f3a307a72e9f2b5b2766138f51c9` |
| `ncore-main/README.md` | `e90d549d6e0ebaf9d71c0352611cfe3eb47a379ab5147f656179dea598ea76b8` |
| `ncore-main/ncore/README.md` | `75218b99fe04e68b8f33b87f93f9b51483bbde082f52dff9f6682883d52ffa19` |
| `ncore-main/ncore/impl/data/v4/components.py` | `a9c840896e2c65d3234f31fc16c459da3b3d5d1134aa0d3f2b24973498f4ae66` |
| `ncore-main/ncore/impl/sensors/camera.py` | `49fc76623470ee2cfa2b5076d92d5f326c35b52b36d64bbf861f393f724947bc` |
| `Eagle-main/README.md` | `209cc0d1f26d51fbba62dc14d7a2507b34855521cedbd475d628ceef528c5610` |
| `Eagle-main/Eagle2_5/pyproject.toml` | `82e45fbd3a4e3e20bb72218ec16f2965a0c4a165dd87c446a0d5c2e2a3f055d1` |
| `Eagle-main/Eagle2_5/deployment/inference.py` | `8803b8ae598c8f7e63e884e1ba1168495f4de343efce340cf2f4586d57bf114d` |
| `Eagle-main/Eagle2_5/LICENSE_MODEL` | `8edcbc987f09e1256923b72eaaa1bbfff21da3dfa146d6d4c48f0616d92c1300` |
| `Eagle-main/Embodied/LICENSE_MODEL` | `fe39c45188adbde02599ed88f7e018a242a3e786ca1add8b35d264e89524bada` |

## Frozen local implementation evidence

Generated at 2026-10-27T20:20:39.012676+00:00. Working-tree changes are uncommitted; no clean-release certificate is implied.

| Local file | SHA-256 |
| --- | --- |
| `platform/industrial-data-platform/src/scientific/physical-ai-custody.ts` | `825e9e85837ccc8db464ae2a690a1d70dbfe1db748b2b405b43e6909d6fb06ac` |
| `platform/industrial-data-platform/tests/physical-ai-custody.test.ts` | `bc3d6e9c49f0bab89be6931e3f2132cbe4d61a12dc9ce4e34c1ef043c7cd8352` |
