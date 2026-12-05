"""The bus-free regression pin of the focus verdict's classes (T-576/T-578).

The `focus` command answers FIVE distinct verdict classes: a sighting
whose press kept flapping is rc 3 with the seen-reason, a budget that
ended mid-flap is rc 3 with the budget-ended reason, a clean walk that
never saw the label is the honest rc 1 NO MATCH, a sighting whose press
succeeds is rc 0 grabbed, and a sighting whose press is refused is rc 2
(D-503/T-573, the focus branch of a11y-drive.py; the rc 0/rc 2 success
shoulders landed by T-578). The seven smoke scenarios cannot reach the
rc-3 arms on a healthy bridge and tolerate rc 2, and every T-573 proof
receipt lived under gitignored target/ — this pin is the
discrimination's durable regression test: a driver refactor that
re-merges or swaps the classes (the D-499 dead-arm precedent) stays red
here while every scenario stays green.

Form (the T-576 readings; DECISIONS.md D-507): the harness drives
the REAL a11y-drive.py `focus` command in a child process — this file
re-executes itself with `--child <arm>`, loads the base driver the
a11y-drive-live.py way (importlib; D-505), stubs only `matches`, fakes
the argv and calls the base `main()` — so the pin verifies the
contract the shell-level a11y wrapper consumes (drivers.sh): the real
exit status of a real process and its real stdout lines. An
in-process import form would pin run()'s Python surface instead and
could stay green through a drift in main()'s argv dispatch or return
value that reddens every scenario (the base's own __main__ exit line
is the one layer the child does not execute — its break is loud in
every scenario, unlike the silent class merge this pin exists to
catch).

The stub cannot go silently inert: the five arms demand mutually
exclusive walk+press behaviors (a sighting that flaps on press, a walk
that flaps outright, a walk that is cleanly empty, a sighting whose
press succeeds, a sighting whose press is refused), and no single walk
satisfies more than one of them — in the documented bus-free run the
real walk either raises a non-Transient exception (every arm red) or
completes empty (only clean-empty green), so an inert `matches` patch
leaves the pin red overall. No bridge, no app, no bus is needed — only
python3-gi (the base driver's own import; a documented smoke
prerequisite).

Run: python3 scripts/real-ipc/a11y-focus-pin.py — exit 0 is 5/5 arms.
"""

import hashlib
import importlib.util
import subprocess
import sys
from pathlib import Path

SELF = Path(__file__).resolve()
BASE_DRIVER = SELF.parent / "a11y-drive.py"

# The oracle: D-503's documented reason shapes at the stub-fed counters
# (ATTEMPTS is 8 today and every scripted attempt is a sighting or a
# flap), pinned as literals — deliberately NOT built from the module's
# own ATTEMPTS, so a budget drift reddens this pin instead of riding
# along with it (rule 4: the oracle stays independent of the code).
SEEN_REASON = (
    "TRANSIENT PERSISTED: the label was seen 8x but the press kept"
    " hitting the bridge flap (transient attempts: 8)"
)
BUDGET_REASON = (
    "TRANSIENT PERSISTED: the budget ended on a transient"
    " (8/8 attempts hit the flap; the final walk never completed)"
)

# arm name -> (expected rc, expected stdout line, forbidden substrings).
# The forbidden half is the D-503 r1 P2-3 falsification: pinning the rc
# alone would let the two rc 3 arms swap their reasons undetected, and a
# tolerated answer must never say NO MATCH (the scenarios' else-branch
# greps FOCUS_OUT for that string).
ARMS = (
    (
        "seen-then-flap",
        3,
        SEEN_REASON,
        ("the budget ended on a transient", "NO MATCH"),
    ),
    (
        "budget-ends-on-transient",
        3,
        BUDGET_REASON,
        ("the label was seen", "NO MATCH"),
    ),
    ("clean-empty", 1, "NO MATCH", ("TRANSIENT PERSISTED",)),
    # The success shoulders (T-578): a found sighting answers by its
    # press outcome — grabbed is rc 0, refused is rc 2. Each pins the
    # grab_focus line too, so a swap between the two arms (or a silent
    # rc remap) reddens on BOTH halves; a successful or refused press
    # must never claim an exhausted budget or NO MATCH.
    (
        "grab-succeeds",
        0,
        "grab_focus -> True",
        ("grab_focus -> False", "NO MATCH", "TRANSIENT PERSISTED"),
    ),
    (
        "press-refused",
        2,
        "grab_focus -> False",
        ("grab_focus -> True", "NO MATCH", "TRANSIENT PERSISTED"),
    ),
)

# The synthetic focus target: matches() is stubbed, so the fragment is
# never really walked — it only keeps the faked argv honest.
FRAGMENT = "a11y focus pin target"

# A generous ceiling: one arm costs ~4 s of real settle() budget; a
# hang (a future settle regression) must redden the pin, not park it.
CHILD_TIMEOUT = 180


def load_base():
    """Load a11y-drive.py as a module (its dash-name file defeats a
    plain import) — the D-505 a11y-drive-live.py load form, without
    its AST guards: the mutually-exclusive arms above ARE the inertness
    guard here."""
    spec = importlib.util.spec_from_file_location(
        "eunomia_a11y_drive", BASE_DRIVER
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def install_stub(module, arm):
    """Replace the base's `matches` with the arm's scripted walk. The
    flap raises the BASE module's Transient — the exact class the focus
    loop's except clause counts (a foreign exception class would escape
    to main's generic handler and redden the arm)."""

    if arm == "seen-then-flap":

        class FlapNode:
            """A sighting whose press flaps on every attempt."""

            def grab_focus(self):
                raise module.Transient("The application no longer exists")

        node = FlapNode()

        def matches(fragment):
            return [node]

    elif arm == "budget-ends-on-transient":

        def matches(fragment):
            raise module.Transient("The application no longer exists")

    elif arm == "clean-empty":

        def matches(fragment):
            return []

    elif arm == "grab-succeeds":

        class GrabNode:
            """A sighting whose press succeeds."""

            def grab_focus(self):
                return True

        node = GrabNode()

        def matches(fragment):
            return [node]

    elif arm == "press-refused":

        class RefusedNode:
            """A sighting whose press is refused."""

            def grab_focus(self):
                return False

        node = RefusedNode()

        def matches(fragment):
            return [node]

    else:
        return False
    module.matches = matches
    return True


def child(arm):
    """The stub half: load the real driver, stub `matches`, drive its
    main() with a focus argv — the child's REAL exit status and stdout
    are the contract under test (the wrapper's consumption surface)."""
    if not BASE_DRIVER.is_file():
        print(
            f"CHILD FAIL: the base driver is missing: {BASE_DRIVER}",
            file=sys.stderr,
        )
        return 2
    module = load_base()
    if not install_stub(module, arm):
        print(f"CHILD FAIL: unknown arm: {arm!r}", file=sys.stderr)
        return 2
    sys.argv = ["a11y-drive.py", "focus", FRAGMENT]
    return module.main()


def run_arm(arm):
    """The verdict half: run one child process and check its rc and
    stdout against the arm's pinned expectations (line-anchored, the
    same membership form the scenarios' FOCUS_OUT greps use)."""
    name, want_rc, want_line, forbidden = arm
    try:
        proc = subprocess.run(
            [sys.executable, str(SELF), "--child", name],
            capture_output=True,
            text=True,
            timeout=CHILD_TIMEOUT,
        )
    except subprocess.TimeoutExpired:
        print(f"arm [{name}]: the child process timed out - FAIL")
        return False
    problems = []
    if proc.returncode != want_rc:
        problems.append(f"rc {proc.returncode} (want {want_rc})")
    if want_line not in proc.stdout.splitlines():
        problems.append(f"stdout line missing (want {want_line!r})")
    for text in forbidden:
        if text in proc.stdout:
            problems.append(f"forbidden text present: {text!r}")
    if problems:
        print(f"arm [{name}]: {'; '.join(problems)} - FAIL")
        if proc.stdout.strip():
            print(f"  stdout: {proc.stdout.strip()!r}")
        if proc.stderr.strip():
            print(f"  stderr: {proc.stderr.strip()!r}")
        return False
    print(f"arm [{name}]: rc {proc.returncode}, reason line pinned - PASS")
    return True


def main():
    if len(sys.argv) == 3 and sys.argv[1] == "--child":
        return child(sys.argv[2])
    if not BASE_DRIVER.is_file():
        print(
            f"PIN FAIL: the base driver is missing: {BASE_DRIVER}",
            file=sys.stderr,
        )
        return 2
    digest = hashlib.sha256(BASE_DRIVER.read_bytes()).hexdigest()
    print(f"a11y focus-verdict pin (T-576/T-578; D-503/D-507) - base: {BASE_DRIVER}")
    print(f"base sha256: {digest}")
    passed = sum(1 for arm in ARMS if run_arm(arm))
    print(f"{passed}/{len(ARMS)} arms PASS")
    return 0 if passed == len(ARMS) else 1


if __name__ == "__main__":
    sys.exit(main())
