# Smart recommendations and custom notifications

Built 2026-12-11. Admins send customers **personal recommendations** about their own tractors (maintenance, engine oil,
spare parts, seasonal advice, service) and **custom messages** they write themselves (announcements, offers, service camps,
urgent notices). The system also works out on its own when routine maintenance has fallen due and queues a reminder for an
admin to approve. Everything reaches the customer in the app's **Notifications** inbox, alongside the automatic booking
updates, and push once Firebase is set up (`docs/NOTIFICATIONS.md`).

## Where it is

| Interface | Where |
|---|---|
| Admin dashboard | side menu **Recommendations** (`/messaging`): Overview, Messages & recommendations, Maintenance suggestions, Tractors |
| Customer app | the bell on Home (inbox with category tabs), "For your tractor" on Home, Profile > Notifications (what you receive) |
| Backend | `backend/src/modules/messaging/` (campaigns, suggestions, lookups, scheduler) and `notifications/` (inbox, preferences, push) |
| Database | `database/schema/messaging.prisma`: `notification_campaigns`, `maintenance_suggestions`, `notification_preferences`; new columns on `notifications` (migrations `20261211100000_messaging_recommendations`, `20261211110000_campaign_run_summary`, both additive) |

## The dashboard

- **Tractors**: filter every customer tractor by brand, model, variant, horsepower and year (or search owner, phone,
  registration). A row opens the tractor's full technical profile: maintenance status per job, specification, oil and coolant,
  compatible filters, service history. From there: "Recommend for this tractor" or "Message the owner".
- **Write a message / New recommendation**: one form in steps.
  1. Who receives it: chosen customers, chosen tractors, a group (brand, model, variant, HP range, year range), or everyone.
     A live count says how many will receive it and why the others will not (not compatible, not due, switched off).
  2. (Recommendations) What it is based on: a maintenance job, a part, and the source of the advice.
  3. The message: category, priority, title, text with `{customer}` `{tractor}` `{hours}` `{due}`, a button (Book service,
     View parts, Explore oil, View details, View tractor), an optional picture, and whether it is promotional.
  4. When: now, or at a date and time, optionally repeating every N days until a date.
  The phone beside the form shows the push banner and the inbox card exactly as the app draws them, with a real example
  customer and tractor from the audience.
- **Lifecycle**: Draft > (recommendations: Waiting for approval > approved) > Scheduled > Sent, or Cancelled. A scheduled
  message can be edited or cancelled until it goes out; editing an approved recommendation sends it back for approval.
- **Results** per message: sent, delivered (the app showed it, or push succeeded), read, pressed the button, and "booked after"
  (a booking for that customer within 14 days of pressing Book service), plus a per-person delivery table.
- **Maintenance suggestions**: the queue the system fills by itself. Select and send, or dismiss with a reason; "Check all
  tractors now" runs the scan at once.

Permissions (Team & roles): `notifications.read` to look, `notifications.send` to write and send custom messages,
`notifications.approve` to approve recommendations and send maintenance reminders.

## The rules that keep it honest

- **Only compatible tractors.** A part reaches only tractors whose model is listed for it (exact fitments). A maintenance job
  reaches only tractors whose model has an interval for it. "Only when due" keeps just tractors where it is due or overdue now.
- **Source shown on every recommendation.** "Verified for your tractor" only when the rule or part is VERIFIED and tied to the
  model exactly; otherwise "From supplied data". "From our service team" for advice an admin wrote. A recommendation marked
  verified is downgraded per tractor whose own data is not verified. Everything imported so far is unverified, so most
  automatic reminders say "From supplied data" until someone verifies the records in Tractor Intelligence.
- **Admin approval** before any recommendation or maintenance reminder is sent. Custom messages are sent by whoever has
  `notifications.send`.
- **No duplicates.** Every notification carries a key that is unique per person: a maintenance reminder for one tractor, job
  and due point is sent once, whether it came from the automatic scan or from a recommendation; a repeating message sends one
  copy per run; re-approving or re-running never sends twice.
- **No outdated reminders.** When a job is completed (and its service record saved), pending suggestions for that job become
  "No longer due", reminders already sent are moved to history ("No longer needed"), and the customer gets a "next
  maintenance" message with the new due point.
- **Customer choice.** Customers can switch off maintenance reminders and offers (Profile > Notifications). Booking updates and
  non-promotional notices from the team always arrive.

## From usage analytics (added 2026-12-13)

The **Send Notification** button on `/usage` opens this same editor, with the selected tractors already in *Chosen
tractors*. Nothing about sending, delivery or tracking is separate.

1. **Choose a start.** There are seven standard templates and one custom message:

   | Template | Kind | What is filled in |
   |---|---|---|
   | Service reminder | Recommendation | category Service, Book service |
   | Engine oil change reminder | Recommendation | Engine oil, tied to the ENGINE_OIL_CHANGE job, `{due}` |
   | Maintenance due | Recommendation | Maintenance, high priority; the admin picks the job |
   | Spare parts recommendation | Recommendation | Spare parts, View parts; the admin picks the part |
   | Seasonal maintenance | Recommendation | Seasonal |
   | Booking reminder | Message | Service, Book service |
   | Service follow-up | Message | Service, View tractor |

   The templates are wording only (`MESSAGE_TEMPLATES` in `apps/admin_dashboard/lib/messaging.ts`), with no dates,
   prices or intervals. `{customer} {tractor} {hours} {due}` are filled from each tractor's own records. There was no
   template store before, so they live in code; a store the admins can edit is a possible later step.

   The custom message has its own title and text, a picture, a button, category, priority, and send now or schedule,
   as before.

2. **Confirm.** Every send or submit now goes through a confirmation that shows:
   - the selected tractors and unique customers;
   - how many messages (a custom message is one per customer, a recommendation one per suitable tractor);
   - who is left out and why;
   - type, category, template, priority and timing;
   - the first recipients.

   The counts come from the server's preview, the code that sends. When a customer owns several chosen tractors, it
   says they get one custom message, where `{tractor}` reads "your tractor". The existing duplicate rules still
   apply: the dedupe key, and "already had it".

   A double press sends once (a ref guard on top of the disabled button).

3. **Track** on the existing `/messaging/campaigns/:id` page:
   - sent, delivered (with *failed*), read, pressed the button, booked after;
   - scheduled runs;
   - per-recipient deliveries.

   *Failed* is new in the existing stats: a push the push service refused (`push_state = 'FAILED'`) whose message
   the app has not fetched since. Once the app fetches it, it counts as delivered.

The audience preview API now also returns `tractors` (live tractors covered) and `customers` (distinct people
who receive it).

## Automatic messages for a booking

Booking received, mechanic assigned, on the way, inspection complete (with the estimate), estimate approved, work started,
service completed, then the next-maintenance reminder. The first seven existed (M3, `docs/NOTIFICATIONS.md`); the last is new.

## Background work

`MessagingScheduler` (in the API process): every 30 seconds sends scheduled messages that are due and flushes push; every
`MAINTENANCE_SCAN_MINUTES` (default 360, and once 2 minutes after start) checks tractors for maintenance that has fallen due.
Off in tests and when `MESSAGING_SCHEDULER=off`.

## Tests

| Layer | What |
|---|---|
| Unit | `messaging-rules.spec.ts` (audience filters, keys, schedule, validation, personalisation), `push.service.spec.ts` |
| Backend e2e | `backend/test/messaging.e2e-spec.ts` (15 cases): send, picture, preview, click, booked; schedule, edit, cancel; repeat; validation; preferences; approval and model targeting; part compatibility; scan, approve, dedupe; archive after a real job and the next-maintenance message; permissions |
| Flutter | `apps/customer_app/test/customer_app_test.dart`: Home section, inbox tabs and source label, Book service records the press and opens the booking for that tractor, settings |
| Live | `node scripts/e2e/messaging-flow.mjs`: dashboard (real browser) > customer app on the emulator > booking > dashboard figures (26 checks). Set `ANDROID_SLOT` if the tractor already has a booking at the default slot |

## Known limits

- Push needs the owner's Firebase project (see `docs/NOTIFICATIONS.md`); until then a closed app learns of a message when opened.
- Delivery means "the app fetched it" or "Firebase accepted it", not "the person saw it"; read and pressed are exact.
- "Booked after" is attribution by time (any booking within 14 days of pressing Book service), not proof of cause.
- Tractors typed in by hand (not in the catalogue) can receive custom messages but no recommendations.
- One hand-over is limited to 5,000 tractors (the audience limit).
