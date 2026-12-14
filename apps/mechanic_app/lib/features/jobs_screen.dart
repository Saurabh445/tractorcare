import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/models.dart';
import '../data/providers.dart';

class JobsScreen extends ConsumerStatefulWidget {
  const JobsScreen({super.key});

  @override
  ConsumerState<JobsScreen> createState() => _JobsScreenState();
}

/// How many unread notifications the Jobs screen shows as cards; the rest are one tap away on the Notifications screen.
const _newCards = 3;

class _JobsScreenState extends ConsumerState<JobsScreen> {
  Timer? _poll;
  Timer? _tick;
  DateTime _now = DateTime.now();

  @override
  void initState() {
    super.initState();
    // Jobs and notifications arrive by asking the server, not by push notification (not built yet), so ask often while on this screen.
    _poll = Timer.periodic(const Duration(seconds: 8), (_) => _reload());
    _tick = Timer.periodic(
      const Duration(seconds: 1),
      (_) => mounted ? setState(() => _now = DateTime.now()) : null,
    );
  }

  @override
  void dispose() {
    _poll?.cancel();
    _tick?.cancel();
    super.dispose();
  }

  void _reload() {
    if (!mounted) return;
    ref.invalidate(offersProvider);
    ref.invalidate(jobsProvider('active'));
    ref.invalidate(notificationsProvider);
  }

  Future<void> _openFrom(AppNotification n) async {
    await ref
        .read(apiClientProvider)
        .post('me/notifications/${n.id}/read')
        .catchError((Object _) => null);
    ref.invalidate(notificationsProvider);
    if (mounted && n.bookingId != null) context.push('/jobs/${n.bookingId}');
  }

  Future<void> _dismiss(AppNotification n) async {
    await ref
        .read(apiClientProvider)
        .post('me/notifications/${n.id}/read')
        .catchError((Object _) => null);
    ref.invalidate(notificationsProvider);
  }

  Future<void> _dismissAll() async {
    await ref
        .read(apiClientProvider)
        .post('me/notifications/read-all')
        .catchError((Object _) => null);
    ref.invalidate(notificationsProvider);
  }

  Future<void> _setDuty(bool on) async {
    final ok = await runAction(
      context,
      () => ref
          .read(apiClientProvider)
          .put('mechanic/availability', body: {'isAvailable': on}),
      success: on
          ? tr('You are on duty. Our team can now assign jobs to you.')
          : tr('You are off duty.'),
    );
    if (ok) ref.invalidate(profileProvider);
  }

  Future<void> _accept(Offer o) async {
    final ok = await runAction(
      context,
      () => ref.read(apiClientProvider).post('mechanic/offers/${o.id}/accept'),
      success: tr('Job accepted.'),
    );
    if (ok) {
      _reload();
      if (mounted) context.push('/jobs/${o.bookingId}');
    } else {
      _reload();
    }
  }

  Future<void> _reject(Offer o) async {
    final c = TextEditingController();
    final reason = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('Pass on this job?')),
        content: TextField(
          controller: c,
          decoration: InputDecoration(labelText: tr('Reason (optional)')),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: Text(tr('Go back')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, c.text.trim()),
            child: Text(tr('Pass')),
          ),
        ],
      ),
    );
    if (reason == null || !mounted) return;
    await runAction(
      context,
      () => ref
          .read(apiClientProvider)
          .post(
            'mechanic/offers/${o.id}/reject',
            body: {if (reason.isNotEmpty) 'reason': reason},
          ),
      success: tr('Passed. The job goes to another mechanic.'),
    );
    _reload();
  }

  @override
  Widget build(BuildContext context) {
    final profile = ref.watch(profileProvider);
    final earnings = ref.watch(earningsProvider);
    final offers = ref.watch(offersProvider);
    final active = ref.watch(jobsProvider('active'));
    final notifications = ref.watch(notificationsProvider);
    final config = ref.watch(publicConfigProvider).value;
    final t = Theme.of(context).textTheme;

    final p = profile.value;
    final jobs = active.value ?? const <BookingSummary>[];
    final assigned = jobs.where((j) => j.status == 'ASSIGNED').length;
    return Scaffold(
      body: SafeArea(
        child: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(profileProvider);
          ref.invalidate(earningsProvider);
          _reload();
          await ref.read(jobsProvider('active').future);
        },
        child: ListView(
          padding: const EdgeInsets.fromLTRB(TcSpace.lg, TcSpace.md, TcSpace.lg, TcSpace.xl),
          children: [
            // Where job offers come from (tap to change) and the bell, then who is signed in and whether they are on duty.
            Row(
              children: [
                const Expanded(child: LocationBar()),
                const SizedBox(width: TcSpace.sm),
                NotificationBell(onPressed: () => context.push('/notifications')),
              ],
            ),
            const LocationSuggestion(),
            const SizedBox(height: TcSpace.lg),
            Row(
              children: [
                GestureDetector(
                  key: const Key('home-avatar'),
                  onTap: () => context.go('/profile'),
                  child: ProfilePhoto(name: p?.fullName ?? '', photoUrl: p?.photoUrl, radius: 22),
                ),
                const SizedBox(width: TcSpace.md),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        p == null || p.fullName.isEmpty ? tr('Welcome') : tr('Welcome, {1}', {'1': p.fullName.split(' ').first}),
                        style: t.titleLarge?.copyWith(fontSize: 19),
                      ),
                      Row(
                        children: [
                          Text(tr('{1} mechanic', {'1': config?.brandName ?? tr('TractorMitra')}), style: t.bodySmall),
                          if (p != null && p.approved) ...[
                            const SizedBox(width: 8),
                            Container(
                              width: 8,
                              height: 8,
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                color: p.isAvailable ? TcColors.success : TcColors.borderStrong,
                              ),
                            ),
                            const SizedBox(width: 4),
                            Text(
                              p.isAvailable ? tr('On duty') : tr('Off duty'),
                              style: t.bodySmall?.copyWith(
                                color: p.isAvailable ? TcColors.success : TcColors.textMuted,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ],
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: TcSpace.lg),
            // The on/off duty switch comes first on the landing screen: it decides whether the team can assign jobs.
            profile.when(
              loading: () => const SizedBox(height: 90, child: LoadingView()),
              error: (e, _) => ErrorView(
                error: e,
                onRetry: () => ref.invalidate(profileProvider),
              ),
              data: (p) => _DutyCard(profile: p, onToggle: _setDuty),
            ),
            const SizedBox(height: TcSpace.lg),
            // One work summary, as field-service tools show it: real counts (open jobs from the server, completed jobs
            // from the mechanic's record) and the balance underneath, which opens Earnings.
            Card(
              clipBehavior: Clip.antiAlias,
              child: Column(
                children: [
                  IntrinsicHeight(
                    child: Row(
                      children: [
                        Expanded(child: _Count(value: active.hasValue ? '$assigned' : '–', label: tr('Assigned'))),
                        const VerticalDivider(width: 1),
                        Expanded(child: _Count(value: active.hasValue ? '${jobs.length - assigned}' : '–', label: tr('In progress'))),
                        const VerticalDivider(width: 1),
                        Expanded(child: _Count(value: p == null ? '–' : '${p.jobsCompleted}', label: tr('Completed'))),
                      ],
                    ),
                  ),
                  ...earnings.maybeWhen(
                    data: (e) => [
                      const Divider(height: 1),
                      InkWell(
                        key: const Key('home-earnings'),
                        onTap: () => context.go('/earnings'),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: TcSpace.lg, vertical: TcSpace.md),
                          child: Row(
                            children: [
                              const Icon(Icons.account_balance_wallet_outlined, color: TcColors.textMuted, size: 22),
                              const SizedBox(width: TcSpace.md),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(tr('Your balance'), style: t.bodySmall?.copyWith(fontSize: 13)),
                                    Text(rupees(e.balance), style: t.titleLarge?.copyWith(fontSize: 19)),
                                  ],
                                ),
                              ),
                              Text(tr('{1} earned', {'1': rupees(e.totalEarned)}), style: t.bodySmall?.copyWith(fontSize: 13)),
                              const SizedBox(width: 4),
                              const Icon(Icons.chevron_right, color: TcColors.textMuted),
                            ],
                          ),
                        ),
                      ),
                    ],
                    orElse: () => const <Widget>[],
                  ),
                ],
              ),
            ),
            if (config?.devMode == true && config?.devNotice != null) ...[
              const SizedBox(height: TcSpace.lg),
              Banner2(
                config!.devNotice!,
                tone: Tone.warning,
                icon: Icons.science_outlined,
              ),
            ],
            ...notifications.maybeWhen(
              data: (feed) => feed.unread.isEmpty
                  ? const <Widget>[]
                  : [
                      const SizedBox(height: TcSpace.xl),
                      Row(
                        children: [
                          Expanded(
                            child: Text(tr('New for you'), style: t.titleMedium),
                          ),
                          if (feed.unread.length > 1)
                            TextButton(
                              onPressed: _dismissAll,
                              child: Text(tr('Clear all')),
                            ),
                          TextButton(
                            key: const Key('see-all-notifications'),
                            onPressed: () => context.push('/notifications'),
                            child: Text(
                              feed.unread.length > _newCards
                                  ? tr('See all {length}', {'length': feed.unread.length})
                                  : tr('See all'),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: TcSpace.sm),
                      for (final n in feed.unread.take(_newCards))
                        Padding(
                          padding: const EdgeInsets.only(bottom: TcSpace.md),
                          child: _NotificationCard(
                            note: n,
                            onOpen: () => _openFrom(n),
                            onDismiss: () => _dismiss(n),
                          ),
                        ),
                    ],
              orElse: () => const <Widget>[],
            ),
            const SizedBox(height: TcSpace.xl),
            Text(tr('Jobs assigned to you'), style: t.titleMedium),
            const SizedBox(height: TcSpace.md),
            active.when(
              loading: () => const SizedBox(height: 100, child: LoadingView()),
              error: (e, _) => ErrorView(
                error: e,
                onRetry: () => ref.invalidate(jobsProvider('active')),
              ),
              data: (list) => list.isEmpty
                  ? SectionCard(
                      child: Text(
                        profile.value?.isAvailable == true
                            ? tr("Nothing yet. When our team assigns you a job you will see it here within seconds, and the customer's details will be on it.")
                            : tr('Nothing yet. Go on duty so our team can assign jobs to you.'),
                        style: t.bodyMedium,
                      ),
                    )
                  : Column(
                      children: [
                        for (final j in list)
                          Padding(
                            padding: const EdgeInsets.only(bottom: TcSpace.md),
                            child: JobCard(job: j),
                          ),
                      ],
                    ),
            ),
            // Offers only exist when automatic matching is switched on. With manual assignment this stays out of sight.
            ...offers.maybeWhen(
              data: (list) => list.isEmpty
                  ? const <Widget>[]
                  : [
                      const SizedBox(height: TcSpace.xl),
                      Text(tr('New job offers'), style: t.titleMedium),
                      const SizedBox(height: TcSpace.md),
                      for (final o in list)
                        Padding(
                          padding: const EdgeInsets.only(bottom: TcSpace.md),
                          child: _OfferCard(
                            offer: o,
                            now: _now,
                            onAccept: () => _accept(o),
                            onReject: () => _reject(o),
                          ),
                        ),
                    ],
              orElse: () => const <Widget>[],
            ),
          ],
        ),
      ),
      ),
    );
  }
}

String _initials(String name) {
  // Words only: a note such as "(demo)" in the name is not part of anyone's initials.
  final parts = name.trim().split(RegExp(r'\s+')).where((s) => RegExp(r'^\p{L}', unicode: true).hasMatch(s)).toList();
  if (parts.isEmpty) return '?';
  return (parts.first[0] + (parts.length > 1 ? parts.last[0] : '')).toUpperCase();
}

/// One number on the Home screen with what it counts.
class _Count extends StatelessWidget {
  const _Count({required this.value, required this.label});
  final String value;
  final String label;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: TcSpace.md, horizontal: TcSpace.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(value, style: t.headlineSmall?.copyWith(fontSize: 22)),
          Text(label, style: t.bodySmall?.copyWith(fontSize: 13)),
        ],
      ),
    );
  }
}

class _NotificationCard extends StatelessWidget {
  const _NotificationCard({
    required this.note,
    required this.onOpen,
    required this.onDismiss,
  });
  final AppNotification note;
  final VoidCallback onOpen;
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final assigned = note.type == 'JOB_ASSIGNED';
    // A job taken away from the mechanic cannot be opened any more; every other message about a booking can.
    final canOpen = note.bookingId != null && note.type != 'JOB_REMOVED';
    final tone = assigned ? Tone.info : Tone.warning;
    final c = toneColors(tone);
    // A white card; only the icon carries the colour (blue-green for a new job, amber for everything else).
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(TcSpace.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(color: c.bg, borderRadius: BorderRadius.circular(TcRadius.md)),
                  child: Icon(notificationLook(note.type).icon, color: c.fg, size: 20),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        note.title,
                        style: t.titleMedium,
                      ),
                      const SizedBox(height: 2),
                      Text(
                        note.body,
                        style: t.bodySmall?.copyWith(fontSize: 14.5),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: TcSpace.md),
            Row(
              children: [
                if (canOpen)
                  Expanded(
                    flex: 2,
                    child: FilledButton.icon(
                      key: Key('open-${note.id}'),
                      style: brandButtonStyle,
                      onPressed: onOpen,
                      icon: const Icon(Icons.open_in_new),
                      label: Text(tr('Open job')),
                    ),
                  )
                else
                  const Spacer(flex: 2),
                const SizedBox(width: 12),
                Expanded(
                  child: OutlinedButton(
                    key: Key('dismiss-${note.id}'),
                    onPressed: onDismiss,
                    child: Text(tr('Got it')),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _DutyCard extends StatelessWidget {
  const _DutyCard({required this.profile, required this.onToggle});
  final MechanicProfile profile;
  final Future<void> Function(bool) onToggle;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    if (!profile.approved) {
      final (tone, title, text) = switch (profile.approvalStatus) {
        'REJECTED' => (
          Tone.danger,
          'Application not approved',
          profile.rejectionReason ?? tr('Please contact our team.'),
        ),
        'SUSPENDED' => (
          Tone.danger,
          'Your account is suspended',
          profile.suspensionReason ?? tr('Please contact our team.'),
        ),
        _ => (
          Tone.warning,
          'Waiting for approval',
          profile.profileComplete
              ? tr('Our team is checking your details. You will be able to go on duty once you are approved.')
              : tr('Finish your profile (skills and service area) in the Profile tab so our team can approve you.'),
        ),
      };
      return Banner2(
        '$title. $text',
        tone: tone,
        icon: Icons.verified_user_outlined,
      );
    }
    return Card(
      color: profile.isAvailable ? TcColors.successSubtle : null,
      child: SwitchListTile(
        key: const Key('duty-switch'),
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
        value: profile.isAvailable,
        onChanged: (v) => onToggle(v),
        title: Text(
          profile.isAvailable ? tr('You are on duty') : tr('You are off duty'),
          style: t.titleMedium,
        ),
        subtitle: Text(
          profile.isAvailable
              ? tr('Our team can assign jobs to you')
              : profile.profileComplete
              ? tr('Switch on so our team can assign jobs to you')
              : tr('Add your skills and service area first'),
          style: t.bodySmall,
        ),
      ),
    );
  }
}

class _OfferCard extends StatelessWidget {
  const _OfferCard({
    required this.offer,
    required this.now,
    required this.onAccept,
    required this.onReject,
  });
  final Offer offer;
  final DateTime now;
  final Future<void> Function() onAccept;
  final Future<void> Function() onReject;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final left = offer.expiresAt.difference(now);
    final secs = left.inSeconds.clamp(0, 99999);
    final expired = left.isNegative;
    return Card(
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(TcRadius.md),
        side: const BorderSide(color: TcColors.primary, width: 2),
      ),
      child: Padding(
        padding: const EdgeInsets.all(TcSpace.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    offer.services.isEmpty
                        ? tr('Job offer')
                        : offer.services.join(', '),
                    style: t.titleMedium,
                  ),
                ),
                StatusChip(
                  expired
                      ? tr('Expired')
                      : tr('Answer in {1}:{2}', {'1': secs ~/ 60, '2': (secs % 60).toString().padLeft(2, '0')}),
                  tone: expired
                      ? Tone.danger
                      : secs < 30
                      ? Tone.warning
                      : Tone.info,
                ),
              ],
            ),
            const SizedBox(height: 6),
            Text(offer.tractorName, style: t.bodyMedium),
            Text(
              '${dayText(offer.scheduledStart)} · ${tr(offer.slotLabel)}',
              style: t.bodySmall,
            ),
            const SizedBox(height: 6),
            Row(
              children: [
                const Icon(
                  Icons.place_outlined,
                  size: 18,
                  color: TcColors.textMuted,
                ),
                const SizedBox(width: 4),
                Expanded(
                  child: Text(
                    '${offer.serviceAddress}${offer.distanceKm != null ? ' · ${offer.distanceKm} km away' : ''}',
                    style: t.bodySmall,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Text(
              tr('Job value {1}', {'1': rupees(offer.jobValue)}),
              style: t.titleMedium?.copyWith(color: TcColors.primary),
            ),
            const SizedBox(height: TcSpace.md),
            Row(
              children: [
                Expanded(
                  child: BusyButton(
                    label: tr('Pass'),
                    outlined: true,
                    onPressed: expired ? null : onReject,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  flex: 2,
                  child: BusyButton(
                    label: tr('Accept job'),
                    icon: Icons.check,
                    onPressed: expired ? null : onAccept,
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class JobCard extends StatelessWidget {
  const JobCard({super.key, required this.job});
  final BookingSummary job;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Pressable(
      child: Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => context.push('/jobs/${job.id}'),
        child: Padding(
          padding: const EdgeInsets.all(TcSpace.lg),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  CircleAvatar(
                    radius: 20,
                    backgroundColor: TcColors.primarySubtle,
                    child: Text(
                      _initials(job.customerName ?? 'C'),
                      style: const TextStyle(color: TcColors.primary, fontWeight: FontWeight.w700),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      job.title,
                      style: t.titleMedium,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  if (job.amount.isNotEmpty) ...[
                    const SizedBox(width: 8),
                    Text(rupees(job.amount), style: t.titleMedium),
                  ],
                ],
              ),
              const SizedBox(height: 4),
              Text(
                '${job.customerName ?? 'Customer'} · ${job.tractorName}',
                style: t.bodySmall,
              ),
              Text(
                '${dayText(job.scheduledStart)} · ${tr(job.slotLabel)}',
                style: t.bodySmall,
              ),
              if (job.serviceAddress.isNotEmpty)
                Row(
                  children: [
                    const Icon(Icons.place_outlined, size: 16, color: TcColors.textMuted),
                    const SizedBox(width: 4),
                    Expanded(
                      child: Text(
                        job.serviceAddress,
                        style: t.bodySmall,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ],
                ),
              const SizedBox(height: 10),
              StatusChip(
                mechanicStatusLabel(job.status),
                tone: statusTone(job.status),
              ),
            ],
          ),
        ),
      ),
    ),
    );
  }
}
