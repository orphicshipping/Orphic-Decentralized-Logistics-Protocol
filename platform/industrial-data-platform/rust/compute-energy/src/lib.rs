//! Native batched spatial/inertial execution with explicit backend and energy scope.
//! Reuses Notations commitments. Computation never admits observations or controls assets.
use execution_commitment::commit;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

mod cuda;
mod energy;

pub const REVISION: &str = "b40abcc2160de5c91d98dd6eeb2ffd0615426fa1";
pub const MAX_REQUEST_BYTES: usize = 8 * 1024 * 1024;
pub type Sample = [f64; 9]; // position m, velocity m/s, acceleration m/s², same frame
pub type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Source {
    pub observation_id: String,
    pub digest: String,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Backend {
    Cpu,
    Cuda,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Limits {
    pub max_samples: usize,
    pub max_stages: usize,
    pub max_device_bytes: usize,
    pub max_sample_stages: usize,
    pub max_elapsed_ms: u64,
    pub max_device_energy_millijoules: Option<u64>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case", deny_unknown_fields)]
pub enum Stage {
    #[serde(rename_all = "camelCase")]
    Affine3 {
        from_frame: String,
        to_frame: String,
        linear: [[f64; 3]; 3],
        translation: [f64; 3],
    },
    #[serde(rename_all = "camelCase")]
    InertialStep3 {
        frame: String,
        dt_seconds: f64,
        bias: [f64; 3],
        gravity: [f64; 3],
    },
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub contract: String,
    pub tenant_id: String,
    pub request_id: String,
    pub input_frame: String,
    pub output_frame: String,
    pub units: String,
    pub sources: Vec<Source>,
    pub backend: Backend,
    pub device_index: u32,
    pub limits: Limits,
    pub stages: Vec<Stage>,
    pub samples: Vec<Sample>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub kind: Backend,
    pub index: Option<u32>,
    pub name: String,
    pub pci_bus_id: Option<String>,
    pub driver_version: Option<i32>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Telemetry {
    pub elapsed_micros: u64,
    pub device_energy_millijoules: Option<u64>,
    pub energy_scope: &'static str,
    pub energy_exclusive: bool,
    pub energy_budget_enforcement: &'static str,
    pub host_to_device_bytes: usize,
    pub device_to_host_bytes: usize,
    pub kernel_launches: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Receipt {
    pub contract: &'static str,
    pub tenant_id: String,
    pub request_id: String,
    pub sources: Vec<Source>,
    pub input_frame: String,
    pub output_frame: String,
    pub units: String,
    pub program_digest: String,
    pub request_digest: String,
    pub input_digest: String,
    pub output_digest: String,
    pub occurrence_id: String,
    pub vendor_revision: &'static str,
    pub device: Device,
    pub telemetry: Telemetry,
    pub samples: Vec<Sample>,
    pub standing: &'static str,
    pub execution_authorized: bool,
}

pub fn program_digest() -> String {
    commit(
        "orphic.compute-energy.program.v1",
        &[
            include_bytes!("lib.rs"),
            include_bytes!("main.rs"),
            include_bytes!("cuda.rs"),
            include_bytes!("energy.rs"),
            include_bytes!("kernels.ptx"),
            include_bytes!("../Cargo.toml"),
            include_bytes!("../Cargo.lock"),
            include_bytes!("../rust-toolchain.toml"),
            include_bytes!("../vendor/notations/execution-commitment/Cargo.toml"),
            include_bytes!("../vendor/notations/execution-commitment/src/lib.rs"),
            include_bytes!("../vendor/notations/execution-commitment/src/sha256.rs"),
            include_bytes!("../vendor/notations/execution-serialization/Cargo.toml"),
            include_bytes!("../vendor/notations/execution-serialization/src/lib.rs"),
        ],
    )
    .to_hex()
}

pub fn sample_digest(samples: &[Sample]) -> String {
    let bytes: Vec<u8> = samples
        .iter()
        .flatten()
        // JSON custody treats -0 and +0 as one numerical value. No nonzero
        // value, including subnormals, is rounded or thresholded here.
        .flat_map(|v| (if *v == 0.0 { 0.0_f64 } else { *v }).to_le_bytes())
        .collect();
    commit("orphic.compute-energy.samples.v1", &[&bytes]).to_hex()
}

/// Direct Rust entrypoint: owned SI batches, without a subprocess or JSON parse.
pub fn execute(request: Request) -> Result<Receipt> {
    validate(&request)?;
    let bytes =
        serde_json::to_vec(&request).map_err(|e| format!("request encoding failed: {e}"))?;
    if bytes.len() > MAX_REQUEST_BYTES {
        return Err("request exceeds 8 MiB".into());
    }
    execute_validated(request, &bytes)
}

pub fn execute_json(bytes: &[u8]) -> Result<Receipt> {
    if bytes.len() > MAX_REQUEST_BYTES {
        return Err("request exceeds 8 MiB".into());
    }
    let request: Request =
        serde_json::from_slice(bytes).map_err(|e| format!("invalid compute request: {e}"))?;
    validate(&request)?;
    execute_validated(request, bytes)
}

fn execute_validated(request: Request, bytes: &[u8]) -> Result<Receipt> {
    let program = program_digest();
    let request_digest = commit(
        "orphic.compute-energy.request.v1",
        &[program.as_bytes(), bytes],
    )
    .to_hex();
    let input_digest = sample_digest(&request.samples);
    let started = Instant::now();
    let (mut samples, device, mut telemetry) = match request.backend {
        Backend::Cpu => {
            if request.limits.max_device_energy_millijoules.is_some() {
                return Err("CPU device energy is unavailable; a measured energy ceiling cannot be enforced".into());
            }
            let mut samples = request.samples.clone();
            for stage in &request.stages {
                apply_cpu(&mut samples, stage);
                check_deadline(started, &request.limits)?;
            }
            (
                samples,
                Device {
                    kind: Backend::Cpu,
                    index: None,
                    name: std::env::consts::ARCH.into(),
                    pci_bus_id: None,
                    driver_version: None,
                },
                Telemetry {
                    elapsed_micros: 0,
                    device_energy_millijoules: None,
                    energy_scope: "unavailable",
                    energy_exclusive: false,
                    energy_budget_enforcement: "unavailable",
                    host_to_device_bytes: 0,
                    device_to_host_bytes: 0,
                    kernel_launches: 0,
                },
            )
        }
        Backend::Cuda => cuda::execute(&request, started)?,
    };
    if samples.iter().flatten().any(|v| !v.is_finite()) {
        return Err("non-finite numerical result".into());
    }
    // Normalize only the sign of exact final zeros before both commitment and
    // serialization. Intermediate arithmetic retains its ordinary IEEE values.
    for value in samples.iter_mut().flatten() {
        if *value == 0.0 {
            *value = 0.0;
        }
    }
    check_deadline(started, &request.limits)?;
    telemetry.elapsed_micros = started.elapsed().as_micros().min(u64::MAX as u128) as u64;
    static OCCURRENCE: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "clock before epoch")?
        .as_nanos();
    Ok(Receipt {
        contract: "orphic.compute-energy.receipt.v1",
        tenant_id: request.tenant_id,
        request_id: request.request_id,
        sources: request.sources,
        input_frame: request.input_frame,
        output_frame: request.output_frame,
        units: request.units,
        program_digest: program,
        request_digest,
        input_digest,
        output_digest: sample_digest(&samples),
        occurrence_id: format!(
            "{nanos}-{}-{}",
            std::process::id(),
            OCCURRENCE.fetch_add(1, Ordering::Relaxed)
        ),
        vendor_revision: REVISION,
        device,
        telemetry,
        samples,
        standing: "UNADMITTED",
        execution_authorized: false,
    })
}

pub(crate) fn check_deadline(started: Instant, limits: &Limits) -> Result<()> {
    if started.elapsed().as_millis() >= limits.max_elapsed_ms as u128 {
        Err("elapsed stage-boundary budget exceeded".into())
    } else {
        Ok(())
    }
}

pub fn validate(r: &Request) -> Result<()> {
    fn id(s: &str) -> bool {
        !s.is_empty()
            && s.len() <= 128
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.:".contains(&b))
    }
    if r.contract != "orphic.compute-energy.request.v1"
        || !id(&r.tenant_id)
        || !id(&r.request_id)
        || !id(&r.input_frame)
        || !id(&r.output_frame)
        || r.units != "m"
    {
        return Err("invalid contract, identity, frame or SI metre units".into());
    }
    let l = &r.limits;
    if l.max_samples == 0
        || l.max_samples > 32768
        || l.max_stages == 0
        || l.max_stages > 64
        || l.max_sample_stages == 0
        || l.max_sample_stages > 2_097_152
        || l.max_device_bytes == 0
        || l.max_device_bytes > 8 * 1024 * 1024
        || l.max_elapsed_ms == 0
        || l.max_elapsed_ms > 30_000
        || l.max_device_energy_millijoules == Some(0)
        || r.device_index > 255
        || (r.backend == Backend::Cpu && r.device_index != 0)
    {
        return Err("invalid resource ceiling".into());
    }
    if r.samples.is_empty()
        || r.samples.len() > l.max_samples
        || r.stages.is_empty()
        || r.stages.len() > l.max_stages
        || r.samples.len() * r.stages.len() > l.max_sample_stages
        || (r.backend == Backend::Cuda && r.samples.len() * 72 + 96 > l.max_device_bytes)
    {
        return Err("sample, stage, work or device memory ceiling exceeded".into());
    }
    if r.sources.is_empty() || r.sources.len() > 256 {
        return Err("retained source bindings required".into());
    }
    let mut ids = std::collections::BTreeSet::new();
    for s in &r.sources {
        if !id(&s.observation_id)
            || !ids.insert(&s.observation_id)
            || s.digest.len() != 64
            || !s
                .digest
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            return Err("invalid, duplicate or missing source digest".into());
        }
    }
    if r.samples
        .iter()
        .flatten()
        .any(|v| !v.is_finite() || v.abs() > 1e12)
    {
        return Err("non-finite or out-of-envelope sample".into());
    }
    let mut frame = r.input_frame.as_str();
    for stage in &r.stages {
        match stage {
            Stage::Affine3 {
                from_frame,
                to_frame,
                linear,
                translation,
            } => {
                if from_frame != frame
                    || !id(to_frame)
                    || linear
                        .iter()
                        .flatten()
                        .chain(translation)
                        .any(|v| !v.is_finite() || v.abs() > 1e12)
                {
                    return Err("broken affine frame chain or coefficients".into());
                }
                frame = to_frame;
            }
            Stage::InertialStep3 {
                frame: stage_frame,
                dt_seconds,
                bias,
                gravity,
            } => {
                if stage_frame != frame
                    || !dt_seconds.is_finite()
                    || *dt_seconds <= 0.0
                    || *dt_seconds > 60.0
                    || bias
                        .iter()
                        .chain(gravity)
                        .any(|v| !v.is_finite() || v.abs() > 1e6)
                {
                    return Err("invalid inertial frame, interval, bias or gravity".into());
                }
            }
        }
    }
    if frame != r.output_frame {
        return Err("declared output frame does not match pipeline".into());
    }
    Ok(())
}

pub fn apply_cpu(samples: &mut [Sample], stage: &Stage) {
    for sample in samples {
        match stage {
            Stage::Affine3 {
                linear,
                translation,
                ..
            } => {
                let old = *sample;
                for group in 0..3 {
                    for axis in 0..3 {
                        let m = &linear[axis];
                        let at = group * 3;
                        let v = (m[0] * old[at] + m[1] * old[at + 1]) + m[2] * old[at + 2];
                        sample[at + axis] = if group == 0 { v + translation[axis] } else { v };
                    }
                }
            }
            Stage::InertialStep3 {
                dt_seconds: dt,
                bias,
                gravity,
                ..
            } => {
                for axis in 0..3 {
                    let a = (sample[6 + axis] - bias[axis]) + gravity[axis];
                    sample[axis] = (sample[axis] + sample[3 + axis] * dt) + (0.5 * dt * dt) * a;
                    sample[3 + axis] += dt * a;
                }
            }
        }
    }
}
