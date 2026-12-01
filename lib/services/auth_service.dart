// UC01, UC02, UC03: Authentication Service
import 'dart:convert';
import 'package:http/http.dart' as http;

import '../models/user_session.dart';
import 'api_config.dart';
import 'auth_storage.dart';

class AuthResult {
  final bool success;
  final UserSession? session;
  final String? errorMessage;
  final bool isAlreadyRegistered; // UC01 alternative flow
  final bool isNoAccount; // UC02 alternative flow
  final bool isSuspended; // UC02 alternative flow

  const AuthResult({
    required this.success,
    this.session,
    this.errorMessage,
    this.isAlreadyRegistered = false,
    this.isNoAccount = false,
    this.isSuspended = false,
  });
}

class AuthService {
  /// Allows injection of mock client for automated testing
  static http.Client client = http.Client();

  // UC01: Register Account
  static Future<AuthResult> register({
    required String fullName,
    required String email,
    required String password,
    required String confirmPassword,
  }) async {
    try {
      final url = Uri.parse('${ApiConfig.baseUrl}/auth/register');
      final response = await client
          .post(
            url,
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({
              'fullName': fullName.trim(),
              'email': email.trim().toLowerCase(),
              'password': password,
              'confirmPassword': confirmPassword,
            }),
          )
          .timeout(ApiConfig.timeout);

      final data = jsonDecode(response.body) as Map<String, dynamic>;

      if (response.statusCode == 201 && data['success'] == true) {
        final token = data['token'] as String;
        final session = UserSession.fromJson(data, token);
        await AuthStorage.saveSession(session);
        return AuthResult(success: true, session: session);
      } else {
        return AuthResult(
          success: false,
          errorMessage: data['message'] as String? ?? 'Registration failed',
          isAlreadyRegistered: data['alreadyRegistered'] == true,
        );
      }
    } catch (e) {
      return AuthResult(
        success: false,
        errorMessage: 'Unable to connect to DocSphere server: ${e.toString()}',
      );
    }
  }

  // UC02: Log In
  static Future<AuthResult> login({
    required String email,
    required String password,
  }) async {
    try {
      final url = Uri.parse('${ApiConfig.baseUrl}/auth/login');
      final response = await client
          .post(
            url,
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({
              'email': email.trim().toLowerCase(),
              'password': password,
            }),
          )
          .timeout(ApiConfig.timeout);

      final data = jsonDecode(response.body) as Map<String, dynamic>;

      if (response.statusCode == 200 && data['success'] == true) {
        final token = data['token'] as String;
        final session = UserSession.fromJson(data, token);
        await AuthStorage.saveSession(session);
        return AuthResult(success: true, session: session);
      } else {
        return AuthResult(
          success: false,
          errorMessage: data['message'] as String? ?? 'Login failed',
          isNoAccount: data['noAccount'] == true,
          isSuspended: response.statusCode == 403 || data['isSuspended'] == true,
        );
      }
    } catch (e) {
      return AuthResult(
        success: false,
        errorMessage: 'Unable to connect to DocSphere server: ${e.toString()}',
      );
    }
  }

  // UC03: Log Out. The server increments tokenVersion, then the device clears stored session.
  static Future<void> logout() async {
    try {
      final token = await AuthStorage.getToken();
      if (token != null) {
        final url = Uri.parse('${ApiConfig.baseUrl}/auth/logout');
        await client
            .post(
              url,
              headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer $token',
              },
            )
            .timeout(const Duration(seconds: 4));
      }
    } catch (_) {
      // The device still clears its copy if the server cannot be reached.
    } finally {
      await AuthStorage.clear();
    }
  }

  // UC02: Restore a device session. GET /api/auth/me rejects revoked and suspended tokens.
  static Future<AuthResult> restore() async {
    UserSession? saved;
    try {
      saved = await AuthStorage.getSavedSession();
    } catch (_) {
      return const AuthResult(success: false);
    }
    if (saved == null) return const AuthResult(success: false);

    try {
      final url = Uri.parse('${ApiConfig.baseUrl}/auth/me');
      final response = await client.get(
        url,
        headers: {'Authorization': 'Bearer ${saved.token}'},
      ).timeout(ApiConfig.timeout);

      final data = jsonDecode(response.body) as Map<String, dynamic>;
      if (response.statusCode == 200 && data['success'] == true) {
        final session = UserSession.fromJson(data, saved.token);
        await AuthStorage.saveSession(session);
        return AuthResult(success: true, session: session);
      }

      await AuthStorage.clear();
      return AuthResult(
        success: false,
        errorMessage: data['message'] as String? ?? 'Please sign in again.',
        isSuspended: response.statusCode == 403 || data['isSuspended'] == true,
      );
    } catch (_) {
      // Server unreachable: if local token is still valid (not expired), keep device session
      if (!AuthStorage.isTokenExpired(saved.token)) {
        return AuthResult(success: true, session: saved);
      }
      await AuthStorage.clear();
      return const AuthResult(
        success: false,
        errorMessage: 'Session expired. Please sign in again.',
      );
    }
  }

  /// Admin management: Fetch users list from backend (UC31, UC32, UC33)
  static Future<List<Map<String, dynamic>>?> fetchUsers(String token) async {
    try {
      final url = Uri.parse('${ApiConfig.baseUrl}/auth/users');
      final response = await client.get(
        url,
        headers: {'Authorization': 'Bearer $token'},
      ).timeout(ApiConfig.timeout);

      if (response.statusCode == 200) {
        final data = jsonDecode(response.body) as Map<String, dynamic>;
        final list = data['users'] as List<dynamic>?;
        return list?.cast<Map<String, dynamic>>();
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  /// Admin management: Update account suspension (UC31, UC32)
  static Future<bool> updateSuspension({
    required String userId,
    required bool isSuspended,
    required String token,
  }) async {
    try {
      final url = Uri.parse('${ApiConfig.baseUrl}/auth/users/$userId/status');
      final response = await client
          .patch(
            url,
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer $token',
            },
            body: jsonEncode({'isSuspended': isSuspended}),
          )
          .timeout(ApiConfig.timeout);

      return response.statusCode == 200;
    } catch (_) {
      return false;
    }
  }

  // Backward compatibility helpers
  static Future<void> clearLocalSession() => AuthStorage.clear();
  static Future<UserSession?> getSavedSession() => AuthStorage.getSavedSession();
}
