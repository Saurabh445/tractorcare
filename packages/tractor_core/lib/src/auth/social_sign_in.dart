import '../i18n/i18n.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:sign_in_with_apple/sign_in_with_apple.dart';

import '../api/api_exception.dart';
import '../config.dart';
import '../models/models.dart';

enum SocialProvider {
  google('Google'),
  apple('Apple');

  const SocialProvider(this.label);
  final String label;
}

/// What the Google / Apple sign-in sheet gave back: the signed ID token the server checks, and the name when the
/// provider shares it (Apple only does on the very first sign-in, and never inside the token).
class SocialCredential {
  const SocialCredential({required this.idToken, this.name});
  final String idToken;
  final String? name;
}

/// Opens the provider's own sign-in sheet. Returns null when the person closes it. Throws [ApiException] with a
/// plain-words message for anything else. Replaced in tests.
abstract class SocialTokenSource {
  Future<SocialCredential?> obtain(SocialProvider provider, SocialSignInConfig config, {required String app});
}

final socialTokenSourceProvider = Provider<SocialTokenSource>((ref) => PluginSocialTokenSource());

class PluginSocialTokenSource implements SocialTokenSource {
  bool _googleReady = false;

  @override
  Future<SocialCredential?> obtain(SocialProvider provider, SocialSignInConfig config, {required String app}) {
    return switch (provider) {
      SocialProvider.google => _google(config),
      SocialProvider.apple => _apple(config, app),
    };
  }

  Future<SocialCredential?> _google(SocialSignInConfig config) async {
    final google = GoogleSignIn.instance;
    if (!_googleReady) {
      // serverClientId: the "Web application" client, so the ID token is issued for our server to check.
      await google.initialize(serverClientId: kIsWeb ? null : config.googleClientId, clientId: kIsWeb ? config.googleClientId : null);
      _googleReady = true;
    }
    if (!google.supportsAuthenticate()) {
      throw ApiException(message: tr('Sign in with Google works in the Android and iPhone apps. Here, please use your mobile number.'));
    }
    try {
      final account = await google.authenticate();
      final token = account.authentication.idToken;
      if (token == null) throw ApiException(message: tr('Google did not return a sign-in. Try again, or use your mobile number.'));
      return SocialCredential(idToken: token, name: account.displayName);
    } on GoogleSignInException catch (e) {
      if (e.code == GoogleSignInExceptionCode.canceled || e.code == GoogleSignInExceptionCode.interrupted) return null;
      throw ApiException(message: tr('Google sign-in did not work ({name}). Try again, or use your mobile number.', {'name': e.code.name}));
    }
  }

  Future<SocialCredential?> _apple(SocialSignInConfig config, String app) async {
    try {
      final useWeb = kIsWeb || defaultTargetPlatform == TargetPlatform.android;
      final credential = await SignInWithApple.getAppleIDCredential(
        scopes: const [AppleIDAuthorizationScopes.fullName, AppleIDAuthorizationScopes.email],
        // Android and the web sign in through Apple's page; Apple posts the result to our server, which hands it back.
        webAuthenticationOptions: useWeb
            ? WebAuthenticationOptions(
                clientId: config.appleServiceId ?? '',
                redirectUri: Uri.parse('${AppConfig.apiBaseUrl}auth/social/apple/callback/$app'),
              )
            : null,
      );
      final token = credential.identityToken;
      if (token == null) throw ApiException(message: tr('Apple did not return a sign-in. Try again, or use your mobile number.'));
      final name = [credential.givenName, credential.familyName].whereType<String>().join(' ').trim();
      return SocialCredential(idToken: token, name: name.isEmpty ? null : name);
    } on SignInWithAppleAuthorizationException catch (e) {
      if (e.code == AuthorizationErrorCode.canceled) return null;
      throw ApiException(message: tr('Apple sign-in did not work. Try again, or use your mobile number.'));
    } on SignInWithAppleException {
      throw ApiException(message: tr('Apple sign-in is not available on this device. Please use your mobile number.'));
    }
  }
}
