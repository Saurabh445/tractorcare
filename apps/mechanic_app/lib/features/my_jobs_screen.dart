import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/providers.dart';
import 'jobs_screen.dart';

/// "My jobs": the open jobs and the past ones, side by side in two tabs.
class MyJobsScreen extends ConsumerWidget {
  const MyJobsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: Text(tr('My jobs')),
          bottom: TabBar(
            indicatorColor: TcColors.primary,
            labelColor: TcColors.primary,
            unselectedLabelColor: TcColors.textMuted,
            labelStyle: TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
            tabs: [
              Tab(text: tr('Open')),
              Tab(text: tr('History')),
            ],
          ),
        ),
        body: TabBarView(
          children: [
            _JobList(
              scope: 'active',
              emptyIcon: Icons.build_outlined,
              emptyTitle: tr('No open jobs'),
              emptyMessage: tr('When our team assigns you a job it appears here.'),
            ),
            _JobList(
              scope: 'history',
              emptyIcon: Icons.history,
              emptyTitle: tr('No past jobs yet'),
              emptyMessage: tr('Completed and cancelled jobs appear here.'),
            ),
          ],
        ),
      ),
    );
  }
}

class _JobList extends ConsumerWidget {
  const _JobList({required this.scope, required this.emptyIcon, required this.emptyTitle, required this.emptyMessage});
  final String scope;
  final IconData emptyIcon;
  final String emptyTitle;
  final String emptyMessage;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final jobs = ref.watch(jobsProvider(scope));
    return RefreshIndicator(
      onRefresh: () async {
        ref.invalidate(jobsProvider(scope));
        await ref.read(jobsProvider(scope).future);
      },
      child: AsyncView<List<BookingSummary>>(
        value: jobs,
        onRetry: () => ref.invalidate(jobsProvider(scope)),
        builder: (list) => list.isEmpty
            ? ListView(
                children: [
                  SizedBox(
                    height: 320,
                    child: EmptyView(icon: emptyIcon, title: emptyTitle, message: emptyMessage),
                  ),
                ],
              )
            : ListView.separated(
                padding: const EdgeInsets.all(TcSpace.lg),
                itemCount: list.length,
                separatorBuilder: (_, _) => const SizedBox(height: TcSpace.md),
                itemBuilder: (c, i) => EntranceFade(index: i, child: JobCard(job: list[i])),
              ),
      ),
    );
  }
}
