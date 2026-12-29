# CURSORH Native Desktop Engine

This Rust executable is the native receiver for CURSORH Mobile.

## Implemented in this first native build
- Starts a local pairing HTTP/WebSocket service on port 47832.
- Prints a short-lived single-use QR code and pairing PIN.
- Stores a SHA-256 hash of the PIN, enforces a five-attempt lockout and issues a random device bearer token.
- Authenticates controller WebSocket sessions and rejects repeated input sequence numbers.
- Performs native relative mouse movement, mouse buttons, scrolling, keyboard down/up, text entry and common shortcuts through Enigo.
- Explicitly reports virtual gamepad and media-key commands as unsupported instead of pretending they work.

## Pairing and security
The phone and desktop must be able to reach each other over a local network. The QR code contains the engine's local endpoint, so users do not manually select Bluetooth or configure an address. This initial transport uses local HTTP/WebSocket with hashed one-time PINs and random bearer tokens. It is not encrypted end-to-end and must not be described as secure against an attacker on the same network. Certificate-pinned TLS or an authenticated Noise session is required before claiming encrypted transport.

## Platform notes
- Windows: allow CURSORH through the private-network firewall prompt.
- macOS: grant Accessibility permission if requested.
- Linux: default build targets X11. Wayland support is not guaranteed in this first build.

Build with Rust stable using cargo build --release. GitHub Actions builds separate native executables for Windows, Linux and macOS.

Build status is tracked by the repository's native multi-platform CI workflow.
