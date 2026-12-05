#!/usr/bin/env python3
"""The non-blank oracle of the live-desktop frame (T-561; D-505).

D-479's protocol pin: the live frame must differ from the black root
read — XWayland's root carries NO pixels, so a frame that reads blank
means the grab hit the wrong window or the webview's paint never
reached the X drawable (the D-485 flat-grab class: the final walk's
window grabs came out flat while the a11y tree stayed alive). A
uniform frame has ONE distinct byte; a rendered UI has hundreds — the
Xvfb launcher's FRAME_BLANK_BYTES heuristic (D-466/D-472). The frame
is downscaled to 64x64 grayscale first, so the count reads content,
not per-pixel noise.

D-475 lesson 8 sharpened the gate (the r1 P2-2 review): non-blank is
not "rendered" — the app chrome alone (a toolbar band over an empty
body) reads well above the uniform floor while the grid body never
painted. With --body-from <y> the region below y (the nominal chrome
band: the toolbar and search field live above it, the matrix body
below) is gated by the SAME distinct-byte rule as its own crop, so
the toolbar-only shape fails while a rendered body passes (the r1
calibration: a rendered 1330x887 frame read 91 distinct full-window
and 81 in the y>=100 body; a toolbar-only synthetic read 36 full and
~1 in the body).

Usage:
  frame_check.py <png> [--body-from <y>]
  frame_check.py --self-test

Exit status: 0 — non-blank (every gated region); 1 — blank (the
region named on stderr); 2 — the read itself failed / bad usage.
Falsifiability: --self-test builds a uniform and a patterned image in
memory and requires the oracle to answer 1 and 0 — the mutation the
D-505 entry records; a uniform PNG must answer 1, a rendered frame 0.
"""

import sys

from PIL import Image

SCALE = (64, 64)
MIN_DISTINCT = 16


def distinct_bytes_img(img: Image.Image) -> int:
    """The count of distinct grayscale values in the downscaled image."""
    return len(set(img.convert("L").resize(SCALE).tobytes()))


def distinct_bytes(path: str) -> int:
    """The count of distinct grayscale values in the downscaled frame."""
    return distinct_bytes_img(Image.open(path))


def body_crop(img: Image.Image, y0: int) -> Image.Image:
    """The region below the nominal chrome band (the matrix body)."""
    return img.crop((0, y0, img.width, img.height))


def selftest() -> int:
    """The oracle's own pin: uniform must fail, patterned must pass —
    and the threshold literal must stay 16, the frozen Xvfb launcher's
    FRAME_BLANK_BYTES (scripts/real-ipc-session.sh, D-466/D-472's
    heuristic — the r2 P3-3 lesson: a drifted floor would keep this
    selftest green while the oracle loosened)."""
    if MIN_DISTINCT != 16:
        print(
            "SELFTEST FAIL: MIN_DISTINCT drifted from the launcher's frozen 16"
            " (FRAME_BLANK_BYTES, D-466/D-472)",
            file=sys.stderr,
        )
        return 1
    uniform = Image.new("RGB", (1330, 887), (255, 255, 255))
    patterned = Image.new("RGB", (1330, 887))
    px = patterned.load()
    for y in range(887):
        v = (y * 7) % 256
        for x in range(1330):
            px[x, y] = (v, (v + 40) % 256, (v + 80) % 256)
    toolbar_only = uniform.copy()
    tb = toolbar_only.load()
    for y in range(0, 100):
        for x in range(1330):
            tb[x, y] = ((x * 3) % 256, 64, 96)  # a busy chrome band, dead body
    failures = 0
    if distinct_bytes_img(uniform) >= MIN_DISTINCT:
        print("SELFTEST FAIL: the uniform image read non-blank", file=sys.stderr)
        failures += 1
    if distinct_bytes_img(patterned) < MIN_DISTINCT:
        print("SELFTEST FAIL: the patterned image read blank", file=sys.stderr)
        failures += 1
    if distinct_bytes_img(body_crop(toolbar_only, 100)) >= MIN_DISTINCT:
        print("SELFTEST FAIL: the toolbar-only body read non-blank", file=sys.stderr)
        failures += 1
    if distinct_bytes_img(body_crop(patterned, 100)) < MIN_DISTINCT:
        print("SELFTEST FAIL: the patterned body read blank", file=sys.stderr)
        failures += 1
    if failures:
        return 1
    print("selftest: uniform fails, patterned passes, toolbar-only body fails")
    return 0


def main() -> int:
    args = sys.argv[1:]
    if args and args[0] == "--self-test":
        if len(args) != 1:
            print("usage: frame_check.py --self-test", file=sys.stderr)
            return 2
        return selftest()
    body_from = None
    if len(args) == 3 and args[1] == "--body-from":
        try:
            body_from = int(args[2])
        except ValueError:
            body_from = -1
    if len(args) != 1 and body_from is None:
        print("usage: frame_check.py <png> [--body-from <y>] | --self-test", file=sys.stderr)
        return 2
    if body_from is not None and body_from < 0:
        print("FAIL: --body-from must be a non-negative pixel row", file=sys.stderr)
        return 2
    try:
        img = Image.open(args[0])
    except Exception as error:  # noqa: BLE001
        print(f"FAIL: the frame read failed: {error}", file=sys.stderr)
        return 2
    count = distinct_bytes_img(img)
    print(f"frame bytes: {count} distinct at {SCALE[0]}x{SCALE[1]} gray")
    if count < MIN_DISTINCT:
        print(
            f"FAIL: the frame is blank ({count} distinct bytes < {MIN_DISTINCT})"
            " — the D-485 flat-grab class (the paint never reached the X drawable)",
            file=sys.stderr,
        )
        return 1
    if body_from is not None:
        body_count = distinct_bytes_img(body_crop(img, body_from))
        print(f"body bytes (y>={body_from}): {body_count} distinct at {SCALE[0]}x{SCALE[1]} gray")
        if body_count < MIN_DISTINCT:
            print(
                f"FAIL: the body region below y={body_from} is blank"
                f" ({body_count} distinct bytes < {MIN_DISTINCT}) — the D-475 lesson-8"
                " shape: the chrome painted, the grid body never did",
                file=sys.stderr,
            )
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
