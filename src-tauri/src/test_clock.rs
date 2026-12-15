//! The DB-002 tick wait shared by the app's test suites (T-741, D-668):
//! the `#[cfg(test)]` module registered in `lib.rs` instead of one
//! per-file copy.

use std::time::{Duration, Instant};

use eunomia_store::values::{is_db002_shape, now_utc};

/// Waits until the DB-002 clock reads strictly past `stamp` — exactly
/// one tick of the stamp source, not a blind sleep.
///
/// Every stored stamp is written through `values::now_utc` (there is
/// no SQL-side time source), and that clock truncates to milliseconds
/// (D-035). A restamp oracle — a strict `>`, an `assert_ne!` between
/// two reads, or a no-op mirror pinning "no stamp churn" — compares
/// strings a fast runner (or an IPC round trip that fits in one
/// millisecond) can make equal. Polling the source itself waits the
/// one tick the oracle needs, and the deadline turns a frozen clock
/// into a clear panic instead of a hang. The precondition is asserted
/// on entry: `<=` is instant-ordered only for DB-002-shaped strings,
/// and a shapeless stamp would otherwise spin to the misleading
/// deadline panic.
///
/// One home for the app suites (T-741, D-668): `ipc_tests.rs`,
/// `library_tests.rs` and `project_relink_tests.rs` call this function
/// instead of carrying per-file copies.
pub(crate) fn wait_for_db002_tick(stamp: &str) {
    debug_assert!(
        is_db002_shape(stamp),
        "the tick wait compares DB-002 strings as instants; {stamp} is not one"
    );
    let deadline = Instant::now() + Duration::from_millis(100);
    while now_utc().as_str() <= stamp {
        if Instant::now() > deadline {
            panic!("the DB-002 clock did not move past {stamp} within 100 ms");
        }
        std::hint::spin_loop();
    }
}
