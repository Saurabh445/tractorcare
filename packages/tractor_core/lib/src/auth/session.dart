import '../i18n/i18n.dart';
import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../api/api_exception.dart';
import '../api/token_store.dart';
import '../models/models.dart';
import '../push/push.dart';
import 'guide_store.dart';

/// Which of the two apps is running. Each app overrides [appRoleProvider] once, in `main`.
enum AppRole { customer, mechanic }

final appRoleProvider = Provider<AppRole>((ref) => throw UnimplementedError('Override appRoleProvider in main()'));

final tokenStoreProvider = Provider<TokenStore>((ref) => SecureTokenStore(prefix: 'tractorcare.${ref.watch(appRoleProvider).name}'));

final apiClientProvider = Provider<ApiClient>((ref) {
  return ApiClient(
    tokens: ref.watch(tokenStoreProvider),
    onSessionExpired: () => Future.microtask(() => ref.read(sessionProvider.notifier).expired()),
  );
});

/// Brand name and the "development mode" notice come from the server, never hardcoded.
final publicConfigProvider = FutureProvider<PublicConfig>((ref) async {
  try {
    return PublicConfig.fromJson(await ref.watch(apiClientProvider).getMap('public/config', public: true));
  } on ApiException {
    return PublicConfig.fallback;
  }
});

sealed class SessionState {
  const SessionState();
}

class SessionLoading extends SessionState {
  const SessionLoading();
}

class SessionSignedOut extends SessionState {
  const SessionSignedOut({this.notice});
  final String? notice;
}

/// A saved sign-in exists, but the server could not be reached to check it.
class SessionOffline extends SessionState {
  const SessionOffline();
}

class SessionSignedIn extends SessionState {
  const SessionSignedIn(this.user);
  final AuthUser user;
}

class OtpRequested {
  const OtpRequested({required this.resendAfterSeconds, required this.expiresInSeconds});
  final int resendAfterSeconds;
  final int expiresInSeconds;
}

/// The result of checking a code: either signed in, or the phone is new and needs a name first.
class OtpVerified {
  const OtpVerified.signedIn() : registrationToken = null;
  const OtpVerified.needsRegistration(String this.registrationToken);
  final String? registrationToken;
  bool get needsRegistration => registrationToken != null;
}

/// A checked Google/Apple account waiting for the person to confirm their mobile number.
class SocialPending {
  const SocialPending({required this.linkToken, this.name, this.email});
  final String linkToken;
  final String? name;
  final String? email;
}

final sessionProvider = NotifierProvider<SessionController, SessionState>(SessionController.new);

class SessionController extends Notifier<SessionState> {
  ApiClient get _api => ref.read(apiClientProvider);
  AppRole get _role => ref.read(appRoleProvider);

  @override
  SessionState build() {
    unawaited(Future.microtask(restore));
    return const SessionLoading();
  }

  Future<void> restore() async {
    state = const SessionLoading();
    if (!await _api.hasTokens()) {
      state = const SessionSignedOut();
      return;
    }
    try {
      final user = AuthUser.fromJson(await _api.getMap('auth/me'));
      if (user.role.toLowerCase() != _role.name) {
        await _api.clearTokens();
        state = const SessionSignedOut();
        return;
      }
      state = SessionSignedIn(user);
    } on ApiException catch (e) {
      if (e.isNetwork || (e.status ?? 0) >= 500) {
        state = const SessionOffline();
      } else {
        await _api.clearTokens();
        state = SessionSignedOut(notice: e.status == 403 ? e.message : null);
      }
    }
  }

  Future<OtpRequested> requestOtp(String phone) async {
    final j = Map<String, dynamic>.from(await _api.post('auth/otp/request', body: {'phone': phone}, public: true) as Map);
    return OtpRequested(resendAfterSeconds: (j['resendAfterSeconds'] as num?)?.toInt() ?? 30, expiresInSeconds: (j['expiresInSeconds'] as num?)?.toInt() ?? 300);
  }

  /// [socialLinkToken]: a Google/Apple account waiting for this phone (from [socialSignIn]); linked once the code is right.
  Future<OtpVerified> verifyOtp(String phone, String code, {String? socialLinkToken}) async {
    final j = Map<String, dynamic>.from(await _api.post('auth/otp/verify', body: {'phone': phone, 'code': code, 'app': _role.name, 'socialLinkToken': ?socialLinkToken}, public: true) as Map);
    if (j['status'] == 'REGISTRATION_REQUIRED') return OtpVerified.needsRegistration(j['registrationToken'] as String);
    await _adopt(j);
    return const OtpVerified.signedIn();
  }

  Future<void> register({required String registrationToken, required String fullName, String? socialLinkToken}) async {
    final j = Map<String, dynamic>.from(await _api.post('auth/register', body: {'registrationToken': registrationToken, 'fullName': fullName, 'acceptTerms': true, 'socialLinkToken': ?socialLinkToken}, public: true) as Map);
    await _adopt(j);
  }

  /// Sends a Google/Apple ID token. A linked account is signed in (returns null); a new one returns what the person
  /// needs to finish: confirming their mobile number once.
  Future<SocialPending?> socialSignIn(String provider, String idToken) async {
    final j = Map<String, dynamic>.from(await _api.post('auth/social', body: {'provider': provider, 'idToken': idToken, 'app': _role.name}, public: true) as Map);
    if (j['status'] == 'PHONE_REQUIRED') {
      return SocialPending(linkToken: j['socialLinkToken'] as String, name: j['name'] as String?, email: j['email'] as String?);
    }
    await _adopt(j);
    return null;
  }

  Future<void> _adopt(Map<String, dynamic> session) async {
    final tokens = Map<String, dynamic>.from(session['tokens'] as Map);
    await _api.saveTokens(StoredTokens(accessToken: tokens['accessToken'] as String, refreshToken: tokens['refreshToken'] as String));
    final user = AuthUser.fromJson(Map<String, dynamic>.from(session['user'] as Map));
    // A fresh sign-in by an account that has not seen "How it works" on this phone opens the guide first. (Restoring
    // a saved sign-in at app start never does: the guide is for the first sign-in, and it stays under Help.)
    final seen = await ref.read(guideStoreProvider).seen(user.id);
    ref.read(howItWorksPendingProvider.notifier).set(!seen);
    state = SessionSignedIn(user);
  }

  /// Updates the name shown in the app after the profile changes.
  void renamed(String fullName) {
    final s = state;
    if (s is SessionSignedIn) state = SessionSignedIn(AuthUser(id: s.user.id, role: s.user.role, phone: s.user.phone, fullName: fullName, mechanicApprovalStatus: s.user.mechanicApprovalStatus, preferredLanguage: s.user.preferredLanguage));
  }

  /// Updates the phone number shown in the app after it was changed.
  void phoneChanged(String phone) {
    final s = state;
    if (s is SessionSignedIn) state = SessionSignedIn(AuthUser(id: s.user.id, role: s.user.role, phone: phone, fullName: s.user.fullName, mechanicApprovalStatus: s.user.mechanicApprovalStatus, preferredLanguage: s.user.preferredLanguage));
  }

  Future<void> signOut() async {
    // Stop pushes to this phone first, while the session can still prove whose phone it is.
    await PushDevice.unregister(_api);
    try {
      await _api.post('auth/logout');
    } on ApiException {
      // Signing out must always work, even offline: the tokens are dropped either way.
    }
    await _api.clearTokens();
    ref.read(howItWorksPendingProvider.notifier).set(false);
    state = const SessionSignedOut();
  }

  /// The account was closed: forget this phone's sign-in without asking the server (it already ended every session).
  Future<void> accountDeleted() async {
    await _api.clearTokens();
    state = SessionSignedOut(notice: tr('Your account was deleted. Thank you for using TractorMitra.'));
  }

  void expired() {
    state = SessionSignedOut(notice: tr('You were signed out. Please sign in again.'));
  }
}
