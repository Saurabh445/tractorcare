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
              Text(booking.slotLabel, style: t.bodySmall),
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
