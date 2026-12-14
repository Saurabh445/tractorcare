import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tractor_core/testing.dart';
import 'package:tractor_core/tractor_core.dart';

import 'package:mechanic_app/features/job_detail_screen.dart';

const _config = {'brandName': 'TractorMitra', 'devMode': false, 'paymentsMode': 'simulated'};

/// A job as the mechanic gets it after the admin assigned it: the booking plus the customer's tractor profile.
Map<String, Object?> _job({String status = 'INSPECTING', Map<String, Object?>? profile}) => {
  'id': 'b1',
  'bookingNo': 'BK-2026-000020',
  'status': status,
  'scheduledStart': '2026-12-15T04:30:00.000Z',
  'timeSlot': {'label': 'Morning'},
  'serviceAddress': 'Near the water tank, Sikar',
  'requestKind': 'REPAIR',
  'requestLabel': 'Tractor repair',
  'customerNotes': 'Routine service',
  'tractor': {'displayName': 'Mahindra 575 DI XP Plus', 'horsepower': 45, 'engineHours': '1280', 'photoUrl': null},
  'technicalSheet': null,
  'tractorIntelligence': profile ?? sampleTractorProfileJson(),
  'services': [],
  'customer': {'id': 'c1', 'fullName': 'Ramesh Yadav', 'phone': '+919000000001'},
  'mechanic': {'id': 'm1', 'fullName': 'Suresh Kumar'},
  'parts': [],
  'timeline': [],
  'quote': null,
  'invoice': null,
  'job': {'mechanicConfirmedAt': null},
};

Map<String, Object?> _found() => {
  'items': [
    {...((sampleTractorProfileJson()['filters'] as List)[0] as Map<String, Object?>), 'models': [{'modelId': 'm1', 'brand': 'Mahindra', 'name': '575 DI XP Plus', 'tier': 'FAMILY'}], 'unmatchedTokens': ['B275']},
  ],
  'total': 1,
  'page': 1,
  'pageSize': 20,
  'notice': 'Approximate retail price from the supplied list. Not a quotation.',
};

Future<FakeBackend> _open(WidgetTester tester, Map<String, Object?> job, [Map<String, FakeHandler> more = const {}]) async {
  tester.view.physicalSize = const Size(800, 3600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  final backend = FakeBackend({
    'GET public/config': (_) => _config,
    'GET mechanic/jobs/b1': (_) => job,
    'GET mechanic/jobs': (_) => {'items': <Object?>[], 'nextCursor': null},
    ...more,
  });
  await tester.pumpWidget(testScope(role: AppRole.mechanic, backend: backend, child: const MaterialApp(home: JobDetailScreen(id: 'b1')), signedIn: true));
  await tester.pumpAndSettle();
  return backend;
}

Future<void> _openIntelligence(WidgetTester tester) async {
  await tester.ensureVisible(find.byKey(const Key('open-intelligence')));
  await tester.tap(find.byKey(const Key('open-intelligence')));
  await tester.pumpAndSettle();
}

void main() {
  group('the Tractor Intelligence section of an assigned job', () {
    testWidgets('the job shows a dedicated section with the tractor, what is not verified and what is due', (tester) async {
      await _open(tester, _job());
      expect(find.text('Tractor Intelligence'), findsOneWidget);
      expect(find.text('Mahindra 575 DI XP Plus'), findsWidgets);
      expect(find.textContaining('specifications not verified'), findsOneWidget);
      expect(find.textContaining('1 service job due'), findsOneWidget);
      expect(find.textContaining('2 compatible filters'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('a tractor that is not in the catalogue falls back to the plain specification card', (tester) async {
      await _open(tester, {..._job(), 'tractorIntelligence': null, 'technicalSheet': null});
      expect(find.byKey(const Key('open-intelligence')), findsNothing);
      expect(find.textContaining('not in our catalogue'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('A overview, B engine and fluids, C parts and filters, D maintenance: the same data the customer sees', (tester) async {
      await _open(tester, _job());
      await _openIntelligence(tester);

      // A
      expect(find.text('Specifications not yet verified.'), findsWidgets);
      expect(find.text('4WD'), findsOneWidget);
      expect(find.textContaining('XP Plus / SP Plus · 33 to 50 hp'), findsOneWidget);
      // B
      await tester.tap(find.byKey(const Key('intel-tab-fluids')));
      await tester.pumpAndSettle();
      expect(find.textContaining('15W-40 (API CF-4 / CH-4) · 7.5 litres · change every 250 to 300 hours'), findsOneWidget);
      expect(find.textContaining('11 litres'), findsOneWidget);
      expect(find.text('Similar model name: confirm'), findsOneWidget);
      // C
      await tester.tap(find.byKey(const Key('intel-tab-parts')));
      await tester.pumpAndSettle();
      expect(find.text('005557147R91'), findsOneWidget);
      expect(find.text('Uno Minda OF5025SP'), findsOneWidget);
      expect(find.text('Elofic EK-6087'), findsOneWidget);
      expect(find.textContaining('≈ ₹204'), findsOneWidget);
      expect(find.text('Listed for this model'), findsOneWidget);
      // D
      await tester.tap(find.byKey(const Key('intel-tab-maintenance')));
      await tester.pumpAndSettle();
      expect(find.text('Due now'), findsOneWidget);
      expect(find.text('Engine oil changed (15W-40, 7.5 L)'), findsOneWidget, reason: 'previous service records');
      expect(find.textContaining('Before fitting: Match the thread and gasket size'), findsOneWidget, reason: 'fitment precautions');
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('"Add to estimate" opens the builder with the catalogue part, and the estimate carries it', (tester) async {
      final backend = await _open(tester, _job(), {'POST mechanic/jobs/b1/estimate': (_) => _job(status: 'AWAITING_APPROVAL')});
      await _openIntelligence(tester);
      await tester.tap(find.byKey(const Key('intel-tab-parts')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('add-part-f1')));
      await tester.pumpAndSettle();

      expect(find.text('Estimate for the customer'), findsOneWidget);
      expect(tester.widget<TextField>(find.byKey(const Key('line-0-description'))).controller!.text, 'Engine oil filter, Spin-on (OEM 005557147R91)');
      expect(tester.widget<TextField>(find.byKey(const Key('line-0-price'))).controller!.text, '204.00');
      expect(find.text('From the parts list. The price is approximate: set the real price.'), findsOneWidget);

      await tester.enterText(find.byKey(const Key('line-0-price')), '210');
      await tester.pump();
      await tester.tap(find.byKey(const Key('send-estimate')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Send estimate'));
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 200));
      }
      final items = (backend.lastBody['POST mechanic/jobs/b1/estimate'] as Map)['items'] as List;
      expect(items.first, {'type': 'PART', 'description': 'Engine oil filter, Spin-on (OEM 005557147R91)', 'quantity': 1.0, 'unitPrice': '210.00', 'sparePartId': 'p1'});
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('no "Add to estimate" before the mechanic has started inspecting', (tester) async {
      await _open(tester, _job(status: 'ASSIGNED'));
      await _openIntelligence(tester);
      await tester.tap(find.byKey(const Key('intel-tab-parts')));
      await tester.pumpAndSettle();
      expect(find.text('005557147R91'), findsOneWidget);
      expect(find.textContaining('Add to estimate'), findsNothing);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('the finder searches by part number and brand, filters by kind, and starts on this tractor\'s parts', (tester) async {
      final queries = <Map<String, dynamic>>[];
      await _open(tester, _job(), {
        'GET mechanic/spare-parts': (o) {
          queries.add(Map<String, dynamic>.from(o.queryParameters));
          return _found();
        },
      });
      await _openIntelligence(tester);
      await tester.tap(find.byKey(const Key('intel-tab-parts')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('intel-find-parts')));
      await tester.pumpAndSettle();

      expect(queries.first['modelId'], 'm1', reason: 'it starts on the parts listed for this tractor');
      expect(find.text('1 result'), findsOneWidget);
      expect(find.text('Also names (not in our catalogue): B275'), findsOneWidget);
      expect(find.text('Also listed for: Mahindra 575 DI XP Plus'), findsOneWidget);

      await tester.enterText(find.byKey(const Key('finder-q')), 'OF5025SP');
      await tester.tap(find.byKey(const Key('finder-search')));
      await tester.pumpAndSettle();
      expect(queries.last['q'], 'OF5025SP');

      await tester.tap(find.byKey(const Key('finder-cat-AIR')));
      await tester.pumpAndSettle();
      expect(queries.last['category'], 'AIR');

      await tester.tap(find.byKey(const Key('finder-only-model')));
      await tester.pumpAndSettle();
      expect(queries.last.containsKey('modelId'), isFalse, reason: 'switched off: search every tractor');
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('the estimate builder can search for a compatible part and add it', (tester) async {
      final backend = await _open(tester, _job(), {
        'GET mechanic/spare-parts': (_) => _found(),
        'POST mechanic/jobs/b1/estimate': (_) => _job(status: 'AWAITING_APPROVAL'),
      });
      await tester.tap(find.byKey(const Key('step-estimate')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('find-part')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('add-part-f1')));
      await tester.pumpAndSettle();
      expect(find.text('Estimate for the customer'), findsOneWidget);
      expect(find.byKey(const Key('line-1-from-list')), findsOneWidget, reason: 'it follows the labour line');
      await tester.enterText(find.byKey(const Key('line-0-description')), 'Service labour');
      await tester.enterText(find.byKey(const Key('line-0-price')), '300');
      await tester.enterText(find.byKey(const Key('line-1-price')), '204');
      await tester.pump();
      await tester.tap(find.byKey(const Key('send-estimate')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Send estimate'));
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 200));
      }
      final items = (backend.lastBody['POST mechanic/jobs/b1/estimate'] as Map)['items'] as List;
      expect(items.map((i) => (i as Map)['sparePartId']), [null, 'p1']);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('the mechanic updates the hours (never down) and records what was replaced', (tester) async {
      final backend = await _open(tester, _job(), {
        'PUT mechanic/jobs/b1/tractor-hours': (_) => {'hours': 1290.5},
        'POST mechanic/jobs/b1/service-records': (_) => {'id': 'r2'},
      });
      await _openIntelligence(tester);
      await tester.tap(find.byKey(const Key('intel-tab-maintenance')));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('intel-update-hours-2')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const Key('hours-input')), '1200');
      await tester.tap(find.byKey(const Key('hours-save')));
      await tester.pumpAndSettle();
      expect(find.textContaining('lower than the 1280 hours'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('hours-input')), '1290.5');
      await tester.tap(find.byKey(const Key('hours-save')));
      await tester.pumpAndSettle();
      expect((backend.lastBody['PUT mechanic/jobs/b1/tractor-hours'] as Map)['hours'], 1290.5);

      await tester.tap(find.byKey(const Key('intel-record-service')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('record-save')));
      await tester.pumpAndSettle();
      expect(find.text('Say what was done.'), findsOneWidget);
      await tester.tap(find.byKey(const Key('task-OIL_FILTER')));
      await tester.pump();
      await tester.enterText(find.byKey(const Key('record-part')), '005557147R91');
      await tester.tap(find.byKey(const Key('record-save')));
      await tester.pumpAndSettle();
      expect(backend.lastBody['POST mechanic/jobs/b1/service-records'], {'task': 'OIL_FILTER', 'description': 'Engine oil filter', 'partNumber': '005557147R91'});
      await tester.pumpWidget(const SizedBox());
    });
  });
}
