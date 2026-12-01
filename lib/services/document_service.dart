// Document Service for DocSphereAI Client
// UC04, UC05, UC06, UC07
import 'dart:convert';
import 'dart:io';
import 'package:http/http.dart' as http;
import '../models/doc.dart';
import 'api_config.dart';

class DocumentService {
  // Injectable client for testing
  static http.Client client = http.Client();

  static Map<String, String> _headers(String token) => {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer $token',
      };

  /// UC04, UC05, UC06: Upload a document file to backend and process OCR + Classification
  static Future<Doc> uploadFile({
    required String filePath,
    required String token,
    String? fileName,
  }) async {
    final uri = Uri.parse('${ApiConfig.baseUrl}/documents/upload');
    final request = http.MultipartRequest('POST', uri);
    request.headers['Authorization'] = 'Bearer $token';

    final file = File(filePath);
    final bytes = await file.readAsBytes();
    final effectiveName = fileName ?? file.uri.pathSegments.last;

    request.files.add(
      http.MultipartFile.fromBytes(
        'file',
        bytes,
        filename: effectiveName,
      ),
    );

    final streamedResponse = await client.send(request).timeout(
          ApiConfig.uploadTimeout,
          onTimeout: () => throw Exception('Upload request timed out. Please try again.'),
        );

    final response = await http.Response.fromStream(streamedResponse);
    final data = jsonDecode(response.body);

    if (response.statusCode >= 200 && response.statusCode < 300) {
      if (data['document'] != null) {
        return Doc.fromJson(data['document']);
      }
      throw Exception(data['message'] ?? 'Document created but not returned.');
    } else {
      throw Exception(data['message'] ?? 'Failed to upload document (${response.statusCode})');
    }
  }

  /// Upload file from in-memory bytes (useful for drop/picker)
  static Future<Doc> uploadBytes({
    required List<int> bytes,
    required String fileName,
    required String token,
  }) async {
    final uri = Uri.parse('${ApiConfig.baseUrl}/documents/upload');
    final request = http.MultipartRequest('POST', uri);
    request.headers['Authorization'] = 'Bearer $token';

    request.files.add(
      http.MultipartFile.fromBytes(
        'file',
        bytes,
        filename: fileName,
      ),
    );

    final streamedResponse = await client.send(request).timeout(
          ApiConfig.uploadTimeout,
          onTimeout: () => throw Exception('Upload request timed out. Please try again.'),
        );

    final response = await http.Response.fromStream(streamedResponse);
    final data = jsonDecode(response.body);

    if (response.statusCode >= 200 && response.statusCode < 300) {
      if (data['document'] != null) {
        return Doc.fromJson(data['document']);
      }
      throw Exception(data['message'] ?? 'Document created but not returned.');
    } else {
      throw Exception(data['message'] ?? 'Failed to upload document (${response.statusCode})');
    }
  }

  /// Retrieve all documents belonging to currently authenticated Document Owner
  static Future<List<Doc>> fetchDocuments(String token) async {
    final uri = Uri.parse('${ApiConfig.baseUrl}/documents');
    final response = await client
        .get(uri, headers: _headers(token))
        .timeout(ApiConfig.timeout);

    final data = jsonDecode(response.body);

    if (response.statusCode == 200 && data['success'] == true) {
      final list = (data['documents'] as List<dynamic>?) ?? [];
      return list.map((item) => Doc.fromJson(item as Map<String, dynamic>)).toList();
    } else {
      throw Exception(data['message'] ?? 'Failed to retrieve documents.');
    }
  }

  /// Get details of a single document
  static Future<Doc> fetchDocument(String id, String token) async {
    final uri = Uri.parse('${ApiConfig.baseUrl}/documents/$id');
    final response = await client
        .get(uri, headers: _headers(token))
        .timeout(ApiConfig.timeout);

    final data = jsonDecode(response.body);

    if (response.statusCode == 200 && data['success'] == true) {
      return Doc.fromJson(data['document']);
    } else {
      throw Exception(data['message'] ?? 'Document not found.');
    }
  }

  /// UC07: Correct extracted text manually and re-classify
  static Future<Doc> correctText(String id, String text, String token) async {
    final uri = Uri.parse('${ApiConfig.baseUrl}/documents/$id/text');
    final response = await client
        .put(
          uri,
          headers: _headers(token),
          body: jsonEncode({'text': text}),
        )
        .timeout(ApiConfig.timeout);

    final data = jsonDecode(response.body);

    if (response.statusCode == 200 && data['success'] == true) {
      return Doc.fromJson(data['document']);
    } else {
      throw Exception(data['message'] ?? 'Failed to correct document text.');
    }
  }

  /// Edit document details (name, category, type, author, expiry)
  static Future<Doc> updateDetails(
    String id, {
    String? name,
    String? category,
    String? type,
    String? author,
    DateTime? expiry,
    required String token,
  }) async {
    final uri = Uri.parse('${ApiConfig.baseUrl}/documents/$id/details');
    final body = <String, dynamic>{};
    if (name != null) body['name'] = name;
    if (category != null) body['category'] = category;
    if (type != null) body['type'] = type;
    if (author != null) body['author'] = author;
    if (expiry != null) body['expiry'] = expiry.toIso8601String();

    final response = await client
        .put(
          uri,
          headers: _headers(token),
          body: jsonEncode(body),
        )
        .timeout(ApiConfig.timeout);

    final data = jsonDecode(response.body);

    if (response.statusCode == 200 && data['success'] == true) {
      return Doc.fromJson(data['document']);
    } else {
      throw Exception(data['message'] ?? 'Failed to update document details.');
    }
  }

  /// Toggle flags (favorite, pinned, hidden, deleted)
  static Future<Doc> updateFlag(
    String id, {
    bool? favorite,
    bool? pinned,
    bool? hidden,
    bool? deleted,
    required String token,
  }) async {
    final uri = Uri.parse('${ApiConfig.baseUrl}/documents/$id/flag');
    final body = <String, dynamic>{};
    if (favorite != null) body['favorite'] = favorite;
    if (pinned != null) body['pinned'] = pinned;
    if (hidden != null) body['hidden'] = hidden;
    if (deleted != null) body['deleted'] = deleted;

    final response = await client
        .patch(
          uri,
          headers: _headers(token),
          body: jsonEncode(body),
        )
        .timeout(ApiConfig.timeout);

    final data = jsonDecode(response.body);

    if (response.statusCode == 200 && data['success'] == true) {
      return Doc.fromJson(data['document']);
    } else {
      throw Exception(data['message'] ?? 'Failed to update document flag.');
    }
  }

  /// Permanently delete document from database and file storage
  static Future<bool> deletePermanently(String id, String token) async {
    final uri = Uri.parse('${ApiConfig.baseUrl}/documents/$id');
    final response = await client
        .delete(uri, headers: _headers(token))
        .timeout(ApiConfig.timeout);

    final data = jsonDecode(response.body);

    if (response.statusCode == 200 && data['success'] == true) {
      return true;
    } else {
      throw Exception(data['message'] ?? 'Failed to delete document.');
    }
  }

  // ─── UC12: Smart Search ───────────────────────────────────────────────────

  /// Search documents using backend semantic search (UC12)
  static Future<SearchResponse> searchDocuments(String query, String token) async {
    final uri = Uri.parse('${ApiConfig.baseUrl}/search');
    final response = await client
        .post(
          uri,
          headers: _headers(token),
          body: jsonEncode({'query': query}),
        )
        .timeout(const Duration(seconds: 45));

    final data = jsonDecode(response.body);

    if (response.statusCode == 200 && data['success'] == true) {
      final results = (data['results'] as List<dynamic>? ?? [])
          .map((r) => SearchResult(
                document: Doc.fromJson(r['document'] as Map<String, dynamic>),
                score: (r['score'] as num?)?.toDouble() ?? 0,
                matchingSnippet: (r['matchingSnippet'] ?? '').toString(),
              ))
          .toList();
      return SearchResponse(
        count: data['count'] as int? ?? results.length,
        results: results,
      );
    } else if (response.statusCode == 400) {
      throw Exception(data['message'] ?? 'Invalid search query.');
    } else {
      throw Exception(data['message'] ?? 'Search failed.');
    }
  }

  // ─── UC13: AI Assistant ───────────────────────────────────────────────────

  /// Ask the AI assistant a grounded question (UC13)
  static Future<AssistantResponse> askAssistant(String question, String token) async {
    final uri = Uri.parse('${ApiConfig.baseUrl}/search/ask');
    final response = await client
        .post(
          uri,
          headers: _headers(token),
          body: jsonEncode({'question': question}),
        )
        .timeout(const Duration(seconds: 60));

    final data = jsonDecode(response.body);

    if (response.statusCode == 200 && data['success'] == true) {
      final sources = (data['sources'] as List<dynamic>? ?? [])
          .map((s) => AssistantSource(
                id: (s['id'] ?? '').toString(),
                name: (s['name'] ?? '').toString(),
                category: (s['category'] ?? '').toString(),
              ))
          .toList();

      Doc? sourceDoc;
      if (data['sourceDocument'] != null && data['sourceDocument'] is Map) {
        sourceDoc = Doc.fromJson(data['sourceDocument'] as Map<String, dynamic>);
      }

      return AssistantResponse(
        answer: (data['answer'] ?? '').toString(),
        sourceDocument: sourceDoc,
        sources: sources,
        confidence: (data['confidence'] as num?)?.toInt() ?? 0,
      );
    } else if (response.statusCode == 400) {
      throw Exception(data['message'] ?? 'Invalid question.');
    } else {
      throw Exception(data['message'] ?? 'Assistant request failed.');
    }
  }
}

// ─── Search & Assistant response models ─────────────────────────────────────

/// A single search result from the backend semantic search
class SearchResult {
  final Doc document;
  final double score;
  final String matchingSnippet;

  const SearchResult({
    required this.document,
    required this.score,
    required this.matchingSnippet,
  });
}

/// Wrapper for the full search response
class SearchResponse {
  final int count;
  final List<SearchResult> results;

  const SearchResponse({required this.count, required this.results});
}

/// A source citation from the assistant response
class AssistantSource {
  final String id;
  final String name;
  final String category;

  const AssistantSource({
    required this.id,
    required this.name,
    required this.category,
  });
}

/// Full assistant response from backend
class AssistantResponse {
  final String answer;
  final Doc? sourceDocument;
  final List<AssistantSource> sources;
  final int confidence;

  const AssistantResponse({
    required this.answer,
    this.sourceDocument,
    required this.sources,
    required this.confidence,
  });
}

