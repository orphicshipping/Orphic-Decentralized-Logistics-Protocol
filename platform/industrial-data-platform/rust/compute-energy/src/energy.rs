//! Device-wide energy counters, bound by PCI identity rather than CUDA ordinal.
#[cfg(target_os = "linux")]
use crate::{cuda::dynamic::Library, Result};
#[cfg(target_os = "linux")]
use std::ffi::{c_char, c_void, CString};

#[cfg(target_os = "linux")]
pub(crate) struct Meter {
    _library: Library,
    shutdown: unsafe extern "C" fn() -> i32,
    read: unsafe extern "C" fn(*mut c_void, *mut u64) -> i32,
    device: *mut c_void,
    start: u64,
}
#[cfg(target_os = "linux")]
impl Meter {
    pub(crate) fn start(pci: &str) -> Result<Self> {
        let library = Library::open("libnvidia-ml.so.1")?;
        unsafe {
            let init: unsafe extern "C" fn() -> i32 = library.symbol("nvmlInit_v2")?;
            let shutdown = library.symbol("nvmlShutdown")?;
            let read = library.symbol("nvmlDeviceGetTotalEnergyConsumption")?;
            let handle: unsafe extern "C" fn(*const c_char, *mut *mut c_void) -> i32 =
                library.symbol("nvmlDeviceGetHandleByPciBusId_v2")?;
            if init() != 0 {
                return Err("NVML initialization unavailable".into());
            }
            let mut meter = Self {
                _library: library,
                shutdown,
                read,
                device: std::ptr::null_mut(),
                start: 0,
            };
            let bus = CString::new(pci).map_err(|_| "invalid PCI identity")?;
            if handle(bus.as_ptr(), &mut meter.device) != 0 {
                return Err("NVML device binding unavailable".into());
            }
            meter.start = meter.current()?;
            Ok(meter)
        }
    }
    fn current(&self) -> Result<u64> {
        let mut value = 0;
        if unsafe { (self.read)(self.device, &mut value) } != 0 {
            return Err("NVML total energy counter unavailable".into());
        }
        Ok(value)
    }
    pub(crate) fn consumed(&self) -> Result<u64> {
        self.current()?
            .checked_sub(self.start)
            .ok_or_else(|| "NVML counter reset or wrapped during execution".into())
    }
}
#[cfg(target_os = "linux")]
impl Drop for Meter {
    fn drop(&mut self) {
        unsafe {
            (self.shutdown)();
        }
    }
}
