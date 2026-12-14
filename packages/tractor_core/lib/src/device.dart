import 'i18n/i18n.dart';
import 'package:geolocator/geolocator.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api/api_exception.dart';

typedef LatLng = ({double lat, double lng});

/// The phone's current position, or an [ApiException] with words the person can act on. There is no map in the app:
/// this is how a job or a service area gets coordinates.
Future<LatLng> currentLocation() async {
  if (!await Geolocator.isLocationServiceEnabled()) {
    throw ApiException(code: 'LOCATION', message: tr('Location is switched off. Turn it on in your phone settings and try again.'));
  }
  var permission = await Geolocator.checkPermission();
  if (permission == LocationPermission.denied) permission = await Geolocator.requestPermission();
  if (permission == LocationPermission.denied || permission == LocationPermission.deniedForever) {
    throw ApiException(code: 'LOCATION', message: tr('Location permission was not given. You can allow it in your phone settings, or type the address instead.'));
  }
  try {
    final p = await Geolocator.getCurrentPosition(locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 20)));
    return (lat: p.latitude, lng: p.longitude);
  } catch (_) {
    throw ApiException(code: 'LOCATION', message: tr('Could not find your location. Move to an open area and try again, or type the address.'));
  }
}

/// Opens a place in the phone's maps app (or the browser's map on the web).
Future<void> openMap(double lat, double lng) async {
  final uri = Uri.https('www.google.com', '/maps/search/', {'api': '1', 'query': '$lat,$lng'});
  final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
  if (!ok) throw ApiException(code: 'MAP', message: tr('Could not open a map. The place is at {lat}, {lng}.', {'lat': lat, 'lng': lng}));
}

/// Opens a web page (a source link) in the phone's browser. Only https links are opened.
Future<void> openLink(String url) async {
  final uri = Uri.tryParse(url);
  if (uri == null || uri.scheme != 'https') throw ApiException(code: 'LINK', message: tr('That link cannot be opened: {url}', {'url': url}));
  final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
  if (!ok) throw ApiException(code: 'LINK', message: tr('Could not open the page. The link is {url}', {'url': url}));
}

/// Opens the phone's dialler.
Future<void> callPhone(String phone) async {
  final ok = await launchUrl(Uri(scheme: 'tel', path: phone));
  if (!ok) throw ApiException(code: 'CALL', message: tr('Could not open the phone dialler. The number is {phone}.', {'phone': phone}));
}
