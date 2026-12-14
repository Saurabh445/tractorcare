import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/providers.dart';
import 'booking_card.dart';

class BookingsScreen extends ConsumerStatefulWidget {
  const BookingsScreen({super.key});

  @override
  ConsumerState<BookingsScreen> createState() => _BookingsScreenState();
}

class _BookingsScreenState extends ConsumerState<BookingsScreen> {
  String _scope = 'active';

  @override
  Widget build(BuildContext context) {
    final list = ref.watch(bookingsProvider(_scope));
    return Scaffold(
      appBar: AppBar(
        title: Text(tr('My bookings')),
        actions: [
          NotificationBell(onPressed: () => context.push('/notifications')),
        ],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(
              TcSpace.lg,
              TcSpace.md,
              TcSpace.lg,
              TcSpace.sm,
            ),
            child: SizedBox(
              width: double.infinity,
              child: SegmentedButton<String>(
                segments: [
                  ButtonSegment(value: 'active', label: Text(tr('Active'))),
                  ButtonSegment(value: 'history', label: Text(tr('Past'))),
                ],
                selected: {_scope},
                onSelectionChanged: (s) => setState(() => _scope = s.first),
              ),
            ),
          ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: () async {
                ref.invalidate(bookingsProvider(_scope));
                await ref.read(bookingsProvider(_scope).future);
              },
              child: AsyncView<List<BookingSummary>>(
                value: list,
                onRetry: () => ref.invalidate(bookingsProvider(_scope)),
                builder: (items) => items.isEmpty
                    ? ListView(
                        children: [
                          SizedBox(
                            height: 320,
                            child: EmptyView(
                              icon: Icons.receipt_long_outlined,
                              title: _scope == 'active'
                                  ? tr('No active bookings')
                                  : tr('No past bookings yet'),
                              message: _scope == 'active'
                                  ? tr('Book a service from the Home tab.')
                                  : tr('Completed and cancelled bookings appear here.'),
                            ),
                          ),
                        ],
                      )
                    : ListView.separated(
                        padding: const EdgeInsets.all(TcSpace.lg),
                        itemCount: items.length,
                        separatorBuilder: (_, _) =>
                            const SizedBox(height: TcSpace.md),
                        itemBuilder: (c, i) => BookingCard(booking: items[i]),
                      ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
