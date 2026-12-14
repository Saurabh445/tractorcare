import 'dart:typed_data';

import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tractor_core/testing.dart';
import 'package:tractor_core/tractor_core.dart';

import 'package:mechanic_app/app.dart';
import 'package:mechanic_app/data/models.dart';
import 'package:mechanic_app/features/job_detail_screen.dart';

const _config = {
  'brandName': 'TractorMitra',
  'devMode': false,
  'paymentsMode': 'simulated',
};

const _mechanic = {
  'id': 'm1',
  'role': 'MECHANIC',
  'phone': '+919000000101',
  'fullName': 'Suresh Kumar',
  'mechanicApprovalStatus': 'APPROVED',
};

Map<String, Object?> _job({
  String status = 'ASSIGNED',
  Map<String, Object?>? job,
  String requestKind = 'REPAIR',
  String requestLabel = 'Tractor repair',
  Object? sheet = 'default',
}) => {
  'id': 'b1',
  'bookingNo': 'BK-2026-000020',
  'status': status,
  'scheduledStart': '2026-12-15T04:30:00.000Z',
  'timeSlot': {'label': 'Morning'},
  'serviceAddress': 'Near the water tank, Sikar',
  'serviceLat': 27.6,
  'serviceLng': 75.1,
  'requestKind': requestKind,
  'requestLabel': requestLabel,
  'customerNotes': 'Engine heats up after an hour',
  'tractor': {
    'displayName': 'Mahindra 575 DI',
    'registrationNumber': 'RJ14AB1234',
    'horsepower': 45,
    // A 4WD tractor with no catalogue version attached: the customer's own choice is all there is to show.
    'variantName': null,
    'driveType': '4WD',
    'manufacturingYear': 2021,
    'purchaseYear': 2022,
    'ageYears': 4,
    'engineHours': '820',
    'photoUrl': null,
  },
  'technicalSheet': sheet == 'default'
      ? {
          'model': {
            'brand': 'Mahindra',
            'name': '575 DI',
            'horsepower': 45,
            'imageUrl': null,
          },
          'variant': {'name': '2WD', 'driveType': '2WD'},
          'spec': {
            'isVerified': false,
            'source': 'Compiled by hand',
            'groups': [
              {
                'title': 'Engine',
                'rows': [
                  {'label': 'Rated power', 'value': '45 hp'},
                ],
              },
            ],
          },
          'compatibleParts': [
            {
              'id': 'p1',
              'name': 'Oil filter',
              'partNumber': 'OF-1',
              'brand': 'Acme',
            },
          ],
        }
      : sheet,
  'services': [],
  'customer': {
    'id': 'c1',
    'fullName': 'Ramesh Yadav',
    'phone': '+919000000001',
  },
  'mechanic': {'id': 'm1', 'fullName': 'Suresh Kumar'},
  'parts': [],
  'timeline': [],
  'quote': null,
  'invoice': null,
  'job': job ?? {'mechanicConfirmedAt': null},
};

void main() {
  testWidgets(
    'signed-out mechanic sees the mechanic login, not the customer one',
    (tester) async {
      final backend = FakeBackend({'GET public/config': (_) => _config});
      await tester.pumpWidget(
        testScope(
          role: AppRole.mechanic,
          backend: backend,
          child: const MechanicApp(),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Get tractor repair jobs near you'), findsOneWidget);
      expect(find.byKey(const Key('phone-field')), findsOneWidget);
    },
  );

  testWidgets(
    'the grey example digits are only an example: an empty box is explained, a typed number is sent with +91',
    (tester) async {
      final backend = FakeBackend({
        'GET public/config': (_) => _config,
        'POST auth/otp/request': (_) => {
          'resendAfterSeconds': 30,
          'expiresInSeconds': 300,
        },
      });
      await tester.pumpWidget(
        testScope(
          role: AppRole.mechanic,
          backend: backend,
          child: const MechanicApp(),
        ),
      );
      await tester.pumpAndSettle();

      // Nothing typed: the box shows an example, which is not a number.
      expect(find.text('e.g. 98765 43210'), findsOneWidget);
      await tester.tap(find.byKey(const Key('send-code')));
      await tester.pump();
      expect(find.text('Enter your 10-digit mobile number.'), findsOneWidget);
      expect(backend.calls.where((c) => c.contains('otp/request')), isEmpty);

      // The demo mechanic's number, typed plainly: +91 is put in front and the code screen opens.
      await tester.enterText(
        find.byKey(const Key('phone-field')),
        '9876543210',
      );
      await tester.tap(find.byKey(const Key('send-code')));
      await tester.pump(const Duration(milliseconds: 300));
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.byKey(const Key('code-field')), findsOneWidget);
      expect(
        (backend.lastBody['POST auth/otp/request'] as Map)['phone'],
        '+919876543210',
      );
    },
  );

  testWidgets('a verified mechanic code is sent with app=mechanic', (
    tester,
  ) async {
    final backend = FakeBackend({
      'GET public/config': (_) => _config,
      'POST auth/otp/request': (_) => {
        'resendAfterSeconds': 30,
        'expiresInSeconds': 300,
      },
      'POST auth/otp/verify': (_) =>
          const FakeError(401, 'INVALID_OTP', 'Invalid or expired code'),
    });
    await tester.pumpWidget(
      testScope(
        role: AppRole.mechanic,
        backend: backend,
        child: const MechanicApp(),
      ),
    );
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('phone-field')), '9000000101');
    await tester.tap(find.byKey(const Key('send-code')));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.enterText(find.byKey(const Key('code-field')), '123456');
    await tester.tap(find.byKey(const Key('verify-code')));
    await tester.pump(const Duration(milliseconds: 300));

    expect(
      (backend.lastBody['POST auth/otp/verify'] as Map)['app'],
      'mechanic',
    );
  });

  testWidgets(
    'a new assignment shows as a notification, a badge and a job card',
    (tester) async {
      tester.view.physicalSize = const Size(800, 2400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final backend = FakeBackend({
        'GET auth/me': (_) => _mechanic,
        'GET public/config': (_) => _config,
        'GET mechanic/profile': (_) => {
          'fullName': 'Suresh Kumar',
          'approvalStatus': 'APPROVED',
          'isAvailable': true,
          'ratingAvg': '0',
          'ratingCount': 0,
          'jobsCompleted': 0,
          'skills': [
            {'id': 's1', 'name': 'Engine'},
          ],
          'serviceArea': {
            'label': 'Sikar',
            'centerLat': 27.6,
            'centerLng': 75.1,
            'radiusKm': 30,
          },
        },
        'GET mechanic/offers': (_) => [],
        'GET mechanic/jobs': (_) => {
          'items': [
            {
              'id': 'b1',
              'bookingNo': 'BK-2026-000020',
              'status': 'ASSIGNED',
              'scheduledStart': '2026-12-15T04:30:00.000Z',
              'slotLabel': 'Morning',
              'serviceAddress': 'Sikar',
              'tractorName': 'Mahindra 575 DI',
              'services': [],
              'requestKind': 'REPAIR',
              'requestLabel': 'Tractor repair',
              'customerName': 'Ramesh Yadav',
            },
          ],
          'nextCursor': null,
        },
        'GET me/notifications': (_) => {
          'unreadCount': 1,
          'items': [
            {
              'id': 'n1',
              'type': 'JOB_ASSIGNED',
              'title': 'New job assigned to you',
              'body': 'BK-2026-000020: Tractor repair for Ramesh Yadav.',
              'data': {'bookingId': 'b1', 'bookingNo': 'BK-2026-000020'},
              'isRead': false,
              'createdAt': '2026-12-08T10:00:00.000Z',
            },
          ],
        },
      });
      await tester.pumpWidget(
        testScope(
          role: AppRole.mechanic,
          backend: backend,
          child: const MechanicApp(),
          signedIn: true,
        ),
      );
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 200));
      }

      expect(
        find.text('New job assigned to you'),
        findsOneWidget,
        reason: 'the assignment is announced on the jobs screen',
      );
      expect(
        find.text('Tractor repair'),
        findsOneWidget,
        reason: 'a job with no services is titled by what it is',
      );
      expect(find.text('Jobs assigned to you'), findsOneWidget);
      expect(
        find.text('New job offers'),
        findsNothing,
        reason: 'with manual assignment there are no offers to show',
      );
      expect(
        find.text('1'),
        findsWidgets,
        reason: 'the Jobs tab shows one unread',
      );

      await tester.tap(find.byKey(const Key('dismiss-n1')));
      await tester.pump(const Duration(milliseconds: 200));
      expect(backend.calls, contains('POST me/notifications/n1/read'));

      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'five unread messages show as three cards on Jobs, and "See all" opens the full list from the bell too',
    (tester) async {
      tester.view.physicalSize = const Size(800, 2400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final backend = FakeBackend({
        'GET auth/me': (_) => _mechanic,
        'GET public/config': (_) => _config,
        'GET mechanic/profile': (_) => {
          'fullName': 'Suresh Kumar',
          'approvalStatus': 'APPROVED',
          'isAvailable': true,
          'ratingAvg': '0',
          'ratingCount': 0,
          'jobsCompleted': 0,
          'skills': [
            {'id': 's1', 'name': 'Engine'},
          ],
          'serviceArea': {
            'label': 'Sikar',
            'centerLat': 27.6,
            'centerLng': 75.1,
            'radiusKm': 30,
          },
        },
        'GET mechanic/offers': (_) => [],
        'GET mechanic/jobs': (_) => {'items': [], 'nextCursor': null},
        'GET me/notifications': (_) => {
          'unreadCount': 5,
          'items': [
            for (var i = 1; i <= 5; i++)
              {
                'id': 'n$i',
                'type': i == 1 ? 'JOB_REMOVED' : 'ESTIMATE_APPROVED',
                'title': 'Message $i',
                'body': 'Body $i',
                'data': {'bookingId': 'b$i'},
                'isRead': false,
                'createdAt': '2026-12-08T10:0$i:00.000Z',
              },
          ],
        },
      });
      await tester.pumpWidget(
        testScope(
          role: AppRole.mechanic,
          backend: backend,
          child: const MechanicApp(),
          signedIn: true,
        ),
      );
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 200));
      }

      expect(
        find.byTooltip('Notifications, 5 unread'),
        findsOneWidget,
        reason: 'the bell counts all five',
      );
      expect(find.byKey(const Key('dismiss-n1')), findsOneWidget);
      expect(find.byKey(const Key('dismiss-n3')), findsOneWidget);
      expect(
        find.byKey(const Key('dismiss-n4')),
        findsNothing,
        reason: 'only three become cards',
      );
      expect(
        find.byKey(const Key('open-n1')),
        findsNothing,
        reason: 'a job taken away cannot be opened',
      );
      expect(
        find.byKey(const Key('open-n2')),
        findsOneWidget,
        reason: 'any other message about a booking can',
      );
      expect(find.text('See all 5'), findsOneWidget);

      await tester.tap(find.byKey(const Key('see-all-notifications')));
      await tester.pump(const Duration(milliseconds: 400));
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 200));
      }
      expect(
        find.text('Notifications'),
        findsOneWidget,
        reason: 'the full list',
      );
      expect(
        find.text('Message 5'),
        findsOneWidget,
        reason: 'all five are in the full list',
      );
      expect(find.byKey(const Key('mark-all-read')), findsOneWidget);

      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'the job page gives the mechanic the customer, the tractor, its specification and the parts that fit',
    (tester) async {
      tester.view.physicalSize = const Size(800, 3600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final backend = FakeBackend({
        'GET public/config': (_) => _config,
        'GET mechanic/jobs/b1': (_) => _job(),
      });
      await tester.pumpWidget(
        testScope(
          role: AppRole.mechanic,
          backend: backend,
          child: const MaterialApp(home: JobDetailScreen(id: 'b1')),
          signedIn: true,
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Ramesh Yadav'), findsOneWidget);
      expect(
        find.text('Engine heats up after an hour'),
        findsOneWidget,
        reason: 'what the customer wrote',
      );
      expect(find.text('Near the water tank, Sikar'), findsOneWidget);
      expect(
        find.byKey(const Key('open-map')),
        findsOneWidget,
        reason: 'the customer shared a location',
      );
      expect(find.text('Bought 2022, 4 years old'), findsOneWidget);
      expect(find.text('820'), findsOneWidget, reason: 'engine hours');
      // The customer is told "the mechanic needs to know which yours is": the job page says it.
      expect(find.text('Drive'), findsOneWidget);
      expect(find.text('4WD'), findsOneWidget, reason: 'the 2WD / 4WD the customer chose');
      expect(
        find.text('The customer has not added a photo of the tractor.'),
        findsOneWidget,
      );
      // The specification is one tap away and says it is unverified.
      await tester.tap(find.byKey(const Key('spec-tile')));
      await tester.pumpAndSettle();
      expect(
        find.textContaining('Not verified. These figures'),
        findsOneWidget,
      );
      expect(
        find.text('Rated power'),
        findsOneWidget,
        reason: 'a row of the specification',
      );
      expect(find.text('Oil filter'), findsOneWidget);
      expect(find.text('OF-1 · Acme'), findsOneWidget);
      // Nothing was priced, and the page does not pretend otherwise.
      expect(find.textContaining('No price is agreed yet'), findsOneWidget);

      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'the mechanic can confirm the visit with the customer, with a note',
    (tester) async {
      tester.view.physicalSize = const Size(800, 3600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final backend = FakeBackend({
        'GET public/config': (_) => _config,
        'GET mechanic/jobs/b1': (_) => _job(),
        'POST mechanic/jobs/b1/confirm': (_) => _job(
          job: {
            'mechanicConfirmedAt': '2026-12-08T10:05:00.000Z',
            'mechanicConfirmNote': 'Arriving at 10',
          },
        ),
      });
      await tester.pumpWidget(
        testScope(
          role: AppRole.mechanic,
          backend: backend,
          child: const MaterialApp(home: JobDetailScreen(id: 'b1')),
          signedIn: true,
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('step-confirm')),
        findsOneWidget,
        reason: 'an assigned job asks for the customer call first',
      );
      // The button shows a spinner while its action runs, which never settles, so step time by hand.
      await tester.tap(find.byKey(const Key('step-confirm')));
      for (var i = 0; i < 5; i++) {
        await tester.pump(const Duration(milliseconds: 200));
      }
      await tester.enterText(
        find.byKey(const Key('confirm-note')),
        'Arriving at 10',
      );
      await tester.tap(find.byKey(const Key('confirm-yes')));
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 200));
      }

      expect(backend.calls, contains('POST mechanic/jobs/b1/confirm'));
      expect(
        (backend.lastBody['POST mechanic/jobs/b1/confirm'] as Map)['note'],
        'Arriving at 10',
      );

      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'the mechanic can turn an assigned job down, but only with a reason',
    (tester) async {
      tester.view.physicalSize = const Size(800, 3600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final backend = FakeBackend({
        'GET public/config': (_) => _config,
        'GET mechanic/jobs/b1': (_) => _job(),
        'GET mechanic/jobs': (_) => {'items': <Object?>[], 'nextCursor': null},
        'POST mechanic/jobs/b1/reject': (_) => {
          'rejected': true,
          'bookingId': 'b1',
        },
      });
      await tester.pumpWidget(
        testScope(
          role: AppRole.mechanic,
          backend: backend,
          child: const MaterialApp(home: JobDetailScreen(id: 'b1')),
          signedIn: true,
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('step-reject')),
        findsOneWidget,
        reason: 'an assigned job can be turned down',
      );
      await tester.tap(find.byKey(const Key('step-reject')));
      await tester.pumpAndSettle();

      // No reason, no request.
      await tester.tap(find.byKey(const Key('reject-yes')));
      await tester.pumpAndSettle();
      expect(find.text('Please give a reason.'), findsOneWidget);
      expect(backend.calls, isNot(contains('POST mechanic/jobs/b1/reject')));

      // A quick pick fills the reason in, and that exact text reaches the server.
      await tester.tap(find.text('Too far from me'));
      await tester.pumpAndSettle();
      expect(find.text('Please give a reason.'), findsNothing);
      await tester.tap(find.byKey(const Key('reject-yes')));
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 200));
      }
      expect(backend.calls, contains('POST mechanic/jobs/b1/reject'));
      expect(
        (backend.lastBody['POST mechanic/jobs/b1/reject'] as Map)['reason'],
        'Too far from me',
      );

      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'a mechanic who has set off is not offered "I can\'t take this job"',
    (tester) async {
      tester.view.physicalSize = const Size(800, 3600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final backend = FakeBackend({
        'GET public/config': (_) => _config,
        'GET mechanic/jobs/b1': (_) => _job(status: 'EN_ROUTE'),
      });
      await tester.pumpWidget(
        testScope(
          role: AppRole.mechanic,
          backend: backend,
          child: const MaterialApp(home: JobDetailScreen(id: 'b1')),
          signedIn: true,
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('step-arrived')), findsOneWidget);
      expect(find.byKey(const Key('step-reject')), findsNothing);
    },
  );

  testWidgets(
    'on the way, the phone shares its position for the customer\'s map, and says so when it cannot',
    (tester) async {
      tester.view.physicalSize = const Size(800, 3600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      var gpsWorks = true;
      final backend = FakeBackend({
        'GET public/config': (_) => _config,
        'GET mechanic/jobs/b1': (_) => _job(status: 'EN_ROUTE'),
        'PUT mechanic/jobs/b1/location': (_) => {'sharedAt': '2026-12-14T05:00:00.000Z'},
      });
      await tester.pumpWidget(
        testScope(
          role: AppRole.mechanic,
          backend: backend,
          gps: () async => gpsWorks ? (lat: 27.55, lng: 76.6) : throw const FormatException('no fix'),
          child: const MaterialApp(home: JobDetailScreen(id: 'b1')),
          signedIn: true,
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('live-share')), findsOneWidget);
      await tester.pump(const Duration(seconds: 7));
      await tester.pumpAndSettle();
      expect(backend.lastBody['PUT mechanic/jobs/b1/location'], {'lat': 27.55, 'lng': 76.6});
      expect(find.textContaining('The customer can see you on a map'), findsOneWidget);

      // Not again before 30 seconds have passed.
      final sent = backend.calls.where((c) => c == 'PUT mechanic/jobs/b1/location').length;
      await tester.pump(const Duration(seconds: 7));
      await tester.pumpAndSettle();
      expect(backend.calls.where((c) => c == 'PUT mechanic/jobs/b1/location').length, sent);

      gpsWorks = false;
      await tester.pump(const Duration(seconds: 30));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('live-share-error')), findsOneWidget);
    },
  );

  testWidgets(
    'a customer-entered tractor with no catalogue entry says there is no specification',
    (tester) async {
      tester.view.physicalSize = const Size(800, 3600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final backend = FakeBackend({
        'GET public/config': (_) => _config,
        'GET mechanic/jobs/b1': (_) => _job(sheet: null),
      });
      await tester.pumpWidget(
        testScope(
          role: AppRole.mechanic,
          backend: backend,
          child: const MaterialApp(home: JobDetailScreen(id: 'b1')),
          signedIn: true,
        ),
      );
      await tester.pumpAndSettle();

      expect(find.textContaining('not in our catalogue'), findsOneWidget);
      expect(find.byKey(const Key('spec-tile')), findsNothing);

      await tester.pumpWidget(const SizedBox());
    },
  );

  test('Offer.fromJson reads what the dispatch endpoint sends', () {
    final o = Offer.fromJson({
      'id': 'o1',
      'bookingId': 'b1',
      'bookingNo': 'BK-2026-000012',
      'expiresAt': '2026-12-08T10:41:52.467Z',
      'scheduledStart': '2026-12-09T13:30:00.000Z',
      'slotLabel': 'Evening (5:00 pm – 7:00 pm)',
      'services': ['Engine oil change'],
      'tractorName': 'Mahindra 575 DI',
      'serviceAddress': 'Near the water tank',
      'distanceKm': 3.4,
      'jobValue': '1770.00',
    });
    expect(o.bookingNo, 'BK-2026-000012');
    expect(o.services, ['Engine oil change']);
    expect(o.distanceKm, 3.4);
    expect(o.jobValue, '1770.00');
  });

  group('inspection and estimates', () {
    const priced = {
      'id': 'q1',
      'status': 'APPROVED',
      'subtotal': '1000.00',
      'taxTotal': '0.00',
      'grandTotal': '1000.00',
      'lines': [
        {
          'description': 'Engine oil change',
          'itemType': 'SERVICE',
          'quantity': '1',
          'unitPrice': '1000.00',
          'taxAmount': '0.00',
          'lineTotal': '1000.00',
        },
      ],
    };
    Map<String, Object?> sentEstimate({String status = 'SENT'}) => {
      'id': 'e1',
      'kind': 'CUSTOM',
      'status': status,
      'revisionNo': 1,
      'notes': null,
      'subtotal': '2450.00',
      'taxTotal': '0.00',
      'grandTotal': '2450.00',
      'sentAt': '2026-12-15T05:00:00.000Z',
      'decidedAt': null,
      'decisionNote': null,
      'lines': [
        {
          'lineNo': 1,
          'itemType': 'LABOUR',
          'description': 'Clutch overhaul',
          'quantity': '2',
          'unitPrice': '300.00',
          'taxAmount': '0.00',
          'lineTotal': '600.00',
        },
        {
          'lineNo': 2,
          'itemType': 'PART',
          'description': 'Clutch plate',
          'quantity': '1',
          'unitPrice': '1850.00',
          'taxAmount': '0.00',
          'lineTotal': '1850.00',
        },
      ],
    };

    Future<FakeBackend> open(
      WidgetTester tester,
      Map<String, Object?> job, [
      Map<String, FakeHandler> more = const {},
      List<Override> overrides = const [],
    ]) async {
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
      await tester.pumpWidget(
        testScope(
          role: AppRole.mechanic,
          backend: backend,
          child: const MaterialApp(home: JobDetailScreen(id: 'b1')),
          signedIn: true,
          overrides: overrides,
        ),
      );
      await tester.pumpAndSettle();
      return backend;
    }

    testWidgets(
      'on a job with no agreed price the mechanic can only inspect, not start work',
      (tester) async {
        final backend = await open(tester, _job(status: 'ARRIVED'), {
          'POST mechanic/jobs/b1/inspection/start': (_) =>
              _job(status: 'INSPECTING'),
        });

        expect(find.byKey(const Key('step-inspect')), findsOneWidget);
        expect(
          find.byKey(const Key('step-start')),
          findsNothing,
          reason: 'nothing has been agreed, so there is nothing to start',
        );
        expect(find.textContaining('no agreed price yet'), findsOneWidget);

        await tester.tap(find.byKey(const Key('step-inspect')));
        await tester.pump(const Duration(milliseconds: 300));
        expect(
          backend.calls,
          contains('POST mechanic/jobs/b1/inspection/start'),
        );
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets(
      'on a priced job the mechanic may inspect first or start the agreed work',
      (tester) async {
        await open(tester, _job(status: 'ARRIVED')..['quote'] = priced);
        expect(find.byKey(const Key('step-inspect')), findsOneWidget);
        expect(find.byKey(const Key('step-start')), findsOneWidget);
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets('while inspecting, findings are saved with the faulty parts', (
      tester,
    ) async {
      final backend = await open(tester, _job(status: 'INSPECTING'), {
        'PUT mechanic/jobs/b1/inspection': (_) => _job(status: 'INSPECTING'),
      });

      await tester.tap(find.byKey(const Key('step-findings')));
      await tester.pumpAndSettle();
      // Nothing written: refused here, before any request.
      await tester.tap(find.byKey(const Key('findings-save')));
      await tester.pumpAndSettle();
      expect(
        find.text('Write what you found, or list a faulty part.'),
        findsOneWidget,
      );
      expect(backend.calls, isNot(contains('PUT mechanic/jobs/b1/inspection')));

      await tester.enterText(
        find.byKey(const Key('findings-summary')),
        'Clutch plate worn through',
      );
      await tester.enterText(
        find.byKey(const Key('fault-0-name')),
        'Clutch plate',
      );
      await tester.enterText(
        find.byKey(const Key('fault-0-note')),
        'Worn to the rivets',
      );
      await tester.tap(find.byKey(const Key('findings-save')));
      await tester.pump(const Duration(milliseconds: 300));

      expect(backend.lastBody['PUT mechanic/jobs/b1/inspection'], {
        'summary': 'Clutch plate worn through',
        'faultyComponents': [
          {'component': 'Clutch plate', 'note': 'Worn to the rivets'},
        ],
      });
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets(
      'the estimate builder checks every line, previews the total in whole paise and sends exact prices',
      (tester) async {
        final backend = await open(tester, _job(status: 'INSPECTING'), {
          'POST mechanic/jobs/b1/estimate': (_) =>
              _job(status: 'AWAITING_APPROVAL')
                ..['estimates'] = [sentEstimate()],
        });

        await tester.tap(find.byKey(const Key('step-estimate')));
        await tester.pumpAndSettle();
        expect(find.text('Estimate for the customer'), findsOneWidget);

        // An empty estimate is refused on the phone, with the line named.
        await tester.tap(find.byKey(const Key('send-estimate')));
        await tester.pumpAndSettle();
        expect(find.text('Line 1: say what it is for.'), findsOneWidget);
        expect(
          backend.calls,
          isNot(contains('POST mechanic/jobs/b1/estimate')),
        );

        await tester.enterText(
          find.byKey(const Key('line-0-description')),
          'Clutch overhaul',
        );
        await tester.enterText(find.byKey(const Key('line-0-qty')), '2');
        await tester.enterText(find.byKey(const Key('line-0-price')), '300');
        await tester.pump();
        expect(
          tester
              .widget<Text>(find.byKey(const Key('estimate-preview-total')))
              .data,
          '₹600.00',
        );

        await tester.tap(find.byKey(const Key('add-line')));
        await tester.pumpAndSettle();
        await tester.enterText(
          find.byKey(const Key('line-1-description')),
          'Clutch plate',
        );
        await tester.enterText(
          find.byKey(const Key('line-1-price')),
          '1850.50',
        );
        await tester.pump();
        expect(
          tester
              .widget<Text>(find.byKey(const Key('estimate-preview-total')))
              .data,
          '₹2,450.50',
        );
        expect(find.text('Line: ₹1,850.50'), findsOneWidget);

        await tester.tap(find.byKey(const Key('send-estimate')));
        await tester.pumpAndSettle();
        expect(find.text('Send this to the customer?'), findsOneWidget);
        await tester.tap(find.text('Send estimate'));
        for (var i = 0; i < 10; i++) {
          await tester.pump(const Duration(milliseconds: 200));
        }

        expect(backend.lastBody['POST mechanic/jobs/b1/estimate'], {
          'items': [
            {
              'type': 'LABOUR',
              'description': 'Clutch overhaul',
              'quantity': 2.0,
              'unitPrice': '300.00',
            },
            {
              'type': 'PART',
              'description': 'Clutch plate',
              'quantity': 1.0,
              'unitPrice': '1850.50',
            },
          ],
        });
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets(
      'a message about a mistake goes as soon as the mechanic starts fixing it',
      (tester) async {
        await open(tester, _job(status: 'INSPECTING'));
        await tester.tap(find.byKey(const Key('step-estimate')));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('send-estimate')));
        await tester.pumpAndSettle();
        expect(find.byKey(const Key('estimate-error')), findsOneWidget);

        await tester.enterText(
          find.byKey(const Key('line-0-description')),
          'Clutch overhaul',
        );
        await tester.pump();
        expect(
          find.byKey(const Key('estimate-error')),
          findsNothing,
          reason: 'the old complaint must not linger once they are editing',
        );
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets(
      'while the customer is deciding, the mechanic sees the estimate and what is being waited for',
      (tester) async {
        await open(
          tester,
          _job(status: 'AWAITING_APPROVAL')..['estimates'] = [sentEstimate()],
        );
        expect(
          find.textContaining(
            'Waiting for the customer to answer your estimate of ₹2,450.00',
          ),
          findsOneWidget,
        );
        expect(find.text('Clutch plate'), findsOneWidget);
        expect(find.text('Waiting for the customer'), findsOneWidget);
        expect(
          find.byKey(const Key('step-update')),
          findsOneWidget,
          reason: 'updates can still be posted while waiting',
        );
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets(
      'extra work found during the job is sent as an extra-work estimate, and updates are sent as written',
      (tester) async {
        final backend = await open(
          tester,
          _job(status: 'IN_PROGRESS')..['quote'] = priced,
          {
            'POST mechanic/jobs/b1/progress': (_) =>
                _job(status: 'IN_PROGRESS'),
          },
        );
        expect(find.byKey(const Key('step-extra-estimate')), findsOneWidget);

        await tester.tap(find.byKey(const Key('step-update')));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('progress-send')));
        await tester.pumpAndSettle();
        expect(find.text('Write a short update.'), findsOneWidget);
        await tester.enterText(
          find.byKey(const Key('progress-note')),
          'Old oil drained',
        );
        await tester.tap(find.byKey(const Key('progress-send')));
        await tester.pump(const Duration(milliseconds: 300));
        expect(backend.lastBody['POST mechanic/jobs/b1/progress'], {
          'note': 'Old oil drained',
        });

        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('step-extra-estimate')));
        await tester.pumpAndSettle();
        expect(find.text('Extra work estimate'), findsOneWidget);
        expect(find.textContaining('already agreed a price'), findsOneWidget);
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets('the 14-stage tracker is shown on the job', (tester) async {
      final stages = [
        for (final (k, l, st) in [
          ('submitted', 'Request submitted', 'done'),
          ('review', 'Under admin review', 'done'),
          ('assigned', 'Mechanic assigned', 'done'),
          ('confirmed', 'Mechanic confirmed', 'skipped'),
          ('on_the_way', 'Mechanic on the way', 'done'),
          ('reached', 'Mechanic reached', 'done'),
          ('inspection', 'Inspection started', 'current'),
          ('estimate', 'Estimate shared', 'upcoming'),
          ('approval', 'Customer approval pending', 'upcoming'),
          ('in_progress', 'Repair or service in progress', 'upcoming'),
          ('completed', 'Work completed', 'upcoming'),
          ('payment_pending', 'Payment pending', 'upcoming'),
          ('paid', 'Payment completed', 'upcoming'),
          ('closed', 'Booking closed', 'upcoming'),
        ])
          {
            'key': k,
            'label': l,
            'state': st,
            'at': st == 'done' ? '2026-12-15T05:00:00.000Z' : null,
          },
      ];
      await open(
        tester,
        _job(status: 'INSPECTING')
          ..['tracker'] = {
            'stages': stages,
            'currentKey': 'inspection',
            'cancelled': false,
          },
      );
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.byKey(const Key('stage-closed')),
        400,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.byKey(const Key('stage-inspection')), findsOneWidget);
      expect(find.text('Not needed for this job'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });

    Map<String, Object?> photo(
      String id,
      String purpose,
      String by, {
      String? caption,
    }) => {
      'id': id,
      'url': '/files/$id',
      'purpose': purpose,
      'caption': caption,
      'by': by,
      'at': '2026-12-15T05:00:00.000Z',
    };
    final picker = photoPickerProvider.overrideWithValue(
      (_) async => PickedPhoto(
        bytes: Uint8List.fromList([137, 80, 78, 71, 9, 9]),
        name: 'plate.png',
        contentType: 'image/png',
      ),
    );

    testWidgets(
      "the mechanic sees the customer's pictures of the problem and a button for each kind the server allows right now",
      (tester) async {
        final job = {
          ..._job(status: 'INSPECTING'),
          'photoPurposes': ['BEFORE', 'INSPECTION'],
          'photos': [
            photo('f1', 'REQUEST', 'CUSTOMER', caption: 'Oil near the clutch'),
          ],
        };
        await open(tester, job);
        expect(find.byKey(const Key('photos-card')), findsOneWidget);
        expect(find.text("Customer's photos of the problem"), findsOneWidget);
        expect(find.text('Oil near the clutch'), findsOneWidget);
        expect(find.byKey(const Key('add-photo-BEFORE')), findsOneWidget);
        expect(find.byKey(const Key('add-photo-INSPECTION')), findsOneWidget);
        expect(
          find.byKey(const Key('add-photo-AFTER')),
          findsNothing,
          reason: 'work has not started, so the server did not offer it',
        );
        expect(
          find.byKey(const Key('add-photo-REQUEST')),
          findsNothing,
          reason: "that is the customer's kind",
        );
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets(
      'adding an inspection picture sends the picture itself with its purpose and reloads the job',
      (tester) async {
        final job = {
          ..._job(status: 'INSPECTING'),
          'photoPurposes': ['BEFORE', 'INSPECTION'],
          'photos': <Object?>[],
        };
        final backend = await open(
          tester,
          job,
          {'POST mechanic/jobs/b1/photos': (_) => job},
          [picker],
        );
        await tester.ensureVisible(
          find.byKey(const Key('add-photo-INSPECTION')),
        );
        await tester.tap(find.byKey(const Key('add-photo-INSPECTION')));
        await tester.pumpAndSettle();
        expect(backend.calls, contains('POST mechanic/jobs/b1/photos'));
        expect(
          backend.lastBody['POST mechanic/jobs/b1/photos'],
          isA<Uint8List>(),
        );
        expect(
          backend.calls.where((c) => c == 'GET mechanic/jobs/b1').length,
          greaterThan(1),
        );
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets(
      "a refused picture shows the server's plain-words message and changes nothing",
      (tester) async {
        final job = {
          ..._job(status: 'ARRIVED'),
          'photoPurposes': ['BEFORE'],
          'photos': <Object?>[],
        };
        final backend = await open(
          tester,
          job,
          {
            'POST mechanic/jobs/b1/photos': (_) => const FakeError(
              409,
              'PHOTO_NOT_ALLOWED_NOW',
              'Progress pictures can be added while the work is going on.',
            ),
          },
          [picker],
        );
        await tester.ensureVisible(find.byKey(const Key('add-photo-BEFORE')));
        await tester.tap(find.byKey(const Key('add-photo-BEFORE')));
        await tester.pumpAndSettle();
        expect(backend.calls, contains('POST mechanic/jobs/b1/photos'));
        expect(
          find.text(
            'Progress pictures can be added while the work is going on.',
          ),
          findsOneWidget,
        );
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets(
      'a finished job keeps its pictures but offers no way to add more',
      (tester) async {
        final job = {
          ..._job(status: 'COMPLETED'),
          'photoPurposes': <String>[],
          'photos': [photo('f9', 'AFTER', 'MECHANIC', caption: 'Done')],
        };
        await open(tester, job);
        expect(find.text('After the work'), findsOneWidget);
        expect(find.byKey(const Key('add-photo-AFTER')), findsNothing);
        await tester.pumpWidget(const SizedBox());
      },
    );
  });
}
