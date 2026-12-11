import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/models.dart';
import '../data/providers.dart';
import '../data/request_kinds.dart';
import 'booking_card.dart';
import 'inbox_screen.dart';

class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    final name = session is SessionSignedIn
        ? (session.user.fullName ?? '').split(' ').first
        : '';
    final config = ref.watch(publicConfigProvider).value;
    final active = ref.watch(bookingsProvider('active'));
    final tractors = ref.watch(tractorsProvider);
    final t = Theme.of(context).textTheme;
    final kinds = requestKinds.where((k) => k.value != 'OTHER').toList();
    final other = requestKindOf('OTHER');

    return Scaffold(
      body: SafeArea(
        child: RefreshIndicator(
          onRefresh: () async {
            ref.invalidate(bookingsProvider('active'));
            ref.invalidate(tractorsProvider);
            await ref.read(bookingsProvider('active').future);
          },
          child: ListView(
            padding: const EdgeInsets.fromLTRB(
              TcSpace.lg,
              TcSpace.md,
              TcSpace.lg,
              TcSpace.xl,
            ),
            children: [
              // The brand and the bell on one line, then a plain greeting.
              Row(
                children: [
                  Expanded(
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: BrandMark(name: config?.brandName ?? 'TractorCare', size: 30),
                    ),
                  ),
                  NotificationBell(
                    onPressed: () => context.push('/notifications'),
                  ),
                ],
              ),
              const SizedBox(height: TcSpace.lg),
              Text(
                name.isEmpty ? 'Hello' : 'Hello, $name',
                style: t.titleLarge?.copyWith(fontSize: 20),
              ),
              const SizedBox(height: 2),
              Text('What does your tractor need today?', style: t.bodySmall),
              const SizedBox(height: TcSpace.lg),
              if (config?.devMode == true && config?.devNotice != null) ...[
                Banner2(
                  config!.devNotice!,
                  tone: Tone.warning,
                  icon: Icons.science_outlined,
                ),
                const SizedBox(height: TcSpace.lg),
              ],
              HeroBanner(
                image: TcImage.tractorRed,
                title: 'Service and repair at your farm',
                subtitle: 'A verified mechanic comes to you. Prices shown before you book.',
                action: FilledButton(
                  key: const Key('banner-book'),
                  style: brandButtonStyle.merge(FilledButton.styleFrom(
                    minimumSize: const Size(0, 40),
                    padding: const EdgeInsets.symmetric(horizontal: 18),
                  )),
                  onPressed: () => context.push('/book?kind=SERVICING'),
                  child: const Text('Book now'),
                ),
              ),
              const _ForYourTractor(),
              const SizedBox(height: TcSpace.xl),
              Text('Our services', style: t.titleMedium),
              const SizedBox(height: TcSpace.md),
              GridView.count(
                crossAxisCount: 2,
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                mainAxisSpacing: TcSpace.md,
                crossAxisSpacing: TcSpace.md,
                childAspectRatio: 1.12,
                children: [
                  for (final k in kinds) _ServiceCard(kind: k),
                ],
              ),
              const SizedBox(height: TcSpace.md),
              _OtherCard(kind: other),
              const SizedBox(height: TcSpace.xl),
              Row(
                children: [
                  Expanded(child: Text('Your tractors', style: t.titleMedium)),
                  TextButton(
                    onPressed: () => context.go('/tractors'),
                    child: const Text('See all'),
                  ),
                ],
              ),
              tractors.when(
                loading: () => const Skeleton(height: 84),
                error: (e, _) => const SizedBox.shrink(),
                data: (list) => list.isEmpty
                    ? _AddTractorCard(onTap: () => context.push('/tractors/add'))
                    : SizedBox(
                        height: 92,
                        child: ListView.separated(
                          scrollDirection: Axis.horizontal,
                          itemCount: list.length,
                          separatorBuilder: (_, _) =>
                              const SizedBox(width: TcSpace.md),
                          itemBuilder: (_, i) => _TractorChip(tractor: list[i]),
                        ),
                      ),
              ),
              const SizedBox(height: TcSpace.xl),
              Text('Your active bookings', style: t.titleMedium),
              const SizedBox(height: TcSpace.md),
              active.when(
                loading: () => const SkeletonList(count: 2),
                error: (e, _) => ErrorView(
                  error: e,
                  onRetry: () => ref.invalidate(bookingsProvider('active')),
                ),
                data: (list) => list.isEmpty
                    ? const EmptyView(
                        icon: Icons.event_available_outlined,
                        title: 'No active bookings',
                        message:
                            'When you book a service, you can follow it here.',
                      )
                    : Column(
                        children: [
                          for (final b in list)
                            Padding(
                              padding: const EdgeInsets.only(
                                bottom: TcSpace.md,
                              ),
                              child: BookingCard(booking: b),
                            ),
                        ],
                      ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// A service with its own photograph. Opens the booking form for that kind of request.
class _ServiceCard extends StatelessWidget {
  const _ServiceCard({required this.kind});
  final RequestKindInfo kind;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Pressable(
      child: Card(
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          key: Key(
            kind.value == 'SERVICING' ? 'book-service' : 'request-${kind.value}',
          ),
          onTap: () => context.push('/book?kind=${kind.value}'),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(child: TcPhoto(kind.image, radius: 0)),
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 10, 12, 11),
                child: Text(
                  kind.shortTitle,
                  style: t.titleMedium?.copyWith(fontSize: 14.5),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _OtherCard extends StatelessWidget {
  const _OtherCard({required this.kind});
  final RequestKindInfo kind;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Pressable(
      child: Card(
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          key: Key('request-${kind.value}'),
          onTap: () => context.push('/book?kind=${kind.value}'),
          child: Row(
            children: [
              TcPhoto(kind.image, width: 92, height: 72, radius: 0),
              const SizedBox(width: TcSpace.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(kind.title, style: t.titleMedium?.copyWith(fontSize: 15)),
                    Text(kind.subtitle, style: t.bodySmall),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right, color: TcColors.textMuted),
              const SizedBox(width: TcSpace.sm),
            ],
          ),
        ),
      ),
    );
  }
}

class _TractorChip extends StatelessWidget {
  const _TractorChip({required this.tractor});
  final Tractor tractor;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final facts = [
      if (tractor.horsepower != null) '${tractor.horsepower} HP',
      if (tractor.manufacturingYear != null) '${tractor.manufacturingYear}',
    ].join(' · ');
    return Pressable(
      child: SizedBox(
        width: 240,
        child: Card(
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: () => context.push('/tractors/${tractor.id}'),
            child: Padding(
              padding: const EdgeInsets.all(TcSpace.md),
              child: Row(
                children: [
                  Container(
                    width: 48,
                    height: 48,
                    decoration: BoxDecoration(
                      color: TcColors.primarySubtle,
                      borderRadius: BorderRadius.circular(TcRadius.md),
                    ),
                    child: const Icon(
                      Icons.agriculture,
                      color: TcColors.primary,
                      size: 26,
                    ),
                  ),
                  const SizedBox(width: TcSpace.md),
                  Expanded(
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          tractor.displayName,
                          style: t.titleMedium?.copyWith(fontSize: 15),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                        if (facts.isNotEmpty) Text(facts, style: t.bodySmall),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _AddTractorCard extends StatelessWidget {
  const _AddTractorCard({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Card(
      clipBehavior: Clip.antiAlias,
      child: ListTile(
        onTap: onTap,
        leading: const Icon(Icons.add_circle_outline, color: TcColors.primary),
        title: const Text('Add your tractor'),
        subtitle: const Text('Save it once and book faster next time.'),
        trailing: const Icon(Icons.chevron_right),
      ),
    );
  }
}

/// The newest unread reminders, recommendations and messages (not booking updates, which have their own section),
/// with their buttons, so the most useful advice is one tap from Home. Hidden when there is none.
class _ForYourTractor extends ConsumerWidget {
  const _ForYourTractor();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final feed = ref.watch(notificationsProvider).value;
    final items = [for (final n in feed?.items ?? const <AppNotification>[]) if (!n.isBooking && !n.isRead && !n.isArchived) n].take(2).toList();
    if (items.isEmpty) return const SizedBox.shrink();
    final t = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.only(top: TcSpace.xl),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text('For your tractor', key: const Key('home-recommendations'), style: t.titleMedium)),
          TextButton(onPressed: () => context.push('/notifications'), child: const Text('See all')),
        ]),
        for (final n in items)
          Padding(
            padding: const EdgeInsets.only(bottom: TcSpace.md),
            child: NotificationCard(note: n, compact: true, onTap: () => showNotificationDetail(context, ref, n)),
          ),
      ]),
    );
  }
}
