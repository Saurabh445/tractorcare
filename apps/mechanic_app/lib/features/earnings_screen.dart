import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/models.dart';
import '../data/providers.dart';

String _entryLabel(String type) => switch (type) {
  'ONLINE_PAYABLE' => tr('Online payment: owed to you'),
  'CASH_RECEIVABLE' => tr('Cash collected: commission owed'),
  'PAYOUT' => tr('Payout'),
  'SETTLEMENT_PAYMENT' => tr('Settlement payment'),
  _ => humanize(type),
};

class EarningsScreen extends ConsumerWidget {
  const EarningsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final earnings = ref.watch(earningsProvider);
    final t = Theme.of(context).textTheme;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Earnings'))),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(earningsProvider);
          await ref.read(earningsProvider.future);
        },
        child: AsyncView<Earnings>(
          value: earnings,
          onRetry: () => ref.invalidate(earningsProvider),
          builder: (e) {
            final owesPlatform = isNegativeMoney(e.balance);
            return ListView(
              padding: const EdgeInsets.all(TcSpace.lg),
              children: [
                Card(
                  color: TcColors.primary,
                  child: Padding(
                    padding: const EdgeInsets.all(TcSpace.xl),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          !owesPlatform
                              ? tr('The platform owes you')
                              : tr('You owe the platform'),
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 16,
                          ),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          rupees(absMoney(e.balance)),
                          key: const Key('balance'),
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 36,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          !owesPlatform
                              ? tr('Paid out by our team in a settlement.')
                              : tr('Cash you collected, less your share. Settled with our team.'),
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 14,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: TcSpace.md),
                Row(
                  children: [
                    Expanded(child: _Stat('Jobs done', '${e.jobsCompleted}')),
                    const SizedBox(width: 12),
                    Expanded(
                      child: _Stat(
                        'Platform fee paid',
                        rupees(e.totalCommission),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: TcSpace.xl),
                Text(tr('Settlements'), style: t.titleMedium),
                const SizedBox(height: TcSpace.md),
                if (e.settlements.isEmpty)
                  SectionCard(
                    child: Text(
                      tr('No settlements yet. Our team settles your balance from time to time.'),
                      style: t.bodyMedium,
                    ),
                  )
                else
                  for (final s in e.settlements)
                    Padding(
                      padding: const EdgeInsets.only(bottom: TcSpace.md),
                      child: SectionCard(
                        child: Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    rupees(absMoney(s.netAmount)),
                                    style: t.titleMedium,
                                  ),
                                  Text(
                                    s.direction == 'PAY_MECHANIC'
                                        ? tr('Paid to you')
                                        : s.direction == 'MECHANIC_PAYS'
                                        ? tr('You pay the platform')
                                        : tr('Nothing due'),
                                    style: t.bodySmall,
                                  ),
                                  if (s.payoutReference != null)
                                    Text(
                                      tr('Ref {payoutReference}', {'payoutReference': s.payoutReference}),
                                      style: t.bodySmall,
                                    ),
                                ],
                              ),
                            ),
                            StatusChip(
                              humanize(s.status),
                              tone: s.status == 'PAID'
                                  ? Tone.success
                                  : s.status == 'APPROVED'
                                  ? Tone.info
                                  : Tone.warning,
                            ),
                          ],
                        ),
                      ),
                    ),
                const SizedBox(height: TcSpace.lg),
                Text(tr('Recent activity'), style: t.titleMedium),
                const SizedBox(height: TcSpace.md),
                if (e.entries.isEmpty)
                  SectionCard(
                    child: Text(
                      tr('Money from completed jobs shows up here.'),
                      style: t.bodyMedium,
                    ),
                  )
                else
                  SectionCard(
                    padding: EdgeInsets.zero,
                    child: Column(
                      children: [
                        for (var i = 0; i < e.entries.length; i++) ...[
                          if (i > 0) const Divider(),
                          ListTile(
                            title: Text(
                              _entryLabel(e.entries[i].entryType),
                              style: t.bodyMedium,
                            ),
                            subtitle: Text(
                              '${e.entries[i].bookingNo ?? ''} · ${dayTimeText(e.entries[i].occurredAt)}',
                              style: t.bodySmall,
                            ),
                            trailing: Text(
                              rupees(e.entries[i].amount),
                              style: t.titleMedium?.copyWith(
                                color: e.entries[i].amount.startsWith('-')
                                    ? TcColors.danger
                                    : TcColors.success,
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                const SizedBox(height: TcSpace.xl),
              ],
            );
          },
        ),
      ),
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat(this.label, this.value);
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return SectionCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: t.bodySmall),
          const SizedBox(height: 4),
          Text(value, style: t.titleLarge),
        ],
      ),
    );
  }
}
