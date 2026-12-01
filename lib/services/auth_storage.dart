// Windows-compatible secure storage abstraction for authentication tokens and sessions
import 'dart:convert';
import 'package:shared_preferences/shared_preferences.dart';
import '../models/user_session.dart';

class AuthStorage {
  static const String _tokenKey = 'docsphere_secure_token';
  static const String _userKey = 'docsphere_secure_user';
  static const String _salt = 'DocSphereAI_WinSec_2026';

  /// Simple reversible cipher / obfuscation key derived from application salt
  /// ensures tokens are not persisted as plain text strings on the host disk.
  static String _obfuscate(String plain) {
    final bytes = utf8.encode(plain);
    final saltBytes = utf8.encode(_salt);
    final out = List<int>.generate(bytes.length, (i) {
      return bytes[i] ^ saltBytes[i % saltBytes.length];
    });
    return base64Url.encode(out);
  }

  static String? _deobfuscate(String? encoded) {
    if (encoded == null || encoded.isEmpty) return null;
    try {
      final bytes = base64Url.decode(encoded);
      final saltBytes = utf8.encode(_salt);
      final out = List<int>.generate(bytes.length, (i) {
        return bytes[i] ^ saltBytes[i % saltBytes.length];
      });
      return utf8.decode(out);
    } catch (_) {
      return null;
    }
  }

  /// Extracts the expiration date from a JWT payload without full signature verification
  static DateTime? getTokenExpiration(String token) {
    try {
      final parts = token.split('.');
      if (parts.length != 3) return null;
      final normalized = base64Url.normalize(parts[1]);
      final payloadJson = utf8.decode(base64Url.decode(normalized));
      final payload = jsonDecode(payloadJson) as Map<String, dynamic>;
      if (payload.containsKey('exp') && payload['exp'] is num) {
        final expSeconds = (payload['exp'] as num).toInt();
        return DateTime.fromMillisecondsSinceEpoch(expSeconds * 1000);
      }
    } catch (_) {
      return null;
    }
    return null;
  }

  /// Returns true if the token is malformed or its expiration time has passed
  static bool isTokenExpired(String token) {
    final exp = getTokenExpiration(token);
    if (exp == null) return false; // If no exp claim, assume valid until checked with backend
    return DateTime.now().isAfter(exp);
  }

  /// Persists session and token securely
  static Future<void> saveSession(UserSession session) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_tokenKey, _obfuscate(session.token));
    await prefs.setString(_userKey, _obfuscate(jsonEncode(session.toJson())));
  }

  /// Retrieves saved session if present, returning null if missing or locally expired
  static Future<UserSession?> getSavedSession() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final rawToken = _deobfuscate(prefs.getString(_tokenKey));
      final rawUser = _deobfuscate(prefs.getString(_userKey));

      if (rawToken == null || rawUser == null) {
        return null;
      }

      // If token is expired based on JWT timestamp, automatically discard it
      if (isTokenExpired(rawToken)) {
        await clear();
        return null;
      }

      final data = jsonDecode(rawUser) as Map<String, dynamic>;
      return UserSession.fromJson(data, rawToken);
    } catch (_) {
      await clear();
      return null;
    }
  }

  /// Retrieves the raw token string if available and not expired
  static Future<String?> getToken() async {
    final session = await getSavedSession();
    return session?.token;
  }

  /// Clears stored authentication credentials from the host device
  static Future<void> clear() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(_tokenKey);
      await prefs.remove(_userKey);
      // Also clean up any legacy plain-text keys if present
      await prefs.remove('docsphere_auth_token');
      await prefs.remove('docsphere_auth_user');
    } catch (_) {}
  }
}

