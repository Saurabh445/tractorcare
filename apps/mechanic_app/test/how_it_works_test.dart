import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/testing.dart';
import 'package:tractor_core/tractor_core.dart';

import 'package:mechanic_app/app.dart';

const _mechanic = {'id': 'm1', 'role': 'MECHANIC', 'phone': '+919000000002', 'fullName': 'Suresh Kumar', 'mechanicApprovalStatus': 'APPROVED'};

Future<void> _settle(WidgetTester tester) => tester.pumpAndSettle(const Duration(milliseconds: 100), EnginePhase.sendSemanticsUpdate, const Duration(seconds: 20));

void main() {
  testWidgets("a mechanic's first sign-in opens the mechanic guide, which ends on the jobs home screen", (tester) async {
    final store = MemoryGuideStore();
    final backend = FakeBackend({
      'GET public/config': (_) => {'brandName': 'TractorMitra', 'devMode': false, 'paymentsMode': 'simulated'},
      'POST auth/otp/request': (_) => {'resendAfterSeconds': 30, 'expiresInSeconds': 300},
      'POST auth/otp/verify': (_) => {'status': 'SIGNED_IN', 'tokens': {'accessToken': 'a1', 'refreshToken': 'r1'}, 'user': _mechanic},
      'GET auth/me': (_) => _mechanic,
    });
    await tester.pumpWidget(testScope(role: AppRole.mechanic, backend: backend, guideStore: store, child: const MechanicApp()));
    await _settle(tester);
    await tester.enterText(find.byKey(const Key('phone-field')), '9000000002');
    await tester.tap(find.byKey(const Key('send-code')));
    await _settle(tester);
    await tester.enterText(find.byKey(const Key('code-field')), '123456');
    await _settle(tester);

    expect(find.text('Welcome, service partner'), findsOneWidget);
    expect(find.text('Welcome to TractorMitra'), findsNothing, reason: 'the customer steps belong to the other app');
    for (final title in ['Your registered number is your account', 'How it works for mechanics', 'Get job requests', 'Accept and go', 'Do the service', 'Complete the job', 'Grow with TractorMitra']) {
      await tester.tap(find.byKey(const Key('guide-next')));
      await _settle(tester);
      expect(find.text(title), findsOneWidget);
    }
    await tester.tap(find.byKey(const Key('guide-start')));
    await _settle(tester);
    expect(find.byType(NavigationBar), findsOneWidget);
    expect(store.ids, {'m1'});
  });
}
