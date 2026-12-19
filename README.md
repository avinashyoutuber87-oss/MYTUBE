# MyTube

MyTube uses React + Vite, an Express API, SQLite, JWT authentication, and local video storage.

## Requirements
- Node.js 22 LTS or newer
- npm

## Run locally
The frontend and backend have separate package manifests. From the project root:

1. Install backend dependencies with `npm install`.
2. Install frontend dependencies with `npm --prefix mytube-starter install`.
3. Ensure `mytube-starter/.env` contains `JWT_SECRET`. Never replace an existing `.env`. For a new setup only, copy `.env.example` to `.env` and set a long, random secret.
4. Open two terminals in the project root. Run `npm run server` in one and `npm run dev` in the other.
5. Open the URL printed by Vite (usually http://localhost:5173).

The API defaults to `http://localhost:4000/api`. If changing the API port, set both `PORT` and `VITE_API_URL` in `mytube-starter/.env`. Set `FRONTEND_ORIGIN` if the frontend origin changes. Vite uses port 5173 and fails clearly if it is occupied.

## Promote an administrator

Start the backend once so it can apply migrations. The promotion script always opens `mytube.db` next to the app folder, regardless of the terminal's current directory. From the project root, select one existing account by its database ID:

```bash
npm run admin:promote -- --user-id 1
```

The existing email selector is also supported:

```bash
npm run admin:promote -- existing-user@example.com
```

Both selectors must match an existing account. The command only promotes that account, refuses to create a second administrator, and verifies that the selected account is the only administrator. New signups and migrated users remain creators by default. Sign out and back in after promotion to refresh the role in the UI.

## Video approval and visibility

- Every upload starts with `pending` status.
- Administrators review pending uploads in Admin Dashboard and approve or reject them. Rejections include a reason visible to the creator in Creator Studio.
- Home and Shorts feeds include only approved, public videos; Shorts also requires the `Short Video` type.
- Private videos are available only to their creator and administrators. Approved unlisted videos are available through their creator-only share link, not public feeds.
- Existing database rows are preserved by additive migrations. Existing users receive the `creator` role; existing unlisted videos receive share tokens.

## User management

- Admin Dashboard lists account ID, username, email, role, and account status, with username/email/ID search and role filtering.
- Admins can suspend or reactivate creator accounts. The dashboard asks for confirmation before either action.
- Suspended accounts cannot log in or use authenticated API routes. Reactivating an account restores access without changing its role or stored content.
- Administrator accounts cannot be suspended, and there is no user-management action to promote or demote roles. Every user-management endpoint requires an authenticated administrator.
- The backend adds `users.status` with an additive migration; existing accounts default to `active`. It preserves existing users and videos.

## Build

```bash
npm run build
npm run preview
```

## Features verified in source and isolated tests

- **Authentication & email verification:** Separate signup and login rate limits (in-memory), anti-enumeration login responses with dummy bcrypt comparison, `email_verified` enforcement, single-use hashed email verification tokens (1-hour expiry), and password changes that increment `auth_version` to invalidate older sessions. New signups require SMTP configuration (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`, `PUBLIC_APP_URL`); signup fails closed with HTTP `503` when SMTP is unavailable.
- **Account settings & privacy:** Profile editing (display name, username), password changes, appearance/language/visibility/notification preferences, user-scoped watch history and search history management, and password-protected account deletion requests (create/cancel; admin review UI is not built yet).
- **Engagement & discovery:** Persistent video likes, channel subscriptions, nested comments and replies with comment likes, notifications, and full-text video search (`video_search_fts`) with suggestions, filters, and search history.
- **View integrity:** Authenticated views are deduplicated transactionally per viewer and video for 30 minutes (updating watch history only for counted views). Anonymous views use a per-tab session token with short-lived in-memory deduplication.
- **Video streaming:** Public and authorized video streaming supports HTTP byte-range requests (`206 Partial Content`). Admin pending-video previews currently fetch the video blob into browser memory.
- **Monetization:** Creator eligibility progress, application submission/history, verified-only revenue reports, membership plan configuration, fan support message settings, and admin requirements/application review/audit logs are implemented. Payment collection and ad networks are not connected.
- **Channel privacy:** Channel profile and banner images are served with `Cache-Control: private, no-store`.

## Known limitations

- Rate limits and anonymous view deduplication are in-memory (reset on restart and not shared across multiple instances).
- Video uploads are validated by MIME type only; deep media content inspection is not implemented yet.
- Dislikes, admin deletion-request management UI, and distinct Explore/Library/Watch Later/Subscriptions/History pages are not implemented yet.

