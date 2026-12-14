import '../i18n/i18n.dart';
import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../auth/session.dart';
import '../format.dart';
import '../models/models.dart';
import '../tokens/tractorcare_tokens.dart';
import 'widgets.dart';

/// The signed-in person's notifications, newest first, with how many are unread. Both apps read the same endpoint:
/// the server decides what each role is told.
final notificationsProvider = FutureProvider.autoDispose<NotificationFeed>((ref) async => NotificationFeed.fromJson(await ref.watch(apiClientProvider).getMap('me/notifications', query: {'limit': 60})));

/// Marks one read. Failing to do so must never stop the person from opening what they tapped.
Future<void> markNotificationRead(WidgetRef ref, String id) async {
  try {
    await ref.read(apiClientProvider).post('me/notifications/$id/read');
  } catch (_) {
    // It stays unread and shows again on the next refresh; nothing else to do.
  }
  ref.invalidate(notificationsProvider);
}

Future<void> markAllNotificationsRead(WidgetRef ref) async {
  try {
    await ref.read(apiClientProvider).post('me/notifications/read-all');
  } catch (_) {
    // Same: the list simply keeps them as unread.
  }
  ref.invalidate(notificationsProvider);
}

/// An icon and a colour for each kind of notification, so a list can be scanned at a glance. An unknown type (a newer
/// server) still gets a sensible bell.
({IconData icon, Tone tone}) notificationLook(String type) => switch (type) {
      'NEW_BOOKING' || 'BOOKING_RECEIVED' => (icon: Icons.assignment_outlined, tone: Tone.info),
      'JOB_ASSIGNED' || 'MECHANIC_ASSIGNED' => (icon: Icons.assignment_ind_outlined, tone: Tone.info),
      'VISIT_CONFIRMED' => (icon: Icons.event_available_outlined, tone: Tone.success),
      'JOB_EN_ROUTE' => (icon: Icons.near_me_outlined, tone: Tone.info),
      'JOB_ARRIVED' => (icon: Icons.place_outlined, tone: Tone.info),
      'INSPECTION_STARTED' => (icon: Icons.search, tone: Tone.info),
      'WORK_STARTED' => (icon: Icons.build_outlined, tone: Tone.info),
      'PROGRESS_UPDATE' => (icon: Icons.chat_bubble_outline, tone: Tone.neutral),
      'WORK_FINISHED' || 'JOB_COMPLETED' => (icon: Icons.check_circle_outline, tone: Tone.success),
      'ESTIMATE_SENT' || 'PART_PROPOSED' => (icon: Icons.receipt_long_outlined, tone: Tone.warning),
      'ESTIMATE_APPROVED' || 'PART_APPROVED' => (icon: Icons.thumb_up_outlined, tone: Tone.success),
      'PAYMENT_RECEIVED' => (icon: Icons.payments_outlined, tone: Tone.success),
      'CASH_RECORDED' => (icon: Icons.paid_outlined, tone: Tone.warning),
      'MAINTENANCE_REMINDER' => (icon: Icons.build_circle_outlined, tone: Tone.brand),
      'NEXT_MAINTENANCE' => (icon: Icons.event_repeat_outlined, tone: Tone.success),
      'RECOMMENDATION' => (icon: Icons.tips_and_updates_outlined, tone: Tone.info),
      'ADMIN_MESSAGE' => (icon: Icons.campaign_outlined, tone: Tone.info),
      'JOB_REMOVED' || 'JOB_REJECTED' || 'JOB_CANCELLED' || 'BOOKING_CANCELLED' || 'ESTIMATE_DECLINED' || 'PART_DECLINED' || 'CASH_REJECTED' => (icon: Icons.cancel_outlined, tone: Tone.warning),
      _ => (icon: Icons.notifications_outlined, tone: Tone.neutral),
    };

/// The bell for an app bar, with how many are unread. It reads the shared feed, so it updates whenever that refreshes.
class NotificationBell extends ConsumerWidget {
  const NotificationBell({super.key, required this.onPressed});
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final unread = ref.watch(notificationsProvider).value?.unreadCount ?? 0;
    return IconButton(
      key: const Key('notification-bell'),
      tooltip: unread > 0 ? tr('Notifications, {unread} unread', {'unread': unread}) : tr('Notifications'),
      onPressed: onPressed,
      icon: Badge(isLabelVisible: unread > 0, label: Text(unread > 99 ? '99+' : '$unread'), child: const Icon(Icons.notifications_outlined)),
    );
  }
}

/// Asks the server for new notifications every few seconds while it is on screen (there is no push yet), so a new one
/// reaches the bell wherever the person is in the app. Put it once around an app's main screens.
class NotificationsPoller extends ConsumerStatefulWidget {
  const NotificationsPoller({super.key, required this.child, this.interval = const Duration(seconds: 12)});
  final Widget child;
  final Duration interval;

  @override
  ConsumerState<NotificationsPoller> createState() => _NotificationsPollerState();
}

class _NotificationsPollerState extends ConsumerState<NotificationsPoller> {
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(widget.interval, (_) {
      if (mounted) ref.invalidate(notificationsProvider);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

/// Everything the person has been told, newest first. Tapping one marks it read and opens the booking it is about.
class NotificationsScreen extends ConsumerStatefulWidget {
  const NotificationsScreen({super.key, required this.onOpenBooking});

  /// Opens a booking (each app knows its own route for that).
  final void Function(String bookingId) onOpenBooking;

  @override
  ConsumerState<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends ConsumerState<NotificationsScreen> {
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    _poll = Timer.periodic(const Duration(seconds: 8), (_) {
      if (mounted) ref.invalidate(notificationsProvider);
    });
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _open(AppNotification n) async {
    if (!n.isRead) await markNotificationRead(ref, n.id);
    final id = n.bookingId;
    if (id != null && mounted) widget.onOpenBooking(id);
  }

  @override
  Widget build(BuildContext context) {
    final feed = ref.watch(notificationsProvider);
    final unread = feed.value?.unreadCount ?? 0;
    return Scaffold(
      appBar: AppBar(
        title: Text(tr('Notifications')),
        actions: [
          if (unread > 0) TextButton(key: const Key('mark-all-read'), onPressed: () => markAllNotificationsRead(ref), child: Text(tr('Mark all read'), style: TextStyle(color: TcColors.onPrimary))),
        ],
      ),
      body: AsyncView<NotificationFeed>(
        value: feed,
        onRetry: () => ref.invalidate(notificationsProvider),
        builder: (data) => RefreshIndicator(
          onRefresh: () async {
            ref.invalidate(notificationsProvider);
            await ref.read(notificationsProvider.future);
          },
          child: data.items.isEmpty
              ? ListView(children: [SizedBox(height: 120), EmptyView(icon: Icons.notifications_none, title: tr('Nothing yet'), message: tr('When something happens to a booking, you will see it here.'))])
              : ListView.separated(
                  padding: const EdgeInsets.symmetric(vertical: TcSpace.sm),
                  itemCount: data.items.length,
                  separatorBuilder: (_, _) => const Divider(height: 1),
                  itemBuilder: (context, i) => _NotificationTile(note: data.items[i], onTap: () => _open(data.items[i])),
                ),
        ),
      ),
    );
  }
}

class _NotificationTile extends StatelessWidget {
  const _NotificationTile({required this.note, required this.onTap});
  final AppNotification note;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final look = notificationLook(note.type);
    final c = toneColors(look.tone);
    final unread = !note.isRead;
    return Semantics(
      label: '${unread ? 'Unread. ' : ''}${note.title}. ${note.body}',
      button: true,
      excludeSemantics: true,
      onTap: onTap,
      child: InkWell(
        key: Key('notification-${note.id}'),
        onTap: onTap,
        child: Container(
          color: unread ? TcColors.primarySubtle.withValues(alpha: 0.5) : null,
          padding: const EdgeInsets.symmetric(horizontal: TcSpace.lg, vertical: TcSpace.md),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(color: c.bg, shape: BoxShape.circle),
              child: Icon(look.icon, color: c.fg, size: 22),
            ),
            const SizedBox(width: TcSpace.md),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(note.title, style: t.titleSmall?.copyWith(fontWeight: unread ? FontWeight.w800 : FontWeight.w600)),
                const SizedBox(height: 2),
                Text(note.body, style: t.bodyMedium),
                const SizedBox(height: 4),
                Text(timeAgo(note.createdAt), style: t.bodySmall?.copyWith(color: TcColors.textMuted)),
              ]),
            ),
            if (unread) Padding(padding: const EdgeInsets.only(left: TcSpace.sm, top: 6), child: Container(key: Key('unread-${note.id}'), width: 10, height: 10, decoration: const BoxDecoration(color: TcColors.accent, shape: BoxShape.circle))),
          ]),
        ),
      ),
    );
  }
}
