import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:latlong2/latlong.dart' as ll;
import 'package:material_ui/material_ui.dart';

import '../auth/session.dart';
import '../device.dart';
import '../i18n/i18n.dart';
import '../location/location_ui.dart' show mapTilesEnabled;
import '../location/places.dart' show distanceKm;
import '../models/models.dart';
import '../tokens/tractorcare_tokens.dart';
import 'widgets.dart';

/// "On the way": a small map with the mechanic's latest point and the farm, how far apart they are and how old the
/// point is. The mechanic's phone sends a point about every 30 seconds while their app is open.
class LiveTrackingCard extends ConsumerWidget {
  const LiveTrackingCard({super.key, required this.location, this.farmLat, this.farmLng, this.mechanicName});
  final LiveLocation location;
  final double? farmLat;
  final double? farmLng;
  final String? mechanicName;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final th = Theme.of(context).textTheme;
    final me = ll.LatLng(location.lat, location.lng);
    final farm = farmLat != null && farmLng != null ? ll.LatLng(farmLat!, farmLng!) : null;
    final km = farm == null ? null : distanceKm(me.latitude, me.longitude, farm.latitude, farm.longitude);
    final pkg = ref.watch(appRoleProvider) == AppRole.mechanic ? 'app.tractorcare.mechanic_app' : 'app.tractorcare.customer_app';
    final ago = location.at == null ? null : DateTime.now().difference(location.at!);
    return SectionCard(
      key: const Key('live-map'),
      title: tr('{1} is on the way', {'1': mechanicName ?? tr('Your mechanic')}),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(TcRadius.md),
          child: SizedBox(
            height: 220,
            child: FlutterMap(
              options: MapOptions(
                initialCameraFit: farm == null
                    ? null
                    : CameraFit.coordinates(coordinates: [me, farm], padding: const EdgeInsets.all(36), maxZoom: 16),
                initialCenter: me,
                initialZoom: 14,
                interactionOptions: const InteractionOptions(flags: InteractiveFlag.pinchZoom | InteractiveFlag.drag),
              ),
              children: [
                if (mapTilesEnabled) TileLayer(urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', userAgentPackageName: pkg, maxNativeZoom: 19),
                MarkerLayer(markers: [
                  if (farm != null)
                    Marker(point: farm, width: 40, height: 40, alignment: Alignment.topCenter, child: const Icon(Icons.location_on, color: TcColors.brand, size: 40)),
                  Marker(
                    point: me,
                    width: 40,
                    height: 40,
                    child: Container(
                      decoration: BoxDecoration(color: TcColors.primary, shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 3)),
                      child: const Icon(Icons.two_wheeler, color: Colors.white, size: 20),
                    ),
                  ),
                ]),
                Align(
                  alignment: Alignment.bottomRight,
                  child: Container(
                    margin: const EdgeInsets.all(4),
                    padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
                    color: const Color(0xCCFFFFFF),
                    child: Text(tr('© OpenStreetMap contributors'), style: const TextStyle(fontSize: 10, color: TcColors.text)),
                  ),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 10),
        if (km != null) Text(tr('About {1} km away (straight line)', {'1': km < 10 ? km.toStringAsFixed(1) : km.round()}), key: const Key('live-distance'), style: th.titleSmall),
        if (ago != null)
          Text(
            ago.inMinutes < 1 ? tr('Updated just now') : tr('Updated {1} min ago', {'1': ago.inMinutes}),
            style: th.bodySmall,
          ),
        const SizedBox(height: 6),
        Row(children: [
          const Icon(Icons.circle, size: 10, color: TcColors.primary),
          const SizedBox(width: 6),
          Text(tr('Mechanic'), style: th.bodySmall),
          const SizedBox(width: 16),
          const Icon(Icons.location_on, size: 14, color: TcColors.brand),
          const SizedBox(width: 4),
          Text(tr('Your farm'), style: th.bodySmall),
          const Spacer(),
          TextButton.icon(onPressed: () => runAction(context, () => openMap(location.lat, location.lng)), icon: const Icon(Icons.open_in_new, size: 16), label: Text(tr('Open in maps'))),
        ]),
        Text(tr('Shown only while the mechanic is on the way. It stops when they reach you.'), style: th.bodySmall),
      ]),
    );
  }
}
