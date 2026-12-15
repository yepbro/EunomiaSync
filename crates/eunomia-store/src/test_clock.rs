//! The DB-002 tick wait shared by the store's integration suites
//! (T-741, D-668). Behind the non-default `fixtures` feature beside
//! [`data_sets`](crate::data_sets) (T-609, D-588): this crate's own
//! integration suites reach it through the self dev-dependency edge,
//! and every production build compiles it out.

use std::time::{Duration, Instant};

use crate::values::{is_db002_shape, now_utc};

/// Waits until the DB-002 clock reads strictly past `stamp` — exactly
/// one tick of the stamp source, not a blind sleep.
///
/// Every stored stamp is written through `values::now_utc` (there is
/// no SQL-side time source), and that clock truncates to milliseconds
/// (D-035). A restamp oracle — a strict `>`, an `assert_ne!` between
/// two reads, or a no-op mirror pinning "no stamp churn" — compares
/// strings a fast runner (or an IPC round trip that fits in one
/// millisecond) can make equal (CI run 48849961284, the macos-15 arm64
/// leg, was the first). Polling the source itself waits the one tick
/// the oracle needs — a healthy run exits in well under the 2 ms the
/// sibling restamp tests used to sleep — and the deadline turns a
/// frozen clock into a clear panic instead of a hang. The precondition
/// is asserted on entry: `<=` is instant-ordered only for DB-002-shaped
/// strings, and a shapeless stamp would otherwise spin to the
/// misleading deadline panic.
///
/// One home for the store suites (T-741, D-668): `library.rs`,
/// `projects.rs` and `settings.rs` call this function instead of
/// carrying per-root copies.
pub fn wait_for_db002_tick(stamp: &str) {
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
