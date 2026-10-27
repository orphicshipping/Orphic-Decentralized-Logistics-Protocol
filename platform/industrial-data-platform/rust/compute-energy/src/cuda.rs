//! Linux CUDA Driver API, dynamically loaded. No CUDA SDK or GPU is required to build.
//! Unsafe code is confined to driver symbols and allocations owned by Session.
use crate::{Backend, Device, Request, Result, Sample, Stage, Telemetry};
use std::time::Instant;

#[cfg(not(target_os = "linux"))]
pub(crate) fn execute(_: &Request, _: Instant) -> Result<(Vec<Sample>, Device, Telemetry)> {
    Err("CUDA backend requires Linux and the NVIDIA driver".into())
}

#[cfg(target_os = "linux")]
pub(crate) mod dynamic {
    use crate::Result;
    use std::ffi::{c_char, c_void, CString};
    #[link(name = "dl")]
    unsafe extern "C" {
        fn dlopen(name: *const c_char, flags: i32) -> *mut c_void;
        fn dlsym(handle: *mut c_void, name: *const c_char) -> *mut c_void;
        fn dlclose(handle: *mut c_void) -> i32;
    }
    pub(crate) struct Library(*mut c_void);
    impl Library {
        pub(crate) fn open(name: &str) -> Result<Self> {
            let name = CString::new(name).map_err(|_| "invalid library name")?;
            let handle = unsafe { dlopen(name.as_ptr(), 2) };
            if handle.is_null() {
                Err("NVIDIA runtime library unavailable".into())
            } else {
                Ok(Self(handle))
            }
        }
        // Caller supplies an exact C function-pointer type for a known driver symbol.
        pub(crate) unsafe fn symbol<T: Copy>(&self, name: &str) -> Result<T> {
            if std::mem::size_of::<T>() != std::mem::size_of::<*mut c_void>() {
                return Err("invalid symbol type".into());
            }
            let symbol = CString::new(name).map_err(|_| "invalid symbol name")?;
            let pointer = unsafe { dlsym(self.0, symbol.as_ptr()) };
            if pointer.is_null() {
                return Err(format!("NVIDIA symbol unavailable: {name}"));
            }
            Ok(unsafe { std::mem::transmute_copy(&pointer) })
        }
    }
    impl Drop for Library {
        fn drop(&mut self) {
            unsafe {
                dlclose(self.0);
            }
        }
    }
}

#[cfg(target_os = "linux")]
mod driver {
    use super::dynamic::Library;
    use super::*;
    use std::ffi::{c_char, c_void, CStr, CString};
    type Handle = *mut c_void;
    struct Api {
        _library: Library,
        init: unsafe extern "C" fn(u32) -> i32,
        count: unsafe extern "C" fn(*mut i32) -> i32,
        device: unsafe extern "C" fn(*mut i32, i32) -> i32,
        name: unsafe extern "C" fn(*mut c_char, i32, i32) -> i32,
        pci: unsafe extern "C" fn(*mut c_char, i32, i32) -> i32,
        attribute: unsafe extern "C" fn(*mut i32, i32, i32) -> i32,
        version: unsafe extern "C" fn(*mut i32) -> i32,
        create: unsafe extern "C" fn(*mut Handle, u32, i32) -> i32,
        destroy: unsafe extern "C" fn(Handle) -> i32,
        module: unsafe extern "C" fn(*mut Handle, *const c_void) -> i32,
        unload: unsafe extern "C" fn(Handle) -> i32,
        function: unsafe extern "C" fn(*mut Handle, Handle, *const c_char) -> i32,
        allocate: unsafe extern "C" fn(*mut u64, usize) -> i32,
        free: unsafe extern "C" fn(u64) -> i32,
        upload: unsafe extern "C" fn(u64, *const c_void, usize) -> i32,
        download: unsafe extern "C" fn(*mut c_void, u64, usize) -> i32,
        launch: unsafe extern "C" fn(
            Handle,
            u32,
            u32,
            u32,
            u32,
            u32,
            u32,
            u32,
            Handle,
            *mut *mut c_void,
            *mut *mut c_void,
        ) -> i32,
        synchronize: unsafe extern "C" fn() -> i32,
    }
    impl Api {
        fn load() -> Result<Self> {
            let library = Library::open("libcuda.so.1")?;
            unsafe {
                Ok(Self {
                    init: library.symbol("cuInit")?,
                    count: library.symbol("cuDeviceGetCount")?,
                    device: library.symbol("cuDeviceGet")?,
                    name: library.symbol("cuDeviceGetName")?,
                    pci: library.symbol("cuDeviceGetPCIBusId")?,
                    attribute: library.symbol("cuDeviceGetAttribute")?,
                    version: library.symbol("cuDriverGetVersion")?,
                    create: library.symbol("cuCtxCreate_v2")?,
                    destroy: library.symbol("cuCtxDestroy_v2")?,
                    module: library.symbol("cuModuleLoadData")?,
                    unload: library.symbol("cuModuleUnload")?,
                    function: library.symbol("cuModuleGetFunction")?,
                    allocate: library.symbol("cuMemAlloc_v2")?,
                    free: library.symbol("cuMemFree_v2")?,
                    upload: library.symbol("cuMemcpyHtoD_v2")?,
                    download: library.symbol("cuMemcpyDtoH_v2")?,
                    launch: library.symbol("cuLaunchKernel")?,
                    synchronize: library.symbol("cuCtxSynchronize")?,
                    _library: library,
                })
            }
        }
    }
    fn check(code: i32) -> Result<()> {
        if code == 0 {
            Ok(())
        } else {
            Err(format!("CUDA driver operation failed: {code}"))
        }
    }
    struct Session {
        api: Api,
        context: Handle,
        module: Handle,
        samples: u64,
        parameters: u64,
    }
    impl Drop for Session {
        fn drop(&mut self) {
            unsafe {
                if !self.context.is_null() {
                    if self.samples != 0 {
                        (self.api.free)(self.samples);
                    }
                    if self.parameters != 0 {
                        (self.api.free)(self.parameters);
                    }
                    if !self.module.is_null() {
                        (self.api.unload)(self.module);
                    }
                    (self.api.destroy)(self.context);
                }
            }
        }
    }
    pub(super) fn run(r: &Request, started: Instant) -> Result<(Vec<Sample>, Device, Telemetry)> {
        let mut session = Session {
            api: Api::load()?,
            context: std::ptr::null_mut(),
            module: std::ptr::null_mut(),
            samples: 0,
            parameters: 0,
        };
        let sample_bytes = r.samples.len() * 72;
        // All driver calls operate on checked lengths and storage alive through synchronization.
        unsafe {
            check((session.api.init)(0))?;
            let mut count = 0;
            check((session.api.count)(&mut count))?;
            if count <= 0 || r.device_index >= count as u32 {
                return Err("requested CUDA device unavailable".into());
            }
            let mut device = 0;
            check((session.api.device)(&mut device, r.device_index as i32))?;
            let mut major = 0;
            check((session.api.attribute)(&mut major, 75, device))?;
            if major < 6 {
                return Err("CUDA pipeline requires compute capability 6.0 or later".into());
            }
            let mut name = [0 as c_char; 256];
            let mut pci = [0 as c_char; 64];
            let mut version = 0;
            check((session.api.name)(name.as_mut_ptr(), 255, device))?;
            check((session.api.pci)(pci.as_mut_ptr(), 63, device))?;
            check((session.api.version)(&mut version))?;
            let device_info = Device {
                kind: Backend::Cuda,
                index: Some(r.device_index),
                name: CStr::from_ptr(name.as_ptr()).to_string_lossy().into_owned(),
                pci_bus_id: Some(CStr::from_ptr(pci.as_ptr()).to_string_lossy().into_owned()),
                driver_version: Some(version),
            };
            check((session.api.create)(&mut session.context, 0, device))?;
            let ptx =
                CString::new(include_str!("kernels.ptx")).map_err(|_| "invalid built-in PTX")?;
            check((session.api.module)(
                &mut session.module,
                ptx.as_ptr().cast(),
            ))?;
            check((session.api.allocate)(&mut session.samples, sample_bytes))?;
            check((session.api.allocate)(&mut session.parameters, 96))?;
            let meter = crate::energy::Meter::start(device_info.pci_bus_id.as_ref().unwrap()).ok();
            if meter.is_none() && r.limits.max_device_energy_millijoules.is_some() {
                return Err("requested device energy ceiling requires an available NVML total-energy counter".into());
            }
            crate::check_deadline(started, &r.limits)?;
            check((session.api.upload)(
                session.samples,
                r.samples.as_ptr().cast(),
                sample_bytes,
            ))?;
            let mut measured = None;
            for stage in &r.stages {
                let mut parameters = [0f64; 12];
                let entry = match stage {
                    Stage::Affine3 {
                        linear,
                        translation,
                        ..
                    } => {
                        for i in 0..3 {
                            parameters[i * 3..i * 3 + 3].copy_from_slice(&linear[i]);
                        }
                        parameters[9..12].copy_from_slice(translation);
                        "affine3"
                    }
                    Stage::InertialStep3 {
                        dt_seconds,
                        bias,
                        gravity,
                        ..
                    } => {
                        parameters[0] = *dt_seconds;
                        parameters[1..4].copy_from_slice(bias);
                        parameters[4..7].copy_from_slice(gravity);
                        "inertial_step3"
                    }
                };
                check((session.api.upload)(
                    session.parameters,
                    parameters.as_ptr().cast(),
                    96,
                ))?;
                let name = CString::new(entry).unwrap();
                let mut function = std::ptr::null_mut();
                check((session.api.function)(
                    &mut function,
                    session.module,
                    name.as_ptr(),
                ))?;
                let mut samples_pointer = session.samples;
                let mut parameter_pointer = session.parameters;
                let mut length = r.samples.len() as u32;
                let mut args = [
                    (&mut samples_pointer as *mut u64).cast::<c_void>(),
                    (&mut length as *mut u32).cast(),
                    (&mut parameter_pointer as *mut u64).cast(),
                ];
                check((session.api.launch)(
                    function,
                    length.div_ceil(128),
                    1,
                    1,
                    128,
                    1,
                    1,
                    0,
                    std::ptr::null_mut(),
                    args.as_mut_ptr(),
                    std::ptr::null_mut(),
                ))?;
                check((session.api.synchronize)())?;
                measured = read_energy(&meter, r)?;
                crate::check_deadline(started, &r.limits)?;
            }
            let mut samples = vec![[0f64; 9]; r.samples.len()];
            check((session.api.download)(
                samples.as_mut_ptr().cast(),
                session.samples,
                sample_bytes,
            ))?;
            if meter.is_some() {
                measured = read_energy(&meter, r)?;
            }
            Ok((
                samples,
                device_info,
                Telemetry {
                    elapsed_micros: 0,
                    device_energy_millijoules: measured,
                    energy_scope: if measured.is_some() {
                        "whole-device-interval"
                    } else {
                        "unavailable"
                    },
                    energy_exclusive: false,
                    energy_budget_enforcement: if r.limits.max_device_energy_millijoules.is_some() {
                        "after-synchronized-stage-and-download"
                    } else {
                        "not-requested"
                    },
                    host_to_device_bytes: sample_bytes + 96 * r.stages.len(),
                    device_to_host_bytes: sample_bytes,
                    kernel_launches: r.stages.len(),
                },
            ))
        }
    }
    fn read_energy(meter: &Option<crate::energy::Meter>, r: &Request) -> Result<Option<u64>> {
        let measured = match meter {
            Some(m) => m.consumed(),
            None => return Ok(None),
        };
        match (measured, r.limits.max_device_energy_millijoules) {
            (Ok(value), Some(limit)) if value > limit => Err(format!(
                "device energy budget exceeded at stage boundary: {value} mJ > {limit} mJ"
            )),
            (Ok(value), _) => Ok(Some(value)),
            (Err(error), Some(_)) => Err(error),
            (Err(_), None) => Ok(None),
        }
    }
}

#[cfg(target_os = "linux")]
pub(crate) fn execute(r: &Request, started: Instant) -> Result<(Vec<Sample>, Device, Telemetry)> {
    driver::run(r, started)
}
