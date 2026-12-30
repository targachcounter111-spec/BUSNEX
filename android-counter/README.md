# BUSNEX Counter Android APK

This is a separate Android wrapper project. It loads the existing production Counter App at:

https://busnex.vercel.app/counter-app/

It does not copy or reimplement ticketing rules, permissions, reservations, seat states, billing, or Supabase access. Those remain on the existing BUSNEX application and backend, so Web and Android continue using the same system.

## Build

The GitHub Actions workflow builds a debug APK for device testing. Debug APKs are suitable for initial sideload testing only. Before broad distribution, create a stable private release keystore and build a signed release APK. Keep the keystore private and back it up safely; future APK updates must use the same signing key and application ID.

## Important

- Internet connection is required for live BUSNEX operations.
- The wrapper does not store credentials separately; login/session behavior is provided by the existing web app and Android WebView.
- The APK has a separate Android installation identity, while the existing PWA and web links remain unchanged.
- Do not merge this project into production or advertise an APK download until the Android build and real-device workflow tests pass.


## Signed public releases and update checks

The signed release workflow is `.github/workflows/android-counter-release.yml`. Before using it, configure these GitHub Actions repository secrets under Settings → Secrets and variables → Actions:

- `BUSNEX_KEYSTORE_BASE64`: base64 text of the private JKS keystore
- `BUSNEX_STORE_PASSWORD`: keystore password
- `BUSNEX_KEY_PASSWORD`: private key password
- `BUSNEX_KEY_ALIAS`: `busnex-release`

Never commit the keystore, passwords, or base64 keystore text to the repository.

Run the workflow manually with a new version name, a strictly increasing Android version code, and a unique tag such as `android-v1.0.1`. It publishes a direct `BUSNEX-Counter.apk` asset on the GitHub Release page.

The Android app checks the latest GitHub release on startup. When a newer version is published with the `BUSNEX_VERSION_CODE=<number>` release-body marker and the `BUSNEX-Counter.apk` asset, it prompts the user, downloads the APK, and opens Android's installer. Android still requires the user to approve the install; silent installation is not allowed for an ordinary sideloaded app.

The initial signed release must be installed once. Existing debug/test installations may need to be uninstalled first because Android will reject an update when the signing certificate differs. Uninstalling removes only local app/session data; BUSNEX business records remain in the existing backend.
