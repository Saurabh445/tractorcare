import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_client.dart';
import '../auth/session.dart';
import '../ui/notifications.dart';

/// Push messages through Firebase Cloud Messaging, so a phone hears about a new job or a booking change while the app
/// is closed. The server side is in `backend/src/modules/notifications/push.service.ts`; see docs/NOTIFICATIONS.md.
///
/// It is OFF unless the build is given the Firebase project's values (no `google-services.json` is needed):
///
///   flutter build apk --dart-define=FIREBASE_PROJECT_ID=… --dart-define=FIREBASE_SENDER_ID=…
///     --dart-define=FIREBASE_API_KEY=… --dart-define=FIREBASE_APP_ID=1:…:android:…
///
/// The app id differs between the customer app and the mechanic app (each is registered in Firebase on its own).
/// Without them the apps behave exactly as before: they ask the server for news every few seconds while open.
abstract final class PushConfig {
  static const projectId = String.fromEnvironment('FIREBASE_PROJECT_ID');
  static const senderId = String.fromEnvironment('FIREBASE_SENDER_ID');
  static const apiKey = String.fromEnvironment('FIREBASE_API_KEY');
  static const appId = String.fromEnvironment('FIREBASE_APP_ID');

  /// Push is only built for Android so far (iOS needs an Apple developer account; the web needs a service worker).
  static bool get enabled =>
      projectId.isNotEmpty && senderId.isNotEmpty && apiKey.isNotEmpty && appId.isNotEmpty && !kIsWeb && defaultTargetPlatform == TargetPlatform.android;
}

/// Registers this phone with the server after sign-in and forgets it on sign-out.
class PushDevice {
  PushDevice._();

  static Future<void>? _ready;

  /// The token the server was last told about, so sign-out can revoke exactly this phone.
  static String? _registered;

  static Future<void> _init() => _ready ??= Firebase.initializeApp(
        options: const FirebaseOptions(apiKey: PushConfig.apiKey, appId: PushConfig.appId, messagingSenderId: PushConfig.senderId, projectId: PushConfig.projectId),
      );

  /// Asks for permission (Android 13+ shows the prompt once), gets this phone's token and sends it to the server.
  /// Never throws: a phone without push still gets every message in the app's notification list.
  static Future<void> register(ApiClient api) async {
    if (!PushConfig.enabled) return;
    try {
      await _init();
      final messaging = FirebaseMessaging.instance;
      final settings = await messaging.requestPermission();
      if (settings.authorizationStatus == AuthorizationStatus.denied) return;
      // The server sends to classic registration tokens (HTTP v1 `message.token`); the newer register()/onRegistered gives
      // an installation id meant for a different send API, so the token calls stay until push.service.ts moves too.
      // ignore: deprecated_member_use
      final token = await messaging.getToken();
      if (token != null) await _send(api, token);
    } catch (e) {
      debugPrint('Push registration failed: $e');
    }
  }

  static Future<void> _send(ApiClient api, String token) async {
    await api.put('me/devices', body: {'token': token, 'platform': 'ANDROID'});
    _registered = token;
  }

  /// Called before the sign-out request, while the session can still prove whose phone this is.
  static Future<void> unregister(ApiClient api) async {
    final token = _registered;
    _registered = null;
    if (token == null) return;
    try {
      await api.post('me/devices/revoke', body: {'token': token});
    } catch (_) {
      // Signing out must always work. The server stops sending once someone else signs in on this phone, or when
      // Firebase reports the token gone.
    }
  }
}

/// Wraps the signed-in part of an app: registers the phone for push, keeps the token current, refreshes the
/// notification list when a message arrives while the app is open, and opens the booking when a push is tapped.
class PushBridge extends ConsumerStatefulWidget {
  const PushBridge({super.key, required this.child, required this.onOpenBooking, this.onMessage});
  final Widget child;

  /// Opens a booking (each app knows its own route for that).
  final void Function(String bookingId) onOpenBooking;

  /// Extra refreshes an app wants when news arrives (the mechanic app also reloads its job list).
  final VoidCallback? onMessage;

  @override
  ConsumerState<PushBridge> createState() => _PushBridgeState();
}

class _PushBridgeState extends ConsumerState<PushBridge> {
  final _subs = <StreamSubscription<Object?>>[];

  @override
  void initState() {
    super.initState();
    if (PushConfig.enabled) unawaited(_start());
  }

  Future<void> _start() async {
    final api = ref.read(apiClientProvider);
    await PushDevice.register(api);
    if (!mounted || Firebase.apps.isEmpty) return;
    _subs
      // ignore: deprecated_member_use (see register)
      ..add(FirebaseMessaging.instance.onTokenRefresh.listen((t) => unawaited(PushDevice._send(api, t).catchError((_) {}))))
      ..add(FirebaseMessaging.onMessage.listen((_) {
        if (!mounted) return;
        ref.invalidate(notificationsProvider);
        widget.onMessage?.call();
      }))
      ..add(FirebaseMessaging.onMessageOpenedApp.listen(_opened));
    // The app was started by tapping a push.
    final initial = await FirebaseMessaging.instance.getInitialMessage();
    if (initial != null) _opened(initial);
  }

  void _opened(RemoteMessage m) {
    if (!mounted) return;
    ref.invalidate(notificationsProvider);
    final id = m.data['bookingId'];
    // "The job was given to another mechanic" points at a booking the mechanic can no longer open.
    if (id is String && id.isNotEmpty && m.data['type'] != 'JOB_REMOVED') widget.onOpenBooking(id);
  }

  @override
  void dispose() {
    for (final s in _subs) {
      unawaited(s.cancel());
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
