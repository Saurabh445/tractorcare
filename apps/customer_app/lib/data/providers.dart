import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:tractor_core/tractor_core.dart';

import 'models.dart';

final tractorsProvider = FutureProvider.autoDispose<List<Tractor>>((ref) async {
  final list = await ref.watch(apiClientProvider).getList('customer/tractors');
  return [for (final t in list) Tractor.fromJson(t)];
});

/// The digital profile of one tractor: specifications, oil and coolant, filters, reminders and history.
final tractorProfileProvider = FutureProvider.autoDispose
    .family<TractorProfile, String>((ref, id) async {
      final p = TractorProfile.maybe(
        await ref.watch(apiClientProvider).getMap('customer/tractors/$id/profile'),
      );
      if (p == null) throw ApiException(message: tr('The profile could not be read.'));
      return p;
    });

final profileProvider = FutureProvider.autoDispose<CustomerProfile>((ref) async {
  // Choosing a saved place in the location bar changes the profile address on the server.
  ref.watch(locationProvider.select((s) => s.epoch));
  return CustomerProfile.fromJson(
    await ref.watch(apiClientProvider).getMap('customer/profile'),
  );
});

final timeSlotsProvider = FutureProvider.autoDispose<List<TimeSlot>>((
  ref,
) async {
  final list = await ref
      .watch(apiClientProvider)
      .getList('catalogue/time-slots');
  return [for (final s in list) TimeSlot.fromJson(s)];
});

/// Services with the price for one particular tractor (prices depend on the tractor's model and horsepower).
final servicesProvider = FutureProvider.autoDispose
    .family<List<ServiceOption>, String>((ref, tractorId) async {
      final list = await ref
          .watch(apiClientProvider)
          .getList('catalogue/services', query: {'tractorId': tractorId});
      return [for (final s in list) ServiceOption.fromJson(s)];
    });

final brandsProvider = FutureProvider.autoDispose<List<TractorBrand>>((
  ref,
) async {
  final list = await ref
      .watch(apiClientProvider)
      .getList('catalogue/tractor-brands');
  return [for (final b in list) TractorBrand.fromJson(b)];
});

/// One model with its variants, for the variant picker.
final modelDetailProvider = FutureProvider.autoDispose
    .family<TractorModelDetail, String>(
      (ref, modelId) async => TractorModelDetail.fromJson(
        await ref
            .watch(apiClientProvider)
            .getMap('catalogue/tractor-models/$modelId'),
      ),
    );

/// 'active' or 'history'.
final bookingsProvider = FutureProvider.autoDispose
    .family<List<BookingSummary>, String>((ref, scope) async {
      final res = await ref
          .watch(apiClientProvider)
          .getMap('bookings', query: {'scope': scope, 'limit': 50});
      return [
        for (final b in (res['items'] as List))
          BookingSummary.fromJson(Map<String, dynamic>.from(b as Map)),
      ];
    });

final bookingProvider = FutureProvider.autoDispose
    .family<BookingDetail, String>(
      (ref, id) async => BookingDetail.fromJson(
        await ref.watch(apiClientProvider).getMap('bookings/$id'),
      ),
    );

const terminalStatuses = {'COMPLETED', 'CANCELLED'};
const cancellableStatuses = {
  'REQUESTED',
  'SEARCHING',
  'UNASSIGNED',
  'ASSIGNED',
  'EN_ROUTE',
  'ARRIVED',
  'INSPECTING',
};

/// Cancelling is allowed until work starts. While the job waits for an answer it counts only if the work never began
/// (an estimate for extra work on a running job is not a way out).
bool canCancel(BookingDetail b) =>
    cancellableStatuses.contains(b.status) ||
    (b.status == 'AWAITING_APPROVAL' && b.workStartedAt == null);
