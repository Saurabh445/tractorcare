import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/offline_readings.dart';
import '../data/providers.dart';
import 'hours_screen.dart' show hoursText, hourHistoryProvider;

/// On Home: hour readings waiting on the phone. It tries to send them when Home opens and every minute after; one the
/// server would not take without a check (an unusual rise) or refused stays here with the reason and a choice.
class PendingReadingsCard extends ConsumerStatefulWidget {
  const PendingReadingsCard({super.key});

  @override
  ConsumerState<PendingReadingsCard> createState() => _PendingReadingsCardState();
}

class _PendingReadingsCardState extends ConsumerState<PendingReadingsCard> {
  Timer? _timer;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _flush());
    _timer = Timer.periodic(const Duration(minutes: 1), (_) => _flush());
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  void _changed(Iterable<String> tractorIds) {
    ref.invalidate(tractorsProvider);
    for (final id in tractorIds) {
      ref.invalidate(hourHistoryProvider(id));
      ref.invalidate(tractorProfileProvider(id));
    }
  }

  Future<void> _flush({bool tellResult = false}) async {
    if (_busy || !mounted) return;
    await ref.read(pendingReadingsProvider.notifier).load();
    if (!mounted) return;
    final before = ref.read(pendingReadingsProvider);
    if (before.isEmpty) return;
    setState(() => _busy = true);
    final sent = await ref.read(pendingReadingsProvider.notifier).flush();
    if (!mounted) return;
    setState(() => _busy = false);
    if (sent > 0) {
      _changed(before.map((r) => r.tractorId));
      showSnack(context, tr('{1} saved reading(s) sent.', {'1': sent}));
    } else if (tellResult && ref.read(pendingReadingsProvider).any((r) => r.problemCode == null)) {
      showSnack(context, tr('Still no internet. We will keep trying.'), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final list = ref.watch(pendingReadingsProvider);
    if (list.isEmpty) return const SizedBox.shrink();
    final th = Theme.of(context).textTheme;
    final waiting = list.where((r) => r.problemCode == null).length;
    return Padding(
      padding: const EdgeInsets.only(bottom: TcSpace.lg),
      child: SectionCard(
        key: const Key('pending-readings'),
        title: tr('Readings saved on your phone'),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (waiting > 0) Text(tr('{1} waiting for internet. They are sent by themselves.', {'1': waiting}), style: th.bodySmall),
          for (final r in list)
            Padding(
              key: Key('pending-${r.clientRef}'),
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(child: Text('${r.tractorName} · ${hoursText(r.hours)}', style: th.titleSmall)),
                  Text(dayTimeText(r.savedAt), style: th.bodySmall),
                ]),
                if (r.problem != null) ...[
                  const SizedBox(height: 4),
                  Banner2(r.needsConfirm ? tr('This is a much bigger rise than usual. Does the meter really show {1}?', {'1': hoursText(r.hours)}) : r.problem!, tone: Tone.warning, icon: Icons.info_outline),
                  Wrap(spacing: 8, children: [
                    if (r.needsConfirm)
                      TextButton(
                        key: Key('pending-confirm-${r.clientRef}'),
                        onPressed: () async {
                          final ok = await ref.read(pendingReadingsProvider.notifier).confirm(r);
                          if (!context.mounted) return;
                          if (ok) {
                            _changed([r.tractorId]);
                            showSnack(context, tr('Reading saved.'));
                          } else {
                            showSnack(context, tr('Could not send it now. Try again when you are online.'), error: true);
                          }
                        },
                        child: Text(tr('Yes, save it')),
                      ),
                    TextButton(
                      key: Key('pending-discard-${r.clientRef}'),
                      onPressed: () => ref.read(pendingReadingsProvider.notifier).discard(r),
                      child: Text(tr('Remove it')),
                    ),
                  ]),
                ],
              ]),
            ),
          if (waiting > 0)
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                key: const Key('pending-send-now'),
                onPressed: _busy ? null : () => _flush(tellResult: true),
                icon: const Icon(Icons.cloud_upload_outlined),
                label: Text(tr('Send now')),
              ),
            ),
        ]),
      ),
    );
  }
}
