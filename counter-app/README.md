# BUSNEX Counter — initial mobile client

This is an isolated first-stage mobile client on the `busnex-counter-app` branch. It does not modify the production `main` branch or deploy to the live BUSNEX website.

## Included in this stage
- Existing BUSNEX `clever-service` login flow using the same Supabase publishable key.
- Counter Operator-only role gate.
- Profile-based company/counter assignment.
- Upcoming 14-day trip list, filtered by the operator's configured `schedule_regions` when present.
- Read-only trip seat status display.
- Installable PWA manifest.

## Not yet enabled
Ticket sale, reservation, confirmation, cancellation, trip management, ticket printing and offline writes are intentionally not enabled until their exact production RPC contracts, permission checks and side effects are verified against the current BUSNEX frontend and database. Do not bypass the existing RLS policies.

## Local preview
Serve this folder over HTTPS or localhost. Open `index.html` in Chrome on Android and use **Install app / Add to Home screen**. This is a PWA preview, not a signed APK yet.

## Next steps
1. Verify the login Edge Function response and RLS-filtered trip query against a real Counter Operator account.
2. Verify route relationship filtering for schedule regions and adjust based on actual query results.
3. Map the exact hold, sell, reservation, confirm and cancellation RPCs and their required parameters.
4. Add actions only after each flow has been tested without touching production tickets.
5. Package the validated app as an Android APK/AAB and publish the real download URL in the Counter Operator menu.
