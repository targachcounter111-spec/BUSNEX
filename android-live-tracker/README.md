# BUSNEX Android Live Tracker (isolated prototype)

This is an isolated Android-native prototype area for BUSNEX background GPS work. It is not connected to production and is not yet a usable BUSNEX release.

## Why native Android
The current Counter App is a PWA. Its service worker cannot guarantee continuous GPS while the app is backgrounded or closed. This prototype uses an Android location foreground service with a persistent notification.

## Prototype scope
- User-visible Start/Stop foreground location service.
- Google Play services Fused Location Provider.
- Persistent notification while tracking.
- Location updates emitted locally for a future authenticated backend adapter.

## Not yet implemented
- BUSNEX login/session handoff.
- Server-side trip authorization and one-active-session enforcement.
- Supabase location upload, offline queue, and private realtime map.
- Signed APK/AAB, Play Store release, and device QA.

Do not install this prototype for operational bus tracking. It is not production-ready.

## Build
Open this directory in Android Studio with Android SDK installed. Resolve Gradle dependencies, then build the debug app. Package ID is a temporary development ID and must be reviewed before distribution.

## Permissions
The app requests precise location and notification permissions. Tracking must be started while the app is visible. Android displays an ongoing notification with a Stop action. Android may interrupt tracking if the user force-stops the app, disables location, revokes permission, or the device applies restrictive battery policies.
