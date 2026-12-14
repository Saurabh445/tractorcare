/// Helpers for widget tests of the two apps: a fake backend that answers by route, and a ProviderScope wired to it.
/// Import as `package:tractor_core/testing.dart`. Not part of the shipped API surface of `tractor_core.dart`.
library;

import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;

import 'tractor_core.dart';

/// Answer a route with this to simulate a failure (`{status, code, detail}` as RFC 9457 problem+json).
class FakeError {
  const FakeError(this.status, this.code, this.detail, {this.context});
  final int status;
  final String code;
  final String detail;

  /// Extra facts the server adds to some problems (e.g. {'warning': ...}).
  final Map<String, Object?>? context;
}

typedef FakeHandler = Object? Function(RequestOptions request);

/// Answers requests from a map keyed by `"METHOD path"`, e.g. `'GET bookings'`. Unknown routes answer 404, so a screen
/// that calls something the test did not expect fails loudly instead of hanging.
class FakeBackend implements HttpClientAdapter {
  FakeBackend(this.routes);

  final Map<String, FakeHandler> routes;

  /// Every request made, in order, as `"METHOD path"`.
  final List<String> calls = [];

  /// The JSON body of the most recent request to each route.
  final Map<String, Object?> lastBody = {};

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    final key = '${options.method} ${options.path}';
    calls.add(key);
    lastBody[key] = options.data;
    final handler = routes[key];
    if (handler == null) return _json({'status': 404, 'code': 'NOT_FOUND', 'detail': 'No fake route for $key'}, 404);
    final result = handler(options);
    if (result is FakeError) return _json({'status': result.status, 'code': result.code, 'detail': result.detail, if (result.context != null) 'context': result.context}, result.status);
    return _json(result, 200);
  }

  ResponseBody _json(Object? body, int status) => ResponseBody.fromString(jsonEncode(body), status, headers: {
        Headers.contentTypeHeader: [status >= 400 ? 'application/problem+json' : 'application/json'],
      });

  @override
  void close({bool force = false}) {}
}

/// A ProviderScope that runs [child] as the given app, talking to [backend] with an in-memory token store.
/// Pass [signedIn] to start with tokens, so the app asks `auth/me` instead of showing the login screen.
Widget testScope({required AppRole role, required FakeBackend backend, required Widget child, bool signedIn = false, Future<LatLng> Function()? gps, GuideStore? guideStore, List<Override> overrides = const []}) {
  // The sign-in scene loops forever; tests need screens that settle.
  TractorFieldScene.animationsEnabled = false;
  // No map tiles, GPS, secure storage or platform version in a widget test; every test starts in English.
  mapTilesEnabled = false;
  debugSetLanguage(AppLanguage.en);
  final store = MemoryTokenStore();
  if (signedIn) store.write(const StoredTokens(accessToken: 'test-access', refreshToken: 'test-refresh'));
  final dio = Dio(BaseOptions(baseUrl: 'http://fake.test/api/v1/'))..httpClientAdapter = backend;
  return ProviderScope(
    retry: (count, error) => null,
    overrides: [
      appRoleProvider.overrideWithValue(role),
      tokenStoreProvider.overrideWithValue(store),
      apiClientProvider.overrideWithValue(ApiClient(tokens: store, dio: dio)),
      languageStoreProvider.overrideWithValue(MemoryLanguageStore()),
      locationFinderProvider.overrideWithValue(gps ?? () async => throw locationOff()),
      appVersionProvider.overrideWith((ref) async => '1.0.0 (1)'),
      // Tests of other screens sign in straight to home; the guide's own tests pass [guideStore].
      guideStoreProvider.overrideWithValue(guideStore ?? MemoryGuideStore(everythingSeen: true)),
      ...overrides,
    ],
    child: child,
  );
}

/// A tractor profile as `GET customer/tractors/:id/profile` sends it, for a Mahindra 575 DI XP Plus whose oil change
/// is due. Shared by the customer and mechanic app tests so both screens are proven against the same data.
Map<String, Object?> sampleTractorProfileJson({double hours = 1280, String oilStatus = 'DUE', bool withHistory = true}) => {
      'matched': true,
      'tractor': {'id': 't1', 'brand': 'Mahindra', 'model': '575 DI XP Plus', 'variant': 'Standard', 'driveType': '4WD', 'manufacturingYear': 2022, 'purchaseYear': 2023, 'engineHours': hours, 'engineHoursUpdatedAt': '2026-12-10T05:00:00.000Z'},
      'overview': {
        'modelId': 'm1',
        'brand': 'Mahindra',
        'manufacturer': 'Mahindra & Mahindra Ltd.',
        'model': '575 DI XP Plus',
        'nameNote': null,
        'series': {'id': 's1', 'name': 'XP Plus / SP Plus', 'hpMin': 33, 'hpMax': 50, 'segment': 'Utility', 'driveTypes': '2WD / 4WD', 'offers2wd': true, 'offers4wd': true, 'verification': 'UNVERIFIED'},
        'horsepower': 45,
        'imageUrl': null,
        'photos': <String>[],
        'source': {'file': 'Indian_Tractor_Brands_And_Models_List.xlsx', 'sheet': 'Indian Tractor Brands & Models', 'row': 4},
        'verification': 'UNVERIFIED',
      },
      'specs': null,
      'fluids': [
        {
          'groupId': 'g1',
          'tier': 'FAMILY',
          'fitmentNotes': <String>[],
          'modelsText': '275 DI, 475 DI, 575 DI (Bhumiputra / Sarpanch / XP Plus)',
          'qualifier': 'Bhumiputra / Sarpanch / XP Plus', // as the real API sends it: modelsText already carries the qualifier
          'notes': null,
          'lines': [
            {'kind': 'ENGINE_OIL', 'label': 'Engine oil', 'gradeText': '15W-40 (API CF-4 / CH-4)', 'litresMin': 7.5, 'litresMax': 7.5, 'notApplicable': false, 'intervalHoursMin': 250, 'intervalHoursMax': 300, 'rawText': '7.5 L'},
            {'kind': 'COOLANT', 'label': 'Coolant', 'gradeText': null, 'litresMin': 11, 'litresMax': 11, 'notApplicable': false, 'intervalHoursMin': null, 'intervalHoursMax': null, 'rawText': '11 L'},
          ],
          'verification': {'status': 'UNVERIFIED', 'note': null, 'verifiedAt': null},
          'source': {'file': 'Indian_Tractor_Oil_Coolant_Capacity_Chart.xlsx', 'sheet': 'Oil & Coolant Capacity List', 'row': 4},
          'warnings': ['Tied to this model by a similar model name, not an exact match. Confirm it against the manufacturer\'s manual before relying on it.'],
        },
      ],
      'filters': [
        {
          'entryId': 'f1',
          'sparePartId': 'p1',
          'category': 'ENGINE_OIL',
          'categoryLabel': 'Engine oil filter',
          'typeText': 'Spin-on',
          'modelsText': '275 DI, 475 DI, 575 DI, B275 (Bhumiputra / Sarpanch)',
          'qualifier': 'Bhumiputra / Sarpanch',
          'tier': 'FAMILY',
          'fitmentNotes': <String>[],
          'oem': [
            {'kind': 'OEM', 'brand': null, 'partNumber': '005557147R91', 'description': null, 'priceHint': null, 'note': null, 'inSet': false},
          ],
          'aftermarket': [
            {'kind': 'AFTERMARKET', 'brand': 'Uno Minda', 'partNumber': 'OF5025SP', 'description': null, 'priceHint': null, 'note': null, 'inSet': false},
          ],
          'interchange': [
            {'kind': 'INTERCHANGE', 'brand': 'Elofic', 'partNumber': 'EK-6087', 'description': null, 'priceHint': null, 'note': null, 'inSet': false},
          ],
          'approxPrice': 204,
          'notes': null,
          'intervalHoursMin': 250,
          'intervalHoursMax': 300,
          'verification': {'status': 'UNVERIFIED', 'note': null, 'verifiedAt': null},
          'source': {'file': 'Indian_Tractor_Filter_Interchange_Price_List-v3.xlsx', 'sheet': 'Master Filter Interchange', 'row': 4},
          'warnings': ['Never assume a part fits: check the number on the old part.'],
        },
        {
          'entryId': 'f2',
          'sparePartId': 'p2',
          'category': 'AIR',
          'categoryLabel': 'Air filter',
          'typeText': null,
          'modelsText': '575 DI',
          'qualifier': null,
          'tier': 'EXACT',
          'fitmentNotes': <String>[],
          'oem': [
            {'kind': 'OEM', 'brand': null, 'partNumber': '006000455F1', 'description': null, 'priceHint': null, 'note': null, 'inSet': false},
          ],
          'aftermarket': <Object?>[],
          'interchange': <Object?>[],
          'approxPrice': 556,
          'notes': null,
          'intervalHoursMin': null,
          'intervalHoursMax': null,
          'verification': {'status': 'VERIFIED', 'note': 'Checked against the parts catalogue', 'verifiedAt': '2026-12-10T05:00:00.000Z'},
          'source': {'file': 'Indian_Tractor_Filter_Interchange_Price_List-v3.xlsx', 'sheet': 'Master Filter Interchange', 'row': 6},
          'warnings': <String>[],
        },
      ],
      'maintenance': {
        'schedule': [
          {'task': 'OIL_FILTER', 'label': 'Engine oil filter', 'gradeText': null, 'intervalHoursMin': 250, 'intervalHoursMax': 300, 'intervalMonths': null, 'intervalText': null, 'ruleText': 'Replace with every oil change.', 'fitmentCheck': 'Match the thread and gasket size to the old filter.', 'verification': {'status': 'UNVERIFIED', 'note': null, 'verifiedAt': null}, 'source': {'file': 'x.xlsx', 'sheet': 'Fitment & Service Tips', 'row': 3}},
        ],
        'reminders': [
          {'task': 'ENGINE_OIL_CHANGE', 'label': 'Engine oil change', 'intervalHoursMin': 250, 'intervalHoursMax': 300, 'intervalMonths': null, 'source': 'Oil & coolant chart, row 4', 'lastServiceHours': 1012.5, 'lastServiceOn': '2026-12-10', 'dueAtHours': 1262.5, 'dueOn': null, 'hoursRemaining': 1262.5 - hours, 'status': oilStatus},
        ],
        'inspectionConfigured': false,
      },
      'history': {
        'hours': [
          {'hours': hours, 'source': 'CUSTOMER', 'at': '2026-12-12T05:00:00.000Z'},
          {'hours': 1012.5, 'source': 'MECHANIC', 'at': '2026-12-10T05:00:00.000Z'},
        ],
        'services': withHistory
            ? [
                {'id': 'r1', 'task': 'ENGINE_OIL_CHANGE', 'description': 'Engine oil changed (15W-40, 7.5 L)', 'partNumber': null, 'sparePartId': null, 'performedOn': '2026-12-10', 'engineHours': 1012.5, 'bookingId': 'b1'},
              ]
            : <Object?>[],
      },
      'notices': ['Specifications not yet verified.', 'Quantities, intervals and prices are indicative, taken from the supplied lists. Confirm them against the manufacturer\'s manual for this exact model before relying on them.'],
    };
