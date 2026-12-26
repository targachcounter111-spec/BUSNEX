# BUSNEX Live GPS Tracking — Android-first implementation

## Production safety
- All work stays on `feature/busnex-live-gps`.
- Production `main`, Vercel production deployment, booking, seats, tickets, billing, login, and current Supabase schema remain untouched.
- No production database migration, Edge Function deployment, or main-branch merge is included in this phase.

## Current system inspection
- Existing Counter App is a static PWA with a web manifest and service worker.
- A PWA/service worker cannot provide reliable continuous GPS after the app is backgrounded or closed.
- Existing data model includes companies, profiles, buses, routes, and trips. Profiles currently have roles: super_admin, company_manager, counter_operator, nb_sub_manager, dhaka_sub_manager. Driver/supervisor identities are not yet represented as separate profile roles in the inspected schema.
- Existing trip fields include company_id, bus_id, route_id, departure_time, status, supervisor_name, supervisor_phone, and coach_number.

## Super Admin-controlled permissions
- The detailed permission contract is in `docs/live-gps-permission-model.md`.
- Every non-Super Admin profile starts with Share Location OFF and View Live Location OFF.
- Super Admin grants Share and View independently per login ID. Existing roles never imply GPS access.
- A person physically on the bus (driver, supervisor, or manager) must use an existing authorized BUSNEX login ID for phase one; trip supervisor text fields are not authentication.
- The server enforces both permissions on session start/location upload and on map reads/private Realtime subscriptions. UI-only checks are insufficient.
- GPS permissions never bypass company, region, or `busnex_can_access_trip_region(trip_id)` rules. Revocation must stop further sharing/viewing promptly and be audited.

## Phase 1: Android only
- Deliver an Android-native location foreground service first; defer iOS entirely.
- Driver, supervisor, or manager physically on the bus can start an authorized trip from the Android app.
- Start action must occur while the app is visible and after precise location permission is granted.
- Android service displays an ongoing notification while sharing location.
- Screen lock and ordinary app backgrounding should continue location updates, subject to Android OS/device restrictions.
- Stop Trip explicitly ends tracking and records stopped_at.
- One active tracker per trip; a second device must be blocked or explicitly take over through a server-validated action.
- If internet drops, keep a bounded local queue of timestamped locations and sync when online.
- Map status must distinguish LIVE, DELAYED, STALE, WAITING GPS, and STOPPED. A missing or old coordinate must never be presented as live; temporary network loss is shown in the Android foreground notification.
- Force Stop, reboot, disabled GPS, revoked permission, battery restrictions, and no network can interrupt tracking; communicate this clearly.

## Android implementation
- Native Android module with Kotlin and Google Play services Fused Location Provider.
- Android viewer opens a map screen that polls the authenticated, permission-filtered trip RPC every 20 seconds and updates the bus marker without requiring a Google Maps API key.
- Super Admin Web monitor includes an OpenStreetMap/Leaflet live map and refreshes active sessions every 20 seconds; the permission table shows account, role, counter/region, independent Share/View switches, and last-change time.
- Foreground service type `location`; declare `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`, `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`, and `POST_NOTIFICATIONS` as appropriate.
- Ask for runtime permissions with a clear explanation; start the foreground service from a visible user action.
- Use a persistent notification with Stop action.
- Initial update target: every 15–30 seconds while moving, adjusted for battery and movement. No claim of guaranteed exact cadence.
- Do not request unrestricted background permission unless a reviewed Android version/policy path requires it; foreground location service is the primary user-started tracking model.

## Backend implementation in feature branch
- Canonical schema/RLS draft: `supabase/migrations/202612260001_busnex_live_gps.sql`.
- Dedicated tables: `busnex_live_gps_permissions`, `busnex_live_gps_permission_audit`, `busnex_live_tracking_sessions`, and `busnex_live_locations`.
- Every non-Super Admin profile defaults to Share OFF and View OFF (absence of a permission row is treated as OFF).
- Super Admin permission changes go through `busnex_gps_set_permissions`; audit history is written by a database trigger.
- Android uses `clever-service` for the same BUSNEX Login ID/password flow, then authenticated GPS RPCs: `busnex_gps_get_my_permissions`, `busnex_gps_list_my_trips`, `busnex_gps_start_trip`, `busnex_gps_update_location`, and `busnex_gps_stop_trip`.
- Web Super Admin monitor uses `busnex_gps_list_authorized_trips` and `busnex_gps_admin_stop_session`.
- All session/location writes are server RPC-only. RLS allows location reads only where View permission and existing company/region access both pass.
- No public map URLs, anonymous location reads, or service-role secrets in the APK. Current clients poll authenticated RPCs; private Realtime is not enabled in this phase.
- Abandoned sessions are auto-closed when a new Start Trip is requested after 5 minutes without a fresh location.
- The migration is still a draft and has NOT been applied to production or staging. Review and staging tests are required before it can be used end-to-end.
- No driver/supervisor profile roles are added. Driver, supervisor, or manager on the bus uses an existing authorized BUSNEX ID.

## Test gates
1. Confirm GitHub Actions Android debug build succeeds and inspect its APK artifact. (Not yet verified.)
2. Test on at least one real Android 10+ phone with screen locked and app backgrounded.
3. Test permissions, notification Stop action, no network/reconnect, duplicate session prevention, and manual Stop.
4. Test data authorization using test accounts from separate companies and regions.
5. Only after staging and physical-device tests, prepare a reviewed PR for production migration and app release.
6. The Android and Web map code is implemented on the feature branch, but neither the migration nor the web app has been deployed; no real-device GPS test has been performed.
7. No automatic production deployment.

