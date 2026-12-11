import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

void main() {
  group('ApiException.fromDio', () {
    DioException failure(int status, Object? body) {
      final request = RequestOptions(path: 'x');
      return DioException(requestOptions: request, response: Response(requestOptions: request, statusCode: status, data: body), type: DioExceptionType.badResponse);
    }

    test('reads code, detail, field errors and context from problem+json', () {
      final e = ApiException.fromDio(failure(409, {
        'code': 'COMPLETION_CODE_INVALID',
        'detail': 'That code is not right.',
        'context': {'attemptsLeft': 3},
        'errors': [
          {'field': 'code', 'message': 'Must be 6 digits'},
        ],
      }));
      expect(e.status, 409);
      expect(e.code, 'COMPLETION_CODE_INVALID');
      expect(e.message, 'That code is not right.');
      expect(e.context['attemptsLeft'], 3);
      expect(e.fieldErrors['code'], 'Must be 6 digits');
    });

    test('falls back to plain words when the server sends no detail', () {
      expect(ApiException.fromDio(failure(404, <String, dynamic>{})).message, 'That could not be found.');
      expect(ApiException.fromDio(failure(429, 'oops')).message, startsWith('Too many attempts'));
    });

    test('no response means a network problem, never a crash', () {
      final e = ApiException.fromDio(DioException(requestOptions: RequestOptions(path: 'x'), type: DioExceptionType.connectionError));
      expect(e.isNetwork, isTrue);
      expect(e.message, contains('Cannot reach the server'));
    });
  });

  group('money helpers', () {
    test('isNegativeMoney ignores a minus on zero', () {
      expect(isNegativeMoney('-60.00'), isTrue);
      expect(isNegativeMoney('-0.00'), isFalse);
      expect(isNegativeMoney('60.00'), isFalse);
      expect(absMoney('-60.00'), '60.00');
    });
  });

  testWidgets('MoneyLines adds approved extra parts to the total (parts carry no tax)', (tester) async {
    const doc = MoneyDoc(
      number: null,
      status: 'ACCEPTED',
      subtotal: '1500.00',
      taxTotal: '270.00',
      grandTotal: '1770.00',
      lines: [
        MoneyLine(description: 'Engine oil change', itemType: 'SERVICE', quantity: '1', unitPrice: '1200.00', taxAmount: '216.00', lineTotal: '1416.00'),
        MoneyLine(description: 'Engine oil change - labour', itemType: 'LABOUR', quantity: '1', unitPrice: '300.00', taxAmount: '54.00', lineTotal: '354.00'),
      ],
    );
    const part = ExtraPart(id: 'p1', name: 'Oil seal kit', quantity: '1', unitPrice: '450.00', lineTotal: '450.00', status: 'APPROVED');

    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: MoneyLines(doc: doc, extraParts: [part]))));
    expect(find.text('Oil seal kit × 1'), findsOneWidget);
    expect(find.text('₹2,220.00'), findsOneWidget);
    expect(find.text('Total with extra parts'), findsOneWidget);

    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: MoneyLines(doc: doc))));
    expect(find.text('₹1,770.00'), findsOneWidget);
    expect(find.text('Total'), findsOneWidget);
  });

  group('StageTracker', () {
    Tracker tracker({bool cancelled = false}) => Tracker(
          cancelled: cancelled,
          currentKey: cancelled ? null : 'inspection',
          stages: const [
            TrackerStage(key: 'submitted', label: 'Request submitted', state: 'done'),
            TrackerStage(key: 'confirmed', label: 'Mechanic confirmed', state: 'skipped'),
            TrackerStage(key: 'inspection', label: 'Inspection started', state: 'current'),
            TrackerStage(key: 'estimate', label: 'Estimate shared', state: 'upcoming'),
          ],
        );

    testWidgets('lists every stage, and its animation comes to rest by itself', (tester) async {
      await tester.pumpWidget(MaterialApp(home: Scaffold(body: SingleChildScrollView(child: StageTracker(tracker: tracker(), audienceHint: 'Your answer is needed')))));
      // pumpAndSettle only returns when no animation is still running: the pulse must stop on its own.
      await tester.pumpAndSettle(const Duration(milliseconds: 100), EnginePhase.sendSemanticsUpdate, const Duration(seconds: 30));

      for (final k in ['submitted', 'confirmed', 'inspection', 'estimate']) {
        expect(find.byKey(Key('stage-$k')), findsOneWidget);
      }
      expect(find.text('Your answer is needed'), findsOneWidget, reason: 'the hint sits under the current stage only');
      expect(find.text('Not needed for this job'), findsOneWidget);
    });

    testWidgets('shows everything at once when the device asks for reduced motion', (tester) async {
      await tester.pumpWidget(MediaQuery(data: const MediaQueryData(disableAnimations: true), child: MaterialApp(home: Scaffold(body: StageTracker(tracker: tracker())))));
      await tester.pump(); // a single frame: no waiting for rows to fade in
      expect(tester.widget<Opacity>(find.descendant(of: find.byKey(const Key('stage-estimate')), matching: find.byType(Opacity))).opacity, 1.0);
    });

    testWidgets('reads out each stage with its state for a screen reader', (tester) async {
      final handle = tester.ensureSemantics();
      await tester.pumpWidget(MaterialApp(home: Scaffold(body: StageTracker(tracker: tracker()))));
      await tester.pumpAndSettle(const Duration(milliseconds: 100), EnginePhase.sendSemanticsUpdate, const Duration(seconds: 30));
      expect(find.bySemanticsLabel(RegExp('Inspection started, now')), findsOneWidget);
      expect(find.bySemanticsLabel(RegExp('Mechanic confirmed, not needed for this job')), findsOneWidget);
      expect(find.bySemanticsLabel(RegExp('Estimate shared, coming up')), findsOneWidget);
      handle.dispose();
    });

    testWidgets('TrackerSummary counts only the stages this job needs', (tester) async {
      await tester.pumpWidget(MaterialApp(home: Scaffold(body: TrackerSummary(tracker: tracker()))));
      expect(find.text('Inspection started'), findsOneWidget);
      expect(tester.widget<LinearProgressIndicator>(find.byType(LinearProgressIndicator)).value, closeTo(1 / 3, 0.0001), reason: '1 of the 3 needed stages is done; the skipped one is not counted');
    });

    test('Tracker.maybe reads what the server sends and ignores anything else', () {
      final t = Tracker.maybe({
        'currentKey': 'approval',
        'cancelled': false,
        'stages': [
          {'key': 'approval', 'label': 'Customer approval pending', 'state': 'current', 'at': null},
        ],
      })!;
      expect(t.currentKey, 'approval');
      expect(t.stages.single.isCurrent, isTrue);
      expect(Tracker.maybe(null), isNull);
      expect(Tracker.maybe('nope'), isNull);
    });
  });

  testWidgets('MoneyLines shows a line of several units at its full amount, not the price of one', (tester) async {
    const doc = MoneyDoc(
      number: null,
      status: 'APPROVED',
      subtotal: '600.00',
      taxTotal: '0.00',
      grandTotal: '600.00',
      lines: [MoneyLine(description: 'Clutch overhaul', itemType: 'LABOUR', quantity: '2', unitPrice: '300.00', taxAmount: '0.00', lineTotal: '600.00')],
    );
    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: MoneyLines(doc: doc))));
    expect(find.text('Clutch overhaul × 2'), findsOneWidget);
    expect(find.text('₹600.00'), findsNWidgets(2), reason: 'the line and the total');
  });

  group('SpecSheetView', () {
    const groups = [
      SpecGroup(title: 'Engine', rows: [SpecRow('Cylinders', '4')]),
    ];
    Future<void> show(WidgetTester tester, SpecSheet sheet) => tester.pumpWidget(MaterialApp(home: Scaffold(body: SingleChildScrollView(child: SpecSheetView(spec: sheet)))));

    testWidgets('a verified sheet says where it was read and offers the link', (tester) async {
      await show(tester, const SpecSheet(isVerified: true, source: 'Maker product page', sourceUrl: 'https://example.org/p', groups: groups));
      expect(find.textContaining('Verified: read from the maker'), findsOneWidget);
      expect(find.text('Source: Maker product page'), findsOneWidget);
      expect(find.byKey(const Key('spec-source-link')), findsOneWidget);
    });

    testWidgets('a sheet marked verified long ago with no link is flagged, not trusted', (tester) async {
      await show(tester, const SpecSheet(isVerified: true, groups: groups));
      expect(find.textContaining('no source link was recorded'), findsOneWidget);
      expect(find.byKey(const Key('spec-source-link')), findsNothing);
    });

    testWidgets('an unverified sheet carries the warning', (tester) async {
      await show(tester, const SpecSheet(isVerified: false, groups: groups));
      expect(find.textContaining('Not verified'), findsOneWidget);
    });

    test('only https links can be opened', () async {
      await expectLater(openLink('http://example.org'), throwsA(isA<ApiException>()));
      await expectLater(openLink('javascript:alert(1)'), throwsA(isA<ApiException>()));
    });
  });
}
