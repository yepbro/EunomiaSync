#!/usr/bin/env python3
"""The window-scoped frame grab of the live-desktop family (T-561;
D-505; the protocol is D-479 reading 4): XWayland's root window
carries NO pixels (an ffmpeg x11grab root read comes out black) and
org.gnome.Shell.Screenshot is AccessDenied to non-shell callers, while
the freedesktop portal Screenshot works but RE-ASKS permission
mid-session with a modal parked over the app window — so the grab
reads the app window's OWN X11 window (the app under GDK_BACKEND=x11
is an X11 client) through a ctypes-Xlib XGetImage of the whole
drawable: no portal, no dialogs, no root reads.

Usage: xgetimage.py <win-id-hex> <out.png>

Exit status: 0 — the frame saved; nonzero names the refusal on
stdout/stderr. Needs python3-pil for the PNG encode.
"""

import ctypes
import ctypes.util
import sys

from PIL import Image


class XImage(ctypes.Structure):
    # The field layout follows /usr/include/X11/Xlib.h's XImage (verified
    # at this header, the r1 P3-1 review): after bytes_per_line comes
    # int bits_per_pixel, then (LP64 padding) the masks — an earlier
    # revision mislabeled that slot "visual"; the offsets never moved
    # (a pointer and int+pad share the width), but the name lied.
    _fields_ = [
        ("width", ctypes.c_int),
        ("height", ctypes.c_int),
        ("xoffset", ctypes.c_int),
        ("format", ctypes.c_int),
        ("data", ctypes.c_void_p),
        ("byte_order", ctypes.c_int),
        ("bitmap_unit", ctypes.c_int),
        ("bitmap_bit_order", ctypes.c_int),
        ("bitmap_pad", ctypes.c_int),
        ("depth", ctypes.c_int),
        ("bytes_per_line", ctypes.c_int),
        ("bits_per_pixel", ctypes.c_int),
        ("_pad", ctypes.c_int),
        ("red_mask", ctypes.c_ulong),
        ("green_mask", ctypes.c_ulong),
        ("blue_mask", ctypes.c_ulong),
        ("obdata", ctypes.c_void_p),
        ("funcs", ctypes.c_void_p * 0),  # the function table trails; unread
    ]


def grab(win_id: int, out_path: str) -> None:
    x11 = ctypes.cdll.LoadLibrary(ctypes.util.find_library("X11"))
    x11.XOpenDisplay.restype = ctypes.c_void_p
    x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
    x11.XGetImage.restype = ctypes.POINTER(XImage)
    x11.XGetImage.argtypes = [
        ctypes.c_void_p,
        ctypes.c_ulong,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_uint,
        ctypes.c_uint,
        ctypes.c_ulong,
        ctypes.c_int,
    ]
    x11.XGetGeometry.restype = ctypes.c_int
    x11.XGetGeometry.argtypes = [
        ctypes.c_void_p,
        ctypes.c_ulong,
        ctypes.POINTER(ctypes.c_ulong),
        ctypes.POINTER(ctypes.c_int),
        ctypes.POINTER(ctypes.c_int),
        ctypes.POINTER(ctypes.c_uint),
        ctypes.POINTER(ctypes.c_uint),
        ctypes.POINTER(ctypes.c_uint),
        ctypes.POINTER(ctypes.c_uint),
    ]
    x11.XDestroyImage.restype = None
    x11.XDestroyImage.argtypes = [ctypes.POINTER(XImage)]

    display = x11.XOpenDisplay(None)
    if not display:
        raise SystemExit("FAIL: XOpenDisplay(None) — DISPLAY unset or unreachable")
    root = ctypes.c_ulong(0)
    x_ret = ctypes.c_int(0)
    y_ret = ctypes.c_int(0)
    w_ret = ctypes.c_uint(0)
    h_ret = ctypes.c_uint(0)
    border = ctypes.c_uint(0)
    depth = ctypes.c_uint(0)
    if (
        x11.XGetGeometry(
            display, win_id, ctypes.byref(root), ctypes.byref(x_ret), ctypes.byref(y_ret),
            ctypes.byref(w_ret), ctypes.byref(h_ret), ctypes.byref(border), ctypes.byref(depth),
        )
        == 0
    ):
        raise SystemExit(f"FAIL: XGetGeometry refused the window 0x{win_id:x}")
    # ZPixmap = 2; the whole drawable; plane_mask all planes.
    image = x11.XGetImage(
        display, win_id, 0, 0, w_ret.value, h_ret.value,
        ~ctypes.c_ulong(0).value & 0xFFFFFFFFFFFFFF, 2,
    )
    if not image or not image.contents.data:
        raise SystemExit(f"FAIL: XGetImage returned nothing for 0x{win_id:x}")
    img = image.contents
    width, height, bpl = img.width, img.height, img.bytes_per_line
    if img.bits_per_pixel != 32:
        # The decode below assumes 4 bytes per pixel; anything else would
        # write a corrupt PNG — refuse loudly instead (the r1 P3-1 lesson).
        raise SystemExit(
            f"FAIL: unexpected bits_per_pixel {img.bits_per_pixel} for 0x{win_id:x}"
        )
    raw = ctypes.string_at(img.data, bpl * height)
    # 24-bit ZPixmap: 4 bytes per pixel (BGRX LSBFirst, RGBX MSBFirst).
    pixels = bytearray(width * height * 3)
    r_mask, g_mask, b_mask = img.red_mask, img.green_mask, img.blue_mask
    for row in range(height):
        base_in = row * bpl
        base_out = row * width * 3
        line = raw[base_in : base_in + width * 4]
        if r_mask == 0xFF0000:  # BGRX in memory (LSBFirst): B G R X
            pixels[base_out : base_out + width * 3] = bytearray(
                b for i in range(0, width * 4, 4) for b in (line[i + 2], line[i + 1], line[i])
            )
        elif r_mask == 0xFF:  # RGBX in memory
            pixels[base_out : base_out + width * 3] = bytearray(
                b for i in range(0, width * 4, 4) for b in (line[i], line[i + 1], line[i + 2])
            )
        else:
            raise SystemExit(f"FAIL: unexpected pixel masks r={r_mask:#x} g={g_mask:#x} b={b_mask:#x}")
    x11.XDestroyImage(image)
    x11.XCloseDisplay.argtypes = [ctypes.c_void_p]
    x11.XCloseDisplay(display)
    Image.frombytes("RGB", (width, height), bytes(pixels)).save(out_path)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print("usage: xgetimage.py <win-id-hex> <out.png>", file=sys.stderr)
        raise SystemExit(2)
    grab(int(sys.argv[1], 16), sys.argv[2])
