import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/providers.dart';
import 'spare_parts_finder_screen.dart';

const _tasks = [
  ('ENGINE_OIL_CHANGE', 'Engine oil change'),
  ('OIL_FILTER', 'Engine oil filter'),
  ('FUEL_FILTER', 'Fuel filter'),
  ('HYDRAULIC_OIL', 'Hydraulic oil'),
  ('HYDRAULIC_FILTER', 'Hydraulic filter'),
  ('AIR_FILTER', 'Air filter'),
  ('GEAR_OIL', 'Gear oil'),
  ('STEERING_OIL', 'Steering oil'),
  ('COOLANT', 'Coolant'),
  ('INSPECTION', 'General inspection'),
];

/// The mechanic's "Tractor Intelligence" for the job: the customer's tractor, the same profile the customer sees
/// (overview, engine and fluids, parts and filters, maintenance), plus what only a mechanic does: update the hours on
/// the meter, record what was replaced, search all parts and add compatible parts to the estimate.
///
/// [onAddPart] is null when an estimate cannot be sent in the job's current state, which hides "Add to estimate".
class TractorIntelligenceScreen extends ConsumerWidget {
  const TractorIntelligenceScreen({
    super.key,
    required this.jobId,
    this.onAddPart,
  });
  final String jobId;
  final void Function(FilterItem part)? onAddPart;

  Future<void> _hours(
    BuildContext context,
    WidgetRef ref,
    TractorProfile p,
  ) async {
    final hours = await askRunningHours(context, current: p.tractor.engineHours);
    if (hours == null || !context.mounted) return;
    final ok = await runAction(
      context,
      () => ref
          .read(apiClientProvider)
          .put('mechanic/jobs/$jobId/tractor-hours', body: {'hours': hours}),
      success: tr('Hours saved.'),
    );
    if (ok) ref.invalidate(jobProvider(jobId));
  }

  Future<void> _record(BuildContext context, WidgetRef ref) async {
    final body = await _askServiceRecord(context);
    if (body == null || !context.mounted) return;
    final ok = await runAction(
      context,
      () => ref
          .read(apiClientProvider)
          .post('mechanic/jobs/$jobId/service-records', body: body),
      success: tr("Recorded on the tractor's history."),
    );
    if (ok) ref.invalidate(jobProvider(jobId));
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final job = ref.watch(jobProvider(jobId));
    return Scaffold(
      appBar: AppBar(title: Text(tr('Tractor Intelligence'))),
      body: AsyncView<BookingDetail>(
        value: job,
        onRetry: () => ref.invalidate(jobProvider(jobId)),
        builder: (b) {
          final p = b.tractorIntelligence;
          if (p == null) {
            return EmptyView(
              icon: Icons.agriculture_outlined,
              title: tr('No profile for this tractor'),
              message:
                  tr("The customer's tractor is not in our catalogue. Check the tractor itself."),
            );
          }
          final live = !terminalStatuses.contains(b.status);
          return TractorIntelligenceView(
            profile: p,
            onUpdateHours: live ? () => _hours(context, ref, p) : null,
            onRecordService: live ? () => _record(context, ref) : null,
            onAddPart: onAddPart,
            onFindParts: () => Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => SparePartsFinderScreen(
                  modelId: p.overview?.modelId,
                  modelLabel: p.tractor.title,
                  onAdd: onAddPart,
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}

/// Asks what was replaced or serviced. Returns the request body, or null if cancelled.
Future<Map<String, dynamic>?> _askServiceRecord(BuildContext context) {
  final description = TextEditingController();
  final part = TextEditingController();
  final hours = TextEditingController();
  String? task;
  String? error;
  return showDialog<Map<String, dynamic>>(
    context: context,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setLocal) => AlertDialog(
        title: Text(tr("Record on the tractor's history")),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                tr('What did you service or replace? The next reminder counts from this.'),
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 4,
                children: [
                  for (final (code, label) in _tasks)
                    ChoiceChip(
                      key: Key('task-$code'),
                      label: Text(tr(label)),
                      selected: task == code,
                      onSelected: (_) => setLocal(() {
                        task = code;
                        if (description.text.trim().isEmpty) {
                          description.text = label;
                        }
                      }),
                    ),
                ],
              ),
              const SizedBox(height: 10),
              TextField(
                key: const Key('record-description'),
                controller: description,
                textCapitalization: TextCapitalization.sentences,
                decoration: InputDecoration(
                  labelText: tr('What was done'),
                  hintText: tr('Engine oil filter replaced'),
                ),
              ),
              const SizedBox(height: 8),
              TextField(
                key: const Key('record-part'),
                controller: part,
                decoration: InputDecoration(
                  labelText: tr('Part number fitted (optional)'),
                ),
              ),
              const SizedBox(height: 8),
              TextField(
                key: const Key('record-hours'),
                controller: hours,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                decoration: InputDecoration(
                  labelText: tr('Hours on the meter (optional)'),
                  helperText: tr("Left empty, the tractor's current hours are used."),
                ),
              ),
              if (error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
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
            child: Text(tr('Cancel')),
          ),
          FilledButton(
            key: const Key('record-save'),
            onPressed: () {
              final text = description.text.trim();
              if (text.length < 3) {
                return setLocal(() => error = tr('Say what was done.'));
              }
              final h = hours.text.trim();
              if (h.isNotEmpty && double.tryParse(h) == null) {
                return setLocal(() => error = tr('Hours must be a number.'));
              }
              Navigator.pop(ctx, {
                'task': ?task,
                'description': text,
                if (part.text.trim().isNotEmpty)
                  'partNumber': part.text.trim(),
                if (h.isNotEmpty) 'engineHours': double.parse(h),
              });
            },
            child: Text(tr('Save')),
          ),
        ],
      ),
    ),
  );
}
