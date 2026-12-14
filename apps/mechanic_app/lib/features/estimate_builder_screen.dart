import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

/// Where the mechanic writes the estimate the customer will be asked to approve: labour, parts and any other charge,
/// each with a quantity and a price. The total shown here is a preview worked out in whole paise; the server prices the
/// estimate, adds tax if the owner has set a rate, and that figure is what the customer sees.
///
/// [onSend] makes the request and returns true when it worked; a failure is reported by the caller as a message, and
/// the mechanic stays here with everything they typed.
class EstimateBuilderScreen extends StatefulWidget {
  const EstimateBuilderScreen({
    super.key,
    required this.onSend,
    required this.extraWork,
    this.partSuggestions = const [],
    this.initialParts = const [],
    this.initialLines = const [],
    this.onFindPart,
  });

  /// Lines to start with, e.g. from the inspection checklist: (type, description), price left for the mechanic.
  final List<(String, String)> initialLines;
  final Future<bool> Function(Map<String, dynamic> body) onSend;

  /// Catalogue parts the mechanic chose before opening the estimate ("Add to estimate" on a compatible part). Each
  /// becomes a part line carrying the catalogue part, with the listed price as a starting point to check.
  final List<FilterItem> initialParts;

  /// Opens the spare-parts finder and returns the part chosen, or null. Null hides the "Find a part" button.
  final Future<FilterItem?> Function()? onFindPart;

  /// True when the booking already has an agreed price and this is for additional work on top of it.
  final bool extraWork;

  /// Names of spare parts known to fit this tractor, offered as one-tap starts for a part line.
  final List<String> partSuggestions;

  @override
  State<EstimateBuilderScreen> createState() => _EstimateBuilderScreenState();
}

class _Line {
  _Line(this.type, {this.sparePartId, this.fromList = false});
  String type;

  /// The catalogue part this line is for (part lines only). It lets the record of what was fitted name the exact part.
  final String? sparePartId;

  /// True when the price was filled in from the supplied list: it is approximate and must be checked.
  final bool fromList;
  final description = TextEditingController();
  final quantity = TextEditingController(text: '1');
  final price = TextEditingController();

  String? get total => timesMoney(price.text.trim(), quantity.text.trim());
  bool get isBlank =>
      description.text.trim().isEmpty && price.text.trim().isEmpty;

  void dispose() {
    description.dispose();
    quantity.dispose();
    price.dispose();
  }
}

const _types = [('LABOUR', 'Labour'), ('PART', 'Part'), ('OTHER', 'Other')];

class _EstimateBuilderScreenState extends State<EstimateBuilderScreen> {
  final List<_Line> _lines = [];
  final _notes = TextEditingController();
  String? _error;
  bool _sending = false;

  @override
  void initState() {
    super.initState();
    for (final part in widget.initialParts) {
      _lines.add(_catalogueLine(part));
    }
    for (final (type, description) in widget.initialLines) {
      _lines.add(_Line(type)..description.text = description);
    }
    // Labour is the usual first line of an estimate; with parts already chosen it follows them.
    _lines.add(_Line('LABOUR'));
  }

  _Line _catalogueLine(FilterItem part) {
    final line = _Line('PART', sparePartId: part.sparePartId, fromList: true);
    line.description.text = part.estimateDescription;
    final price = part.approxPrice;
    if (price != null) line.price.text = price.toStringAsFixed(2);
    return line;
  }

  Future<void> _findPart() async {
    final part = await widget.onFindPart!();
    if (part == null || !mounted) return;
    setState(() {
      // Replace an untouched blank line rather than leave an empty row above the new one.
      final blank = _lines.indexWhere((l) => l.type == 'PART' && l.isBlank);
      if (blank >= 0) _lines.removeAt(blank).dispose();
      _lines.add(_catalogueLine(part));
      _error = null;
    });
  }

  @override
  void dispose() {
    for (final l in _lines) {
      l.dispose();
    }
    _notes.dispose();
    super.dispose();
  }

  String get _total => addMoney([for (final l in _lines) l.total ?? '0.00']);

  void _add(String type, {String? description}) {
    setState(() {
      final line = _Line(type);
      if (description != null) line.description.text = description;
      _lines.add(line);
    });
  }

  /// Checks every line and returns the request body, or sets a message and returns null.
  Map<String, dynamic>? _validated() {
    final items = <Map<String, dynamic>>[];
    for (var i = 0; i < _lines.length; i++) {
      final l = _lines[i];
      if (_lines.length > 1 && l.isBlank) {
        continue; // an empty extra row is just ignored
      }
      final n = i + 1;
      final description = l.description.text.trim();
      final qty = double.tryParse(l.quantity.text.trim());
      if (description.length < 2) return _fail('Line $n: say what it is for.');
      if (qty == null || qty <= 0) {
        return _fail('Line $n: enter a quantity above zero.');
      }
      if (l.total == null) {
        return _fail(
          'Line $n: enter the price of one, for example 450 or 450.50.',
        );
      }
      items.add({
        'type': l.type,
        'description': description,
        'quantity': qty,
        'unitPrice': timesMoney(l.price.text.trim(), '1'),
        // Only a part line can point at a catalogue part (the server refuses anything else).
        if (l.type == 'PART' && l.sparePartId != null)
          'sparePartId': l.sparePartId,
      });
    }
    if (items.isEmpty) return _fail('Add at least one line.');
    if (_total == '0.00') {
      return _fail('The estimate adds up to nothing. Enter a price.');
    }
    setState(() => _error = null);
    return {
      'items': items,
      if (_notes.text.trim().isNotEmpty) 'notes': _notes.text.trim(),
    };
  }

  Map<String, dynamic>? _fail(String message) {
    setState(() => _error = message);
    return null;
  }

  Future<void> _send() async {
    final body = _validated();
    if (body == null) return;
    final sure = await confirmDialog(
      context,
      title: tr('Send this to the customer?'),
      message:
          widget.extraWork ? tr('They will see {total} as extra work and must approve it before you carry on with it. You cannot change it once it is sent.', {'total': rupees(_total)}) : tr('They will see {total} and must approve it before you start the work. You cannot change it once it is sent.', {'total': rupees(_total)}),
      confirmLabel: tr('Send estimate'),
    );
    if (!sure || !mounted) return;
    setState(() => _sending = true);
    final ok = await widget.onSend(body);
    if (!mounted) return;
    setState(() => _sending = false);
    if (ok) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Scaffold(
      appBar: AppBar(
        title: Text(
          widget.extraWork
              ? tr('Extra work estimate')
              : tr('Estimate for the customer'),
        ),
      ),
      body: ListView(
        padding: const EdgeInsets.all(TcSpace.lg),
        children: [
          Banner2(
            widget.extraWork
                ? tr('The customer has already agreed a price for the job. This is only for extra work you found. They approve or decline it separately.')
                : tr('List what the job needs. The customer approves this price before you start. Tax, if any applies, is added for you.'),
            icon: Icons.request_quote_outlined,
          ),
          const SizedBox(height: TcSpace.md),
          for (var i = 0; i < _lines.length; i++) _lineCard(i, t),
          OutlinedButton.icon(
            key: const Key('add-line'),
            onPressed: () => _add('PART'),
            icon: const Icon(Icons.add),
            label: Text(tr('Add another line')),
          ),
          if (widget.onFindPart != null) ...[
            const SizedBox(height: 8),
            OutlinedButton.icon(
              key: const Key('find-part'),
              onPressed: _findPart,
              icon: const Icon(Icons.search),
              label: Text(tr('Find a compatible part')),
            ),
          ],
          if (widget.partSuggestions.isNotEmpty) ...[
            const SizedBox(height: TcSpace.md),
            Text(tr('Parts that fit this tractor'), style: t.titleSmall),
            const SizedBox(height: 6),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final p in widget.partSuggestions.take(8))
                  ActionChip(
                    label: Text(p),
                    onPressed: () => _add('PART', description: p),
                  ),
              ],
            ),
          ],
          const SizedBox(height: TcSpace.lg),
          TextField(
            key: const Key('estimate-notes'),
            controller: _notes,
            maxLines: 2,
            maxLength: 500,
            textCapitalization: TextCapitalization.sentences,
            decoration: InputDecoration(
              labelText: tr('A note for the customer (optional)'),
              hintText: tr('Why this is needed, warranty, how long it takes'),
            ),
          ),
          const SizedBox(height: TcSpace.sm),
          Card(
            color: TcColors.primarySubtle,
            child: Padding(
              padding: const EdgeInsets.all(TcSpace.lg),
              child: Row(
                children: [
                  Expanded(
                    child: Text(tr('Total before any tax'), style: t.titleSmall),
                  ),
                  Text(
                    rupees(_total),
                    key: const Key('estimate-preview-total'),
                    style: t.titleLarge?.copyWith(
                      fontWeight: FontWeight.w800,
                      color: TcColors.onPrimarySubtle,
                    ),
                  ),
                ],
              ),
            ),
          ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(top: TcSpace.md),
              child: Text(
                _error!,
                key: const Key('estimate-error'),
                style: const TextStyle(
                  color: TcColors.danger,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          const SizedBox(height: TcSpace.lg),
          FilledButton.icon(
            key: const Key('send-estimate'),
            onPressed: _sending ? null : _send,
            icon: _sending
                ? const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(strokeWidth: 2.5),
                  )
                : const Icon(Icons.send),
            label: Text(_sending ? tr('Sending…') : tr('Send to customer')),
          ),
          const SizedBox(height: TcSpace.xl),
        ],
      ),
    );
  }

  Widget _lineCard(int i, TextTheme t) {
    final l = _lines[i];
    final total = l.total;
    return Card(
      key: Key('line-$i'),
      margin: const EdgeInsets.only(bottom: TcSpace.md),
      child: Padding(
        padding: const EdgeInsets.all(TcSpace.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Wrap(
                    spacing: 8,
                    children: [
                      for (final (code, label) in _types)
                        ChoiceChip(
                          key: Key('line-$i-type-$code'),
                          label: Text(tr(label)),
                          selected: l.type == code,
                          onSelected: (_) => setState(() {
                            l.type = code;
                            _error = null;
                          }),
                        ),
                    ],
                  ),
                ),
                if (_lines.length > 1)
                  IconButton(
                    key: Key('line-$i-remove'),
                    tooltip: tr('Remove this line'),
                    onPressed: () =>
                        setState(() => _lines.removeAt(i).dispose()),
                    icon: const Icon(
                      Icons.delete_outline,
                      color: TcColors.danger,
                    ),
                  ),
              ],
            ),
            const SizedBox(height: 8),
            TextField(
              key: Key('line-$i-description'),
              controller: l.description,
              textCapitalization: TextCapitalization.sentences,
              onChanged: (_) => setState(
                () => _error = null,
              ), // a message about an old mistake goes as soon as they edit
              decoration: InputDecoration(
                labelText: tr('What is it for?'),
                hintText: l.type == 'LABOUR'
                    ? tr('Clutch overhaul')
                    : l.type == 'PART'
                    ? tr('Clutch plate')
                    : tr('Transport, disposal'),
              ),
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    key: Key('line-$i-qty'),
                    controller: l.quantity,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    inputFormatters: [
                      FilteringTextInputFormatter.allow(
                        RegExp(r'^\d{0,5}(\.\d{0,3})?'),
                      ),
                    ],
                    onChanged: (_) => setState(() => _error = null), // a message about an old mistake goes as soon as they edit
                    decoration: InputDecoration(
                      labelText: l.type == 'LABOUR' ? tr('Hours') : tr('Quantity'),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  flex: 2,
                  child: TextField(
                    key: Key('line-$i-price'),
                    controller: l.price,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    inputFormatters: [
                      FilteringTextInputFormatter.allow(
                        RegExp(r'^\d{0,7}(\.\d{0,2})?'),
                      ),
                    ],
                    onChanged: (_) => setState(() => _error = null), // a message about an old mistake goes as soon as they edit
                    decoration: InputDecoration(
                      labelText: l.type == 'LABOUR'
                          ? tr('Rate per hour (₹)')
                          : tr('Price of one (₹)'),
                    ),
                  ),
                ),
              ],
            ),
            if (l.fromList && l.type == 'PART')
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  tr('From the parts list. The price is approximate: set the real price.'),
                  key: Key('line-$i-from-list'),
                  style: t.bodySmall?.copyWith(color: TcColors.warning),
                ),
              ),
            if (total != null)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Align(
                  alignment: Alignment.centerRight,
                  child: Text(
                    tr('Line: {1}', {'1': rupees(total)}),
                    style: t.bodySmall?.copyWith(fontWeight: FontWeight.w700),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
