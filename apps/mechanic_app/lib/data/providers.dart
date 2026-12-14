import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:tractor_core/tractor_core.dart';

import 'models.dart';

final profileProvider = FutureProvider.autoDispose<MechanicProfile>((ref) async {
  // Moving the working area in the location bar changes the profile on the server.
  ref.watch(locationProvider.select((s) => s.epoch));
  return MechanicProfile.fromJson(
    await ref.watch(apiClientProvider).getMap('mechanic/profile'),
  );
});

final offersProvider = FutureProvider.autoDispose<List<Offer>>((ref) async {
  final list = await ref.watch(apiClientProvider).getList('mechanic/offers');
  return [for (final o in list) Offer.fromJson(o)];
});

/// Jobs the mechanic has accepted, split by whether they are still open.
final jobsProvider = FutureProvider.autoDispose
    .family<List<BookingSummary>, String>((ref, scope) async {
      final res = await ref
          .watch(apiClientProvider)
          .getMap('mechanic/jobs', query: {'scope': scope, 'limit': 50});
      return [
        for (final b in (res['items'] as List))
          BookingSummary.fromJson(Map<String, dynamic>.from(b as Map)),
      ];
    });

final jobProvider = FutureProvider.autoDispose.family<BookingDetail, String>(
  (ref, id) async => BookingDetail.fromJson(
    await ref.watch(apiClientProvider).getMap('mechanic/jobs/$id'),
  ),
);

final earningsProvider = FutureProvider.autoDispose<Earnings>(
  (ref) async => Earnings.fromJson(
    await ref.watch(apiClientProvider).getMap('mechanic/earnings'),
  ),
);

final categoriesProvider = FutureProvider.autoDispose<List<Category>>((
  ref,
) async {
  final list = await ref
      .watch(apiClientProvider)
      .getList('catalogue/categories');
  return [
    for (final c in list)
      Category(id: c['id'] as String, name: c['name'] as String),
  ];
});

const terminalStatuses = {'COMPLETED', 'CANCELLED'};
