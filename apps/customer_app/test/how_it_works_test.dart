import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/testing.dart';
import 'package:tractor_core/tractor_core.dart';

import 'package:customer_app/app.dart';

const _user = {'id': 'u1', 'role': 'CUSTOMER', 'phone': '+919000000001', 'fullName': 'Ramesh Yadav'};

FakeBackend _backend() => FakeBackend({
      'GET public/config': (_) => {'brandName': 'TractorMitra', 'devMode': false, 'paymentsMode': 'simulated'},
      'POST auth/otp/request': (_) => {'resendAfterSeconds': 30, 'expiresInSeconds': 300},
      'POST auth/otp/verify': (_) => {
            'status': 'SIGNED_IN',
            'tokens': {'accessToken': 'a1', 'refreshToken': 'r1'},
            'user': _user,
          },
      'GET auth/me': (_) => _user,
      'GET customer/tractors': (_) => [],
      'GET bookings': (_) => {'items': [], 'nextCursor': null},
    });

Future<void> _signIn(WidgetTester tester) async {
  await tester.enterText(find.byKey(const Key('phone-field')), '9000000001');
  await tester.tap(find.byKey(const Key('send-code')));
  await _settle(tester);
  await tester.enterText(find.byKey(const Key('code-field')), '123456');
  await _settle(tester);
}

ProviderContainer _container(WidgetTester tester) => ProviderScope.containerOf(tester.element(find.byType(CustomerApp)));

void main() {
  testWidgets('the first sign-in opens the guide; Next and Back move; Skip goes home and it is not shown again', (tester) async {
    final store = MemoryGuideStore();
    await tester.pumpWidget(testScope(role: AppRole.customer, backend: _backend(), guideStore: store, child: const CustomerApp()));
    await _settle(tester);
    await _signIn(tester);

    expect(find.text('Welcome to TractorMitra'), findsOneWidget);
    expect(find.text('STEP 1 OF 8'), findsOneWidget);
    expect(find.byKey(const Key('guide-back')), findsNothing, reason: 'nothing to go back to on the first step');
    expect(find.byType(NavigationBar), findsNothing, reason: 'the guide comes before the home screen');

    await tester.tap(find.byKey(const Key('guide-next')));
    await _settle(tester);
    expect(find.text('Your mobile number is your account'), findsOneWidget);
    await tester.tap(find.byKey(const Key('guide-next')));
    await _settle(tester);
    expect(find.text('How TractorMitra works'), findsOneWidget);
    expect(find.text('A mechanic comes'), findsOneWidget);
    await tester.tap(find.byKey(const Key('guide-back')));
    await _settle(tester);
    expect(find.text('STEP 2 OF 8'), findsOneWidget);

    await tester.tap(find.byKey(const Key('guide-skip')));
    await _settle(tester);
    expect(find.byType(NavigationBar), findsOneWidget);
    expect(store.ids, {'u1'});

    // Sign out and in again on the same phone: straight to home.
    unawaited(_container(tester).read(sessionProvider.notifier).signOut());
    await _settle(tester);
    await _signIn(tester);
    expect(find.byKey(const Key('guide-pages')), findsNothing);
    expect(find.byType(NavigationBar), findsOneWidget);
  });

  testWidgets('swiping through all eight steps ends with Start using app, which opens home', (tester) async {
    final store = MemoryGuideStore();
    await tester.pumpWidget(testScope(role: AppRole.customer, backend: _backend(), guideStore: store, child: const CustomerApp()));
    await _settle(tester);
    await _signIn(tester);

    for (var i = 0; i < 7; i++) {
      await tester.fling(find.byKey(const Key('guide-pages')), const Offset(-500, 0), 1500);
      await _settle(tester);
    }
    expect(find.text('Stay maintained'), findsWidgets);
    expect(find.text('STEP 8 OF 8'), findsOneWidget);
    expect(find.byKey(const Key('guide-skip')), findsNothing);
    await tester.tap(find.byKey(const Key('guide-start')));
    await _settle(tester);
    expect(find.byType(NavigationBar), findsOneWidget);
    expect(store.ids, {'u1'});
  });

  testWidgets('Android back steps back, and from the first step leaves the guide for home', (tester) async {
    final store = MemoryGuideStore();
    await tester.pumpWidget(testScope(role: AppRole.customer, backend: _backend(), guideStore: store, child: const CustomerApp()));
    await _settle(tester);
    await _signIn(tester);
    await tester.tap(find.byKey(const Key('guide-next')));
    await _settle(tester);

    await tester.binding.handlePopRoute();
    await _settle(tester);
    expect(find.text('STEP 1 OF 8'), findsOneWidget);
    await tester.binding.handlePopRoute();
    await _settle(tester);
    expect(find.byType(NavigationBar), findsOneWidget);
    expect(store.ids, {'u1'});
  });

  testWidgets('opening the app with a saved sign-in never shows the guide', (tester) async {
    await tester.pumpWidget(testScope(role: AppRole.customer, backend: _backend(), signedIn: true, guideStore: MemoryGuideStore(), child: const CustomerApp()));
    await _settle(tester);
    expect(find.byKey(const Key('guide-pages')), findsNothing);
    expect(find.byType(NavigationBar), findsOneWidget);
  });

  testWidgets('Help & Support reopens the guide, and closing it returns to Help', (tester) async {
    await tester.pumpWidget(testScope(role: AppRole.customer, backend: _backend(), signedIn: true, child: const CustomerApp()));
    await _settle(tester);
    _container(tester).read(routerProvider).push('/help');
    await _settle(tester);

    await tester.tap(find.byKey(const Key('support-how-it-works')));
    await _settle(tester);
    expect(find.text('Welcome to TractorMitra'), findsOneWidget);
    await tester.tap(find.byKey(const Key('guide-skip')));
    await _settle(tester);
    expect(find.text('Help & Support'), findsOneWidget);
  });
}

/// Settles, or fails after 20 s of fake time instead of hanging the run.
Future<void> _settle(WidgetTester tester) => tester.pumpAndSettle(const Duration(milliseconds: 100), EnginePhase.sendSemanticsUpdate, const Duration(seconds: 20));
