import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/providers.dart';
import 'jobs_screen.dart';

class HistoryScreen extends ConsumerWidget {
  const HistoryScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final jobs = ref.watch(jobsProvider('history'));
    return Scaffold(
      appBar: AppBar(title: Text(tr('Past jobs'))),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(jobsProvider('history'));
          await ref.read(jobsProvider('history').future);
        },
        child: AsyncView<List<BookingSummary>>(
          value: jobs,
          onRetry: () => ref.invalidate(jobsProvider('history')),
          builder: (list) => list.isEmpty
              ? ListView(
                  children: [
                    SizedBox(
                      height: 320,
                      child: EmptyView(
                        icon: Icons.history,
                        title: tr('No past jobs yet'),
                        message: tr('Completed and cancelled jobs appear here.'),
                      ),
                    ),
                  ],
                )
              : ListView.separated(
                  padding: const EdgeInsets.all(TcSpace.lg),
                  itemCount: list.length,
                  separatorBuilder: (_, _) =>
                      const SizedBox(height: TcSpace.md),
                  itemBuilder: (c, i) => EntranceFade(index: i, child: JobCard(job: list[i])),
                ),
        ),
      ),
    );
  }
}
