import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:latlong2/latlong.dart' as ll;
import 'package:material_ui/material_ui.dart';

import '../api/api_exception.dart';
import '../auth/session.dart';
import '../device.dart';
import '../i18n/i18n.dart';
import '../theme/theme.dart';
import '../tokens/tractorcare_tokens.dart';
import '../ui/widgets.dart';
import 'places.dart';

IconData placeIcon(PlaceLabel? l, {bool gps = false}) {
  if (gps) return Icons.near_me;
  return switch (l) {
    PlaceLabel.home => Icons.home_rounded,
    PlaceLabel.farm => Icons.agriculture_rounded,
    PlaceLabel.work => Icons.handyman_rounded,
    _ => Icons.location_on_rounded,
  };
}

/// The compact location header at the top of Home, in the style of a food-delivery app: a red pin, the place's
/// name in bold with a small arrow, and the address underneath on one line. Tapping it opens the location sheet.
/// It starts the location detection the first time it is shown.
class LocationBar extends ConsumerStatefulWidget {
  const LocationBar({super.key});

  @override
  ConsumerState<LocationBar> createState() => _LocationBarState();
}

class _LocationBarState extends ConsumerState<LocationBar> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() {
      if (mounted) ref.read(locationProvider.notifier).start();
    });
  }

  @override
  Widget build(BuildContext context) {
    final s = ref.watch(locationProvider);
    final mechanic = ref.watch(appRoleProvider) == AppRole.mechanic;
    final shown = s.shown;
    final String title;
    final String subtitle;
    if (shown != null) {
      title = shown.fromGps ? tr('Current location') : shown.title;
      subtitle = shown.fromGps ? '${shown.title}, ${shown.subtitle}' : shown.subtitle;
    } else if (s.detecting || !s.started) {
      title = tr('Finding your location…');
      subtitle = tr('Using your phone\'s GPS');
    } else {
      title = mechanic ? tr('Set your working area') : tr('Set your location');
      subtitle = s.problem ?? tr('Tap to choose a place');
    }
    final t = Theme.of(context).textTheme;
    return Semantics(
      button: true,
      label: tr('Location: {title}. Change location', {'title': title}),
      child: InkWell(
        key: const Key('location-bar'),
        borderRadius: BorderRadius.circular(TcRadius.md),
        onTap: () => showLocationSheet(context),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Row(
            children: [
              Container(
                width: 34,
                height: 34,
                decoration: BoxDecoration(color: TcColors.brandSubtle, borderRadius: BorderRadius.circular(TcRadius.lg)),
                child: s.detecting && shown == null
                    ? const Padding(padding: EdgeInsets.all(9), child: CircularProgressIndicator(strokeWidth: 2, color: TcColors.brand))
                    : Icon(placeIcon(shown?.label, gps: shown?.fromGps ?? false), color: TcColors.brand, size: 20),
              ),
              const SizedBox(width: 10),
              Flexible(
                child: AnimatedSwitcher(
                  duration: const Duration(milliseconds: 260),
                  transitionBuilder: (child, a) => FadeTransition(
                    opacity: a,
                    child: SlideTransition(position: Tween(begin: const Offset(0, 0.25), end: Offset.zero).animate(a), child: child),
                  ),
                  child: Column(
                    key: ValueKey('$title|$subtitle'),
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Flexible(
                            child: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.titleMedium?.copyWith(fontWeight: FontWeight.w800, fontSize: 16.5, height: 1.15)),
                          ),
                          const Icon(Icons.keyboard_arrow_down_rounded, size: 22, color: TcColors.text),
                        ],
                      ),
                      Text(subtitle, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.bodySmall?.copyWith(fontSize: 12.5, color: TcColors.textMuted, height: 1.2)),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Mechanics: a small card under the bar when the phone is far from the working area. Nothing otherwise.
class LocationSuggestion extends ConsumerWidget {
  const LocationSuggestion({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final nearby = ref.watch(locationProvider.select((s) => s.nearby));
    return AnimatedSize(
      duration: const Duration(milliseconds: 220),
      child: nearby == null
          ? const SizedBox(width: double.infinity)
          : Padding(
              padding: const EdgeInsets.only(top: TcSpace.md),
              child: Container(
                key: const Key('location-suggestion'),
                padding: const EdgeInsets.fromLTRB(TcSpace.md, TcSpace.sm, TcSpace.xs, TcSpace.sm),
                decoration: BoxDecoration(color: TcColors.accentSubtle, borderRadius: BorderRadius.circular(TcRadius.md)),
                child: Row(
                  children: [
                    const Icon(Icons.near_me_outlined, color: TcColors.accentText, size: 20),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(tr('You are near {place}. Get jobs around here?', {'place': nearby.title}), style: const TextStyle(fontSize: 13.5, color: TcColors.text)),
                    ),
                    TextButton(
                      key: const Key('location-suggestion-apply'),
                      onPressed: () => runAction(context, () => ref.read(locationProvider.notifier).usePlace(nearby, fromGps: true), success: tr('Working area moved to {place}.', {'place': nearby.title})),
                      child: Text(tr('Work here')),
                    ),
                    IconButton(
                      tooltip: tr('Not now'),
                      visualDensity: VisualDensity.compact,
                      onPressed: () => ref.read(locationProvider.notifier).dismissNearby(),
                      icon: const Icon(Icons.close, size: 18),
                    ),
                  ],
                ),
              ),
            ),
    );
  }
}

/// The sheet behind the location bar: search, current location, pick on the map, and the saved places.
Future<void> showLocationSheet(BuildContext context) {
  return showModalBottomSheet<void>(
    context: context,
    // Above the bottom navigation bar, like every other full-screen choice.
    useRootNavigator: true,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: true,
    backgroundColor: TcColors.background,
    builder: (_) => const FractionallySizedBox(heightFactor: 0.92, child: LocationSheet()),
  );
}

class LocationSheet extends ConsumerStatefulWidget {
  const LocationSheet({super.key});

  @override
  ConsumerState<LocationSheet> createState() => _LocationSheetState();
}

class _LocationSheetState extends ConsumerState<LocationSheet> {
  final _search = TextEditingController();
  Timer? _debounce;
  List<GeoPlace>? _results;
  bool _searching = false;
  String? _searchError;
  bool _locating = false;

  bool get _mechanic => ref.read(appRoleProvider) == AppRole.mechanic;

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  void _onType(String q) {
    _debounce?.cancel();
    if (q.trim().length < 3) {
      setState(() {
        _results = null;
        _searchError = null;
        _searching = false;
      });
      return;
    }
    setState(() => _searching = true);
    _debounce = Timer(const Duration(milliseconds: 450), () async {
      try {
        final found = await searchPlaces(ref.read(apiClientProvider), q.trim());
        if (!mounted || _search.text.trim() != q.trim()) return;
        setState(() {
          _results = found;
          _searchError = null;
        });
      } catch (e) {
        if (mounted) setState(() => _searchError = errorText(e));
      } finally {
        if (mounted) setState(() => _searching = false);
      }
    });
  }

  void _done(String message) {
    if (!mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    Navigator.of(context).pop();
    messenger.showSnackBar(SnackBar(content: Text(message, style: const TextStyle(fontSize: 15)), duration: const Duration(seconds: 3)));
  }

  Future<void> _useCurrent() async {
    setState(() => _locating = true);
    try {
      if (_mechanic) {
        await ref.read(locationProvider.notifier).detect(apply: true);
        _done(tr('Working area moved to where you are now.'));
      } else {
        await ref.read(locationProvider.notifier).detect(apply: true);
        final shown = ref.read(locationProvider).shown;
        _done(tr('Location set to {place}.', {'place': shown?.title ?? tr('your current location')}));
      }
    } catch (e) {
      if (mounted) showSnack(context, errorText(e), error: true);
    } finally {
      if (mounted) setState(() => _locating = false);
    }
  }

  Future<void> _pickOnMap({GeoPlace? start}) async {
    final shown = ref.read(locationProvider).shown;
    final picked = await Navigator.of(context).push<GeoPlace>(MaterialPageRoute(
      builder: (_) => MapPickerScreen(initialLat: start?.lat ?? shown?.lat, initialLng: start?.lng ?? shown?.lng, initialPlace: start),
    ));
    if (picked == null || !mounted) return;
    await _confirmPlace(picked);
  }

  /// After a place is found: save it with a label, or just use it.
  Future<void> _confirmPlace(GeoPlace place) async {
    final result = await Navigator.of(context).push<PlaceFormResult>(MaterialPageRoute(builder: (_) => PlaceFormScreen(place: place, allowUseWithoutSaving: true)));
    if (result == null || !mounted) return;
    _done(result.saved != null ? tr('Saved {place} and set it as your location.', {'place': result.saved!.title}) : tr('Location set to {place}.', {'place': place.title}));
  }

  Future<void> _useSaved(SavedPlace p) async {
    try {
      await ref.read(locationProvider.notifier).useSaved(p);
      _done(_mechanic ? tr('Working area moved to {place}.', {'place': p.title}) : tr('Location set to {place}.', {'place': p.title}));
    } catch (e) {
      if (mounted) showSnack(context, errorText(e), error: true);
    }
  }

  Future<void> _edit(SavedPlace p) async {
    await Navigator.of(context).push<PlaceFormResult>(MaterialPageRoute(builder: (_) => PlaceFormScreen(existing: p)));
  }

  Future<void> _delete(SavedPlace p) async {
    final sure = await confirmDialog(context, title: tr('Remove {place}?', {'place': p.title}), message: p.subtitle, confirmLabel: tr('Remove'), cancelLabel: tr('Go back'), danger: true);
    if (!sure || !mounted) return;
    await runAction(context, () => ref.read(locationProvider.notifier).remove(p), success: tr('{place} removed.', {'place': p.title}));
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final saved = ref.watch(savedPlacesProvider);
    final shown = ref.watch(locationProvider.select((s) => s.shown));
    final problem = ref.watch(locationProvider.select((s) => s.problem));
    final searching = _search.text.trim().length >= 3;
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(TcSpace.lg, 0, TcSpace.lg, TcSpace.xl),
        children: [
          Text(_mechanic ? tr('Where do you work?') : tr('Choose a location'), style: t.titleLarge),
          const SizedBox(height: 4),
          Text(
            _mechanic ? tr('Job offers come from around this place.') : tr('Mechanics come to this place. Bookings start from it.'),
            style: t.bodySmall,
          ),
          const SizedBox(height: TcSpace.lg),
          TextField(
            key: const Key('location-search'),
            controller: _search,
            onChanged: _onType,
            textInputAction: TextInputAction.search,
            decoration: InputDecoration(
              hintText: tr('Search village, town or pincode'),
              prefixIcon: const Icon(Icons.search),
              suffixIcon: _search.text.isEmpty
                  ? null
                  : IconButton(
                      tooltip: tr('Clear'),
                      icon: const Icon(Icons.close),
                      onPressed: () {
                        _search.clear();
                        _onType('');
                      },
                    ),
            ),
          ),
          const SizedBox(height: TcSpace.md),
          if (searching) ...[
            if (_searching) const LinearProgressIndicator(minHeight: 2),
            if (_searchError != null) Padding(padding: const EdgeInsets.symmetric(vertical: TcSpace.md), child: Text(_searchError!, style: const TextStyle(color: TcColors.danger))),
            if (_results != null && _results!.isEmpty && !_searching)
              Padding(padding: const EdgeInsets.symmetric(vertical: TcSpace.lg), child: Text(tr('No places found. Try the village or pincode, or pick it on the map.'), style: t.bodyMedium)),
            for (final r in _results ?? const <GeoPlace>[])
              _SheetCard(
                child: ListTile(
                  leading: const Icon(Icons.location_on_outlined, color: TcColors.textMuted),
                  title: Text(r.title, style: const TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: Text(r.subtitle, maxLines: 2, overflow: TextOverflow.ellipsis),
                  onTap: () => _pickOnMap(start: r),
                ),
              ),
            const SizedBox(height: TcSpace.md),
          ],
          _SheetCard(
            child: Column(
              children: [
                ListTile(
                  key: const Key('location-use-current'),
                  leading: _locating
                      ? const SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2, color: TcColors.brand))
                      : const Icon(Icons.my_location, color: TcColors.brand),
                  title: Text(tr('Use my current location'), style: const TextStyle(color: TcColors.brand, fontWeight: FontWeight.w700)),
                  subtitle: Text(problem ?? tr('Using GPS')),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: _locating ? null : _useCurrent,
                ),
                const Divider(height: 1, indent: 56),
                ListTile(
                  key: const Key('location-pick-map'),
                  leading: const Icon(Icons.map_outlined, color: TcColors.primary),
                  title: Text(tr('Pick on the map'), style: const TextStyle(fontWeight: FontWeight.w600)),
                  subtitle: Text(tr('Move the map to put the pin on the exact spot')),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => _pickOnMap(),
                ),
              ],
            ),
          ),
          const SizedBox(height: TcSpace.xl),
          Row(
            children: [
              Expanded(child: Text(tr('Saved places'), style: t.titleMedium)),
              TextButton.icon(
                key: const Key('location-add-place'),
                onPressed: () => _pickOnMap(),
                icon: const Icon(Icons.add, size: 20),
                label: Text(tr('Add place')),
              ),
            ],
          ),
          const SizedBox(height: TcSpace.sm),
          saved.when(
            loading: () => const Padding(padding: EdgeInsets.all(TcSpace.lg), child: Center(child: CircularProgressIndicator())),
            error: (e, _) => ErrorView(error: e, onRetry: () => ref.invalidate(savedPlacesProvider)),
            data: (list) => list.isEmpty
                ? _SheetCard(
                    child: Padding(
                      padding: const EdgeInsets.all(TcSpace.lg),
                      child: Row(
                        children: [
                          const Icon(Icons.bookmark_add_outlined, color: TcColors.textMuted),
                          const SizedBox(width: TcSpace.md),
                          Expanded(child: Text(tr('Save Home, Farm and other places to switch between them with one tap.'), style: t.bodyMedium)),
                        ],
                      ),
                    ),
                  )
                : Column(
                    children: [
                      for (final (i, p) in list.indexed)
                        _SavedPlaceTile(
                          key: Key('saved-place-$i'),
                          place: p,
                          current: shown?.savedId == p.id,
                          onTap: () => _useSaved(p),
                          onEdit: () => _edit(p),
                          onDelete: () => _delete(p),
                        ),
                    ],
                  ),
          ),
          if (_mechanic && shown?.radiusKm != null) ...[
            const SizedBox(height: TcSpace.md),
            Text(tr('You get job offers within {km} km of the chosen place. Change the distance in Profile.', {'km': shown!.radiusKm!.round()}), style: t.bodySmall),
          ],
        ],
      ),
    );
  }
}

class _SheetCard extends StatelessWidget {
  const _SheetCard({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(bottom: TcSpace.sm),
        decoration: BoxDecoration(color: TcColors.surface, borderRadius: BorderRadius.circular(TcRadius.lg), border: Border.all(color: TcColors.border)),
        clipBehavior: Clip.antiAlias,
        child: Material(type: MaterialType.transparency, child: child),
      );
}

class _SavedPlaceTile extends StatelessWidget {
  const _SavedPlaceTile({super.key, required this.place, required this.current, required this.onTap, required this.onEdit, required this.onDelete});
  final SavedPlace place;
  final bool current;
  final VoidCallback onTap;
  final VoidCallback onEdit;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    return AnimatedContainer(
      duration: const Duration(milliseconds: 200),
      margin: const EdgeInsets.only(bottom: TcSpace.sm),
      decoration: BoxDecoration(
        color: TcColors.surface,
        borderRadius: BorderRadius.circular(TcRadius.lg),
        border: Border.all(color: current ? TcColors.primary : TcColors.border, width: current ? 1.5 : 1),
      ),
      clipBehavior: Clip.antiAlias,
      child: Material(
        type: MaterialType.transparency,
        child: ListTile(
          onTap: onTap,
          leading: CircleAvatar(
            backgroundColor: current ? TcColors.primarySubtle : TcColors.background,
            child: Icon(placeIcon(place.label), color: current ? TcColors.primary : TcColors.textMuted, size: 22),
          ),
          title: Row(
            children: [
              Flexible(child: Text(place.title, style: const TextStyle(fontWeight: FontWeight.w700))),
              if (current) ...[
                const SizedBox(width: 6),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                  decoration: BoxDecoration(color: TcColors.primarySubtle, borderRadius: BorderRadius.circular(TcRadius.sm)),
                  child: Text(tr('In use'), style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: TcColors.primary)),
                ),
              ],
            ],
          ),
          subtitle: Text(place.subtitle, maxLines: 2, overflow: TextOverflow.ellipsis),
          trailing: PopupMenuButton<String>(
            tooltip: tr('More'),
            onSelected: (v) => v == 'edit' ? onEdit() : onDelete(),
            itemBuilder: (_) => [
              PopupMenuItem(value: 'edit', child: ListTile(leading: const Icon(Icons.edit_outlined), title: Text(tr('Edit')), contentPadding: EdgeInsets.zero)),
              PopupMenuItem(value: 'delete', child: ListTile(leading: const Icon(Icons.delete_outline, color: TcColors.danger), title: Text(tr('Remove'), style: const TextStyle(color: TcColors.danger)), contentPadding: EdgeInsets.zero)),
            ],
          ),
        ),
      ),
    );
  }
}

/// Whether the map shows real tiles. Widget tests turn it off (no network there).
bool mapTilesEnabled = true;

/// A full-screen map with a pin fixed in the middle: move the map under the pin, and the address of that spot shows
/// at the bottom. Returns the chosen [GeoPlace].
class MapPickerScreen extends ConsumerStatefulWidget {
  const MapPickerScreen({super.key, this.initialLat, this.initialLng, this.initialPlace});
  final double? initialLat;
  final double? initialLng;
  final GeoPlace? initialPlace;

  @override
  ConsumerState<MapPickerScreen> createState() => _MapPickerScreenState();
}

class _MapPickerScreenState extends ConsumerState<MapPickerScreen> with SingleTickerProviderStateMixin {
  final _map = MapController();
  late final AnimationController _lift = AnimationController(vsync: this, duration: const Duration(milliseconds: 160));
  Timer? _debounce;
  GeoPlace? _place;
  bool _resolving = false;
  bool _locating = false;
  int _lookup = 0;
  late ll.LatLng _center;
  late final bool _known = widget.initialLat != null && widget.initialLng != null;

  @override
  void initState() {
    super.initState();
    // India as a whole until there is a better starting point.
    _center = _known ? ll.LatLng(widget.initialLat!, widget.initialLng!) : const ll.LatLng(22.5, 79.0);
    _place = widget.initialPlace;
    if (_place == null && _known) _resolve();
    if (!_known) Future.microtask(_goToMe);
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _lift.dispose();
    super.dispose();
  }

  Future<void> _resolve() async {
    final id = ++_lookup;
    setState(() => _resolving = true);
    final p = await placeAt(ref.read(apiClientProvider), _center.latitude, _center.longitude);
    if (!mounted || id != _lookup) return;
    setState(() {
      _place = p;
      _resolving = false;
    });
  }

  void _moved(MapCamera camera, bool byFinger) {
    _center = camera.center;
    if (byFinger && !_lift.isAnimating && _lift.value == 0) _lift.forward();
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 650), () {
      if (!mounted) return;
      _lift.reverse();
      _resolve();
    });
  }

  Future<void> _goToMe() async {
    setState(() => _locating = true);
    try {
      final fix = await ref.read(locationFinderProvider)();
      if (!mounted) return;
      _center = ll.LatLng(fix.lat, fix.lng);
      _map.move(_center, 16);
      await _resolve();
    } catch (e) {
      if (mounted) showSnack(context, errorText(e), error: true);
    } finally {
      if (mounted) setState(() => _locating = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final pkg = ref.watch(appRoleProvider) == AppRole.mechanic ? 'app.tractorcare.mechanic_app' : 'app.tractorcare.customer_app';
    return Scaffold(
      appBar: AppBar(title: Text(tr('Pick the exact spot'))),
      body: Stack(
        children: [
          Positioned.fill(
            child: FlutterMap(
              mapController: _map,
              options: MapOptions(
                initialCenter: _center,
                initialZoom: _known ? 16 : 5,
                minZoom: 4,
                maxZoom: 19,
                interactionOptions: const InteractionOptions(flags: InteractiveFlag.all & ~InteractiveFlag.rotate),
                onPositionChanged: _moved,
              ),
              children: [
                if (mapTilesEnabled)
                  TileLayer(urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', userAgentPackageName: pkg, maxNativeZoom: 19),
                // The map data's licence asks for this credit on the map itself.
                Align(
                  alignment: Alignment.topLeft,
                  child: GestureDetector(
                    onTap: () => openLink('https://www.openstreetmap.org/copyright'),
                    child: Container(
                      margin: const EdgeInsets.all(6),
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                      color: const Color(0xCCFFFFFF),
                      child: Text(tr('© OpenStreetMap contributors'), style: TextStyle(fontSize: 11, color: TcColors.text)),
                    ),
                  ),
                ),
              ],
            ),
          ),
          // The pin: lifts while the map moves, drops when it stops.
          IgnorePointer(
            child: Center(
              child: AnimatedBuilder(
                animation: _lift,
                builder: (_, _) => Transform.translate(
                  offset: Offset(0, -22 - 10 * _lift.value),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                        decoration: BoxDecoration(color: TcColors.text, borderRadius: BorderRadius.circular(TcRadius.md)),
                        child: Text(tr('Mechanic comes here'), style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w600)),
                      ),
                      const Icon(Icons.location_on, color: TcColors.brand, size: 46),
                    ],
                  ),
                ),
              ),
            ),
          ),
          Positioned(
            right: TcSpace.lg,
            bottom: 190,
            child: FloatingActionButton.small(
              heroTag: 'map-me',
              tooltip: tr('Go to my location'),
              backgroundColor: TcColors.surface,
              foregroundColor: TcColors.brand,
              onPressed: _locating ? null : _goToMe,
              child: _locating ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.my_location),
            ),
          ),
          Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            child: Container(
              padding: const EdgeInsets.fromLTRB(TcSpace.lg, TcSpace.lg, TcSpace.lg, TcSpace.lg),
              decoration: const BoxDecoration(
                color: TcColors.surface,
                borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
                boxShadow: [BoxShadow(color: Color(0x22000000), blurRadius: 16, offset: Offset(0, -2))],
              ),
              child: SafeArea(
                top: false,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(tr('Selected spot'), style: t.bodySmall),
                    const SizedBox(height: 4),
                    AnimatedSwitcher(
                      duration: const Duration(milliseconds: 200),
                      child: _resolving || _place == null
                          ? Row(key: const ValueKey('finding'), children: [
                              const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)),
                              const SizedBox(width: 10),
                              Text(tr('Finding the address…'), style: t.bodyLarge),
                            ])
                          : Row(
                              key: ValueKey(_place!.subtitle),
                              children: [
                                const Icon(Icons.location_on, color: TcColors.brand),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                    Text(_place!.title, style: t.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
                                    Text(_place!.subtitle, maxLines: 2, overflow: TextOverflow.ellipsis, style: t.bodySmall),
                                  ]),
                                ),
                              ],
                            ),
                    ),
                    const SizedBox(height: TcSpace.lg),
                    SizedBox(
                      width: double.infinity,
                      child: FilledButton(
                        key: const Key('map-confirm'),
                        style: brandButtonStyle,
                        onPressed: _resolving || _place == null
                            ? null
                            : () {
                                HapticFeedback.selectionClick();
                                Navigator.of(context).pop(_place);
                              },
                        child: Text(tr('Confirm location')),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class PlaceFormResult {
  const PlaceFormResult({this.saved});

  /// Null when the place was used without saving it.
  final SavedPlace? saved;
}

/// Name a place (Home, Farm, Work, Other) and complete its address. For a new place found on the map, it can also be
/// used once without saving.
class PlaceFormScreen extends ConsumerStatefulWidget {
  const PlaceFormScreen({super.key, this.place, this.existing, this.allowUseWithoutSaving = false});
  final GeoPlace? place;
  final SavedPlace? existing;
  final bool allowUseWithoutSaving;

  @override
  ConsumerState<PlaceFormScreen> createState() => _PlaceFormScreenState();
}

class _PlaceFormScreenState extends ConsumerState<PlaceFormScreen> {
  late PlaceLabel _label = widget.existing?.label ?? PlaceLabel.home;
  late final _name = TextEditingController(text: widget.existing?.name ?? '');
  late final _line = TextEditingController(text: widget.existing?.addressLine ?? widget.place?.addressLine ?? '');
  late final _village = TextEditingController(text: widget.existing?.villageTown ?? widget.place?.villageTown ?? '');
  late final _district = TextEditingController(text: widget.existing?.district ?? widget.place?.district ?? '');
  late final _state = TextEditingController(text: widget.existing?.state ?? widget.place?.state ?? '');
  late final _pincode = TextEditingController(text: widget.existing?.pincode ?? widget.place?.pincode ?? '');
  late double _lat = widget.existing?.lat ?? widget.place!.lat;
  late double _lng = widget.existing?.lng ?? widget.place!.lng;
  late String _spot = widget.existing?.subtitle ?? widget.place!.subtitle;
  String? _error;

  @override
  void dispose() {
    for (final c in [_name, _line, _village, _district, _state, _pincode]) {
      c.dispose();
    }
    super.dispose();
  }

  String? _opt(TextEditingController c) => c.text.trim().isEmpty ? null : c.text.trim();

  PlaceInput? _input() {
    if (_line.text.trim().length < 3) {
      setState(() => _error = tr('Enter the house, street or a landmark.'));
      return null;
    }
    if (_label == PlaceLabel.other && _name.text.trim().isEmpty) {
      setState(() => _error = tr('Give this place a name, like "Uncle\'s farm".'));
      return null;
    }
    final pin = _pincode.text.trim();
    if (pin.isNotEmpty && !RegExp(r'^\d{6}$').hasMatch(pin)) {
      setState(() => _error = tr('The pincode has 6 digits.'));
      return null;
    }
    setState(() => _error = null);
    return PlaceInput(label: _label, name: _opt(_name), addressLine: _line.text.trim(), villageTown: _opt(_village), district: _opt(_district), state: _opt(_state), pincode: _opt(_pincode), lat: _lat, lng: _lng);
  }

  Future<void> _save() async {
    final input = _input();
    if (input == null) return;
    try {
      final c = ref.read(locationProvider.notifier);
      final saved = widget.existing != null ? await c.update(widget.existing!.id, input) : await c.save(input);
      if (mounted) Navigator.of(context).pop(PlaceFormResult(saved: saved));
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  Future<void> _useOnce() async {
    final input = _input();
    if (input == null) return;
    try {
      final base = widget.place!;
      await ref.read(locationProvider.notifier).usePlace(GeoPlace(
            title: input.villageTown ?? base.title,
            subtitle: [input.addressLine, input.district, input.pincode].whereType<String>().join(', '),
            addressLine: input.addressLine,
            villageTown: input.villageTown,
            district: input.district,
            state: input.state,
            pincode: input.pincode,
            lat: _lat,
            lng: _lng,
          ));
      if (mounted) Navigator.of(context).pop(const PlaceFormResult());
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  Future<void> _moveSpot() async {
    final p = await Navigator.of(context).push<GeoPlace>(MaterialPageRoute(builder: (_) => MapPickerScreen(initialLat: _lat, initialLng: _lng)));
    if (p == null || !mounted) return;
    setState(() {
      _lat = p.lat;
      _lng = p.lng;
      _spot = p.subtitle;
      if (p.villageTown != null) _village.text = p.villageTown!;
      if (p.district != null) _district.text = p.district!;
      if (p.state != null) _state.text = p.state!;
      if (p.pincode != null) _pincode.text = p.pincode!;
    });
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Scaffold(
      appBar: AppBar(title: Text(widget.existing != null ? tr('Edit place') : tr('Save this place'))),
      body: ListView(
        padding: const EdgeInsets.all(TcSpace.lg),
        children: [
          Container(
            padding: const EdgeInsets.all(TcSpace.md),
            decoration: BoxDecoration(color: TcColors.surface, borderRadius: BorderRadius.circular(TcRadius.lg), border: Border.all(color: TcColors.border)),
            child: Row(
              children: [
                const Icon(Icons.location_on, color: TcColors.brand),
                const SizedBox(width: 10),
                Expanded(child: Text(_spot, style: t.bodyMedium)),
                TextButton(key: const Key('place-move-pin'), onPressed: _moveSpot, child: Text(tr('Change'))),
              ],
            ),
          ),
          const SizedBox(height: TcSpace.xl),
          Text(tr('Save as'), style: t.titleSmall),
          const SizedBox(height: TcSpace.sm),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final l in PlaceLabel.values)
                ChoiceChip(
                  key: Key('place-label-${l.name}'),
                  avatar: Icon(placeIcon(l), size: 18, color: _label == l ? TcColors.onPrimary : TcColors.textMuted),
                  label: Text(placeLabelName(l)),
                  selected: _label == l,
                  showCheckmark: false,
                  selectedColor: TcColors.primary,
                  labelStyle: TextStyle(color: _label == l ? TcColors.onPrimary : TcColors.text, fontWeight: FontWeight.w600),
                  onSelected: (_) => setState(() => _label = l),
                ),
            ],
          ),
          AnimatedSize(
            duration: const Duration(milliseconds: 200),
            child: _label == PlaceLabel.other
                ? Padding(
                    padding: const EdgeInsets.only(top: TcSpace.md),
                    child: TextField(
                      key: const Key('place-name'),
                      controller: _name,
                      maxLength: 40,
                      textCapitalization: TextCapitalization.sentences,
                      decoration: InputDecoration(labelText: tr('Name of this place'), hintText: tr('Uncle\'s farm'), counterText: ''),
                    ),
                  )
                : const SizedBox(width: double.infinity),
          ),
          const SizedBox(height: TcSpace.lg),
          TextField(
            key: const Key('place-line'),
            controller: _line,
            textCapitalization: TextCapitalization.sentences,
            maxLength: 200,
            decoration: InputDecoration(labelText: tr('House, street or landmark'), counterText: ''),
          ),
          const SizedBox(height: TcSpace.md),
          TextField(controller: _village, textCapitalization: TextCapitalization.words, decoration: InputDecoration(labelText: tr('Village or town'))),
          const SizedBox(height: TcSpace.md),
          Row(
            children: [
              Expanded(child: TextField(controller: _district, textCapitalization: TextCapitalization.words, decoration: InputDecoration(labelText: tr('District')))),
              const SizedBox(width: 12),
              Expanded(child: TextField(controller: _state, textCapitalization: TextCapitalization.words, decoration: InputDecoration(labelText: tr('State')))),
            ],
          ),
          const SizedBox(height: TcSpace.md),
          TextField(
            controller: _pincode,
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            maxLength: 6,
            decoration: InputDecoration(labelText: tr('Pincode'), counterText: ''),
          ),
          if (_error != null) ...[
            const SizedBox(height: TcSpace.md),
            Text(_error!, key: const Key('place-error'), style: const TextStyle(color: TcColors.danger, fontSize: 15)),
          ],
          const SizedBox(height: TcSpace.xl),
          BusyButton(key: const Key('place-save'), label: widget.existing != null ? tr('Save changes') : tr('Save place'), brand: true, icon: Icons.bookmark_added_outlined, onPressed: _save),
          if (widget.allowUseWithoutSaving && widget.existing == null) ...[
            const SizedBox(height: TcSpace.sm),
            BusyButton(key: const Key('place-use-once'), label: tr('Use without saving'), outlined: true, onPressed: _useOnce),
          ],
        ],
      ),
    );
  }
}

/// A shortcut for screens that only need to pick a point (the booking form): returns the place, or null.
Future<GeoPlace?> pickPlaceOnMap(BuildContext context, {double? lat, double? lng}) =>
    Navigator.of(context, rootNavigator: true).push<GeoPlace>(MaterialPageRoute(builder: (_) => MapPickerScreen(initialLat: lat, initialLng: lng)));

/// The phone's position as an [LatLng], or the [ApiException] with a reason; re-exported for the apps.
Future<LatLng> findMe(WidgetRef ref) => ref.read(locationFinderProvider)();

/// For widget tests: an [ApiException] that says location is off.
ApiException locationOff() => ApiException(code: 'LOCATION', message: tr('Location is switched off. Turn it on in your phone settings and try again.'));
