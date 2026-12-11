import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/providers.dart';

/// The digital profile of one of the customer's tractors, built by the server from what they registered: the model's
/// specification, oil and coolant, compatible filters, service reminders and history. They never retype any of it.
class TractorProfileScreen extends ConsumerWidget {
  const TractorProfileScreen({super.key, required this.id, this.initialTab = 0});
  final String id;

  /// Opens on this tab (a recommendation's button opens the oil, parts or maintenance tab).
  final int initialTab;

  Future<void> _updateHours(
    BuildContext context,
    WidgetRef ref,
    TractorProfile profile,
  ) async {
    final hours = await askRunningHours(
      context,
      current: profile.tractor.engineHours,
    );
    if (hours == null || !context.mounted) return;
    final ok = await runAction(
      context,
      () => ref
          .read(apiClientProvider)
          .put('customer/tractors/$id/hours', body: {'hours': hours}),
      success: 'Hours saved.',
    );
    if (ok) {
      ref.invalidate(tractorProfileProvider(id));
      ref.invalidate(tractorsProvider);
    }
  }

  Future<void> _addPhoto(BuildContext context, WidgetRef ref) async {
    try {
      final photo = await pickPhoto(context);
      if (photo == null || !context.mounted) return;
      final ok = await runAction(
        context,
        () => ref
            .read(apiClientProvider)
            .putBytes(
              'customer/tractors/$id/photo',
              photo.bytes,
              contentType: photo.contentType,
              fileName: photo.name,
            ),
        success: 'Photo added.',
      );
      if (ok) {
        ref.invalidate(tractorProfileProvider(id));
        ref.invalidate(tractorsProvider);
      }
    } catch (e) {
      if (context.mounted) showSnack(context, errorText(e), error: true);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final profile = ref.watch(tractorProfileProvider(id));
    return Scaffold(
      appBar: AppBar(
        title: Text(profile.value?.tractor.title ?? 'My tractor'),
        actions: [
          IconButton(
            key: const Key('edit-tractor'),
            tooltip: 'Edit tractor details',
            onPressed: () => context.push('/tractors/$id/edit'),
            icon: const Icon(Icons.edit_outlined),
          ),
        ],
      ),
      body: AsyncView<TractorProfile>(
        value: profile,
        onRetry: () => ref.invalidate(tractorProfileProvider(id)),
        builder: (p) => TractorIntelligenceView(
          initialTab: initialTab,
          profile: p,
          onUpdateHours: () => _updateHours(context, ref, p),
          onAddPhoto: () => _addPhoto(context, ref),
        ),
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(TcSpace.md),
          child: FilledButton.icon(
            key: const Key('request-service'),
            onPressed: () => context.push('/book?tractor=$id'),
            icon: const Icon(Icons.build_outlined),
            label: const Text('Request a service for this tractor'),
          ),
        ),
      ),
    );
  }
}
