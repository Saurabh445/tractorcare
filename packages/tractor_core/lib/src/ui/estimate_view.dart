import '../i18n/i18n.dart';
import 'package:material_ui/material_ui.dart';

import '../format.dart';
import '../models/models.dart';
import '../tokens/tractorcare_tokens.dart';
import 'widgets.dart';

String estimateTitle(Estimate e) => e.isExtra ? tr('Extra work') : (e.revisionNo > 1 ? tr('Revised estimate (version {revisionNo})', {'revisionNo': e.revisionNo}) : tr('Estimate'));

({String label, Tone tone}) estimateStatusChip(Estimate e) => switch (e.status) {
      'SENT' => (label: tr('Waiting for the customer'), tone: Tone.warning),
      'APPROVED' => (label: tr('Approved'), tone: Tone.success),
      'REJECTED' => (label: tr('Declined'), tone: Tone.danger),
      'SUPERSEDED' => (label: tr('Replaced by a newer version'), tone: Tone.neutral),
      'EXPIRED' => (label: tr('Expired: the booking was cancelled'), tone: Tone.neutral),
      _ => (label: humanize(e.status), tone: Tone.neutral),
    };

const _typeLabel = {'LABOUR': 'Labour', 'PART': 'Part', 'OTHER': 'Other'};

/// An estimate laid out like a bill: each line (type, description, quantity, price), tax if any, and the total. Used by
/// the customer to decide and by the mechanic to see what was sent.
class EstimateView extends StatelessWidget {
  const EstimateView({super.key, required this.estimate, this.showStatus = true, this.actions});
  final Estimate estimate;
  final bool showStatus;

  /// Buttons under the estimate (the customer's Approve / Decline), or nothing.
  final Widget? actions;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final chip = estimateStatusChip(estimate);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      if (showStatus)
        Padding(
          padding: const EdgeInsets.only(bottom: TcSpace.sm),
          child: Wrap(spacing: 8, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
            StatusChip(chip.label, tone: chip.tone),
            if (estimate.sentAt != null) Text(tr('Sent {1}', {'1': dayTimeText(estimate.sentAt)}), style: t.bodySmall),
          ]),
        ),
      for (final l in estimate.lines)
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 5),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(l.description, style: t.bodyMedium),
                Text('${tr(_typeLabel[l.itemType] ?? humanize(l.itemType))} · ${l.quantity == '1' ? '1' : l.quantity} × ${rupees(l.unitPrice)}', style: t.bodySmall?.copyWith(color: TcColors.textMuted)),
              ]),
            ),
            const SizedBox(width: 12),
            Text(rupees(l.beforeTax), style: t.bodyMedium?.copyWith(fontFeatures: const [FontFeature.tabularFigures()])),
          ]),
        ),
      const Divider(height: 20),
      if (estimate.taxTotal != '0.00')
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 3),
          child: Row(children: [Expanded(child: Text(tr('Tax'), style: t.bodySmall)), Text(rupees(estimate.taxTotal), style: t.bodySmall)]),
        ),
      Row(children: [
        Expanded(child: Text(estimate.isExtra ? tr('Extra to pay if approved') : tr('Total if approved'), style: t.titleSmall)),
        Text(rupees(estimate.grandTotal), key: const Key('estimate-total'), style: t.titleMedium?.copyWith(color: TcColors.primary, fontWeight: FontWeight.w800)),
      ]),
      if (estimate.notes != null && estimate.notes!.isNotEmpty) Padding(padding: const EdgeInsets.only(top: TcSpace.sm), child: Text(estimate.notes!, style: t.bodyMedium)),
      if (estimate.status == 'REJECTED' && (estimate.decisionNote?.isNotEmpty ?? false))
        Padding(padding: const EdgeInsets.only(top: TcSpace.sm), child: Text(tr('Reason given: {decisionNote}', {'decisionNote': estimate.decisionNote}), style: t.bodySmall?.copyWith(color: TcColors.textMuted))),
      if (actions != null) Padding(padding: const EdgeInsets.only(top: TcSpace.md), child: actions),
    ]);
  }
}
