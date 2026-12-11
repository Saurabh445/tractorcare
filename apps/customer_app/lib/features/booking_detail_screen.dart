import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/providers.dart';

class BookingDetailScreen extends ConsumerStatefulWidget {
  const BookingDetailScreen({super.key, required this.id, this.justCreated = false});
  final String id;

  /// True when the customer arrives straight from sending the request: the page opens with a confirmation.
  final bool justCreated;

  @override
  ConsumerState<BookingDetailScreen> createState() =>
      _BookingDetailScreenState();
}

class _BookingDetailScreenState extends ConsumerState<BookingDetailScreen> {
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    // While a job is moving, keep the screen current without the customer pulling to refresh.
    _poll = Timer.periodic(const Duration(seconds: 6), (_) {
      final status = ref.read(bookingProvider(widget.id)).value?.status;
      if (mounted && (status == null || !terminalStatuses.contains(status))) {
        ref.invalidate(bookingProvider(widget.id));
      }
    });
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  void _refresh() {
    ref.invalidate(bookingProvider(widget.id));
    ref.invalidate(bookingsProvider('active'));
    ref.invalidate(bookingsProvider('history'));
  }

  Future<void> _cancel(BookingDetail b) async {
    final reason = await _askReason(
      context,
      'Cancel this booking?',
      'You can cancel until the work starts. Tell us why (optional).',
    );
    if (reason == null || !mounted) return;
    final ok = await runAction(
      context,
      () => ref
          .read(apiClientProvider)
          .post(
            'bookings/${b.id}/cancel',
            body: {if (reason.isNotEmpty) 'reason': reason},
          ),
      success: 'Booking cancelled.',
    );
    if (ok) _refresh();
  }

  Future<void> _decidePart(BookingDetail b, ExtraPart p, bool approve) async {
    if (!approve) {
      final sure = await confirmDialog(
        context,
        title: 'Decline this part?',
        message:
            '${p.name} will not be fitted or charged. The mechanic carries on with the agreed work.',
        confirmLabel: 'Decline',
        danger: true,
      );
      if (!sure || !mounted) return;
    }
    final ok = await runAction(
      context,
      () => ref
          .read(apiClientProvider)
          .post(
            'bookings/${b.id}/parts/${p.id}/${approve ? 'approve' : 'reject'}',
          ),
      success: approve ? 'Approved. The mechanic can carry on.' : 'Declined.',
    );
    if (ok) _refresh();
  }

  Future<void> _decideEstimate(
    BookingDetail b,
    Estimate e,
    bool approve,
  ) async {
    String? reason;
    if (approve) {
      final sure = await confirmDialog(
        context,
        title: 'Approve this ${e.isExtra ? 'extra work' : 'estimate'}?',
        message:
            '${rupees(e.grandTotal)} will be ${e.isExtra ? 'added to your bill' : 'your price for this job'}, and the mechanic will ${e.isExtra ? 'carry on' : 'start the work'}.',
        confirmLabel: 'Approve',
      );
      if (!sure || !mounted) return;
    } else {
      reason = await _askReason(
        context,
        'Decline this ${e.isExtra ? 'extra work' : 'estimate'}?',
        e.isExtra
            ? 'The mechanic carries on with the agreed work only. Tell us why (optional).'
            : 'Nothing will be charged and the work will not start. The mechanic can send you a new estimate. Tell us why (optional).',
        confirmLabel: 'Decline',
      );
      if (reason == null || !mounted) return;
    }
    final ok = await runAction(
      context,
      () => ref
          .read(apiClientProvider)
          .post(
            'bookings/${b.id}/estimates/${e.id}/${approve ? 'approve' : 'reject'}',
            body: {if (reason != null && reason.isNotEmpty) 'reason': reason},
          ),
      success: approve
          ? 'Approved. The mechanic can start.'
          : 'Declined. The mechanic has been told.',
    );
    if (ok) _refresh();
  }

  Future<void> _payOnline(BookingDetail b) async {
    final ok = await runAction(
      context,
      () => ref.read(apiClientProvider).post('bookings/${b.id}/pay/simulate'),
      success: 'Payment recorded.',
    );
    if (ok) _refresh();
  }

  @override
  Widget build(BuildContext context) {
    final booking = ref.watch(bookingProvider(widget.id));
    final config = ref.watch(publicConfigProvider).value;
    return Scaffold(
      appBar: AppBar(title: Text(booking.value?.bookingNo ?? 'Booking')),
      body: RefreshIndicator(
        onRefresh: () async {
          _refresh();
          await ref.read(bookingProvider(widget.id).future);
        },
        child: AsyncView<BookingDetail>(
          value: booking,
          onRetry: _refresh,
          builder: (b) => _body(context, b, config),
        ),
      ),
    );
  }

  Widget _body(BuildContext context, BookingDetail b, PublicConfig? config) {
    final t = Theme.of(context).textTheme;
    final paid = b.payment != null && (b.payment!.status == 'SUCCEEDED');
    final cashWaiting = b.payment != null && b.payment!.status == 'RECORDED';
    final simulated = config?.paymentsMode == 'simulated';

    return ListView(
      padding: const EdgeInsets.all(TcSpace.lg),
      children: [
        if (widget.justCreated) ...[
          Card(
            key: const Key('request-sent'),
            color: TcColors.primarySubtle,
            child: Padding(
              padding: const EdgeInsets.all(TcSpace.lg),
              child: Row(
                children: [
                  const SuccessTick(size: 48),
                  const SizedBox(width: TcSpace.lg),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('Request sent', style: t.titleMedium),
                        Text(
                          'Booking ${b.bookingNo}. You can follow every step below.',
                          style: t.bodySmall,
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: TcSpace.lg),
        ],
        Row(
          children: [
            Expanded(
              child: StatusChip(
                customerStatusLabel(b.status),
                tone: statusTone(b.status),
              ),
            ),
            Text(dayText(b.scheduledStart), style: t.bodySmall),
          ],
        ),
        if (b.tracker != null) ...[
          const SizedBox(height: TcSpace.md),
          TrackerSummary(tracker: b.tracker!),
        ],
        const SizedBox(height: TcSpace.lg),
        if (b.status == 'COMPLETION_PENDING' && b.completionCode != null)
          Card(
            color: TcColors.primarySubtle,
            child: Padding(
              padding: const EdgeInsets.all(TcSpace.xl),
              child: Column(
                children: [
                  Text('The work is finished', style: t.titleMedium),
                  const SizedBox(height: 6),
                  Text(
                    'Check the work, then give this code to the mechanic to close the job.',
                    textAlign: TextAlign.center,
                    style: t.bodyMedium,
                  ),
                  const SizedBox(height: 14),
                  Text(
                    b.completionCode!,
                    key: const Key('completion-code'),
                    style: const TextStyle(
                      fontSize: 44,
                      letterSpacing: 10,
                      fontWeight: FontWeight.w800,
                      color: TcColors.onPrimarySubtle,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    'Only give it once you are happy with the work.',
                    style: t.bodySmall,
                  ),
                ],
              ),
            ),
          ),
        if (b.waitingEstimate != null) ...[
          Card(
            key: const Key('estimate-card'),
            color: TcColors.warningSubtle,
            child: Padding(
              padding: const EdgeInsets.all(TcSpace.lg),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Icon(
                        Icons.request_quote_outlined,
                        color: TcColors.warning,
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          b.waitingEstimate!.isExtra
                              ? 'Your mechanic found extra work'
                              : 'Your mechanic sent an estimate',
                          style: t.titleMedium,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text(
                    b.waitingEstimate!.isExtra
                        ? 'This is on top of your agreed price. Nothing is added unless you approve it.'
                        : 'Nothing is charged and the work does not start until you approve.',
                    style: t.bodySmall,
                  ),
                  const SizedBox(height: TcSpace.md),
                  EstimateView(
                    estimate: b.waitingEstimate!,
                    showStatus: false,
                    actions: Row(
                      children: [
                        Expanded(
                          child: BusyButton(
                            key: const Key('estimate-decline'),
                            spinner: false,
                            label: 'Decline',
                            outlined: true,
                            onPressed: () =>
                                _decideEstimate(b, b.waitingEstimate!, false),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: BusyButton(
                            key: const Key('estimate-approve'),
                            spinner: false,
                            label: 'Approve',
                            onPressed: () =>
                                _decideEstimate(b, b.waitingEstimate!, true),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: TcSpace.md),
        ],
        if (b.status == 'UNASSIGNED')
          const Banner2(
            'No mechanic has been assigned yet. Our team has been told and will help.',
            tone: Tone.warning,
            icon: Icons.hourglass_top,
          ),
        if (b.status == 'SEARCHING' || b.status == 'REQUESTED')
          const Banner2(
            'We have your request. Our team is choosing a mechanic and you will see their name here as soon as they are assigned.',
            icon: Icons.search,
          ),
        if (b.status == 'ASSIGNED' &&
            b.mechanic != null &&
            b.mechanicConfirmedAt == null)
          Banner2(
            '${b.mechanic!.fullName} has been assigned and will call you to confirm the visit.',
            icon: Icons.phone_in_talk_outlined,
          ),
        if (b.mechanicConfirmedAt != null && b.status == 'ASSIGNED')
          Banner2(
            'Your mechanic has spoken to you and confirmed the visit.',
            tone: Tone.success,
            icon: Icons.check_circle_outline,
          ),
        if (b.status == 'CANCELLED')
          Banner2(
            b.cancellationReason == null || b.cancellationReason!.isEmpty
                ? 'This booking was cancelled.'
                : 'Cancelled: ${b.cancellationReason}',
            tone: Tone.danger,
            icon: Icons.cancel_outlined,
          ),
        for (final p in b.proposedParts) ...[
          const SizedBox(height: TcSpace.md),
          SectionCard(
            title: 'The mechanic needs an extra part',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('${p.name} × ${p.quantity}', style: t.titleMedium),
                Text(
                  rupees(p.lineTotal),
                  style: t.titleMedium?.copyWith(color: TcColors.primary),
                ),
                if (p.flagReason != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text(p.flagReason!, style: t.bodySmall),
                  ),
                const SizedBox(height: 6),
                Text(
                  'It is only added to your bill if you approve it.',
                  style: t.bodySmall,
                ),
                const SizedBox(height: TcSpace.md),
                Row(
                  children: [
                    Expanded(
                      child: BusyButton(
                        label: 'Decline',
                        outlined: true,
                        onPressed: () => _decidePart(b, p, false),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: BusyButton(
                        label: 'Approve',
                        onPressed: () => _decidePart(b, p, true),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
        if (b.mechanic != null) ...[
          const SizedBox(height: TcSpace.md),
          SectionCard(
            title: 'Your mechanic',
            child: Row(
              children: [
                const CircleAvatar(
                  radius: 24,
                  backgroundColor: TcColors.primarySubtle,
                  child: Icon(
                    Icons.engineering,
                    color: TcColors.onPrimarySubtle,
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(b.mechanic!.fullName, style: t.titleMedium),
                      Text(
                        '${b.mechanic!.jobsCompleted ?? 0} jobs completed',
                        style: t.bodySmall,
                      ),
                    ],
                  ),
                ),
                if (b.mechanic!.phone != null)
                  IconButton.filled(
                    tooltip: 'Call ${b.mechanic!.fullName}',
                    iconSize: 26,
                    onPressed: () =>
                        runAction(context, () => callPhone(b.mechanic!.phone!)),
                    icon: const Icon(Icons.call),
                  ),
              ],
            ),
          ),
        ],
        const SizedBox(height: TcSpace.md),
        SectionCard(
          title: 'Job',
          child: Column(
            children: [
              LabeledValue('Request', b.requestLabel),
              if (b.services.isNotEmpty)
                LabeledValue('Services', b.services.join(', ')),
              if (b.customerNotes != null)
                LabeledValue('Your note', b.customerNotes),
              LabeledValue(
                'Tractor',
                '${b.tractorName}${b.tractor?.variantName != null && b.tractor?.variantName != 'Standard' ? ' ${b.tractor!.variantName}' : ''}${b.tractorRegistration != null ? ' · ${b.tractorRegistration}' : ''}',
              ),
              if (b.tractor?.ageText != null)
                LabeledValue('Age', b.tractor!.ageText),
              LabeledValue(
                'When',
                '${dayText(b.scheduledStart)}\n${b.slotLabel}',
              ),
              LabeledValue('Where', b.serviceAddress),
              if (b.workSummary != null)
                LabeledValue('Work done', b.workSummary),
            ],
          ),
        ),
        if (b.invoice != null || b.quote != null) ...[
          const SizedBox(height: TcSpace.md),
          SectionCard(
            title: b.invoice != null
                ? 'Bill ${b.invoice!.number ?? ''}'
                : 'Price',
            trailing: paid
                ? const StatusChip('Paid', tone: Tone.success)
                : cashWaiting
                ? const StatusChip('Cash recorded', tone: Tone.warning)
                : null,
            child: MoneyLines(
              doc: (b.invoice ?? b.quote)!,
              extraParts: b.invoice == null ? b.approvedParts : const [],
              totalLabel: b.invoice != null ? 'Total to pay' : 'Total',
            ),
          ),
        ],
        if (b.status == 'COMPLETED' &&
            b.invoice != null &&
            !paid &&
            !cashWaiting) ...[
          const SizedBox(height: TcSpace.md),
          SectionCard(
            title: 'Pay for this job',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (simulated)
                  const Padding(
                    padding: EdgeInsets.only(bottom: 12),
                    child: Banner2(
                      'Test mode: this pretends to pay online. No real money moves.',
                      tone: Tone.warning,
                      icon: Icons.science_outlined,
                    ),
                  ),
                BusyButton(
                  label: 'Pay ${rupees(b.invoice!.grandTotal)} online',
                  icon: Icons.lock_outline,
                  onPressed: simulated ? () => _payOnline(b) : null,
                ),
                const SizedBox(height: 10),
                Text(
                  simulated
                      ? 'Or pay the mechanic in cash. They will record it.'
                      : 'Online payment is not switched on yet. Please pay the mechanic in cash; they will record it.',
                  style: t.bodySmall,
                ),
              ],
            ),
          ),
        ],
        if (cashWaiting) ...[
          const SizedBox(height: TcSpace.md),
          const Banner2(
            'The mechanic recorded your cash payment. Our team will confirm it shortly.',
            icon: Icons.payments_outlined,
          ),
        ],
        const SizedBox(height: TcSpace.md),
        if (b.hasInspection) ...[
          SectionCard(
            title: 'What the mechanic found',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (b.inspectionSummary != null &&
                    b.inspectionSummary!.isNotEmpty)
                  Text(b.inspectionSummary!, style: t.bodyMedium),
                if (b.faultyComponents.isNotEmpty) ...[
                  if (b.inspectionSummary != null &&
                      b.inspectionSummary!.isNotEmpty)
                    const SizedBox(height: 10),
                  Text('Parts that need attention', style: t.titleSmall),
                  const SizedBox(height: 4),
                  for (final c in b.faultyComponents)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 3),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Padding(
                            padding: EdgeInsets.only(top: 2, right: 8),
                            child: Icon(
                              Icons.build_circle_outlined,
                              size: 18,
                              color: TcColors.warning,
                            ),
                          ),
                          Expanded(
                            child: Text(
                              c.note == null
                                  ? c.component
                                  : '${c.component}: ${c.note}',
                              style: t.bodyMedium,
                            ),
                          ),
                        ],
                      ),
                    ),
                ],
                if ((b.inspectionSummary ?? '').isEmpty &&
                    b.faultyComponents.isEmpty)
                  Text(
                    'The mechanic is inspecting your tractor. Their findings will appear here.',
                    style: t.bodySmall,
                  ),
              ],
            ),
          ),
          const SizedBox(height: TcSpace.md),
        ],
        for (final e in b.estimates.where((e) => !e.isWaiting)) ...[
          SectionCard(
            title: estimateTitle(e),
            child: EstimateView(estimate: e),
          ),
          const SizedBox(height: TcSpace.md),
        ],
        if (b.progress.isNotEmpty) ...[
          SectionCard(
            title: 'Updates from your mechanic',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final p in b.progress.reversed)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(p.note, style: t.bodyMedium),
                        Text(
                          dayTimeText(p.at),
                          style: t.bodySmall?.copyWith(
                            color: TcColors.textMuted,
                          ),
                        ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: TcSpace.md),
        ],
        if (b.photos.isNotEmpty || b.canAddPhotos) ...[
          BookingPhotosCard(
            photos: b.photos,
            addPurposes: b.canAddPhotos ? const ['REQUEST'] : const [],
            onAdd: (_) async {
              if (await addBookingPhoto(
                context,
                ref,
                path: 'bookings/${b.id}/photos',
              )) {
                _refresh();
              }
            },
          ),
          const SizedBox(height: TcSpace.md),
        ],
        if (b.tracker != null)
          SectionCard(
            title: 'Where your booking is',
            child: StageTracker(
              tracker: b.tracker!,
              audienceHint: b.status == 'AWAITING_APPROVAL'
                  ? 'Your answer is needed'
                  : null,
            ),
          )
        else
          SectionCard(
            title: 'Progress',
            child: TimelineView(
              entries: b.timeline,
              label: customerStatusLabel,
            ),
          ),
        if (canCancel(b)) ...[
          const SizedBox(height: TcSpace.lg),
          OutlinedButton.icon(
            key: const Key('cancel-booking'),
            style: OutlinedButton.styleFrom(foregroundColor: TcColors.danger),
            onPressed: () => _cancel(b),
            icon: const Icon(Icons.close),
            label: const Text('Cancel booking'),
          ),
        ],
        const SizedBox(height: TcSpace.xl),
      ],
    );
  }
}

Future<String?> _askReason(
  BuildContext context,
  String title,
  String message, {
  String confirmLabel = 'Cancel booking',
}) {
  final c = TextEditingController();
  return showDialog<String>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(title),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(message),
          const SizedBox(height: 12),
          TextField(
            controller: c,
            maxLines: 2,
            decoration: const InputDecoration(labelText: 'Reason'),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(ctx),
          child: const Text('Go back'),
        ),
        FilledButton(
          style: FilledButton.styleFrom(backgroundColor: TcColors.danger),
          onPressed: () => Navigator.pop(ctx, c.text.trim()),
          child: Text(confirmLabel),
        ),
      ],
    ),
  );
}
