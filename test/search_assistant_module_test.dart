// Comprehensive Automated Test Suite for Module 03: Smart Search & AI Assistant (Flutter Client)
// Tests UC08, UC12, UC13
import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:docsphere_ai/models/models.dart';
import 'package:docsphere_ai/services/document_service.dart';
import 'package:docsphere_ai/workspace/workspace_controller.dart';

class MockSearchHttpClient extends http.BaseClient {
  int searchCount = 0;
  int askCount = 0;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    final path = request.url.path;
    final method = request.method;

    // POST /api/search
    if (method == 'POST' && path == '/api/search') {
      searchCount++;
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode({
          'success': true,
          'count': 1,
          'query': 'studies and gpa',
          'results': [
            {
              'document': {
                '_id': 'doc-trans-1',
                'name': 'Degree Academic Transcript',
                'category': 'Academic',
                'type': 'University Transcript',
                'status': 'Ready',
                'createdAt': '2026-05-10T10:00:00.000Z',
                'text': 'Official University Transcript GPA 3.89 Data Science',
                'summary': 'Data science transcript with GPA 3.89',
                'author': 'Northbridge University',
                'favorite': false,
                'pinned': false,
                'hidden': false,
                'deleted': false,
                'ocrConfidence': 98,
                'size': 2048,
                'originalName': 'transcript.pdf',
              },
              'score': 15.2,
              'matchingSnippet': 'Official University Transcript GPA 3.89 Data Science',
            }
          ]
        }))),
        200,
        headers: {'content-type': 'application/json'},
      );
    }

    // POST /api/search/ask
    if (method == 'POST' && path == '/api/search/ask') {
      askCount++;
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode({
          'success': true,
          'question': 'When does my passport expire?',
          'answer': 'According to your Official Passport record, it is valid until April 18, 2029 (878 days remaining).',
          'sourceDocument': {
            '_id': 'doc-pass-1',
            'name': 'Official Passport',
            'category': 'Identity',
            'type': 'Passport',
            'status': 'Ready',
            'createdAt': '2026-05-10T10:00:00.000Z',
            'expiry': '2029-04-18T00:00:00.000Z',
            'text': 'International Passport valid until April 18, 2029',
            'summary': 'Identity passport expiring in April 2029',
            'author': 'Ministry of Interior',
            'favorite': true,
            'pinned': true,
            'hidden': false,
            'deleted': false,
            'ocrConfidence': 99,
            'size': 4096,
            'originalName': 'passport.pdf',
          },
          'sources': [
            {
              'id': 'doc-pass-1',
              'name': 'Official Passport',
              'category': 'Identity',
            }
          ],
          'confidence': 95,
        }))),
        200,
        headers: {'content-type': 'application/json'},
      );
    }

    return http.StreamedResponse(
      Stream.value(utf8.encode(jsonEncode({'success': false, 'message': 'Not Found'}))),
      404,
      headers: {'content-type': 'application/json'},
    );
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late MockSearchHttpClient mockClient;

  setUp(() {
    mockClient = MockSearchHttpClient();
    DocumentService.client = mockClient;
  });

  group('Module 03: DocumentService Search & Assistant Client Methods', () {
    test('searchDocuments (UC12) properly calls backend and parses SearchResult list', () async {
      final response = await DocumentService.searchDocuments('studies and gpa', 'fake-jwt-token');

      expect(response.count, 1);
      expect(response.results.length, 1);

      final top = response.results.first;
      expect(top.document.name, 'Degree Academic Transcript');
      expect(top.score, 15.2);
      expect(top.matchingSnippet, contains('GPA 3.89'));
      expect(mockClient.searchCount, 1);
    });

    test('askAssistant (UC13) sends question and returns AssistantResponse with citations', () async {
      final response = await DocumentService.askAssistant('When does my passport expire?', 'fake-jwt-token');

      expect(response.answer, contains('Official Passport'));
      expect(response.answer, contains('2029'));
      expect(response.sourceDocument, isNotNull);
      expect(response.sourceDocument!.name, 'Official Passport');
      expect(response.sources.length, 1);
      expect(response.sources.first.name, 'Official Passport');
      expect(response.confidence, 95);
      expect(mockClient.askCount, 1);
    });
  });

  group('Module 03: WorkspaceController Search & Assistant State Management', () {
    test('smartSearch executes semantic query and updates searchResults & loading flags', () async {
      final controller = WorkspaceController();
      controller.applySession(UserSession(
        id: 'owner-1',
        fullName: 'Test Owner',
        email: 'owner@example.com',
        role: 'Owner',
        token: 'valid-jwt-token',
      ));
      controller.docs = [
        Doc(
          'Official Passport',
          'Identity',
          'Passport',
          'Ready',
          DateTime.now(),
          id: 'doc-pass-1',
        ),
      ];

      expect(controller.searchLoading, false);
      expect(controller.searchResults.isEmpty, true);

      final future = controller.smartSearch('studies and gpa');
      await future;

      expect(controller.searchLoading, false);
      expect(controller.searchResults.length, 1);
      expect(controller.searchResults.first.document.name, 'Degree Academic Transcript');
      expect(controller.searchError, isNull);
    });

    test('askAssistant adds user turn, calls backend RAG, and appends response with citation', () async {
      final controller = WorkspaceController();
      controller.applySession(UserSession(
        id: 'owner-1',
        fullName: 'Test Owner',
        email: 'owner@example.com',
        role: 'Owner',
        token: 'valid-jwt-token',
      ));
      controller.docs = [
        Doc(
          'Official Passport',
          'Identity',
          'Passport',
          'Ready',
          DateTime.now(),
          id: 'doc-pass-1',
        ),
      ];

      final initialTurnCount = controller.chat.length;

      final future = controller.askAssistant('When does my passport expire?');
      await future;

      expect(controller.assistantLoading, false);
      expect(controller.chat.length, initialTurnCount + 2);

      final userTurn = controller.chat[initialTurnCount];
      expect(userTurn.user, true);
      expect(userTurn.text, 'When does my passport expire?');

      final aiTurn = controller.chat[initialTurnCount + 1];
      expect(aiTurn.user, false);
      expect(aiTurn.text, contains('Official Passport'));
      expect(aiTurn.source, isNotNull);
      expect(aiTurn.source!.name, 'Official Passport');
    });

    test('askAssistant2 parses multi-intent response with items, sources, followUps, and conversationId', () async {
      final v2Client = _MockAssistantV2HttpClient();
      DocumentService.client = v2Client;

      final resp = await DocumentService.askAssistant2('mujhe visa apply karna hai', '', 'jwt');
      expect(resp.type, 'task');
      expect(resp.conversationId, 'conv-v2-1');
      expect(resp.items.length, 2);
      expect(resp.items[0].state, 'found');
      expect(resp.items[1].state, 'missing');
      expect(resp.uploadLabel, 'Upload Missing Documents');
      expect(resp.followUps.length, 2);
    });
  });
}

class _MockAssistantV2HttpClient extends http.BaseClient {
  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    if (request.method == 'POST' && request.url.path == '/api/assistant/ask') {
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode({
          'success': true,
          'conversationId': 'conv-v2-1',
          'type': 'task',
          'language': 'roman_ur',
          'message': 'Checked 2 items.',
          'items': [
            {
              'label': 'Valid passport',
              'state': 'found',
              'document': {'id': 'doc-p1', 'name': 'Official Passport', 'category': 'Identity', 'type': 'Passport'},
              'snippet': 'Valid until 2029',
              'page': 1,
            },
            {
              'label': 'Bank statement',
              'state': 'missing',
              'document': null,
              'snippet': 'Not found',
              'page': 1,
            },
          ],
          'sources': [
            {'docId': 'doc-p1', 'name': 'Official Passport', 'page': 1, 'quote': 'Valid until 2029'},
          ],
          'table': null,
          'suggestedGoal': {'title': 'Visa application', 'checklist': []},
          'clarify': {'question': '', 'options': []},
          'uploadSuggestion': {'label': 'Upload Missing Documents'},
          'followUps': ['When does my passport expire?', 'Show my Academic documents'],
          'confidence': 0.9,
          'verified': true,
        }))),
        200,
        headers: {'content-type': 'application/json'},
      );
    }
    return http.StreamedResponse(Stream.value(utf8.encode('{}')), 404);
  }
}
