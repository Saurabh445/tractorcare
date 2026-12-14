import 'dart:async';

import 'package:cupertino_ui/cupertino_ui.dart' show GlobalCupertinoLocalizations;
import 'package:flutter/widgets.dart';
import 'package:flutter_localizations/flutter_localizations.dart' show GlobalWidgetsLocalizations;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:material_ui/material_ui.dart' show GlobalMaterialLocalizations;

import '../auth/session.dart';
import 'hi.dart';

/// The languages the apps can be shown in. English is the source text; Hindi comes from [hiStrings].
enum AppLanguage {
  en('en', 'English', 'English'),
  hi('hi', 'हिन्दी', 'Hindi');

  const AppLanguage(this.code, this.nativeName, this.englishName);
  final String code;

  /// The name in its own script, as a language picker shows it.
  final String nativeName;
  final String englishName;

  Locale get locale => Locale(code);

  static AppLanguage fromCode(String? code) => AppLanguage.values.firstWhere((l) => l.code == code, orElse: () => AppLanguage.en);
}

AppLanguage _current = AppLanguage.en;

/// The language every [tr] call answers in right now.
AppLanguage get currentLanguage => _current;

/// The text in the chosen language. [english] is both the English text and the key into the Hindi table, so screens
/// stay readable and a missing translation falls back to English instead of showing a key. `{name}` placeholders are
/// filled from [args]: `tr('Hello, {name}', {'name': first})`.
///
/// When one English word needs two translations (the Home tab, and Home as a saved place), give [context]: the Hindi
/// table is looked up as `"context|English"` first, so English stays the same.
String tr(String english, [Map<String, Object?> args = const {}, String? context]) {
  var text = _current == AppLanguage.hi ? (hiStrings[context == null ? english : '$context|$english'] ?? hiStrings[english] ?? english) : english;
  if (args.isNotEmpty) {
    args.forEach((key, value) => text = text.replaceAll('{$key}', '${value ?? ''}'));
  }
  return text;
}

/// For widget tests (and package:tractor_core/testing.dart): switch the language without a ProviderScope.
void debugSetLanguage(AppLanguage language) => _current = language;

/// Where the choice is kept on the phone, so the app opens in the right language before anyone signs in.
abstract class LanguageStore {
  Future<String?> read();
  Future<void> write(String code);
}

class SecureLanguageStore implements LanguageStore {
  SecureLanguageStore(this.key);
  final String key;
  static const _storage = FlutterSecureStorage();

  @override
  Future<String?> read() async {
    try {
      return await _storage.read(key: key);
    } catch (_) {
      return null;
    }
  }

  @override
  Future<void> write(String code) async {
    try {
      await _storage.write(key: key, value: code);
    } catch (_) {
      // Not being able to remember the choice must never stop the switch itself.
    }
  }
}

class MemoryLanguageStore implements LanguageStore {
  String? value;
  @override
  Future<String?> read() async => value;
  @override
  Future<void> write(String code) async => value = code;
}

final languageStoreProvider = Provider<LanguageStore>((ref) => SecureLanguageStore('tractorcare.${ref.watch(appRoleProvider).name}.language'));

final languageProvider = NotifierProvider<LanguageController, AppLanguage>(LanguageController.new);

class LanguageController extends Notifier<AppLanguage> {
  /// True once the person chose a language on this phone; then the account's stored choice does not override it.
  bool _chosenHere = false;

  @override
  AppLanguage build() {
    unawaited(_load());
    // After sign-in, follow the language saved in the account (set on another phone, or before reinstalling).
    ref.listen(sessionProvider, (_, next) {
      if (next is SessionSignedIn && !_chosenHere && next.user.preferredLanguage != null) {
        _apply(AppLanguage.fromCode(next.user.preferredLanguage));
      }
    });
    return _current;
  }

  Future<void> _load() async {
    final stored = await ref.read(languageStoreProvider).read();
    if (stored != null) {
      _chosenHere = true;
      _apply(AppLanguage.fromCode(stored));
    }
  }

  void _apply(AppLanguage language) {
    _current = language;
    state = language;
  }

  /// Switches the whole app, remembers it on this phone and saves it to the account (when signed in).
  Future<void> choose(AppLanguage language) async {
    _chosenHere = true;
    _apply(language);
    await ref.read(languageStoreProvider).write(language.code);
    if (ref.read(sessionProvider) is SessionSignedIn) {
      try {
        await ref.read(apiClientProvider).patch('me/account', body: {'preferredLanguage': language.code});
      } catch (_) {
        // Offline: the phone keeps the choice and it is saved to the account next time.
      }
    }
  }
}

/// What MaterialApp needs so its own words (date pickers, "OK", tooltips) follow the chosen language.
const tcLocalizationsDelegates = <LocalizationsDelegate<dynamic>>[
  GlobalMaterialLocalizations.delegate,
  GlobalWidgetsLocalizations.delegate,
  // Framework text-selection menus ask for these labels too.
  GlobalCupertinoLocalizations.delegate,
];
final tcSupportedLocales = [for (final l in AppLanguage.values) l.locale];

/// Put in `MaterialApp.builder`. When the language changes, every screen already open is rebuilt in place (keeping
/// what was typed and where it was scrolled), including widgets built as `const`.
class LanguageScope extends ConsumerStatefulWidget {
  const LanguageScope({super.key, required this.child});
  final Widget? child;

  @override
  ConsumerState<LanguageScope> createState() => _LanguageScopeState();
}

class _LanguageScopeState extends ConsumerState<LanguageScope> {
  @override
  Widget build(BuildContext context) {
    ref.listen(languageProvider, (previous, next) {
      if (previous == next) return;
      void rebuild(Element element) {
        element.markNeedsBuild();
        element.visitChildren(rebuild);
      }

      (context as Element).visitChildren(rebuild);
    });
    return widget.child ?? const SizedBox.shrink();
  }
}
