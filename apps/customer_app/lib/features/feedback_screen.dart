import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

/// "How did it go?": after a completed job the owner rates the mechanic's work with stars, a few quick tags and, if
/// they like, a few words. Sent once; the mechanic and our team see it. Pops with true when it was sent.
class FeedbackScreen extends ConsumerStatefulWidget {
  const FeedbackScreen({super.key, required this.bookingId, this.mechanicName});
  final String bookingId;
  final String? mechanicName;

  @override
  ConsumerState<FeedbackScreen> createState() => _FeedbackScreenState();
}

class _FeedbackScreenState extends ConsumerState<FeedbackScreen> {
  int _rating = 0;
  final Set<String> _tags = {};
  final _comment = TextEditingController();
  String? _error;

  @override
  void dispose() {
    _comment.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    if (_rating == 0) {
      setState(() => _error = tr('Tap the stars to give a rating.'));
      return;
    }
    setState(() => _error = null);
    final ok = await runAction(
      context,
      () => ref.read(apiClientProvider).post('bookings/${widget.bookingId}/review', body: {
        'rating': _rating,
        'tags': [for (final t in reviewTagLabels.keys) if (_tags.contains(t)) t],
        if (_comment.text.trim().isNotEmpty) 'comment': _comment.text.trim(),
      }),
      success: tr('Thank you for your feedback.'),
    );
    if (ok && mounted) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final th = Theme.of(context).textTheme;
    final name = widget.mechanicName;
    final initials = (name ?? '').trim().split(RegExp(r'\s+')).where((w) => w.isNotEmpty).take(2).map((w) => w[0].toUpperCase()).join();
    return Scaffold(
      appBar: AppBar(title: Text(tr('How did it go?'))),
      body: ListView(padding: const EdgeInsets.all(TcSpace.lg), children: [
        Center(
          child: CircleAvatar(
            radius: 32,
            backgroundColor: TcColors.primarySubtle,
            child: initials.isEmpty
                ? const Icon(Icons.engineering, color: TcColors.onPrimarySubtle, size: 30)
                : Text(initials, style: th.titleLarge?.copyWith(color: TcColors.onPrimarySubtle)),
          ),
        ),
        const SizedBox(height: TcSpace.md),
        Text(name == null ? tr('Rate the mechanic\'s work') : tr('Rate {1}\'s work', {'1': name}), style: th.titleLarge, textAlign: TextAlign.center),
        const SizedBox(height: TcSpace.md),
        Center(child: RatingStars(rating: _rating, size: 40, onChanged: (v) => setState(() {
          _rating = v;
          _error = null;
        }))),
        if (_rating > 0)
          Text(
            switch (_rating) { 1 => tr('Very poor'), 2 => tr('Poor'), 3 => tr('Okay'), 4 => tr('Good'), _ => tr('Excellent') },
            style: th.titleSmall?.copyWith(color: TcColors.primary),
            textAlign: TextAlign.center,
          ),
        const SizedBox(height: TcSpace.lg),
        Text(tr('What went well?'), style: th.titleSmall, textAlign: TextAlign.center),
        const SizedBox(height: TcSpace.sm),
        Wrap(alignment: WrapAlignment.center, spacing: 8, runSpacing: 8, children: [
          for (final e in reviewTagLabels.entries)
            FilterChip(
              key: Key('tag-${e.key}'),
              label: Text(tr(e.value)),
              selected: _tags.contains(e.key),
              onSelected: (on) => setState(() => on ? _tags.add(e.key) : _tags.remove(e.key)),
            ),
        ]),
        const SizedBox(height: TcSpace.lg),
        TextField(
          key: const Key('feedback-comment'),
          controller: _comment,
          maxLines: 3,
          maxLength: 500,
          textCapitalization: TextCapitalization.sentences,
          decoration: InputDecoration(labelText: tr('Anything else? (optional)')),
        ),
        if (_error != null) Padding(padding: const EdgeInsets.only(bottom: TcSpace.sm), child: Text(_error!, style: const TextStyle(color: TcColors.danger))),
        const SizedBox(height: TcSpace.sm),
        SizedBox(width: double.infinity, child: BusyButton(key: const Key('feedback-send'), label: tr('Send feedback'), onPressed: _send)),
        const SizedBox(height: TcSpace.sm),
        Text(tr('You can rate a job once. The mechanic and our team will see it.'), style: th.bodySmall, textAlign: TextAlign.center),
      ]),
    );
  }
}
