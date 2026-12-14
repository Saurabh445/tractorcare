import '../i18n/i18n.dart';
import 'package:dio/dio.dart';

/// A failed call, already turned into words a person can read. The backend answers errors as RFC 9457
/// `application/problem+json` with a stable `code`; screens branch on [code], never on the message.
class ApiException implements Exception {
  ApiException({
    required this.message,
    this.code = 'ERROR',
    this.status,
    this.fieldErrors = const {},
    this.context = const {},
    this.retryAfterSeconds,
  });

  final String message;
  final String code;
  final int? status;
  final Map<String, String> fieldErrors;
  final Map<String, dynamic> context;
  final int? retryAfterSeconds;

  bool get isUnauthenticated => status == 401;
  bool get isNetwork => code == 'NETWORK';

  factory ApiException.fromDio(DioException e) {
    final res = e.response;
    final data = res?.data;
    if (res == null) {
      final offline = e.type == DioExceptionType.connectionError || e.type == DioExceptionType.connectionTimeout;
      return ApiException(
        code: 'NETWORK',
        message: offline ? tr('Cannot reach the server. Check your internet connection and try again.') : tr('The request did not finish. Please try again.'),
      );
    }
    if (data is Map) {
      final fields = <String, String>{};
      final errors = data['errors'];
      if (errors is List) {
        for (final err in errors) {
          if (err is Map && err['field'] != null) fields[err['field'].toString()] = err['message']?.toString() ?? tr('Invalid');
        }
      }
      final detail = (data['detail'] ?? data['message'])?.toString();
      return ApiException(
        status: res.statusCode,
        code: data['code']?.toString() ?? 'ERROR',
        message: detail != null && detail.isNotEmpty ? detail : _fallback(res.statusCode),
        fieldErrors: fields,
        context: data['context'] is Map ? Map<String, dynamic>.from(data['context'] as Map) : const {},
        retryAfterSeconds: data['retryAfterSeconds'] is int ? data['retryAfterSeconds'] as int : null,
      );
    }
    return ApiException(status: res.statusCode, message: _fallback(res.statusCode));
  }

  static String _fallback(int? status) => switch (status) {
        401 => tr('Please sign in again.'),
        403 => tr('You do not have permission to do that.'),
        404 => tr('That could not be found.'),
        429 => tr('Too many attempts. Please wait a moment and try again.'),
        final s? when s >= 500 => 'Something went wrong on our side. Please try again in a moment.',
        _ => tr('Something went wrong. Please try again.'),
      };

  @override
  String toString() => message;
}

/// The words to show for any error caught by a screen.
String errorText(Object error) => error is ApiException ? error.message : tr('Something went wrong. Please try again.');
