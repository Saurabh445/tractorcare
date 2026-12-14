import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/models.dart';
import '../data/providers.dart';
import 'hours_screen.dart';

class TractorsScreen extends ConsumerWidget {
  const TractorsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tractors = ref.watch(tractorsProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('My tractors'))),
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('add-tractor'),
        onPressed: () async {
          // A new tractor opens its profile straight away: that is what the registration builds.
          final id = await context.push<String>('/tractors/add');
          if (id != null && context.mounted) context.push('/tractors/$id');
        },
        icon: const Icon(Icons.add),
        label: Text(tr('Add tractor')),
      ),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(tractorsProvider);
          await ref.read(tractorsProvider.future);
        },
        child: AsyncView<List<Tractor>>(
          value: tractors,
          onRetry: () => ref.invalidate(tractorsProvider),
          builder: (list) => list.isEmpty
              ? ListView(
                  children: [
                    SizedBox(
                      height: 320,
                      child: EmptyView(
                        icon: Icons.agriculture_outlined,
                        title: tr('No tractors yet'),
                        message: tr('Add your tractor so the mechanic knows exactly what to bring.'),
                      ),
                    ),
                  ],
                )
              : ListView.separated(
                  padding: const EdgeInsets.fromLTRB(
                    TcSpace.lg,
                    TcSpace.lg,
                    TcSpace.lg,
                    96,
                  ),
                  itemCount: list.length,
                  separatorBuilder: (_, _) =>
                      const SizedBox(height: TcSpace.md),
                  itemBuilder: (c, i) => EntranceFade(
                    index: i,
                    child: TractorCard(
                      tractor: list[i],
                      onTap: () => context.push('/tractors/${list[i].id}'),
                      trailing: FilledButton.tonal(
                        onPressed: () =>
                            context.push('/book?tractor=${list[i].id}'),
                        child: Text(tr('Request')),
                      ),
                    ),
                  ),
                ),
        ),
      ),
    );
  }
}

/// A tractor as the customer sees it everywhere: picture, name and variant, then the facts that matter.
class TractorCard extends StatelessWidget {
  const TractorCard({
    super.key,
    required this.tractor,
    this.onTap,
    this.trailing,
    this.selected = false,
  });
  final Tractor tractor;
  final VoidCallback? onTap;
  final Widget? trailing;
  final bool selected;

  @override
  Widget build(BuildContext context) {
    final x = tractor;
    final t = Theme.of(context).textTheme;
    final details = [
      if (x.registrationNumber != null) x.registrationNumber!,
      if (x.horsepower != null) '${x.horsepower} hp',
      ?x.ageText,
      if (x.engineHours != null && x.engineHours != '0')
        '${x.engineHours} hours',
    ];
    return Pressable(
      child: Card(
      color: selected ? TcColors.primarySubtle : null,
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(TcSpace.md),
          child: Row(
            children: [
              NetworkPhoto(path: x.photoUrl, width: 72, height: 72),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(x.displayName, style: t.titleMedium),
                    if (x.variantName != null && x.variantName != 'Standard')
                      Text(x.variantName!, style: t.bodyMedium),
                    if (details.isNotEmpty)
                      Text(details.join(' · '), style: t.bodySmall),
                    if (x.photoUrl == null)
                      Text(
                        tr('No photo yet'),
                        style: t.bodySmall?.copyWith(color: TcColors.warning),
                      ),
                  ],
                ),
              ),
              if (selected)
                const Icon(Icons.check_circle, color: TcColors.primary)
              else
                ?trailing,
            ],
          ),
        ),
      ),
    ),
    );
  }
}

/// Stands for "the brand's models that are in no series" in the series step.
const _noSeries = '_none';

class TractorFormScreen extends ConsumerStatefulWidget {
  const TractorFormScreen({super.key, this.tractorId});
  final String? tractorId;

  @override
  ConsumerState<TractorFormScreen> createState() => _TractorFormScreenState();
}

class _TractorFormScreenState extends ConsumerState<TractorFormScreen> {
  final _registration = TextEditingController();
  final _madeYear = TextEditingController();
  final _boughtYear = TextEditingController();
  final _hours = TextEditingController();
  final _place = TextEditingController();
  final _brandOther = TextEditingController();
  final _modelOther = TextEditingController();
  String? _brandId;
  String? _seriesId; // a series id, or _noSeries for the brand's models that belong to none
  String? _modelId;
  String? _variantId;
  String? _driveType;
  bool _other = false;
  LatLng? _position;
  PickedPhoto? _newPhoto;
  String? _savedPhoto;
  bool _busy = false;
  bool _loaded = false;
  String? _error;

  bool get _editing => widget.tractorId != null;

  @override
  void initState() {
    super.initState();
    _boughtYear.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    for (final c in [
      _registration,
      _madeYear,
      _boughtYear,
      _hours,
      _place,
      _brandOther,
      _modelOther,
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  void _load(Tractor t, List<TractorBrand> brands) {
    if (_loaded) return;
    _loaded = true;
    _registration.text = t.registrationNumber ?? '';
    _madeYear.text = t.manufacturingYear?.toString() ?? '';
    _boughtYear.text = t.purchaseYear?.toString() ?? '';
    _hours.text = (t.engineHours == null || t.engineHours == '0')
        ? ''
        : t.engineHours!;
    _place.text = t.locationLabel ?? '';
    _variantId = t.tractorVariantId;
    _driveType = t.driveType;
    _savedPhoto = t.photoUrl;
    if (t.tractorModelId != null) {
      for (final b in brands) {
        final m = b.models.where((m) => m.id == t.tractorModelId).firstOrNull;
        if (m != null) {
          _brandId = b.id;
          _modelId = t.tractorModelId;
          _seriesId = b.series.isEmpty ? null : (m.seriesId ?? _noSeries);
        }
      }
    }
  }

  /// The age shown while typing. The server works out the real one when the tractor is saved.
  String? get _ageHint {
    final y = int.tryParse(_boughtYear.text.trim());
    if (y == null || _boughtYear.text.trim().length != 4) return null;
    final now = DateTime.now().year;
    if (y > now) return 'That year has not happened yet.';
    if (y < 1950) return 'Check the year.';
    final age = now - y;
    return age == 0
        ? tr('Bought this year')
        : (age == 1 ? tr('About 1 year old') : tr('About {age} years old', {'age': age}));
  }

  Future<void> _choosePhoto() async {
    try {
      final p = await pickPhoto(context);
      if (p != null && mounted) setState(() => _newPhoto = p);
    } catch (e) {
      if (mounted) showSnack(context, errorText(e), error: true);
    }
  }

  Future<void> _save() async {
    setState(() {
      _error = null;
      _busy = true;
    });
    String? savedId;
    try {
      if (!_editing && !_other && _modelId == null) {
        throw ApiException(
          message: tr('Choose your tractor brand and model, or tap "My tractor is not listed".'),
        );
      }
      if (_other &&
          (_brandOther.text.trim().length < 2 ||
              _modelOther.text.trim().isEmpty)) {
        throw ApiException(message: tr('Enter the brand and model.'));
      }
      final series = _selectedSeries(ref.read(brandsProvider).value);
      if (!_other && _modelId != null && series != null && series.asksDriveType && _driveType == null) {
        throw ApiException(message: tr('Choose 2WD or 4WD for your tractor.'));
      }
      final bought = _boughtYear.text.trim();
      if (bought.isNotEmpty &&
          (bought.length != 4 || int.tryParse(bought) == null)) {
        throw ApiException(
          message: tr('Enter the year you bought it as four digits, like 2022.'),
        );
      }
      final hours = _hours.text.trim().isEmpty ? null : parseHours(_hours.text);
      if (!_editing && _hours.text.trim().isNotEmpty && hours == null) {
        throw ApiException(
          message: tr('Enter the number on the hour meter, like 1250 or 1250.5.'),
        );
      }
      final body = <String, dynamic>{
        if (!_other && _modelId != null) 'tractorModelId': _modelId,
        if (!_other && _variantId != null) 'tractorVariantId': _variantId,
        if (!_other && _modelId != null && _effectiveDrive(series) != null)
          'driveType': _effectiveDrive(series),
        if (_other) ...{
          'brandOther': _brandOther.text.trim(),
          'modelOther': _modelOther.text.trim(),
        },
        if (_registration.text.trim().isNotEmpty)
          'registrationNumber': _registration.text.trim(),
        if (_madeYear.text.trim().isNotEmpty)
          'manufacturingYear': int.tryParse(_madeYear.text.trim()),
        if (bought.isNotEmpty) 'purchaseYear': int.parse(bought),
        if (!_editing && _hours.text.trim().isNotEmpty)
          'engineHours': hours,
        if (_place.text.trim().isNotEmpty) 'locationLabel': _place.text.trim(),
        if (_position != null) ...{
          'lat': _position!.lat,
          'lng': _position!.lng,
        },
      };
      final api = ref.read(apiClientProvider);
      if (_editing) {
        await api.patch('customer/tractors/${widget.tractorId}', body: body);
        savedId = widget.tractorId;
      } else {
        final created = await api.post('customer/tractors', body: body);
        savedId = (created as Map)['id'] as String;
      }
      String? photoProblem;
      final photo = _newPhoto;
      if (photo != null) {
        try {
          await api.putBytes(
            'customer/tractors/$savedId/photo',
            photo.bytes,
            contentType: photo.contentType,
            fileName: photo.name,
          );
        } catch (e) {
          photoProblem = errorText(e);
        }
      }
      ref.invalidate(tractorsProvider);
      if (!mounted) return;
      showSnack(
        context,
        photoProblem == null
            ? tr('Tractor saved.')
            : tr('Tractor saved, but the photo did not upload: {photoProblem} Open the tractor to try again.', {'photoProblem': photoProblem}),
        error: photoProblem != null,
      );
      context.pop(savedId);
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// The series the customer picked, if the brand has series and a real one was chosen.
  SeriesOption? _selectedSeries(List<TractorBrand>? brands) {
    final id = _seriesId;
    if (id == null || id == _noSeries || brands == null) return null;
    for (final b in brands) {
      if (b.id != _brandId) continue;
      return b.series.where((s) => s.id == id).firstOrNull;
    }
    return null;
  }

  /// What drive type to save: the one chosen, or the only one the series comes in. Never guessed when it has both.
  String? _effectiveDrive(SeriesOption? series) {
    if (_driveType != null) return _driveType;
    if (series == null || series.asksDriveType) return null;
    if (series.offers2wd) return '2WD';
    if (series.offers4wd) return '4WD';
    return null;
  }

  Future<void> _remove() async {
    final sure = await confirmDialog(
      context,
      title: tr('Remove this tractor?'),
      message: tr('Past bookings stay in your history. You cannot remove a tractor that has an open booking.'),
      confirmLabel: tr('Remove'),
      danger: true,
    );
    if (!sure || !mounted) return;
    final ok = await runAction(
      context,
      () => ref
          .read(apiClientProvider)
          .delete('customer/tractors/${widget.tractorId}'),
      success: tr('Tractor removed.'),
    );
    if (ok && mounted) {
      ref.invalidate(tractorsProvider);
      context.pop();
    }
  }

  Widget _modelCard(TractorModelOption m) {
    final selected = m.id == _modelId;
    final t = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: TcSpace.sm),
      child: Card(
        margin: EdgeInsets.zero,
        color: selected ? TcColors.primarySubtle : null,
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          key: Key('model-${m.name}'),
          onTap: () => setState(() {
            _modelId = m.id;
            _variantId = null;
          }),
          child: Padding(
            padding: const EdgeInsets.all(TcSpace.sm),
            child: Row(
              children: [
                NetworkPhoto(path: m.imageUrl, width: 88, height: 64),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(m.name, style: t.titleMedium),
                      if (m.horsepower != null)
                        Text(tr('{horsepower} hp', {'horsepower': m.horsepower}), style: t.bodySmall),
                      if (m.nameNote != null)
                        Text(m.nameNote!, style: t.bodySmall),
                    ],
                  ),
                ),
                if (selected)
                  const Icon(Icons.check_circle, color: TcColors.primary),
                const SizedBox(width: 6),
              ],
            ),
          ),
        ),
      ),
    );
  }

  /// Only asked where the series comes in both: the profile and the parts depend on it.
  Widget _drivePicker() {
    final t = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: TcSpace.md),
        Text(tr('2WD or 4WD?'), style: t.titleSmall),
        const SizedBox(height: 4),
        Text(
          tr('This model comes in both. The mechanic needs to know which yours is.'),
          style: t.bodySmall,
        ),
        const SizedBox(height: TcSpace.sm),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final d in const ['2WD', '4WD'])
              ChoiceChip(
                key: Key('drive-$d'),
                label: Text(d, style: const TextStyle(fontSize: 15)),
                selected: _driveType == d,
                onSelected: (_) => setState(() => _driveType = d),
                materialTapTargetSize: MaterialTapTargetSize.padded,
              ),
          ],
        ),
      ],
    );
  }

  Widget _variantPicker(String modelId) {
    final detail = ref.watch(modelDetailProvider(modelId));
    final t = Theme.of(context).textTheme;
    return detail.when(
      loading: () => const Padding(
        padding: EdgeInsets.symmetric(vertical: 12),
        child: LinearProgressIndicator(),
      ),
      error: (e, _) => Text(
        tr('Could not load the versions of this model. {1}', {'1': errorText(e)}),
        style: t.bodySmall,
      ),
      data: (d) {
        // A model with one version needs no question: the server picks it.
        if (d.variants.length < 2) return const SizedBox.shrink();
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const SizedBox(height: TcSpace.md),
            Text(tr('Which version?'), style: t.titleSmall),
            const SizedBox(height: 4),
            Text(
              tr('This tells the mechanic the exact engine, gearbox and parts.'),
              style: t.bodySmall,
            ),
            const SizedBox(height: TcSpace.sm),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final v in d.variants)
                  ChoiceChip(
                    key: Key('variant-${v.name}'),
                    label: Text(
                      v.detail.isEmpty ? v.name : '${v.name} · ${v.detail}',
                      style: const TextStyle(fontSize: 15),
                    ),
                    selected: _variantId == v.id,
                    onSelected: (_) => setState(() => _variantId = v.id),
                    materialTapTargetSize: MaterialTapTargetSize.padded,
                  ),
              ],
            ),
          ],
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final brands = ref.watch(brandsProvider);
    final tractors = _editing ? ref.watch(tractorsProvider) : null;
    final t = Theme.of(context).textTheme;

    return Scaffold(
      appBar: AppBar(
        title: Text(_editing ? tr('Edit tractor') : tr('Add tractor')),
        actions: [
          if (_editing)
            IconButton(
              tooltip: tr('Remove tractor'),
              onPressed: _remove,
              icon: const Icon(Icons.delete_outline),
            ),
        ],
      ),
      body: AsyncView<List<TractorBrand>>(
        value: brands,
        onRetry: () => ref.invalidate(brandsProvider),
        builder: (brandList) {
          if (_editing) {
            final found = tractors?.value
                ?.where((x) => x.id == widget.tractorId)
                .firstOrNull;
            if (found == null) {
              return tractors!.isLoading
                  ? const LoadingView()
                  : EmptyView(
                      icon: Icons.agriculture_outlined,
                      title: tr('Tractor not found'),
                    );
            }
            _load(found, brandList);
          }
          final brand = brandList.where((b) => b.id == _brandId).firstOrNull;
          // Only series that have models are worth showing; models in no series get an "Other models" choice.
          final seriesWithModels = [
            for (final s in brand?.series ?? const <SeriesOption>[])
              if (brand!.models.any((m) => m.seriesId == s.id)) s,
          ];
          final hasLoose = brand?.models.any((m) => m.seriesId == null) ?? false;
          final showSeries = seriesWithModels.isNotEmpty;
          final models = [
            for (final m in brand?.models ?? const <TractorModelOption>[])
              if (!showSeries ||
                  (_seriesId == _noSeries
                      ? m.seriesId == null
                      : m.seriesId == _seriesId))
                m,
          ];
          final series = _selectedSeries(brandList);
          var step = 1;
          final age = _ageHint;
          final photoPath = _newPhoto == null ? _savedPhoto : null;
          return ListView(
            padding: const EdgeInsets.all(TcSpace.lg),
            children: [
              if (!_other) ...[
                Text(tr('{1}. Brand', {'1': step++}), style: t.titleMedium),
                const SizedBox(height: TcSpace.sm),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final b in brandList)
                      ChoiceChip(
                        key: Key('brand-${b.name}'),
                        label: Text(
                          b.name,
                          style: const TextStyle(fontSize: 15),
                        ),
                        selected: _brandId == b.id,
                        onSelected: (_) => setState(() {
                          _brandId = b.id;
                          _seriesId = null;
                          _modelId = null;
                          _variantId = null;
                          _driveType = null;
                        }),
                        materialTapTargetSize: MaterialTapTargetSize.padded,
                      ),
                  ],
                ),
                if (showSeries) ...[
                  const SizedBox(height: TcSpace.xl),
                  Text(tr('{1}. Series', {'1': step++}), style: t.titleMedium),
                  const SizedBox(height: TcSpace.sm),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      for (final s in seriesWithModels)
                        ChoiceChip(
                          key: Key('series-${s.name}'),
                          label: Text(
                            s.hpText == null ? s.name : '${s.name} · ${s.hpText}',
                            style: const TextStyle(fontSize: 15),
                          ),
                          selected: _seriesId == s.id,
                          onSelected: (_) => setState(() {
                            _seriesId = s.id;
                            _modelId = null;
                            _variantId = null;
                            _driveType = null;
                          }),
                          materialTapTargetSize: MaterialTapTargetSize.padded,
                        ),
                      if (hasLoose)
                        ChoiceChip(
                          key: const Key('series-other'),
                          label: Text(
                            tr('Other models'),
                            style: TextStyle(fontSize: 15),
                          ),
                          selected: _seriesId == _noSeries,
                          onSelected: (_) => setState(() {
                            _seriesId = _noSeries;
                            _modelId = null;
                            _variantId = null;
                            _driveType = null;
                          }),
                          materialTapTargetSize: MaterialTapTargetSize.padded,
                        ),
                    ],
                  ),
                ],
                const SizedBox(height: TcSpace.xl),
                Text(tr('{1}. Model', {'1': step++}), style: t.titleMedium),
                const SizedBox(height: TcSpace.sm),
                if (_brandId == null)
                  Text(tr('Choose a brand first.'), style: t.bodySmall)
                else if (showSeries && _seriesId == null)
                  Text(tr('Choose a series first.'), style: t.bodySmall)
                else if (models.isEmpty)
                  Text(
                    tr('No models are listed for this brand yet. Tap "My tractor is not listed".'),
                    style: t.bodySmall,
                  )
                else ...[
                  for (final m in models) _modelCard(m),
                ],
                if (_modelId != null) _variantPicker(_modelId!),
                if (_modelId != null && series != null && series.asksDriveType)
                  _drivePicker(),
              ] else ...[
                TextField(
                  controller: _brandOther,
                  textCapitalization: TextCapitalization.words,
                  decoration: InputDecoration(labelText: tr('Brand')),
                ),
                const SizedBox(height: TcSpace.md),
                TextField(
                  controller: _modelOther,
                  textCapitalization: TextCapitalization.words,
                  decoration: InputDecoration(labelText: tr('Model')),
                ),
              ],
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton(
                  onPressed: () => setState(() => _other = !_other),
                  child: Text(
                    _other
                        ? tr('Choose from the list')
                        : tr('My tractor is not listed'),
                  ),
                ),
              ),
              if (_other)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Text(
                    tr('Tractors that are not listed have no saved specification, so our team may need to confirm details with you.'),
                    style: t.bodySmall,
                  ),
                ),
              const SizedBox(height: TcSpace.lg),
              Text(tr('{1}. About your tractor', {'1': step++}), style: t.titleMedium),
              const SizedBox(height: TcSpace.sm),
              TextField(
                key: const Key('bought-year'),
                controller: _boughtYear,
                keyboardType: TextInputType.number,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                maxLength: 4,
                decoration: InputDecoration(
                  labelText: tr('Year you bought it'),
                  hintText: '2022',
                  counterText: '',
                  helperText: age ?? tr('We work out how old it is from this.'),
                ),
              ),
              const SizedBox(height: TcSpace.md),
              TextField(
                controller: _madeYear,
                keyboardType: TextInputType.number,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                maxLength: 4,
                decoration: InputDecoration(
                  labelText: tr('Year made (optional)'),
                  counterText: '',
                ),
              ),
              const SizedBox(height: TcSpace.md),
              // The hour-meter reading. On a new tractor it starts the reading history; afterwards it changes only through
              // "Update tractor hours", which checks it and keeps every earlier reading.
              if (!_editing)
                TextField(
                  key: const Key('tractor-hours'),
                  controller: _hours,
                  keyboardType: const TextInputType.numberWithOptions(
                    decimal: true,
                  ),
                  inputFormatters: [
                    FilteringTextInputFormatter.allow(RegExp(r'[0-9.]')),
                  ],
                  decoration: InputDecoration(
                    labelText: tr('Current Engine Hours (Hours)'),
                    hintText: '1250',
                    suffixText: 'h',
                    helperText: tr(
                      'The number on the tractor\'s hour meter, not how long you have owned or driven it.',
                    ),
                    helperMaxLines: 3,
                  ),
                )
              else
                Card(
                  margin: EdgeInsets.zero,
                  child: ListTile(
                    key: const Key('tractor-hours-update'),
                    leading: const Icon(Icons.speed, color: TcColors.primary),
                    title: Text(tr('Engine hours')),
                    subtitle: Text(
                      _hours.text.isEmpty
                          ? tr('No reading yet')
                          : '${_hours.text} h',
                    ),
                    trailing: TextButton(
                      onPressed: () => context.push(
                        '/hours?tractor=${widget.tractorId}',
                      ),
                      child: Text(tr('Update')),
                    ),
                  ),
                ),
              const SizedBox(height: TcSpace.md),
              TextField(
                controller: _registration,
                textCapitalization: TextCapitalization.characters,
                decoration: InputDecoration(
                  labelText: tr('Registration number (optional)'),
                  hintText: tr('RJ14 AB 1234'),
                ),
              ),
              const SizedBox(height: TcSpace.xl),
              Text(tr('{1}. Photos of your tractor', {'1': step++}), style: t.titleMedium),
              const SizedBox(height: 4),
              Text(
                tr("Real photos of your own tractor help our team and the mechanic see what they are coming to. You can add more later from the tractor's profile."),
                style: t.bodySmall,
              ),
              const SizedBox(height: TcSpace.sm),
              if (_newPhoto != null)
                ClipRRect(
                  borderRadius: BorderRadius.circular(TcRadius.md),
                  child: Image.memory(
                    _newPhoto!.bytes,
                    height: 200,
                    width: double.infinity,
                    fit: BoxFit.cover,
                  ),
                )
              else
                NetworkPhoto(path: photoPath, height: 200),
              const SizedBox(height: TcSpace.sm),
              OutlinedButton.icon(
                key: const Key('tractor-photo'),
                onPressed: _busy ? null : _choosePhoto,
                icon: const Icon(Icons.add_a_photo_outlined),
                label: Text(
                  _newPhoto != null || _savedPhoto != null
                      ? tr('Change photo')
                      : tr('Add a photo'),
                ),
              ),
              const SizedBox(height: TcSpace.xl),
              Text(tr('{1}. Where it is kept', {'1': step++}), style: t.titleMedium),
              const SizedBox(height: TcSpace.sm),
              TextField(
                controller: _place,
                textCapitalization: TextCapitalization.sentences,
                decoration: InputDecoration(
                  labelText: tr('Place'),
                  hintText: tr('Home farm, Sikar'),
                ),
              ),
              const SizedBox(height: TcSpace.sm),
              OutlinedButton.icon(
                onPressed: () async {
                  try {
                    final p = await currentLocation();
                    if (mounted) setState(() => _position = p);
                  } catch (e) {
                    if (context.mounted) {
                      showSnack(context, errorText(e), error: true);
                    }
                  }
                },
                icon: Icon(
                  _position != null ? Icons.check_circle : Icons.my_location,
                ),
                label: Text(
                  _position != null
                      ? tr('Location saved')
                      : tr('Use my current location as its place'),
                ),
              ),
              if (_error != null) ...[
                const SizedBox(height: TcSpace.md),
                Text(
                  _error!,
                  key: const Key('tractor-error'),
                  style: const TextStyle(color: TcColors.danger, fontSize: 15),
                ),
              ],
              const SizedBox(height: TcSpace.lg),
              FilledButton(
                key: const Key('save-tractor'),
                onPressed: _busy ? null : _save,
                child: _busy
                    ? const SizedBox(
                        width: 22,
                        height: 22,
                        child: CircularProgressIndicator(
                          strokeWidth: 2.5,
                          color: Colors.white,
                        ),
                      )
                    : Text(tr('Save tractor')),
              ),
              const SizedBox(height: TcSpace.xl),
            ],
          );
        },
      ),
    );
  }
}
