import 'dart:async';
import 'dart:math' as math;

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../api/api_exception.dart';
import '../auth/session.dart';
import '../device.dart';
import '../i18n/i18n.dart';

String? _s(Object? v) {
  final t = v?.toString().trim();
  return t == null || t.isEmpty ? null : t;
}

double _num(Object? v) => (v as num).toDouble();

/// A place found by the address search, the GPS fix or a pin on the map (`GET geo/search`, `geo/reverse`).
class GeoPlace {
  const GeoPlace({required this.title, required this.subtitle, required this.addressLine, this.villageTown, this.district, this.state, this.pincode, required this.lat, required this.lng});
  final String title;
  final String subtitle;
  final String addressLine;
  final String? villageTown;
  final String? district;
  final String? state;
  final String? pincode;
  final double lat;
  final double lng;

  factory GeoPlace.fromJson(Map<String, dynamic> j) => GeoPlace(
        title: _s(j['title']) ?? '',
        subtitle: _s(j['subtitle']) ?? '',
        addressLine: _s(j['addressLine']) ?? '',
        villageTown: _s(j['villageTown']),
        district: _s(j['district']),
        state: _s(j['state']),
        pincode: _s(j['pincode']),
        lat: _num(j['lat']),
        lng: _num(j['lng']),
      );

  /// A point the geocoder knows nothing about: shown by its coordinates.
  factory GeoPlace.bare(double lat, double lng) => GeoPlace(
        title: tr('Pinned location'),
        subtitle: '${lat.toStringAsFixed(5)}, ${lng.toStringAsFixed(5)}',
        addressLine: '${lat.toStringAsFixed(5)}, ${lng.toStringAsFixed(5)}',
        lat: lat,
        lng: lng,
      );
}

/// What a saved place is called. The icons match the location sheet.
enum PlaceLabel { home, farm, work, other }

PlaceLabel placeLabelOf(String? v) => PlaceLabel.values.firstWhere((l) => l.name.toUpperCase() == v, orElse: () => PlaceLabel.other);

String placeLabelName(PlaceLabel l) => switch (l) {
      PlaceLabel.home => tr('Home', const {}, 'place'),
      PlaceLabel.farm => tr('Farm'),
      PlaceLabel.work => tr('Work'),
      PlaceLabel.other => tr('Other'),
    };

/// A place the person saved (`GET me/addresses`).
class SavedPlace {
  const SavedPlace({required this.id, required this.label, this.name, required this.addressLine, this.villageTown, this.district, this.state, this.pincode, required this.lat, required this.lng, required this.isSelected});
  final String id;
  final PlaceLabel label;
  final String? name;
  final String addressLine;
  final String? villageTown;
  final String? district;
  final String? state;
  final String? pincode;
  final double lat;
  final double lng;
  final bool isSelected;

  factory SavedPlace.fromJson(Map<String, dynamic> j) => SavedPlace(
        id: j['id'] as String,
        label: placeLabelOf(j['label'] as String?),
        name: _s(j['name']),
        addressLine: _s(j['addressLine']) ?? '',
        villageTown: _s(j['villageTown']),
        district: _s(j['district']),
        state: _s(j['state']),
        pincode: _s(j['pincode']),
        lat: _num(j['lat']),
        lng: _num(j['lng']),
        isSelected: j['isSelected'] == true,
      );

  /// "Home", "Farm", or the name given to an Other place. Translated when shown, so it follows the language.
  String get title => label == PlaceLabel.other && name != null ? name! : placeLabelName(label);

  String get subtitle => [addressLine, if (villageTown != null && !addressLine.contains(villageTown!)) villageTown, if (district != null && !addressLine.contains(district!) && district != villageTown) district, pincode].whereType<String>().join(', ');
}

/// What the location bar shows.
class ShownLocation {
  const ShownLocation({required this._title, required this.subtitle, required this.lat, required this.lng, this.savedId, this.label, this.fromGps = false, this.addressLine, this.radiusKm});
  final String _title;

  /// A saved Home, Farm or Work place is named in the language in use now, not the one it was chosen in.
  String get title => savedId != null && label != null && label != PlaceLabel.other ? placeLabelName(label!) : _title;
  final String subtitle;
  final double lat;
  final double lng;
  final String? savedId;
  final PlaceLabel? label;

  /// Detected by GPS just now (not a saved place).
  final bool fromGps;

  /// The address to start a booking from (customer).
  final String? addressLine;

  /// Mechanics: how far from here job offers come from.
  final double? radiusKm;

  factory ShownLocation.saved(SavedPlace p) => ShownLocation(title: p.title, subtitle: p.subtitle, lat: p.lat, lng: p.lng, savedId: p.id, label: p.label, addressLine: p.subtitle);
  factory ShownLocation.place(GeoPlace p, {bool fromGps = false}) => ShownLocation(
        title: p.title,
        subtitle: p.subtitle,
        lat: p.lat,
        lng: p.lng,
        fromGps: fromGps,
        addressLine: [p.addressLine, if (p.villageTown != null && !p.addressLine.contains(p.villageTown!)) p.villageTown, p.district, p.pincode].whereType<String>().join(', '),
      );
}

class LocationState {
  const LocationState({this.shown, this.detecting = false, this.problem, this.nearby, this.epoch = 0, this.started = false});
  final ShownLocation? shown;
  final bool detecting;

  /// Why the location could not be found (switched off, permission refused...), in words the person can act on.
  final String? problem;

  /// Mechanics: where the phone is now, when that is well away from the working area. The app offers to move there.
  final GeoPlace? nearby;

  /// Goes up whenever the saved location changes on the server, so screens that read the profile can reload.
  final int epoch;
  final bool started;

  LocationState copyWith({ShownLocation? shown, bool? detecting, String? problem, bool clearProblem = false, GeoPlace? nearby, bool clearNearby = false, int? epoch, bool? started}) => LocationState(
        shown: shown ?? this.shown,
        detecting: detecting ?? this.detecting,
        problem: clearProblem ? null : (problem ?? this.problem),
        nearby: clearNearby ? null : (nearby ?? this.nearby),
        epoch: epoch ?? this.epoch,
        started: started ?? this.started,
      );
}

/// Distance in km between two points (haversine).
double distanceKm(double lat1, double lng1, double lat2, double lng2) {
  const r = 6371.0;
  double rad(double d) => d * math.pi / 180;
  final dLat = rad(lat2 - lat1);
  final dLng = rad(lng2 - lng1);
  final a = math.pow(math.sin(dLat / 2), 2) + math.cos(rad(lat1)) * math.cos(rad(lat2)) * math.pow(math.sin(dLng / 2), 2);
  return 2 * r * math.asin(math.min(1, math.sqrt(a)));
}

/// How the phone's position is read. A provider so widget tests can answer without GPS.
final locationFinderProvider = Provider<Future<LatLng> Function()>((ref) => currentLocation);

final savedPlacesProvider = FutureProvider<List<SavedPlace>>((ref) async {
  ref.watch(sessionProvider.select((s) => s is SessionSignedIn ? s.user.id : null));
  final list = await ref.watch(apiClientProvider).getList('me/addresses');
  return [for (final p in list) SavedPlace.fromJson(p)];
});

/// Search as the person types (at least 3 letters).
Future<List<GeoPlace>> searchPlaces(ApiClient api, String query) async {
  final list = await api.getList('geo/search', query: {'q': query, 'lang': currentLanguage.code});
  return [for (final p in list) GeoPlace.fromJson(p)];
}

/// The address at a point, or a bare pin when the geocoder is unavailable or knows nothing there.
Future<GeoPlace> placeAt(ApiClient api, double lat, double lng) async {
  try {
    final j = await api.getMap('geo/reverse', query: {'lat': lat, 'lng': lng, 'lang': currentLanguage.code});
    final p = j['place'];
    return p is Map ? GeoPlace.fromJson(Map<String, dynamic>.from(p)) : GeoPlace.bare(lat, lng);
  } on ApiException {
    return GeoPlace.bare(lat, lng);
  }
}

/// The input for saving or changing a place.
class PlaceInput {
  const PlaceInput({required this.label, this.name, required this.addressLine, this.villageTown, this.district, this.state, this.pincode, required this.lat, required this.lng});
  final PlaceLabel label;
  final String? name;
  final String addressLine;
  final String? villageTown;
  final String? district;
  final String? state;
  final String? pincode;
  final double lat;
  final double lng;

  Map<String, Object?> toJson({bool? select}) => {
        'label': label.name.toUpperCase(),
        'name': name ?? '',
        'addressLine': addressLine,
        'villageTown': villageTown ?? '',
        'district': district ?? '',
        'state': state ?? '',
        'pincode': pincode ?? '',
        'lat': lat,
        'lng': lng,
        'select': ?select,
      };
}

final locationProvider = NotifierProvider<LocationController, LocationState>(LocationController.new);

/// The location bar's brain, shared by both apps.
///
/// Customer: on opening, the phone's position is detected (asking permission the first time). Near a saved place
/// the bar shows that place's name ("Home"); elsewhere it shows where the phone is, as a food-delivery app does.
/// Choosing a saved place makes it the booking address on the server.
///
/// Mechanic: the bar shows the working area job offers are matched to. Opening the app still detects the phone's
/// position; when that is far from the working area the app offers to move the area, but never moves it unasked.
class LocationController extends Notifier<LocationState> {
  bool get _mechanic => ref.read(appRoleProvider) == AppRole.mechanic;

  @override
  LocationState build() => const LocationState();

  /// Called once when the signed-in app opens.
  Future<void> start() async {
    if (state.started) return;
    state = state.copyWith(started: true);
    await _showStored();
    await detect();
  }

  /// What the server already knows, shown at once while GPS is still looking.
  Future<void> _showStored() async {
    try {
      if (_mechanic) {
        final area = await _workingArea();
        if (area != null) state = state.copyWith(shown: area);
        return;
      }
      final saved = await ref.read(savedPlacesProvider.future);
      final selected = saved.where((p) => p.isSelected).firstOrNull;
      if (selected != null && state.shown == null) state = state.copyWith(shown: ShownLocation.saved(selected));
    } catch (_) {
      // Offline or an older server: the bar simply waits for GPS.
    }
  }

  Future<ShownLocation?> _workingArea() async {
    final p = await ref.read(apiClientProvider).getMap('mechanic/profile');
    final area = p['serviceArea'];
    if (area is! Map) return null;
    final saved = (await ref.read(savedPlacesProvider.future)).where((s) => s.isSelected).firstOrNull;
    final lat = (area['centerLat'] as num).toDouble();
    final lng = (area['centerLng'] as num).toDouble();
    final radius = (area['radiusKm'] as num?)?.toDouble();
    final sameAsSaved = saved != null && distanceKm(saved.lat, saved.lng, lat, lng) < 0.05;
    return ShownLocation(
      title: sameAsSaved ? saved.title : (area['label']?.toString() ?? tr('Working area')),
      subtitle: [if (sameAsSaved) saved.subtitle, if (radius != null) tr('Jobs within {km} km', {'km': radius.round()})].join(' · '),
      lat: lat,
      lng: lng,
      savedId: sameAsSaved ? saved.id : null,
      label: sameAsSaved ? saved.label : PlaceLabel.work,
      radiusKm: radius,
    );
  }

  /// Reads the phone's position (asking permission when needed) and updates the bar.
  Future<void> detect({bool apply = false}) async {
    state = state.copyWith(detecting: true, clearProblem: true);
    try {
      final fix = await ref.read(locationFinderProvider)();
      final here = await placeAt(ref.read(apiClientProvider), fix.lat, fix.lng);
      if (_mechanic) {
        final area = state.shown;
        if (apply || area == null) {
          await usePlace(here, fromGps: true);
        } else if (distanceKm(area.lat, area.lng, here.lat, here.lng) > 5) {
          state = state.copyWith(nearby: here);
        } else {
          state = state.copyWith(clearNearby: true);
        }
      } else {
        List<SavedPlace> saved = const [];
        try {
          saved = await ref.read(savedPlacesProvider.future);
        } catch (_) {}
        SavedPlace? near;
        for (final p in saved) {
          if (distanceKm(p.lat, p.lng, here.lat, here.lng) <= 0.3) near = p;
        }
        state = state.copyWith(shown: near != null ? ShownLocation.saved(near) : ShownLocation.place(here, fromGps: true));
      }
    } on ApiException catch (e) {
      state = state.copyWith(problem: e.message);
      if (apply) rethrow;
    } catch (_) {
      state = state.copyWith(problem: tr('Could not find your location. Choose it on the map or search for it.'));
      if (apply) rethrow;
    } finally {
      state = state.copyWith(detecting: false);
    }
  }

  void _changed() {
    ref.invalidate(savedPlacesProvider);
    state = state.copyWith(epoch: state.epoch + 1);
  }

  /// Use a saved place: the booking address (customer) or the working area (mechanic) follows it on the server.
  Future<void> useSaved(SavedPlace p) async {
    await ref.read(apiClientProvider).post('me/addresses/${p.id}/select');
    _changed();
    if (_mechanic) {
      state = state.copyWith(shown: await _workingArea() ?? ShownLocation.saved(p), clearNearby: true);
    } else {
      state = state.copyWith(shown: ShownLocation.saved(p));
    }
  }

  /// Use a place without saving it. For a mechanic it becomes the centre of the working area (radius kept).
  Future<void> usePlace(GeoPlace place, {bool fromGps = false}) async {
    if (_mechanic) {
      final api = ref.read(apiClientProvider);
      final profile = await api.getMap('mechanic/profile');
      final radius = ((profile['serviceArea'] as Map?)?['radiusKm'] as num?)?.toDouble() ?? 25;
      final name = place.villageTown ?? place.title;
      await api.put('mechanic/service-area', body: {'label': 'Around $name'.length > 100 ? 'Around $name'.substring(0, 100) : 'Around $name', 'centerLat': place.lat, 'centerLng': place.lng, 'radiusKm': radius});
      _changed();
      state = state.copyWith(shown: await _workingArea() ?? ShownLocation.place(place, fromGps: fromGps), clearNearby: true);
      return;
    }
    state = state.copyWith(shown: ShownLocation.place(place, fromGps: fromGps));
  }

  Future<SavedPlace> save(PlaceInput input, {bool select = true}) async {
    final j = await ref.read(apiClientProvider).post('me/addresses', body: input.toJson(select: select));
    final saved = SavedPlace.fromJson(Map<String, dynamic>.from(j as Map));
    _changed();
    if (saved.isSelected) {
      state = state.copyWith(shown: _mechanic ? (await _workingArea() ?? ShownLocation.saved(saved)) : ShownLocation.saved(saved), clearNearby: true);
    }
    return saved;
  }

  Future<SavedPlace> update(String id, PlaceInput input) async {
    final j = await ref.read(apiClientProvider).put('me/addresses/$id', body: input.toJson());
    final saved = SavedPlace.fromJson(Map<String, dynamic>.from(j as Map));
    _changed();
    if (saved.isSelected || state.shown?.savedId == id) {
      state = state.copyWith(shown: _mechanic ? (await _workingArea() ?? ShownLocation.saved(saved)) : ShownLocation.saved(saved));
    }
    return saved;
  }

  Future<void> remove(SavedPlace p) async {
    await ref.read(apiClientProvider).delete('me/addresses/${p.id}');
    _changed();
    if (state.shown?.savedId == p.id && !_mechanic) {
      state = LocationState(shown: ShownLocation(title: p.title, subtitle: p.subtitle, lat: p.lat, lng: p.lng, addressLine: p.subtitle), epoch: state.epoch, started: true);
    }
  }

  /// Mechanics: the working area's radius changed in Profile, or the profile was reloaded.
  Future<void> refreshWorkingArea() async {
    if (!_mechanic) return;
    try {
      final area = await _workingArea();
      if (area != null) state = state.copyWith(shown: area);
    } catch (_) {}
  }

  void dismissNearby() => state = state.copyWith(clearNearby: true);
}
