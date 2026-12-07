# Source structure

- `app/`: Expo Router entry files and the root navigation layout. Each route re-exports its page; do not place helpers or styles here.
- `pages/`: Page modules for auth, wallets, activity, payment, receipt, profile, QR, and inbox. Each page has a `*Screen.tsx` and matching `*Screen.styles.ts`.
- `pages/profile/`: `ProfileDetails` owns form state; `ProfileSection` renders an accordion section; `ProfileScreen` owns the page header and appearance toggle.
- `pages/inbox/`: `InboxScreen` owns tabs and sizing; `InboxPage` owns the list and detail dialog; `pagination.ts` selects unread items from mixed server pages.
- `pages/payment/`: Both deposits and transfers require a six-digit UPI PIN on the review screen. The transaction service verifies the supplied PIN before creating a new transaction. PIN errors are not automatically retried, and PIN values are excluded from persisted retry keys.
- `components/`: Shared text, screen/form primitives, navigation, and transaction animation. The Profile tray item displays the saved profile photo, with initials when no photo is available or loading fails. Component styles live beside their components in `*.styles.ts` files.
- `theme/`: Shared design tokens and the persisted light/dark appearance provider.
- `services/`: Account, transaction, and notification API endpoints.
- `store/`: Redux store, authenticated base query, and wallet endpoints.
- `auth/`: Session restoration, authentication, sign-out, and the in-memory app lock.
- `pages/lock/`: Lock screen and its styles. Restored sessions require a six-digit UPI PIN (verified by the backend) or enrolled device biometrics. Fresh login unlocks the app; backgrounding or hiding the browser tab locks it again, and a cold start always begins locked. Supported mobile devices automatically prompt for biometrics when entering a locked session, with UPI PIN as the fallback. Cancelling a prompt leaves the screen locked without repeatedly prompting. Accounts without a PIN can create one here; the backend requires the account password only for PIN setup. Protected routes require an unlocked session. Balance and payment PIN checks still apply independently.
- `storage/`: Platform-aware storage. Native refresh tokens use SecureStore; web refresh tokens use persistent browser local storage to survive browser restarts, migrating previous tab-scoped tokens once. Web storage is accessible to scripts on the app's origin. Logout deletes both web storage copies. Payment retry IDs and appearance preferences also use persistent browser storage on web. Missing native secure storage requires updating/rebuilding the app, not a plaintext fallback.

Keep page-specific styles beside the page. Use named style entries and typed factory arguments for theme colors or other dynamic values. Put reusable primitives in `components/` and shared design values in `theme/tokens.ts`.

For local phone testing, start the wallet gateway on the Expo machine at port `8080` and open the app from the current LAN QR code. The app uses Expo's LAN address, so switching Wi-Fi or reconnecting to a hotspot does not require editing `.env.local`. For Expo tunnel sessions or deployed builds, set `EXPO_PUBLIC_API_URL` to a reachable HTTPS gateway.

The `/lock` route is only available to signed-in, locked sessions. Web supports UPI PIN unlock; biometrics use `expo-local-authentication` on supported mobile devices. Face ID requires an iOS development build, with its usage permission configured in `app.json`. PIN unlock checks the server-provided access-token expiry, renews only within 30 seconds of expiry, sends exactly one verification request, and discards results if the account changes or the app relocks. Rate-limited verifications do not trigger another PIN-status request. PINs and passwords are not persisted.

Account login is required initially and after explicit sign-out, cleared app storage, or backend session expiry/revocation. Remembered sessions use `/auth/refresh` instead of another login. The backend currently defaults to a 30-day refresh-token lifetime (`JWT_REFRESH_EXPIRATION` may override it); the client does not bypass expiry.

The tests in `tests/` cover inbox pagination, PIN requests, platform storage, and app-lock authentication behavior.

`/offline-qr` is an unlocked-session route for Android and iOS. It caches the recipient payload from `/users/qr-data`, stores the device signing seed in SecureStore, and persists allocations and pending receipts in SQLite. The Offline QR screen reserves funds and submits vouchers through `/transaction/offline`. Only settled vouchers credit the recipient's wallet. See the repository's `documentation/history.md` for configuration and the two-device test flow.
