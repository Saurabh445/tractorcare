import '../i18n/i18n.dart';
import 'package:material_ui/material_ui.dart';

import '../device.dart';
import '../models/models.dart';
import '../tokens/tractorcare_tokens.dart';
import 'widgets.dart';

/// A tractor's specification, one card per group (engine, transmission, hydraulics ...). It always says when the
/// figures have not been checked against the maker's own documents, and shows nothing for a blank field.
class SpecSheetView extends StatelessWidget {
  const SpecSheetView({super.key, required this.spec, this.emptyText = 'No specification has been recorded for this tractor yet.'});
  final SpecSheet? spec;
  final String emptyText;

  @override
  Widget build(BuildContext context) {
    final s = spec;
    if (s == null || s.groups.isEmpty) return Banner2(emptyText, tone: Tone.neutral, icon: Icons.info_outline);
    final t = Theme.of(context).textTheme;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      if (!s.isVerified)
        Banner2(tr("Not verified. These figures have not been checked against the maker's documents. Confirm on the tractor before you order parts."), tone: Tone.warning, icon: Icons.warning_amber_rounded)
      else
        Banner2(
          s.sourceUrl != null ? tr("Verified: read from the maker's own page (link below).") : tr('Marked verified, but no source link was recorded.'),
          tone: s.sourceUrl != null ? Tone.success : Tone.warning,
          icon: Icons.verified_outlined,
        ),
      for (final g in s.groups)
        Padding(
          padding: const EdgeInsets.only(top: TcSpace.md),
          child: SectionCard(
            title: g.title,
            child: Column(children: [for (final r in g.rows) LabeledValue(r.label, r.value)]),
          ),
        ),
      if (s.notes != null && s.notes!.isNotEmpty) Padding(padding: const EdgeInsets.only(top: TcSpace.md), child: Text(s.notes!, style: t.bodySmall)),
      if (s.source != null && s.source!.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text(tr('Source: {source}', {'source': s.source}), style: t.bodySmall)),
      if (s.sourceUrl != null)
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            key: const Key('spec-source-link'),
            onPressed: () => runAction(context, () => openLink(s.sourceUrl!)),
            icon: const Icon(Icons.open_in_new, size: 18),
            label: Text(tr('Open the source page')),
          ),
        ),
    ]);
  }
}

/// Spare parts recorded as fitting the tractor.
class CompatiblePartsView extends StatelessWidget {
  const CompatiblePartsView({super.key, required this.parts});
  final List<CompatiblePart> parts;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    if (parts.isEmpty) return Text(tr('No compatible parts are recorded for this tractor yet.'), style: t.bodySmall);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      for (final p in parts)
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(p.name, style: t.bodyMedium?.copyWith(fontWeight: FontWeight.w600)),
            if (p.detail.isNotEmpty) Text(p.detail, style: t.bodySmall),
          ]),
        ),
    ]);
  }
}
