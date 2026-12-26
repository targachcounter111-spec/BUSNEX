# BUSNEX Android Live GPS

Android-first native companion app for BUSNEX live bus location sharing and viewing.

## Current implementation
- The Android app now includes the BUSNEX Login ID flow, permission-aware trip picker, Start/Stop controls, authenticated GPS upload, and authorized latest-location viewing.
- Uses the existing BUSNEX `clever-service` login endpoint; no separate driver/supervisor role is invented.
- Reads the authenticated profile and uses the dedicated server-side GPS permission/trip RPCs.
- Share and View permissions are independent. A share-only ID does not receive coordinates; a view-only ID cannot start a session.
- Start Trip calls the atomic server RPC before the foreground service begins.
- Location runs through an Android `location` foreground service with an ongoing notification and Stop action.
- Location upload is authenticated with the user's Supabase session token; no service-role key is embedded.
- Token refresh is attempted after an expired JWT response.
- A small bounded offline queue keeps up to 20 recent GPS points; points older than the server's accepted window are discarded rather than shown as live.
- The app refreshes trip/location state periodically. View Location opens an in-app Leaflet/OpenStreetMap view that refreshes the authenticated, permission-filtered GPS point every 20 seconds.
- Server permission is rechecked for every location upload and every map-data refresh. Revoked Share permission stops the local tracker when the server rejects the next update; revoked View permission closes the map on the next refresh.

## Important limitations
- The native tracker is currently a separate Android companion alpha, not yet merged into the existing BUSNEX Counter App/PWA. The web Super Admin GPS controls and monitor are isolated on the feature branch too.
- Android Force Stop, reboot, disabled GPS, revoked OS permission, restrictive vendor battery settings, and prolonged loss of connectivity can interrupt tracking. No app can promise uninterrupted GPS in those conditions.
- The current Android screen is a functional alpha UI, not a polished store release.
- The first GitHub Actions build exposed a Java/Kotlin JVM target mismatch; the Gradle target has been corrected to JVM 17. A fresh post-fix CI result and APK artifact have not yet been verified, and no physical Android device test has been performed.
- iPhone support is intentionally deferred.
- This project directory is isolated on `feature/busnex-live-gps`. It is not part of the production Counter App or current Main Web release.

## Backend migration
`supabase/migrations/202612260001_busnex_live_gps.sql` is a migration draft only. It has NOT been applied to the live Supabase project. The Web permission panel and Android GPS RPCs require this schema to exist on a staging database before end-to-end use.

The Android build is configured for Java/Kotlin JVM 17 to keep the native toolchain targets consistent.

## Build locally
Open this directory in Android Studio, or run:

```bash
gradle -p android-live-tracker :app:assembleDebug
```

The CI workflow `.github/workflows/android-live-gps.yml` performs this build on pushes to the feature branch and uploads the debug APK as an Actions artifact.

## Release gates
1. Review and apply the migration to a disposable/staging Supabase project.
2. Test the four permission combinations (Share/View ON/OFF).
3. Test cross-company and out-of-region denial, permission revocation, session collision, and audit history.
4. Build and install the debug APK on at least one real Android phone.
5. Test screen lock, backgrounding, notification Stop, network loss/reconnect, battery restrictions, and force-stop behavior.
6. Only after explicit user approval, prepare production migration, merge request, and release plan. Never merge/deploy automatically.
