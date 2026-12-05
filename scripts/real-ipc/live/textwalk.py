#!/usr/bin/env python3
"""The static-text walk of the WebKitGTK a11y tree (T-561; D-505).

D-475 lesson 7 (the Xvfb observation): the bridge names NO plain text —
<span>/<p>/<td> content carries no accessible name, and the Xvfb smoke
drivers fell back to tesseract OCR. This walk (ported from the T-549
live-desktop task-local form into the committed live family) answers
the question the name-based lookups cannot: does the tree hold the
plain-text nodes at all, and does the Atspi.Text interface carry their
content (what a real screen reader reads)? On the live desktop the
recorded answer was: static text exists ONLY where the app rendered
visually-hidden spans; bare block text exposes empty nodes (D-485
fact 3) — this walk is the evidence recorder for re-checking that.

Every accessible prints as: <indent><role> name=<name!r> text=<content!r>
(content bounded to 70 chars, newlines folded). Modes:

  app       — walk the eunomia-sync application only (default)
  desktop   — walk EVERY application on the a11y bus (answers where a
              lost dialog's subtree went, if anywhere)

The Text read uses the T-567-verified unbound form
(Atspi.Text.get_text(obj, 0, count) — the naive bound call TypeErrors
into a silent empty read on this binding) with the EXPLICIT character
count, never get_text(0, -1) — that form hangs the WebKitGTK bridge
(D-472 lesson 3). A node whose Text read refuses contributes no text
(the walk records the tree's shape; it is an evidence recorder, not an
oracle — the callers gate on its exit status, never on content).

AT_SPI_BUS_ADDRESS must point at the session's a11y bus (the live walk
resolves it; the Xvfb launcher exports it).
"""

import sys

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi  # noqa: E402

APP_NAME = "eunomia-sync"
TEXT_BUDGET = 70
READ_CAP = 4000
WALK_DEPTH = 40


def text_of(obj) -> str:
    """The node's Atspi.Text content, bounded; '' when the node does not
    expose Text or the read refuses. The interfaces gate (one cheap bus
    read) comes FIRST: a flattened get_character_count() on a non-Text
    node makes the bridge log impl_get_CharacterCount CRITICALs into
    the app's own log (observed in this task's first live run — the
    T-549 walk never tripped it only because its probing form never
    reached the bus call, the same dead read T-567 later found). The
    content read itself is the T-567-verified unbound form
    (Atspi.Text.get_text(obj, 0, count) — the naive bound call
    TypeErrors into a silent empty read on this binding) with the
    EXPLICIT character count, never get_text(0, -1) — that form hangs
    the WebKitGTK bridge (D-472 lesson 3)."""
    try:
        ifaces = obj.get_interfaces()
        if "Text" not in ifaces:
            return ""
        count = obj.get_character_count()
        if count <= 0:
            return ""
        content = Atspi.Text.get_text(obj, 0, min(count, READ_CAP)) or ""
        return " ".join(content.split())[:TEXT_BUDGET]
    except Exception:  # noqa: BLE001
        return ""


def walk(obj, depth, out, stats):
    try:
        name = obj.get_name() or ""
        role = obj.get_role()
        count = obj.get_child_count()
    except Exception:  # noqa: BLE001
        return
    nick = role.value_nick
    content = text_of(obj)
    stats[nick] = stats.get(nick, 0) + 1
    if content:
        stats["__text__"] = stats.get("__text__", 0) + 1
    out.append("  " * depth + f"{nick} name={name!r} text={content!r}")
    if depth >= WALK_DEPTH:
        return
    for i in range(count):
        try:
            child = obj.get_child_at_index(i)
        except Exception:  # noqa: BLE001
            continue
        if child is not None:
            walk(child, depth + 1, out, stats)


def app_roots(need_name=True):
    """The walk's roots: the eunomia-sync application nodes (app mode)
    or every application on the bus (desktop mode). The live bus can
    hold up to two eunomia-sync nodes (D-485; one in this task's own
    minimal session) — the app-mode walk records EVERY eunomia-sync
    root, so a second (stub) node would stay visible in the evidence."""
    desktop = Atspi.get_desktop(0)
    roots = []
    for i in range(desktop.get_child_count()):
        try:
            app = desktop.get_child_at_index(i)
            name = app.get_name()
        except Exception:  # noqa: BLE001
            continue
        if not need_name or name == APP_NAME:
            roots.append((name, app))
    return roots


def main() -> int:
    mode = sys.argv[1] if len(sys.argv) > 1 else "app"
    if mode not in ("app", "desktop"):
        print(f"usage: {sys.argv[0]} [app|desktop]", file=sys.stderr)
        return 2
    roots = app_roots(need_name=(mode != "desktop"))
    if mode == "app" and not roots:
        print("NO APP")
        return 1
    out: list[str] = []
    stats: dict[str, int] = {}
    for name, root in roots:
        if mode == "desktop":
            out.append(f"=== application {name!r} ===")
        walk(root, 1 if mode == "desktop" else 0, out, stats)
    print("\n".join(out))
    print("=== role counts ===")
    for key in sorted(stats):
        if not key.startswith("__"):
            print(f"{key}: {stats[key]}")
    print(f"nodes carrying text content: {stats.get('__text__', 0)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
