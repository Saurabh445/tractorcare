import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/providers.dart';
import 'spare_parts_finder_screen.dart';
import 'tractor_intelligence_screen.dart';

/// "Tractor details": the technical side of the work. The spare-parts finder for any tractor, and the full profile
/// (engine, fluids, filters, maintenance) of each tractor the mechanic is working on now.
class TractorDetailsScreen extends ConsumerWidget {
  const TractorDetailsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = Theme.of(context).textTheme;
    final jobs = ref.watch(jobsProvider('active'));
    return Scaffold(
      appBar: AppBar(title: Text(tr('Tractor details'))),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(jobsProvider('active'));
          await ref.read(jobsProvider('active').future);
        },
        child: ListView(
          padding: const EdgeInsets.all(TcSpace.lg),
          children: [
            EntranceFade(
              child: HeroBanner(
                image: TcImage.engine,
                title: tr('Parts, fluids and specs'),
                subtitle: tr('Look up filters, oils and part numbers for the tractor in front of you.'),
                action: FilledButton.icon(
                  key: const Key('open-parts-finder'),
                  style: FilledButton.styleFrom(
                    backgroundColor: TcColors.accent,
                    foregroundColor: TcColors.onAccent,
                    minimumSize: const Size(0, 42),
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                  ),
                  onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const SparePartsFinderScreen())),
                  icon: const Icon(Icons.search, size: 20),
                  label: Text(tr('Find spare parts')),
                ),
              ),
            ),
            const SizedBox(height: TcSpace.xl),
            Text(tr('Tractors in your open jobs'), style: t.titleMedium),
            const SizedBox(height: 4),
            Text(tr('Open one for its engine, fluids, filters and service history.'), style: t.bodySmall),
            const SizedBox(height: TcSpace.md),
            jobs.when(
              loading: () => const SkeletonList(count: 2),
              error: (e, _) => ErrorView(error: e, onRetry: () => ref.invalidate(jobsProvider('active'))),
              data: (list) => list.isEmpty
                  ? EmptyView(
                      icon: Icons.agriculture_outlined,
                      title: tr('No tractor to show'),
                      message: tr('When you have an open job, its tractor appears here.'),
                    )
                  : Column(
                      children: [
                        for (final (i, j) in list.indexed)
                          Padding(
                            padding: const EdgeInsets.only(bottom: TcSpace.md),
                            child: EntranceFade(
                              index: i,
                              child: Pressable(
                                child: Card(
                                  clipBehavior: Clip.antiAlias,
                                  child: InkWell(
                                    onTap: () => Navigator.of(context).push(
                                      MaterialPageRoute<void>(builder: (_) => TractorIntelligenceScreen(jobId: j.id)),
                                    ),
                                    child: Padding(
                                      padding: const EdgeInsets.all(TcSpace.md),
                                      child: Row(
                                        children: [
                                          Container(
                                            width: 56,
                                            height: 56,
                                            decoration: BoxDecoration(color: TcColors.primarySubtle, borderRadius: BorderRadius.circular(TcRadius.md)),
                                            child: const Icon(Icons.agriculture, color: TcColors.primary, size: 30),
                                          ),
                                          const SizedBox(width: TcSpace.md),
                                          Expanded(
                                            child: Column(
                                              crossAxisAlignment: CrossAxisAlignment.start,
                                              children: [
                                                Text(j.tractorName, style: t.titleMedium),
                                                Text('${j.bookingNo} · ${j.customerName ?? 'Customer'}', style: t.bodySmall),
                                              ],
                                            ),
                                          ),
                                          const Icon(Icons.chevron_right, color: TcColors.textMuted),
                                        ],
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
            ),
          ],
        ),
      ),
    );
  }
}
