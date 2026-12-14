import 'dart:math';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/models.dart';
import '../data/offline_readings.dart';
import '../data/providers.dart';

/// One hour-meter reading as the server keeps it. Readings are never overwritten: a wrong one is marked CORRECTED and
/// a CORRECTION reading takes its place.
class HourReading {
  const HourReading({
    required this.id,
    required this.hours,
    required this.at,
    required this.source,
    required this.origin,
    required this.status,
    required this.verification,
    this.previousHours,
    this.deltaHours,
    this.flagReason,
    this.correctionReason,
    this.photoUrl,
  });

  final String id;
  final double hours;
  final DateTime at;
  final String source;
  final String origin;
  final String status;
  final String verification;
  final double? previousHours;
  final double? deltaHours;
  final String? flagReason;
  final String? correctionReason;

  /// A photo of the meter the owner added with the reading (a server path), or null.
  final String? photoUrl;

  bool get counted => status == 'ACTIVE';

  factory HourReading.fromJson(Map<String, dynamic> j) => HourReading(
    id: j['id'] as String,
    hours: (j['hours'] as num).toDouble(),
    at: DateTime.parse(j['at'] as String),
    source: j['source']?.toString() ?? 'CUSTOMER',
    origin: j['origin']?.toString() ?? 'UPDATE',
    status: j['status']?.toString() ?? 'ACTIVE',
    verification: j['verification']?.toString() ?? 'UNVERIFIED',
    previousHours: (j['previousHours'] as num?)?.toDouble(),
    deltaHours: (j['deltaHours'] as num?)?.toDouble(),
    flagReason: j['flagReason']?.toString(),
    correctionReason: j['correctionReason']?.toString(),
    photoUrl: j['photoUrl']?.toString(),
  );
}

class HourHistory {
  const HourHistory({this.currentHours, this.currentAt, this.correctableId, required this.items});
  final double? currentHours;
  final DateTime? currentAt;

  /// The reading the owner may correct from the app: their own latest one.
  final String? correctableId;
  final List<HourReading> items;

  factory HourHistory.fromJson(Map<String, dynamic> j) {
    final current = j['current'] is Map ? Map<String, dynamic>.from(j['current'] as Map) : null;
    return HourHistory(
      currentHours: (current?['hours'] as num?)?.toDouble(),
      currentAt: DateTime.tryParse(current?['updatedAt']?.toString() ?? ''),
      correctableId: j['correctableReadingId']?.toString(),
      items: [for (final e in (j['items'] as List? ?? const [])) HourReading.fromJson(Map<String, dynamic>.from(e as Map))],
    );
  }
}

final hourHistoryProvider = FutureProvider.autoDispose.family<HourHistory, String>((ref, id) async {
  final data = await ref.read(apiClientProvider).get('customer/tractors/$id/hours', query: {'pageSize': 200});
  return HourHistory.fromJson(Map<String, dynamic>.from(data as Map));
});

/// A random id for one submission, so a double tap or a retried request is saved once.
String _newRef() {
  final r = Random.secure();
  return List.generate(16, (_) => r.nextInt(16).toRadixString(16)).join();
}

/// "1,250.5 h"
String hoursText(double? h) => h == null ? '—' : '${_grouped(h)} h';
String _grouped(double h) {
  final whole = h.truncate();
  final s = whole.toString().replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'), (m) => '${m[1]},');
  final dec = ((h - whole) * 10).round();
  return dec == 0 ? s : '$s.$dec';
}

/// Parses what the person typed: a non-negative number with at most one decimal place. Null when it is not one.
double? parseHours(String text) {
  final t = text.trim().replaceAll(',', '');
  if (!RegExp(r'^\d{1,6}(\.\d)?$').hasMatch(t)) return null;
  final v = double.parse(t);
  return v > 200000 ? null : v;
}

void _refreshAfterChange(WidgetRef ref, String tractorId) {
  ref.invalidate(tractorsProvider);
  ref.invalidate(hourHistoryProvider(tractorId));
  ref.invalidate(tractorProfileProvider(tractorId));
}

/// "Update tractor hours": pick a tractor, see its last reading, enter what the hour meter shows now.
class UpdateHoursScreen extends ConsumerStatefulWidget {
  const UpdateHoursScreen({super.key, this.tractorId});
  final String? tractorId;

  @override
  ConsumerState<UpdateHoursScreen> createState() => _UpdateHoursScreenState();
}

class _UpdateHoursScreenState extends ConsumerState<UpdateHoursScreen> {
  final _hours = TextEditingController();
  String? _selected;
  String? _error;
  String _ref = _newRef();
  Map<String, dynamic>? _saved;

  /// The optional photo of the meter, sent once the reading is saved.
  PickedPhoto? _photo;

  /// After saving: null = no photo chosen, true = the photo was saved, false = it could not be sent (retry offered).
  bool? _photoSent;
  bool _photoSending = false;

  /// Set when there was no internet: the reading waits on the phone and is sent later.
  PendingReading? _queued;

  @override
  void initState() {
    super.initState();
    _selected = widget.tractorId;
  }

  @override
  void dispose() {
    _hours.dispose();
    super.dispose();
  }

  void _select(String id) => setState(() {
    _selected = id;
    _error = null;
    _saved = null;
    _hours.clear();
    _ref = _newRef();
    _photo = null;
    _photoSent = null;
    _queued = null;
  });

  Future<void> _pickPhoto() async {
    try {
      final p = await ref.read(photoPickerProvider)(context);
      if (p != null && mounted) setState(() => _photo = p);
    } on ApiException catch (e) {
      if (mounted) showSnack(context, e.message, error: true);
    }
  }

  /// Sends the chosen photo for the reading just saved. A failure keeps the reading and offers to try again.
  Future<void> _sendPhoto(String tractorId, String readingId) async {
    final p = _photo;
    if (p == null) return;
    setState(() => _photoSending = true);
    try {
      await ref.read(apiClientProvider).postBytes('customer/tractors/$tractorId/hours/$readingId/photo', p.bytes, contentType: p.contentType, fileName: p.name);
      if (!mounted) return;
      ref.invalidate(hourHistoryProvider(tractorId));
      setState(() => _photoSent = true);
    } on ApiException catch (e) {
      // Already has one (a retried request that did arrive): that is a success for the person.
      if (mounted) setState(() => _photoSent = e.code == 'METER_PHOTO_EXISTS');
    } catch (_) {
      if (mounted) setState(() => _photoSent = false);
    } finally {
      if (mounted) setState(() => _photoSending = false);
    }
  }

  Future<void> _submit(Tractor t) async {
    final value = parseHours(_hours.text);
    if (value == null) {
      setState(() => _error = tr('Enter the number on the hour meter, like 1250 or 1250.5.'));
      return;
    }
    final last = t.hours;
    if (last != null && value < last) {
      setState(() => _error = tr('The meter cannot go down. The last reading was {1}. If that was wrong, correct it from the reading history.', {'1': hoursText(last)}));
      return;
    }
    setState(() => _error = null);
    await _send(t, value, confirm: false);
  }

  Future<void> _send(Tractor t, double value, {required bool confirm}) async {
    final api = ref.read(apiClientProvider);
    try {
      final res = await api.put('customer/tractors/${t.id}/hours', body: {'hours': value, 'clientRef': _ref, if (confirm) 'confirm': true});
      if (!mounted) return;
      _refreshAfterChange(ref, t.id);
      final saved = Map<String, dynamic>.from(res as Map);
      setState(() {
        _saved = saved;
        _ref = _newRef();
      });
      final readingId = saved['reading'] is Map ? (saved['reading'] as Map)['id']?.toString() : null;
      final hasPhoto = saved['reading'] is Map && (saved['reading'] as Map)['photoUrl'] != null;
      if (_photo != null && readingId != null && !hasPhoto) await _sendPhoto(t.id, readingId);
    } on ApiException catch (e) {
      if (!mounted) return;
      if (e.isNetwork) {
        final pending = PendingReading(tractorId: t.id, tractorName: t.displayName, hours: value, clientRef: _ref, savedAt: DateTime.now());
        await ref.read(pendingReadingsProvider.notifier).add(pending);
        if (mounted) setState(() => _queued = pending);
        return;
      }
      if (e.code == 'HOURS_CONFIRM_REQUIRED' && !confirm) {
        // Not awaited: the Save button stops spinning while the person reads the question.
        _confirmUnusual(value, e.context['warning']?.toString()).then((yes) {
          if (yes == true && mounted) _send(t, value, confirm: true);
        });
        return;
      }
      setState(() => _error = e.message);
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  Future<bool?> _confirmUnusual(double value, String? warning) => showDialog<bool>(
    context: context,
    useRootNavigator: true,
    builder: (c) => AlertDialog(
      key: const Key('hours-confirm-dialog'),
      title: Text(tr('Please check the meter')),
      content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(tr('This is a much bigger rise than usual since the last reading.')),
        if (warning != null) ...[const SizedBox(height: TcSpace.sm), Text(warning, style: Theme.of(c).textTheme.bodySmall)],
        const SizedBox(height: TcSpace.md),
        Text(tr('Does the hour meter really show {1}?', {'1': hoursText(value)}), style: Theme.of(c).textTheme.titleSmall),
      ]),
      actions: [
        TextButton(onPressed: () => Navigator.of(c).pop(false), child: Text(tr('No, let me fix it'))),
        FilledButton(key: const Key('hours-confirm-yes'), onPressed: () => Navigator.of(c).pop(true), child: Text(tr('Yes, save it'))),
      ],
    ),
  );

  @override
  Widget build(BuildContext context) {
    final tractors = ref.watch(tractorsProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Update tractor hours'))),
      body: AsyncView<List<Tractor>>(
        value: tractors,
        onRetry: () => ref.invalidate(tractorsProvider),
        builder: (list) {
          if (list.isEmpty) {
            return EmptyView(
              icon: Icons.agriculture,
              title: tr('Add your tractor first'),
              message: tr('Then you can keep its engine hours up to date here.'),
              action: FilledButton(onPressed: () => context.push('/tractors/add'), child: Text(tr('Add your tractor'))),
            );
          }
          final selectedId = _selected ?? (list.length == 1 ? list.first.id : null);
          final selected = list.where((t) => t.id == selectedId).firstOrNull;
          return ListView(padding: const EdgeInsets.all(TcSpace.lg), children: [
            Text(tr('The hour meter shows how many hours the engine has run in its life. Enter the number it shows now.'), style: Theme.of(context).textTheme.bodySmall),
            const SizedBox(height: TcSpace.lg),
            if (list.length > 1) ...[
              Text(tr('1. Choose the tractor'), style: Theme.of(context).textTheme.titleMedium),
              const SizedBox(height: TcSpace.sm),
              for (final t in list) _TractorOption(tractor: t, selected: t.id == selectedId, onTap: () => _select(t.id)),
              const SizedBox(height: TcSpace.lg),
            ],
            if (selected != null) ...(_queued != null ? [_queuedCard(selected)] : _saved != null ? [_savedCard(selected)] : _form(selected, list.length > 1)),
          ]);
        },
      ),
    );
  }

  List<Widget> _form(Tractor t, bool numbered) {
    final th = Theme.of(context).textTheme;
    return [
      if (numbered) Text(tr('2. Enter the reading'), style: th.titleMedium),
      if (numbered) const SizedBox(height: TcSpace.sm),
      SectionCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(t.displayName, style: th.titleMedium),
          const SizedBox(height: TcSpace.sm),
          LabeledValue(tr('Last reading'), t.hours == null ? tr('No reading yet') : hoursText(t.hours)),
          LabeledValue(tr('Recorded on'), t.engineHoursUpdatedAt == null ? (t.hours == null ? '—' : tr('Date not known')) : dayTimeText(t.engineHoursUpdatedAt!.toLocal())),
          const SizedBox(height: TcSpace.md),
          TextField(
            key: const Key('hours-field'),
            controller: _hours,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
            decoration: InputDecoration(
              labelText: tr('Current Engine Hours (Hours)'),
              helperText: tr('The number on the hour meter, not how long you have owned the tractor.'),
              helperMaxLines: 2,
              errorText: _error,
              errorMaxLines: 4,
              suffixText: 'h',
            ),
            onSubmitted: (_) => _submit(t),
          ),
          const SizedBox(height: TcSpace.md),
          _photoRow(),
          const SizedBox(height: TcSpace.lg),
          SizedBox(width: double.infinity, child: BusyButton(key: const Key('hours-submit'), brand: true, icon: Icons.speed, label: tr('Save reading'), onPressed: () => _submit(t))),
          const SizedBox(height: TcSpace.sm),
          Center(
            child: TextButton.icon(
              key: const Key('hours-history'),
              onPressed: () => context.push('/tractors/${t.id}/hours'),
              icon: const Icon(Icons.history),
              label: Text(tr('Reading history and corrections')),
            ),
          ),
        ]),
      ),
    ];
  }

  /// "Photo of meter": optional, kept with the reading in case the figure is ever questioned.
  Widget _photoRow() {
    final th = Theme.of(context).textTheme;
    final p = _photo;
    if (p == null) {
      return Row(children: [
        OutlinedButton.icon(key: const Key('hours-photo'), onPressed: _pickPhoto, icon: const Icon(Icons.photo_camera_outlined), label: Text(tr('Photo of meter'))),
        const SizedBox(width: TcSpace.sm),
        Expanded(child: Text(tr('Optional. Kept with the reading in case it is ever questioned.'), style: th.bodySmall)),
      ]);
    }
    return Row(children: [
      ClipRRect(borderRadius: BorderRadius.circular(TcRadius.md), child: Image.memory(p.bytes, width: 64, height: 64, fit: BoxFit.cover, errorBuilder: (_, _, _) => const SizedBox(width: 64, height: 64, child: Icon(Icons.image_outlined)))),
      const SizedBox(width: TcSpace.md),
      Expanded(child: Text(tr('Meter photo added'), key: const Key('hours-photo-added'), style: th.titleSmall)),
      IconButton(tooltip: tr('Remove'), onPressed: () => setState(() => _photo = null), icon: const Icon(Icons.close)),
    ]);
  }

  /// No internet: the reading is kept on the phone and sent by itself later.
  Widget _queuedCard(Tractor t) {
    final th = Theme.of(context).textTheme;
    return SectionCard(
      key: const Key('hours-queued'),
      child: Column(children: [
        const Icon(Icons.cloud_upload_outlined, color: TcColors.warning, size: 56),
        const SizedBox(height: TcSpace.md),
        Text(tr('Saved on your phone'), style: th.titleLarge, textAlign: TextAlign.center),
        const SizedBox(height: TcSpace.sm),
        Text(
          tr('There is no internet right now. {1} for {2} will be sent by itself when you are online. You do not need to type it again.', {'1': hoursText(_queued!.hours), '2': t.displayName}),
          style: th.bodyMedium,
          textAlign: TextAlign.center,
        ),
        if (_photo != null) ...[
          const SizedBox(height: TcSpace.sm),
          Text(tr('The meter photo cannot be kept without internet, so it was not saved.'), style: th.bodySmall, textAlign: TextAlign.center),
        ],
        const SizedBox(height: TcSpace.lg),
        SizedBox(width: double.infinity, child: FilledButton(key: const Key('hours-done'), onPressed: () => context.canPop() ? context.pop() : context.go('/'), child: Text(tr('Done')))),
      ]),
    );
  }

  Widget _savedCard(Tractor t) {
    final th = Theme.of(context).textTheme;
    final r = _saved!['reading'] is Map ? HourReading.fromJson(Map<String, dynamic>.from(_saved!['reading'] as Map)) : null;
    final duplicate = _saved!['duplicate'] == true;
    final flagged = _saved!['flagged'] == true;
    return SectionCard(
      child: Column(children: [
        const Icon(Icons.check_circle, color: TcColors.success, size: 56),
        const SizedBox(height: TcSpace.md),
        Text(duplicate ? tr('This reading was already saved') : tr('Reading saved'), key: const Key('hours-saved'), style: th.titleLarge, textAlign: TextAlign.center),
        const SizedBox(height: TcSpace.sm),
        Text(t.displayName, style: th.bodyMedium, textAlign: TextAlign.center),
        const SizedBox(height: TcSpace.md),
        if (r != null) ...[
          LabeledValue(tr('Engine hours'), hoursText(r.hours)),
          LabeledValue(tr('Recorded on'), dayTimeText(r.at.toLocal())),
          if (r.deltaHours != null) LabeledValue(tr('Since last reading'), '+${hoursText(r.deltaHours)}'),
        ],
        if (flagged) ...[const SizedBox(height: TcSpace.md), Banner2(tr('Our team may call you to check this reading.'), tone: Tone.info, icon: Icons.info_outline)],
        if (_photoSending) ...[const SizedBox(height: TcSpace.md), Row(mainAxisAlignment: MainAxisAlignment.center, children: [const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)), const SizedBox(width: TcSpace.sm), Text(tr('Sending the meter photo…'))])]
        else if (_photoSent == true) ...[const SizedBox(height: TcSpace.md), Banner2(tr('Meter photo saved with the reading.'), key: const Key('hours-photo-saved'), tone: Tone.success, icon: Icons.photo_camera_outlined)]
        else if (_photoSent == false && r != null) ...[
          const SizedBox(height: TcSpace.md),
          Banner2(tr('The reading is saved, but the meter photo could not be sent.'), tone: Tone.warning, icon: Icons.wifi_off),
          TextButton.icon(key: const Key('hours-photo-retry'), onPressed: () => _sendPhoto(t.id, r.id), icon: const Icon(Icons.refresh), label: Text(tr('Send the photo again'))),
        ],
        const SizedBox(height: TcSpace.lg),
        Row(children: [
          Expanded(child: OutlinedButton(onPressed: () => context.push('/tractors/${t.id}/hours'), child: Text(tr('View history')))),
          const SizedBox(width: TcSpace.md),
          Expanded(child: FilledButton(key: const Key('hours-done'), onPressed: () => context.canPop() ? context.pop() : context.go('/'), child: Text(tr('Done')))),
        ]),
      ]),
    );
  }
}

class _TractorOption extends StatelessWidget {
  const _TractorOption({required this.tractor, required this.selected, required this.onTap});
  final Tractor tractor;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final th = Theme.of(context).textTheme;
    final h = tractor.hours;
    return Card(
      key: Key('hours-tractor-${tractor.id}'),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(TcRadius.lg),
        side: BorderSide(color: selected ? TcColors.primary : TcColors.border, width: selected ? 2 : 1),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(TcRadius.lg),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(TcSpace.md),
          child: Row(children: [
            Icon(selected ? Icons.radio_button_checked : Icons.radio_button_off, color: selected ? TcColors.primary : TcColors.textMuted),
            const SizedBox(width: TcSpace.md),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(tractor.displayName, style: th.titleSmall),
                if (tractor.registrationNumber != null) Text(tractor.registrationNumber!, style: th.bodySmall),
                Text(
                  h == null ? tr('No reading yet') : tr('Last: {1} · {2}', {'1': hoursText(h), '2': tractor.engineHoursUpdatedAt == null ? tr('date not known') : dayText(tractor.engineHoursUpdatedAt!.toLocal())}),
                  style: th.bodySmall,
                ),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

/// Every reading of one tractor, newest first, with corrected and withdrawn ones marked, and "correct my last reading".
class HourHistoryScreen extends ConsumerWidget {
  const HourHistoryScreen({super.key, required this.tractorId});
  final String tractorId;

  Future<void> _correct(BuildContext context, WidgetRef ref, HourReading r) async {
    final result = await showDialog<(double, String)>(context: context, useRootNavigator: true, builder: (_) => _CorrectDialog(reading: r));
    if (result == null || !context.mounted) return;
    final ok = await runAction(
      context,
      () => ref.read(apiClientProvider).post('customer/tractors/$tractorId/hours/${r.id}/correct', body: {'hours': result.$1, 'reason': result.$2}),
      success: tr('Reading corrected.'),
    );
    if (ok) _refreshAfterChange(ref, tractorId);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final history = ref.watch(hourHistoryProvider(tractorId));
    final th = Theme.of(context).textTheme;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Engine hour history'))),
      body: AsyncView<HourHistory>(
        value: history,
        onRetry: () => ref.invalidate(hourHistoryProvider(tractorId)),
        builder: (h) => RefreshIndicator(
          onRefresh: () async => ref.invalidate(hourHistoryProvider(tractorId)),
          child: ListView(padding: const EdgeInsets.all(TcSpace.lg), children: [
            SectionCard(
              title: tr('Current reading'),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(h.currentHours == null ? tr('No reading yet') : hoursText(h.currentHours), key: const Key('history-current'), style: th.headlineSmall),
                if (h.currentAt != null) Text(tr('Recorded on {1}', {'1': dayTimeText(h.currentAt!.toLocal())}), style: th.bodySmall),
                const SizedBox(height: TcSpace.md),
                FilledButton.icon(
                  onPressed: () => context.push('/hours?tractor=$tractorId'),
                  icon: const Icon(Icons.speed),
                  label: Text(tr('Update tractor hours')),
                ),
              ]),
            ),
            const SizedBox(height: TcSpace.md),
            if (h.items.isEmpty)
              EmptyView(icon: Icons.speed, title: tr('No readings yet'), message: tr('Readings you save appear here, with the date.'))
            else
              SectionCard(
                title: tr('All readings'),
                child: Column(children: [
                  for (final r in h.items) _ReadingTile(reading: r, onCorrect: r.id == h.correctableId ? () => _correct(context, ref, r) : null),
                ]),
              ),
          ]),
        ),
      ),
    );
  }
}

class _ReadingTile extends StatelessWidget {
  const _ReadingTile({required this.reading, this.onCorrect});
  final HourReading reading;
  final VoidCallback? onCorrect;

  @override
  Widget build(BuildContext context) {
    final th = Theme.of(context).textTheme;
    final r = reading;
    final (label, tone) = switch (r.status) {
      'CORRECTED' => (tr('Corrected'), Tone.neutral),
      'VOIDED' => (tr('Withdrawn'), Tone.neutral),
      _ when r.origin == 'CORRECTION' => (tr('Correction'), Tone.info),
      _ when r.verification == 'VERIFIED' => (tr('Checked'), Tone.success),
      _ => (null, Tone.neutral),
    };
    final by = switch (r.source) { 'MECHANIC' => tr('by the mechanic'), 'ADMIN' => tr('by our team'), _ => tr('by you') };
    final what = switch (r.origin) { 'REGISTRATION' => tr('When the tractor was added'), 'SERVICE' => tr('At a service'), 'CORRECTION' => tr('Correction'), _ => tr('Update') };
    return Padding(
      key: Key('reading-${r.id}'),
      padding: const EdgeInsets.symmetric(vertical: TcSpace.sm),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(
              hoursText(r.hours),
              style: th.titleMedium?.copyWith(decoration: r.counted ? null : TextDecoration.lineThrough, color: r.counted ? null : TcColors.textMuted),
            ),
            Text('${dayTimeText(r.at.toLocal())} · $what · $by', style: th.bodySmall),
            if (r.counted && r.deltaHours != null) Text(tr('+{1} since the reading before', {'1': hoursText(r.deltaHours)}), style: th.bodySmall),
            if (r.correctionReason != null) Text(tr('Reason: {1}', {'1': r.correctionReason!}), style: th.bodySmall),
            if (r.photoUrl != null)
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton.icon(key: Key('reading-photo-${r.id}'), onPressed: () => showPhoto(context, r.photoUrl!, title: tr('Meter photo')), icon: const Icon(Icons.photo_outlined, size: 18), label: Text(tr('Meter photo'))),
              ),
            if (onCorrect != null)
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton.icon(key: const Key('reading-correct'), onPressed: onCorrect, icon: const Icon(Icons.edit_outlined, size: 18), label: Text(tr('This is wrong: correct it'))),
              ),
          ]),
        ),
        if (label != null) StatusChip(label, tone: tone),
      ]),
    );
  }
}

class _CorrectDialog extends StatefulWidget {
  const _CorrectDialog({required this.reading});
  final HourReading reading;

  @override
  State<_CorrectDialog> createState() => _CorrectDialogState();
}

class _CorrectDialogState extends State<_CorrectDialog> {
  final _hours = TextEditingController();
  final _reason = TextEditingController();
  String? _error;

  @override
  void dispose() {
    _hours.dispose();
    _reason.dispose();
    super.dispose();
  }

  void _save() {
    final v = parseHours(_hours.text);
    final prev = widget.reading.previousHours;
    if (v == null) return setState(() => _error = tr('Enter the number on the hour meter, like 1250 or 1250.5.'));
    if (prev != null && v < prev) return setState(() => _error = tr('It cannot be lower than the reading before it ({1}).', {'1': hoursText(prev)}));
    if (v == widget.reading.hours) return setState(() => _error = tr('That is the figure already recorded.'));
    if (_reason.text.trim().length < 3) return setState(() => _error = tr('Say briefly what was wrong.'));
    Navigator.of(context).pop((v, _reason.text.trim()));
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(tr('Correct this reading')),
      content: SingleChildScrollView(
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(tr('You saved {1}. The old figure stays in the history, marked as corrected.', {'1': hoursText(widget.reading.hours)})),
          const SizedBox(height: TcSpace.md),
          TextField(
            key: const Key('correct-hours'),
            controller: _hours,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
            decoration: InputDecoration(labelText: tr('Correct engine hours'), suffixText: 'h'),
          ),
          const SizedBox(height: TcSpace.md),
          TextField(
            key: const Key('correct-reason'),
            controller: _reason,
            maxLength: 300,
            decoration: InputDecoration(labelText: tr('What was wrong?'), hintText: tr('I typed one zero too many')),
          ),
          if (_error != null) Text(_error!, style: const TextStyle(color: TcColors.danger)),
        ]),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: Text(tr('Cancel'))),
        FilledButton(key: const Key('correct-save'), onPressed: _save, child: Text(tr('Save correction'))),
      ],
    );
  }
}
