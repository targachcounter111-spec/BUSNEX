# BUSNEX Counter — mobile client prototype

This isolated app is developed on the \`busnex-counter-app\` branch. It does not modify production \`main\`, deploy the live website, or make schema changes.

## Current app functions
- Uses the existing BUSNEX \`clever-service\` login and publishable key.
- Allows only active Counter Operator profiles with assigned company and counter.
- Shows upcoming 14-day schedules returned by existing RLS; schedule region is not client-filtered or widened.
- Loads active boarding and dropping stops and seat availability.
- Uses existing seat hold/release RPCs.
- Supports single passenger details with up to 8 selected seats, per-seat discount, batch ticket sale, and standard/VIP reservation using existing RPCs.
- Loads seat order from the saved trip seat layout and supports passenger ticket preview/printing with company footer and boarding/reporting times.
- Provides a one-tap route to the full BUSNEX web workspace for management features; the installed PWA scope includes the main web workspace so the user can continue in app mode. The app does not reimplement company/admin management natively yet.
- Shows sold tickets belonging to the logged-in operator's assigned counter and offers batch cancellation; the database verifies cancel permission.
- PWA manifest and static-shell service worker; authenticated API data is not cached.

## Important limits
This is still a prototype. It has not been end-to-end tested with a real Counter Operator session. Reservation permissions, ticket cancellation permission, and current live schedules must be verified in the app before relying on it for customer transactions. Reservation slip printing, native full trip management, offline transactions, signed APK/AAB and release hosting are not yet complete. Never bypass existing RLS or RPC permissions.

## Preview / install
Serve this folder over HTTPS or localhost. On Android Chrome, open \`index.html\` and use **Install app / Add to Home screen**. This is a PWA preview, not an Android APK download.

## Next
1. Run syntax checks and verify schema relationship queries.
2. Test login and schedule display with a Counter Operator account without sharing their password.
3. Test sale/reservation/cancellation only on an approved test trip or with explicit authorization for production test transactions.
4. Add ticket slip/printing and complete the remaining counter workflow.
5. Build, sign, and host the APK; only then add the verified download URL to the Counter Operator menu in a separately approved main-branch change.
