import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import 'features/feedback_screen.dart';
import 'features/book_screen.dart';
import 'features/booking_detail_screen.dart';
import 'features/bookings_screen.dart';
import 'features/hours_screen.dart';
import 'features/home_screen.dart';
import 'features/inbox_screen.dart';
import 'features/profile_screen.dart';
import 'features/tractor_profile_screen.dart';
import 'features/tractors_screen.dart';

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
            headline: tr('Book a mechanic for your tractor'),
            blurb: tr('Sign in with your mobile number. A trusted mechanic comes to your farm.'),
            tagline: tr('Service · Repair · Spare parts'),
            notice: session is SessionSignedOut ? session.notice : null,
          );
        },
      ),
      StatefulShellRoute.indexedStack(
        builder: (context, state, shell) => HomeShell(shell: shell),
        branches: [
          StatefulShellBranch(
            routes: [GoRoute(path: '/', builder: (c, s) => const HomeScreen())],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/tractors',
                builder: (c, s) => const TractorsScreen(),
              ),
            ],
          ),
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: '/bookings',
                builder: (c, s) => const BookingsScreen(),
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
      GoRoute(
        path: '/credits',
        builder: (c, s) => const ImageCreditsScreen(),
      ),
      GoRoute(
        path: '/edit-profile',
        builder: (c, s) => const EditProfileScreen(),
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
        builder: (c, s) => const InboxScreen(),
      ),
      GoRoute(
        path: '/notification-settings',
        builder: (c, s) => const NotificationSettingsScreen(),
      ),
      GoRoute(
        path: '/book',
        builder: (c, s) => BookScreen(
          tractorId: s.uri.queryParameters['tractor'],
          kind: s.uri.queryParameters['kind'] ?? 'SERVICING',
          note: s.uri.queryParameters['note'],
        ),
      ),
      GoRoute(
        path: '/bookings/:id/feedback',
        builder: (c, s) => FeedbackScreen(
          bookingId: s.pathParameters['id']!,
          mechanicName: s.extra is String ? s.extra as String : null,
        ),
      ),
      GoRoute(
        path: '/bookings/:id',
        builder: (c, s) => BookingDetailScreen(
          id: s.pathParameters['id']!,
          justCreated: s.uri.queryParameters['new'] == '1',
        ),
      ),
      GoRoute(
        path: '/tractors/add',
        builder: (c, s) => const TractorFormScreen(),
      ),
      GoRoute(
        path: '/tractors/:id',
        builder: (c, s) => TractorProfileScreen(
          id: s.pathParameters['id']!,
          initialTab: int.tryParse(s.uri.queryParameters['tab'] ?? '') ?? 0,
        ),
      ),
      GoRoute(
        path: '/tractors/:id/edit',
        builder: (c, s) => TractorFormScreen(tractorId: s.pathParameters['id']),
      ),
      GoRoute(
        path: '/tractors/:id/hours',
        builder: (c, s) => HourHistoryScreen(tractorId: s.pathParameters['id']!),
      ),
      GoRoute(
        path: '/hours',
        builder: (c, s) => UpdateHoursScreen(tractorId: s.uri.queryParameters['tractor']),
      ),
    ],
  );
  ref.onDispose(router.dispose);
  return router;
});

class CustomerApp extends ConsumerWidget {
  const CustomerApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final brand =
        ref.watch(publicConfigProvider).value?.brandName ?? tr('TractorMitra');
    final language = ref.watch(languageProvider);
    return MaterialApp.router(
      title: brand,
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

/// The bottom navigation from the design reference: Home, My tractors, Book (a raised button that opens the booking
/// form), My bookings and Profile. Four of them are tabs that keep their place; Book opens a screen on top.
class HomeShell extends StatelessWidget {
  const HomeShell({super.key, required this.shell});
  final StatefulNavigationShell shell;

  /// Bar position -> tab (branch) number; position 2 is the Book button.
  static const _branchOf = [0, 1, null, 2, 3];

  @override
  Widget build(BuildContext context) {
    final selected = _branchOf.indexOf(shell.currentIndex);
    // The poller asks the server for new notifications while the person is in the app, so the bell on the Home and
    // Bookings screens counts a new one within seconds. A closed app is reached by push, when the build has the
    // Firebase values (docs/NOTIFICATIONS.md); tapping a push opens the booking.
    return PushBridge(
      onOpenBooking: (id) => context.push('/bookings/$id'),
      child: NotificationsPoller(
      child: Scaffold(
        body: shell,
        // A hairline above the bar instead of a shadow.
        bottomNavigationBar: DecoratedBox(
          decoration: const BoxDecoration(border: Border(top: BorderSide(color: TcColors.border))),
          child: NavigationBar(
          selectedIndex: selected,
          onDestinationSelected: (i) {
            final branch = _branchOf[i];
            if (branch == null) {
              context.push('/book?kind=SERVICING');
              return;
            }
            shell.goBranch(branch, initialLocation: branch == shell.currentIndex);
          },
          destinations: [
            NavigationDestination(
              icon: Icon(Icons.home_outlined),
              selectedIcon: Icon(Icons.home),
              label: tr('Home'),
            ),
            NavigationDestination(
              icon: Icon(Icons.agriculture_outlined),
              selectedIcon: Icon(Icons.agriculture),
              label: tr('My tractors'),
            ),
            // A plain tab like the others (it opens the booking form): no raised button floating over the bar.
            NavigationDestination(
              key: Key('nav-book'),
              icon: Icon(Icons.add_box_outlined),
              label: tr('Book'),
              tooltip: tr('Book a service'),
            ),
            NavigationDestination(
              icon: Icon(Icons.receipt_long_outlined),
              selectedIcon: Icon(Icons.receipt_long),
              label: tr('Bookings'),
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
      ),
    );
  }
}

