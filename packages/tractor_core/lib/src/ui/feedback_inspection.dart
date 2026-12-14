import 'package:material_ui/material_ui.dart';

import '../i18n/i18n.dart';
import '../models/models.dart';
import '../tokens/tractorcare_tokens.dart';
import 'widgets.dart';

/// The items a mechanic is offered on the inspection checklist, in the order they usually look. They can add others.
const defaultInspectionItems = <String>[
  'Engine oil level and colour',
  'Coolant level and leaks',
  'Air filter',
  'Fuel filter',
  'Battery and terminals',
  'Fan belt',
  'Clutch',
  'Brakes (left and right)',
  'Steering',
  'Tyres and pressure',
  'Hydraulics, leaks',
  'Lights and horn',
];

/// What a checklist result is called on screen, and its colour. Words first, colour second.
({String label, String short, Tone tone}) checklistResult(String result) => switch (result) {
      'FIX' => (label: tr('Needs fixing'), short: tr('Fix'), tone: Tone.warning),
      'REPLACE' => (label: tr('Replace'), short: tr('New'), tone: Tone.brand),
      _ => (label: tr('OK'), short: tr('OK'), tone: Tone.success),
    };

/// The mechanic's checklist as the customer and the mechanic read it: items that need work first.
class InspectionChecklistView extends StatelessWidget {
  const InspectionChecklistView({super.key, required this.entries});
  final List<ChecklistEntry> entries;

  @override
  Widget build(BuildContext context) {
    final th = Theme.of(context).textTheme;
    final sorted = [...entries.where((e) => e.needsWork), ...entries.where((e) => !e.needsWork)];
    final ok = entries.where((e) => !e.needsWork).length;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(tr('{1} checked · {2} need work', {'1': entries.length, '2': entries.length - ok}), style: th.bodySmall),
      const SizedBox(height: 6),
      for (final e in sorted)
        Padding(
          key: Key('checklist-${e.item}'),
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(tr(e.item), style: th.bodyMedium),
                if (e.note != null && e.note!.isNotEmpty) Text(e.note!, style: th.bodySmall),
              ]),
            ),
            const SizedBox(width: 8),
            StatusChip(checklistResult(e.result).label, tone: checklistResult(e.result).tone),
          ]),
        ),
    ]);
  }
}

/// Five stars, filled up to [rating]. Read-only unless [onChanged] is given; each star is a 48 px target.
class RatingStars extends StatelessWidget {
  const RatingStars({super.key, required this.rating, this.size = 22, this.onChanged});
  final int rating;
  final double size;
  final ValueChanged<int>? onChanged;

  static const _gold = Color(0xFFF2A600);

  @override
  Widget build(BuildContext context) {
    final stars = [
      for (var i = 1; i <= 5; i++)
        onChanged == null
            ? Icon(i <= rating ? Icons.star_rounded : Icons.star_outline_rounded, size: size, color: i <= rating ? _gold : TcColors.textMuted)
            : Semantics(
                button: true,
                selected: i <= rating,
                label: tr('{1} of 5 stars', {'1': i}),
                child: InkResponse(
                  key: Key('star-$i'),
                  radius: 28,
                  onTap: () => onChanged!(i),
                  child: SizedBox(
                    width: 52,
                    height: 52,
                    child: Icon(i <= rating ? Icons.star_rounded : Icons.star_outline_rounded, size: size, color: i <= rating ? _gold : TcColors.textMuted),
                  ),
                ),
              ),
    ];
    return Semantics(
      label: onChanged == null ? tr('Rated {1} of 5', {'1': rating}) : null,
      child: Row(mainAxisSize: MainAxisSize.min, children: stars),
    );
  }
}

/// The owner's rating of a job: stars, the tags they tapped and their words.
class ReviewSummary extends StatelessWidget {
  const ReviewSummary({super.key, required this.review});
  final BookingReview review;

  @override
  Widget build(BuildContext context) {
    final th = Theme.of(context).textTheme;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        RatingStars(rating: review.rating),
        const SizedBox(width: 8),
        Text(tr('{1} of 5', {'1': review.rating}), style: th.titleSmall),
        if (review.status == 'HIDDEN') ...[const SizedBox(width: 8), StatusChip(tr('Hidden by our team'), tone: Tone.neutral)],
      ]),
      if (review.tags.isNotEmpty) ...[
        const SizedBox(height: 8),
        Wrap(spacing: 6, runSpacing: 6, children: [
          for (final t in review.tags) Chip(label: Text(tr(reviewTagLabels[t] ?? t)), visualDensity: VisualDensity.compact),
        ]),
      ],
      if (review.comment != null && review.comment!.isNotEmpty) ...[
        const SizedBox(height: 8),
        Text('“${review.comment}”', style: th.bodyMedium),
      ],
    ]);
  }
}
