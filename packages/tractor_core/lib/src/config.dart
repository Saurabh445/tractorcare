import 'package:flutter/foundation.dart';

/// Build-time settings, passed with `--dart-define`:
///
///   flutter run --dart-define=API_BASE_URL=http://192.168.1.20:3001
///
/// Without `API_BASE_URL`, an Android emulator reaches the PC through 10.0.2.2, and everything else (web, desktop)
/// uses localhost.
abstract final class AppConfig {
  static String get apiRoot {
    const defined = String.fromEnvironment('API_BASE_URL');
    if (defined.isNotEmpty) return defined.replaceAll(RegExp(r'/+$'), '');
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) return 'http://10.0.2.2:3001';
    return 'http://localhost:3001';
  }

  /// The backend serves everything under `/api/v1`.
  static String get apiBaseUrl => '$apiRoot/api/v1/'; // trailing slash: Dio appends request paths to it

  /// Pre-filled in front of the phone number, because the backend assumes no country. PLACEHOLDER: the business has
  /// not chosen its launch market (docs/PLACEHOLDERS.md). Change with `--dart-define=DEFAULT_COUNTRY_CODE=+91`.
  static const String defaultCountryCode = String.fromEnvironment('DEFAULT_COUNTRY_CODE', defaultValue: '+91');
}
