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
    request.fields['sourcePath'] = filePath;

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

  /// Reveal document file location in local File Explorer via local backend
  static Future<String> revealDocumentLocation(
    String id, {
    required String token,
  }) async {
    final uri = Uri.parse('${ApiConfig.baseUrl}/documents/$id/reveal');
    final response = await client
        .post(uri, headers: _headers(token))
        .timeout(ApiConfig.timeout);
    dynamic data;
    try {
      data = jsonDecode(response.body);
    } catch (_) {
      if (response.statusCode == 404) {
        throw Exception(
          'Backend route not active yet. Please restart the backend server (cd backend; npm start).',
        );
      }
      throw Exception(
        'Unexpected server response (${response.statusCode}).',
      );
    }
    if (response.statusCode == 200 && data is Map && data['success'] == true) {
      return (data['message'] ?? 'Opened in File Explorer.').toString();
    }
    final msg = data is Map ? data['message']?.toString() : null;
    throw Exception(msg ?? 'Failed to open file location.');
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

  /// Smart Assistant v2 endpoint (`POST /api/assistant/ask`) supporting multi-intent,
  /// Roman Urdu/Urdu/English, conversation memory, task checklists, and fallback ladder.
  static Future<AssistantV2Response> askAssistant2(
    String text,
    String conversationId,
    String token,
  ) async {
    final uri = Uri.parse('${ApiConfig.baseUrl}/assistant/ask');
    final response = await client
        .post(
          uri,
          headers: _headers(token),
          body: jsonEncode({
            'text': text,
            if (conversationId.isNotEmpty) 'conversationId': conversationId,
          }),
        )
        .timeout(const Duration(seconds: 60));

    if (response.statusCode == 404) {
      throw AssistantV2NotAvailableException();
    }

    final data = jsonDecode(response.body) as Map<String, dynamic>;
    if (response.statusCode == 200 && data['success'] == true) {
      return AssistantV2Response.fromJson(data);
    } else if (response.statusCode == 400) {
      throw Exception(data['message'] ?? 'Invalid question.');
    } else {
      throw Exception(data['message'] ?? 'Assistant request failed.');
    }
  }

  /// Streaming Smart Assistant v2 endpoint (`POST /api/assistant/ask/stream`) via SSE.
  /// Falls back cleanly to `askAssistant2` if streaming is unavailable (e.g. 404 or JSON mock).
  static Future<AssistantV2Response> askAssistantStream(
    String text,
    String conversationId,
    String token, {
    void Function(String stage)? onStage,
    void Function(String delta)? onDelta,
    bool Function()? isCancelled,
  }) async {
    final uri = Uri.parse('${ApiConfig.baseUrl}/assistant/ask/stream');
    final request = http.Request('POST', uri)
      ..headers.addAll(_headers(token))
      ..body = jsonEncode({
        'text': text,
        if (conversationId.isNotEmpty) 'conversationId': conversationId,
      });

    final streamed = await client.send(request).timeout(const Duration(seconds: 65));
    if (streamed.statusCode == 404) {
      return askAssistant2(text, conversationId, token);
    }

    final contentType = (streamed.headers['content-type'] ?? '').toLowerCase();
    if (!contentType.contains('text/event-stream')) {
      final body = await streamed.stream.bytesToString();
      final data = jsonDecode(body) as Map<String, dynamic>;
      if (streamed.statusCode == 200 && data['success'] == true) {
        return AssistantV2Response.fromJson(data);
      }
      throw Exception(data['message'] ?? 'Assistant request failed.');
    }

    String currentEvent = 'message';
    final dataBuffer = StringBuffer();
    AssistantV2Response? finalResult;

    await for (final line in streamed.stream.transform(utf8.decoder).transform(const LineSplitter())) {
      if (isCancelled != null && isCancelled()) {
        throw Exception('Request cancelled.');
      }
      if (line.isEmpty) {
        final rawData = dataBuffer.toString().trim();
        dataBuffer.clear();
        if (rawData.isNotEmpty) {
          final parsed = jsonDecode(rawData) as Map<String, dynamic>;
          if (currentEvent == 'stage' && onStage != null) {
            onStage((parsed['stage'] ?? '').toString());
          } else if (currentEvent == 'delta' && onDelta != null) {
            onDelta((parsed['text'] ?? '').toString());
          } else if (currentEvent == 'final') {
            finalResult = AssistantV2Response.fromJson(parsed);
          } else if (currentEvent == 'error') {
            throw Exception((parsed['message'] ?? 'Streaming error.').toString());
          }
        }
        currentEvent = 'message';
      } else if (line.startsWith('event:')) {
        currentEvent = line.substring(6).trim();
      } else if (line.startsWith('data:')) {
        dataBuffer.writeln(line.substring(5).trim());
      }
    }

    if (finalResult != null) return finalResult;
    throw Exception('Assistant stream ended before final verified response.');
  }

  /// Fetch lightweight background processing & preview status for a document
  static Future<Map<String, dynamic>> fetchDocumentStatus(String id, String token) async {
    final uri = Uri.parse('${ApiConfig.baseUrl}/documents/$id/status');
    final response = await client
        .get(uri, headers: _headers(token))
        .timeout(ApiConfig.timeout);
    return jsonDecode(response.body) as Map<String, dynamic>;
  }
}

class AssistantV2NotAvailableException implements Exception {}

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

/// Structured item returned by Smart Assistant (`POST /api/assistant/ask`)
class AssistantItem {
  final String label;
  final String state; // found|expiring_soon|expired|needs_review|missing
  final Doc? document;
  final String snippet;
  final int page;

  const AssistantItem({
    required this.label,
    required this.state,
    this.document,
    this.snippet = '',
    this.page = 1,
  });

  factory AssistantItem.fromJson(Map<String, dynamic> json) {
    Doc? parsedDoc;
    if (json['document'] is Map<String, dynamic>) {
      final dm = json['document'] as Map<String, dynamic>;
      parsedDoc = Doc.fromJson({
        ...dm,
        '_id': dm['id'] ?? dm['_id'] ?? '',
      });
    }
    return AssistantItem(
      label: (json['label'] ?? '').toString(),
      state: (json['state'] ?? 'found').toString(),
      document: parsedDoc,
      snippet: (json['snippet'] ?? '').toString(),
      page: (json['page'] as num?)?.toInt() ?? 1,
    );
  }
}

class AssistantV2Source {
  final String docId;
  final String name;
  final int page;
  final String quote;
  final String openUrl;
  final String sourcePath;

  const AssistantV2Source({
    required this.docId,
    required this.name,
    this.page = 1,
    this.quote = '',
    this.openUrl = '',
    this.sourcePath = '',
  });

  factory AssistantV2Source.fromJson(Map<String, dynamic> json) {
    return AssistantV2Source(
      docId: (json['docId'] ?? json['id'] ?? '').toString(),
      name: (json['name'] ?? 'Document').toString(),
      page: (json['page'] as num?)?.toInt() ?? 1,
      quote: (json['quote'] ?? '').toString(),
      openUrl: (json['openUrl'] ?? '').toString(),
      sourcePath: (json['sourcePath'] ?? '').toString(),
    );
  }
}

class AssistantCompareTable {
  final List<String> headers;
  final List<List<String>> rows;

  const AssistantCompareTable({required this.headers, required this.rows});

  factory AssistantCompareTable.fromJson(Map<String, dynamic> json) {
    return AssistantCompareTable(
      headers: (json['headers'] as List<dynamic>? ?? []).map((e) => e.toString()).toList(),
      rows: (json['rows'] as List<dynamic>? ?? [])
          .map((r) => (r as List<dynamic>).map((c) => c.toString()).toList())
          .toList(),
    );
  }
}

class AssistantClarify {
  final String question;
  final List<String> options;

  const AssistantClarify({required this.question, required this.options});

  factory AssistantClarify.fromJson(Map<String, dynamic> json) {
    return AssistantClarify(
      question: (json['question'] ?? '').toString(),
      options: (json['options'] as List<dynamic>? ?? []).map((e) => e.toString()).toList(),
    );
  }
}

class AssistantV2Response {
  final String conversationId;
  final String type;
  final String language;
  final String message;
  final List<AssistantItem> items;
  final List<AssistantV2Source> sources;
  final AssistantCompareTable? table;
  final AssistantClarify? clarify;
  final String? uploadLabel;
  final List<String> followUps;
  final double confidence;
  final bool verified;

  const AssistantV2Response({
    required this.conversationId,
    required this.type,
    required this.language,
    required this.message,
    required this.items,
    required this.sources,
    this.table,
    this.clarify,
    this.uploadLabel,
    required this.followUps,
    required this.confidence,
    required this.verified,
  });

  factory AssistantV2Response.fromJson(Map<String, dynamic> json) {
    final clarifyMap = json['clarify'] as Map<String, dynamic>?;
    final clarifyObj = clarifyMap != null ? AssistantClarify.fromJson(clarifyMap) : null;
    final uploadMap = json['uploadSuggestion'] as Map<String, dynamic>?;

    return AssistantV2Response(
      conversationId: (json['conversationId'] ?? '').toString(),
      type: (json['type'] ?? 'answer').toString(),
      language: (json['language'] ?? 'en').toString(),
      message: (json['message'] ?? '').toString(),
      items: (json['items'] as List<dynamic>? ?? [])
          .map((i) => AssistantItem.fromJson(i as Map<String, dynamic>))
          .toList(),
      sources: (json['sources'] as List<dynamic>? ?? [])
          .map((s) => AssistantV2Source.fromJson(s as Map<String, dynamic>))
          .toList(),
      table: json['table'] is Map<String, dynamic>
          ? AssistantCompareTable.fromJson(json['table'] as Map<String, dynamic>)
          : null,
      clarify: (clarifyObj != null && (clarifyObj.question.isNotEmpty || clarifyObj.options.isNotEmpty))
          ? clarifyObj
          : null,
      uploadLabel: uploadMap != null ? (uploadMap['label'] ?? 'Upload Document').toString() : null,
      followUps: (json['followUps'] as List<dynamic>? ?? []).map((e) => e.toString()).toList(),
      confidence: (json['confidence'] as num?)?.toDouble() ?? 0.0,
      verified: json['verified'] != false,
    );
  }
}

