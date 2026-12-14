import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/request_kinds.dart';

class BookingCard extends StatelessWidget {
  const BookingCard({super.key, required this.booking});
  final BookingSummary booking;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final kind = requestKindOf(booking.requestKind);
    return Pressable(
      child: Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => context.push('/bookings/${booking.id}'),
        child: Padding(
          padding: const EdgeInsets.all(TcSpace.lg),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    width: 40,
                    height: 40,
                    margin: const EdgeInsets.only(right: 12),
                    decoration: BoxDecoration(
                      color: TcColors.primarySubtle,
                      borderRadius: BorderRadius.circular(TcRadius.md),
                    ),
                    child: Icon(kind.icon, color: TcColors.primary, size: 22),
                  ),
                  Expanded(
                    child: Text(
                      booking.title,
                      style: t.titleMedium,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  if (booking.amount.isNotEmpty) ...[
                    const SizedBox(width: 8),
                    Text(rupees(booking.amount), style: t.titleMedium),
                  ],
                ],
              ),
              const SizedBox(height: 4),
              Text(
                '${booking.tractorName} · ${dayText(booking.scheduledStart)}',
                style: t.bodySmall,
              ),
              Text(tr(booking.slotLabel), style: t.bodySmall),
              if (_stepOf(booking.status) case final step?) ...[
                const SizedBox(height: 10),
                _StepBar(done: step),
              ],
              const SizedBox(height: 10),
              Row(
                children: [
                  StatusChip(
                    customerStatusLabel(booking.status),
                    tone: statusTone(booking.status),
                  ),
                  const Spacer(),
                  if (booking.mechanicName != null)
                    Flexible(
                      child: Text(
                        booking.mechanicName!,
                        style: t.bodySmall,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    ),
    );
  }
}

/// Roughly how far along the 14-step tracker a booking is, from its status alone (the list does not carry the full
/// tracker; the booking screen shows the exact steps). Null for a cancelled booking: no bar.
int? _stepOf(String status) => switch (status) {
      'REQUESTED' => 1,
      'UNDER_REVIEW' || 'QUOTE_SENT' || 'SEARCHING' || 'UNASSIGNED' => 2,
      'ASSIGNED' => 3,
      'EN_ROUTE' => 5,
      'ARRIVED' => 6,
      'INSPECTING' => 7,
      'AWAITING_APPROVAL' => 9,
      'IN_PROGRESS' => 10,
      'COMPLETION_PENDING' => 11,
      'COMPLETED' => 14,
      _ => null,
    };

/// The step-progress bar on a booking card: 14 short segments, the done ones in green, the current one in red.
class _StepBar extends StatelessWidget {
  const _StepBar({required this.done});
  final int done;

  @override
  Widget build(BuildContext context) {
    const total = 14;
    return Semantics(
      label: tr('Step {1} of {2}', {'1': done, '2': total}),
      child: ExcludeSemantics(
        child: Row(
          key: const Key('booking-step-bar'),
          children: [
            for (var i = 1; i <= total; i++) ...[
              Expanded(
                child: Container(
                  height: 5,
                  decoration: BoxDecoration(
                    color: i < done || done == total
                        ? TcColors.secondary
                        : i == done
                        ? TcColors.brand
                        : TcColors.border,
                    borderRadius: BorderRadius.circular(3),
                  ),
                ),
              ),
              if (i < total) const SizedBox(width: 3),
            ],
          ],
        ),
      ),
    );
  }
}
