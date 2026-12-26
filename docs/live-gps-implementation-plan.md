# BUSNEX Live GPS Tracking — isolated implementation plan

## Safety boundary
- Work only on `feature/busnex-live-gps`; production `main` is untouched.
- Do not modify booking, seats, billing, authentication, existing Edge Functions, or existing RLS policies as part of GPS work.
- Do not run database migrations or deploy to production without a separately reviewed change.
- The current Counter App is a static PWA (HTML/CSS/ES modules + service worker), not a native Android/iOS app. A service worker cannot provide reliable continuous GPS tracking after the app is backgrounded or closed.

## Product behavior
1. An authenticated, active user physically on the bus may start tracking for a trip they are authorized to access: driver, supervisor, or manager.
2. One active tracking session per trip/bus at a time. The session records the initiating user and role.
3. The tracker continues in the background where the OS permits it. The app displays a persistent/visible tracking state and a clear Stop Trip action.
4. Stop Trip ends the session. No location is collected outside an explicitly started trip.
5. Counter Web and Counter App show only locations the signed-in user is authorized to view for their company and schedule region.
6. Location freshness is explicit: live, delayed, stale, stopped, or unavailable. Never present a last-known point as live.
7. If connectivity is lost, queue a bounded number of timestamped points locally and upload them after reconnection; the map must still show the point's original timestamp.
8. Do not expose a public tracking URL or allow cross-company access.

## Required native clients
- Android: native foreground location service with persistent notification, runtime permission flow, Android foreground-service location declarations, battery-optimization guidance, secure session handling.
- iOS: Core Location background location capability and authorization flow; respect OS suspension/termination behavior. Force-quit, revoked permission, low battery, and disabled network can stop updates. Never promise uninterruptible tracking.
- Evaluate a shared native framework (Capacitor with a maintained native background-geolocation plugin, or a small native module) only after checking current plugin maintenance, license, platform support, and required paid entitlements. The current PWA alone is insufficient.

## Backend design (proposal only; no schema changes made)
- Dedicated tables: `busnex_live_tracking_sessions` and `busnex_live_locations`.
- Session fields: id, company_id, trip_id, bus_id, started_by, started_by_role, started_at, ended_at, status, device/platform metadata.
- Location fields: session_id, company_id, trip_id, latitude, longitude, accuracy_m, speed_mps, heading_deg, captured_at, received_at.
- Enforce company and trip-region access in database policies and server-side RPCs. Users must not be able to write for another company, arbitrary bus, or unauthorized trip.
- Use an RPC to start/stop sessions atomically and prevent duplicate active sessions. Validate the user's role, active status, company, trip access, and bus/trip relationship server-side.
- Realtime should broadcast only authorized location changes. Keep retention and rate limits to control Free Plan usage.
- Never put service-role credentials in mobile/web clients.

## Initial conservative operating profile
- Location update target: every 15–30 seconds while moving, and slower while stationary, subject to OS delivery and battery.
- Store only meaningful movement/time updates; cap accuracy and update frequency.
- Start with one test bus and dedicated test trip, then test two phones and both platforms.
- Estimate actual Supabase Realtime/storage use before enabling multiple fleets. Free tier is a test starting point, not a guarantee of permanent zero cost.

## Delivery gates
1. Inspect current schema, roles, trips, buses, RLS, and existing auth flows read-only.
2. Build isolated native proof-of-concept without changing the current PWA or production.
3. Add reviewed database migration/RPC/RLS in a separate migration commit; test with test-company accounts.
4. Build Android and iOS test packages; verify background behavior on real devices.
5. Add a read-only live map preview on the feature branch.
6. Only after explicit approval, open a PR to main. Do not merge or promote to production automatically.

## Acceptance tests
- Driver, supervisor, and company manager can start only an authorized trip.
- Second device cannot start a duplicate active session for the same trip.
- Lock screen/background behavior is tested on Android and iPhone.
- Stop Trip stops future collection.
- Network loss/recovery shows accurate timestamps and does not fabricate live status.
- Agent/operator/manager/super-admin visibility follows existing company and region boundaries.
- Cross-company and unauthorized trip reads/writes are denied by database policies.
- Existing login, schedule, seat, ticket sale, reservation, cancellation, and billing flows remain unchanged.
