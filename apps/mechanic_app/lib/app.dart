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
  ref.listen(howItWorksPendingProvider, (_, _) => refresh.value++);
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
      // After an account's first sign-in on this phone, the guide comes before the home screen.
      if (ref.read(howItWorksPendingProvider)) return here == '/how-it-works' ? null : '/how-it-works';
      return (here == '/login' || here == '/splash' || here == '/how-it-works') ? '/' : null;
    },
    routes: [
      GoRoute(
        path: '/splash',
        builder: (c, s) => SessionGate(state: ref.read(sessionProvider)),
      ),
      // The "How it works" guide after an account's first sign-in (later it opens from Help & Support).
      GoRoute(
        path: '/how-it-works',
        builder: (c, s) => HowItWorksScreen(onDone: () => ref.read(howItWorksPendingProvider.notifier).done()),
      ),
      GoRoute(
        path: '/login',
        builder: (c, s) {
          final session = ref.read(sessionProvider);
          return LoginFlowScreen(
            headline: tr('Get tractor repair jobs near you'),
            blurb: tr('Sign in with your mobile number. New mechanics are checked by our team before receiving jobs.'),
            tagline: tr('Mechanic app'),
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
        path: '/work-profile',
        builder: (c, s) => const WorkProfileScreen(),
      ),
      GoRoute(
        path: '/account',
        builder: (c, s) => const AccountDetailsScreen(),
      ),
      GoRoute(
        path: '/help',
        builder: (c, s) => const HelpSupportScreen(),
      ),
      GoRoute(
        path: '/about',
        builder: (c, s) => AboutScreen(onImageCredits: () => c.push('/credits')),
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
        ref.watch(publicConfigProvider).value?.brandName ?? tr('TractorMitra');
    final language = ref.watch(languageProvider);
    return MaterialApp.router(
      title: tr('{brand} Mechanic', {'brand': brand}),
      debugShowCheckedModeBanner: false,
      locale: language.locale,
      supportedLocales: tcSupportedLocales,
      localizationsDelegates: tcLocalizationsDelegates,
      builder: (context, child) => LanguageScope(child: child),
      theme: buildTractorTheme(),
      routerConfig: ref.watch(routerProvider),
    );
  }
}

/// The bottom navigation. It asks the server for new notifications every few seconds on every tab (and push reaches a
/// closed app when the build has the Firebase values) and shows how many are unread on the Home tab, so a new assignment is noticed wherever the mechanic is.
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
    return PushBridge(
      onOpenBooking: (id) => context.push('/jobs/$id'),
      // News while the app is open: the job list changes too.
      onMessage: () => ref.invalidate(jobsProvider('active')),
      child: Scaffold(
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
            label: tr('Home'),
          ),
          NavigationDestination(
            icon: Icon(Icons.build_outlined),
            selectedIcon: Icon(Icons.build),
            label: tr('My jobs'),
          ),
          NavigationDestination(
            icon: Icon(Icons.agriculture_outlined),
            selectedIcon: Icon(Icons.agriculture),
            label: tr('Tractors'),
            tooltip: tr('Tractor details'),
          ),
          NavigationDestination(
            icon: Icon(Icons.account_balance_wallet_outlined),
            selectedIcon: Icon(Icons.account_balance_wallet),
            label: tr('Earnings'),
          ),
          NavigationDestination(
            icon: Icon(Icons.person_outline),
            selectedIcon: Icon(Icons.person),
            label: tr('Profile'),
          ),
        ],
      ),
      ),
    ),
    );
  }
}
