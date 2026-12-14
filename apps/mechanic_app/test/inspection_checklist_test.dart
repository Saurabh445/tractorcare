import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tractor_core/tractor_core.dart';

import 'package:mechanic_app/features/estimate_builder_screen.dart';
import 'package:mechanic_app/features/inspection_checklist_screen.dart';

/// The inspection checklist from the design deck: tap OK / Fix / New per item; items that need work can become
/// estimate lines.
void main() {
  Future<ChecklistResult?> open(WidgetTester tester, {List<ChecklistEntry> initial = const [], bool canEstimate = true, List<List<ChecklistEntry>>? saved}) async {
    tester.view.physicalSize = const Size(800, 3000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    ChecklistResult? result;
    await tester.pumpWidget(MaterialApp(
      home: Builder(
        builder: (context) => Scaffold(
          body: TextButton(
            onPressed: () async {
              result = await Navigator.of(context).push<ChecklistResult>(MaterialPageRoute(
                builder: (_) => InspectionChecklistScreen(
                  initial: initial,
                  canEstimate: canEstimate,
                  onSave: (entries) async {
                    saved?.add(entries);
                    return true;
                  },
                ),
              ));
            },
            child: const Text('open'),
          ),
        ),
      ),
    ));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    return result;
  }

  testWidgets('only items tapped are saved; Fix and New items offer the estimate', (tester) async {
    final saved = <List<ChecklistEntry>>[];
    await open(tester, saved: saved);
    expect(find.text('Engine oil level and colour'), findsOneWidget);
    expect(find.byKey(const Key('checklist-estimate')), findsNothing, reason: 'nothing needs work yet');

    await tester.tap(find.byKey(const Key('checklist-0-OK')));
    await tester.tap(find.byKey(const Key('checklist-3-REPLACE'))); // Fuel filter
    await tester.tap(find.byKey(const Key('checklist-7-FIX'))); // Brakes
    await tester.pump();
    await tester.enterText(find.byKey(const Key('checklist-3-note')), 'Clogged');
    // A second tap on the same choice clears it.
    await tester.tap(find.byKey(const Key('checklist-0-OK')));
    await tester.tap(find.byKey(const Key('checklist-0-OK')));
    await tester.pump();
    expect(find.text('Save and build the estimate (2 items)'), findsOneWidget);

    await tester.tap(find.byKey(const Key('checklist-estimate')));
    await tester.pumpAndSettle();
    expect(saved, hasLength(1));
    expect([for (final e in saved.single) e.toJson()], [
      {'item': 'Engine oil level and colour', 'result': 'OK'},
      {'item': 'Fuel filter', 'result': 'REPLACE', 'note': 'Clogged'},
      {'item': 'Brakes (left and right)', 'result': 'FIX'},
    ]);
  });

  testWidgets('an empty checklist is not saved, and an earlier checklist with an extra item is shown again', (tester) async {
    final saved = <List<ChecklistEntry>>[];
    await open(tester, saved: saved, canEstimate: false, initial: const [ChecklistEntry(item: 'PTO shaft', result: 'FIX', note: 'Noisy')]);
    expect(find.descendant(of: find.byKey(const Key('checklist-row-12')), matching: find.text('PTO shaft')), findsOneWidget);
    expect(find.byKey(const Key('checklist-estimate')), findsNothing, reason: 'no estimate can be sent at this stage');
    await tester.tap(find.byKey(const Key('checklist-12-FIX'))); // clears the only choice
    await tester.pump();
    await tester.tap(find.byKey(const Key('checklist-save')));
    await tester.pumpAndSettle();
    expect(saved, isEmpty);
    expect(find.text('Tap OK, Fix or New on at least one item.'), findsOneWidget);
  });

  testWidgets('the estimate builder starts with the lines from the checklist', (tester) async {
    await tester.pumpWidget(MaterialApp(
      home: EstimateBuilderScreen(
        extraWork: false,
        initialLines: const [('PART', 'Fuel filter'), ('LABOUR', 'Repair: Brakes (left and right)')],
        onSend: (_) async => true,
      ),
    ));
    await tester.pumpAndSettle();
    expect(find.text('Fuel filter'), findsOneWidget);
    expect(find.text('Repair: Brakes (left and right)'), findsOneWidget);
  });
}
