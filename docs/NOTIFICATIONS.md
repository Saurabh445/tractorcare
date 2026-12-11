# Notifications

Milestone M3 of `docs/AUDIT_AND_ROADMAP.md`. Every change to a booking that another person needs to know about becomes a
**notification** for the right people: the customer, the mechanic on the job, and the admins who may act on it. Each of the
three interfaces has a notification centre. **Push** (a message while the app is closed) is built on the server and switched
off until a Firebase key exists; see [Push](#push-what-is-built-and-what-is-missing). Recommendations, maintenance reminders and
messages written by admins use the same table: see `docs/RECOMMENDATIONS_AND_MESSAGING.md`.

## Who hears what

The rules live in one pure, unit-tested table: `backend/src/modules/notifications/notification-events.ts` (`compose`).
`BookingNotifier` (`backend/src/modules/bookings/booking-notifier.service.ts`) finds the people and writes the rows.

| Event | Customer | Mechanic on the job | Admins |
|---|---|---|---|
| Request placed | "Request received" | | **New request**: needs a mechanic (`bookings.manage`) |
| Admin assigns a mechanic | "X will attend" (or "your mechanic has changed") | **New job assigned** | |
| Job given to another mechanic | "your mechanic has changed" | The first mechanic: "job was given to another mechanic" | |
| Mechanic confirms the visit | "X confirmed the visit" | | |
| Mechanic turns the job down | **nothing** | | **X turned down the job, with the reason**; it is back in the queue (`bookings.manage`) |
| On the way, arrived, inspection started, work started, work finished | one message each | | |
| Progress note | the note (first 240 characters) | | |
| Estimate sent (first, revised, or extra work) | **Estimate ₹ for you to approve or decline** | | |
| Customer approves or declines the estimate | | approved: "you can start the work"; declined: with the reason, "send a revised estimate" | |
| Extra part proposed / answered | proposed | answered | |
| Job completed | "complete, your invoice is ₹" | | |
| Payment received (online, or cash confirmed) | "payment received" | "payment confirmed" | payment received (`payments.read`) |
| Mechanic records a cash payment | | | **Cash waiting for you** (`payments.manage`) |
| Admin rejects the cash payment | | rejected, with the reason | |
| Cancelled | told, unless they cancelled it | told, if they had the job | told, unless an admin cancelled it |

Rules that hold for every row:

- **Never in a message:** the completion code (a lock screen is not private enough; the customer opens the booking to read
  it) and the reason a mechanic turned a job down (that stays between the mechanic and the admin team).
- **The person who acted is not told** about their own action (an admin who confirms cash, a customer who cancels).
- **Admins are chosen by permission**, not by role name: an admin without `payments.read` never hears about payments. A
  Super Admin holds every permission.
- **One notification per person per message type** per event, so a Super Admin who is also in two roles is not told twice.
- **Same transaction.** A notification is written in the transaction of the change it announces. If the change is refused
  or rolled back, no notification exists (tested: "an action that is refused leaves no notification behind").
- **Only the booking's own people.** Another customer or a mechanic who was never assigned is never a recipient, and
  nobody can read anybody else's notifications.

## API

All of these need a signed-in user of any role and only ever touch that user's own rows.

| Call | What it does |
|---|---|
| `GET /me/notifications?unreadOnly=&limit=` | Newest first (limit 1–100, default 30) and the **total** unread count. Each item: `id`, `type`, `title`, `body`, `data` (`bookingId`, `bookingNo`), `isRead`, `createdAt` |
| `POST /me/notifications/:id/read` | Marks one read; 404 if it is not yours or does not exist |
| `POST /me/notifications/read-all` | Marks all of yours read |
| `PUT /me/devices` | Remembers a phone's push token for the signed-in person (`token`, `platform` ANDROID/IOS/WEB, optional `appVersion`). Saying it twice is fine. A token belongs to one phone: if someone else signs in on it, it moves to them |
| `POST /me/devices/revoke` | Stops sending to that phone (call on sign-out). Somebody else's token is "nothing to do" |

Table `notifications` (`user_id`, `type`, `title`, `body`, `data`, `read_at`, `delivered_via`) and table `device_tokens`
(migration `20261209140000_device_tokens`).

## In the three interfaces

| | Where | Refresh |
|---|---|---|
| **Customer app** | A bell with the unread count on the Home and Bookings screens; opens **Notifications**. Tapping a message marks it read and opens that booking | every 12 s while the app is open |
| **Mechanic app** | A bell on Jobs, a badge on the Jobs tab, up to **three** "New for you" cards on Jobs ("See all N" opens the full list). "Open job" is offered for every message about a booking except "job was given to another mechanic" | every 10 s on every tab |
| **Admin dashboard** | **Notifications** in the menu with the unread count (and on the Menu button at phone width); a page listing them with a kind label; clicking one marks it read and opens the booking; "Mark all as read" | every 15 s, and when the browser tab regains focus |

Shared Flutter code: `packages/tractor_core/lib/src/ui/notifications.dart` (`NotificationsScreen`, `NotificationBell`,
`NotificationsPoller`, `notificationLook`). Dashboard: `apps/admin_dashboard/app/(admin)/notifications/page.tsx`,
`lib/notifications.ts`, `useNotifications` in `components/hooks.ts`.

Failing to mark a message read never stops the person opening the booking it is about; it simply stays unread.

## Push: what is built and what is missing

**Built (server, 2026-12-11):** `backend/src/modules/notifications/push.service.ts` sends through Firebase Cloud Messaging
(HTTP v1, signed with a service-account key, Android channel `tractorcare`). When it is on, every new notification is stored
with `push_state = PENDING`; every 30 seconds the scheduler sends them to the person's non-revoked devices, records
`delivered_via = push` and `delivered_at`, and revokes a token Firebase says is gone. A person with no device is marked
`NO_DEVICE`. Unit-tested with a fake Firebase (`push.service.spec.ts`).

**Off until the owner provides:**

| Needed from the owner | Why |
|---|---|
| A Firebase project (Cloud Messaging) | the push provider for Android and web (iOS would also need an Apple developer account) |
| A service-account key file for the server | set `FCM_SERVICE_ACCOUNT_FILE=/path/key.json` in `.env` (never in the repository); the API log then says "push on" |
| `google-services.json` for each Android app | the apps need it to get a device token |

**Still to do once those exist:** add `firebase_messaging` to both apps (the token goes to `PUT /me/devices` after sign-in and
`POST /me/devices/revoke` on sign-out). Until then the apps ask the server every 10–15 seconds while open, and a closed app
learns nothing until it is opened.

## Tests

| Layer | What |
|---|---|
| Unit | `notification-events.spec.ts`: every event, who hears it, and that the code and the rejection reason are never in a message |
| Backend e2e | `backend/test/notifications.e2e-spec.ts` (23 cases): each row of the table above end to end, privacy and integrity, unread counts, device tokens |
| Flutter | `packages/tractor_core/test/notifications_test.dart` (bell, list, tap-to-open, mark all, empty, every server type has an icon); one test in each app |
| Live | `node scripts/e2e/notifications-check.mjs` in real browsers against the real backend, after a flow such as `estimate-flow.mjs` has produced notifications: unread counts on the three bells, the lists, opening a booking, the count going down, mark all read, read state surviving a reload |

## Known limits

- Delivery is by polling (up to 15 s late) and only while an app or the dashboard is open.
- No per-person preferences, no email or SMS, no quiet hours. Notifications are never deleted.
- Only booking events notify. Reviews, complaints, refunds and mechanic verification will add their own types in M4.
- The dashboard has no sound or desktop alert; the badge is the signal.
