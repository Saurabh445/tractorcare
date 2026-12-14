import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

/// The inspection checklist: the mechanic taps OK, Fix or New for each item they look at. Items left untouched are not
/// saved. Items marked Fix or New can become estimate lines in one tap.
///
/// [onSave] sends the checklist and returns true when it worked; the screen then pops with the saved entries.
class InspectionChecklistScreen extends StatefulWidget {
  const InspectionChecklistScreen({super.key, required this.initial, required this.onSave, this.canEstimate = false});
  final List<ChecklistEntry> initial;
  final Future<bool> Function(List<ChecklistEntry> entries) onSave;

  /// Whether an estimate can be sent now (the button then reads "Save and build the estimate").
  final bool canEstimate;

  @override
  State<InspectionChecklistScreen> createState() => _InspectionChecklistScreenState();
}

/// What the screen returns: the saved entries, and whether the mechanic asked to go on to the estimate.
typedef ChecklistResult = ({List<ChecklistEntry> entries, bool buildEstimate});

class _Item {
  _Item(this.name, {this.result, String? note}) : note = TextEditingController(text: note ?? '');
  final String name;
  String? result;
  final TextEditingController note;
}

class _InspectionChecklistScreenState extends State<InspectionChecklistScreen> {
  late final List<_Item> _items;
  final _other = TextEditingController();
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    final saved = {for (final e in widget.initial) e.item: e};
    _items = [
      for (final name in defaultInspectionItems) _Item(name, result: saved[name]?.result, note: saved[name]?.note),
      // Items the mechanic added on an earlier save.
      for (final e in widget.initial) if (!defaultInspectionItems.contains(e.item)) _Item(e.item, result: e.result, note: e.note),
    ];
  }

  @override
  void dispose() {
    for (final i in _items) {
      i.note.dispose();
    }
    _other.dispose();
    super.dispose();
  }

  List<ChecklistEntry> get _entries => [
        for (final i in _items)
          if (i.result != null) ChecklistEntry(item: i.name, result: i.result!, note: i.note.text.trim().isEmpty ? null : i.note.text.trim()),
      ];

  int get _needWork => _entries.where((e) => e.needsWork).length;

  void _addOther() {
    final name = _other.text.trim();
    if (name.length < 2 || _items.any((i) => i.name.toLowerCase() == name.toLowerCase())) return;
    setState(() {
      _items.add(_Item(name, result: 'FIX'));
      _other.clear();
    });
  }

  Future<void> _save({required bool buildEstimate}) async {
    final entries = _entries;
    if (entries.isEmpty) {
      showSnack(context, tr('Tap OK, Fix or New on at least one item.'), error: true);
      return;
    }
    setState(() => _saving = true);
    final ok = await widget.onSave(entries);
    if (!mounted) return;
    setState(() => _saving = false);
    if (ok) Navigator.of(context).pop<ChecklistResult>((entries: entries, buildEstimate: buildEstimate));
  }

  @override
  Widget build(BuildContext context) {
    final th = Theme.of(context).textTheme;
    final n = _needWork;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Inspection'))),
      body: ListView(padding: const EdgeInsets.fromLTRB(TcSpace.lg, TcSpace.md, TcSpace.lg, TcSpace.xl), children: [
        Text(tr('Tap each item you check. The customer sees the result.'), style: th.bodySmall),
        const SizedBox(height: TcSpace.sm),
        for (var k = 0; k < _items.length; k++) _row(_items[k], k),
        const SizedBox(height: TcSpace.md),
        Row(children: [
          Expanded(
            child: TextField(
              key: const Key('checklist-other'),
              controller: _other,
              textCapitalization: TextCapitalization.sentences,
              decoration: InputDecoration(labelText: tr('Another item'), hintText: tr('PTO shaft')),
              onSubmitted: (_) => _addOther(),
            ),
          ),
          const SizedBox(width: TcSpace.sm),
          IconButton.filledTonal(key: const Key('checklist-add'), tooltip: tr('Add'), onPressed: _addOther, icon: const Icon(Icons.add)),
        ]),
      ]),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(TcSpace.lg, TcSpace.sm, TcSpace.lg, TcSpace.md),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            if (widget.canEstimate && n > 0)
              SizedBox(
                width: double.infinity,
                height: 56,
                child: FilledButton.icon(
                  key: const Key('checklist-estimate'),
                  onPressed: _saving ? null : () => _save(buildEstimate: true),
                  icon: const Icon(Icons.request_quote_outlined),
                  label: Text(tr('Save and build the estimate ({1} items)', {'1': n})),
                ),
              ),
            if (widget.canEstimate && n > 0) const SizedBox(height: TcSpace.sm),
            SizedBox(
              width: double.infinity,
              height: 48,
              child: (widget.canEstimate && n > 0)
                  ? OutlinedButton(key: const Key('checklist-save'), onPressed: _saving ? null : () => _save(buildEstimate: false), child: Text(tr('Save checklist')))
                  : FilledButton(key: const Key('checklist-save'), onPressed: _saving ? null : () => _save(buildEstimate: false), child: Text(tr('Save checklist'))),
            ),
          ]),
        ),
      ),
    );
  }

  Widget _row(_Item item, int k) {
    final th = Theme.of(context).textTheme;
    return Container(
      key: Key('checklist-row-$k'),
      padding: const EdgeInsets.symmetric(vertical: 10),
      decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: TcColors.border))),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text(tr(item.name), style: th.bodyLarge?.copyWith(fontWeight: FontWeight.w500))),
          for (final r in const ['OK', 'FIX', 'REPLACE']) ...[
            const SizedBox(width: 6),
            _ResultButton(
              key: Key('checklist-$k-$r'),
              result: r,
              selected: item.result == r,
              onTap: () => setState(() => item.result = item.result == r ? null : r),
            ),
          ],
        ]),
        if (item.result == 'FIX' || item.result == 'REPLACE')
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: TextField(
              key: Key('checklist-$k-note'),
              controller: item.note,
              maxLength: 200,
              textCapitalization: TextCapitalization.sentences,
              decoration: InputDecoration(isDense: true, counterText: '', hintText: tr('What is wrong? (optional)')),
            ),
          ),
      ]),
    );
  }
}

class _ResultButton extends StatelessWidget {
  const _ResultButton({super.key, required this.result, required this.selected, required this.onTap});
  final String result;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final r = checklistResult(result);
    final c = toneColors(r.tone);
    return Semantics(
      button: true,
      selected: selected,
      label: r.label,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(TcRadius.sm + 2),
        child: Container(
          constraints: const BoxConstraints(minWidth: 48, minHeight: 44),
          padding: const EdgeInsets.symmetric(horizontal: 10),
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: selected ? c.bg : Colors.white,
            borderRadius: BorderRadius.circular(TcRadius.sm + 2),
            border: Border.all(color: selected ? c.fg : TcColors.border, width: 1.5),
          ),
          child: ExcludeSemantics(child: Text(r.short, style: TextStyle(fontWeight: FontWeight.w600, fontSize: 13, color: selected ? c.fg : TcColors.textMuted))),
        ),
      ),
    );
  }
}
