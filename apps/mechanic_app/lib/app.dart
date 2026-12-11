import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import 'data/providers.dart';
import 'features/earnings_screen.dart';
import 'features/history_screen.dart';
import 'features/job_detail_screen.dart';
import 'features/jobs_screen.dart';
import 'features/my_jobs_screen.dart';
import 'features/profile_screen.dart';
import 'features/tractor_details_screen.dart';

final routerProvider = Provider<GoRouter>((ref) {
  final refresh = ValueNotifier<int>(0);
  ref.listen(sessionProvider, (_, _) => refresh.value++);
  ref.onDispose(refresh.dispose);
  final router = GoRouter(
    refreshListenable: refresh,
    initialLocation: '/',
    redirect: (context, state) {
      final s = ref.read(sessionProvider);
      final here = state.matchedLocation;
      if (s is SessionLoading || s is SessionOffline) {
        return here == '/splash' ? null : '/splash';
      }
      if (s is SessionSignedOut) return here == '/login' ? null : '/login';
      return (here == '/login' || here == '/splash') ? '/' : null;
    },
    routes: [
      GoRoute(
        path: '/splash',
        builder: (c, s) => SessionGate(state: ref.read(sessionProvider)),
      ),
      GoRoute(
        path: '/login',
        builder: (c, s) {
          final session = ref.read(sessionProvider);
          return LoginFlowScreen(
            headline: 'Get tractor repair jobs near you',
            blurb: 'Sign in with your mobile number. New mechanics are checked by our team before receiving jobs.',
            tagline: 'Mechanic app',
            notice: session is SessionSignedOut ? session.notice : null,
          );
        },
      ),
      StatefulShellRoute.indexedStack(
        builder: (context, state, shell) => MechanicShell(shell: shell),
        branches: [
          StatefulShellBranch(
            routes: [GoRoute(path: '/', builder: (c, s) => const JobsScreen())],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/my-jobs',
                builder: (c, s) => const MyJobsScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/tractor-details',
                builder: (c, s) => const TractorDetailsScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/earnings',
                builder: (c, s) => const EarningsScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/profile',
                builder: (c, s) => const ProfileScreen(),
              ),
            ],
          ),
        ],
      ),
      // Past jobs on their own page (also a tab inside My jobs).
      GoRoute(
        path: '/history',
        builder: (c, s) => const HistoryScreen(),
      ),
      GoRoute(
        path: '/credits',
        builder: (c, s) => const ImageCreditsScreen(),
      ),
      GoRoute(
        path: '/notifications',
        builder: (c, s) =>
            NotificationsScreen(onOpenBooking: (id) => c.push('/jobs/$id')),
      ),
      GoRoute(
        path: '/jobs/:id',
        builder: (c, s) => JobDetailScreen(id: s.pathParameters['id']!),
      ),
    ],
  );
  ref.onDispose(router.dispose);
  return router;
});

class MechanicApp extends ConsumerWidget {
  const MechanicApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final brand =
        ref.watch(publicConfigProvider).value?.brandName ?? 'TractorCare';
    return MaterialApp.router(
      title: '$brand Mechanic',
      debugShowCheckedModeBanner: false,
      theme: buildTractorTheme(),
      routerConfig: ref.watch(routerProvider),
    );
  }
}

/// The bottom navigation. It asks the server for new notifications every few seconds on every tab (there is no push
/// yet) and shows how many are unread on the Home tab, so a new assignment is noticed wherever the mechanic is.
class MechanicShell extends ConsumerStatefulWidget {
  const MechanicShell({super.key, required this.shell});
  final StatefulNavigationShell shell;

  @override
  ConsumerState<MechanicShell> createState() => _MechanicShellState();
}

class _MechanicShellState extends ConsumerState<MechanicShell> {
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    _poll = Timer.periodic(const Duration(seconds: 10), (_) {
      if (!mounted) return;
      ref.invalidate(notificationsProvider);
      // A new assignment also changes the Jobs list, wherever the mechanic is looking.
      ref.invalidate(jobsProvider('active'));
    });
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final shell = widget.shell;
    final unread = ref.watch(notificationsProvider).value?.unreadCount ?? 0;
    return Scaffold(
      body: shell,
      // A hairline above the bar instead of a shadow.
      bottomNavigationBar: DecoratedBox(
        decoration: const BoxDecoration(border: Border(top: BorderSide(color: TcColors.border))),
        child: NavigationBar(
        selectedIndex: shell.currentIndex,
        onDestinationSelected: (i) =>
            shell.goBranch(i, initialLocation: i == shell.currentIndex),
        destinations: [
          NavigationDestination(
            icon: Badge(
              isLabelVisible: unread > 0,
              label: Text('$unread'),
              child: const Icon(Icons.home_outlined),
            ),
            selectedIcon: Badge(
              isLabelVisible: unread > 0,
              label: Text('$unread'),
              child: const Icon(Icons.home),
            ),
            label: 'Home',
          ),
          const NavigationDestination(
            icon: Icon(Icons.build_outlined),
            selectedIcon: Icon(Icons.build),
            label: 'My jobs',
          ),
          const NavigationDestination(
            icon: Icon(Icons.agriculture_outlined),
            selectedIcon: Icon(Icons.agriculture),
            label: 'Tractors',
            tooltip: 'Tractor details',
          ),
          const NavigationDestination(
            icon: Icon(Icons.account_balance_wallet_outlined),
            selectedIcon: Icon(Icons.account_balance_wallet),
            label: 'Earnings',
          ),
          const NavigationDestination(
            icon: Icon(Icons.person_outline),
            selectedIcon: Icon(Icons.person),
            label: 'Profile',
          ),
        ],
      ),
      ),
    );
  }
}
