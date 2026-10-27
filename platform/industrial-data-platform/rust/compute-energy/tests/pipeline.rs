use orphic_compute_energy::{execute_json, Backend, Request, Stage};

fn request() -> Request {
    serde_json::from_str(include_str!("../examples/pipeline.json")).unwrap()
}
fn run(r: &Request) -> orphic_compute_energy::Result<orphic_compute_energy::Receipt> {
    execute_json(&serde_json::to_vec(r).unwrap())
}

#[test]
fn coordinate_then_inertial_matches_independent_manufactured_solution() {
    let receipt = run(&request()).unwrap();
    assert_eq!(
        receipt.samples,
        vec![[95.5, 203.0, 306.0, -5.0, 4.0, 6.0, 0.0, 0.0, 9.80665]]
    );
    assert_eq!(receipt.standing, "UNADMITTED");
    assert!(!receipt.execution_authorized);
    assert_eq!(receipt.telemetry.device_energy_millijoules, None);
    assert_eq!(receipt.telemetry.host_to_device_bytes, 0);
}

#[test]
fn repeated_requests_keep_computation_identity_and_separate_occurrences() {
    let a = run(&request()).unwrap();
    let b = run(&request()).unwrap();
    assert_eq!(a.program_digest, b.program_digest);
    assert_eq!(a.request_digest, b.request_digest);
    assert_eq!(a.output_digest, b.output_digest);
    assert_ne!(a.occurrence_id, b.occurrence_id);
    let mut changed = request();
    changed.samples[0][0] += 1.0;
    let c = run(&changed).unwrap();
    assert_ne!(a.request_digest, c.request_digest);
    assert_ne!(a.input_digest, c.input_digest);
}

#[test]
fn direct_rust_and_process_entrypoints_share_identity_and_results() {
    let native = orphic_compute_energy::execute(request()).unwrap();
    let wire = run(&request()).unwrap();
    assert_eq!(native.samples, wire.samples);
    assert_eq!(native.request_digest, wire.request_digest);
    assert_eq!(native.output_digest, wire.output_digest);
}

#[test]
fn affine_translation_does_not_translate_velocity_or_acceleration() {
    let mut r = request();
    r.stages.truncate(1);
    let out = run(&r).unwrap().samples[0];
    assert_eq!(out, [98.0, 201.0, 303.0, -5.0, 4.0, 6.0, 0.0, 0.0, 9.80665]);
}

#[test]
fn output_zero_sign_is_canonical_before_identity_and_json_custody() {
    let mut r = request();
    r.input_frame = "world-local".into();
    r.stages = vec![Stage::Affine3 {
        from_frame: "world-local".into(),
        to_frame: "world-local".into(),
        linear: [[-1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
        translation: [0.0; 3],
    }];
    r.samples = vec![[0.0, 1.0, 1.0, 0.0, -1.0, -1.0, 0.0, 1.0, 1.0]];
    let receipt = run(&r).unwrap();
    assert!(
        !receipt.samples[0][3].is_sign_negative(),
        "negative zero would be changed by JSON custody"
    );
    assert_eq!(
        receipt.output_digest,
        orphic_compute_energy::sample_digest(&receipt.samples)
    );
}

#[test]
fn sample_identity_treats_both_json_zero_signs_equally_without_erasing_subnormals() {
    let positive = [[0.0; 9]];
    let mut negative = positive;
    negative[0][0] = -0.0;
    assert_eq!(
        orphic_compute_energy::sample_digest(&positive),
        orphic_compute_energy::sample_digest(&negative)
    );
    negative[0][0] = f64::from_bits(1);
    assert_ne!(
        orphic_compute_energy::sample_digest(&positive),
        orphic_compute_energy::sample_digest(&negative)
    );
}

#[test]
fn inertial_steps_match_closed_form_for_many_distinct_states() {
    let mut r = request();
    r.input_frame = "world-local".into();
    r.stages = vec![
        Stage::InertialStep3 {
            frame: "world-local".into(),
            dt_seconds: 0.125,
            bias: [0.0; 3],
            gravity: [0.0; 3]
        };
        16
    ];
    r.samples = (0..257)
        .map(|i| [i as f64, -4.0, 3.0, 5.0, -2.0, 1.0, 4.0, -0.5, 0.0])
        .collect();
    let output = run(&r).unwrap();
    for (i, row) in output.samples.iter().enumerate() {
        assert_eq!(row[0], i as f64 + 18.0);
        assert_eq!(row[1], -9.0);
        assert_eq!(row[2], 5.0);
        assert_eq!(&row[3..6], &[13.0, -3.0, 1.0]);
    }
}

#[test]
fn frame_chain_units_and_unknown_fields_are_checked() {
    let mut r = request();
    r.output_frame = "ecef".into();
    assert!(run(&r).unwrap_err().contains("output frame"));
    r = request();
    r.units = "degrees".into();
    assert!(run(&r).is_err());
    r = request();
    if let Stage::InertialStep3 { ref mut frame, .. } = r.stages[1] {
        *frame = "other".into();
    }
    assert!(run(&r).is_err());
    let mut json = serde_json::to_value(request()).unwrap();
    json["secret"] = true.into();
    assert!(execute_json(&serde_json::to_vec(&json).unwrap())
        .unwrap_err()
        .contains("unknown field"));
}

#[test]
fn duplicate_json_members_and_missing_sources_are_refused() {
    let bytes = serde_json::to_string(&request()).unwrap();
    let duplicate = bytes.replacen('{', "{\"tenantId\":\"different-tenant\",", 1);
    assert!(execute_json(duplicate.as_bytes())
        .unwrap_err()
        .contains("duplicate field"));
    let mut r = request();
    r.sources.clear();
    assert!(run(&r).is_err());
    r = request();
    r.sources.push(r.sources[0].clone());
    assert!(run(&r).is_err());
}

#[test]
fn numerical_and_work_limits_refuse_before_execution() {
    let mut r = request();
    r.limits.max_sample_stages = 1;
    assert!(run(&r).is_err());
    r = request();
    r.limits.max_stages = 1;
    assert!(run(&r).is_err());
    r = request();
    r.samples[0][0] = 1e13;
    assert!(run(&r).is_err());
    r = request();
    if let Stage::InertialStep3 {
        ref mut dt_seconds, ..
    } = r.stages[1]
    {
        *dt_seconds = -1.0;
    }
    assert!(run(&r).is_err());
    r = request();
    r.backend = Backend::Cuda;
    r.limits.max_device_bytes = 100;
    assert!(run(&r).unwrap_err().contains("device memory"));
}

#[test]
fn overflow_is_refused_instead_of_emitting_null_or_infinity() {
    let mut r = request();
    r.samples[0][0] = 1e12;
    r.input_frame = "world-local".into();
    r.stages = vec![
        Stage::Affine3 {
            from_frame: "world-local".into(),
            to_frame: "world-local".into(),
            linear: [[1e12, 0.0, 0.0], [0.0, 1e12, 0.0], [0.0, 0.0, 1e12]],
            translation: [0.0; 3]
        };
        30
    ];
    assert!(run(&r).unwrap_err().contains("non-finite"));
}

#[test]
fn unmetered_cpu_cannot_satisfy_measured_energy_budget() {
    let mut r = request();
    r.limits.max_device_energy_millijoules = Some(100);
    assert!(run(&r)
        .unwrap_err()
        .contains("CPU device energy is unavailable"));
}

#[test]
fn cuda_request_never_silently_falls_back_to_cpu() {
    let mut r = request();
    r.backend = Backend::Cuda;
    match run(&r) {
        Ok(out) => assert_eq!(out.device.kind, Backend::Cuda),
        Err(error) => assert!(
            error.contains("NVIDIA") || error.contains("CUDA"),
            "{error}"
        ),
    }
}

#[test]
#[ignore = "requires an NVIDIA GPU and driver; must run on the hardware qualification host"]
fn cuda_resident_pipeline_matches_cpu_across_blocks_and_stages() {
    let mut r = request();
    r.samples = (0..1025)
        .map(|i| [i as f64 / 10.0, -4.0, 3.0, 5.0, -2.0, 1.0, 0.25, 0.5, 9.75])
        .collect();
    let reference = run(&r).unwrap();
    r.backend = Backend::Cuda;
    let gpu = run(&r).expect("CUDA hardware qualification cannot be skipped or use a CPU fallback");
    for (a, b) in gpu
        .samples
        .iter()
        .flatten()
        .zip(reference.samples.iter().flatten())
    {
        assert!(
            (a - b).abs() <= 1e-10 * (1.0 + b.abs()),
            "{a} differs from CPU reference {b}"
        );
    }
    assert_eq!(gpu.device.kind, Backend::Cuda);
    assert_eq!(gpu.telemetry.kernel_launches, 2);
    assert_eq!(gpu.telemetry.host_to_device_bytes, 1025 * 72 + 192);
    assert_eq!(gpu.telemetry.device_to_host_bytes, 1025 * 72);
}

#[test]
#[ignore = "requires an NVIDIA GPU with a supported NVML total-energy counter"]
fn cuda_energy_budget_requires_real_device_counter() {
    let mut r = request();
    r.backend = Backend::Cuda;
    r.input_frame = "world-local".into();
    r.samples = vec![[1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 0.0, 0.0, 9.80665]; 32768];
    r.stages = vec![
        Stage::InertialStep3 {
            frame: "world-local".into(),
            dt_seconds: 0.125,
            bias: [0.0; 3],
            gravity: [0.0, 0.0, -9.80665]
        };
        32
    ];
    r.limits.max_device_energy_millijoules = Some(1_000_000_000);
    let receipt =
        run(&r).expect("hardware energy qualification requires an actual supported counter");
    assert!(receipt.telemetry.device_energy_millijoules.is_some());
    assert_eq!(receipt.telemetry.energy_scope, "whole-device-interval");
    assert!(!receipt.telemetry.energy_exclusive);
}
