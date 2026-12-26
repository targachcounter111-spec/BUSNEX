# BUSNEX Live GPS — Super Admin Permission Model

## Status and safety boundary
- Design-only specification on `feature/busnex-live-gps`.
- This file does not change production `main`, Vercel, Supabase schema, accounts, or existing permissions.
- Android is the first supported client. iPhone is deferred.

## Super Admin controls
The Super Admin gets a dedicated Live GPS permission screen in BUSNEX Web. Permissions are assigned per existing BUSNEX login ID/profile and are stored separately from the user's booking role.

Each ID has two independent switches:
1. **Can Share Location** — permits the ID to start and stop a live tracking session for an eligible trip. The Android app only displays Start Trip when this permission is active.
2. **Can View Live Location** — permits the ID to open the live map and receive current/last-known location data for trips the ID is otherwise authorized to access.

Both switches default to OFF for every ID. A user's existing role, company, counter, region, or booking permission must never silently grant either GPS permission.

## Permission matrix
| Identity | Share GPS | View GPS |
|---|---|---|
| Super Admin | Always allowed for administration/testing; may view all companies | All companies |
| Any other ID | Only when Super Admin enables Can Share Location | Only when Super Admin enables Can View Live Location and existing company/region rules allow the trip |

Super Admin's administrative access is inherent; no company-level ID can grant itself GPS access or grant access to another ID.

## Trip-level enforcement
- A permitted sharer can start tracking only a trip belonging to their own company and within their existing trip/region authorization. Super Admin can administer all companies.
- The app must require the user to choose the correct scheduled trip before Start Trip. It must show company, coach, route, and departure details for confirmation.
- The system must prevent two active trackers for one trip unless a Super Admin-authorized takeover flow explicitly ends/replaces the previous session.
- A viewer must pass both the GPS View permission and the existing BUSNEX trip authorization. GPS permission does not widen normal trip, seat, ticket, or company access.
- No public map link, anonymous viewer, or cross-company data access.
- Revoking Share closes that user's active sessions in the database; the Android foreground service also rechecks authorization periodically and stops when the server rejects access. Revoking View blocks the next authenticated location read (the current viewer refresh interval is 20 seconds).
- Permission changes must be audited: target profile, old/new values, administrator, timestamp, and optional reason.

## Identity and current schema constraints
The inspected production `profiles` table currently supports these roles only: `super_admin`, `company_manager`, `counter_operator`, `nb_sub_manager`, and `dhaka_sub_manager`. Driver and supervisor are not separate profile roles in the current schema. Do not add new role values or alter the existing role check constraint for GPS.

For the first release, a driver, supervisor, or manager who is physically on the bus must sign in with an existing BUSNEX profile ID that the Super Admin has explicitly allowed to share GPS. The trip's text fields `supervisor_name` and `supervisor_phone` are descriptive trip data, not authenticated identities and must not be treated as permission.

## Backend security requirements
- Add dedicated GPS permission storage keyed to `profiles.id`; do not overload `profiles.role`, `id_type`, or existing counter permissions.
- Only a verified Super Admin may read or change the complete GPS permission roster.
- A user may read only their own effective GPS permissions, not edit them.
- Enforce Share permission on the server when creating/updating a session and accepting location uploads. Hiding the Start button is not security.
- Enforce View permission on every location read/RPC. Hiding the map is not security. Current release uses authenticated RPC polling; no public or private Realtime channel is enabled.
- Reuse existing company and trip/region authorization, including `busnex_can_access_trip_region(trip_id)`; do not weaken or replace it.
- Use authenticated sessions; never put a Supabase service-role secret in the APK.
- RLS must be enabled for all exposed GPS tables. Avoid public SELECT policies. Carefully review any SECURITY DEFINER RPC, search_path, execute grants, and caller checks.
- Permission checks must use trusted profile/database state, not user-editable JWT user_metadata.
- Location payloads must be limited to necessary fields and protected from cross-company reads/writes.

## UI expectations
- Super Admin Web: a clear per-company, per-ID table with Login ID, person name, company, role, counter/region, **Share Location** switch, and **View Live Location** switch.
- Include search/filter by company and login ID. Show a clear disabled/denied state and last permission change.
- Counter App: no GPS controls for unauthorized IDs. Authorized sharers see Start Trip/Stop Trip. Authorized viewers see Live Location. An ID may have both, one, or neither.
- Do not expose the GPS permission controls to Company Manager or ordinary counter roles in this first release.

## Acceptance/security tests
1. All non-Super Admin IDs start with both GPS permissions OFF.
2. Share ON / View OFF: user can start/stop an authorized trip but cannot open or subscribe to the live map.
3. Share OFF / View ON: user cannot start/upload a session but can view only authorized company/region trips.
4. Both OFF: no GPS controls and server rejects both actions.
5. Revoke Share during an active session: server rejects further uploads and closes the session.
6. Revoke View during an open map: realtime subscription/data access is denied without waiting for a fresh login.
7. Cross-company and out-of-region attempts fail even when GPS permission is ON.
8. Changing role, counter, company, or region cannot create GPS permission by itself.
9. The text supervisor name/phone cannot authenticate a tracker.
10. Permission updates are audited and cannot be made by a non-Super Admin.
11. Existing ticketing, seat, billing, role, and RLS behavior remains unchanged.
12. Verify on separate test accounts and real Android devices before any production rollout.
