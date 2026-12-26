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
- Map status must distinguish LIVE, DELAYED, STALE, STOPPED, and OFFLINE. Never show old coordinates as live.
- Force Stop, reboot, disabled GPS, revoked permission, battery restrictions, and no network can interrupt tracking; communicate this clearly.

## Android implementation
- Native Android module with Kotlin and Google Play services Fused Location Provider.
- Foreground service type `location`; declare `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`, `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`, and `POST_NOTIFICATIONS` as appropriate.
- Ask for runtime permissions with a clear explanation; start the foreground service from a visible user action.
- Use a persistent notification with Stop action.
- Initial update target: every 15–30 seconds while moving, adjusted for battery and movement. No claim of guaranteed exact cadence.
- Do not request unrestricted background permission unless a reviewed Android version/policy path requires it; foreground location service is the primary user-started tracking model.

## Backend integration — pending reviewed implementation
Proposed dedicated tables:
- `busnex_live_tracking_sessions`: id, company_id, trip_id, bus_id, started_by, started_at, ended_at, status, last_location_at, platform, device label.
- `busnex_live_locations`: id, session_id, company_id, trip_id, latitude, longitude, accuracy_m, speed_mps, heading_deg, captured_at, received_at.
Rules:
- Validate company, active profile, trip, bus, and role/region access server-side.
- Existing roles do not include driver/supervisor as profile roles; initially allow currently authenticated manager/operator/sub-manager accounts, with a separate authorized driver/supervisor account mapping decision before launch.
- Company Manager may see own company's trips. Operator/sub-manager visibility must reuse existing region authorization logic. Super Admin can view all.
- No cross-company writes or reads.
- Atomic start/stop RPC; unique active session per trip.
- Use private Realtime Broadcast channels with authorization, or an RLS-protected location feed. Do not make public tracking URLs.
- No service-role secret in Android APK. Use the signed-in user's short-lived Supabase access token and server-side authorization.
- Set retention, rate limits, accuracy filters, and update cadence after measuring Free Plan usage.

## Test gates
1. Build Android service in isolation.
2. Test on at least one real Android 10+ phone with screen locked and app backgrounded.
3. Test permissions, notification Stop action, no network/reconnect, duplicate session prevention, and manual Stop.
4. Test data authorization using test accounts from separate companies and regions.
5. Only after tests and explicit approval, add a read-only map to the feature branch and open a reviewed PR.
6. No automatic production deployment.
