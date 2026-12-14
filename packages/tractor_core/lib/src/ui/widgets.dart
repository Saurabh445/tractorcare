import '../i18n/i18n.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../theme/theme.dart';
import '../tokens/tractorcare_tokens.dart';
import '../api/api_exception.dart';
import '../format.dart';
import '../models/models.dart';
import 'brand.dart';

/// brand: the TractorMitra red, for what needs someone's action (a new request, an approval to give).
enum Tone { neutral, info, success, warning, danger, brand }

({Color bg, Color fg}) toneColors(Tone t) => switch (t) {
      Tone.neutral => (bg: TcColors.border, fg: TcColors.text),
      Tone.info => (bg: TcColors.primarySubtle, fg: TcColors.onPrimarySubtle),
      Tone.success => (bg: TcColors.successSubtle, fg: TcColors.success),
      Tone.warning => (bg: TcColors.warningSubtle, fg: TcColors.warning),
      Tone.danger => (bg: TcColors.dangerSubtle, fg: TcColors.danger),
      Tone.brand => (bg: TcColors.brandSubtle, fg: TcColors.onBrandSubtle),
    };

/// Plain-language booking states, written for the person who owns the tractor.
String customerStatusLabel(String status) => switch (status) {
      'REQUESTED' => tr('Request received: we are choosing a mechanic'),
      'SEARCHING' => tr('Finding a mechanic'),
      'UNASSIGNED' => tr('Still finding a mechanic'),
      'ASSIGNED' => tr('Mechanic assigned'),
      'EN_ROUTE' => tr('Mechanic on the way'),
      'ARRIVED' => tr('Mechanic has arrived'),
      'INSPECTING' => tr('Mechanic is inspecting your tractor'),
      'IN_PROGRESS' => tr('Work in progress'),
      'AWAITING_APPROVAL' => tr('Needs your approval'),
      'COMPLETION_PENDING' => tr('Work finished: share your code'),
      'COMPLETED' => tr('Completed'),
      'CANCELLED' => tr('Cancelled'),
      _ => humanize(status),
    };

/// The same states, written for the mechanic.
String mechanicStatusLabel(String status) => switch (status) {
      'ASSIGNED' => tr('Assigned to you: call the customer'),
      'EN_ROUTE' => tr('On the way'),
      'ARRIVED' => tr('Arrived'),
      'INSPECTING' => tr('Inspecting the tractor'),
      'IN_PROGRESS' => tr('Working'),
      'AWAITING_APPROVAL' => tr('Waiting for the customer to approve'),
      'COMPLETION_PENDING' => tr('Waiting for the customer code'),
      'COMPLETED' => tr('Completed'),
      'CANCELLED' => tr('Cancelled'),
      _ => humanize(status),
    };

Tone statusTone(String status) => switch (status) {
      // Red: waiting on someone (a mechanic to be found, a price to approve). Green: done or under way. Grey: closed.
      'COMPLETED' => Tone.success,
      'CANCELLED' => Tone.neutral,
      'REQUESTED' || 'SEARCHING' || 'UNASSIGNED' || 'AWAITING_APPROVAL' => Tone.brand,
      'COMPLETION_PENDING' => Tone.warning,
      _ => Tone.info,
    };

class StatusChip extends StatelessWidget {
  const StatusChip(this.label, {super.key, this.tone = Tone.neutral});
  final String label;
  final Tone tone;

  @override
  Widget build(BuildContext context) {
    final c = toneColors(tone);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(color: c.bg, borderRadius: BorderRadius.circular(TcRadius.sm + 2)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Container(width: 6, height: 6, decoration: BoxDecoration(color: c.fg, shape: BoxShape.circle)),
        const SizedBox(width: 6),
        Flexible(child: Text(label, style: TextStyle(color: c.fg, fontSize: 13, fontWeight: FontWeight.w700, height: 1.2))),
      ]),
    );
  }
}

class Banner2 extends StatelessWidget {
  const Banner2(this.text, {super.key, this.tone = Tone.info, this.icon});
  final String text;
  final Tone tone;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final c = toneColors(tone);
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: TcSpace.md + 2, vertical: TcSpace.md),
      decoration: BoxDecoration(color: c.bg, borderRadius: BorderRadius.circular(TcRadius.md), border: Border.all(color: c.fg.withValues(alpha: 0.14))),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (icon != null) ...[Padding(padding: const EdgeInsets.only(top: 1), child: Icon(icon, size: 20, color: c.fg)), const SizedBox(width: 10)],
        Expanded(child: Text(text, style: TextStyle(color: c.fg, fontSize: 15, height: 1.35))),
      ]),
    );
  }
}

class SectionCard extends StatelessWidget {
  const SectionCard({super.key, this.title, required this.child, this.trailing, this.padding = const EdgeInsets.all(TcSpace.lg)});
  final String? title;
  final Widget child;
  final Widget? trailing;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: padding,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (title != null)
            Padding(
              padding: const EdgeInsets.only(bottom: TcSpace.md),
              child: Row(children: [
                Expanded(child: Text(title!, style: Theme.of(context).textTheme.titleMedium)),
                ?trailing,
              ]),
            ),
          child,
        ]),
      ),
    );
  }
}

class LabeledValue extends StatelessWidget {
  const LabeledValue(this.label, this.value, {super.key});
  final String label;
  final String? value;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SizedBox(width: 112, child: Text(label, style: Theme.of(context).textTheme.bodySmall)),
        Expanded(child: Text(value == null || value!.isEmpty ? '—' : value!, style: Theme.of(context).textTheme.bodyMedium)),
      ]),
    );
  }
}

class LoadingView extends StatelessWidget {
  const LoadingView({super.key, this.label});
  final String? label;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(TcSpace.xxl),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          const CircularProgressIndicator(),
          if (label != null) ...[const SizedBox(height: 16), Text(label!, style: Theme.of(context).textTheme.bodySmall)],
        ]),
      ),
    );
  }
}

class ErrorView extends StatelessWidget {
  const ErrorView({super.key, required this.error, this.onRetry});
  final Object error;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final offline = error is ApiException && (error as ApiException).isNetwork;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(TcSpace.xxl),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          _StateIcon(offline ? Icons.wifi_off_rounded : Icons.error_outline_rounded, color: offline ? TcColors.textMuted : TcColors.danger, background: offline ? TcColors.border : TcColors.dangerSubtle),
          const SizedBox(height: 16),
          Text(errorText(error), textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodyLarge),
          if (onRetry != null) ...[const SizedBox(height: 20), OutlinedButton.icon(onPressed: onRetry, icon: const Icon(Icons.refresh), label: Text(tr('Try again')))],
        ]),
      ),
    );
  }
}

class EmptyView extends StatelessWidget {
  const EmptyView({super.key, required this.icon, required this.title, this.message, this.action});
  final IconData icon;
  final String title;
  final String? message;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(TcSpace.xxl),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          _StateIcon(icon, color: TcColors.primary, background: TcColors.primarySubtle),
          const SizedBox(height: 16),
          Text(title, textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleMedium),
          if (message case final m?) ...[const SizedBox(height: 8), Text(m, textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodySmall)],
          if (action != null) ...[const SizedBox(height: 20), action!],
        ]),
      ),
    );
  }
}

class _StateIcon extends StatelessWidget {
  const _StateIcon(this.icon, {required this.color, required this.background});
  final IconData icon;
  final Color color;
  final Color background;

  @override
  Widget build(BuildContext context) => Container(
        width: 72,
        height: 72,
        decoration: BoxDecoration(color: background, shape: BoxShape.circle),
        child: Icon(icon, size: 34, color: color),
      );
}

/// Loading, error and data in one place, so no screen forgets a state.
class AsyncView<T> extends StatelessWidget {
  const AsyncView({super.key, required this.value, required this.builder, this.onRetry, this.loadingLabel});
  final AsyncValue<T> value;
  final Widget Function(T data) builder;
  final VoidCallback? onRetry;
  final String? loadingLabel;

  @override
  Widget build(BuildContext context) {
    return value.when(
      skipLoadingOnRefresh: true,
      // Card-shaped placeholders instead of a bare spinner, so the screen keeps its shape while it loads.
      loading: () => SingleChildScrollView(child: SkeletonList(label: loadingLabel ?? tr('Loading'))),
      error: (e, _) => ErrorView(error: e, onRetry: onRetry),
      data: builder,
    );
  }
}

void showSnack(BuildContext context, String message, {bool error = false}) {
  final m = ScaffoldMessenger.of(context);
  m.hideCurrentSnackBar();
  m.showSnackBar(SnackBar(content: Text(message, style: const TextStyle(fontSize: 15)), backgroundColor: error ? TcColors.danger : null, duration: Duration(seconds: error ? 5 : 3)));
}

Future<bool> confirmDialog(BuildContext context, {required String title, required String message, String confirmLabel = 'Yes', String cancelLabel = 'Go back', bool danger = false}) async {
  final ok = await showDialog<bool>(
    context: context,
    builder: (c) => AlertDialog(
      title: Text(title),
      content: Text(message, style: Theme.of(c).textTheme.bodyMedium),
      actions: [
        TextButton(onPressed: () => Navigator.pop(c, false), child: Text(cancelLabel)),
        FilledButton(style: danger ? dangerButtonStyle : null, onPressed: () => Navigator.pop(c, true), child: Text(confirmLabel)),
      ],
    ),
  );
  return ok ?? false;
}

/// Runs [action], shows a spinner on the button meanwhile, and reports failures in words. Returns true on success.
Future<bool> runAction(BuildContext context, Future<void> Function() action, {String? success}) async {
  try {
    await action();
    if (context.mounted && success != null) showSnack(context, success);
    return true;
  } catch (e) {
    if (context.mounted) showSnack(context, errorText(e), error: true);
    return false;
  }
}

class BusyButton extends StatefulWidget {
  const BusyButton({super.key, required this.label, required this.onPressed, this.icon, this.outlined = false, this.danger = false, this.brand = false, this.spinner = true});
  final String label;
  final Future<void> Function()? onPressed;
  final IconData? icon;
  final bool outlined;
  final bool danger;

  /// The next step of a flow: TractorMitra red (see brandButtonStyle).
  final bool brand;

  /// False for a button whose action is to open a dialog or a page: it is still disabled while that is open (so it
  /// cannot be tapped twice), but it does not spin, because the person is busy, not the app.
  final bool spinner;

  @override
  State<BusyButton> createState() => _BusyButtonState();
}

class _BusyButtonState extends State<BusyButton> {
  bool _busy = false;

  Future<void> _tap() async {
    setState(() => _busy = true);
    try {
      await widget.onPressed!();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final spinnerColor = widget.outlined ? TcColors.primary : widget.brand ? TcColors.onBrand : TcColors.onPrimary;
    final child = _busy && widget.spinner
        ? SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5, color: spinnerColor))
        : Row(mainAxisSize: MainAxisSize.min, children: [if (widget.icon != null) ...[Icon(widget.icon, size: 20), const SizedBox(width: 8)], Flexible(child: Text(widget.label, textAlign: TextAlign.center))]);
    final enabled = widget.onPressed != null && !_busy;
    if (widget.outlined) {
      return SizedBox(width: double.infinity, child: OutlinedButton(onPressed: enabled ? _tap : null, child: child));
    }
    return SizedBox(
      width: double.infinity,
      // While busy the button keeps its colour (not the grey of a disabled button), so it reads as "working on it".
      child: FilledButton(
        style: (widget.danger ? dangerButtonStyle : widget.brand ? brandButtonStyle : FilledButtonTheme.of(context).style)?.copyWith(
          backgroundColor: _busy ? WidgetStatePropertyAll(widget.danger ? TcColors.danger : widget.brand ? TcColors.brand : TcColors.primary) : null,
        ),
        onPressed: enabled ? _tap : null,
        child: child,
      ),
    );
  }
}

/// A row of the status history, newest last.
class TimelineView extends StatelessWidget {
  const TimelineView({super.key, required this.entries, required this.label});
  final List<TimelineEntry> entries;
  final String Function(String status) label;

  @override
  Widget build(BuildContext context) {
    return Column(children: [
      for (var i = 0; i < entries.length; i++)
        IntrinsicHeight(
          child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            SizedBox(
              width: 24,
              child: Column(children: [
                Container(margin: const EdgeInsets.only(top: 5), width: 12, height: 12, decoration: BoxDecoration(color: i == entries.length - 1 ? TcColors.primary : TcColors.borderStrong, shape: BoxShape.circle)),
                if (i != entries.length - 1) Expanded(child: Container(width: 2, color: TcColors.border)),
              ]),
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.only(bottom: 14),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(label(entries[i].status), style: Theme.of(context).textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600)),
                  Text(dayTimeText(entries[i].at), style: Theme.of(context).textTheme.bodySmall),
                ]),
              ),
            ),
          ]),
        ),
    ]);
  }
}

/// Price lines with a total, used for quotes and invoices.
class MoneyLines extends StatelessWidget {
  const MoneyLines({super.key, required this.doc, this.extraParts = const [], this.totalLabel = 'Total'});
  final MoneyDoc doc;
  final List<ExtraPart> extraParts;
  final String totalLabel;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    Widget row(String left, String right, {bool bold = false, bool muted = false}) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 5),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(child: Text(left, style: (muted ? t.bodySmall : t.bodyMedium)?.copyWith(fontWeight: bold ? FontWeight.w700 : null))),
            const SizedBox(width: 12),
            Text(right, style: (muted ? t.bodySmall : t.bodyMedium)?.copyWith(fontWeight: bold ? FontWeight.w700 : null, fontFeatures: const [FontFeature.tabularFigures()])),
          ]),
        );
    return Column(children: [
      // The amount before tax for the whole line (price x quantity, less any discount), so a line of 2 hours shows 2 hours' worth.
      for (final l in doc.lines) row(l.quantity == '1' ? l.description : '${l.description} × ${l.quantity}', rupees(addMoney([l.lineTotal, '-${l.taxAmount}']))),
      for (final p in extraParts) row('${p.name} × ${p.quantity}', rupees(p.lineTotal)),
      const Divider(height: 20),
      if (doc.taxTotal != '0.00') row('Tax', rupees(doc.taxTotal), muted: true),
      // Approved extra parts are added on top of the price pinned at booking (and carry no tax).
      row(extraParts.isEmpty ? totalLabel : '$totalLabel with extra parts', rupees(extraParts.isEmpty ? doc.grandTotal : addMoney([doc.grandTotal, ...extraParts.map((p) => p.lineTotal)])), bold: true),
    ]);
  }
}
