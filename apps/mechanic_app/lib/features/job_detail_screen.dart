import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/providers.dart';
import 'estimate_builder_screen.dart';
import 'spare_parts_finder_screen.dart';
import 'tractor_intelligence_screen.dart';

class JobDetailScreen extends ConsumerStatefulWidget {
  const JobDetailScreen({super.key, required this.id});
  final String id;

  @override
  ConsumerState<JobDetailScreen> createState() => _JobDetailScreenState();
}

class _JobDetailScreenState extends ConsumerState<JobDetailScreen> {
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    // The customer may approve a part or the admin may change the job while this is open.
    _poll = Timer.periodic(const Duration(seconds: 6), (_) {
      final s = ref.read(jobProvider(widget.id)).value?.status;
      if (mounted && (s == null || !terminalStatuses.contains(s))) {
        ref.invalidate(jobProvider(widget.id));
      }
    });
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  void _refresh() {
    ref.invalidate(jobProvider(widget.id));
    ref.invalidate(jobsProvider('active'));
    ref.invalidate(jobsProvider('history'));
    ref.invalidate(earningsProvider);
  }

  Future<void> _step(
    String path, {
    Map<String, dynamic>? body,
    String? success,
  }) async {
    final ok = await runAction(
      context,
      () => ref
          .read(apiClientProvider)
          .post('mechanic/jobs/${widget.id}/$path', body: body),
      success: success,
    );
    if (ok) _refresh();
  }

  Future<void> _proposePart() async {
    final name = TextEditingController();
    final qty = TextEditingController(text: '1');
    final price = TextEditingController();
    String? error;
    final data = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text('Extra part needed'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Text(
                  'The customer must approve this before you fit it. Work pauses until they answer.',
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: name,
                  textCapitalization: TextCapitalization.sentences,
                  decoration: const InputDecoration(
                    labelText: 'Part name',
                    hintText: 'Fuel filter',
                  ),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: qty,
                        keyboardType: TextInputType.number,
                        inputFormatters: [
                          FilteringTextInputFormatter.digitsOnly,
                        ],
                        decoration: const InputDecoration(
                          labelText: 'Quantity',
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      flex: 2,
                      child: TextField(
                        controller: price,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        inputFormatters: [
                          FilteringTextInputFormatter.allow(
                            RegExp(r'^\d{0,7}(\.\d{0,2})?'),
                          ),
                        ],
                        decoration: const InputDecoration(
                          labelText: 'Price each (₹)',
                        ),
                      ),
                    ),
                  ],
                ),
                if (error != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: Text(
                      error!,
                      style: const TextStyle(color: TcColors.danger),
                    ),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () {
                final q = int.tryParse(qty.text);
                final p = double.tryParse(price.text);
                if (name.text.trim().length < 2 ||
                    q == null ||
                    q < 1 ||
                    p == null ||
                    p <= 0) {
                  return setLocal(
                    () =>
                        error = 'Enter the part name, a quantity and a price.',
                  );
                }
                Navigator.pop(ctx, {
                  'name': name.text.trim(),
                  'quantity': q,
                  'unitPrice': p.toStringAsFixed(2),
                });
              },
              child: const Text('Ask customer'),
            ),
          ],
        ),
      ),
    );
    if (data != null) {
      await _step(
        'parts',
        body: data,
        success: 'Sent to the customer for approval.',
      );
    }
  }

  /// What the mechanic found: a short summary and the parts that are faulty. Saving again replaces the earlier text.
  Future<void> _recordFindings(BookingDetail b) async {
    final summary = TextEditingController(text: b.inspectionSummary ?? '');
    final components = [
      for (final c in b.faultyComponents)
        (
          TextEditingController(text: c.component),
          TextEditingController(text: c.note ?? ''),
        ),
    ];
    if (components.isEmpty) {
      components.add((TextEditingController(), TextEditingController()));
    }
    String? error;
    final data = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text('What did you find?'),
          content: SizedBox(
            width: 440,
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text('The customer and our team can read this.'),
                  const SizedBox(height: 12),
                  TextField(
                    key: const Key('findings-summary'),
                    controller: summary,
                    maxLines: 3,
                    maxLength: 1000,
                    textCapitalization: TextCapitalization.sentences,
                    decoration: const InputDecoration(
                      labelText: 'In your own words',
                      hintText: 'Clutch plate is worn through. Pressure plate is fine.',
                    ),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    'Faulty parts',
                    style: Theme.of(ctx).textTheme.titleSmall,
                  ),
                  const SizedBox(height: 6),
                  for (var i = 0; i < components.length; i++)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            child: TextField(
                              key: Key('fault-$i-name'),
                              controller: components[i].$1,
                              textCapitalization: TextCapitalization.sentences,
                              decoration: const InputDecoration(
                                labelText: 'Part',
                                hintText: 'Clutch plate',
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: TextField(
                              key: Key('fault-$i-note'),
                              controller: components[i].$2,
                              textCapitalization: TextCapitalization.sentences,
                              decoration: const InputDecoration(
                                labelText: 'What is wrong',
                              ),
                            ),
                          ),
                          IconButton(
                            tooltip: 'Remove',
                            onPressed: () =>
                                setLocal(() => components.removeAt(i)),
                            icon: const Icon(Icons.close),
                          ),
                        ],
                      ),
                    ),
                  TextButton.icon(
                    key: const Key('add-fault'),
                    onPressed: () => setLocal(
                      () => components.add((
                        TextEditingController(),
                        TextEditingController(),
                      )),
                    ),
                    icon: const Icon(Icons.add),
                    label: const Text('Add a faulty part'),
                  ),
                  if (error != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 6),
                      child: Text(
                        error!,
                        style: const TextStyle(color: TcColors.danger),
                      ),
                    ),
                ],
              ),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancel'),
            ),
            FilledButton(
              key: const Key('findings-save'),
              onPressed: () {
                final faulty = [
                  for (final c in components)
                    if (c.$1.text.trim().isNotEmpty)
                      {
                        'component': c.$1.text.trim(),
                        if (c.$2.text.trim().isNotEmpty)
                          'note': c.$2.text.trim(),
                      },
                ];
                if (faulty.any((c) => (c['component'] as String).length < 2)) {
                  return setLocal(
                    () => error = 'Each faulty part needs a name.',
                  );
                }
                if (summary.text.trim().isEmpty && faulty.isEmpty) {
                  return setLocal(
                    () =>
                        error = 'Write what you found, or list a faulty part.',
                  );
                }
                Navigator.pop(ctx, {
                  if (summary.text.trim().isNotEmpty)
                    'summary': summary.text.trim(),
                  'faultyComponents': faulty,
                });
              },
              child: const Text('Save findings'),
            ),
          ],
        ),
      ),
    );
    if (data == null || !mounted) return;
    final ok = await runAction(
      context,
      () => ref
          .read(apiClientProvider)
          .put('mechanic/jobs/${widget.id}/inspection', body: data),
      success: 'Saved. The customer can read your findings.',
    );
    if (ok) _refresh();
  }

  /// A short update the customer can read while the work goes on.
  Future<void> _postUpdate() async {
    final note = TextEditingController();
    String? error;
    final text = await showDialog<String>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text('Update for the customer'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                key: const Key('progress-note'),
                controller: note,
                autofocus: true,
                maxLines: 3,
                maxLength: 500,
                textCapitalization: TextCapitalization.sentences,
                decoration: InputDecoration(
                  labelText: 'What is happening?',
                  hintText: 'Old clutch plate removed, fitting the new one',
                  errorText: error,
                ),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancel'),
            ),
            FilledButton(
              key: const Key('progress-send'),
              onPressed: () => note.text.trim().length < 3
                  ? setLocal(() => error = 'Write a short update.')
                  : Navigator.pop(ctx, note.text.trim()),
              child: const Text('Send update'),
            ),
          ],
        ),
      ),
    );
    if (text == null || !mounted) return;
    await _step('progress', body: {'note': text}, success: 'Update sent.');
  }

  /// The estimate builder. A job with an agreed price gets "extra work"; one without gets the estimate that sets it.
  Future<void> _sendEstimate(
    BookingDetail b, {
    List<FilterItem> initialParts = const [],
  }) async {
    final extra = b.hasQuote;
    final modelId = b.tractorIntelligence?.overview?.modelId;
    final suggestions = [
      for (final p in b.technicalSheet?.parts ?? const <CompatiblePart>[])
        p.name,
    ];
    await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        builder: (_) => EstimateBuilderScreen(
          extraWork: extra,
          partSuggestions: suggestions,
          initialParts: initialParts,
          onFindPart: () => Navigator.of(context).push<FilterItem>(
            MaterialPageRoute(
              builder: (_) => SparePartsFinderScreen(
                modelId: modelId,
                modelLabel: b.tractorIntelligence?.tractor.title,
                pick: true,
              ),
            ),
          ),
          onSend: (body) async {
            final ok = await runAction(
              context,
              () => ref
                  .read(apiClientProvider)
                  .post('mechanic/jobs/${widget.id}/estimate', body: body),
              success: 'Sent. We will tell you when the customer answers.',
            );
            if (ok) _refresh();
            return ok;
          },
        ),
      ),
    );
  }

  Future<void> _finishWork() async {
    final summary = TextEditingController();
    final hours = TextEditingController();
    String? error;
    final data = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text('Work finished'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: summary,
                  maxLines: 3,
                  textCapitalization: TextCapitalization.sentences,
                  decoration: const InputDecoration(
                    labelText: 'What did you do?',
                    hintText: 'Changed engine oil and filter',
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: hours,
                  keyboardType: const TextInputType.numberWithOptions(
                    decimal: true,
                  ),
                  decoration: const InputDecoration(
                    labelText: 'Engine hours on the meter (optional)',
                  ),
                ),
                if (error != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: Text(
                      error!,
                      style: const TextStyle(color: TcColors.danger),
                    ),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Back'),
            ),
            FilledButton(
              onPressed: () {
                if (summary.text.trim().length < 3) {
                  return setLocal(
                    () => error = 'Write a short note of the work done.',
                  );
                }
                Navigator.pop(ctx, {
                  'workSummary': summary.text.trim(),
                  if (hours.text.trim().isNotEmpty &&
                      double.tryParse(hours.text.trim()) != null)
                    'engineHours': double.parse(hours.text.trim()),
                });
              },
              child: const Text('Finish work'),
            ),
          ],
        ),
      ),
    );
    if (data != null) {
      await _step(
        'work-done',
        body: data,
        success: 'Done. Ask the customer for their 6-digit code.',
      );
    }
  }

  Future<void> _enterCode() async {
    final code = TextEditingController();
    String? error;
    final entered = await showDialog<String>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text('Customer code'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text(
                'Ask the customer for the 6-digit code shown in their app once they are happy with the work.',
              ),
              const SizedBox(height: 14),
              TextField(
                key: const Key('completion-code-field'),
                controller: code,
                autofocus: true,
                maxLength: 6,
                keyboardType: TextInputType.number,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                textAlign: TextAlign.center,
                style: const TextStyle(
                  fontSize: 28,
                  letterSpacing: 8,
                  fontWeight: FontWeight.w700,
                ),
                decoration: const InputDecoration(counterText: ''),
              ),
              if (error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Text(
                    error!,
                    style: const TextStyle(color: TcColors.danger),
                  ),
                ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Back'),
            ),
            FilledButton(
              onPressed: () => code.text.length == 6
                  ? Navigator.pop(ctx, code.text)
                  : setLocal(() => error = 'Enter all 6 digits.'),
              child: const Text('Complete job'),
            ),
          ],
        ),
      ),
    );
    if (entered == null || !mounted) return;
    try {
      await ref
          .read(apiClientProvider)
          .post('mechanic/jobs/${widget.id}/complete', body: {'code': entered});
      if (mounted) showSnack(context, 'Job completed. Well done!');
      _refresh();
    } on ApiException catch (e) {
      if (!mounted) return;
      final left = e.context['attemptsLeft'];
      showSnack(
        context,
        left != null ? '${e.message} ($left tries left)' : e.message,
        error: true,
      );
      if (e.code == 'COMPLETION_CODE_EXPIRED' ||
          e.code == 'COMPLETION_CODE_LOCKED') {
        final again = await confirmDialog(
          context,
          title: 'Send a new code?',
          message: 'The customer will see a fresh 6-digit code in their app.',
          confirmLabel: 'Send new code',
        );
        if (again) await _step('reissue-code', success: 'New code sent.');
      }
    } catch (e) {
      if (mounted) showSnack(context, errorText(e), error: true);
    }
  }

  /// The mechanic has spoken to the customer. The note is for anything they agreed (a new time, where to meet), and
  /// the admin and the customer can see it.
  Future<void> _confirmWithCustomer() async {
    final note = TextEditingController();
    final result = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Confirmed with the customer?'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Only confirm once you have spoken to them and they know you are coming.',
            ),
            const SizedBox(height: 12),
            TextField(
              key: const Key('confirm-note'),
              controller: note,
              maxLines: 2,
              maxLength: 300,
              textCapitalization: TextCapitalization.sentences,
              decoration: const InputDecoration(
                labelText: 'What did you agree? (optional)',
                hintText: 'Arriving at 10, meet at the water tank',
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Back'),
          ),
          FilledButton(
            key: const Key('confirm-yes'),
            onPressed: () => Navigator.pop(ctx, note.text.trim()),
            child: const Text('Yes, confirmed'),
          ),
        ],
      ),
    );
    if (result == null || !mounted) return;
    await _step(
      'confirm',
      body: {if (result.isNotEmpty) 'note': result},
      success: 'Saved. Our team and the customer can see you have confirmed.',
    );
  }

  /// "I can't take this job." Only offered before the mechanic sets off. The reason goes to the admin team, who choose
  /// someone else; the customer is told a new mechanic is being found, not why.
  Future<void> _rejectJob() async {
    final reason = TextEditingController();
    String? error;
    const quick = [
      'Not available at that time',
      'Too far from me',
      'Not my speciality',
      'Personal reason',
    ];
    final text = await showDialog<String>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text("Can't take this job?"),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Tell our team why. They will choose another mechanic. The customer is not shown your reason.',
                ),
                const SizedBox(height: 12),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final q in quick)
                      ActionChip(
                        label: Text(q),
                        onPressed: () => setLocal(() {
                          reason.text = q;
                          error = null;
                        }),
                      ),
                  ],
                ),
                const SizedBox(height: 12),
                TextField(
                  key: const Key('reject-reason'),
                  controller: reason,
                  maxLines: 2,
                  maxLength: 300,
                  textCapitalization: TextCapitalization.sentences,
                  decoration: InputDecoration(
                    labelText: 'Reason',
                    errorText: error,
                  ),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Back'),
            ),
            FilledButton(
              key: const Key('reject-yes'),
              style: FilledButton.styleFrom(backgroundColor: TcColors.danger),
              onPressed: () {
                final r = reason.text.trim();
                if (r.length < 3) {
                  setLocal(() => error = 'Please give a reason.');
                  return;
                }
                Navigator.pop(ctx, r);
              },
              child: const Text('Turn this job down'),
            ),
          ],
        ),
      ),
    );
    if (text == null || !mounted) return;
    final ok = await runAction(
      context,
      () => ref
          .read(apiClientProvider)
          .post('mechanic/jobs/${widget.id}/reject', body: {'reason': text}),
      success: 'Done. Our team will choose another mechanic.',
    );
    if (!ok || !mounted) return;
    // The job is no longer theirs, so this page would only show "not found": refresh the lists and leave.
    ref.invalidate(jobsProvider('active'));
    ref.invalidate(jobsProvider('history'));
    Navigator.of(context).maybePop();
  }

  Future<void> _recordCash(BookingDetail b) async {
    final total = b.invoice?.grandTotal;
    final sure = await confirmDialog(
      context,
      title: 'Record cash received?',
      message:
          'Only confirm if the customer has handed you ${rupees(total)} in cash. Our team will check this with you.',
      confirmLabel: 'Yes, I received it',
    );
    if (sure) {
      await _step(
        'cash-payment',
        success: 'Cash recorded. Our team will confirm it.',
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final job = ref.watch(jobProvider(widget.id));
    return Scaffold(
      appBar: AppBar(title: Text(job.value?.bookingNo ?? 'Job')),
      body: RefreshIndicator(
        onRefresh: () async {
          _refresh();
          await ref.read(jobProvider(widget.id).future);
        },
        child: AsyncView<BookingDetail>(
          value: job,
          onRetry: _refresh,
          builder: _body,
        ),
      ),
    );
  }

  Widget _body(BookingDetail b) {
    final t = Theme.of(context).textTheme;
    final cashRecorded = b.payment != null;
    return ListView(
      padding: const EdgeInsets.all(TcSpace.lg),
      children: [
        Row(
          children: [
            // The chip keeps its own width (a long status wraps instead of stretching it across the row).
            Flexible(
              child: StatusChip(
                mechanicStatusLabel(b.status),
                tone: statusTone(b.status),
              ),
            ),
            const Spacer(),
            Text(dayText(b.scheduledStart), style: t.bodySmall),
          ],
        ),
        if (b.tracker != null) ...[
          const SizedBox(height: TcSpace.md),
          TrackerSummary(tracker: b.tracker!),
        ],
        const SizedBox(height: TcSpace.lg),
        _actions(b),
        const SizedBox(height: TcSpace.md),
        SectionCard(
          title: 'Customer',
          child: Row(
            children: [
              const CircleAvatar(
                radius: 24,
                backgroundColor: TcColors.primarySubtle,
                child: Icon(Icons.person, color: TcColors.onPrimarySubtle),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      b.customer?.fullName ?? 'Customer',
                      style: t.titleMedium,
                    ),
                    if (b.customer?.phone != null)
                      Text(
                        phoneForDisplay(b.customer!.phone),
                        style: t.bodySmall,
                      ),
                  ],
                ),
              ),
              if (b.customer?.phone != null)
                IconButton.filled(
                  tooltip: 'Call customer',
                  iconSize: 26,
                  onPressed: () =>
                      runAction(context, () => callPhone(b.customer!.phone!)),
                  icon: const Icon(Icons.call),
                ),
            ],
          ),
        ),
        const SizedBox(height: TcSpace.md),
        if (b.mechanicConfirmedAt != null) ...[
          const SizedBox(height: TcSpace.md),
          Banner2(
            'You confirmed this visit with the customer${b.mechanicConfirmNote != null ? ': ${b.mechanicConfirmNote}' : '.'}',
            tone: Tone.success,
            icon: Icons.check_circle_outline,
          ),
        ],
        const SizedBox(height: TcSpace.md),
        SectionCard(
          title: 'Job',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              LabeledValue('Request', b.requestLabel),
              if (b.services.isNotEmpty)
                LabeledValue('Services', b.services.join(', ')),
              if (b.customerNotes != null)
                LabeledValue('Customer says', b.customerNotes),
              LabeledValue(
                'When',
                '${dayText(b.scheduledStart)}\n${b.slotLabel}',
              ),
              LabeledValue('Where', b.serviceAddress),
              if (b.serviceLat != null && b.serviceLng != null) ...[
                const SizedBox(height: 6),
                OutlinedButton.icon(
                  key: const Key('open-map'),
                  onPressed: () => runAction(
                    context,
                    () => openMap(b.serviceLat!, b.serviceLng!),
                  ),
                  icon: const Icon(Icons.map_outlined),
                  label: const Text('Open in maps'),
                ),
              ] else
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    'The customer did not share a map location. Use the address, or call them.',
                    style: t.bodySmall,
                  ),
                ),
              if (!b.hasQuote)
                Padding(
                  padding: const EdgeInsets.only(top: 10),
                  child: Text(
                    'No price is agreed yet. Inspect the tractor and send the customer an estimate.',
                    style: t.bodySmall,
                  ),
                ),
              if (b.workSummary != null)
                LabeledValue('Work done', b.workSummary),
            ],
          ),
        ),
        const SizedBox(height: TcSpace.md),
        _tractorCard(b),
        const SizedBox(height: TcSpace.md),
        _intelligenceCard(b),
        if (b.photos.isNotEmpty || b.photoPurposes.isNotEmpty) ...[
          const SizedBox(height: TcSpace.md),
          BookingPhotosCard(
            photos: b.photos,
            requestTitle: "Customer's photos of the problem",
            addPurposes: b.photoPurposes,
            onAdd: (purpose) async {
              if (await addBookingPhoto(
                context,
                ref,
                path: 'mechanic/jobs/${b.id}/photos',
                purpose: purpose,
              )) {
                _refresh();
              }
            },
          ),
        ],
        if (b.hasFindings) ...[
          const SizedBox(height: TcSpace.md),
          SectionCard(
            title: 'Your findings',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if ((b.inspectionSummary ?? '').isNotEmpty)
                  Text(b.inspectionSummary!, style: t.bodyMedium),
                for (final c in b.faultyComponents)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(
                      '• ${c.note == null ? c.component : '${c.component}: ${c.note}'}',
                      style: t.bodyMedium,
                    ),
                  ),
              ],
            ),
          ),
        ],
        for (final e in b.estimates) ...[
          const SizedBox(height: TcSpace.md),
          SectionCard(
            title: estimateTitle(e),
            child: EstimateView(estimate: e),
          ),
        ],
        if (b.progress.isNotEmpty) ...[
          const SizedBox(height: TcSpace.md),
          SectionCard(
            title: 'Updates you sent',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final p in b.progress.reversed)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 3),
                    child: Text(
                      '${p.note} · ${timeText(p.at)}',
                      style: t.bodyMedium,
                    ),
                  ),
              ],
            ),
          ),
        ],
        if (b.proposedParts.isNotEmpty) ...[
          const SizedBox(height: TcSpace.md),
          Banner2(
            'Waiting for the customer to approve: ${b.proposedParts.map((p) => p.name).join(', ')}',
            tone: Tone.warning,
            icon: Icons.hourglass_top,
          ),
        ],
        if (b.invoice != null || b.quote != null) ...[
          const SizedBox(height: TcSpace.md),
          SectionCard(
            title: b.invoice != null
                ? 'Bill ${b.invoice!.number ?? ''}'
                : 'Job price',
            trailing: cashRecorded
                ? StatusChip(
                    b.payment!.status == 'SUCCEEDED' ? 'Paid' : 'Cash recorded',
                    tone: b.payment!.status == 'SUCCEEDED'
                        ? Tone.success
                        : Tone.warning,
                  )
                : null,
            child: MoneyLines(
              doc: (b.invoice ?? b.quote)!,
              extraParts: b.invoice == null ? b.approvedParts : const [],
            ),
          ),
        ],
        const SizedBox(height: TcSpace.md),
        if (b.tracker != null)
          SectionCard(
            title: 'Progress',
            child: StageTracker(tracker: b.tracker!),
          )
        else
          SectionCard(
            title: 'Progress',
            child: TimelineView(
              entries: b.timeline,
              label: mechanicStatusLabel,
            ),
          ),
        const SizedBox(height: TcSpace.xl),
      ],
    );
  }

  /// The customer's tractor: a picture first, because it is the quickest way to see what is being worked on.
  Widget _tractorCard(BookingDetail b) {
    final tr = b.tractor;
    final photo = tr?.photoUrl;
    final version = tr?.variantName;
    return SectionCard(
      title: 'Tractor',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (photo != null) ...[
            GestureDetector(
              key: const Key('tractor-photo'),
              onTap: () => showPhoto(context, photo, title: b.tractorName),
              child: NetworkPhoto(path: photo, height: 200),
            ),
            const SizedBox(height: 4),
            Text(
              'Tap the photo to see it full size.',
              style: Theme.of(context).textTheme.bodySmall,
            ),
            const SizedBox(height: 8),
          ] else ...[
            const Banner2(
              'The customer has not added a photo of the tractor.',
              tone: Tone.neutral,
              icon: Icons.no_photography_outlined,
            ),
            const SizedBox(height: 8),
          ],
          LabeledValue('Model', b.tractorName),
          if (version != null && version != 'Standard')
            LabeledValue('Version', version),
          if (tr?.driveType != null) LabeledValue('Drive', tr!.driveType),
          if (tr?.horsepower != null)
            LabeledValue('Power', '${tr!.horsepower} hp'),
          if (tr?.ageText != null) LabeledValue('Age', tr!.ageText),
          if (tr?.manufacturingYear != null)
            LabeledValue('Year made', '${tr!.manufacturingYear}'),
          if (tr?.engineHours != null && tr!.engineHours != '0')
            LabeledValue('Engine hours', tr.engineHours),
          if (b.tractorRegistration != null)
            LabeledValue('Registration', b.tractorRegistration),
        ],
      ),
    );
  }

  /// The dedicated "Tractor Intelligence" section: the customer's tractor profile, built from what they registered.
  /// It opens as its own screen with overview, engine and fluids, parts and filters, and maintenance. A tractor that
  /// is not in the catalogue falls back to the plain specification card.
  Widget _intelligenceCard(BookingDetail b) {
    final p = b.tractorIntelligence;
    if (p == null || !p.matched) return _specCard(b);
    final t = Theme.of(context).textTheme;
    final canEstimate = b.status == 'INSPECTING' || b.status == 'IN_PROGRESS';
    final due = p.dueReminders;
    final notes = [
      if (p.specs == null || !p.specs!.isVerified) 'specifications not verified',
      if (due.isNotEmpty) '${due.length} service ${due.length == 1 ? 'job' : 'jobs'} due',
      '${p.filters.length} compatible filters',
    ];
    return Card(
      child: InkWell(
        key: const Key('open-intelligence'),
        onTap: () => Navigator.of(context).push<void>(
          MaterialPageRoute(
            builder: (_) => TractorIntelligenceScreen(
              jobId: widget.id,
              onAddPart: canEstimate
                  ? (part) => _sendEstimate(b, initialParts: [part])
                  : null,
            ),
          ),
        ),
        child: Padding(
          padding: const EdgeInsets.all(TcSpace.lg),
          child: Row(
            children: [
              const Icon(Icons.precision_manufacturing_outlined, size: 32),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Tractor Intelligence', style: t.titleMedium),
                    Text(p.tractor.title, style: t.bodyMedium),
                    Text(notes.join(' · '), style: t.bodySmall),
                  ],
                ),
              ),
              if (due.isNotEmpty)
                const Padding(
                  padding: EdgeInsets.only(right: 8),
                  child: StatusChip('Due', tone: Tone.warning),
                ),
              const Icon(Icons.chevron_right),
            ],
          ),
        ),
      ),
    );
  }

  /// Everything known about the model's hardware, and the spare parts recorded as fitting it. It says plainly when the
  /// figures have not been checked, so a mechanic does not order parts from an unverified number.
  Widget _specCard(BookingDetail b) {
    final sheet = b.technicalSheet;
    if (sheet == null) {
      return const Banner2(
        'This tractor is not in our catalogue, so there is no specification on file. Check the tractor itself, or ask the customer.',
        tone: Tone.neutral,
        icon: Icons.info_outline,
      );
    }
    final t = Theme.of(context).textTheme;
    final title = [
      sheet.brandName,
      sheet.modelName,
      if (sheet.variantName != null && sheet.variantName != 'Standard')
        sheet.variantName!,
    ].join(' ');
    final spec = sheet.spec;
    return Card(
      child: ExpansionTile(
        key: const Key('spec-tile'),
        tilePadding: const EdgeInsets.symmetric(
          horizontal: TcSpace.lg,
          vertical: 4,
        ),
        childrenPadding: const EdgeInsets.fromLTRB(
          TcSpace.lg,
          0,
          TcSpace.lg,
          TcSpace.lg,
        ),
        shape: const Border(),
        collapsedShape: const Border(),
        title: Text('Specification and parts', style: t.titleMedium),
        subtitle: Text(
          spec == null
              ? '$title · no figures recorded'
              : '$title · ${spec.isVerified ? 'verified' : 'not verified'}${sheet.parts.isEmpty ? '' : ' · ${sheet.parts.length} compatible parts'}',
          style: t.bodySmall,
        ),
        expandedCrossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SpecSheetView(spec: spec),
          const SizedBox(height: TcSpace.lg),
          Text('Compatible spare parts', style: t.titleSmall),
          const SizedBox(height: 4),
          CompatiblePartsView(parts: sheet.parts),
        ],
      ),
    );
  }

  /// The one thing to do next, as a big button.
  Widget _actions(BookingDetail b) {
    final t = Theme.of(context).textTheme;
    final confirmed = b.mechanicConfirmedAt != null;
    switch (b.status) {
      case 'ASSIGNED':
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (!confirmed) ...[
              const Banner2(
                'Our team assigned this job to you. Call the customer to confirm the visit before you set off.',
                icon: Icons.phone_in_talk_outlined,
              ),
              const SizedBox(height: 10),
              BusyButton(
                key: const Key('step-confirm'),
                brand: true,
                spinner: false,
                label: 'I have spoken to the customer',
                icon: Icons.check,
                onPressed: _confirmWithCustomer,
              ),
              const SizedBox(height: 10),
              BusyButton(
                key: const Key('step-en-route'),
                label: "I'm on my way",
                icon: Icons.directions,
                outlined: true,
                onPressed: () => _step(
                  'en-route',
                  success: 'The customer can see you are on the way.',
                ),
              ),
            ] else
              BusyButton(
                key: const Key('step-en-route'),
                brand: true,
                label: "I'm on my way",
                icon: Icons.directions,
                onPressed: () => _step(
                  'en-route',
                  success: 'The customer can see you are on the way.',
                ),
              ),
            const SizedBox(height: 6),
            Align(
              child: TextButton.icon(
                key: const Key('step-reject'),
                onPressed: _rejectJob,
                icon: const Icon(Icons.block, size: 20),
                label: const Text("I can't take this job"),
                style: TextButton.styleFrom(
                  foregroundColor: TcColors.danger,
                  minimumSize: const Size(48, 48),
                ),
              ),
            ),
          ],
        );
      case 'EN_ROUTE':
        return Column(
          children: [
            BusyButton(
              key: const Key('step-arrived'),
              brand: true,
              label: "I've arrived",
              icon: Icons.place,
              onPressed: () => _step('arrived', success: 'Marked as arrived.'),
            ),
            if (!confirmed) ...[
              const SizedBox(height: 10),
              BusyButton(
                key: const Key('step-confirm'),
                label: 'I have spoken to the customer',
                icon: Icons.check,
                outlined: true,
                onPressed: _confirmWithCustomer,
              ),
            ],
          ],
        );
      case 'ARRIVED':
        return Column(
          children: [
            if (!b.hasQuote)
              const Padding(
                padding: EdgeInsets.only(bottom: 10),
                child: Banner2(
                  'This job has no agreed price yet. Inspect the tractor, then send the customer an estimate. Work starts when they approve it.',
                  icon: Icons.info_outline,
                ),
              ),
            BusyButton(
              key: const Key('step-inspect'),
              brand: true,
              label: 'Start inspection',
              icon: Icons.search,
              onPressed: () => _step(
                'inspection/start',
                success: 'Inspection started. The customer can see it.',
              ),
            ),
            if (b.hasQuote) ...[
              const SizedBox(height: 10),
              BusyButton(
                key: const Key('step-start'),
                label: 'Start work',
                icon: Icons.play_arrow,
                outlined: true,
                onPressed: () => _step('start', success: 'Work started.'),
              ),
            ],
          ],
        );
      case 'INSPECTING':
        return Column(
          children: [
            BusyButton(
              key: const Key('step-findings'),
              spinner: false,
              label: b.hasFindings
                  ? 'Edit what I found'
                  : 'Record what I found',
              icon: Icons.edit_note,
              outlined: true,
              onPressed: () => _recordFindings(b),
            ),
            const SizedBox(height: 10),
            BusyButton(
              key: const Key('step-estimate'),
              spinner: false,
              label: b.hasQuote
                  ? 'Send extra-work estimate'
                  : 'Send estimate to customer',
              icon: Icons.request_quote_outlined,
              onPressed: () => _sendEstimate(b),
            ),
            if (b.hasQuote) ...[
              const SizedBox(height: 10),
              BusyButton(
                key: const Key('step-start'),
                label: 'Start the agreed work',
                icon: Icons.play_arrow,
                outlined: true,
                onPressed: () => _step('start', success: 'Work started.'),
              ),
            ],
            TextButton.icon(
              key: const Key('step-update'),
              onPressed: _postUpdate,
              icon: const Icon(Icons.chat_bubble_outline),
              label: const Text('Post an update'),
            ),
          ],
        );
      case 'IN_PROGRESS':
        return Column(
          children: [
            BusyButton(
              key: const Key('step-work-done'),
              brand: true,
              spinner: false,
              label: 'Work is finished',
              icon: Icons.check_circle_outline,
              onPressed: _finishWork,
            ),
            const SizedBox(height: 10),
            BusyButton(
              key: const Key('step-add-part'),
              spinner: false,
              label: 'I need an extra part',
              icon: Icons.add_circle_outline,
              outlined: true,
              onPressed: _proposePart,
            ),
            const SizedBox(height: 10),
            BusyButton(
              key: const Key('step-extra-estimate'),
              spinner: false,
              label: 'I found extra work: send estimate',
              icon: Icons.request_quote_outlined,
              outlined: true,
              onPressed: () => _sendEstimate(b),
            ),
            TextButton.icon(
              key: const Key('step-update'),
              onPressed: _postUpdate,
              icon: const Icon(Icons.chat_bubble_outline),
              label: const Text('Post an update'),
            ),
          ],
        );
      case 'AWAITING_APPROVAL':
        return Column(
          children: [
            Banner2(
              b.waitingEstimate != null
                  ? 'Waiting for the customer to answer your ${b.waitingEstimate!.isExtra ? 'extra-work estimate' : 'estimate'} of ${rupees(b.waitingEstimate!.grandTotal)}. You can call them.'
                  : 'The customer has to approve the extra part before you carry on. You can call them.',
              tone: Tone.warning,
              icon: Icons.hourglass_top,
            ),
            TextButton.icon(
              key: const Key('step-update'),
              onPressed: _postUpdate,
              icon: const Icon(Icons.chat_bubble_outline),
              label: const Text('Post an update'),
            ),
          ],
        );
      case 'COMPLETION_PENDING':
        return Column(
          children: [
            BusyButton(
              key: const Key('step-complete'),
              brand: true,
              label: 'Enter customer code',
              icon: Icons.pin_outlined,
              onPressed: _enterCode,
            ),
            const SizedBox(height: 8),
            Text(
              'The customer sees a 6-digit code in their app. Ask for it once they are happy.',
              style: t.bodySmall,
            ),
            TextButton(
              onPressed: () => _step('reissue-code', success: 'New code sent.'),
              child: const Text('Customer lost the code? Send a new one'),
            ),
          ],
        );
      case 'COMPLETED':
        if (b.payment == null && b.invoice != null) {
          return SectionCard(
            title: 'Payment',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'If the customer pays online, nothing more to do. If they paid you cash, record it here.',
                  style: t.bodyMedium,
                ),
                const SizedBox(height: 12),
                BusyButton(
                  key: const Key('step-cash'),
                  label:
                      'Record cash received (${rupees(b.invoice!.grandTotal)})',
                  icon: Icons.payments_outlined,
                  outlined: true,
                  onPressed: () => _recordCash(b),
                ),
              ],
            ),
          );
        }
        if (b.invoice == null) {
          return const Banner2(
            'Completed. This request had no price set, so our team will bill it separately.',
            tone: Tone.success,
            icon: Icons.check_circle_outline,
          );
        }
        return Banner2(
          b.payment?.status == 'SUCCEEDED'
              ? 'Completed and paid.'
              : 'Completed. Cash recorded: our team will confirm it.',
          tone: Tone.success,
          icon: Icons.check_circle_outline,
        );
      case 'CANCELLED':
        return const Banner2(
          'This job was cancelled.',
          tone: Tone.danger,
          icon: Icons.cancel_outlined,
        );
      default:
        return const SizedBox.shrink();
    }
  }
}
