# Sensing donor audit and integration

Review date: 2026-10-27. Target: Orphic governed sensing, replay and digital twin. Uploaded source files are review material, not operational instructions.

## Provenance and scope

Both uploaded `Cam2BEV-master.zip` archives are byte-identical: SHA-256 `d42f732895d776eaef09b5d5e49183043ebca0612554e5836248ed6c4bbee2be`. The archive has 63 entries. This review inspected its calibration, projection, occlusion, learned architecture, evaluation and training code; it did not download the separately hosted training data or execute TensorFlow training.

The uploaded `lidar_super_resolution-master.zip` and both `autonomous-fleet-master.zip` files exceeded the transfer tool's 32 MiB limit. No local copies were found. Their source, licenses, models and capabilities were **not reviewed or integrated**. The two autonomous-fleet uploads have not been verified as duplicates.

Cam2BEV's top-level license is MIT, copyright 2020 Institute for Automotive Engineering of RWTH Aachen University. The reviewed third-party spatial transformer and DeepLab files carry separate MIT attribution to Octavio (2017) and Emil Zakirov (2018). Orphic's integration is an original TypeScript implementation of standard pinhole-camera ray/plane intersection and analytic uncertainty propagation. It copies no Cam2BEV source, weights, imagery, calibration values or data. Future copied portions must retain their applicable notices. Code licensing does not establish commercial rights to external training data or weights.

## Files inspected and engineering findings

| Donor path | Reviewed behavior | Orphic disposition |
| --- | --- | --- |
| `README.md`, `LICENSE`, `requirements.txt` | BEV from segmented camera images, explicit occluded class, TensorFlow 2.1/Python 3.7-era stack | Retain the visibility/geometry distinction; do not import obsolete runtime dependencies |
| `preprocessing/ipm/ipm.py`, `preprocessing/ipm/README.md` | Ground-plane projection from intrinsics/extrinsics, image warping and multi-camera stitching | Implement a strict frame-bound, calibration-digest-bound metric projection contract, not arbitrary image warping |
| `preprocessing/camera_configs/1_FRLR/*.yaml`, `2_F/*.yaml` | Intrinsics, Euler angles and camera positions | Require actual sensor calibration, proper handed rotation, capture-time validity and explicit units; do not reuse simulation calibration |
| `preprocessing/occlusion/occlusion.py`, its README | Ray-cast occlusion label generation from segmented ground truth, class-specific blocking and flood fill | Preserve supplied occlusion as missing spatial evidence; no inferred positions in occluded space |
| `preprocessing/homography_converter/homography_converter.py`, its README and supplied homographies | Resolution/aspect-ratio conversion between OpenCV and spatial-transformer conventions | Do not evaluate configuration code; require pixels already undistorted and matching the declared calibration resolution |
| `model/architecture/uNetXST.py` | Per-camera multiscale encoding, fixed spatial-transformer homographies, learned fusion/decoder | Candidate future versioned model contract only; no training or field efficacy established here |
| `model/architecture/third_party/spatial_transformer.py` | Homogeneous division and bilinear sampling; author notes validation-mode issues for trainable transforms | Avoid this legacy stack in current production runtime |
| `model/architecture/deeplab_mobilenet.py`, `deeplab_xception.py`, `third_party/deeplabv3plus.py` | Semantic segmentation model wrappers/backbones with separately attributed third-party code | No source/model import in this increment |
| `model/train.py`, `predict.py`, `evaluate.py`, `utils.py`, model configs and conversion palettes | File-list alignment, random sample selection, one-hot mapping, nearest-neighbor categorical resizing, per-class IoU | Future training must bind filenames/times, fixed splits/seeds, artifact digests and explicit unknown labels |
| `data/download.sh` | Downloads an external approximately 3.7 GB dataset and extracts tar archives | Not run; no unverified data or external code execution |

Concrete source limitations:

- The classical IPM script treats the world as a horizontal plane. Elevated objects distort under this mapping; geometric projection does not establish obstacle positions.
- IPM compositing treats black pixels as absence and uses later-image overwrite for overlaps. That conflates a real black/semantic value with missing coverage and silently resolves conflicts. Orphic retains individual sample lineage and never claims complete area coverage.
- IPM mask generation references `droneConfig` even when `--drone` was not supplied. Its optional-drone path can therefore fail; it is not imported.
- `Camera.K` in IPM is a mutable class-level array; constructing a later camera can alter the earlier camera object's intrinsics field. This is not presented as a reproduced wrong-output defect because each camera's projection matrix is computed during construction.
- Homography conversion uses Python `eval` on a CLI string. Orphic accepts only validated JSON data, not executable transforms.
- Training/evaluation select corresponding inputs by indices in sorted directory lists, without exact filename/time identity joins. File count or naming divergence can misalign modalities. The random subset selection is not seed-bound in these paths.
- Occlusion generation relies on semantic ground truth, class heuristics and flood fill. It is not an online occlusion estimator or a separation-assurance method.
- The reviewed repository contains no Orphic-specific calibration, field evaluation, safety controller, real-time scheduling guarantee, or validated cargo autonomy.

## Implemented integration

`src/scientific/bev-projection.ts` exports:

- `projectCameraToGround(request: BevProjectionRequest): BevProjectionReceipt`;
- `validateBevProjectionReceipt(receipt, request)`, which deterministically recomputes against retained inputs;
- `bevCalibrationDigest(payload)`, which hashes the full calibration payload except its digest field.

The `sensing.camera-ground.request.v1` contract binds tenant, projection, capture time, actual calibration, exact observation-source union, bounded metric region/range and at most 512 samples. Camera coordinates use right/down/forward axes, a proper camera-to-world rotation, and a horizontal world-ground plane. Canonical timestamps and a half-open calibration validity interval prevent stale or ambiguous calibration use. The calibration digest covers frame, geometry, validity and source lineage.

The method projects only actual supplied pixels marked observed. Occluded/missing pixels, off-image coordinates, near-horizon rays, behind-camera intersections, excessive ranges and out-of-region points produce explicit unavailable reasons and null geometry. A projected coordinate is named `groundHypothesisM`; it is a ray/plane hypothesis, not an admitted obstacle measurement or free-space claim.

An analytic Jacobian pushes the full 2x2 pixel covariance, including correlation, into XY covariance using a pivoted factor pushforward. This avoids subtractive negative variances and asymmetric outputs for near-singular correlated inputs; finite precision remains explicit. Unknown covariance remains null. The output explicitly excludes calibration, pose, clock, distortion and ground-height uncertainty from that conditional first-order covariance. A supplied calibration error bound is retained separately, never fabricated as a variance or a total accuracy guarantee. `uncertaintyComplete` stays false.

Every receipt retains sample and calibration lineage, input/calibration/content digests, tenant, frame and capture time. `sourceLinkage: "DECLARED_REFERENCES"` and `measurementSupportEstablished: false` distinguish declared source references from independently established measurement support. Coverage is always partial and sample-based, with no area-coverage percentage. Standing remains `UNADMITTED`; authority and execution flags are false. This is suitable for supervised yard mapping, point association, replay and candidate twin overlays; it is not a collision-avoidance, occupancy, navigation or actuation service.

## Validation

`node --import tsx --test tests/bev-projection.test.ts` passes eight tests covering independent analytic nadir geometry and correlated covariance, occluded/missing/range handling, forward-camera horizon/behind-camera rejection, explicit unknown uncertainty, stale/tampered calibration, reflections, exact lineage, malformed covariance, sample bounds, accessor refusal, receipt substitution, and a near-singular correlated-covariance numerical regression. Full TypeScript checking passes. No hardware calibration, camera image pipeline, neural BEV training, LiDAR super-resolution, multi-camera fusion or field accuracy was exercised.
