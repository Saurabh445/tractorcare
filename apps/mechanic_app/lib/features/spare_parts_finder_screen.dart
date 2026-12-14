import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

/// The smart spare-parts finder: search by part number, brand, model or any words, narrow by kind of filter, and see
/// for each result the original and other makers' part numbers, the approximate price and how sure the fit is.
///
/// Opened with a [modelId] it starts on the parts listed for that tractor. In [pick] mode the mechanic chooses one and
/// the screen returns it (the estimate builder uses that); otherwise [onAdd] is called for the chosen part.
class SparePartsFinderScreen extends ConsumerStatefulWidget {
  const SparePartsFinderScreen({
    super.key,
    this.modelId,
    this.modelLabel,
    this.pick = false,
    this.onAdd,
  });
  final String? modelId;
  final String? modelLabel;
  final bool pick;
  final void Function(FilterItem part)? onAdd;

  @override
  ConsumerState<SparePartsFinderScreen> createState() =>
      _SparePartsFinderScreenState();
}

const _categories = [
  (null, 'All'),
  ('ENGINE_OIL', 'Engine oil'),
  ('FUEL', 'Fuel'),
  ('HYDRAULIC', 'Hydraulic'),
  ('AIR', 'Air'),
  ('KIT', 'Kits'),
];

class _SparePartsFinderScreenState
    extends ConsumerState<SparePartsFinderScreen> {
  final _q = TextEditingController();
  String? _category;
  late bool _onlyThisTractor = widget.modelId != null;
  final List<FilterItem> _items = [];
  int _total = 0;
  int _page = 0;
  bool _hasMore = false;
  bool _loading = false;
  bool _searched = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  Future<void> _load({bool more = false}) async {
    if (_loading) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final page = more ? _page + 1 : 1;
      final res = await ref
          .read(apiClientProvider)
          .getMap(
            'mechanic/spare-parts',
            query: {
              if (_q.text.trim().isNotEmpty) 'q': _q.text.trim(),
              if (_onlyThisTractor && widget.modelId != null)
                'modelId': widget.modelId,
              'category': ?_category,
              'page': page,
              'pageSize': 20,
            },
          );
      final found = FoundParts.fromJson(res);
      if (!mounted) return;
      setState(() {
        if (!more) _items.clear();
        _items.addAll(found.items);
        _total = found.total;
        _page = found.page;
        _hasMore = found.hasMore;
        _searched = true;
      });
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _choose(FilterItem part) {
    if (widget.pick) {
      Navigator.of(context).pop(part);
    } else {
      widget.onAdd?.call(part);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final canAdd = widget.pick || widget.onAdd != null;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Find spare parts'))),
      body: ListView(
        key: const Key('finder-list'),
        padding: const EdgeInsets.all(TcSpace.lg),
        children: [
          TextField(
            key: const Key('finder-q'),
            controller: _q,
            textInputAction: TextInputAction.search,
            onSubmitted: (_) => _load(),
            decoration: InputDecoration(
              labelText: tr('Part number, brand or model'),
              hintText: tr('OF5025SP, Elofic, 575 DI'),
              suffixIcon: IconButton(
                key: const Key('finder-search'),
                tooltip: tr('Search'),
                onPressed: _load,
                icon: const Icon(Icons.search),
              ),
            ),
          ),
          const SizedBox(height: TcSpace.sm),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final (code, label) in _categories)
                ChoiceChip(
                  key: Key('finder-cat-${code ?? 'ALL'}'),
                  label: Text(tr(label)),
                  selected: _category == code,
                  onSelected: (_) {
                    setState(() => _category = code);
                    _load();
                  },
                ),
            ],
          ),
          if (widget.modelId != null)
            SwitchListTile(
              key: const Key('finder-only-model'),
              contentPadding: EdgeInsets.zero,
              title: Text(
                tr('Only parts listed for {1}', {'1': widget.modelLabel ?? tr('this tractor')}),
              ),
              value: _onlyThisTractor,
              onChanged: (v) {
                setState(() => _onlyThisTractor = v);
                _load();
              },
            ),
          const SizedBox(height: TcSpace.sm),
          Banner2(
            tr('Part numbers come from the supplied lists. Never assume a part fits: check the number on the old part. Prices are approximate, not a quotation.'),
            tone: Tone.warning,
            icon: Icons.warning_amber_rounded,
          ),
          const SizedBox(height: TcSpace.md),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(bottom: TcSpace.md),
              child: Text(
                _error!,
                key: const Key('finder-error'),
                style: const TextStyle(color: TcColors.danger),
              ),
            ),
          if (_loading && _items.isEmpty)
            const Padding(
              padding: EdgeInsets.all(TcSpace.xl),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_searched && _items.isEmpty && _error == null)
            EmptyView(
              icon: Icons.search_off,
              title: tr('No parts found'),
              message:
                  tr('Try fewer words, a part number, or turn off "Only parts listed for this tractor".'),
            )
          else ...[
            if (_items.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text(
                  '$_total ${_total == 1 ? 'result' : 'results'}',
                  key: const Key('finder-count'),
                  style: t.bodySmall,
                ),
              ),
            for (final p in _items) ...[
              PartCard(part: p, onAdd: canAdd ? _choose : null),
              const SizedBox(height: TcSpace.md),
            ],
            if (_hasMore)
              OutlinedButton(
                key: const Key('finder-more'),
                onPressed: _loading ? null : () => _load(more: true),
                child: Text(_loading ? tr('Loading…') : tr('Show more')),
              ),
          ],
          const SizedBox(height: TcSpace.xl),
        ],
      ),
    );
  }
}
