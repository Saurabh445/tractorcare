import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tractor_core/testing.dart';
import 'package:tractor_core/tractor_core.dart';

import 'package:customer_app/data/offline_readings.dart';
import 'package:customer_app/features/booking_card.dart';
import 'package:customer_app/features/booking_detail_screen.dart';
import 'package:customer_app/features/feedback_screen.dart';
import 'package:customer_app/features/hours_screen.dart';
import 'package:customer_app/features/pending_readings_card.dart';

/// The design deck's "Next" features on the customer side: rating a job, reading the mechanic's checklist, a photo of
/// the hour meter, and the step bar on a booking card.
const _user = {'id': 'u1', 'role': 'CUSTOMER', 'phone': '+919000000001', 'fullName': 'Ramesh Yadav'};

FakeBackend _backend(Map<String, FakeHandler> extra) => FakeBackend({
      'GET auth/me': (_) => _user,
      'GET public/config': (_) => {'brandName': 'TractorMitra', 'devMode': false, 'paymentsMode': 'simulated'},
      'GET bookings': (_) => {'items': [], 'nextCursor': null},
      ...extra,
    });

Future<void> _pump(WidgetTester tester, FakeBackend backend, Widget home, {List<dynamic> overrides = const []}) async {
  tester.view.physicalSize = const Size(800, 3600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(testScope(role: AppRole.customer, backend: backend, child: MaterialApp(home: home), signedIn: true, overrides: [...overrides]));
  await tester.pumpAndSettle();
}

Map<String, Object?> _booking({String status = 'COMPLETED', bool canReview = false, Map<String, Object?>? review, List<Object?> checklist = const []}) => {
      'id': 'b1',
      'bookingNo': 'BK-2026-000042',
      'status': status,
      'scheduledStart': '2026-12-15T04:30:00.000Z',
      'timeSlot': {'label': 'Morning'},
      'serviceAddress': 'Kherli, Alwar',
      'requestKind': 'REPAIR',
      'requestLabel': 'Tractor repair',
      'tractor': {'displayName': 'Swaraj 744 FE', 'registrationNumber': 'RJ14DM0002'},
      'services': [],
      'customer': {'id': 'c1', 'fullName': 'Ramesh Yadav'},
      'mechanic': {'id': 'm1', 'fullName': 'Suresh Kumar', 'jobsCompleted': 12, 'ratingAvg': '4.5', 'ratingCount': 2},
      'parts': [],
      'timeline': [],
      'quote': null,
      'invoice': null,
      'estimates': [],
      'job': {
        'inspectionStartedAt': '2026-12-15T04:50:00.000Z',
        'inspectionSummary': 'Brakes need adjusting',
        'faultyComponents': [],
        'inspectionChecklist': checklist,
        'progress': [],
      },
      'canReview': canReview,
      'review': review,
    };

void main() {
  testWidgets('a completed job offers "Rate the work", shows the mechanic\'s rating and the inspection checklist', (tester) async {
    await _pump(
      tester,
      _backend({
        'GET bookings/b1': (_) => _booking(canReview: true, checklist: [
              {'item': 'Engine oil level and colour', 'result': 'OK', 'note': null},
              {'item': 'Fuel filter', 'result': 'REPLACE', 'note': 'Clogged'},
            ]),
      }),
      const BookingDetailScreen(id: 'b1'),
    );
    expect(find.byKey(const Key('rate-card')), findsOneWidget);
    expect(find.byKey(const Key('rate-open')), findsOneWidget);
    expect(find.text('4.5 from 2 ratings'), findsOneWidget);
    expect(find.text('Inspection checklist'), findsOneWidget);
    expect(find.text('2 checked · 1 need work'), findsOneWidget);
    expect(find.text('Replace'), findsOneWidget);
    expect(find.text('Clogged'), findsOneWidget);
    // Items that need work come first.
    expect(tester.getTopLeft(find.text('Fuel filter')).dy, lessThan(tester.getTopLeft(find.text('Engine oil level and colour')).dy));
  });

  testWidgets('a rated job shows the rating instead of the button', (tester) async {
    await _pump(
      tester,
      _backend({'GET bookings/b1': (_) => _booking(review: {'rating': 4, 'tags': ['ON_TIME', 'FAIR_PRICE'], 'comment': 'Good work', 'status': 'VISIBLE'})}),
      const BookingDetailScreen(id: 'b1'),
    );
    expect(find.byKey(const Key('rate-card')), findsNothing);
    expect(find.byKey(const Key('review-card')), findsOneWidget);
    expect(find.text('4 of 5'), findsOneWidget);
    expect(find.text('On time'), findsOneWidget);
    expect(find.text('Fair price'), findsOneWidget);
    expect(find.text('“Good work”'), findsOneWidget);
  });

  testWidgets('feedback needs a star rating, then sends the stars, the tags tapped and the words', (tester) async {
    final backend = _backend({'POST bookings/b1/review': (_) => _booking(review: {'rating': 4, 'tags': [], 'status': 'VISIBLE'})});
    await _pump(tester, backend, const FeedbackScreen(bookingId: 'b1', mechanicName: 'Suresh Kumar'));
    expect(find.text("Rate Suresh Kumar's work"), findsOneWidget);

    await tester.tap(find.byKey(const Key('feedback-send')));
    await tester.pumpAndSettle();
    expect(find.text('Tap the stars to give a rating.'), findsOneWidget);
    expect(backend.calls.where((c) => c.startsWith('POST ')), isEmpty);

    await tester.tap(find.byKey(const Key('star-4')));
    await tester.pump();
    expect(find.text('Good'), findsOneWidget);
    await tester.tap(find.byKey(const Key('tag-FAIR_PRICE')));
    await tester.tap(find.byKey(const Key('tag-ON_TIME')));
    await tester.enterText(find.byKey(const Key('feedback-comment')), ' Came early ');
    await tester.tap(find.byKey(const Key('feedback-send')));
    await tester.pumpAndSettle();
    expect(backend.lastBody['POST bookings/b1/review'], {
      'rating': 4,
      'tags': ['ON_TIME', 'FAIR_PRICE'], // in the fixed order, not the order tapped
      'comment': 'Came early',
    });
  });

  testWidgets('a meter photo chosen with the reading is sent once the reading is saved, and shown in the history', (tester) async {
    const t1 = {'id': 't1', 'displayName': 'Swaraj 744 FE', 'engineHours': '1200', 'engineHoursUpdatedAt': '2026-12-10T06:00:00.000Z'};
    Map<String, Object?> reading({String? photo}) => {
          'id': 'r9', 'hours': 1262.5, 'previousHours': 1200, 'deltaHours': 62.5, 'at': '2026-12-13T06:00:00.000Z',
          'source': 'CUSTOMER', 'origin': 'UPDATE', 'status': 'ACTIVE', 'verification': 'UNVERIFIED', 'flagReason': null, 'photoUrl': photo,
        };
    final backend = _backend({
      'GET customer/tractors': (_) => [t1],
      'PUT customer/tractors/t1/hours': (_) => {'reading': reading(), 'duplicate': false, 'flagged': false, 'hours': 1262.5},
      'POST customer/tractors/t1/hours/r9/photo': (_) => {'reading': reading(photo: '/files/f1')},
    });
    await _pump(
      tester,
      backend,
      const UpdateHoursScreen(tractorId: 't1'),
      overrides: [
        photoPickerProvider.overrideWithValue((_) async => PickedPhoto(bytes: Uint8List.fromList([137, 80, 78, 71, 1, 2, 3]), name: 'meter.png', contentType: 'image/png')),
      ],
    );
    await tester.tap(find.byKey(const Key('hours-photo')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('hours-photo-added')), findsOneWidget);
    expect(backend.calls.where((c) => c.contains('/photo')), isEmpty, reason: 'nothing is sent before the reading is saved');

    await tester.enterText(find.byKey(const Key('hours-field')), '1262.5');
    await tester.tap(find.byKey(const Key('hours-submit')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('hours-saved')), findsOneWidget);
    expect(backend.calls, contains('POST customer/tractors/t1/hours/r9/photo'));
    expect(find.byKey(const Key('hours-photo-saved')), findsOneWidget);
  });

  testWidgets('a failed meter photo keeps the reading and offers to send it again', (tester) async {
    const t1 = {'id': 't1', 'displayName': 'Swaraj 744 FE', 'engineHours': '1200', 'engineHoursUpdatedAt': '2026-12-10T06:00:00.000Z'};
    var attempts = 0;
    final reading = {
      'id': 'r9', 'hours': 1262.5, 'previousHours': 1200, 'deltaHours': 62.5, 'at': '2026-12-13T06:00:00.000Z',
      'source': 'CUSTOMER', 'origin': 'UPDATE', 'status': 'ACTIVE', 'verification': 'UNVERIFIED', 'flagReason': null, 'photoUrl': null,
    };
    final backend = _backend({
      'GET customer/tractors': (_) => [t1],
      'PUT customer/tractors/t1/hours': (_) => {'reading': reading, 'duplicate': false, 'flagged': false, 'hours': 1262.5},
      'POST customer/tractors/t1/hours/r9/photo': (_) {
        attempts++;
        if (attempts == 1) return const FakeError(503, 'UNAVAILABLE', 'Try again');
        return {'reading': {...reading, 'photoUrl': '/files/f1'}};
      },
    });
    await _pump(
      tester,
      backend,
      const UpdateHoursScreen(tractorId: 't1'),
      overrides: [
        photoPickerProvider.overrideWithValue((_) async => PickedPhoto(bytes: Uint8List.fromList([137, 80, 78, 71, 1, 2, 3]), name: 'meter.png', contentType: 'image/png')),
      ],
    );
    await tester.tap(find.byKey(const Key('hours-photo')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('hours-field')), '1262.5');
    await tester.tap(find.byKey(const Key('hours-submit')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('hours-saved')), findsOneWidget);
    expect(find.text('The reading is saved, but the meter photo could not be sent.'), findsOneWidget);
    await tester.tap(find.byKey(const Key('hours-photo-retry')));
    await tester.pumpAndSettle();
    expect(attempts, 2);
    expect(find.byKey(const Key('hours-photo-saved')), findsOneWidget);
  });

  testWidgets('a booking card shows a step bar, except when cancelled', (tester) async {
    BookingSummary summary(String status) => BookingSummary.fromJson({
          'id': 'b1', 'bookingNo': 'BK-1', 'status': status, 'requestKind': 'SERVICING', 'requestLabel': 'Tractor servicing',
          'scheduledStart': '2026-12-15T04:30:00.000Z', 'slotLabel': 'Morning', 'tractorName': 'Swaraj 744 FE', 'services': ['Standard service'],
          'mechanicName': 'Suresh Kumar', 'quotedTotal': null, 'invoiceTotal': null,
        });
    await _pump(tester, _backend({}), Scaffold(body: Column(children: [BookingCard(booking: summary('EN_ROUTE')), BookingCard(booking: summary('CANCELLED'))])));
    expect(find.byKey(const Key('booking-step-bar')), findsOneWidget);
    expect(find.byWidgetPredicate((w) => w is Semantics && w.properties.label == 'Step 5 of 14'), findsOneWidget);
  });

  testWidgets('on the way, the booking shows the mechanic on a map with the distance, or says the map is coming', (tester) async {
    mapTilesEnabled = false; // no network tiles in a test
    Map<String, Object?> onTheWay(Map<String, Object?>? live) {
      final b = _booking(status: 'EN_ROUTE');
      return {...b, 'serviceLat': 27.5, 'serviceLng': 76.6, 'job': {...(b['job'] as Map<String, Object?>), 'liveLocation': live}};
    }
    var live = <String, Object?>{'lat': 27.6, 'lng': 76.6, 'accuracyM': 10, 'at': DateTime.now().toUtc().toIso8601String()};
    Map<String, Object?>? current = live;
    await _pump(tester, _backend({'GET bookings/b1': (_) => onTheWay(current)}), const BookingDetailScreen(id: 'b1'));
    expect(find.byKey(const Key('live-map')), findsOneWidget);
    expect(find.text('Suresh Kumar is on the way'), findsOneWidget);
    expect(find.byKey(const Key('live-distance')), findsOneWidget);
    expect((tester.widget<Text>(find.byKey(const Key('live-distance'))).data), matches(RegExp(r'^About 11(\.\d)? km away')));
    expect(find.text('Updated just now'), findsOneWidget);

    current = null;
    await tester.pump(const Duration(seconds: 7));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('live-map')), findsNothing);
    expect(find.byKey(const Key('live-map-waiting')), findsOneWidget);
  });

  group('readings typed without internet', () {
    const t1 = {'id': 't1', 'displayName': 'Swaraj 744 FE', 'engineHours': '1200', 'engineHoursUpdatedAt': '2026-12-10T06:00:00.000Z'};
    Map<String, Object?> saved() => {
          'reading': {'id': 'r9', 'hours': 1262.5, 'previousHours': 1200, 'deltaHours': 62.5, 'at': '2026-12-13T06:00:00.000Z', 'source': 'CUSTOMER', 'origin': 'UPDATE', 'status': 'ACTIVE', 'verification': 'UNVERIFIED'},
          'duplicate': false, 'flagged': false, 'hours': 1262.5,
        };

    testWidgets('are kept on the phone and sent later with the same id', (tester) async {
      final store = MemoryPendingStore();
      var online = false;
      final backend = _backend({
        'GET customer/tractors': (_) => [t1],
        'PUT customer/tractors/t1/hours': (_) => online ? saved() : throw StateError('no network'),
      });
      await _pump(tester, backend, const UpdateHoursScreen(tractorId: 't1'), overrides: [pendingStoreProvider.overrideWithValue(store)]);
      await tester.enterText(find.byKey(const Key('hours-field')), '1262.5');
      await tester.tap(find.byKey(const Key('hours-submit')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('hours-queued')), findsOneWidget);
      expect(find.text('Saved on your phone'), findsOneWidget);
      final firstRef = (backend.lastBody['PUT customer/tractors/t1/hours'] as Map)['clientRef'];
      expect(store.value, contains('"clientRef":"$firstRef"'));

      // Home shows it waiting; once online, "Send now" sends it with the same id and it disappears.
      await _pump(tester, backend, const Scaffold(body: SingleChildScrollView(child: PendingReadingsCard())), overrides: [pendingStoreProvider.overrideWithValue(store)]);
      expect(find.byKey(const Key('pending-readings')), findsOneWidget);
      expect(find.textContaining('1 waiting for internet'), findsOneWidget);
      online = true;
      await tester.tap(find.byKey(const Key('pending-send-now')));
      await tester.pumpAndSettle();
      expect((backend.lastBody['PUT customer/tractors/t1/hours'] as Map)['clientRef'], firstRef);
      expect(find.byKey(const Key('pending-readings')), findsNothing);
      expect(store.value, isNull);
    });

    testWidgets('an unusual rise waits for the owner\'s yes; a refused one can be removed', (tester) async {
      final store = MemoryPendingStore()
        ..value = '[{"tractorId":"t1","tractorName":"Swaraj 744 FE","hours":9999,"clientRef":"aaaa","savedAt":"2026-12-13T05:00:00.000Z"},'
            '{"tractorId":"t1","tractorName":"Swaraj 744 FE","hours":10,"clientRef":"bbbb","savedAt":"2026-12-13T05:01:00.000Z"}]';
      final backend = _backend({
        'GET customer/tractors': (_) => [t1],
        'PUT customer/tractors/t1/hours': (r) {
          final b = r.data as Map;
          if (b['hours'] == 10) return const FakeError(422, 'ENGINE_HOURS_LOWER', 'Lower than the last reading');
          return b['confirm'] == true ? saved() : const FakeError(422, 'HOURS_CONFIRM_REQUIRED', 'Unusual rise');
        },
      });
      await _pump(tester, backend, const Scaffold(body: SingleChildScrollView(child: PendingReadingsCard())), overrides: [pendingStoreProvider.overrideWithValue(store)]);
      expect(find.byKey(const Key('pending-confirm-aaaa')), findsOneWidget);
      expect(find.text('Lower than the last reading'), findsOneWidget);
      expect(find.byKey(const Key('pending-confirm-bbbb')), findsNothing);

      await tester.tap(find.byKey(const Key('pending-confirm-aaaa')));
      await tester.pumpAndSettle();
      expect((backend.lastBody['PUT customer/tractors/t1/hours'] as Map)['confirm'], true);
      expect(find.byKey(const Key('pending-aaaa')), findsNothing);

      await tester.tap(find.byKey(const Key('pending-discard-bbbb')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('pending-readings')), findsNothing);
      expect(store.value, isNull);
    });
  });
}
