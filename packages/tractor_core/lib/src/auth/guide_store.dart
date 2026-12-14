import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'session.dart';

/// Remembers, on this phone, which accounts have already seen the "How it works" guide, so it shows once after a
/// person's first sign-in and not again after signing out and back in. Nothing is stored on the server: on a new
/// phone the guide shows once more, which is harmless (it can be skipped in one tap).
abstract class GuideStore {
  Future<bool> seen(String userId);
  Future<void> markSeen(String userId);
}

class SecureGuideStore implements GuideStore {
  SecureGuideStore(this.prefix);
  final String prefix;
  static const _storage = FlutterSecureStorage();

  @override
  Future<bool> seen(String userId) async {
    try {
      return await _storage.read(key: '$prefix.$userId') != null;
    } catch (_) {
      // An unreadable store must never block the app: treat the guide as seen (it is still under Help).
      return true;
    }
  }

  @override
  Future<void> markSeen(String userId) async {
    try {
      await _storage.write(key: '$prefix.$userId', value: DateTime.now().toUtc().toIso8601String());
    } catch (_) {
      // Worst case the guide shows once more after the next sign-in.
    }
  }
}

class MemoryGuideStore implements GuideStore {
  MemoryGuideStore({this.everythingSeen = false});

  /// True: behaves as if every account had seen the guide (the default in widget tests of other screens).
  final bool everythingSeen;
  final Set<String> ids = {};

  @override
  Future<bool> seen(String userId) async => everythingSeen || ids.contains(userId);
  @override
  Future<void> markSeen(String userId) async => ids.add(userId);
}

final guideStoreProvider = Provider<GuideStore>((ref) => SecureGuideStore('tractorcare.${ref.watch(appRoleProvider).name}.howItWorksSeen'));

/// True between a sign-in by an account that has not seen the guide and the moment it finishes or skips it. The
/// apps' routers send the person to the guide while this is true.
final howItWorksPendingProvider = NotifierProvider<HowItWorksPending, bool>(HowItWorksPending.new);

class HowItWorksPending extends Notifier<bool> {
  @override
  bool build() => false;

  void set(bool pending) => state = pending;

  /// The person finished or skipped the guide: remember it for this account and let them into the app.
  Future<void> done() async {
    final s = ref.read(sessionProvider);
    if (s is SessionSignedIn) await ref.read(guideStoreProvider).markSeen(s.user.id);
    state = false;
  }
}
