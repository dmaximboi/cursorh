# CURSORH Android

The Android client wraps the existing Vite controller in a Capacitor WebView. It avoids bundling a second browser engine or a duplicate React UI.

## Build

The repository workflow `.github/workflows/android-apk.yml` builds the web assets, generates the Capacitor Android project and uploads a debug APK as a GitHub Actions artifact.

Local requirements: Node.js, Java 21, Android SDK and Android Studio.

```sh
npm install
npm run build
npx cap add android
npx cap sync android
npx cap open android
```

## Release signing

Do not generate a new signing key for every build. The owner must create and securely back up one keystore, then configure GitHub Actions secrets for the base64 keystore, keystore password, key alias and key password before signed release publishing is enabled. Never commit a keystore or passwords.

Android does not permit ordinary third-party apps to silently install APK updates. CURSORH can check releases and download an APK with user-granted file access, but the system installer must receive user confirmation unless the app is deployed under an eligible privileged enterprise/device-owner arrangement.
