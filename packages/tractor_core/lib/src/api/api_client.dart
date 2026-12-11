import 'dart:async';
import 'dart:typed_data';

import 'package:dio/dio.dart';

import '../config.dart';
import 'api_exception.dart';
import 'token_store.dart';

/// Talks to the backend. Adds the access token, and when the server says 401 it swaps the refresh token for a new pair
/// and repeats the call once. Several calls that fail together share a single refresh, because refresh tokens rotate
/// and reusing one looks like theft to the server.
class ApiClient {
  ApiClient({required this._tokens, String? baseUrl, this.onSessionExpired, Dio? dio})
      : _dio = dio ?? Dio(BaseOptions(baseUrl: baseUrl ?? AppConfig.apiBaseUrl, connectTimeout: const Duration(seconds: 12), receiveTimeout: const Duration(seconds: 25), headers: {'accept': 'application/json'})) {
    _dio.interceptors.add(InterceptorsWrapper(onRequest: _attachToken, onError: _refreshOn401));
  }

  final Dio _dio;
  final TokenStore _tokens;

  /// Called when the refresh token no longer works: the person has to sign in again.
  final void Function()? onSessionExpired;

  Future<StoredTokens?>? _refreshing;
  StoredTokens? _cached;
  bool _loaded = false;

  Future<StoredTokens?> _current() async {
    if (!_loaded) {
      _cached = await _tokens.read();
      _loaded = true;
    }
    return _cached;
  }

  Future<void> saveTokens(StoredTokens tokens) async {
    _cached = tokens;
    _loaded = true;
    await _tokens.write(tokens);
  }

  Future<void> clearTokens() async {
    _cached = null;
    _loaded = true;
    await _tokens.clear();
  }

  Future<bool> hasTokens() async => (await _current()) != null;

  Future<void> _attachToken(RequestOptions options, RequestInterceptorHandler handler) async {
    if (options.extra['public'] != true) {
      final t = await _current();
      if (t != null) options.headers['authorization'] = 'Bearer ${t.accessToken}';
    }
    handler.next(options);
  }

  Future<void> _refreshOn401(DioException e, ErrorInterceptorHandler handler) async {
    final req = e.requestOptions;
    if (e.response?.statusCode != 401 || req.extra['public'] == true || req.extra['retried'] == true) return handler.next(e);
    final stale = (req.headers['authorization'] as String?)?.replaceFirst('Bearer ', '');
    final refreshed = await _refresh(staleAccess: stale);
    if (refreshed == null) return handler.next(e);
    try {
      req.extra['retried'] = true;
      req.headers['authorization'] = 'Bearer ${refreshed.accessToken}';
      handler.resolve(await _dio.fetch<dynamic>(req));
    } on DioException catch (again) {
      handler.next(again);
    }
  }

  Future<StoredTokens?> _refresh({String? staleAccess}) {
    return _refreshing ??= () async {
      try {
        final now = await _current();
        // Another call may already have refreshed while this one was failing.
        if (now != null && staleAccess != null && now.accessToken != staleAccess) return now;
        if (now == null) return null;
        final res = await _dio.post<Map<String, dynamic>>('auth/refresh', data: {'refreshToken': now.refreshToken}, options: Options(extra: {'public': true}));
        final data = res.data!;
        final next = StoredTokens(accessToken: data['accessToken'] as String, refreshToken: data['refreshToken'] as String);
        await saveTokens(next);
        return next;
      } on DioException catch (err) {
        // Only a definite "no" from the server ends the session; a dropped connection keeps it for next time.
        final status = err.response?.statusCode;
        if (status == 401 || status == 403) {
          await clearTokens();
          onSessionExpired?.call();
        }
        return null;
      } finally {
        _refreshing = null;
      }
    }();
  }

  Future<dynamic> _send(String method, String path, {Object? body, Map<String, dynamic>? query, bool public = false}) async {
    try {
      final res = await _dio.request<dynamic>(
        path,
        data: body,
        queryParameters: query == null ? null : {for (final e in query.entries) if (e.value != null && e.value != '') e.key: e.value},
        options: Options(method: method, extra: {'public': public}),
      );
      return res.data;
    } on DioException catch (e) {
      throw ApiException.fromDio(e);
    }
  }

  Future<dynamic> get(String path, {Map<String, dynamic>? query, bool public = false}) => _send('GET', path, query: query, public: public);
  Future<dynamic> post(String path, {Object? body, bool public = false}) => _send('POST', path, body: body ?? <String, dynamic>{}, public: public);
  Future<dynamic> patch(String path, {Object? body}) => _send('PATCH', path, body: body);
  Future<dynamic> put(String path, {Object? body}) => _send('PUT', path, body: body);
  Future<dynamic> delete(String path) => _send('DELETE', path);

  /// Sends a picture as the raw request body. The server checks the real bytes, so [contentType] is only a hint.
  Future<dynamic> putBytes(String path, Uint8List bytes, {required String contentType, String? fileName}) async {
    try {
      final res = await _dio.put<dynamic>(
        path,
        data: bytes,
        options: Options(contentType: contentType, headers: {if (fileName != null) 'x-file-name': Uri.encodeComponent(fileName)}),
      );
      return res.data;
    } on DioException catch (e) {
      throw ApiException.fromDio(e);
    }
  }

  /// Sends a picture as the raw body of a POST (a photo on a booking). Same rules as [putBytes]; [query] carries the purpose
  /// and caption.
  Future<dynamic> postBytes(String path, Uint8List bytes, {required String contentType, String? fileName, Map<String, dynamic>? query}) async {
    try {
      final res = await _dio.post<dynamic>(
        path,
        data: bytes,
        queryParameters: query,
        options: Options(contentType: contentType, headers: {if (fileName != null) 'x-file-name': Uri.encodeComponent(fileName)}),
      );
      return res.data;
    } on DioException catch (e) {
      throw ApiException.fromDio(e);
    }
  }

  /// Downloads a file (a picture) the signed-in person is allowed to see.
  Future<Uint8List> getBytes(String path) async {
    try {
      final res = await _dio.get<List<int>>(path, options: Options(responseType: ResponseType.bytes, headers: {'accept': '*/*'}));
      return Uint8List.fromList(res.data ?? const []);
    } on DioException catch (e) {
      throw ApiException.fromDio(e);
    }
  }

  Future<Map<String, dynamic>> getMap(String path, {Map<String, dynamic>? query, bool public = false}) async => Map<String, dynamic>.from(await get(path, query: query, public: public) as Map);
  Future<List<Map<String, dynamic>>> getList(String path, {Map<String, dynamic>? query}) async => [for (final e in await get(path, query: query) as List) Map<String, dynamic>.from(e as Map)];
}
