import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:tractor_core/tractor_core.dart';

/// Hour readings typed while there was no internet, kept on the phone and sent later. Each keeps the id made for its
/// submission (clientRef), so sending it twice saves it once on the server.
class PendingReading {
  const PendingReading({required this.tractorId, required this.tractorName, required this.hours, required this.clientRef, required this.savedAt, this.problem, this.problemCode});
  final String tractorId;
  final String tractorName;
  final double hours;
  final String clientRef;
  final DateTime savedAt;

  /// Why the server would not take it (shown to the owner), and its code. Null while it is simply waiting.
  final String? problem;
  final String? problemCode;

  bool get needsConfirm => problemCode == 'HOURS_CONFIRM_REQUIRED';

  PendingReading withProblem(String? code, String? message) =>
      PendingReading(tractorId: tractorId, tractorName: tractorName, hours: hours, clientRef: clientRef, savedAt: savedAt, problem: message, problemCode: code);

  Map<String, dynamic> toJson() => {
        'tractorId': tractorId,
        'tractorName': tractorName,
        'hours': hours,
        'clientRef': clientRef,
        'savedAt': savedAt.toIso8601String(),
        if (problem != null) 'problem': problem,
        if (problemCode != null) 'problemCode': problemCode,
      };

  static PendingReading? fromJson(Object? v) {
    if (v is! Map) return null;
    final hours = (v['hours'] as num?)?.toDouble();
    final savedAt = DateTime.tryParse('${v['savedAt']}');
    if (v['tractorId'] is! String || v['clientRef'] is! String || hours == null || savedAt == null) return null;
    return PendingReading(
      tractorId: v['tractorId'] as String,
      tractorName: '${v['tractorName'] ?? ''}',
      hours: hours,
      clientRef: v['clientRef'] as String,
      savedAt: savedAt,
      problem: v['problem']?.toString(),
      problemCode: v['problemCode']?.toString(),
    );
  }
}

/// Where the queue lives on the phone. A provider so tests keep it in memory.
abstract class PendingStore {
  Future<String?> read();
  Future<void> write(String? value);
}

class SecurePendingStore implements PendingStore {
  static const _storage = FlutterSecureStorage();
  static const _key = 'tractorcare.pending_hour_readings';

  @override
  Future<String?> read() async {
    try {
      return await _storage.read(key: _key);
    } catch (_) {
      return null;
    }
  }

  @override
  Future<void> write(String? value) async {
    try {
      value == null ? await _storage.delete(key: _key) : await _storage.write(key: _key, value: value);
    } catch (_) {
      // Keeping the queue is best effort: the reading screen already told the owner it is waiting.
    }
  }
}

class MemoryPendingStore implements PendingStore {
  String? value;
  @override
  Future<String?> read() async => value;
  @override
  Future<void> write(String? v) async => value = v;
}

final pendingStoreProvider = Provider<PendingStore>((ref) => SecurePendingStore());

final pendingReadingsProvider = NotifierProvider<PendingReadingsController, List<PendingReading>>(PendingReadingsController.new);

/// The queue of readings waiting to be sent. [flush] sends what it can: a reading the server takes is removed; one that
/// needs the owner's check (an unusual rise) or that the server refuses stays, with the reason, until the owner acts.
class PendingReadingsController extends Notifier<List<PendingReading>> {
  bool _loaded = false;
  bool _flushing = false;

  @override
  List<PendingReading> build() {
    load();
    return const [];
  }

  /// Reads the queue from the phone (once).
  Future<void> load() async {
    if (_loaded) return;
    final raw = await ref.read(pendingStoreProvider).read();
    _loaded = true;
    if (raw == null || raw.isEmpty) return;
    try {
      final list = jsonDecode(raw);
      if (list is List) state = [for (final e in list) ?PendingReading.fromJson(e)];
    } catch (_) {
      state = const [];
    }
  }

  Future<void> _save() => ref.read(pendingStoreProvider).write(state.isEmpty ? null : jsonEncode([for (final r in state) r.toJson()]));

  Future<void> add(PendingReading r) async {
    await load();
    state = [...state.where((e) => e.clientRef != r.clientRef), r];
    await _save();
  }

  Future<void> discard(PendingReading r) async {
    state = [for (final e in state) if (e.clientRef != r.clientRef) e];
    await _save();
  }

  /// Sends one reading. Returns true when the server has it.
  Future<bool> _send(PendingReading r, {bool confirm = false}) async {
    try {
      await ref.read(apiClientProvider).put('customer/tractors/${r.tractorId}/hours', body: {'hours': r.hours, 'clientRef': r.clientRef, if (confirm) 'confirm': true});
      state = [for (final e in state) if (e.clientRef != r.clientRef) e];
      return true;
    } on ApiException catch (e) {
      if (e.isNetwork) rethrow;
      state = [for (final x in state) x.clientRef == r.clientRef ? x.withProblem(e.code, e.message) : x];
      return false;
    }
  }

  /// Tries every waiting reading in the order they were typed; stops at the first network failure. Returns how many
  /// were sent.
  Future<int> flush() async {
    await load();
    if (_flushing || state.isEmpty) return 0;
    _flushing = true;
    var sent = 0;
    try {
      for (final r in [...state]..sort((a, b) => a.savedAt.compareTo(b.savedAt))) {
        if (r.problemCode != null) continue; // waits for the owner
        if (await _send(r)) sent++;
      }
    } on ApiException {
      // Still offline: try again later.
    } finally {
      _flushing = false;
      await _save();
    }
    return sent;
  }

  /// The owner checked the meter and says the unusual rise is right.
  Future<bool> confirm(PendingReading r) async {
    try {
      final ok = await _send(r.withProblem(null, null), confirm: true);
      await _save();
      return ok;
    } on ApiException {
      return false;
    }
  }
}
