import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/testing.dart';
import 'package:tractor_core/tractor_core.dart';

/// Remembers the one request it was given, so a test can look at exactly what went over the wire.
class _Capture implements HttpClientAdapter {
  RequestOptions? options;
  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    this.options = options;
    return ResponseBody.fromString('{"id":"b1"}', 200, headers: {
      Headers.contentTypeHeader: ['application/json'],
    });
  }

  @override
  void close({bool force = false}) {}
}

Map<String, Object?> _photo(String id, String purpose, {String by = 'MECHANIC', String? caption}) =>
    {'id': id, 'url': '/files/$id', 'purpose': purpose, 'caption': caption, 'by': by, 'at': '2026-12-15T05:00:00.000Z'};

Map<String, Object?> _bookingJson([Map<String, Object?> extra = const {}]) => {
      'id': 'b1',
      'bookingNo': 'BK-1',
      'status': 'ARRIVED',
      'timeSlot': {'label': 'Morning'},
      'tractor': {'displayName': 'Mahindra 575 DI'},
      ...extra,
    };

void main() {
  group('booking photos in the model', () {
    test('a booking detail carries its pictures, what may be added, and whether the customer may add more', () {
      final b = BookingDetail.fromJson(_bookingJson({
        'photos': [_photo('f1', 'REQUEST', by: 'CUSTOMER', caption: 'Oil near the clutch'), _photo('f2', 'BEFORE')],
        'photoPurposes': ['BEFORE', 'INSPECTION'],
        'canAddPhotos': true,
      }));
      expect(b.photos.map((p) => '${p.purpose}/${p.by}'), ['REQUEST/CUSTOMER', 'BEFORE/MECHANIC']);
      expect(b.photos.first.caption, 'Oil near the clutch');
      expect(b.photos.first.url, '/files/f1');
      expect(b.photos.first.at, isNotNull);
      expect(b.photoPurposes, ['BEFORE', 'INSPECTION']);
      expect(b.canAddPhotos, isTrue);
    });

    test('an answer from before photos existed reads as: no pictures, none to add', () {
      final b = BookingDetail.fromJson(_bookingJson());
      expect(b.photos, isEmpty);
      expect(b.photoPurposes, isEmpty);
      expect(b.canAddPhotos, isFalse);
    });

    test('only an explicit true lets the customer add pictures', () {
      expect(BookingDetail.fromJson(_bookingJson({'canAddPhotos': 'yes'})).canAddPhotos, isFalse);
      expect(BookingDetail.fromJson(_bookingJson({'canAddPhotos': null})).canAddPhotos, isFalse);
    });
  });

  group('ApiClient.postBytes', () {
    test('sends the picture itself as the body, with its type, an encoded file name and the query', () async {
      final capture = _Capture();
      final client = ApiClient(tokens: MemoryTokenStore(), dio: Dio(BaseOptions(baseUrl: 'http://fake.test/api/v1/'))..httpClientAdapter = capture);
      final bytes = Uint8List.fromList([137, 80, 78, 71, 1, 2, 3]);

      final answer = await client.postBytes('mechanic/jobs/b1/photos', bytes, contentType: 'image/png', fileName: 'leak near wheel #1.png', query: {'purpose': 'BEFORE'});

      final o = capture.options!;
      expect(answer, {'id': 'b1'});
      expect(o.method, 'POST');
      expect(o.path, 'mechanic/jobs/b1/photos');
      expect(o.data, bytes, reason: 'raw bytes, not a JSON or multipart wrapper');
      expect(o.contentType, 'image/png');
      expect(o.queryParameters, {'purpose': 'BEFORE'});
      expect(o.headers['x-file-name'], Uri.encodeComponent('leak near wheel #1.png'), reason: 'a name with spaces or # must survive as a header');
    });

    test('a refusal from the server comes back as an ApiException carrying its plain-words message', () async {
      final backend = FakeBackend({'POST bookings/b1/photos': (_) => const FakeError(422, 'IMAGE_TYPE_NOT_ALLOWED', 'Only JPEG, PNG or WebP pictures are accepted.')});
      final client = ApiClient(tokens: MemoryTokenStore(), dio: Dio(BaseOptions(baseUrl: 'http://fake.test/api/v1/'))..httpClientAdapter = backend);
      await expectLater(
        client.postBytes('bookings/b1/photos', Uint8List.fromList([1, 2, 3]), contentType: 'image/png'),
        throwsA(isA<ApiException>().having((e) => e.code, 'code', 'IMAGE_TYPE_NOT_ALLOWED').having((e) => e.message, 'message', contains('JPEG, PNG or WebP'))),
      );
    });
  });

  group('BookingPhotosCard', () {
    Future<void> show(WidgetTester tester, Widget card) async {
      tester.view.physicalSize = const Size(800, 2400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(testScope(role: AppRole.customer, backend: FakeBackend({}), child: MaterialApp(home: Scaffold(body: SingleChildScrollView(child: card)))));
      await tester.pumpAndSettle();
    }

    List<BookingPhoto> sample() => [
          BookingPhoto.fromJson(_photo('f3', 'AFTER')),
          BookingPhoto.fromJson(_photo('f1', 'REQUEST', by: 'CUSTOMER', caption: 'Oil near the clutch')),
          BookingPhoto.fromJson(_photo('f2', 'BEFORE')),
        ];

    testWidgets('groups pictures by what they are for, in the order the job goes, whatever order they arrive in', (tester) async {
      await show(tester, BookingPhotosCard(photos: sample()));
      final request = tester.getTopLeft(find.text('Photos of the problem')).dy;
      final before = tester.getTopLeft(find.text('Before the work')).dy;
      final after = tester.getTopLeft(find.text('After the work')).dy;
      expect(request, lessThan(before));
      expect(before, lessThan(after));
      expect(find.text('Oil near the clutch'), findsOneWidget, reason: 'a caption is shown with its picture');
      expect(find.byKey(const Key('photo-f1')), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets("the mechanic's screen can retitle the customer's pictures", (tester) async {
      await show(tester, BookingPhotosCard(photos: sample(), requestTitle: "Customer's photos of the problem"));
      expect(find.text("Customer's photos of the problem"), findsOneWidget);
      expect(find.text('Photos of the problem'), findsNothing);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('shows an add button for each kind it was given, and tapping one reports which', (tester) async {
      final asked = <String>[];
      await show(tester, BookingPhotosCard(photos: const [], addPurposes: const ['BEFORE', 'INSPECTION'], onAdd: (p) async => asked.add(p)));
      expect(find.text('No pictures yet.'), findsOneWidget);
      expect(find.byKey(const Key('add-photo-BEFORE')), findsOneWidget);
      expect(find.byKey(const Key('add-photo-INSPECTION')), findsOneWidget);
      expect(find.byKey(const Key('add-photo-AFTER')), findsNothing, reason: 'only what the server allowed');
      await tester.tap(find.byKey(const Key('add-photo-INSPECTION')));
      await tester.pump();
      expect(asked, ['INSPECTION']);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('with pictures but nothing to add it is view-only', (tester) async {
      await show(tester, BookingPhotosCard(photos: sample(), onAdd: (_) async {}));
      expect(find.byKey(const Key('photos-card')), findsOneWidget);
      expect(find.byType(OutlinedButton), findsNothing);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('with no pictures and nothing to add it takes no room at all', (tester) async {
      await show(tester, const BookingPhotosCard(photos: []));
      expect(find.byKey(const Key('photos-card')), findsNothing);
      await show(tester, BookingPhotosCard(photos: const [], addPurposes: const ['REQUEST'])); // add buttons but no handler: still nothing to show
      expect(find.byKey(const Key('photos-card')), findsNothing);
      await tester.pumpWidget(const SizedBox());
    });
  });
}
