import 'dart:convert';
import 'package:http/http.dart' as http;
import 'api_config.dart';

class AdminService {
  static http.Client client = http.Client();

  static Map<String, String> _headers(String token) => {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer $token',
      };

  static Future<Map<String, dynamic>?> fetchOverview(String token) async {
    try {
      final response = await client
          .get(Uri.parse('${ApiConfig.baseUrl}/admin/overview'), headers: _headers(token))
          .timeout(ApiConfig.timeout);
      if (response.statusCode != 200) return null;
      return jsonDecode(response.body) as Map<String, dynamic>;
    } catch (_) {
      return null;
    }
  }

  static Future<List<Map<String, dynamic>>?> fetchIssues(String token) async {
    try {
      final response = await client
          .get(Uri.parse('${ApiConfig.baseUrl}/admin/issues'), headers: _headers(token))
          .timeout(ApiConfig.timeout);
      if (response.statusCode != 200) return null;
      final data = jsonDecode(response.body) as Map<String, dynamic>;
      return (data['issues'] as List<dynamic>? ?? []).cast<Map<String, dynamic>>();
    } catch (_) {
      return null;
    }
  }

  static Future<bool> updateIssue(String id, String status, String note, String token) async {
    try {
      final response = await client
          .patch(Uri.parse('${ApiConfig.baseUrl}/admin/issues/$id'),
              headers: _headers(token), body: jsonEncode({'status': status, 'note': note}))
          .timeout(ApiConfig.timeout);
      return response.statusCode == 200;
    } catch (_) {
      return false;
    }
  }

  static Future<bool> submitIssue({
    required String token,
    required String service,
    required String type,
    required String detail,
  }) async {
    try {
      final response = await client
          .post(
            Uri.parse('${ApiConfig.baseUrl}/issues'),
            headers: _headers(token),
            body: jsonEncode({
              'service': service,
              'type': type,
              'detail': detail,
            }),
          )
          .timeout(ApiConfig.timeout);
      return response.statusCode == 201;
    } catch (_) {
      return false;
    }
  }
}
