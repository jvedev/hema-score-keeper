---
title: HTTPS and push notifications
part: admin
manuals: system-admin
https: true
summary: What needs HTTPS, and how to give the server push keys for notifications.
---
Most features work over plain HTTP in the hall network. These need **HTTPS** (or `localhost` on the same machine):

- Installing the participant app on a phone.
- Push notifications.
- **Ask the manual** in this manual (the browser's on-device AI).

## Push keys

1. Generate keys once: `npx web-push generate-vapid-keys`.
2. Put them in the backend's environment (`apps/backend/.env` or the host's settings): `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY` and `WEB_PUSH_SUBJECT` (a `mailto:` address or your site).
3. Restart the server. Fighters can then switch on notifications in the installed app.

The server sends notifications for counted bouts, objections, chat messages and mentions, sign-up decisions, board posts, and "on deck" for live tournaments.
