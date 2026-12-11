import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/testing.dart';
import 'package:tractor_core/tractor_core.dart';

/// Every type the server can send (`NOTIFICATION_TYPES` in backend/src/modules/notifications/notification-events.ts).
/// If the server gains a type, add it here and give it an icon in `notificationLook`.
const _serverTypes = [
  'NEW_BOOKING',
  'BOOKING_RECEIVED',
  'JOB_ASSIGNED',
  'MECHANIC_ASSIGNED',
  'JOB_REMOVED',
  'VISIT_CONFIRMED',
  'JOB_REJECTED',
  'JOB_EN_ROUTE',
  'JOB_ARRIVED',
  'INSPECTION_STARTED',
  'WORK_STARTED',
  'WORK_FINISHED',
  'PROGRESS_UPDATE',
  'ESTIMATE_SENT',
  'ESTIMATE_APPROVED',
  'ESTIMATE_DECLINED',
  'PART_PROPOSED',
  'PART_APPROVED',
  'PART_DECLINED',
  'JOB_COMPLETED',
  'PAYMENT_RECEIVED',
  'CASH_RECORDED',
  'CASH_REJECTED',
  'JOB_CANCELLED',
  'BOOKING_CANCELLED',
];

Map<String, Object?> _note(String id, String type, String title, {bool read = false, String? bookingId = 'b1'}) => {
      'id': id,
      'type': type,
      'title': title,
      'body': 'Body of $title',
      'data': bookingId == null ? {} : {'bookingId': bookingId, 'bookingNo': 'BK-1'},
      'isRead': read,
      'createdAt': '2026-12-08T10:00:00.000Z',
    };

Widget _screen(FakeBackend backend, {void Function(String)? onOpen, bool bellOnly = false}) => testScope(
      role: AppRole.customer,
      backend: backend,
      signedIn: true,
      child: MaterialApp(
        theme: buildTractorTheme(),
        home: bellOnly ? Scaffold(appBar: AppBar(actions: [NotificationBell(onPressed: () => onOpen?.call('bell'))])) : NotificationsScreen(onOpenBooking: onOpen ?? (_) {}),
      ),
    );

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 6; i++) {
    await tester.pump(const Duration(milliseconds: 150));
  }
}

void main() {
  test('every kind of notification the server sends has its own icon, and an unknown one still gets a bell', () {
    final unknown = notificationLook('SOMETHING_NEW').icon;
    for (final type in _serverTypes) {
      expect(notificationLook(type).icon, isNot(unknown), reason: '$type needs an icon of its own');
    }
  });

  testWidgets('the bell shows how many are unread, and nothing when there are none', (tester) async {
    final backend = FakeBackend({
      'GET me/notifications': (_) => {'unreadCount': 3, 'items': [_note('n1', 'JOB_ASSIGNED', 'One'), _note('n2', 'JOB_ASSIGNED', 'Two'), _note('n3', 'JOB_ASSIGNED', 'Three')]},
    });
    String? tapped;
    await tester.pumpWidget(_screen(backend, bellOnly: true, onOpen: (v) => tapped = v));
    await _settle(tester);

    expect(find.text('3'), findsOneWidget);
    expect(find.byTooltip('Notifications, 3 unread'), findsOneWidget);
    await tester.tap(find.byKey(const Key('notification-bell')));
    expect(tapped, 'bell');

    final quiet = FakeBackend({'GET me/notifications': (_) => {'unreadCount': 0, 'items': <Object>[]}});
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(_screen(quiet, bellOnly: true));
    await _settle(tester);
    expect(find.byTooltip('Notifications'), findsOneWidget);
    expect(find.text('0'), findsNothing, reason: 'an empty badge would only be noise');
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('the list marks unread ones, and tapping one reads it and opens its booking', (tester) async {
    final backend = FakeBackend({
      'GET me/notifications': (_) => {
            'unreadCount': 1,
            'items': [_note('n1', 'ESTIMATE_SENT', 'Estimate ₹1800 for BK-1'), _note('n2', 'JOB_EN_ROUTE', 'Suresh is on the way', read: true)],
          },
      'POST me/notifications/n1/read': (_) => {'id': 'n1'},
    });
    String? opened;
    await tester.pumpWidget(_screen(backend, onOpen: (id) => opened = id));
    await _settle(tester);

    expect(find.text('Estimate ₹1800 for BK-1'), findsOneWidget);
    expect(find.text('Suresh is on the way'), findsOneWidget);
    expect(find.byKey(const Key('unread-n1')), findsOneWidget, reason: 'the unread one has a dot');
    expect(find.byKey(const Key('unread-n2')), findsNothing, reason: 'the read one does not');

    await tester.tap(find.byKey(const Key('notification-n1')));
    await _settle(tester);
    expect(backend.calls, contains('POST me/notifications/n1/read'));
    expect(opened, 'b1');
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('a notification about no booking is read but opens nothing', (tester) async {
    final backend = FakeBackend({
      'GET me/notifications': (_) => {'unreadCount': 1, 'items': [_note('n9', 'PROGRESS_UPDATE', 'A general note', bookingId: null)]},
      'POST me/notifications/n9/read': (_) => {'id': 'n9'},
    });
    var opened = 0;
    await tester.pumpWidget(_screen(backend, onOpen: (_) => opened++));
    await _settle(tester);
    await tester.tap(find.byKey(const Key('notification-n9')));
    await _settle(tester);
    expect(backend.calls, contains('POST me/notifications/n9/read'));
    expect(opened, 0);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('"Mark all read" clears every unread one in one call, and only shows while there are some', (tester) async {
    var unread = true;
    final backend = FakeBackend({
      'GET me/notifications': (_) => {'unreadCount': unread ? 2 : 0, 'items': [_note('n1', 'JOB_ASSIGNED', 'First', read: !unread), _note('n2', 'JOB_ASSIGNED', 'Second', read: !unread)]},
      'POST me/notifications/read-all': (_) {
        unread = false;
        return {'marked': 2};
      },
    });
    await tester.pumpWidget(_screen(backend));
    await _settle(tester);

    await tester.tap(find.byKey(const Key('mark-all-read')));
    await _settle(tester);
    expect(backend.calls, contains('POST me/notifications/read-all'));
    expect(find.byKey(const Key('mark-all-read')), findsNothing, reason: 'nothing is left to mark');
    expect(find.byKey(const Key('unread-n1')), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('with nothing to show it says so in plain words', (tester) async {
    final backend = FakeBackend({'GET me/notifications': (_) => {'unreadCount': 0, 'items': <Object>[]}});
    await tester.pumpWidget(_screen(backend));
    await _settle(tester);
    expect(find.text('Nothing yet'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('a failed mark-as-read does not stop the person from opening the booking', (tester) async {
    final backend = FakeBackend({
      'GET me/notifications': (_) => {'unreadCount': 1, 'items': [_note('n1', 'JOB_COMPLETED', 'BK-1 is complete')]},
      'POST me/notifications/n1/read': (_) => const FakeError(500, 'SERVER_ERROR', 'Something broke'),
    });
    String? opened;
    await tester.pumpWidget(_screen(backend, onOpen: (id) => opened = id));
    await _settle(tester);
    await tester.tap(find.byKey(const Key('notification-n1')));
    await _settle(tester);
    expect(opened, 'b1');
    await tester.pumpWidget(const SizedBox());
  });
}
