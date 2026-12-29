# CURSORH Desktop Engine — implementation status

The current browser receiver is a protocol/diagnostics view, not a native OS input engine. It cannot inject global keyboard or pointer events or expose a virtual gamepad to games. This document is explicit so the download page does not imply otherwise.

## Required native adapters

- Windows: global input through Windows input APIs; virtual gamepad through a supported virtual HID driver.
- Linux: X11/Wayland-specific input backend with explicit permissions; virtual gamepad through uinput where available.
- macOS: CGEvent input with Accessibility permission; a virtual gamepad requires a separately signed and approved virtual HID driver.

The Android controller's existing WebSocket protocol and pairing contract must be retained when implementing the native host. Each OS adapter must report capability and permission status instead of silently accepting unsupported commands.

No desktop binary is advertised as ready until the native host is implemented, built and tested on its target OS. Release assets are published at https://github.com/dmaximboi/cursorh/releases/latest.
