"""The window-close sender of the real-IPC smoke scenarios (T-540).

The §9.4 close road (the mid-run close-confirmation ask) starts with the
window manager's polite close: a WM_PROTOCOLS ClientMessage carrying
WM_DELETE_WINDOW — the one synthetic X11 event GTK honors by contract
(it is how every real WM asks a window to close). The smoke session
runs under bare Xvfb with no window manager, so the scenario sends the
message itself, straight to the app's top-level window.

Usage:
  wm-close.py <window-id>   # 0x… (decimal also accepted)

Exit status: 0 — the message was sent (and the window was verified to
list WM_DELETE_WINDOW in its WM_PROTOCOLS first); nonzero names the
failure on stderr. The message's DELIVERY is not this script's truth —
the scenario's oracle is the §9.4 ask that follows (the confirmation
dialog in the accessibility tree); a window that closes without the ask
(a sync-free close) is the app exiting, which the scenario detects by
the tree disappearing.
"""

import ctypes
import ctypes.util
import os
import sys

CLIENT_MESSAGE = 33
ANY_PROPERTY_TYPE = 0


class ClientMessageData(ctypes.Union):
    _fields_ = [
        ("b", ctypes.c_char * 20),
        ("s", ctypes.c_short * 10),
        ("l", ctypes.c_long * 5),
    ]


class XClientMessageEvent(ctypes.Structure):
    _fields_ = [
        ("type", ctypes.c_int),
        ("serial", ctypes.c_ulong),
        ("send_event", ctypes.c_int),
        ("display", ctypes.c_void_p),
        ("window", ctypes.c_ulong),
        ("message_type", ctypes.c_ulong),
        ("format", ctypes.c_int),
        ("data", ClientMessageData),
    ]


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: wm-close.py <window-id>", file=sys.stderr)
        return 1
    try:
        window = int(sys.argv[1], 0)
    except ValueError:
        print(f"FAIL: not a window id: {sys.argv[1]!r}", file=sys.stderr)
        return 1

    try:
        x11 = ctypes.CDLL(ctypes.util.find_library("X11"))
    except OSError as error:
        print(f"FAIL: cannot load libX11: {error}", file=sys.stderr)
        return 1

    x11.XOpenDisplay.restype = ctypes.c_void_p
    x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
    display = x11.XOpenDisplay(os.environ.get("DISPLAY", "").encode())
    if not display:
        print(f"FAIL: XOpenDisplay failed for {os.environ.get('DISPLAY', '')!r}", file=sys.stderr)
        return 1

    # Every call that takes or returns the Display pointer is declared
    # (restype + argtypes): ctypes converts UNdeclared integer
    # arguments to C int, and a 64-bit Display* would be truncated at
    # the undeclared boundary on a PIE/ASLR build — a latent hard
    # failure this host's low allocations happened to mask.
    x11.XInternAtom.restype = ctypes.c_ulong
    x11.XInternAtom.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]
    x11.XGetWindowProperty.restype = ctypes.c_int
    x11.XGetWindowProperty.argtypes = [
        ctypes.c_void_p,  # display
        ctypes.c_ulong,  # window
        ctypes.c_ulong,  # property
        ctypes.c_long,  # long_offset
        ctypes.c_long,  # long_length
        ctypes.c_int,  # delete (Bool)
        ctypes.c_ulong,  # req_type (AnyPropertyType)
        ctypes.POINTER(ctypes.c_ulong),  # actual_type_return
        ctypes.POINTER(ctypes.c_int),  # actual_format_return
        ctypes.POINTER(ctypes.c_ulong),  # nitems_return
        ctypes.POINTER(ctypes.c_ulong),  # bytes_after_return
        ctypes.POINTER(ctypes.POINTER(ctypes.c_ubyte)),  # prop_return
    ]
    x11.XFree.restype = ctypes.c_int
    x11.XFree.argtypes = [ctypes.c_void_p]
    x11.XFlush.restype = ctypes.c_int
    x11.XFlush.argtypes = [ctypes.c_void_p]
    x11.XCloseDisplay.restype = ctypes.c_int
    x11.XCloseDisplay.argtypes = [ctypes.c_void_p]
    x11.XSendEvent.restype = ctypes.c_int
    x11.XSendEvent.argtypes = [
        ctypes.c_void_p,
        ctypes.c_ulong,
        ctypes.c_int,
        ctypes.c_ulong,
        ctypes.POINTER(XClientMessageEvent),
    ]
    wm_protocols = x11.XInternAtom(display, b"WM_PROTOCOLS", False)
    wm_delete = x11.XInternAtom(display, b"WM_DELETE_WINDOW", False)
    if not wm_protocols or not wm_delete:
        print("FAIL: XInternAtom refused a protocol atom", file=sys.stderr)
        return 1

    # The preflight: the window must list WM_DELETE_WINDOW in its
    # WM_PROTOCOLS, or the message would be silently dropped (a window
    # that never agreed to the protocol) and the scenario would hang on
    # an ask that cannot come.
    actual_type = ctypes.c_ulong()
    actual_format = ctypes.c_int()
    nitems = ctypes.c_ulong()
    bytes_after = ctypes.c_ulong()
    prop = ctypes.POINTER(ctypes.c_ubyte)()
    result = x11.XGetWindowProperty(
        display,
        ctypes.c_ulong(window),
        wm_protocols,
        0,
        1024,
        False,
        ANY_PROPERTY_TYPE,
        ctypes.byref(actual_type),
        ctypes.byref(actual_format),
        ctypes.byref(nitems),
        ctypes.byref(bytes_after),
        ctypes.byref(prop),
    )
    supports_delete = False
    if result == 0 and nitems.value > 0 and prop:
        # The property's format is 32 (atoms); read them as the array
        # the format names (c_long on the platform's X11 ABI).
        atoms = ctypes.cast(prop, ctypes.POINTER(ctypes.c_ulong))
        supports_delete = any(atoms[i] == wm_delete for i in range(nitems.value))
        x11.XFree(prop)
    if not supports_delete:
        print(
            f"FAIL: window {window:#x} does not list WM_DELETE_WINDOW in WM_PROTOCOLS",
            file=sys.stderr,
        )
        return 1

    event = XClientMessageEvent()
    event.type = CLIENT_MESSAGE
    event.display = display
    event.window = window
    event.message_type = wm_protocols
    event.format = 32
    event.data.l[0] = wm_delete
    event.data.l[1] = 0  # CurrentTime

    sent = x11.XSendEvent(display, window, False, 0, ctypes.byref(event))
    x11.XFlush(display)
    x11.XCloseDisplay(display)
    if sent == 0:
        print(f"FAIL: XSendEvent to {window:#x} was refused", file=sys.stderr)
        return 1
    print(f"[wm-close] WM_DELETE_WINDOW sent to {window:#x}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
