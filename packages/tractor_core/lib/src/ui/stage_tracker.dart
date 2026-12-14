import '../i18n/i18n.dart';
import 'package:material_ui/material_ui.dart';

import '../format.dart';
import '../models/models.dart';
import '../tokens/tractorcare_tokens.dart';

/// The 14-stage progress of a booking, drawn as a vertical timeline. The server decides every stage's state, so the
/// customer, the mechanic and the admin always see the same story.
///
///   done      a filled circle with a tick and the time it happened
///   current   a ringed circle that pulses a few times: this is where the booking is now
///   upcoming  an empty circle
///   skipped   a dimmed dash: this booking does not need that step (for example, no estimate for a fixed-price service)
///
/// On first show the rail fills downwards and the rows fade in one after another. Animations stop by themselves (no
/// endless loop) and are skipped completely when the device asks for reduced motion.
class StageTracker extends StatefulWidget {
  const StageTracker({super.key, required this.tracker, this.audienceHint});
  final Tracker tracker;

  /// A short line under the current stage, e.g. "Your answer is needed". Optional.
  final String? audienceHint;

  @override
  State<StageTracker> createState() => _StageTrackerState();
}

class _StageTrackerState extends State<StageTracker> with TickerProviderStateMixin {
  late final AnimationController _reveal = AnimationController(vsync: this, duration: const Duration(milliseconds: 1100));
  late final AnimationController _pulse = AnimationController(vsync: this, duration: const Duration(milliseconds: 1200));
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    if (MediaQuery.maybeDisableAnimationsOf(context) ?? false) {
      _reveal.value = 1;
    } else {
      _reveal.forward();
      _pulse.repeat(reverse: true, count: 6); // a few pulses, then it rests
    }
  }

  /// A real status change (the server moved the booking to another stage) plays the progress animation again, so the
  /// person sees the step advance.
  @override
  void didUpdateWidget(StageTracker old) {
    super.didUpdateWidget(old);
    String? current(Tracker t) => t.stages.where((s) => s.isCurrent).map((s) => s.key).firstOrNull;
    if (current(old.tracker) == current(widget.tracker) || (MediaQuery.maybeDisableAnimationsOf(context) ?? false)) return;
    _reveal.forward(from: 0.55);
    _pulse.repeat(reverse: true, count: 6);
  }

  @override
  void dispose() {
    _reveal.dispose();
    _pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final stages = widget.tracker.stages;
    return AnimatedBuilder(
      animation: Listenable.merge([_reveal, _pulse]),
      builder: (context, _) {
        return Column(children: [
          for (var i = 0; i < stages.length; i++)
            _Row(
              key: Key('stage-${stages[i].key}'),
              stage: stages[i],
              isFirst: i == 0,
              isLast: i == stages.length - 1,
              // Each row appears slightly after the one above it.
              appear: Curves.easeOut.transform(((_reveal.value * (stages.length + 3) - i) / 3).clamp(0.0, 1.0)),
              pulse: _pulse.value,
              hint: stages[i].isCurrent ? widget.audienceHint : null,
              cancelled: widget.tracker.cancelled,
            ),
        ]);
      },
    );
  }
}

class _Row extends StatelessWidget {
  const _Row({super.key, required this.stage, required this.isFirst, required this.isLast, required this.appear, required this.pulse, required this.cancelled, this.hint});
  final TrackerStage stage;
  final bool isFirst;
  final bool isLast;
  final double appear;
  final double pulse;
  final bool cancelled;
  final String? hint;

  static const double _rail = 36;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final done = stage.isDone;
    final current = stage.isCurrent;
    final skipped = stage.isSkipped;
    final labelColor = skipped ? TcColors.textMuted.withValues(alpha: 0.7) : (done || current ? TcColors.text : TcColors.textMuted);
    final when = stage.at;

    final semantics = StringBuffer(tr(stage.label))
      ..write(', ')
      ..write(done ? 'done' : current ? 'now' : skipped ? tr('not needed for this job') : tr('coming up'));
    if (done && when != null) semantics.write(', ${dayTimeText(when)}');

    return Semantics(
      label: semantics.toString(),
      container: true,
      excludeSemantics: true,
      child: Opacity(
        opacity: appear,
        child: Transform.translate(
          offset: Offset(0, (1 - appear) * 8),
          child: IntrinsicHeight(
            child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              SizedBox(
                width: _rail,
                child: CustomPaint(
                  painter: _RailPainter(
                    isFirst: isFirst,
                    isLast: isLast,
                    stage: stage,
                    pulse: pulse,
                    appear: appear,
                    cancelledAfter: cancelled && !done,
                  ),
                ),
              ),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.only(bottom: TcSpace.md, top: 4),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(
                      tr(stage.label),
                      style: (current ? t.titleSmall : t.bodyMedium)?.copyWith(color: labelColor, fontWeight: current ? FontWeight.w800 : (done ? FontWeight.w600 : FontWeight.w500)),
                    ),
                    if (done && when != null) Text(dayTimeText(when), style: t.bodySmall?.copyWith(color: TcColors.textMuted)),
                    if (skipped) Text(tr('Not needed for this job'), style: t.bodySmall?.copyWith(color: TcColors.textMuted.withValues(alpha: 0.7))),
                    if (current && hint != null) Padding(padding: const EdgeInsets.only(top: 2), child: Text(hint!, style: t.bodySmall?.copyWith(color: TcColors.accentText, fontWeight: FontWeight.w800))),
                  ]),
                ),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}

/// Draws one stage's piece of the rail: the line above and below the marker and the marker itself.
class _RailPainter extends CustomPainter {
  const _RailPainter({required this.isFirst, required this.isLast, required this.stage, required this.pulse, required this.appear, required this.cancelledAfter});
  final bool isFirst;
  final bool isLast;
  final TrackerStage stage;
  final double pulse;
  final double appear;
  final bool cancelledAfter;

  @override
  void paint(Canvas canvas, Size size) {
    final cx = size.width / 2;
    const markerY = 14.0;
    final done = stage.isDone;
    final current = stage.isCurrent;
    final skipped = stage.isSkipped;

    final lineDone = Paint()
      ..color = TcColors.success
      ..strokeWidth = 3
      ..strokeCap = StrokeCap.round;
    final lineTodo = Paint()
      ..color = TcColors.border
      ..strokeWidth = 3
      ..strokeCap = StrokeCap.round;

    // The line above joins to the stage before; it is green once this stage is reached (done or current).
    if (!isFirst) canvas.drawLine(Offset(cx, 0), Offset(cx, markerY - 9), (done || current) ? lineDone : lineTodo);
    // The line below leads to the next stage; it is green only when this stage is done.
    if (!isLast) canvas.drawLine(Offset(cx, markerY + 9), Offset(cx, size.height), done ? lineDone : lineTodo);

    if (done) {
      canvas.drawCircle(Offset(cx, markerY), 10, Paint()..color = TcColors.success);
      final tick = Path()
        ..moveTo(cx - 4.5, markerY + 0.5)
        ..lineTo(cx - 1.2, markerY + 3.8)
        ..lineTo(cx + 5, markerY - 3.2);
      canvas.drawPath(
        tick,
        Paint()
          ..color = TcColors.onPrimary
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2.4
          ..strokeCap = StrokeCap.round
          ..strokeJoin = StrokeJoin.round,
      );
    } else if (current) {
      final halo = 10 + 6 * pulse;
      canvas.drawCircle(Offset(cx, markerY), halo, Paint()..color = TcColors.accent.withValues(alpha: 0.35 * (1 - pulse * 0.6)));
      canvas.drawCircle(Offset(cx, markerY), 10, Paint()..color = TcColors.surface);
      canvas.drawCircle(
        Offset(cx, markerY),
        10,
        Paint()
          ..color = TcColors.accent
          ..style = PaintingStyle.stroke
          ..strokeWidth = 3,
      );
      canvas.drawCircle(Offset(cx, markerY), 4.5, Paint()..color = TcColors.accent);
    } else if (skipped) {
      canvas.drawLine(Offset(cx - 5, markerY), Offset(cx + 5, markerY), Paint()..color = TcColors.borderStrong..strokeWidth = 2.5..strokeCap = StrokeCap.round);
    } else {
      canvas.drawCircle(
        Offset(cx, markerY),
        9,
        Paint()
          ..color = cancelledAfter ? TcColors.border : TcColors.borderStrong
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2,
      );
    }
  }

  @override
  bool shouldRepaint(_RailPainter old) => old.pulse != pulse || old.stage.state != stage.state || old.appear != appear;
}

/// A one-line summary of the tracker for a list card: "Stage 8 of 14: Estimate shared" with a thin progress bar.
class TrackerSummary extends StatelessWidget {
  const TrackerSummary({super.key, required this.tracker});
  final Tracker tracker;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final counted = tracker.stages.where((s) => !s.isSkipped).toList();
    final done = counted.where((s) => s.isDone).length;
    final current = tracker.stages.where((s) => s.isCurrent).firstOrNull;
    final text = tracker.cancelled ? tr('Cancelled') : current != null ? tr(current.label) : tr('All steps complete');
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(text, style: t.bodySmall?.copyWith(color: TcColors.textMuted, fontWeight: FontWeight.w600)),
      const SizedBox(height: 6),
      ClipRRect(
        borderRadius: BorderRadius.circular(TcRadius.full),
        child: LinearProgressIndicator(
          value: counted.isEmpty ? 0 : done / counted.length,
          minHeight: 6,
          backgroundColor: TcColors.border,
          color: tracker.cancelled ? TcColors.danger : TcColors.success,
        ),
      ),
    ]);
  }
}
