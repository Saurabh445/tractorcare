import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/testing.dart';
import 'package:tractor_core/tractor_core.dart';

import 'package:customer_app/app.dart';

const _user = {'id': 'u1', 'role': 'CUSTOMER', 'phone': '+919000000001', 'fullName': 'Ramesh Yadav'};

const _home = {
  'id': 'a-home',
  'label': 'HOME',
  'name': null,
  'addressLine': 'Ward 4, near the water tank',
  'villageTown': 'Dhod',
  'district': 'Sikar',
  'state': 'Rajasthan',
  'pincode': '332002',
  'lat': 27.6094,
  'lng': 75.1399,
  'isSelected': true,
};

const _farm = {
  'id': 'a-farm',
  'label': 'FARM',
  'name': null,
  'addressLine': 'Khasra 112, Palsana road',
  'villageTown': 'Palsana',
  'district': 'Sikar',
  'state': 'Rajasthan',
  'pincode': '332402',
  'lat': 27.5000,
  'lng': 75.3000,
  'isSelected': false,
};

FakeBackend _backend({Map<String, FakeHandler> extra = const {}}) => FakeBackend({
      'GET auth/me': (_) => _user,
      'GET public/config': (_) => {'brandName': 'TractorMitra', 'devMode': false, 'paymentsMode': 'simulated'},
      'GET customer/tractors': (_) => [],
      'GET bookings': (_) => {'items': [], 'nextCursor': null},
      'GET me/addresses': (_) => [_home, _farm],
      'GET me/account': (_) => {
            'id': 'u1',
            'role': 'CUSTOMER',
            'fullName': 'Ramesh Yadav',
            'phone': '+919000000001',
            'email': null,
            'preferredLanguage': 'en',
            'photoUrl': null,
            'memberSince': '2026-11-01T00:00:00.000Z',
          },
      'GET geo/reverse': (r) => {
            'place': {
              'title': 'Palsana',
              'subtitle': 'Palsana road, Sikar',
              'addressLine': 'Palsana road',
              'villageTown': 'Palsana',
              'district': 'Sikar',
              'state': 'Rajasthan',
              'pincode': '332402',
              'lat': r.queryParameters['lat'],
              'lng': r.queryParameters['lng'],
            },
          },
      'POST me/addresses/a-home/select': (_) => {..._home, 'isSelected': true},
      'POST me/addresses/a-farm/select': (_) => {..._farm, 'isSelected': true},
      ...extra,
    });

Future<void> _open(WidgetTester tester, FakeBackend backend, {Future<LatLng> Function()? gps}) async {
  tester.view.physicalSize = const Size(420, 2400);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(testScope(
    role: AppRole.customer,
    backend: backend,
    signedIn: true,
    gps: gps,
    child: const CustomerApp(),
  ));
  await tester.pumpAndSettle();
}

Finder _inBar(String text) => find.descendant(of: find.byKey(const Key('location-bar')), matching: find.text(text));

Future<void> _openProfile(WidgetTester tester) async {
  await tester.tap(find.text('Profile').last);
  await tester.pumpAndSettle();
}

void main() {
  group('the location bar on Home', () {
    testWidgets('names the saved place the phone is standing at, found by GPS', (tester) async {
      final backend = _backend();
      await _open(tester, backend, gps: () async => (lat: 27.5005, lng: 75.3004));

      expect(_inBar('Farm'), findsOneWidget, reason: 'GPS puts the phone within 300 m of the saved Farm');
      expect(backend.calls, contains('GET geo/reverse'));
    });

    testWidgets('without GPS it shows the place chosen last time, and choosing another tells the server', (tester) async {
      final backend = _backend();
      await _open(tester, backend);

      expect(_inBar('Home'), findsOneWidget, reason: 'Home is the selected saved place on the server');

      await tester.tap(find.byKey(const Key('location-bar')));
      await tester.pumpAndSettle();
      expect(find.text('Choose a location'), findsOneWidget);
      expect(find.text('Saved places'), findsOneWidget);
      // GPS is off in the test; the sheet says so in plain words instead of failing silently.
      expect(find.textContaining('Location is switched off'), findsOneWidget);

      await tester.tap(find.byKey(const Key('saved-place-1')));
      await tester.pumpAndSettle();

      expect(backend.calls, contains('POST me/addresses/a-farm/select'));
      expect(_inBar('Farm'), findsOneWidget);
    });
  });

  group('the profile menu', () {
    testWidgets('has the photo, places, language, help, account and about, but no tractors or payments', (tester) async {
      await _open(tester, _backend());
      await _openProfile(tester);

      expect(find.byKey(const Key('profile-photo')), findsOneWidget);
      expect(find.text('Ramesh Yadav'), findsOneWidget);
      for (final key in ['profile-places', 'profile-language', 'profile-help', 'profile-edit', 'profile-account', 'profile-logout', 'profile-delete', 'profile-about']) {
        await tester.ensureVisible(find.byKey(Key(key)));
        expect(find.byKey(Key(key)), findsOneWidget, reason: key);
      }
      expect(find.textContaining('2 saved'), findsOneWidget);
      expect(find.textContaining('Version 1.0.0 (1)'), findsOneWidget);
      // Not duplicated here: My tractors lives on Home, payments live in each booking.
      expect(find.text('Payment history'), findsNothing);
      expect(find.descendant(of: find.byType(ListView), matching: find.text('My tractors')), findsNothing);
    });

    testWidgets('switching to Hindi changes the whole app at once and is saved on the account', (tester) async {
      final backend = _backend(extra: {'PATCH me/account': (_) => {'ok': true}});
      await _open(tester, backend);
      await _openProfile(tester);

      await tester.tap(find.byKey(const Key('profile-language')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('language-hi')));
      await tester.pumpAndSettle();

      expect(find.text('प्रोफ़ाइल'), findsWidgets, reason: 'the title and the bottom bar are in Hindi');
      expect(find.text('खाता हटाएँ'), findsOneWidget);
      expect(find.text('Delete account'), findsNothing);
      expect(backend.lastBody['PATCH me/account'], {'preferredLanguage': 'hi'});

      // And back again.
      await tester.tap(find.byKey(const Key('profile-language')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('language-en')));
      await tester.pumpAndSettle();
      expect(find.text('Delete account'), findsOneWidget);
      debugSetLanguage(AppLanguage.en);
    });

    testWidgets('deleting the account needs two steps and the word DELETE, then signs out', (tester) async {
      final backend = _backend(extra: {'POST me/account/delete': (_) => {'deleted': true}});
      await _open(tester, backend);
      await _openProfile(tester);

      await tester.ensureVisible(find.byKey(const Key('profile-delete')));
      await tester.tap(find.byKey(const Key('profile-delete')));
      await tester.pumpAndSettle();
      expect(find.text('Delete your account?'), findsOneWidget);

      // Keeping the account is always one tap away.
      await tester.tap(find.text('Keep my account'));
      await tester.pumpAndSettle();
      expect(backend.calls, isNot(contains('POST me/account/delete')));

      await tester.tap(find.byKey(const Key('profile-delete')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Continue'));
      await tester.pumpAndSettle();

      final finalButton = find.byKey(const Key('delete-account-final'));
      expect(tester.widget<FilledButton>(finalButton).onPressed, isNull, reason: 'nothing happens until DELETE is typed');
      await tester.enterText(find.byKey(const Key('delete-confirm')), 'delete');
      await tester.pump();
      expect(tester.widget<FilledButton>(finalButton).onPressed, isNotNull);

      await tester.tap(finalButton);
      await tester.pumpAndSettle();

      expect(backend.lastBody['POST me/account/delete'], {'confirm': 'DELETE'});
      expect(find.text('Book a mechanic for your tractor'), findsOneWidget, reason: 'back on the sign-in screen');
    });

    testWidgets('help shows that phone support is not set up, and a complaint reaches the team', (tester) async {
      final backend = _backend(extra: {
        'GET me/complaints': (_) => [],
        'POST me/complaints': (_) => {'id': 'c1', 'status': 'OPEN'},
      });
      await _open(tester, backend);
      await _openProfile(tester);

      await tester.ensureVisible(find.byKey(const Key('profile-help')));
      await tester.tap(find.byKey(const Key('profile-help')));
      await tester.pumpAndSettle();

      expect(find.text('Call support'), findsOneWidget);
      expect(find.text('WhatsApp support'), findsOneWidget);
      expect(find.text('Not set up yet'), findsWidgets, reason: 'no number is configured, and none is made up');
      expect(find.text('How do I book a service?'), findsOneWidget);

      await tester.tap(find.byKey(const Key('support-raise')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('complaint-send')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('complaint-error')), findsOneWidget);

      await tester.enterText(find.byKey(const Key('complaint-subject')), 'Mechanic came late');
      await tester.enterText(find.byKey(const Key('complaint-description')), 'He came three hours after the time we agreed.');
      await tester.tap(find.byKey(const Key('complaint-send')));
      await tester.pumpAndSettle();

      expect(backend.lastBody['POST me/complaints'], {
        'kind': 'COMPLAINT',
        'subject': 'Mechanic came late',
        'description': 'He came three hours after the time we agreed.',
      });
      expect(find.textContaining('Complaint sent'), findsOneWidget);
    });
  });
}
