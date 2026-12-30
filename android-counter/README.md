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
