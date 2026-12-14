import '../i18n/i18n.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../format.dart';
import '../models/intelligence.dart';
import '../tokens/tractorcare_tokens.dart';
import 'photos.dart';
import 'spec_sheet.dart';
import 'widgets.dart';

/// Shown wherever quantities, intervals or prices from the supplied lists appear.
const intelIndicativeNotice =
    'Quantities, intervals and prices are indicative, taken from the supplied lists. Confirm them against the manufacturer\'s manual for this exact model before relying on them.';

/// A tractor's digital profile in four tabs: overview, engine and fluids, parts and filters, maintenance. The customer
/// and the mechanic see the same data from the same endpoint through this one widget; only the actions differ:
///
/// * [onUpdateHours] shows an "Update running hours" button (the customer, and the mechanic on a live job);
/// * [onAddPart] shows "Add to estimate" on every part that is in the spare-parts catalogue (the mechanic);
/// * [onFindParts] shows a "Search all parts" button on the parts tab (the mechanic).
///
/// It always says when something has not been checked against the manufacturer's own documents.
class TractorIntelligenceView extends StatelessWidget {
  const TractorIntelligenceView({super.key, required this.profile, this.onUpdateHours, this.onAddPart, this.onFindParts, this.onAddPhoto, this.onRecordService, this.header, this.initialTab = 0});
  final TractorProfile profile;

  /// The tab to open on: 0 overview, 1 engine and fluids, 2 parts and filters, 3 maintenance (a recommendation's button
  /// opens the tab it is about).
  final int initialTab;
  final Future<void> Function()? onUpdateHours;
  final void Function(FilterItem part)? onAddPart;
  final VoidCallback? onFindParts;

  /// Shows an "Add a photo" button under the tractor's pictures (the customer).
  final Future<void> Function()? onAddPhoto;

  /// Shows "Record a replaced part or service" in the service history (the mechanic on a live job).
  final Future<void> Function()? onRecordService;

  /// Shown above the tabs (the mechanic's job screen puts the tractor's photo and name here).
  final Widget? header;

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 4,
      initialIndex: initialTab.clamp(0, 3),
      child: Column(children: [
        ?header,
        TabBar(
          isScrollable: true,
          tabAlignment: TabAlignment.start,
          tabs: [Tab(key: Key('intel-tab-overview'), text: tr('Overview')), Tab(key: Key('intel-tab-fluids'), text: tr('Engine & fluids')), Tab(key: Key('intel-tab-parts'), text: tr('Parts & filters')), Tab(key: Key('intel-tab-maintenance'), text: tr('Maintenance'))],
        ),
        Expanded(
          child: TabBarView(children: [
            _Overview(profile: profile, onUpdateHours: onUpdateHours, onAddPhoto: onAddPhoto),
            _Fluids(profile: profile),
            _Parts(profile: profile, onAddPart: onAddPart, onFindParts: onFindParts),
            _Maintenance(profile: profile, onUpdateHours: onUpdateHours, onRecordService: onRecordService),
          ]),
        ),
      ]),
    );
  }
}

const _pad = EdgeInsets.fromLTRB(TcSpace.lg, TcSpace.lg, TcSpace.lg, 96);

Tone _verificationTone(String status) => switch (status) {
      'VERIFIED' => Tone.success,
      'NEEDS_REVIEW' => Tone.warning,
      _ => Tone.neutral,
    };

Tone _tierTone(Tier? t) => t == Tier.exact ? Tone.success : (t == null ? Tone.neutral : Tone.warning);

/// The chips that say how sure a figure is: verified or not, and how it was tied to this tractor.
class _Trust extends StatelessWidget {
  const _Trust({required this.verification, this.tier});
  final Verification verification;
  final Tier? tier;

  @override
  Widget build(BuildContext context) => Wrap(spacing: 6, runSpacing: 6, children: [
        StatusChip(verification.label, tone: _verificationTone(verification.status)),
        if (tier != null) StatusChip(tierLabel(tier!), tone: _tierTone(tier)),
      ]);
}

class _Warnings extends StatelessWidget {
  const _Warnings(this.messages);
  final List<String> messages;

  @override
  Widget build(BuildContext context) {
    if (messages.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: TcSpace.sm),
      child: Column(children: [
        for (final m in messages) Padding(padding: const EdgeInsets.only(bottom: 6), child: Banner2(m, tone: Tone.warning, icon: Icons.warning_amber_rounded)),
      ]),
    );
  }
}

String _sourceLine(Source s) => s.text == null ? '' : tr('From the supplied list: {text}', {'text': s.text});

// ------------------------------------------------------------------------------------------------------ overview

class _Overview extends StatelessWidget {
  const _Overview({required this.profile, this.onUpdateHours, this.onAddPhoto});
  final TractorProfile profile;
  final Future<void> Function()? onUpdateHours;
  final Future<void> Function()? onAddPhoto;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final p = profile;
    final o = p.overview;
    final trac = p.tractor;
    final due = p.dueReminders;
    return ListView(key: const Key('intel-overview'), padding: _pad, children: [
      for (final n in p.notices) Padding(padding: const EdgeInsets.only(bottom: 8), child: Banner2(n, tone: p.matched ? Tone.warning : Tone.neutral, icon: p.matched ? Icons.warning_amber_rounded : Icons.info_outline)),
      if (due.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Banner2(tr('Due now: {1}. See the Maintenance tab.', {'1': due.map((r) => r.label).join(', ')}), tone: Tone.danger, icon: Icons.build_circle_outlined),
        ),
      if (o?.photos.isNotEmpty ?? false) ...[
        SizedBox(
          height: 180,
          child: ListView.separated(
            key: const Key('intel-photos'),
            scrollDirection: Axis.horizontal,
            itemCount: o!.photos.length,
            separatorBuilder: (_, _) => const SizedBox(width: 8),
            itemBuilder: (_, i) => NetworkPhoto(path: o.photos[i], width: 240, height: 180),
          ),
        ),
        const SizedBox(height: 4),
        Text(o.photos.length == 1 ? tr('1 photo of this tractor') : tr('{n} photos of this tractor', {'n': o.photos.length}), style: t.bodySmall),
        const SizedBox(height: TcSpace.md),
      ] else if (o?.imageUrl != null) ...[
        NetworkPhoto(path: o!.imageUrl, height: 180),
        const SizedBox(height: 4),
        Text(tr('Catalogue picture of the model, not your tractor.'), style: t.bodySmall),
        const SizedBox(height: TcSpace.md),
      ],
      if (onAddPhoto != null)
        Padding(
          padding: const EdgeInsets.only(bottom: TcSpace.md),
          child: OutlinedButton.icon(key: const Key('intel-add-photo'), onPressed: onAddPhoto, icon: const Icon(Icons.add_a_photo_outlined), label: Text(tr('Add a photo of your tractor'))),
        ),
      SectionCard(
        title: trac.title.isEmpty ? tr('Your tractor') : trac.title,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          LabeledValue(tr('Brand'), trac.brand),
          if (o?.manufacturer != null) LabeledValue(tr('Made by'), o!.manufacturer),
          LabeledValue(tr('Model'), trac.model),
          if (o?.nameNote != null) Padding(padding: const EdgeInsets.only(left: 112, bottom: 4), child: Text(o!.nameNote!, style: t.bodySmall)),
          if (o?.series != null) LabeledValue(tr('Series'), [o!.series!.name, o.series!.hpText].whereType<String>().join(' · ')),
          if (o?.horsepower != null) LabeledValue(tr('Horsepower'), '${o!.horsepower} hp'),
          if (trac.variant != null && trac.variant != 'Standard') LabeledValue(tr('Version'), trac.variant),
          LabeledValue(tr('Drive'), trac.driveType ?? (o?.series == null ? null : 'Not chosen')),
          if (trac.manufacturingYear != null) LabeledValue(tr('Year made'), '${trac.manufacturingYear}'),
          if (trac.purchaseYear != null) LabeledValue(tr('Bought'), '${trac.purchaseYear}'),
          LabeledValue(tr('Engine hours'), trac.engineHours == null ? tr('Not entered') : '${numText(trac.engineHours)} h'),
          if (o != null) LabeledValue(tr('Status'), o.verification == 'VERIFIED' ? tr('Verified') : tr('Not verified')),
          if (o != null && _sourceLine(o.source).isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text(_sourceLine(o.source), style: t.bodySmall)),
          if (onUpdateHours != null) ...[
            const SizedBox(height: TcSpace.sm),
            OutlinedButton.icon(key: const Key('intel-update-hours'), onPressed: onUpdateHours, icon: const Icon(Icons.speed), label: Text(tr('Update running hours'))),
          ],
        ]),
      ),
      if (p.matched) ...[
        const SizedBox(height: TcSpace.md),
        SpecSheetView(spec: p.specs, emptyText: tr('Specifications not yet verified.')),
      ],
    ]);
  }
}

// ----------------------------------------------------------------------------------------------------- fluids

class _Fluids extends StatelessWidget {
  const _Fluids({required this.profile});
  final TractorProfile profile;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final groups = profile.fluids;
    return ListView(key: const Key('intel-fluids'), padding: _pad, children: [
      if (groups.isEmpty)
        EmptyView(icon: Icons.oil_barrel_outlined, title: tr('No oil and coolant figures'), message: tr("Nothing is on file for this tractor yet. Check the tractor's manual."))
      else ...[
        const Banner2(intelIndicativeNotice, tone: Tone.warning, icon: Icons.warning_amber_rounded),
        for (final g in groups) ...[
          const SizedBox(height: TcSpace.md),
          SectionCard(
            title: tr('Oil and coolant'),
            trailing: null,
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              _Trust(verification: g.verification, tier: g.tier),
              const SizedBox(height: 6),
              Text(tr('Listed as: {1}', {'1': modelsLabel(g.modelsText, g.qualifier)}), style: t.bodySmall),
              const SizedBox(height: TcSpace.sm),
              for (final l in g.lines) _FluidRow(line: l),
              if (g.notes != null && g.notes!.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text(g.notes!, style: t.bodySmall)),
              _Warnings(g.warnings),
              if (_sourceLine(g.source).isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text(_sourceLine(g.source), style: t.bodySmall)),
            ]),
          ),
        ],
      ],
    ]);
  }
}

class _FluidRow extends StatelessWidget {
  const _FluidRow({required this.line});
  final FluidLine line;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final bits = [
      if (line.gradeText != null && line.gradeText!.isNotEmpty) line.gradeText!,
      if (line.quantity != null) line.quantity!,
      if (line.interval != null) 'change every ${line.interval}',
    ];
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(line.title, style: t.titleSmall),
        Text(bits.isEmpty ? line.rawText : bits.join(' · '), style: t.bodyMedium),
      ]),
    );
  }
}

// ------------------------------------------------------------------------------------------------------- parts

const _categoryOrder = ['ENGINE_OIL', 'FUEL', 'HYDRAULIC', 'AIR', 'KIT'];

class _Parts extends StatelessWidget {
  const _Parts({required this.profile, this.onAddPart, this.onFindParts});
  final TractorProfile profile;
  final void Function(FilterItem part)? onAddPart;
  final VoidCallback? onFindParts;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final all = [...profile.filters]..sort((a, b) => _categoryOrder.indexOf(a.category).compareTo(_categoryOrder.indexOf(b.category)));
    return ListView(key: const Key('intel-parts'), padding: _pad, children: [
      if (onFindParts != null)
        Padding(
          padding: const EdgeInsets.only(bottom: TcSpace.md),
          child: OutlinedButton.icon(key: const Key('intel-find-parts'), onPressed: onFindParts, icon: const Icon(Icons.search), label: Text(tr('Search all parts'))),
        ),
      if (all.isEmpty)
        EmptyView(icon: Icons.filter_alt_outlined, title: tr('No filters on file'), message: tr('No compatible filters are listed for this tractor. Check the part on the tractor, or search all parts.'))
      else ...[
        Banner2(tr('Part numbers come from the supplied lists. Never assume a part fits: check the number on the old part. Prices are approximate, not a quotation.'), tone: Tone.warning, icon: Icons.warning_amber_rounded),
        for (final f in all) ...[const SizedBox(height: TcSpace.md), PartCard(part: f, onAdd: onAddPart)],
      ],
      if (all.isNotEmpty) Padding(padding: const EdgeInsets.only(top: TcSpace.md), child: Text(tr('{length} entries', {'length': all.length}), style: t.bodySmall)),
    ]);
  }
}

/// One filter or kit: what it is, the part numbers (original maker, other makers, interchange), the approximate price,
/// how sure the fit is, and a warning wherever it needs checking.
class PartCard extends StatelessWidget {
  const PartCard({super.key, required this.part, this.onAdd});
  final FilterItem part;
  final void Function(FilterItem part)? onAdd;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final f = part;
    return Card(
      key: Key('part-${f.entryId}'),
      child: Padding(
        padding: const EdgeInsets.all(TcSpace.lg),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(child: Text(f.typeText == null || f.typeText!.isEmpty ? f.categoryLabel : '${f.categoryLabel} · ${f.typeText}', style: t.titleMedium)),
            if (f.approxPrice != null) Text('≈ ${rupees(f.approxPrice!.toStringAsFixed(2))}', style: t.titleSmall?.copyWith(fontWeight: FontWeight.w800)),
          ]),
          const SizedBox(height: 6),
          _Trust(verification: f.verification, tier: f.tier),
          const SizedBox(height: 6),
          Text(tr('Listed for: {1}', {'1': modelsLabel(f.modelsText, f.qualifier)}), style: t.bodySmall),
          const SizedBox(height: TcSpace.sm),
          _Refs('Original (OEM)', f.oem),
          _Refs('Other makers', f.aftermarket),
          _Refs('Interchange', f.interchange),
          if (f.notes != null && f.notes!.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text(tr('Fitment note: {notes}', {'notes': f.notes}), style: t.bodySmall)),
          if (f.intervalHoursMin != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text(tr('Replace every {1}', {'1': rangeText(f.intervalHoursMin, f.intervalHoursMax, 'hours')}), style: t.bodySmall)),
          if (f.otherModels.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text(tr('Also listed for: {1}', {'1': f.otherModels.join(', ')}), style: t.bodySmall)),
          if (f.unmatchedTokens.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text(tr('Also names (not in our catalogue): {1}', {'1': f.unmatchedTokens.join(', ')}), style: t.bodySmall)),
          _Warnings(f.warnings),
          if (_sourceLine(f.source).isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text(_sourceLine(f.source), style: t.bodySmall)),
          if (onAdd != null && f.sparePartId != null) ...[
            const SizedBox(height: TcSpace.sm),
            Align(alignment: Alignment.centerRight, child: FilledButton.tonalIcon(key: Key('add-part-${f.entryId}'), onPressed: () => onAdd!(f), icon: const Icon(Icons.add_shopping_cart), label: Text(tr('Add to estimate')))),
          ],
        ]),
      ),
    );
  }
}

class _Refs extends StatelessWidget {
  const _Refs(this.title, this.refs);
  final String title;
  final List<PartRef> refs;

  @override
  Widget build(BuildContext context) {
    if (refs.isEmpty) return const SizedBox.shrink();
    final t = Theme.of(context).textTheme;
    // The numbers are drawn as selectable text so they can be copied, but selectable text is not read out by assistive
    // technology (a screen reader heard "Original (OEM)" and then nothing). One spoken label for the whole row fixes that:
    // "Original (OEM): 005557147R91, 6008544B91".
    final spoken = [
      for (final r in refs) [r.text.isEmpty ? '—' : r.text, if (r.priceHint != null) 'about ${rupees(r.priceHint!.toStringAsFixed(2))}'].join(' '),
    ].join(', ');
    return Semantics(
      container: true,
      label: '$title: $spoken',
      excludeSemantics: true,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(width: 112, child: Text(title, style: t.bodySmall)),
          Expanded(
            child: Wrap(spacing: 8, runSpacing: 2, children: [
              for (final r in refs)
                SelectableText(
                  [r.text.isEmpty ? '—' : r.text, if (r.priceHint != null) '(≈ ${rupees(r.priceHint!.toStringAsFixed(2))})'].join(' '),
                  style: t.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
                ),
            ]),
          ),
        ]),
      ),
    );
  }
}

// -------------------------------------------------------------------------------------------------- maintenance

String _statusLabel(String s) => switch (s) {
      'OK' => tr('On track'),
      'DUE' => tr('Due now'),
      'OVERDUE' => tr('Overdue'),
      'NO_HOURS' => tr('Enter running hours'),
      _ => tr('No service recorded'),
    };
Tone _statusTone(String s) => switch (s) {
      'OK' => Tone.success,
      'DUE' => Tone.warning,
      'OVERDUE' => Tone.danger,
      _ => Tone.neutral,
    };

class _Maintenance extends StatelessWidget {
  const _Maintenance({required this.profile, this.onUpdateHours, this.onRecordService});
  final TractorProfile profile;
  final Future<void> Function()? onUpdateHours;
  final Future<void> Function()? onRecordService;

  String _reminderText(ReminderItem r) {
    final every = [rangeText(r.intervalHoursMin, r.intervalHoursMax, 'hours'), if (r.intervalMonths != null) '${r.intervalMonths} months'].whereType<String>().join(' or ');
    final parts = <String>[
      if (every.isNotEmpty) 'Every $every',
      if (r.lastServiceHours != null || r.lastServiceOn != null) 'last done ${[if (r.lastServiceHours != null) 'at ${numText(r.lastServiceHours)} h', if (r.lastServiceOn != null) 'on ${r.lastServiceOn}'].join(' ')}',
      if (r.dueAtHours != null) 'due at ${numText(r.dueAtHours)} h',
      if (r.dueOn != null) 'or by ${r.dueOn}',
    ];
    final left = r.hoursRemaining;
    if (left != null && r.status != 'NO_HISTORY') parts.add(left >= 0 ? tr('{1} h left', {'1': numText(left)}) : tr('{1} h past due', {'1': numText(-left)}));
    return parts.join(' · ');
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final p = profile;
    return ListView(key: const Key('intel-maintenance'), padding: _pad, children: [
      const Banner2(intelIndicativeNotice, tone: Tone.warning, icon: Icons.warning_amber_rounded),
      const SizedBox(height: TcSpace.md),
      SectionCard(
        title: tr('Running hours'),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(p.tractor.engineHours == null ? tr('Not entered yet') : '${numText(p.tractor.engineHours)} hours', key: const Key('intel-hours'), style: t.headlineSmall),
          if (p.tractor.engineHoursUpdatedAt != null) Text(tr('Updated {1}', {'1': dayText(DateTime.tryParse(p.tractor.engineHoursUpdatedAt!)?.toLocal())}), style: t.bodySmall),
          if (onUpdateHours != null) ...[
            const SizedBox(height: TcSpace.sm),
            FilledButton.tonalIcon(key: const Key('intel-update-hours-2'), onPressed: onUpdateHours, icon: const Icon(Icons.speed), label: Text(tr('Update running hours'))),
          ],
        ]),
      ),
      const SizedBox(height: TcSpace.md),
      SectionCard(
        title: tr('Service reminders'),
        child: p.reminders.isEmpty
            ? Text(tr('No service intervals are on file for this tractor.'), style: t.bodyMedium)
            : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                for (final r in p.reminders)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [Expanded(child: Text(r.label, style: t.titleSmall)), StatusChip(_statusLabel(r.status), tone: _statusTone(r.status))]),
                      const SizedBox(height: 2),
                      Text(_reminderText(r), style: t.bodyMedium),
                      if (r.source.isNotEmpty) Text(tr('Interval from: {source}', {'source': r.source}), style: t.bodySmall),
                    ]),
                  ),
                if (!p.inspectionConfigured) Padding(padding: const EdgeInsets.only(top: 6), child: Text(tr('General inspection: no interval has been set yet, so there is no reminder for it.'), style: t.bodySmall)),
              ]),
      ),
      if (p.schedule.any((s) => s.ruleText != null || s.fitmentCheck != null)) ...[
        const SizedBox(height: TcSpace.md),
        SectionCard(
          title: tr('Technical notes and fitment checks'),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            for (final s in p.schedule.where((s) => s.ruleText != null || s.fitmentCheck != null))
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${s.label}${s.interval == null ? '' : ' · ${s.interval}'}', style: t.titleSmall),
                  if (s.ruleText != null) Text(s.ruleText!, style: t.bodyMedium),
                  if (s.fitmentCheck != null) Text(tr('Before fitting: {fitmentCheck}', {'fitmentCheck': s.fitmentCheck}), style: t.bodyMedium),
                  Text(s.verification.label, style: t.bodySmall),
                ]),
              ),
          ]),
        ),
      ],
      const SizedBox(height: TcSpace.md),
      SectionCard(
        title: tr('Service history'),
        trailing: onRecordService == null ? null : IconButton(key: const Key('intel-record-service'), tooltip: tr('Record a replaced part or service'), onPressed: onRecordService, icon: const Icon(Icons.add_circle_outline)),
        child: p.services.isEmpty
            ? Text(tr('No service or replaced parts recorded yet. They appear here after each visit.'), key: const Key('intel-no-history'), style: t.bodyMedium)
            : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                for (final s in p.services)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 6),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(s.description, style: t.titleSmall),
                      Text([s.performedOn, if (s.engineHours != null) '${numText(s.engineHours)} h', if (s.partNumber != null) 'part ${s.partNumber}'].join(' · '), style: t.bodySmall),
                    ]),
                  ),
              ]),
      ),
      if (p.hours.length > 1) ...[
        const SizedBox(height: TcSpace.md),
        SectionCard(
          title: tr('Hours entered'),
          child: Column(children: [
            for (final h in p.hours.take(6)) LabeledValue(dayText(h.at), '${numText(h.hours)} h · ${humanize(h.source)}'),
          ]),
        ),
      ],
    ]);
  }
}

/// Asks for the hours on the meter. Returns null if cancelled. [current] is shown, because the hours can only go up.
Future<double?> askRunningHours(BuildContext context, {double? current}) {
  final c = TextEditingController(text: current == null ? '' : numText(current));
  String? error;
  return showDialog<double>(
    context: context,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setLocal) => AlertDialog(
        title: Text(tr('Running hours')),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(current == null ? tr('Enter the hours on the meter now.') : tr('It was {1} hours. Enter the hours on the meter now. They cannot go down.', {'1': numText(current)})),
          const SizedBox(height: 12),
          TextField(
            key: const Key('hours-input'),
            controller: c,
            autofocus: true,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'^\d{0,6}(\.\d?)?'))],
            decoration: InputDecoration(labelText: tr('Hours'), errorText: error),
          ),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: Text(tr('Cancel'))),
          FilledButton(
            key: const Key('hours-save'),
            onPressed: () {
              final v = double.tryParse(c.text.trim());
              if (v == null) return setLocal(() => error = tr('Enter a number like 1250 or 1250.5.'));
              if (current != null && v < current) return setLocal(() => error = tr('That is lower than the {1} hours already recorded.', {'1': numText(current)}));
              Navigator.pop(ctx, v);
            },
            child: Text(tr('Save')),
          ),
        ],
      ),
    ),
  );
}
