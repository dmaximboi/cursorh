# CURSORH Android

The Android client packages the shared lightweight controller UI in Capacitor.

## Build
The Android workflow creates the native Capacitor project, applies camera permission and local-engine network access, then builds the APK.

## Persistent release signing (recommended before production updates)
Create one signing key and keep a secure offline backup. Never commit the keystore or its passwords.

```sh
keytool -genkeypair -v -keystore cursorh-release.jks -alias cursorh -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 cursorh-release.jks > cursorh-release.base64
```

Add these four GitHub Actions repository secrets once:
- CURSORH_KEYSTORE_BASE64 (contents of cursorh-release.base64)
- CURSORH_KEYSTORE_PASSWORD
- CURSORH_KEY_ALIAS (cursorh, unless another alias was chosen)
- CURSORH_KEY_PASSWORD

When those secrets exist, CI signs a release APK with that persistent key. Without them, CI produces a debug-signed APK for testing. Debug builds from separate hosted runners are not guaranteed to share a signing identity and are not a safe in-place update channel.

Android does not allow ordinary apps to silently install their own updates. The system installer still asks the user to approve an APK update unless the device is managed under an eligible device-owner/enterprise policy.
