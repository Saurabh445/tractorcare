import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tractor_core/testing.dart';
import 'package:tractor_core/tractor_core.dart';

import 'package:customer_app/app.dart';

const _user = {'id': 'u1', 'role': 'CUSTOMER', 'phone': '+919000000001', 'fullName': 'Ramesh Yadav'};

Map<String, Object?> _brand({bool oneDrive = false}) => {
  'id': 'b1',
  'name': 'Mahindra',
  'series': [
    {'id': 's1', 'name': 'XP Plus / SP Plus', 'hpMin': 33, 'hpMax': 50, 'driveTypes': '2WD / 4WD', 'offers2wd': true, 'offers4wd': !oneDrive, 'segment': null},
    {'id': 's2', 'name': 'Jivo', 'hpMin': 14, 'hpMax': 40, 'driveTypes': '4WD', 'offers2wd': false, 'offers4wd': true, 'segment': null},
  ],
  'models': [
    {'id': 'm1', 'name': '575 DI XP Plus', 'seriesId': 's1', 'nameNote': null, 'horsepower': 45, 'category': null, 'imageUrl': null, 'variants': []},
    {'id': 'm2', 'name': 'Jivo 245 DI', 'seriesId': 's2', 'nameNote': null, 'horsepower': 24, 'category': null, 'imageUrl': null, 'variants': []},
    {'id': 'm3', 'name': 'Old 265', 'seriesId': null, 'nameNote': 'Written as "265" in the source.', 'horsepower': null, 'category': null, 'imageUrl': null, 'variants': []},
  ],
};

FakeBackend _backend(Map<String, FakeHandler> extra, {List<Object?> tractors = const []}) => FakeBackend({
  'GET auth/me': (_) => _user,
  'GET public/config': (_) => {'brandName': 'TractorMitra', 'devMode': false, 'paymentsMode': 'simulated'},
  'GET customer/tractors': (_) => tractors,
  'GET bookings': (_) => {'items': [], 'nextCursor': null},
  'GET catalogue/tractor-brands': (_) => [_brand()],
  'GET catalogue/tractor-models/m1': (_) => {'id': 'm1', 'brand': 'Mahindra', 'name': '575 DI XP Plus', 'variants': [{'id': 'v1', 'name': 'Standard'}]},
  'GET catalogue/tractor-models/m2': (_) => {'id': 'm2', 'brand': 'Mahindra', 'name': 'Jivo 245 DI', 'variants': [{'id': 'v2', 'name': 'Standard'}]},
  'GET catalogue/tractor-models/m3': (_) => {'id': 'm3', 'brand': 'Mahindra', 'name': 'Old 265', 'variants': [{'id': 'v3', 'name': 'Standard'}]},
  ...extra,
});

Future<void> _open(WidgetTester tester, FakeBackend backend) async {
  tester.view.physicalSize = const Size(800, 3600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(testScope(role: AppRole.customer, backend: backend, child: const CustomerApp(), signedIn: true));
  await tester.pumpAndSettle();
}

void main() {
  group('registering a tractor goes brand > series > model > drive type', () {
    Future<void> toForm(WidgetTester tester) async {
      await tester.tap(find.text('My tractors'));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('add-tractor')));
      await tester.pumpAndSettle();
    }

    testWidgets('models only appear once a series is chosen, and 2WD/4WD is asked where the series has both', (tester) async {
      final backend = _backend({
        'POST customer/tractors': (_) => {'id': 't9'},
        'GET customer/tractors/t9/profile': (_) => sampleTractorProfileJson(),
      });
      await _open(tester, backend);
      await toForm(tester);

      expect(find.text('1. Brand'), findsOneWidget);
      await tester.tap(find.byKey(const Key('brand-Mahindra')));
      await tester.pumpAndSettle();
      expect(find.text('2. Series'), findsOneWidget);
      expect(find.text('Choose a series first.'), findsOneWidget, reason: 'no model list until a series is chosen');
      expect(find.byKey(const Key('model-575 DI XP Plus')), findsNothing);
      expect(find.byKey(const Key('series-other')), findsOneWidget, reason: 'a model in no series has its own choice');

      await tester.tap(find.byKey(const Key('series-XP Plus / SP Plus')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('model-575 DI XP Plus')), findsOneWidget);
      expect(find.byKey(const Key('model-Jivo 245 DI')), findsNothing, reason: 'another series');
      expect(find.byKey(const Key('drive-4WD')), findsNothing, reason: 'asked only after a model');

      await tester.tap(find.byKey(const Key('model-575 DI XP Plus')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('drive-2WD')), findsOneWidget);
      expect(find.byKey(const Key('drive-4WD')), findsOneWidget);

      // Saving without answering is refused on the phone, with no request.
      await tester.ensureVisible(find.byKey(const Key('save-tractor')));
      await tester.tap(find.byKey(const Key('save-tractor')));
      await tester.pumpAndSettle();
      expect(find.text('Choose 2WD or 4WD for your tractor.'), findsOneWidget);
      expect(backend.calls.where((c) => c == 'POST customer/tractors'), isEmpty);

      await tester.tap(find.byKey(const Key('drive-4WD')));
      await tester.pump();
      await tester.enterText(find.byKey(const Key('bought-year')), '2023');
      await tester.ensureVisible(find.byKey(const Key('save-tractor')));
      await tester.tap(find.byKey(const Key('save-tractor')));
      await tester.pumpAndSettle();

      final body = backend.lastBody['POST customer/tractors'] as Map;
      expect(body['tractorModelId'], 'm1');
      expect(body['driveType'], '4WD');
      expect(body['purchaseYear'], 2023);
      // The registration builds the profile: it opens straight away, with nothing retyped.
      expect(backend.calls, contains('GET customer/tractors/t9/profile'));
      expect(find.text('Mahindra 575 DI XP Plus'), findsWidgets);
      expect(find.text('Specifications not yet verified.'), findsWidgets);
    });

    testWidgets('a series that comes in one drive type saves it without asking', (tester) async {
      final backend = _backend({
        'POST customer/tractors': (_) => {'id': 't9'},
        'GET customer/tractors/t9/profile': (_) => sampleTractorProfileJson(),
      });
      await _open(tester, backend);
      await toForm(tester);
      await tester.tap(find.byKey(const Key('brand-Mahindra')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('series-Jivo')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('model-Jivo 245 DI')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('drive-4WD')), findsNothing, reason: 'Jivo is 4WD only: no question');
      await tester.ensureVisible(find.byKey(const Key('save-tractor')));
      await tester.tap(find.byKey(const Key('save-tractor')));
      await tester.pumpAndSettle();
      expect((backend.lastBody['POST customer/tractors'] as Map)['driveType'], '4WD');
    });

    testWidgets('a model in no series is still reachable, and says how the source wrote its name', (tester) async {
      await _open(tester, _backend({}));
      await toForm(tester);
      await tester.tap(find.byKey(const Key('brand-Mahindra')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('series-other')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('model-Old 265')), findsOneWidget);
      expect(find.text('Written as "265" in the source.'), findsOneWidget);
    });
  });

  group('the tractor profile', () {
    final tractor = {'id': 't1', 'displayName': 'Mahindra 575 DI XP Plus', 'brandName': 'Mahindra', 'modelName': '575 DI XP Plus', 'variantName': 'Standard', 'horsepower': 45, 'engineHours': '1280', 'photoUrl': null};

    Future<FakeBackend> openProfile(WidgetTester tester, {Map<String, FakeHandler> extra = const {}}) async {
      final backend = _backend({'GET customer/tractors/t1/profile': (_) => sampleTractorProfileJson(), ...extra}, tractors: [tractor]);
      await _open(tester, backend);
      await tester.tap(find.text('My tractors'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Mahindra 575 DI XP Plus').first);
      await tester.pumpAndSettle();
      return backend;
    }

    testWidgets('opens from the tractor card and says plainly what is not verified', (tester) async {
      await openProfile(tester);
      expect(find.byKey(const Key('intel-overview')), findsOneWidget);
      expect(find.text('Specifications not yet verified.'), findsWidgets);
      expect(find.textContaining('indicative'), findsWidgets);
      expect(find.text('Due now: Engine oil change. See the Maintenance tab.'), findsOneWidget);
      expect(find.text('4WD'), findsOneWidget, reason: 'the drive type the customer chose');
      expect(find.textContaining('XP Plus / SP Plus · 33 to 50 hp'), findsOneWidget);
    });

    testWidgets('engine and fluids: grade, quantity, interval, and a warning that the tie is by similar name', (tester) async {
      await openProfile(tester);
      await tester.tap(find.byKey(const Key('intel-tab-fluids')));
      await tester.pumpAndSettle();
      expect(find.textContaining('15W-40 (API CF-4 / CH-4) · 7.5 litres · change every 250 to 300 hours'), findsOneWidget);
      expect(find.textContaining('11 litres'), findsOneWidget);
      expect(find.text('Similar model name: confirm'), findsOneWidget);
      expect(find.textContaining('Tied to this model by a similar model name'), findsOneWidget);
      expect(find.text('Listed as: 275 DI, 475 DI, 575 DI (Bhumiputra / Sarpanch / XP Plus)'), findsOneWidget);
    });

    testWidgets('parts: OEM, other makers and interchange numbers, approximate price, fit warnings; no estimate button for a customer', (tester) async {
      await openProfile(tester);
      await tester.tap(find.byKey(const Key('intel-tab-parts')));
      await tester.pumpAndSettle();
      expect(find.text('005557147R91'), findsOneWidget);
      expect(find.text('Uno Minda OF5025SP'), findsOneWidget);
      expect(find.text('Elofic EK-6087'), findsOneWidget);
      // A screen reader (and the browser's accessibility tree) must hear the part numbers, not only the headings.
      final semantics = tester.ensureSemantics();
      expect(find.bySemanticsLabel(RegExp(r'^Original \(OEM\): .*005557147R91')), findsOneWidget);
      expect(find.bySemanticsLabel(RegExp(r'^Other makers: .*Uno Minda OF5025SP')), findsOneWidget);
      expect(find.bySemanticsLabel(RegExp(r'^Interchange: .*Elofic EK-6087')), findsOneWidget);
      semantics.dispose();
      expect(find.textContaining('≈ ₹204'), findsOneWidget);
      expect(find.text('Listed for this model'), findsOneWidget, reason: 'the air filter is an exact tie');
      expect(find.text('Verified'), findsOneWidget);
      expect(find.text('Never assume a part fits: check the number on the old part.'), findsOneWidget);
      expect(find.textContaining('Add to estimate'), findsNothing);
    });

    testWidgets('maintenance: reminder with its source, history, and updating the hours sends them to the server', (tester) async {
      final backend = await openProfile(tester, extra: {'PUT customer/tractors/t1/hours': (_) => {'hours': 1300.5, 'duplicate': false, 'flagged': false}});
      await tester.tap(find.byKey(const Key('intel-tab-maintenance')));
      await tester.pumpAndSettle();
      expect(find.text('Due now'), findsOneWidget);
      expect(find.textContaining('Every 250 to 300 hours · last done at 1012.5 h on 2026-12-10 · due at 1262.5 h'), findsOneWidget);
      expect(find.text('Interval from: Oil & coolant chart, row 4'), findsOneWidget);
      expect(find.text('Engine oil changed (15W-40, 7.5 L)'), findsOneWidget);
      expect(find.textContaining('General inspection: no interval has been set yet'), findsOneWidget);

      // The button opens "Update tractor hours" for this tractor, which checks the figure before sending it.
      await tester.tap(find.byKey(const Key('intel-update-hours-2')));
      await tester.pumpAndSettle();
      expect(find.text('Update tractor hours'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('hours-field')), '1200');
      await tester.tap(find.byKey(const Key('hours-submit')));
      await tester.pumpAndSettle();
      expect(find.textContaining('The meter cannot go down'), findsOneWidget, reason: 'hours cannot go down');
      expect(backend.calls.where((c) => c.startsWith('PUT ')), isEmpty);

      await tester.enterText(find.byKey(const Key('hours-field')), '1300.5');
      await tester.tap(find.byKey(const Key('hours-submit')));
      await tester.pumpAndSettle();
      expect((backend.lastBody['PUT customer/tractors/t1/hours'] as Map)['hours'], 1300.5);
    });
  });

  group('Update tractor hours from Home', () {
    const t1 = {'id': 't1', 'displayName': 'Mahindra 575 DI XP Plus', 'registrationNumber': 'RJ14AB1234', 'engineHours': '1280', 'engineHoursUpdatedAt': '2026-11-01T06:00:00.000Z'};
    const t2 = {'id': 't2', 'displayName': 'Swaraj 744 FE', 'engineHours': '0', 'engineHoursUpdatedAt': null};
    Map<String, Object?> reading(double h, {double? prev, bool flagged = false}) => {
      'reading': {'id': 'r9', 'hours': h, 'previousHours': prev, 'deltaHours': prev == null ? null : h - prev, 'at': '2026-12-13T06:00:00.000Z', 'source': 'CUSTOMER', 'origin': 'UPDATE', 'status': 'ACTIVE', 'verification': 'UNVERIFIED', 'flagReason': flagged ? 'big rise' : null},
      'duplicate': false,
      'flagged': flagged,
      'hours': h,
    };

    testWidgets('the button is on Home; choose a tractor, see its last reading, save a new one', (tester) async {
      final backend = _backend({'PUT customer/tractors/t2/hours': (_) => reading(350)}, tractors: [t1, t2]);
      await _open(tester, backend);
      expect(find.byKey(const Key('home-update-hours')), findsOneWidget);
      expect(find.text('1 of your tractors have no reading yet'), findsOneWidget);
      await tester.tap(find.byKey(const Key('home-update-hours')));
      await tester.pumpAndSettle();
      expect(find.text('1. Choose the tractor'), findsOneWidget);
      expect(find.textContaining('Last: 1,280 h'), findsOneWidget);
      expect(find.byKey(const Key('hours-field')), findsNothing, reason: 'nothing to enter before a tractor is chosen');
      await tester.tap(find.byKey(const Key('hours-tractor-t2')));
      await tester.pumpAndSettle();
      expect(find.text('Current Engine Hours (Hours)'), findsOneWidget);
      expect(find.textContaining('not how long you have owned'), findsOneWidget);

      await tester.enterText(find.byKey(const Key('hours-field')), '12.34');
      await tester.tap(find.byKey(const Key('hours-submit')));
      await tester.pumpAndSettle();
      expect(find.textContaining('like 1250 or 1250.5'), findsOneWidget, reason: 'one decimal place at most');
      expect(backend.calls.where((c) => c.startsWith('PUT ')), isEmpty);

      await tester.enterText(find.byKey(const Key('hours-field')), '350');
      await tester.tap(find.byKey(const Key('hours-submit')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('hours-saved')), findsOneWidget);
      final body = backend.lastBody['PUT customer/tractors/t2/hours'] as Map;
      expect(body['hours'], 350);
      expect(body['clientRef'], matches(RegExp(r'^[0-9a-f]{16}$')), reason: 'one id per submission stops double saves');
      expect(body.containsKey('confirm'), isFalse);
    });

    testWidgets('an unusual rise is confirmed in a dialog and sent again with the same id', (tester) async {
      var asked = 0;
      final backend = _backend({
        'PUT customer/tractors/t1/hours': (r) {
          if ((r.data as Map)['confirm'] != true) {
            asked++;
            return const FakeError(422, 'HOURS_CONFIRM_REQUIRED', 'Check the meter', context: {'warning': 'A rise of 3,720 h in 42 days.'});
          }
          return reading(5000, prev: 1280, flagged: true);
        },
      }, tractors: [t1]);
      await _open(tester, backend);
      await tester.tap(find.byKey(const Key('home-update-hours')));
      await tester.pumpAndSettle();
      expect(find.text('Mahindra 575 DI XP Plus'), findsOneWidget, reason: 'the only tractor is chosen for them');
      await tester.enterText(find.byKey(const Key('hours-field')), '5000');
      await tester.tap(find.byKey(const Key('hours-submit')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('hours-confirm-dialog')), findsOneWidget);
      expect(find.text('A rise of 3,720 h in 42 days.'), findsOneWidget);
      final first = (backend.lastBody['PUT customer/tractors/t1/hours'] as Map)['clientRef'];
      await tester.tap(find.byKey(const Key('hours-confirm-yes')));
      await tester.pumpAndSettle();
      expect(asked, 1);
      final second = backend.lastBody['PUT customer/tractors/t1/hours'] as Map;
      expect(second['confirm'], true);
      expect(second['clientRef'], first);
      expect(find.text('Our team may call you to check this reading.'), findsOneWidget);
      expect(find.textContaining('+3,720 h'), findsOneWidget);
    });

    testWidgets('history marks corrected readings and lets the owner correct the latest one', (tester) async {
      final backend = _backend({
        'GET customer/tractors/t1/hours': (_) => {
          'current': {'hours': 1280, 'updatedAt': '2026-11-01T06:00:00.000Z'},
          'correctableReadingId': 'r2',
          'items': [
            {'id': 'r2', 'hours': 1280, 'previousHours': 1000, 'deltaHours': 280, 'at': '2026-11-01T06:00:00.000Z', 'source': 'CUSTOMER', 'origin': 'UPDATE', 'status': 'ACTIVE', 'verification': 'UNVERIFIED'},
            {'id': 'r1', 'hours': 10000, 'at': '2026-10-01T06:00:00.000Z', 'source': 'CUSTOMER', 'origin': 'UPDATE', 'status': 'CORRECTED', 'verification': 'UNVERIFIED'},
            {'id': 'r0', 'hours': 1000, 'at': '2026-09-01T06:00:00.000Z', 'source': 'MECHANIC', 'origin': 'SERVICE', 'status': 'ACTIVE', 'verification': 'VERIFIED'},
          ],
        },
        'POST customer/tractors/t1/hours/r2/correct': (_) => {'correction': {}},
      }, tractors: [t1]);
      await _open(tester, backend);
      await tester.tap(find.byKey(const Key('home-update-hours')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('hours-history')));
      await tester.pumpAndSettle();
      expect(find.text('Corrected'), findsOneWidget);
      expect(find.text('Checked'), findsOneWidget, reason: 'read off the meter by a mechanic');
      expect(find.byKey(const Key('reading-correct')), findsOneWidget, reason: 'only the latest, owner-entered reading');
      await tester.tap(find.byKey(const Key('reading-correct')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const Key('correct-hours')), '900');
      await tester.enterText(find.byKey(const Key('correct-reason')), 'typo');
      await tester.tap(find.byKey(const Key('correct-save')));
      await tester.pumpAndSettle();
      expect(find.textContaining('cannot be lower than the reading before'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('correct-hours')), '1028');
      await tester.tap(find.byKey(const Key('correct-save')));
      await tester.pumpAndSettle();
      expect(backend.lastBody['POST customer/tractors/t1/hours/r2/correct'], {'hours': 1028, 'reason': 'typo'});
    });
  });
}
