use std::io::{Read, Write};

fn main() {
    let mut bytes = Vec::new();
    let result = std::io::stdin()
        .take((orphic_compute_energy::MAX_REQUEST_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "cannot read bounded stdin".to_string())
        .and_then(|_| orphic_compute_energy::execute_json(&bytes));
    match result {
        Ok(receipt) => {
            let stdout = std::io::stdout();
            if serde_json::to_writer(stdout.lock(), &receipt).is_err() {
                std::process::exit(2);
            }
        }
        Err(error) => {
            let _ = writeln!(std::io::stderr(), "{error}");
            std::process::exit(1);
        }
    }
}
