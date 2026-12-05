"""The live-desktop variant of the AT-SPI driver (T-561; D-505).

The committed Xvfb driver (../a11y-drive.py, D-472) is the contract the
smoke scenarios ride; this file is its LIVE-desktop form (the
scripts/real-ipc/live/ family, D-505) — the SAME driver with exactly
ONE divergence: `app_root()`. On the live a11y bus UP TO TWO
`eunomia-sync` application nodes can ride (the UI-process shell and
the web process, in either registration order — D-485's walk lesson;
this task's own minimal session saw one), and a dead one answers with
a stub tree, so the Xvfb form's first-match walk is wrong here: the
live root is the match whose subtree carries the most nodes. Under
the Xvfb launcher the first-match walk has answered correctly in
every recorded run (empirically the live node led — D-485's own
note), so the shared driver keeps its first-match form and this
family carries the live selection alone (the reading is recorded in
D-505).

The base module is LOADED, not copied (importlib below), and only
`app_root` is replaced — every subcommand, exit code and fix the Xvfb
driver gains (the unbound Atspi.Text read, the focus rc-3 semantics)
is inherited here without a second 450-line copy to drift. The module
shape this depends on is asserted at load, TWO ways: the needed
symbols must exist, and the base's `app_root` callers (matches,
matches_exact, run — every resolution site) must still resolve it as
a module global BY NAME (checked through their bytecode's co_names;
a base refactor that routes them through a private helper would leave
the patch applied but inert — the silent degradation the r1 P2-3
review demonstrated). Either break fails this driver loudly.

Subcommands and exit codes: identical to ../a11y-drive.py — its
docstring is the contract — plus one local addition:

  selftest — a bus-free pin of the live selection: fake application
             nodes (one large subtree, one stub, one foreign) must
             pick the large one; a transient inside the ranking must
             raise the base's Transient (the r1 P2-4 lesson).

AT_SPI_BUS_ADDRESS comes from the private session bus the live walk
resolves over org.a11y.Bus (live-walk.sh).
"""

import ast
import importlib.util
import sys
from pathlib import Path

BASE_DRIVER = Path(__file__).resolve().parent.parent / "a11y-drive.py"

# The subtree walk's depth bound: the live tree holds ~90 nodes at
# four levels, the dead stub 7 (D-485's observed shapes) — bounded so
# a pathological application cannot hang the size read.
DEEP_DEPTH = 4

# The base functions that resolve app_root as a module global by name
# (the r1 review's AST audit of a11y-drive.py; the co_names guard in
# load_base pins them).
ROOT_CALLERS = ("matches", "matches_exact", "run")


def deep_count(module, obj, depth=0):
    """The bounded node count of the subtree (the live-node size read).
    A TRANSIENT bus error raises the base module's Transient instead of
    counting as zero — a flap on the live node's subtree must not rank
    the dead stub above it and read as NO MATCH (the T-573 split the
    r1 P2-4 review restored here)."""
    if depth > DEEP_DEPTH:
        return 1
    try:
        count = obj.get_child_count()
    except Exception as error:  # noqa: BLE001
        if module.is_transient(error):
            raise module.Transient(str(error)) from error
        return 0
    total = 0
    for i in range(count):
        try:
            child = obj.get_child_at_index(i)
        except Exception as error:  # noqa: BLE001
            if module.is_transient(error):
                raise module.Transient(str(error)) from error
            continue
        if child is not None:
            total += deep_count(module, child, depth + 1)
    return max(total, 1)


def make_app_root(module):
    """Build the live app_root over the loaded base module: the
    eunomia-sync application whose subtree carries the most nodes (the
    LIVE node — D-485's two-node lesson). Transient bus errors re-raise
    the BASE module's Transient, so the base main()'s handler and the
    rc-3 retry contract stay intact."""

    def app_root():
        desktop = module.Atspi.get_desktop(0)
        best = None
        best_count = -1
        for i in range(desktop.get_child_count()):
            app = desktop.get_child_at_index(i)
            try:
                if app.get_name() != module.APP_NAME:
                    continue
            except Exception as error:  # noqa: BLE001
                if module.is_transient(error):
                    raise module.Transient(str(error)) from error
                continue
            count = deep_count(module, app)
            if count > best_count:
                best = app
                best_count = count
        return best

    return app_root


def load_base():
    """Load ../a11y-drive.py as a module (dash-name file, so plain
    import cannot reach it) and assert the inheritance contract."""
    if not BASE_DRIVER.is_file():
        print(f"FAIL: the base driver is missing: {BASE_DRIVER}", file=sys.stderr)
        return None
    spec = importlib.util.spec_from_file_location("eunomia_a11y_drive", BASE_DRIVER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    for symbol in ("app_root", "Transient", "is_transient", "APP_NAME", "main"):
        if not hasattr(module, symbol):
            print(
                f"FAIL: the base driver no longer defines [{symbol}]: {BASE_DRIVER}",
                file=sys.stderr,
            )
            return None
    # The silent-degradation guard, part one (the r1 P2-3 lesson): the
    # patch only works while the base's callers resolve app_root as a
    # module global by name — co_names lists every global a function's
    # bytecode resolves, so a caller that stopped calling app_root
    # directly fails HERE, not as an inert patch.
    for caller in ROOT_CALLERS:
        names = getattr(module, caller).__code__.co_names
        if "app_root" not in names:
            print(
                f"FAIL: the base's [{caller}] no longer resolves app_root by name"
                f" (a private helper would leave the live patch inert): {BASE_DRIVER}",
                file=sys.stderr,
            )
            return None
    # Part two, the exhaustive pin (the r2 P3-1 lesson): part one pins
    # the KNOWN callers; this AST walk pins that NO OTHER function in
    # the base resolves app_root by name — a future helper beside the
    # known three would otherwise run first-match silently while every
    # guard above stayed green.
    resolvers = {
        node.name
        for node in ast.walk(ast.parse(BASE_DRIVER.read_text()))
        if isinstance(node, ast.FunctionDef)
        and any(
            isinstance(item, ast.Name) and item.id == "app_root"
            for item in ast.walk(node)
        )
    }
    unknown = resolvers - set(ROOT_CALLERS)
    if unknown:
        print(
            f"FAIL: the base grew new app_root resolvers {sorted(unknown)}"
            f" — pin them in ROOT_CALLERS or the live patch goes inert there: {BASE_DRIVER}",
            file=sys.stderr,
        )
        return None
    return module


class FakeNode:
    """A bus-free accessible: a name plus a fixed child list, with an
    optional scripted exception per call (the selftest's transients)."""

    def __init__(self, name, children=(), raise_on=None):
        self._name = name
        self._children = list(children)
        self._raise_on = raise_on

    def get_name(self):
        return self._name

    def get_child_count(self):
        if self._raise_on == "count":
            raise RuntimeError("The application no longer exists")
        return len(self._children)

    def get_child_at_index(self, index):
        return self._children[index]


class FakeDesktop:
    def __init__(self, apps):
        self._apps = list(apps)

    def get_child_count(self):
        return len(self._apps)

    def get_child_at_index(self, index):
        return self._apps[index]


class FakeAtspi:
    def __init__(self, desktop):
        self._desktop = desktop

    def get_desktop(self, _index):
        return self._desktop


class FakeModule:
    """The minimal module surface make_app_root/deep_count use."""

    APP_NAME = "eunomia-sync"

    class Transient(Exception):
        pass

    @staticmethod
    def is_transient(error):
        return "no longer exists" in str(error)

    def __init__(self, desktop):
        self.Atspi = FakeAtspi(desktop)


def selftest() -> int:
    """Pin the live selection without a bus: the largest eunomia-sync
    subtree wins regardless of registration order; a foreign app never
    wins; a transient inside the ranking raises the base's Transient
    (never a silent zero-count). The loaded base is pinned too: its
    app_root resolver set stays exactly the known callers (via
    load_base's guards), and its own is_transient still recognizes the
    live flap phrase."""
    live = FakeNode("eunomia-sync", [FakeNode("") for _ in range(5)])
    stub = FakeNode("eunomia-sync", [FakeNode("")])
    foreign = FakeNode("other-app", [FakeNode("") for _ in range(9)])
    failures = 0

    for apps, want in (
        ([live, stub, foreign], live),  # live first
        ([stub, foreign, live], live),  # the D-485 order: stub first
    ):
        module = FakeModule(FakeDesktop(apps))
        got = make_app_root(module)()
        if got is not want:
            print(
                f"SELFTEST FAIL: the selection picked {got and got.get_name()!r}"
                f" (subtree {got and deep_count(module, got)}) over the live node",
                file=sys.stderr,
            )
            failures += 1

    module = FakeModule(FakeDesktop([stub, live]))
    live.get_child_count = lambda: (_ for _ in ()).throw(RuntimeError("The application no longer exists"))
    try:
        make_app_root(module)()
        print("SELFTEST FAIL: a transient in the ranking did not raise", file=sys.stderr)
        failures += 1
    except module.Transient:
        pass  # the T-573 contract: the flap reads TRANSIENT, not NO MATCH

    # The BASE's own classifier is pinned too (the r2 P3-2 lesson): the
    # fake above proves propagation GIVEN a classification — this half
    # proves the loaded base still classifies the live flap phrase as
    # transient (a base that dropped the phrase would break the rc-3
    # split in production while the fake-module half stayed green).
    base = load_base()
    if base is None:
        print("SELFTEST FAIL: the base driver failed to load", file=sys.stderr)
        return 1
    if not base.is_transient(RuntimeError("The application no longer exists")):
        print(
            "SELFTEST FAIL: the base no longer classifies the live flap phrase as transient",
            file=sys.stderr,
        )
        failures += 1
    if base.is_transient(RuntimeError("a hard error")):
        print("SELFTEST FAIL: the base classifies a hard error as transient", file=sys.stderr)
        failures += 1
    return 1 if failures else 0


def main():
    if len(sys.argv) < 2:
        print("usage: a11y-drive-live.py <subcommand> ... (see ../a11y-drive.py)", file=sys.stderr)
        return 1
    if sys.argv[1] == "selftest":
        return selftest()
    module = load_base()
    if module is None:
        return 1
    module.app_root = make_app_root(module)
    return module.main()


if __name__ == "__main__":
    sys.exit(main())
