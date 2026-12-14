import 'dart:typed_data';

import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tractor_core/testing.dart';
import 'package:tractor_core/tractor_core.dart';

import 'package:customer_app/app.dart';
import 'package:customer_app/features/book_screen.dart';
import 'package:customer_app/features/inbox_screen.dart';
import 'package:customer_app/features/booking_detail_screen.dart';
import 'package:customer_app/features/tractors_screen.dart';

const _user = {
  'id': 'u1',
  'role': 'CUSTOMER',
  'phone': '+919000000001',
  'fullName': 'Ramesh Yadav',
};

FakeBackend _signedInBackend({List<Object?> tractors = const []}) =>
    FakeBackend({
      'GET auth/me': (_) => _user,
      'GET public/config': (_) => {
        'brandName': 'TractorMitra',
        'devMode': false,
        'paymentsMode': 'simulated',
      },
      'GET customer/tractors': (_) => tractors,
      'GET bookings': (_) => {'items': [], 'nextCursor': null},
    });

void main() {
  testWidgets(
    'signed-out person sees the login screen and is told off for an empty number',
    (tester) async {
      final backend = FakeBackend({
        'GET public/config': (_) => {
          'brandName': 'TractorMitra',
          'devMode': false,
          'paymentsMode': 'simulated',
        },
      });
      await tester.pumpWidget(
        testScope(
          role: AppRole.customer,
          backend: backend,
          child: const CustomerApp(),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Book a mechanic for your tractor'), findsOneWidget);
      await tester.tap(find.byKey(const Key('send-code')));
      await tester.pump();
      expect(find.byKey(const Key('login-error')), findsOneWidget);
      expect(find.text('Enter your 10-digit mobile number.'), findsOneWidget);
      expect(
        backend.calls.where((c) => c.contains('otp/request')),
        isEmpty,
        reason: 'an empty number must not reach the server',
      );
      // The grey digits in the empty box are an example, and say so.
      expect(find.text('e.g. 98765 43210'), findsOneWidget);
    },
  );

  testWidgets(
    'a number is explained on the box, and every way of typing +91 sends one +91',
    (tester) async {
      final backend = FakeBackend({
        'GET public/config': (_) => {
          'brandName': 'TractorMitra',
          'devMode': false,
          'paymentsMode': 'simulated',
        },
        'POST auth/otp/request': (_) => {
          'resendAfterSeconds': 30,
          'expiresInSeconds': 300,
        },
      });
      await tester.pumpWidget(
        testScope(
          role: AppRole.customer,
          backend: backend,
          child: const CustomerApp(),
        ),
      );
      await tester.pumpAndSettle();

      // Too short: explained, not sent. Editing the number clears the message.
      await tester.enterText(find.byKey(const Key('phone-field')), '98765');
      await tester.tap(find.byKey(const Key('send-code')));
      await tester.pump();
      expect(
        find.text('An Indian mobile number has 10 digits; this one has 5.'),
        findsOneWidget,
      );
      expect(backend.calls.where((c) => c.contains('otp/request')), isEmpty);
      await tester.enterText(find.byKey(const Key('phone-field')), '98765 4');
      await tester.pump();
      expect(find.byKey(const Key('login-error')), findsNothing);

      // The country code typed by hand must not be put in front a second time.
      await tester.enterText(
        find.byKey(const Key('phone-field')),
        '91 98765 43211',
      );
      await tester.tap(find.byKey(const Key('send-code')));
      await tester.pump(const Duration(milliseconds: 300));
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.byKey(const Key('code-field')), findsOneWidget);
      expect(
        (backend.lastBody['POST auth/otp/request'] as Map)['phone'],
        '+919876543211',
      );
    },
  );

  group('Google and Apple sign-in', () {
    Map<String, Object?> config({bool google = false, bool apple = false}) => {
          'brandName': 'TractorMitra',
          'devMode': false,
          'paymentsMode': 'simulated',
          'socialSignIn': {'google': google, 'apple': apple, if (google) 'googleClientId': 'web-client'},
        };

    testWidgets('both buttons are on the sign-in screen and say plainly when one is not set up yet', (tester) async {
      tester.view.physicalSize = const Size(420, 2000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final source = _FakeSocialSource();
      final backend = FakeBackend({'GET public/config': (_) => config()});
      await tester.pumpWidget(testScope(
        role: AppRole.customer,
        backend: backend,
        overrides: [socialTokenSourceProvider.overrideWithValue(source)],
        child: const CustomerApp(),
      ));
      await tester.pumpAndSettle();

      expect(find.text('Continue with Google'), findsOneWidget);
      expect(find.text('Continue with Apple'), findsOneWidget);
      await tester.tap(find.byKey(const Key('sign-in-apple')));
      await tester.pump();
      expect(find.text('Sign in with Apple is not set up yet. Please use your mobile number for now.'), findsOneWidget);
      expect(source.asked, isEmpty, reason: 'the sign-in sheet is not opened when the server cannot check its answer');
      expect(backend.calls.where((c) => c.contains('auth/social')), isEmpty);
    });

    testWidgets('a new Google account confirms its number once; the code check carries the link and the name is filled in', (tester) async {
      tester.view.physicalSize = const Size(420, 2000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final source = _FakeSocialSource();
      final backend = FakeBackend({
        'GET public/config': (_) => config(google: true),
        'POST auth/social': (_) => {'status': 'PHONE_REQUIRED', 'socialLinkToken': 'link-1', 'name': 'Ramesh Yadav', 'email': 'ramesh@example.com'},
        'POST auth/otp/request': (_) => {'resendAfterSeconds': 30, 'expiresInSeconds': 300},
        'POST auth/otp/verify': (_) => {'status': 'REGISTRATION_REQUIRED', 'registrationToken': 'reg-1'},
      });
      await tester.pumpWidget(testScope(
        role: AppRole.customer,
        backend: backend,
        overrides: [socialTokenSourceProvider.overrideWithValue(source)],
        child: const CustomerApp(),
      ));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('sign-in-google')));
      await tester.pumpAndSettle();
      expect(source.asked, [SocialProvider.google]);
      expect(backend.lastBody['POST auth/social'], {'provider': 'google', 'idToken': 'id-token-google', 'app': 'customer'});
      expect(find.byKey(const Key('social-pending')), findsOneWidget);
      expect(find.textContaining('ramesh@example.com'), findsOneWidget);
      expect(find.text('Continue with Google'), findsNothing, reason: 'one choice at a time');

      await tester.enterText(find.byKey(const Key('phone-field')), '9000000001');
      await tester.tap(find.byKey(const Key('send-code')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byKey(const Key('code-field')), '123456');
      await tester.pumpAndSettle();
      expect((backend.lastBody['POST auth/otp/verify'] as Map)['socialLinkToken'], 'link-1');
      final name = tester.widget<TextField>(find.byKey(const Key('name-field')));
      expect(name.controller!.text, 'Ramesh Yadav');
    });
  });

  testWidgets('a valid number asks for a code, then the code screen appears', (
    tester,
  ) async {
    final backend = FakeBackend({
      'GET public/config': (_) => {
        'brandName': 'TractorMitra',
        'devMode': false,
        'paymentsMode': 'simulated',
      },
      'POST auth/otp/request': (_) => {
        'resendAfterSeconds': 30,
        'expiresInSeconds': 300,
      },
    });
    await tester.pumpWidget(
      testScope(
        role: AppRole.customer,
        backend: backend,
        child: const CustomerApp(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.enterText(find.byKey(const Key('phone-field')), '9000000001');
    await tester.tap(find.byKey(const Key('send-code')));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.byKey(const Key('code-field')), findsOneWidget);
    expect(
      (backend.lastBody['POST auth/otp/request'] as Map)['phone'],
      '+919000000001',
      reason: 'the default country code is put in front',
    );
  });

  testWidgets('a wrong code shows a plain-words message, not the server code', (
    tester,
  ) async {
    final backend = FakeBackend({
      'GET public/config': (_) => {
        'brandName': 'TractorMitra',
        'devMode': false,
        'paymentsMode': 'simulated',
      },
      'POST auth/otp/request': (_) => {
        'resendAfterSeconds': 30,
        'expiresInSeconds': 300,
      },
      'POST auth/otp/verify': (_) =>
          const FakeError(401, 'INVALID_OTP', 'Invalid or expired code'),
    });
    await tester.pumpWidget(
      testScope(
        role: AppRole.customer,
        backend: backend,
        child: const CustomerApp(),
      ),
    );
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('phone-field')), '9000000001');
    await tester.tap(find.byKey(const Key('send-code')));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pump(const Duration(milliseconds: 300));

    await tester.enterText(find.byKey(const Key('code-field')), '000000');
    await tester.tap(find.byKey(const Key('verify-code')));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pump(const Duration(milliseconds: 300));

    expect(
      find.text('That code is not right. Check it and try again.'),
      findsOneWidget,
    );
  });

  testWidgets('home asks what the customer needs, with all five choices', (
    tester,
  ) async {
    // The choices are photo cards under the banner: a tall screen shows them all at once.
    tester.view.physicalSize = const Size(420, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      testScope(
        role: AppRole.customer,
        backend: _signedInBackend(),
        child: const CustomerApp(),
        signedIn: true,
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Hello, Ramesh'), findsOneWidget);
    for (final choice in [
      'Servicing',
      'Repair',
      'Spare parts',
      'Engine oil',
      'Something else',
    ]) {
      expect(
        find.text(choice),
        findsOneWidget,
        reason: '$choice is one of the five first choices',
      );
    }
    // The bottom navigation: the four places a customer goes, and the Book button in the middle.
    for (final label in ['Home', 'My tractors', 'Book', 'Bookings', 'Profile']) {
      expect(find.text(label), findsWidgets);
    }
  });

  testWidgets(
    'the bell on Home counts what is unread; opening the list and tapping a message reads it and opens that booking',
    (tester) async {
      var read = false;
      final backend = FakeBackend({
        'GET auth/me': (_) => _user,
        'GET public/config': (_) => {
          'brandName': 'TractorMitra',
          'devMode': false,
          'paymentsMode': 'simulated',
        },
        'GET customer/tractors': (_) => [],
        'GET bookings': (_) => {'items': [], 'nextCursor': null},
        'GET me/notifications': (_) => {
          'unreadCount': read ? 0 : 2,
          'items': [
            {
              'id': 'n1',
              'type': 'ESTIMATE_SENT',
              'title': 'Estimate ₹1800 for BK-2026-000040',
              'body': 'Suresh Kumar sent an estimate for you to approve or decline.',
              'data': {'bookingId': 'b1', 'bookingNo': 'BK-2026-000040'},
              'isRead': read,
              'createdAt': '2026-12-08T10:00:00.000Z',
            },
            {
              'id': 'n2',
              'type': 'JOB_EN_ROUTE',
              'title': 'Suresh Kumar is on the way',
              'body': 'Suresh Kumar has set off for BK-2026-000040.',
              'data': {'bookingId': 'b1'},
              'isRead': false,
              'createdAt': '2026-12-08T09:00:00.000Z',
            },
          ],
        },
        'POST me/notifications/n1/read': (_) {
          read = true;
          return {'id': 'n1'};
        },
        'GET bookings/b1': (_) => {
          'id': 'b1',
          'bookingNo': 'BK-2026-000040',
          'status': 'ESTIMATE_PENDING',
          'timeSlot': {'label': 'Morning'},
          'tractor': {'displayName': 'Mahindra 575 DI'},
        },
      });
      await tester.pumpWidget(
        testScope(
          role: AppRole.customer,
          backend: backend,
          child: const CustomerApp(),
          signedIn: true,
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.byTooltip('Notifications, 2 unread'),
        findsOneWidget,
        reason: 'the bell shows two unread',
      );

      await tester.tap(find.byKey(const Key('notification-bell')));
      await tester.pumpAndSettle();
      expect(find.text('Estimate ₹1800 for BK-2026-000040'), findsOneWidget);
      expect(find.text('Suresh Kumar is on the way'), findsOneWidget);

      await tester.tap(find.byKey(const Key('notification-n1')));
      await tester.pumpAndSettle();
      expect(backend.calls, contains('POST me/notifications/n1/read'));
      expect(
        backend.calls,
        contains('GET bookings/b1'),
        reason: 'the booking the message is about is opened',
      );
      expect(find.byType(BookingDetailScreen), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'a recommendation shows on Home and in the inbox with its source; its button records the press and opens the booking for that tractor; settings save',
    (tester) async {
      var promotional = true;
      final backend = FakeBackend({
        'GET auth/me': (_) => _user,
        'GET public/config': (_) => {'brandName': 'TractorMitra', 'devMode': false, 'paymentsMode': 'simulated'},
        'GET customer/tractors': (_) => [],
        'GET bookings': (_) => {'items': [], 'nextCursor': null},
        'GET me/notifications': (_) => {
          'unreadCount': 2,
          'unreadByCategory': {'ENGINE_OIL': 1, 'BOOKING': 1},
          'items': [
            {
              'id': 'r1',
              'type': 'MAINTENANCE_REMINDER',
              'category': 'ENGINE_OIL',
              'priority': 'HIGH',
              'basis': 'SUPPLIED_DATA',
              'title': 'Engine oil change due on your Mahindra 575 DI',
              'body': 'Your tractor is at 1,240 hours; the engine oil change is due at 1,250 hours.',
              'data': {'tractorName': 'Mahindra 575 DI'},
              'action': {'kind': 'BOOK_SERVICE', 'label': 'Book service', 'data': {'requestKind': 'SERVICING', 'tractorId': 't1'}},
              'tractor': {'id': 't1', 'name': 'Mahindra 575 DI'},
              'isRead': false,
              'isArchived': false,
              'createdAt': '2026-12-08T10:00:00.000Z',
            },
            {
              'id': 'n2',
              'type': 'JOB_EN_ROUTE',
              'category': 'BOOKING',
              'title': 'Suresh Kumar is on the way',
              'body': 'Suresh Kumar has set off for BK-2026-000040.',
              'data': {'bookingId': 'b1'},
              'isRead': false,
              'createdAt': '2026-12-08T09:00:00.000Z',
            },
          ],
        },
        'POST me/notifications/r1/click': (_) => {'id': 'r1'},
        'POST me/notifications/r1/read': (_) => {'id': 'r1'},
        'GET me/notification-preferences': (_) => {'promotional': promotional, 'maintenance': true},
        'PUT me/notification-preferences': (o) {
          promotional = (o.data as Map)['promotional'] as bool;
          return {'promotional': promotional, 'maintenance': true};
        },
      });
      await tester.pumpWidget(testScope(role: AppRole.customer, backend: backend, child: const CustomerApp(), signedIn: true));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('home-recommendations')), findsOneWidget, reason: 'unread advice is shown on Home');
      expect(find.text('Engine oil change due on your Mahindra 575 DI'), findsOneWidget);

      await tester.tap(find.byKey(const Key('notification-bell')));
      await tester.pumpAndSettle();
      expect(find.byType(InboxScreen), findsOneWidget);
      expect(find.text('From supplied data'), findsOneWidget, reason: 'a recommendation says where its advice comes from');
      expect(find.text('Important'), findsOneWidget);

      // The Parts tab has nothing; the Maintenance tab has the reminder but not the booking update.
      await tester.tap(find.byKey(const Key('inbox-tab-parts')));
      await tester.pumpAndSettle();
      expect(find.text('Nothing here yet'), findsOneWidget);
      await tester.tap(find.byKey(const Key('inbox-tab-maintenance')));
      await tester.pumpAndSettle();
      expect(find.text('Suresh Kumar is on the way'), findsNothing);

      await tester.tap(find.byKey(const Key('notification-action-r1')));
      await tester.pumpAndSettle();
      expect(backend.calls, contains('POST me/notifications/r1/click'));
      expect(find.byType(BookScreen), findsOneWidget, reason: 'Book service opens the booking form');
      final form = tester.widget<BookScreen>(find.byType(BookScreen));
      expect(form.tractorId, 't1', reason: 'for the tractor the advice is about');
      expect(form.note, 'About: Engine oil change due on your Mahindra 575 DI', reason: 'the request starts with what the recommendation was about');

      // Settings: switch offers off.
      await tester.pageBack();
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('notification-settings')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('pref-promotional')));
      await tester.pumpAndSettle();
      expect(backend.calls, contains('PUT me/notification-preferences'));
      expect(promotional, isFalse);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'a customer with no tractor is asked to add one when they start a request',
    (tester) async {
      await tester.pumpWidget(
        testScope(
          role: AppRole.customer,
          backend: _signedInBackend(),
          child: const CustomerApp(),
          signedIn: true,
        ),
      );
      await tester.pumpAndSettle();

      await tester.ensureVisible(find.byKey(const Key('request-REPAIR')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('request-REPAIR')));
      await tester.pumpAndSettle();

      expect(find.text('Repair'), findsWidgets);
      expect(find.text('Add my tractor'), findsOneWidget);
      expect(find.byKey(const Key('place-booking')), findsOneWidget);
      // Nothing else can be answered before there is a tractor.
      expect(find.byKey(const Key('request-notes')), findsNothing);
    },
  );

  testWidgets(
    'a spare-parts request is sent as a direct request with the customer\'s words and no services',
    (tester) async {
      tester.view.physicalSize = const Size(800, 3600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final backend = FakeBackend({
        'GET auth/me': (_) => _user,
        'GET public/config': (_) => {
          'brandName': 'TractorMitra',
          'devMode': false,
          'paymentsMode': 'simulated',
        },
        'GET customer/tractors': (_) => [
          {
            'id': 't1',
            'displayName': 'Mahindra 575 DI',
            'brandName': 'Mahindra',
            'modelName': '575 DI',
            'variantName': '2WD',
            'horsepower': 45,
            'purchaseYear': 2022,
            'ageYears': 4,
            'photoUrl': null,
            'engineHours': '0',
            'locationLabel': 'Home farm',
          },
        ],
        'GET catalogue/time-slots': (_) => [
          {'id': 's1', 'label': 'Morning', 'start': '08:00', 'end': '12:00'},
        ],
        'GET bookings': (_) => {'items': [], 'nextCursor': null},
        'POST bookings': (_) => {'id': 'b1'},
        'GET bookings/b1': (_) => {
          'id': 'b1',
          'bookingNo': 'BK-1',
          'status': 'REQUESTED',
          'scheduledStart': null,
          'timeSlot': {'label': 'Morning'},
          'serviceAddress': 'Home farm, Sikar',
          'tractor': {'displayName': 'Mahindra 575 DI'},
          'requestKind': 'SPARE_PARTS',
          'requestLabel': 'Spare parts purchase',
          'customerNotes': 'Air filter, one',
          'services': [],
          'parts': [],
          'timeline': [],
          'quote': null,
          'invoice': null,
        },
      });
      await tester.pumpWidget(
        testScope(
          role: AppRole.customer,
          backend: backend,
          child: const CustomerApp(),
          signedIn: true,
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('request-SPARE_PARTS')));
      await tester.pumpAndSettle();
      expect(find.text('Mahindra 575 DI'), findsOneWidget);
      expect(
        find.textContaining('Bought 2022 · 4 years old'),
        findsOneWidget,
        reason: 'the age comes from the server',
      );
      expect(
        backend.calls.where((c) => c.startsWith('GET catalogue/services')),
        isEmpty,
        reason: 'spare parts has no priced list',
      );

      // Sending without saying what is needed is refused on the phone, before any request.
      await tester.tap(find.byKey(const Key('place-booking')));
      await tester.pump();
      expect(find.text('Tell us what you need.'), findsOneWidget);
      expect(backend.calls.where((c) => c == 'POST bookings'), isEmpty);

      await tester.enterText(
        find.byKey(const Key('request-notes')),
        'Air filter, one',
      );
      await tester.enterText(
        find.byKey(const Key('address-field')),
        'Home farm, Sikar',
      );
      await tester.tap(find.byKey(const Key('slot-Morning')));
      await tester.pump();
      await tester.tap(find.byKey(const Key('place-booking')));
      await tester.pumpAndSettle();

      final body = backend.lastBody['POST bookings'] as Map;
      expect(body['requestKind'], 'SPARE_PARTS');
      expect(body['customerNotes'], 'Air filter, one');
      expect(body['tractorId'], 't1');
      expect(
        body.containsKey('serviceIds'),
        isFalse,
        reason: 'a direct request carries no services',
      );
      expect(
        find.text('Spare parts purchase'),
        findsWidgets,
        reason: 'it lands on the new request\'s page',
      );
    },
  );

  testWidgets('typing the purchase year shows how old the tractor is', (
    tester,
  ) async {
    final backend = FakeBackend({'GET catalogue/tractor-brands': (_) => []});
    await tester.pumpWidget(
      testScope(
        role: AppRole.customer,
        backend: backend,
        child: const MaterialApp(home: TractorFormScreen()),
      ),
    );
    await tester.pumpAndSettle();

    final year = DateTime.now().year;
    await tester.enterText(find.byKey(const Key('bought-year')), '${year - 3}');
    await tester.pump();
    expect(find.text('About 3 years old'), findsOneWidget);

    await tester.enterText(find.byKey(const Key('bought-year')), '${year + 1}');
    await tester.pump();
    expect(find.text('That year has not happened yet.'), findsOneWidget);
  });

  testWidgets(
    'a mechanic account signing in to the customer app is turned away',
    (tester) async {
      final backend = FakeBackend({
        'GET auth/me': (_) => {
          'id': 'm1',
          'role': 'MECHANIC',
          'phone': '+919000000101',
          'fullName': 'Suresh',
        },
        'GET public/config': (_) => {
          'brandName': 'TractorMitra',
          'devMode': false,
          'paymentsMode': 'simulated',
        },
      });
      await tester.pumpWidget(
        testScope(
          role: AppRole.customer,
          backend: backend,
          child: const CustomerApp(),
          signedIn: true,
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.text('Book a mechanic for your tractor'),
        findsOneWidget,
        reason: 'wrong role must land on the login screen',
      );
    },
  );

  group('the estimate and the tracker on a booking', () {
    Map<String, Object?> estimate({
      String status = 'SENT',
      String kind = 'CUSTOM',
      String? decisionNote,
    }) => {
      'id': 'e1',
      'kind': kind,
      'status': status,
      'revisionNo': 1,
      'notes': 'Genuine plate, 6 month warranty',
      'subtotal': '2450.00',
      'taxTotal': '0.00',
      'grandTotal': '2450.00',
      'sentAt': '2026-12-15T05:00:00.000Z',
      'decidedAt': status == 'SENT' ? null : '2026-12-15T06:00:00.000Z',
      'decisionNote': decisionNote,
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

    Map<String, Object?> booking({
      String status = 'AWAITING_APPROVAL',
      List<Object?> estimates = const [],
      Map<String, Object?>? job,
    }) => {
      'id': 'b1',
      'bookingNo': 'BK-2026-000030',
      'status': status,
      'scheduledStart': '2026-12-15T04:30:00.000Z',
      'timeSlot': {'label': 'Morning'},
      'serviceAddress': 'Near the water tank, Sikar',
      'requestKind': 'REPAIR',
      'requestLabel': 'Tractor repair',
      'customerNotes': 'Clutch slips under load',
      'tractor': {
        'displayName': 'Mahindra 575 DI',
        'registrationNumber': 'RJ14AB1234',
      },
      'services': [],
      'customer': {'id': 'c1', 'fullName': 'Ramesh Yadav'},
      'mechanic': {
        'id': 'm1',
        'fullName': 'Suresh Kumar',
        'phone': '+919000000101',
        'jobsCompleted': 12,
      },
      'parts': [],
      'timeline': [],
      'quote': null,
      'invoice': null,
      'job':
          job ??
          {
            'inspectionStartedAt': '2026-12-15T04:50:00.000Z',
            'inspectionSummary': 'Clutch plate worn through',
            'faultyComponents': [
              {'component': 'Clutch plate', 'note': 'Worn to the rivets'},
            ],
            'progress': [
              {
                'id': 'p1',
                'note': 'Old plate removed',
                'at': '2026-12-15T05:30:00.000Z',
              },
            ],
          },
      'estimates': estimates,
      'tracker': {
        'currentKey': 'approval',
        'cancelled': false,
        'stages': [
          for (final (k, l, st) in [
            ('submitted', 'Request submitted', 'done'),
            ('review', 'Under admin review', 'done'),
            ('assigned', 'Mechanic assigned', 'done'),
            ('confirmed', 'Mechanic confirmed', 'skipped'),
            ('on_the_way', 'Mechanic on the way', 'done'),
            ('reached', 'Mechanic reached', 'done'),
            ('inspection', 'Inspection started', 'done'),
            ('estimate', 'Estimate shared', 'done'),
            ('approval', 'Customer approval pending', 'current'),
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
        ],
      },
    };

    Future<FakeBackend> open(
      WidgetTester tester,
      Map<String, Object?> data, [
      Map<String, FakeHandler> more = const {},
      List<Override> overrides = const [],
    ]) async {
      tester.view.physicalSize = const Size(800, 4200);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final backend = FakeBackend({
        'GET auth/me': (_) => _user,
        'GET public/config': (_) => {
          'brandName': 'TractorMitra',
          'devMode': false,
          'paymentsMode': 'simulated',
        },
        'GET bookings/b1': (_) => data,
        'GET bookings': (_) => {'items': [], 'nextCursor': null},
        ...more,
      });
      await tester.pumpWidget(
        testScope(
          role: AppRole.customer,
          backend: backend,
          child: const MaterialApp(home: BookingDetailScreen(id: 'b1')),
          signedIn: true,
          overrides: overrides,
        ),
      );
      await tester.pumpAndSettle();
      return backend;
    }

    testWidgets(
      'a waiting estimate is shown as a bill with Approve and Decline, and approving needs a confirmation',
      (tester) async {
        final backend = await open(tester, booking(estimates: [estimate()]), {
          'POST bookings/b1/estimates/e1/approve': (_) => booking(
            status: 'IN_PROGRESS',
            estimates: [estimate(status: 'APPROVED')],
          ),
        });

        expect(find.byKey(const Key('estimate-card')), findsOneWidget);
        expect(find.text('Your mechanic sent an estimate'), findsOneWidget);
        expect(find.text('Clutch overhaul'), findsOneWidget);
        expect(
          find.text('Labour · 2 × ₹300.00'),
          findsOneWidget,
          reason: 'a 2-hour line shows its quantity and rate',
        );
        expect(
          find.text('₹600.00'),
          findsOneWidget,
          reason: 'and the amount for the whole line',
        );
        expect(
          tester.widget<Text>(find.byKey(const Key('estimate-total'))).data,
          '₹2,450.00',
        );
        expect(find.text('Genuine plate, 6 month warranty'), findsOneWidget);

        await tester.tap(find.byKey(const Key('estimate-approve')));
        await tester.pumpAndSettle();
        expect(find.text('Approve this estimate?'), findsOneWidget);
        expect(
          backend.calls,
          isNot(contains('POST bookings/b1/estimates/e1/approve')),
          reason: 'nothing is sent until they confirm',
        );
        await tester.tap(
          find.descendant(
            of: find.byType(AlertDialog),
            matching: find.text('Approve'),
          ),
        );
        await tester.pump(const Duration(milliseconds: 300));
        expect(
          backend.calls,
          contains('POST bookings/b1/estimates/e1/approve'),
        );
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets('declining sends the reason the customer gives', (
      tester,
    ) async {
      final backend = await open(tester, booking(estimates: [estimate()]), {
        'POST bookings/b1/estimates/e1/reject': (_) => booking(
          status: 'INSPECTING',
          estimates: [estimate(status: 'REJECTED')],
        ),
      });

      await tester.tap(find.byKey(const Key('estimate-decline')));
      await tester.pumpAndSettle();
      expect(find.text('Decline this estimate?'), findsOneWidget);
      await tester.enterText(find.byType(TextField), 'Too expensive');
      await tester.tap(find.widgetWithText(FilledButton, 'Decline'));
      await tester.pump(const Duration(milliseconds: 300));

      expect(backend.lastBody['POST bookings/b1/estimates/e1/reject'], {
        'reason': 'Too expensive',
      });
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('extra work is described as on top of the agreed price', (
      tester,
    ) async {
      await open(
        tester,
        booking(estimates: [estimate(kind: 'ADDITIONAL_WORK')]),
      );
      expect(find.text('Your mechanic found extra work'), findsOneWidget);
      expect(
        find.textContaining('on top of your agreed price'),
        findsOneWidget,
      );
      expect(find.text('Extra to pay if approved'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets(
      'once answered there is no Approve button, and a declined estimate shows its reason',
      (tester) async {
        await open(
          tester,
          booking(
            status: 'INSPECTING',
            estimates: [
              estimate(status: 'REJECTED', decisionNote: 'Too expensive'),
            ],
          ),
        );
        expect(find.byKey(const Key('estimate-card')), findsNothing);
        expect(find.byKey(const Key('estimate-approve')), findsNothing);
        expect(find.text('Declined'), findsOneWidget);
        expect(find.text('Reason given: Too expensive'), findsOneWidget);
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets(
      'the customer reads what the mechanic found and the updates they posted',
      (tester) async {
        await open(tester, booking(estimates: [estimate()]));
        expect(find.text('What the mechanic found'), findsOneWidget);
        expect(find.text('Clutch plate worn through'), findsOneWidget);
        expect(find.text('Clutch plate: Worn to the rivets'), findsOneWidget);
        expect(find.text('Updates from your mechanic'), findsOneWidget);
        expect(find.text('Old plate removed'), findsOneWidget);
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets(
      'the 14-stage tracker shows every stage, where the booking is now, and the step this job does not need',
      (tester) async {
        await open(tester, booking(estimates: [estimate()]));
        await tester.scrollUntilVisible(
          find.byKey(const Key('stage-closed')),
          500,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();

        for (final k in [
          'submitted',
          'review',
          'assigned',
          'confirmed',
          'on_the_way',
          'reached',
          'inspection',
          'estimate',
          'approval',
          'in_progress',
          'completed',
          'payment_pending',
          'paid',
          'closed',
        ]) {
          expect(
            find.byKey(Key('stage-$k')),
            findsOneWidget,
            reason: 'stage $k',
          );
        }
        expect(
          find.text('Customer approval pending'),
          findsNWidgets(2),
          reason: 'once in the summary at the top and once in the full list',
        );
        expect(find.text('Your answer is needed'), findsOneWidget);
        expect(find.text('Not needed for this job'), findsOneWidget);
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets(
      'an unanswered first estimate can be cancelled, but an extra-work estimate on a running job cannot',
      (tester) async {
        await open(tester, booking(estimates: [estimate()]));
        await tester.scrollUntilVisible(
          find.byKey(const Key('cancel-booking')),
          500,
          scrollable: find.byType(Scrollable).first,
        );
        expect(
          find.byKey(const Key('cancel-booking')),
          findsOneWidget,
          reason: 'no work has started: the customer is not trapped by an unanswered estimate',
        );
        await tester.pumpWidget(const SizedBox());

        await open(
          tester,
          booking(
            estimates: [estimate(kind: 'ADDITIONAL_WORK')],
            job: {'startedAt': '2026-12-15T05:10:00.000Z'},
          ),
        );
        await tester.scrollUntilVisible(
          find.byKey(const Key('stage-closed')),
          500,
          scrollable: find.byType(Scrollable).first,
        );
        expect(
          find.byKey(const Key('cancel-booking')),
          findsNothing,
          reason: 'the work is under way',
        );
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets(
      'a customer can still cancel while the mechanic is inspecting',
      (tester) async {
        await open(tester, booking(status: 'INSPECTING'));
        await tester.scrollUntilVisible(
          find.byKey(const Key('cancel-booking')),
          500,
          scrollable: find.byType(Scrollable).first,
        );
        expect(find.byKey(const Key('cancel-booking')), findsOneWidget);
        await tester.pumpWidget(const SizedBox());
      },
    );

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

    testWidgets(
      'pictures are shown grouped by what they are for, and the customer can add one while the booking is open',
      (tester) async {
        final withPhotos = {
          ...booking(status: 'ARRIVED'),
          'canAddPhotos': true,
          'photos': [
            photo('f1', 'REQUEST', 'CUSTOMER', caption: 'Oil near the clutch'),
            photo('f2', 'BEFORE', 'MECHANIC'),
          ],
        };
        final backend = await open(
          tester,
          withPhotos,
          {'POST bookings/b1/photos': (_) => withPhotos},
          [
            photoPickerProvider.overrideWithValue(
              (_) async => PickedPhoto(
                bytes: Uint8List.fromList([137, 80, 78, 71, 1, 2, 3]),
                name: 'leak.png',
                contentType: 'image/png',
              ),
            ),
          ],
        );
        expect(find.byKey(const Key('photos-card')), findsOneWidget);
        expect(find.text('Photos of the problem'), findsOneWidget);
        expect(find.text('Before the work'), findsOneWidget);
        expect(find.text('Oil near the clutch'), findsOneWidget);

        await tester.ensureVisible(find.byKey(const Key('add-photo-REQUEST')));
        await tester.tap(find.byKey(const Key('add-photo-REQUEST')));
        await tester.pumpAndSettle();
        expect(backend.calls, contains('POST bookings/b1/photos'));
        expect(
          backend.lastBody['POST bookings/b1/photos'],
          isA<Uint8List>(),
          reason: 'the picture itself is the request body',
        );
        expect(
          backend.calls.where((c) => c == 'GET bookings/b1').length,
          greaterThan(1),
          reason: 'the page reloads to show it',
        );
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets(
      'once the booking is over the pictures stay, but there is no way to add more',
      (tester) async {
        await open(tester, {
          ...booking(status: 'COMPLETED'),
          'canAddPhotos': false,
          'photos': [photo('f1', 'AFTER', 'MECHANIC', caption: 'Finished')],
        });
        expect(find.text('After the work'), findsOneWidget);
        expect(find.byKey(const Key('add-photo-REQUEST')), findsNothing);
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets(
      'a booking with no pictures that cannot take any shows no photos card at all',
      (tester) async {
        await open(tester, {
          ...booking(status: 'COMPLETED'),
          'canAddPhotos': false,
          'photos': [],
        });
        expect(find.byKey(const Key('photos-card')), findsNothing);
        await tester.pumpWidget(const SizedBox());
      },
    );
  });

  group('pictures on a new request', () {
    FakeBackend backendFor(FakeHandler photoRoute) => FakeBackend({
      'GET auth/me': (_) => _user,
      'GET public/config': (_) => {
        'brandName': 'TractorMitra',
        'devMode': false,
        'paymentsMode': 'simulated',
      },
      'GET customer/tractors': (_) => [
        {
          'id': 't1',
          'displayName': 'Mahindra 575 DI',
          'brandName': 'Mahindra',
          'modelName': '575 DI',
          'variantName': '2WD',
          'horsepower': 45,
          'purchaseYear': 2022,
          'ageYears': 4,
          'photoUrl': null,
        },
      ],
      'GET catalogue/time-slots': (_) => [
        {'id': 's1', 'label': 'Morning', 'start': '08:00', 'end': '12:00'},
      ],
      'GET bookings': (_) => {'items': [], 'nextCursor': null},
      'POST bookings': (_) => {'id': 'b1'},
      'POST bookings/b1/photos': photoRoute,
      'GET bookings/b1': (_) => {
        'id': 'b1',
        'bookingNo': 'BK-1',
        'status': 'REQUESTED',
        'scheduledStart': null,
        'timeSlot': {'label': 'Morning'},
        'serviceAddress': 'Home farm, Sikar',
        'tractor': {'displayName': 'Mahindra 575 DI'},
        'requestKind': 'SPARE_PARTS',
        'requestLabel': 'Spare parts purchase',
        'customerNotes': 'Air filter, one',
        'services': [],
        'parts': [],
        'timeline': [],
        'quote': null,
        'invoice': null,
      },
    });

    Future<void> fillAndSend(WidgetTester tester, FakeBackend backend) async {
      tester.view.physicalSize = const Size(800, 4200);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(
        testScope(
          role: AppRole.customer,
          backend: backend,
          child: const CustomerApp(),
          signedIn: true,
          overrides: [
            photoPickerProvider.overrideWithValue(
              (_) async => PickedPhoto(
                bytes: Uint8List.fromList([137, 80, 78, 71, 1, 2, 3]),
                name: 'leak.png',
                contentType: 'image/png',
              ),
            ),
          ],
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('request-SPARE_PARTS')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const Key('request-notes')),
        'Air filter, one',
      );
      await tester.enterText(
        find.byKey(const Key('address-field')),
        'Home farm, Sikar',
      );
      await tester.tap(find.byKey(const Key('slot-Morning')));
      await tester.pump();
      await tester.ensureVisible(find.byKey(const Key('problem-photo-add')));
      await tester.tap(find.byKey(const Key('problem-photo-add')));
      await tester.pumpAndSettle();
      expect(
        find.byKey(const Key('problem-photo-remove-0')),
        findsOneWidget,
        reason: 'the chosen picture is shown with a way to remove it',
      );
      await tester.tap(find.byKey(const Key('place-booking')));
      await tester.pumpAndSettle();
    }

    testWidgets(
      'are uploaded once the request exists, then the customer lands on the booking',
      (tester) async {
        final backend = backendFor((_) => {'id': 'b1'});
        await fillAndSend(tester, backend);
        expect(
          backend.calls,
          containsAllInOrder(['POST bookings', 'POST bookings/b1/photos']),
        );
        expect(backend.lastBody['POST bookings/b1/photos'], isA<Uint8List>());
        expect(find.text('Spare parts purchase'), findsWidgets);
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets(
      'a failed upload does not lose the request: the customer is told and can add it later',
      (tester) async {
        final backend = backendFor(
          (_) => const FakeError(
            422,
            'IMAGE_TYPE_NOT_ALLOWED',
            'Only JPEG, PNG or WebP pictures are accepted.',
          ),
        );
        await fillAndSend(tester, backend);
        expect(backend.calls, contains('POST bookings'));
        expect(
          find.text('Spare parts purchase'),
          findsWidgets,
          reason: 'the request was saved, so they are on its page',
        );
        expect(find.textContaining('could not be uploaded'), findsOneWidget);
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets(
      'what the customer typed is still there after the form is scrolled far away and back',
      (tester) async {
        final backend = backendFor((_) => {'id': 'b1'});
        tester.view.physicalSize = const Size(800, 4200);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        await tester.pumpWidget(
          testScope(
            role: AppRole.customer,
            backend: backend,
            child: const CustomerApp(),
            signedIn: true,
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('request-SPARE_PARTS')));
        await tester.pumpAndSettle();
        await tester.enterText(
          find.byKey(const Key('request-notes')),
          'Air filter, one',
        );
        await tester.pump();
        tester.view.physicalSize = const Size(390, 360); // now a short screen, so the notes box really is unloaded when scrolled away
        await tester.pumpAndSettle();

        await tester.drag(
          find.byType(ListView).first,
          const Offset(0, -4000),
        ); // to the bottom of the form
        await tester.pumpAndSettle();
        expect(
          find.byKey(const Key('request-notes')),
          findsNothing,
          reason: 'the notes box is far enough away to be unloaded',
        );
        await tester.scrollUntilVisible(
          find.byKey(const Key('request-notes')),
          -200,
          scrollable: find.byType(Scrollable).first,
        ); // and back up to it
        await tester.pumpAndSettle();
        expect(
          tester
              .widget<TextField>(find.byKey(const Key('request-notes')))
              .controller!
              .text,
          'Air filter, one',
        );
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets('can be removed again before sending', (tester) async {
      final backend = backendFor((_) => {'id': 'b1'});
      tester.view.physicalSize = const Size(800, 4200);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(
        testScope(
          role: AppRole.customer,
          backend: backend,
          child: const CustomerApp(),
          signedIn: true,
          overrides: [
            photoPickerProvider.overrideWithValue(
              (_) async => PickedPhoto(
                bytes: Uint8List.fromList([137, 80, 78, 71, 1, 2, 3]),
                name: 'leak.png',
                contentType: 'image/png',
              ),
            ),
          ],
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('request-SPARE_PARTS')));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const Key('problem-photo-add')));
      await tester.tap(find.byKey(const Key('problem-photo-add')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('problem-photo-remove-0')), findsOneWidget);
      await tester.tap(find.byKey(const Key('problem-photo-remove-0')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('problem-photo-remove-0')), findsNothing);
      await tester.pumpWidget(const SizedBox());
    });
  });
}

/// Stands in for the Google / Apple sign-in sheets: records what was asked for and answers with a fixed token.
class _FakeSocialSource implements SocialTokenSource {
  final asked = <SocialProvider>[];
  @override
  Future<SocialCredential?> obtain(SocialProvider provider, SocialSignInConfig config, {required String app}) async {
    asked.add(provider);
    return SocialCredential(idToken: 'id-token-${provider.name}');
  }
}
