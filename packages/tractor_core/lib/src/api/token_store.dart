import 'package:flutter_secure_storage/flutter_secure_storage.dart';

class StoredTokens {
  const StoredTokens({required this.accessToken, required this.refreshToken});
  final String accessToken;
  final String refreshToken;
}

/// Where the sign-in lives between app launches.
abstract class TokenStore {
  Future<StoredTokens?> read();
  Future<void> write(StoredTokens tokens);
  Future<void> clear();
}

/// Keystore / Keychain backed. (On the web it falls back to the browser's storage, which is fine for development.)
class SecureTokenStore implements TokenStore {
  SecureTokenStore({String prefix = 'tractorcare'})
      : _access = '$prefix.access',
        _refresh = '$prefix.refresh';

  static const _storage = FlutterSecureStorage();
  final String _access;
  final String _refresh;

  @override
  Future<StoredTokens?> read() async {
    try {
      final a = await _storage.read(key: _access);
      final r = await _storage.read(key: _refresh);
      if (a == null || r == null) return null;
      return StoredTokens(accessToken: a, refreshToken: r);
    } catch (_) {
      // An unreadable store (e.g. after a restore onto a new phone) must mean "signed out", never a crash.
      return null;
    }
  }

  @override
  Future<void> write(StoredTokens tokens) async {
    await _storage.write(key: _access, value: tokens.accessToken);
    await _storage.write(key: _refresh, value: tokens.refreshToken);
  }

  @override
  Future<void> clear() async {
    await _storage.delete(key: _access);
    await _storage.delete(key: _refresh);
  }
}

class MemoryTokenStore implements TokenStore {
  StoredTokens? _tokens;
  @override
  Future<StoredTokens?> read() async => _tokens;
  @override
  Future<void> write(StoredTokens tokens) async => _tokens = tokens;
  @override
  Future<void> clear() async => _tokens = null;
}
