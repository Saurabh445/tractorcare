import 'dart:async';

import 'package:go_router/go_router.dart';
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
      success: tr('Booking cancelled.'),
    );
    if (ok) _refresh();
  }

  Future<void> _decidePart(BookingDetail b, ExtraPart p, bool approve) async {
    if (!approve) {
      final sure = await confirmDialog(
        context,
        title: tr('Decline this part?'),
        message:
            tr('{name} will not be fitted or charged. The mechanic carries on with the agreed work.', {'name': p.name}),
        confirmLabel: tr('Decline'),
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
      success: approve ? tr('Approved. The mechanic can carry on.') : tr('Declined.'),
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
        title: tr('Approve this {1}?', {'1': e.isExtra ? tr('extra work') : 'estimate'}),
        message:
            e.isExtra ? tr('{total} will be added to your bill, and the mechanic will carry on.', {'total': rupees(e.grandTotal)}) : tr('{total} will be your price for this job, and the mechanic will start the work.', {'total': rupees(e.grandTotal)}),
        confirmLabel: tr('Approve'),
      );
      if (!sure || !mounted) return;
    } else {
      reason = await _askReason(
        context,
        'Decline this ${e.isExtra ? 'extra work' : 'estimate'}?',
        e.isExtra
            ? tr('The mechanic carries on with the agreed work only. Tell us why (optional).')
            : tr('Nothing will be charged and the work will not start. The mechanic can send you a new estimate. Tell us why (optional).'),
        confirmLabel: tr('Decline'),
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
          ? tr('Approved. The mechanic can start.')
          : tr('Declined. The mechanic has been told.'),
    );
    if (ok) _refresh();
  }

  Future<void> _payOnline(BookingDetail b) async {
    final ok = await runAction(
      context,
      () => ref.read(apiClientProvider).post('bookings/${b.id}/pay/simulate'),
      success: tr('Payment recorded.'),
    );
    if (ok) _refresh();
  }

  @override
  Widget build(BuildContext context) {
    final booking = ref.watch(bookingProvider(widget.id));
    final config = ref.watch(publicConfigProvider).value;
    return Scaffold(
      appBar: AppBar(title: Text(booking.value?.bookingNo ?? tr('Booking'))),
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
                        Text(tr('Request sent'), style: t.titleMedium),
                        Text(
                          tr('Booking {bookingNo}. You can follow every step below.', {'bookingNo': b.bookingNo}),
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
                  Text(tr('The work is finished'), style: t.titleMedium),
                  const SizedBox(height: 6),
                  Text(
                    tr('Check the work, then give this code to the mechanic to close the job.'),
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
                    tr('Only give it once you are happy with the work.'),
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
                              ? tr('Your mechanic found extra work')
                              : tr('Your mechanic sent an estimate'),
                          style: t.titleMedium,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text(
                    b.waitingEstimate!.isExtra
                        ? tr('This is on top of your agreed price. Nothing is added unless you approve it.')
                        : tr('Nothing is charged and the work does not start until you approve.'),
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
                            label: tr('Decline'),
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
                            label: tr('Approve'),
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
          Banner2(
            tr('No mechanic has been assigned yet. Our team has been told and will help.'),
            tone: Tone.warning,
            icon: Icons.hourglass_top,
          ),
        if (b.status == 'SEARCHING' || b.status == 'REQUESTED')
          Banner2(
            tr('We have your request. Our team is choosing a mechanic and you will see their name here as soon as they are assigned.'),
            icon: Icons.search,
          ),
        if (b.status == 'ASSIGNED' &&
            b.mechanic != null &&
            b.mechanicConfirmedAt == null)
          Banner2(
            tr('{fullName} has been assigned and will call you to confirm the visit.', {'fullName': b.mechanic!.fullName}),
            icon: Icons.phone_in_talk_outlined,
          ),
        if (b.mechanicConfirmedAt != null && b.status == 'ASSIGNED')
          Banner2(
            tr('Your mechanic has spoken to you and confirmed the visit.'),
            tone: Tone.success,
            icon: Icons.check_circle_outline,
          ),
        if (b.status == 'CANCELLED')
          Banner2(
            b.cancellationReason == null || b.cancellationReason!.isEmpty
                ? tr('This booking was cancelled.')
                : tr('Cancelled: {cancellationReason}', {'cancellationReason': b.cancellationReason}),
            tone: Tone.danger,
            icon: Icons.cancel_outlined,
          ),
        for (final p in b.proposedParts) ...[
          const SizedBox(height: TcSpace.md),
          SectionCard(
            title: tr('The mechanic needs an extra part'),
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
                  tr('It is only added to your bill if you approve it.'),
                  style: t.bodySmall,
                ),
                const SizedBox(height: TcSpace.md),
                Row(
                  children: [
                    Expanded(
                      child: BusyButton(
                        label: tr('Decline'),
                        outlined: true,
                        onPressed: () => _decidePart(b, p, false),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: BusyButton(
                        label: tr('Approve'),
                        onPressed: () => _decidePart(b, p, true),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
        if (b.status == 'EN_ROUTE') ...[
          const SizedBox(height: TcSpace.md),
          if (b.liveLocation != null)
            LiveTrackingCard(location: b.liveLocation!, farmLat: b.serviceLat, farmLng: b.serviceLng, mechanicName: b.mechanic?.fullName)
          else
            Banner2(
              tr('Your mechanic is on the way. Their position will show on a map here once their phone shares it.'),
              key: const Key('live-map-waiting'),
              icon: Icons.two_wheeler,
            ),
        ],
        if (b.mechanic != null) ...[
          const SizedBox(height: TcSpace.md),
          SectionCard(
            title: tr('Your mechanic'),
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
                        tr('{1} jobs completed', {'1': b.mechanic!.jobsCompleted ?? 0}),
                        style: t.bodySmall,
                      ),
                      if (b.mechanic!.ratingText != null)
                        Row(
                          key: const Key('mechanic-rating'),
                          children: [
                            const Icon(Icons.star_rounded, size: 18, color: Color(0xFFF2A600)),
                            const SizedBox(width: 4),
                            Text(
                              tr('{1} from {2} ratings', {'1': b.mechanic!.ratingText!, '2': b.mechanic!.ratingCount ?? 0}),
                              style: t.bodySmall,
                            ),
                          ],
                        ),
                    ],
                  ),
                ),
                if (b.mechanic!.phone != null)
                  IconButton.filled(
                    tooltip: tr('Call {fullName}', {'fullName': b.mechanic!.fullName}),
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
          title: tr('Job'),
          child: Column(
            children: [
              LabeledValue(tr('Request'), b.requestLabel),
              if (b.services.isNotEmpty)
                LabeledValue(tr('Services'), b.services.join(', ')),
              if (b.customerNotes != null)
                LabeledValue(tr('Your note'), b.customerNotes),
              LabeledValue(
                tr('Tractor'),
                '${b.tractorName}${b.tractor?.variantName != null && b.tractor?.variantName != 'Standard' ? ' ${b.tractor!.variantName}' : ''}${b.tractorRegistration != null ? ' · ${b.tractorRegistration}' : ''}',
              ),
              if (b.tractor?.ageText != null)
                LabeledValue(tr('Age'), b.tractor!.ageText),
              LabeledValue(
                tr('When'),
                '${dayText(b.scheduledStart)}\n${tr(b.slotLabel)}',
              ),
              LabeledValue(tr('Where'), b.serviceAddress),
              if (b.workSummary != null)
                LabeledValue(tr('Work done'), b.workSummary),
            ],
          ),
        ),
        if (b.invoice != null || b.quote != null) ...[
          const SizedBox(height: TcSpace.md),
          SectionCard(
            title: b.invoice != null
                ? tr('Bill {1}', {'1': b.invoice!.number ?? ''})
                : tr('Price'),
            trailing: paid
                ? StatusChip(tr('Paid'), tone: Tone.success)
                : cashWaiting
                ? StatusChip(tr('Cash recorded'), tone: Tone.warning)
                : null,
            child: MoneyLines(
              doc: (b.invoice ?? b.quote)!,
              extraParts: b.invoice == null ? b.approvedParts : const [],
              totalLabel: b.invoice != null ? tr('Total to pay') : tr('Total'),
            ),
          ),
        ],
        if (b.status == 'COMPLETED' &&
            b.invoice != null &&
            !paid &&
            !cashWaiting) ...[
          const SizedBox(height: TcSpace.md),
          SectionCard(
            title: tr('Pay for this job'),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (simulated)
                  Padding(
                    padding: EdgeInsets.only(bottom: 12),
                    child: Banner2(
                      tr('Test mode: this pretends to pay online. No real money moves.'),
                      tone: Tone.warning,
                      icon: Icons.science_outlined,
                    ),
                  ),
                BusyButton(
                  label: tr('Pay {1} online', {'1': rupees(b.invoice!.grandTotal)}),
                  icon: Icons.lock_outline,
                  onPressed: simulated ? () => _payOnline(b) : null,
                ),
                const SizedBox(height: 10),
                Text(
                  simulated
                      ? tr('Or pay the mechanic in cash. They will record it.')
                      : tr('Online payment is not switched on yet. Please pay the mechanic in cash; they will record it.'),
                  style: t.bodySmall,
                ),
              ],
            ),
          ),
        ],
        if (b.canReview) ...[
          const SizedBox(height: TcSpace.md),
          SectionCard(
            key: const Key('rate-card'),
            title: tr('How did it go?'),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  tr('Rate {1}\'s work. It helps other farmers and helps us keep the service good.', {'1': b.mechanic?.fullName ?? tr('the mechanic')}),
                  style: t.bodyMedium,
                ),
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    key: const Key('rate-open'),
                    onPressed: () async {
                      final done = await context.push<bool>('/bookings/${b.id}/feedback', extra: b.mechanic?.fullName);
                      if (done == true) _refresh();
                    },
                    icon: const Icon(Icons.star_outline_rounded),
                    label: Text(tr('Rate the work')),
                  ),
                ),
              ],
            ),
          ),
        ],
        if (b.review != null) ...[
          const SizedBox(height: TcSpace.md),
          SectionCard(
            key: const Key('review-card'),
            title: tr('Your rating'),
            child: ReviewSummary(review: b.review!),
          ),
        ],
        if (cashWaiting) ...[
          const SizedBox(height: TcSpace.md),
          Banner2(
            tr('The mechanic recorded your cash payment. Our team will confirm it shortly.'),
            icon: Icons.payments_outlined,
          ),
        ],
        const SizedBox(height: TcSpace.md),
        if (b.hasInspection) ...[
          SectionCard(
            title: tr('What the mechanic found'),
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
                  Text(tr('Parts that need attention'), style: t.titleSmall),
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
                if (b.inspectionChecklist.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  Text(tr('Inspection checklist'), style: t.titleSmall),
                  const SizedBox(height: 4),
                  InspectionChecklistView(entries: b.inspectionChecklist),
                ],
                if ((b.inspectionSummary ?? '').isEmpty &&
                    b.faultyComponents.isEmpty &&
                    b.inspectionChecklist.isEmpty)
                  Text(
                    tr('The mechanic is inspecting your tractor. Their findings will appear here.'),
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
            title: tr('Updates from your mechanic'),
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
            title: tr('Where your booking is'),
            child: StageTracker(
              tracker: b.tracker!,
              audienceHint: b.status == 'AWAITING_APPROVAL'
                  ? tr('Your answer is needed')
                  : null,
            ),
          )
        else
          SectionCard(
            title: tr('Progress'),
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
            label: Text(tr('Cancel booking')),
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
            decoration: InputDecoration(labelText: tr('Reason')),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(ctx),
          child: Text(tr('Go back')),
        ),
        FilledButton(
          style: dangerButtonStyle,
          onPressed: () => Navigator.pop(ctx, c.text.trim()),
          child: Text(confirmLabel),
        ),
      ],
    ),
  );
}
