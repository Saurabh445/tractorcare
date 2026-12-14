import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/testing.dart';
import 'package:tractor_core/tractor_core.dart';

import 'package:mechanic_app/app.dart';

const _mechanic = {'id': 'm1', 'role': 'MECHANIC', 'phone': '+919000000101', 'fullName': 'Suresh Kumar', 'mechanicApprovalStatus': 'APPROVED'};

/// A backend whose working area really moves when the app sends `PUT mechanic/service-area`.
FakeBackend _backend({List<Object?> addresses = const []}) {
  Map<String, Object?> area = {'label': 'Sikar', 'centerLat': 27.6, 'centerLng': 75.1, 'radiusKm': 30};
  return FakeBackend({
    'GET auth/me': (_) => _mechanic,
    'GET public/config': (_) => {'brandName': 'TractorMitra', 'devMode': false, 'paymentsMode': 'simulated'},
    'GET mechanic/profile': (_) => {
          'fullName': 'Suresh Kumar',
          'approvalStatus': 'APPROVED',
          'isAvailable': true,
          'ratingAvg': '0',
          'ratingCount': 0,
          'jobsCompleted': 3,
          'skills': [
            {'id': 's1', 'name': 'Engine'},
          ],
          'serviceArea': area,
          'photoUrl': null,
        },
    'PUT mechanic/service-area': (r) {
      area = Map<String, Object?>.from(r.data as Map);
      return area;
    },
    'GET catalogue/categories': (_) => [
          {'id': 's1', 'name': 'Engine'},
          {'id': 's2', 'name': 'Hydraulics'},
        ],
    'GET mechanic/offers': (_) => [],
    'GET mechanic/jobs': (_) => {'items': [], 'nextCursor': null},
    'GET me/addresses': (_) => addresses,
    'GET me/account': (_) => {'id': 'm1', 'role': 'MECHANIC', 'fullName': 'Suresh Kumar', 'phone': '+919000000101', 'email': null, 'preferredLanguage': 'en', 'photoUrl': null, 'memberSince': '2026-11-01T00:00:00.000Z'},
    'GET geo/reverse': (r) => {
          'place': {
            'title': 'Jhunjhunu',
            'subtitle': 'Station road, Jhunjhunu, Rajasthan',
            'addressLine': 'Station road',
            'villageTown': 'Jhunjhunu',
            'district': 'Jhunjhunu',
            'state': 'Rajasthan',
            'pincode': '333001',
            'lat': r.queryParameters['lat'],
            'lng': r.queryParameters['lng'],
          },
        },
  });
}

Future<void> _open(WidgetTester tester, FakeBackend backend, {Future<LatLng> Function()? gps}) async {
  tester.view.physicalSize = const Size(800, 2400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(testScope(role: AppRole.mechanic, backend: backend, signedIn: true, gps: gps, child: const MechanicApp()));
  await tester.pumpAndSettle();
}

Finder _inBar(String text) => find.descendant(of: find.byKey(const Key('location-bar')), matching: find.textContaining(text));

void main() {
  testWidgets('the bar shows the working area and its distance', (tester) async {
    await _open(tester, _backend());

    expect(_inBar('Sikar'), findsOneWidget);
    expect(_inBar('Jobs within 30 km'), findsOneWidget);
    expect(find.byKey(const Key('location-suggestion')), findsNothing, reason: 'GPS is off: nothing to suggest');
  });

  testWidgets('far from the working area, the app offers to move it, and only moves it when asked', (tester) async {
    final backend = _backend();
    // About 40 km north of the working area.
    await _open(tester, backend, gps: () async => (lat: 28.13, lng: 75.4));

    expect(find.byKey(const Key('location-suggestion')), findsOneWidget);
    expect(find.textContaining('You are near Jhunjhunu'), findsOneWidget);
    expect(backend.calls, isNot(contains('PUT mechanic/service-area')), reason: 'never moved unasked');
    expect(_inBar('Sikar'), findsOneWidget);

    await tester.tap(find.byKey(const Key('location-suggestion-apply')));
    await tester.pumpAndSettle();

    expect(backend.lastBody['PUT mechanic/service-area'], {'label': 'Around Jhunjhunu', 'centerLat': 28.13, 'centerLng': 75.4, 'radiusKm': 30.0});
    expect(_inBar('Around Jhunjhunu'), findsOneWidget);
    expect(find.byKey(const Key('location-suggestion')), findsNothing);
  });

  testWidgets('choosing a saved place moves the working area on the server', (tester) async {
    final backend = _backend(addresses: [
      {'id': 'w1', 'label': 'WORK', 'name': null, 'addressLine': 'Workshop, Bajaj road', 'villageTown': 'Sikar', 'district': 'Sikar', 'state': 'Rajasthan', 'pincode': '332001', 'lat': 27.61, 'lng': 75.14, 'isSelected': false},
    ]);
    backend.routes['POST me/addresses/w1/select'] = (_) => {'ok': true};
    await _open(tester, backend);

    await tester.tap(find.byKey(const Key('location-bar')));
    await tester.pumpAndSettle();
    expect(find.text('Where do you work?'), findsOneWidget);
    expect(find.textContaining('within 30 km of the chosen place'), findsOneWidget);

    await tester.tap(find.byKey(const Key('saved-place-0')));
    await tester.pumpAndSettle();
    expect(backend.calls, contains('POST me/addresses/w1/select'));
    expect(backend.calls.where((c) => c == 'GET mechanic/profile').length, greaterThan(1), reason: 'the bar re-reads the area the server now has');
  });

  testWidgets('the profile is a menu: work details, area, language, help, account and about', (tester) async {
    await _open(tester, _backend());
    await tester.tap(find.text('Profile').last);
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('profile-photo')), findsOneWidget);
    for (final key in ['profile-work', 'profile-area', 'profile-language', 'profile-help', 'profile-account', 'profile-logout', 'profile-delete', 'profile-about']) {
      await tester.ensureVisible(find.byKey(Key(key)));
      expect(find.byKey(Key(key)), findsOneWidget, reason: key);
    }

    await tester.ensureVisible(find.byKey(const Key('profile-work')));
    await tester.tap(find.byKey(const Key('profile-work')));
    await tester.pumpAndSettle();
    expect(find.text('Work details & skills'), findsOneWidget);
    await tester.scrollUntilVisible(find.byKey(const Key('save-profile')), 400, scrollable: find.byType(Scrollable).last);
    expect(find.byKey(const Key('save-profile')), findsOneWidget);
  });
}
