"""The AT-SPI driver of the real-IPC smoke scenarios (T-538; D-472).

The app's aria labels ARE the driver names: this helper walks the
eunomia-sync application's accessibility tree over the session's a11y
bus (AT_SPI_BUS_ADDRESS, exported by the session launcher) and drives
the found controls through their Atspi actions. The web content is the
WebKitGTK-exposed DOM tree, so a "button named 'Edit instruction: X'"
is the row's pencil, and pressing it is the same event a user's click
delivers — the DOM's own click path, no synthetic coordinates.

Subcommands:
  find <fragment>            — list accessibles whose name contains it
  click <fragment>           — press the first match's first action
  click_at <fragment> <n>    — press the Nth (0-based) match instead
  set_text <fragment> <text> — replace a text entry's content wholesale
  text <fragment>            — print the match's text content
  dump                       — the whole application tree

Exit status: 0 on success; nonzero names the failure on stdout/stderr.
"""

import sys
import time

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi  # noqa: E402

APP_NAME = "eunomia-sync"
TRANSIENT = 3 # the exit code the shell-level retry treats as try-again
ATTEMPTS = 8 # the find/press budget inside ONE process (a new process is
# a new bus connection, and the WebKitGTK bridge degrades under many)


class Transient(Exception):
    """The a11y bus hiccuped: a refused connection, or a stale cached
    object whose application is gone (the WebKit bridge republishes —
    the caller retries on a fresh walk)."""


def is_transient(error):
    s = str(error)
    return "bus can't be made" in s or "no longer exists" in s


def settle():
    time.sleep(0.5)


def app_root():
    desktop = Atspi.get_desktop(0)
    for i in range(desktop.get_child_count()):
        app = desktop.get_child_at_index(i)
        try:
            if app.get_name() == APP_NAME:
                return app
        except Exception as error:  # noqa: BLE001
            if is_transient(error):
                raise Transient(str(error)) from error
            continue
    return None


def find_with_retry(fragment, exact=False):
    """The find loop: the bridge flaps right after a UI update, so the
    same name reads NO MATCH on one walk and FOUND on the next — the
    walk retries inside this one process."""
    for _ in range(ATTEMPTS):
        try:
            found = matches_exact(fragment) if exact else matches(fragment)
            if found:
                return found
        except Transient:
            pass
        settle()
    return []


def find_one(fragment, exact=False):
    found = find_with_retry(fragment, exact)
    if not found:
        print("NO MATCH")
        return None
    return found[0]


def press_one(fragment, exact=False):
    """Find and press with the full retry budget; the truth of the
    press is the return. The failure print distinguishes a target the
    walks never saw from one seen but not pressed."""
    seen = 0
    pressed = False
    for _ in range(ATTEMPTS):
        try:
            found = matches_exact(fragment) if exact else matches(fragment)
            if found:
                obj = found[0]
                if actionable(obj):
                    seen += 1
                    name = ""
                    try:
                        name = obj.get_name() or ""
                    except Exception:  # noqa: BLE001
                        name = "<closed on press>"
                    if press(obj):
                        print(f"clicking {name!r} -> True")
                        return True
        except Transient:
            pass
        settle()
    if seen:
        print(f"NOT PRESSED (seen {seen}x, the press refused)")
    else:
        print("NO MATCH / NOT PRESSED")
    return False


def find_all(obj, pred, out, depth=0, max_depth=40):
    if depth > max_depth:
        return
    try:
        # The LIVENESS PROBE comes first: a stale cached wrapper may
        # still answer get_name() from the client cache, but its bus
        # calls throw "The application no longer exists" — such a node
        # and its whole subtree are dead, skip them wholesale.
        count = obj.get_child_count()
    except Exception as error:  # noqa: BLE001
        if is_transient(error):
            raise Transient(str(error)) from error
        return
    try:
        if pred(obj):
            out.append(obj)
    except Exception as error:  # noqa: BLE001
        if is_transient(error):
            raise Transient(str(error)) from error
        return
    for i in range(count):
        try:
            child = obj.get_child_at_index(i)
        except Exception as error:  # noqa: BLE001
            if is_transient(error):
                raise Transient(str(error)) from error
            continue
        if child is not None:
            find_all(child, pred, out, depth + 1, max_depth)


def matches(fragment):
    root = app_root()
    if root is None:
        return []
    out = []
    find_all(root, lambda o: fragment in (o.get_name() or ""), out)
    return out


def matches_exact(name):
    root = app_root()
    if root is None:
        return []
    out = []
    find_all(root, lambda o: (o.get_name() or "") == name, out)
    return out


def actionable(obj):
    try:
        return obj.get_n_actions() > 0
    except Exception as error:  # noqa: BLE001
        if is_transient(error):
            raise Transient(str(error)) from error
        return False


def press(obj):
    """The first action's press; the return is the command's truth."""
    try:
        return obj.do_action(0)
    except Exception as error:  # noqa: BLE001
        if is_transient(error):
            raise Transient(str(error)) from error
        return False


def set_text_of(obj, text):
    """Replace the whole text content through EditableText."""
    try:
        if not obj.is_editable_text():
            return False
        return obj.set_text_contents(text)
    except Exception:  # noqa: BLE001
        return False


def text_of(obj):
    """The entry's text through the Atspi.Text interface. Two forms
    matter, both pinned by the T-567 live probe (and the first by the
    run's recorded lesson): the end offset must be the EXPLICIT
    character count — get_text(0, -1) hangs the WebKitGTK bridge — and
    on at-spi2 2.60's binding the content getter must be called UNBOUND
    through the interface class: obj.get_text(start, end) binds to the
    new API's no-argument interface getter (returns Atspi.Text, never
    content), so the naive call TypeErrors into this function's old
    silent empty read. The flattened get_character_count() is the
    count's working form. A refused read RAISES (the shell caller
    answers its own nonzero rc) — an empty content and a broken read
    must never be indistinguishable (the T-567 r1 P3-4 lesson)."""
    count = obj.get_character_count()
    return Atspi.Text.get_text(obj, 0, count) or ""


def dump(obj, depth=0, max_depth=40):
    try:
        name = obj.get_name() or ""
        role = obj.get_role()
        count = obj.get_child_count()
    except Exception:  # noqa: BLE001
        return
    print("  " * depth + f"{role.value_nick}: {name!r}")
    if depth >= max_depth:
        return
    for i in range(count):
        try:
            child = obj.get_child_at_index(i)
        except Exception:  # noqa: BLE001
            continue
        if child is not None:
            dump(child, depth + 1, max_depth)


def combo_options(obj, index):
    """The Nth combo's option list through the Selection interface."""
    found = matches(obj)
    if index >= len(found):
        return None, []
    combo = found[index]
    options = []
    try:
        count = combo.get_child_count()
        for i in range(count):
            child = combo.get_child_at_index(i)
            if child is not None:
                options.append((i, child.get_name() or ""))
    except Exception:  # noqa: BLE001
        pass
    return combo, options


def select_child_at_index(combo, option_index):
    """Selects the option by its index through the Selection interface.
    The combo's exposed children are NOT the option list on this bridge
    (one empty child), so the pick goes by the option's own index — the
    select's order (Main=0, Copy=1, Empty=2). The database read after
    the send is the truth of which option landed."""
    try:
        sel = combo.get_selection_iface()
        if sel is None:
            return False
        return bool(sel.select_child(option_index))
    except Exception as error:  # noqa: BLE001
        if is_transient(error):
            raise Transient(str(error)) from error
    return False


def main():
    if len(sys.argv) < 2:
        print("usage: a11y-drive.py find|click|click_at|set_text|text|focus|dump ...")
        return 1
    try:
        return run(sys.argv)
    except Transient as error:
        print(f"TRANSIENT: {error}", file=sys.stderr)
        return TRANSIENT
    except Exception as error:  # noqa: BLE001
        import traceback

        traceback.print_exc()
        print(f"ERROR: {error}", file=sys.stderr)
        return 1


def run(argv):
    cmd = argv[1]
    if cmd == "find":
        found = find_with_retry(argv[2])
        if not found:
            print("NO MATCH")
            return 1
        for obj in found:
            names = "<no action iface>"
            if actionable(obj):
                names = [obj.get_action_name(i) for i in range(obj.get_n_actions())]
            print(f"FOUND role={obj.get_role().value_nick} name={obj.get_name()!r} actions={names}")
        return 0
    if cmd == "click":
        return 0 if press_one(argv[2], exact=False) else 1
    if cmd == "click_exact":
        return 0 if press_one(argv[2], exact=True) else 1
    if cmd == "click_at":
        for _ in range(ATTEMPTS):
            try:
                found = matches(argv[2])
                index = int(argv[3])
                if len(found) > index and actionable(found[index]):
                    target = found[index]
                    name = ""
                    try:
                        name = target.get_name() or ""
                    except Exception:  # noqa: BLE001
                        name = "<closed on press>"
                    if press(target):
                        print(f"clicking [{index}] {name!r} -> True")
                        return 0
            except Transient:
                pass
            settle()
        print(f"NO MATCH AT {argv[3]} / NOT PRESSED")
        return 1
    if cmd == "set_text":
        for _ in range(ATTEMPTS):
            try:
                found = matches(argv[2])
                if found:
                    ok = set_text_of(found[0], argv[3])
                    print(f"set_text -> {ok}")
                    return 0 if ok else 2
            except Transient:
                pass
            settle()
        print("NO MATCH")
        return 1
    if cmd == "text":
        found = find_with_retry(argv[2])
        if not found:
            print("NO MATCH")
            return 1
        try:
            print(text_of(found[0]))
        except Exception as error:  # noqa: BLE001
            # rc 4 = the Text iface refused (distinct from NO MATCH):
            # the shell field_value wrapper treats any nonzero rc as a
            # failed read and never compares a verdict line as a value.
            print(f"TEXT READ FAILED: {error}", file=sys.stderr)
            return 4
        return 0
    if cmd == "focus":
        # The exhausted budget answers TWO distinct failure classes
        # (T-573; the D-499 r1 P3-4 gap). A genuine NO MATCH — clean
        # walks completed and the label is absent at budget end —
        # stays rc 1. A bridge that never settled — the transient
        # persisted through the retries (every walk hit the flap, or
        # the last evidence at budget end is a transient), or the
        # label was seen and the press kept hitting the flap — answers
        # rc 3 (TRANSIENT): the exit the scenarios' lesson-8 focus
        # steps document as the tolerated arm (the shell-level a11y
        # wrapper runs the call on up to three fresh processes — two
        # retries — then propagates). Before,
        # both classes printed NO MATCH — a flapping bridge read as
        # "the label never appeared", and the documented rc-3 arm was
        # dead for this call (rc 3 fired only from main's top-level
        # transient handler, which the focus loop's catch prevents).
        seen = 0
        transients = 0
        last_transient = False
        for _ in range(ATTEMPTS):
            last_transient = False
            try:
                found = matches(argv[2])
                if found:
                    seen += 1
                    ok = found[0].grab_focus()
                    print(f"grab_focus -> {ok}")
                    return 0 if ok else 2
            except Transient:
                transients += 1
                last_transient = True
            settle()
        if seen:
            print(
                f"TRANSIENT PERSISTED: the label was seen {seen}x but"
                f" the press kept hitting the bridge flap"
                f" (transient attempts: {transients})"
            )
            return TRANSIENT
        if last_transient:
            print(
                f"TRANSIENT PERSISTED: the budget ended on a transient"
                f" ({transients}/{ATTEMPTS} attempts hit the flap; the"
                f" final walk never completed)"
            )
            return TRANSIENT
        print("NO MATCH")
        return 1
    if cmd == "combo":
        combo, options = combo_options(argv[2], int(argv[3]))
        if combo is None:
            print("NO MATCH")
            return 1
        print(f"options: {options}")
        return 0
    if cmd == "combo_select":
        for _ in range(ATTEMPTS):
            try:
                combo, options = combo_options(argv[2], int(argv[3]))
                if combo is None:
                    print("NO MATCH")
                    return 1
                if select_child_at_index(combo, int(argv[4])):
                    print(f"combo_select -> option {argv[4]}")
                    return 0
            except Transient:
                pass
            settle()
        print("SELECT FAILED")
        return 1
    if cmd == "check":
        # Toggle a check-box only while it is unchecked (a second press
        # would clear it — the state read guards the toggle).
        for _ in range(ATTEMPTS):
            try:
                found = matches_exact(argv[2])
                if found and actionable(found[0]):
                    obj = found[0]
                    checked = obj.get_state_set().contains(Atspi.StateType.CHECKED)
                    if checked:
                        print(f"already checked: {obj.get_name()!r}")
                        return 0
                    if press(obj):
                        print(f"checking {obj.get_name()!r} -> True")
                        return 0
            except Transient:
                pass
            settle()
        print("NO MATCH / NOT CHECKED")
        return 1
    if cmd == "dump":
        root = app_root()
        if root is None:
            print("NO APP")
            return 1
        dump(root, 1)
        return 0
    print(f"unknown command: {cmd}")
    return 1


if __name__ == "__main__":
    sys.exit(main())
