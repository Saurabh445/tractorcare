import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tractor_core/tractor_core.dart';

void main() {
  test('push is off in a build without the Firebase values', () {
    expect(PushConfig.enabled, isFalse);
  });

  testWidgets('without push the bridge only shows its child and never touches Firebase', (tester) async {
    var opened = 0;
    await tester.pumpWidget(ProviderScope(
      overrides: [appRoleProvider.overrideWithValue(AppRole.customer)],
      child: MaterialApp(home: PushBridge(onOpenBooking: (_) => opened++, child: const Text('home'))),
    ));
    expect(find.text('home'), findsOneWidget);
    expect(opened, 0);
  });
}
