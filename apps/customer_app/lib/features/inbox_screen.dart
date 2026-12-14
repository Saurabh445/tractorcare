import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

/// The inbox: booking updates, maintenance reminders, recommendations and messages from the TractorMitra team.
/// [history] also lists the ones that no longer apply (a reminder for a service since done).
final inboxProvider = FutureProvider.autoDispose.family<NotificationFeed, bool>((ref, history) async {
  // The bell's feed refreshes every few seconds; follow it so a new message shows here at once.
  ref.watch(notificationsProvider);
  return NotificationFeed.fromJson(
    await ref.watch(apiClientProvider).getMap('me/notifications', query: {'limit': 100, if (history) 'includeArchived': true}),
  );
});

/// The tabs at the top of the inbox and the categories each one shows.
List<({String key, String label, Set<String> categories})> get inboxTabs => <({String key, String label, Set<String> categories})>[
  (key: 'all', label: tr('All'), categories: {}),
  (key: 'bookings', label: tr('Bookings'), categories: {'BOOKING'}),
  (key: 'maintenance', label: tr('Maintenance'), categories: {'MAINTENANCE', 'ENGINE_OIL', 'SERVICE', 'SEASONAL'}),
  (key: 'parts', label: tr('Parts'), categories: {'SPARE_PARTS'}),
  (key: 'offers', label: tr('Offers & news'), categories: {'OFFER', 'SERVICE_CAMP', 'ANNOUNCEMENT', 'URGENT'}),
];

const categoryLabels = {
  'BOOKING': 'Booking',
  'MAINTENANCE': 'Maintenance',
  'ENGINE_OIL': 'Engine oil',
  'SPARE_PARTS': 'Spare parts',
  'SEASONAL': 'Seasonal advice',
  'SERVICE': 'Service',
  'OFFER': 'Offer',
  'ANNOUNCEMENT': 'Announcement',
  'SERVICE_CAMP': 'Service camp',
  'URGENT': 'Important',
};

/// Where a recommendation's advice comes from, said plainly.
({String label, Tone tone, IconData icon})? basisLook(String? basis) => switch (basis) {
      'VERIFIED_TECHNICAL' => (label: tr('Verified for your tractor'), tone: Tone.success, icon: Icons.verified_outlined),
      'SUPPLIED_DATA' => (label: tr('From supplied data'), tone: Tone.warning, icon: Icons.info_outline),
      'MANUAL' => (label: tr('From our service team'), tone: Tone.neutral, icon: Icons.person_outline),
      _ => null,
    };

/// Records the press, then opens what the button is for. A failed record never stops the person.
Future<void> runNotificationAction(BuildContext context, WidgetRef ref, AppNotification n) async {
  final a = n.action;
  if (a == null) return;
  unawaited(ref.read(apiClientProvider).post('me/notifications/${n.id}/click', body: {'action': a.kind}).then((_) => ref.invalidate(notificationsProvider), onError: (_) {}));
  final tractor = a.tractorId ?? n.tractorId;
  switch (a.kind) {
    case 'BOOK_SERVICE':
      final note = 'About: ${n.title}';
      context.push(Uri(path: '/book', queryParameters: {'kind': a.requestKind ?? 'SERVICING', 'tractor': ?tractor, 'note': note}).toString());
    case 'EXPLORE_OIL':
      context.push(tractor != null ? '/tractors/$tractor?tab=1' : '/tractors');
    case 'VIEW_PARTS':
      context.push(tractor != null ? '/tractors/$tractor?tab=2' : '/tractors');
    case 'VIEW_TRACTOR':
      context.push(tractor != null ? '/tractors/$tractor?tab=3' : '/tractors');
    default:
      await showNotificationDetail(context, ref, n);
  }
}

class InboxScreen extends ConsumerStatefulWidget {
  const InboxScreen({super.key});

  @override
  ConsumerState<InboxScreen> createState() => _InboxScreenState();
}

class _InboxScreenState extends ConsumerState<InboxScreen> {
  String _tab = 'all';
  bool _history = false;
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    _poll = Timer.periodic(const Duration(seconds: 10), (_) {
      if (mounted) ref.invalidate(notificationsProvider);
    });
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _open(AppNotification n) async {
    if (!n.isRead) unawaited(markNotificationRead(ref, n.id));
    if (n.isBooking && n.bookingId != null) {
      context.push('/bookings/${n.bookingId}');
      return;
    }
    await showNotificationDetail(context, ref, n);
  }

  int _unread(NotificationFeed f, Set<String> cats) => cats.isEmpty ? f.unreadCount : cats.fold(0, (s, c) => s + (f.unreadByCategory[c] ?? 0));

  @override
  Widget build(BuildContext context) {
    final feed = ref.watch(inboxProvider(_history));
    final data = feed.value;
    final tab = inboxTabs.firstWhere((x) => x.key == _tab);
    return Scaffold(
      appBar: AppBar(
        title: Text(tr('Notifications')),
        actions: [
          if ((data?.unreadCount ?? 0) > 0)
            IconButton(key: const Key('mark-all-read'), tooltip: tr('Mark all as read'), onPressed: () => markAllNotificationsRead(ref), icon: const Icon(Icons.done_all)),
          IconButton(key: const Key('notification-settings'), tooltip: tr('What you receive'), onPressed: () => context.push('/notification-settings'), icon: const Icon(Icons.tune)),
        ],
      ),
      body: Column(children: [
        SizedBox(
          height: 56,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: TcSpace.lg, vertical: TcSpace.sm),
            children: [
              for (final t in inboxTabs)
                Padding(
                  padding: const EdgeInsets.only(right: TcSpace.sm),
                  child: ChoiceChip(
                    key: Key('inbox-tab-${t.key}'),
                    selected: _tab == t.key,
                    onSelected: (_) => setState(() => _tab = t.key),
                    label: Row(mainAxisSize: MainAxisSize.min, children: [
                      Text(t.label),
                      if (data != null && _unread(data, t.categories) > 0) ...[
                        const SizedBox(width: 6),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                          decoration: BoxDecoration(color: TcColors.brand, borderRadius: BorderRadius.circular(TcRadius.full)),
                          child: Text('${_unread(data, t.categories)}', style: const TextStyle(color: TcColors.onBrand, fontSize: 12, fontWeight: FontWeight.w700)),
                        ),
                      ],
                    ]),
                  ),
                ),
            ],
          ),
        ),
        Expanded(
          child: AsyncView<NotificationFeed>(
            value: feed,
            onRetry: () => ref.invalidate(inboxProvider(_history)),
            builder: (f) {
              final items = [for (final n in f.items) if (tab.categories.isEmpty || tab.categories.contains(n.category)) n];
              return RefreshIndicator(
                onRefresh: () async {
                  ref.invalidate(notificationsProvider);
                  await ref.read(inboxProvider(_history).future);
                },
                child: ListView(
                  padding: const EdgeInsets.fromLTRB(TcSpace.lg, TcSpace.xs, TcSpace.lg, TcSpace.xl),
                  children: [
                    if (items.isEmpty)
                      Padding(
                        padding: EdgeInsets.only(top: 80),
                        child: EmptyView(icon: Icons.notifications_none, title: tr('Nothing here yet'), message: tr('Booking updates, maintenance reminders and advice for your tractor will appear here.')),
                      ),
                    for (final n in items) Padding(padding: const EdgeInsets.only(bottom: TcSpace.md), child: NotificationCard(note: n, onTap: () => _open(n))),
                    const SizedBox(height: TcSpace.sm),
                    Center(
                      child: TextButton.icon(
                        key: const Key('inbox-history'),
                        onPressed: () => setState(() => _history = !_history),
                        icon: Icon(_history ? Icons.history_toggle_off : Icons.history),
                        label: Text(_history ? tr('Hide reminders that no longer apply') : tr('Show earlier reminders too')),
                      ),
                    ),
                  ],
                ),
              );
            },
          ),
        ),
      ]),
    );
  }
}

/// One message as a card: what it is about, its picture, where its advice comes from and its button.
class NotificationCard extends ConsumerWidget {
  const NotificationCard({super.key, required this.note, required this.onTap, this.compact = false});
  final AppNotification note;
  final VoidCallback onTap;

  /// For the home screen: no picture, the message cut to two lines.
  final bool compact;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = Theme.of(context).textTheme;
    final look = notificationLook(note.type);
    final c = toneColors(look.tone);
    final unread = !note.isRead && !note.isArchived;
    final basis = note.isRecommendation ? basisLook(note.basis) : null;
    return Opacity(
      opacity: note.isArchived ? 0.6 : 1,
      child: Card(
        key: Key('notification-${note.id}'),
        clipBehavior: Clip.antiAlias,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(TcRadius.lg),
          side: BorderSide(color: unread ? TcColors.primary.withValues(alpha: 0.45) : TcColors.border),
        ),
        child: InkWell(
          onTap: onTap,
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            if (!compact && note.imageUrl != null) NetworkPhoto(path: note.imageUrl, height: 140, radius: 0, icon: Icons.image_outlined),
            Padding(
              padding: const EdgeInsets.all(TcSpace.md),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Container(
                    width: 38,
                    height: 38,
                    decoration: BoxDecoration(color: c.bg, shape: BoxShape.circle),
                    child: Icon(look.icon, color: c.fg, size: 20),
                  ),
                  const SizedBox(width: TcSpace.md),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(
                        [tr(categoryLabels[note.category] ?? tr('Update')), if (note.tractorName != null) note.tractorName!].join(' · '),
                        style: t.labelSmall?.copyWith(color: TcColors.textMuted, fontWeight: FontWeight.w600),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      const SizedBox(height: 2),
                      Text(note.title, style: t.titleSmall?.copyWith(fontWeight: unread ? FontWeight.w800 : FontWeight.w600)),
                    ]),
                  ),
                  if (unread) Padding(padding: const EdgeInsets.only(left: TcSpace.sm, top: 4), child: Container(key: Key('unread-${note.id}'), width: 10, height: 10, decoration: const BoxDecoration(color: TcColors.brand, shape: BoxShape.circle))),
                ]),
                const SizedBox(height: TcSpace.sm),
                Text(note.body, style: t.bodyMedium, maxLines: compact ? 2 : 6, overflow: TextOverflow.ellipsis),
                const SizedBox(height: TcSpace.sm),
                Wrap(spacing: TcSpace.sm, runSpacing: TcSpace.xs, crossAxisAlignment: WrapCrossAlignment.center, children: [
                  if (note.priority == 'URGENT') StatusChip(tr('Urgent'), tone: Tone.danger) else if (note.priority == 'HIGH') StatusChip(tr('Important'), tone: Tone.brand),
                  if (basis != null) _BasisChip(basis),
                  if (note.isArchived) StatusChip(tr('No longer needed')),
                  Text(timeAgo(note.createdAt), style: t.bodySmall?.copyWith(color: TcColors.textMuted)),
                ]),
                if (note.action != null && !note.isArchived) ...[
                  const SizedBox(height: TcSpace.md),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: FilledButton(
                      key: Key('notification-action-${note.id}'),
                      style: (note.action!.kind == 'BOOK_SERVICE' ? brandButtonStyle : FilledButton.styleFrom()).merge(FilledButton.styleFrom(minimumSize: const Size(0, 40), padding: const EdgeInsets.symmetric(horizontal: 18))),
                      onPressed: () {
                        if (!note.isRead) unawaited(markNotificationRead(ref, note.id));
                        runNotificationAction(context, ref, note);
                      },
                      child: Text(tr(note.action!.label)),
                    ),
                  ),
                ],
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

class _BasisChip extends StatelessWidget {
  const _BasisChip(this.look);
  final ({String label, Tone tone, IconData icon}) look;

  @override
  Widget build(BuildContext context) {
    final c = toneColors(look.tone);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(color: c.bg, borderRadius: BorderRadius.circular(TcRadius.sm + 2)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(look.icon, size: 14, color: c.fg),
        const SizedBox(width: 4),
        Text(look.label, style: TextStyle(color: c.fg, fontSize: 12, fontWeight: FontWeight.w600)),
      ]),
    );
  }
}

/// The whole message on a sheet: the picture large, the full text, what the source label means, and the button.
Future<void> showNotificationDetail(BuildContext context, WidgetRef ref, AppNotification n) {
  if (!n.isRead) unawaited(markNotificationRead(ref, n.id));
  final basis = n.isRecommendation ? basisLook(n.basis) : null;
  return showModalBottomSheet<void>(
    context: context,
    useRootNavigator: true,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (sheet) {
      final t = Theme.of(sheet).textTheme;
      return SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(TcSpace.lg, 0, TcSpace.lg, TcSpace.xl),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (n.imageUrl != null) ...[NetworkPhoto(path: n.imageUrl, height: 200, icon: Icons.image_outlined), const SizedBox(height: TcSpace.md)],
            Text([tr(categoryLabels[n.category] ?? tr('Update')), if (n.tractorName != null) n.tractorName!].join(' · '), style: t.labelMedium?.copyWith(color: TcColors.textMuted)),
            const SizedBox(height: 4),
            Text(n.title, key: const Key('notification-detail-title'), style: t.titleLarge),
            const SizedBox(height: TcSpace.md),
            Text(n.body, style: t.bodyLarge),
            const SizedBox(height: TcSpace.md),
            Text(timeAgo(n.createdAt), style: t.bodySmall?.copyWith(color: TcColors.textMuted)),
            if (basis != null) ...[
              const SizedBox(height: TcSpace.lg),
              Banner2(
                switch (n.basis) {
                  'VERIFIED_TECHNICAL' => tr("This advice comes from the manufacturer's own figures for your tractor model, checked by our team."),
                  'SUPPLIED_DATA' => tr("This advice comes from service data we hold for your model. It has not yet been checked against the manufacturer's manual; your mechanic will confirm it."),
                  _ => tr('This advice was written by our service team.'),
                },
                tone: basis.tone,
                icon: basis.icon,
              ),
            ],
            if (n.isArchived) ...[const SizedBox(height: TcSpace.md), Banner2(tr('This no longer applies: the work has been done or the reminder was replaced.'), icon: Icons.history)],
            if (n.action != null && !n.isArchived && n.action!.kind != 'VIEW_DETAILS') ...[
              const SizedBox(height: TcSpace.lg),
              SizedBox(
                width: double.infinity,
                child: FilledButton(
                  key: const Key('notification-detail-action'),
                  style: n.action!.kind == 'BOOK_SERVICE' ? brandButtonStyle : null,
                  onPressed: () {
                    Navigator.of(sheet).pop();
                    runNotificationAction(context, ref, n);
                  },
                  child: Text(tr(n.action!.label)),
                ),
              ),
            ],
          ]),
        ),
      );
    },
  );
}

/// What the person agrees to receive. Booking updates always arrive: they are about work the person asked for.
class NotificationSettingsScreen extends ConsumerStatefulWidget {
  const NotificationSettingsScreen({super.key});

  @override
  ConsumerState<NotificationSettingsScreen> createState() => _NotificationSettingsScreenState();
}

final _preferencesProvider = FutureProvider.autoDispose<Map<String, dynamic>>((ref) => ref.watch(apiClientProvider).getMap('me/notification-preferences'));

class _NotificationSettingsScreenState extends ConsumerState<NotificationSettingsScreen> {
  final Map<String, bool> _pending = {};

  Future<void> _set(String key, bool value) async {
    setState(() => _pending[key] = value);
    final ok = await runAction(context, () => ref.read(apiClientProvider).put('me/notification-preferences', body: {key: value}), success: tr('Saved.'));
    if (!mounted) return;
    setState(() => _pending.remove(key));
    if (ok) ref.invalidate(_preferencesProvider);
  }

  @override
  Widget build(BuildContext context) {
    final prefs = ref.watch(_preferencesProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('What you receive'))),
      body: AsyncView<Map<String, dynamic>>(
        value: prefs,
        onRetry: () => ref.invalidate(_preferencesProvider),
        builder: (p) {
          bool on(String k) => _pending[k] ?? (p[k] != false);
          return ListView(padding: const EdgeInsets.all(TcSpace.lg), children: [
            SectionCard(
              padding: EdgeInsets.zero,
              child: Column(children: [
                ListTile(
                  leading: Icon(Icons.receipt_long_outlined),
                  title: Text(tr('Booking updates')),
                  subtitle: Text(tr('Mechanic assigned, on the way, estimate, work done. Always on.')),
                  trailing: Icon(Icons.lock_outline, size: 20, color: TcColors.textMuted),
                ),
                const Divider(height: 1),
                SwitchListTile(
                  key: const Key('pref-maintenance'),
                  secondary: const Icon(Icons.build_circle_outlined),
                  title: Text(tr('Maintenance reminders')),
                  subtitle: Text(tr('When an oil change or a service falls due on your tractor, and advice for it.')),
                  value: on('maintenance'),
                  onChanged: _pending.containsKey('maintenance') ? null : (v) => _set('maintenance', v),
                ),
                const Divider(height: 1),
                SwitchListTile(
                  key: const Key('pref-promotional'),
                  secondary: const Icon(Icons.local_offer_outlined),
                  title: Text(tr('Offers and news')),
                  subtitle: Text(tr('Service offers, service camps and new parts.')),
                  value: on('promotional'),
                  onChanged: _pending.containsKey('promotional') ? null : (v) => _set('promotional', v),
                ),
              ]),
            ),
            const SizedBox(height: TcSpace.md),
            Text(tr('Booking updates and important notices from our team are always sent.'), style: Theme.of(context).textTheme.bodySmall),
          ]);
        },
      ),
    );
  }
}
