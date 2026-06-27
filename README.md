# Waitless Redesigned Website

This is a completely restructured website-style version of the Waitless queue management system. The uploaded system was used only as a reference for the required roles, data flow, Firebase usage, queue logic, and approval workflow.

## What changed

- New full-screen website-style landing page.
- New unified login and registration flow.
- New superadmin dashboard.
- New business operations dashboard with side navigation.
- New customer queue portal and token tracker.
- New staff counter console.
- New kiosk login and kiosk token interface.
- New public counter display screen.
- Cleaner shared CSS and JavaScript structure.
- Firebase project updated to `waitless-firebase`.

## Firebase project

The project uses:

```js
apiKey: "AIzaSyBXyHsyT1VkYd_OkW37sJYXDEplsfeBmjw"
authDomain: "waitless-firebase.firebaseapp.com"
databaseURL: "https://waitless-firebase-default-rtdb.asia-southeast1.firebasedatabase.app"
projectId: "waitless-firebase"
storageBucket: "waitless-firebase.firebasestorage.app"
messagingSenderId: "778591271631"
appId: "1:778591271631:web:04cb1f77ad02f48fdbd5ba"
measurementId: "G-8DR5LW1ZMC"
```

The Firebase config is located at:

```text
js/config/firebase-config.js
```

Update it only if you intentionally move to another Firebase project.

## Main folders

```text
/admin              Superadmin dashboard
/auth               Login, registration, pending approval
/business           Business dashboard and management pages
/customer           Customer business selection and tracking
/staff              Staff counter console
/kiosk              Kiosk PIN verification and token issue screen
/display            Public display board
/css                New full-screen website UI styling
/js                 Shared Firebase and page logic
/functions          Firebase Cloud Functions
/scripts            Setup and test scripts
firebase-rules.json Realtime Database security rules
firebase.json       Firebase deployment config
.firebaserc         Firebase project selection
```

## Required Firebase services

In Firebase Console for project `waitless-firebase`, make sure these are enabled:

1. Authentication → Email/Password
2. Realtime Database
3. Cloud Functions
4. Hosting

## Local setup

From the project folder:

```powershell
npm install
npm run functions:install
firebase login
firebase use waitless-firebase
```

## Deploy

Deploy Functions first:

```powershell
firebase deploy --only functions
```

Deploy Database rules:

```powershell
firebase deploy --only database
```

Deploy Hosting:

```powershell
firebase deploy --only hosting
```

Or deploy everything:

```powershell
firebase deploy
```

## Superadmin setup

Create a Firebase Auth user manually in Firebase Console. Copy the UID. Then run:

```powershell
$env:GOOGLE_APPLICATION_CREDENTIALS="C:\secure\waitless-firebase-service-account.json"
npm run set-superadmin -- PASTE_FIREBASE_AUTH_UID_HERE
```

After setting the superadmin claim, sign out and sign back in.

## Full test flow

1. Open `/auth/login.html`.
2. Register a new business.
3. Login as superadmin.
4. Open `/admin/dashboard.html`.
5. Approve the pending business.
6. Login as the business owner.
7. Open `/business/dashboard.html`.
8. Add services.
9. Add counters.
10. Create staff accounts.
11. Create kiosk credentials.
12. Register/login as a customer.
13. Open `/customer/index.html` and join a queue.
14. Login as staff and open `/staff/counter.html`.
15. Call, serve, complete, or skip tokens.
16. Open `/display/counter-display.html` for the public display.
17. Open `/kiosk/login.html` and verify kiosk PIN.

## Notes

- Kiosk PINs are not stored in plain text. They are created through Cloud Functions and hashed using bcrypt.
- Token numbers are generated through Cloud Functions using transactions.
- Sensitive admin actions are performed through callable Cloud Functions.
- Browser clients cannot directly read `kioskCredentials`, `kioskSessions`, or `auditLogs` unless allowed by security rules.

## Test scripts

```powershell
npm run test:syntax
npm run test:links
npm test
```
