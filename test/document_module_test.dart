// Comprehensive Automated Test Suite for 02 Document Processing Module (Flutter Client)
// Tests UC04, UC05, UC06, UC07
import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:docsphere_ai/models/models.dart';
import 'package:docsphere_ai/services/document_service.dart';
import 'package:docsphere_ai/workspace/workspace_controller.dart';

class MockDocumentHttpClient extends http.BaseClient {
  int fetchDocsCount = 0;
  int correctTextCount = 0;
  int updateDetailsCount = 0;
  int updateFlagCount = 0;
  int deleteCount = 0;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    final path = request.url.path;
    final method = request.method;

    // GET /api/documents
    if (method == 'GET' && path == '/api/documents') {
      fetchDocsCount++;
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode({
          'success': true,
          'count': 1,
          'documents': [
            {
              '_id': 'doc-101',
              'name': 'University Transcript',
              'category': 'Academic',
              'type': 'University Transcript',
              'status': 'Ready',
              'createdAt': '2026-05-10T10:00:00.000Z',
              'text': 'Official University Academic Transcript GPA: 3.85',
              'summary': 'Extracted university transcript record.',
              'author': 'University of Engineering',
              'favorite': true,
              'pinned': false,
              'hidden': false,
              'deleted': false,
              'ocrConfidence': 95,
              'size': 102400,
              'originalName': 'transcript.pdf',
            }
          ]
        }))),
        200,
        headers: {'content-type': 'application/json'},
      );
    }

    // GET /api/documents/:id
    if (method == 'GET' && path.startsWith('/api/documents/')) {
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode({
          'success': true,
          'document': {
            '_id': 'doc-101',
            'name': 'University Transcript',
            'category': 'Academic',
            'type': 'University Transcript',
            'status': 'Ready',
            'createdAt': '2026-05-10T10:00:00.000Z',
            'text': 'Official University Academic Transcript',
            'author': 'University of Engineering',
          }
        }))),
        200,
        headers: {'content-type': 'application/json'},
      );
    }

    // PUT /api/documents/:id/text (UC07)
    if (method == 'PUT' && path.contains('/text')) {
      correctTextCount++;
      final bodyStr = await request.finalize().bytesToString();
      final body = jsonDecode(bodyStr);
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode({
          'success': true,
          'message': 'Extracted text corrected and document re-classified successfully.',
          'document': {
            '_id': 'doc-101',
            'name': 'Updated Tax Invoice',
            'category': 'Finance',
            'type': 'Tax Invoice',
            'status': 'Ready',
            'createdAt': '2026-05-10T10:00:00.000Z',
            'text': body['text'],
            'author': 'Billing Authority',
          }
        }))),
        200,
        headers: {'content-type': 'application/json'},
      );
    }

    // PUT /api/documents/:id/details
    if (method == 'PUT' && path.contains('/details')) {
      updateDetailsCount++;
      final bodyStr = await request.finalize().bytesToString();
      final body = jsonDecode(bodyStr);
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode({
          'success': true,
          'document': {
            '_id': 'doc-101',
            'name': body['name'] ?? 'Updated Name',
            'category': body['category'] ?? 'Finance',
            'type': body['type'] ?? 'Invoice',
            'author': body['author'] ?? 'Updated Author',
            'status': 'Ready',
            'createdAt': '2026-05-10T10:00:00.000Z',
            'text': 'Document text',
          }
        }))),
        200,
        headers: {'content-type': 'application/json'},
      );
    }

    // PATCH /api/documents/:id/flag
    if (method == 'PATCH' && path.contains('/flag')) {
      updateFlagCount++;
      final bodyStr = await request.finalize().bytesToString();
      final body = jsonDecode(bodyStr);
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode({
          'success': true,
          'document': {
            '_id': 'doc-101',
            'name': 'University Transcript',
            'category': 'Academic',
            'type': 'University Transcript',
            'status': 'Ready',
            'createdAt': '2026-05-10T10:00:00.000Z',
            'favorite': body['favorite'] ?? false,
            'pinned': body['pinned'] ?? false,
            'hidden': body['hidden'] ?? false,
            'deleted': body['deleted'] ?? false,
          }
        }))),
        200,
        headers: {'content-type': 'application/json'},
      );
    }

    // DELETE /api/documents/:id
    if (method == 'DELETE' && path.startsWith('/api/documents/')) {
      deleteCount++;
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode({
          'success': true,
          'message': 'Document permanently deleted.',
        }))),
        200,
        headers: {'content-type': 'application/json'},
      );
    }

    return http.StreamedResponse(
      Stream.value(utf8.encode(jsonEncode({'message': 'Not found'}))),
      404,
      headers: {'content-type': 'application/json'},
    );
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late MockDocumentHttpClient mockClient;

  setUp(() {
    mockClient = MockDocumentHttpClient();
    DocumentService.client = mockClient;
  });

  group('1. Doc Model Serialization & Deserialization', () {
    test('Doc.fromJson properly deserializes backend Document with all fields', () {
      final json = {
        '_id': 'mongo-id-12345',
        'name': 'Passport Bio Page',
        'category': 'Identity',
        'type': 'Passport / Identity Document',
        'status': 'Ready',
        'createdAt': '2026-01-15T08:30:00.000Z',
        'expiry': '2030-01-15T00:00:00.000Z',
        'text': 'REPUBLIC OF UTOPIA PASSPORT',
        'summary': 'Extracted passport bio page.',
        'author': 'Immigration Department',
        'favorite': true,
        'pinned': true,
        'hidden': false,
        'deleted': false,
        'ocrConfidence': 98.5,
        'size': 450000,
        'originalName': 'passport_scan.jpg',
      };

      final doc = Doc.fromJson(json);

      expect(doc.id, 'mongo-id-12345');
      expect(doc.name, 'Passport Bio Page');
      expect(doc.category, 'Identity');
      expect(doc.type, 'Passport / Identity Document');
      expect(doc.status, 'Ready');
      expect(doc.added.year, 2026);
      expect(doc.expiry?.year, 2030);
      expect(doc.text, 'REPUBLIC OF UTOPIA PASSPORT');
      expect(doc.summary, 'Extracted passport bio page.');
      expect(doc.author, 'Immigration Department');
      expect(doc.favorite, isTrue);
      expect(doc.pinned, isTrue);
      expect(doc.hidden, isFalse);
      expect(doc.deleted, isFalse);
      expect(doc.ocrConfidence, 98.5);
      expect(doc.size, 450000);
      expect(doc.originalName, 'passport_scan.jpg');
    });

    test('Doc.toJson produces valid map matching fields', () {
      final doc = Doc(
        'Invoice 101',
        'Finance',
        'Tax Invoice',
        'Ready',
        DateTime(2026, 3, 1),
        id: 'doc-999',
        favorite: true,
      );

      final map = doc.toJson();
      expect(map['id'], 'doc-999');
      expect(map['name'], 'Invoice 101');
      expect(map['category'], 'Finance');
      expect(map['favorite'], isTrue);
    });
  });

  group('2. DocumentService API Operations', () {
    test('fetchDocuments retrieves and parses document list', () async {
      final docs = await DocumentService.fetchDocuments('valid-token');

      expect(mockClient.fetchDocsCount, 1);
      expect(docs.length, 1);
      expect(docs.first.id, 'doc-101');
      expect(docs.first.name, 'University Transcript');
      expect(docs.first.category, 'Academic');
    });

    test('fetchDocument retrieves single document details', () async {
      final doc = await DocumentService.fetchDocument('doc-101', 'valid-token');

      expect(doc.id, 'doc-101');
      expect(doc.author, 'University of Engineering');
    });

    test('correctText (UC07) sends PUT and returns re-classified document', () async {
      final updated = await DocumentService.correctText(
        'doc-101',
        'ACME Utility Tax Invoice Total: \$100.00',
        'valid-token',
      );

      expect(mockClient.correctTextCount, 1);
      expect(updated.category, 'Finance');
      expect(updated.type, 'Tax Invoice');
      expect(updated.name, 'Updated Tax Invoice');
    });

    test('updateDetails sends PUT and updates metadata', () async {
      final updated = await DocumentService.updateDetails(
        'doc-101',
        name: 'New Custom Name',
        category: 'Finance',
        token: 'valid-token',
      );

      expect(mockClient.updateDetailsCount, 1);
      expect(updated.name, 'New Custom Name');
    });

    test('updateFlag sends PATCH and updates flags', () async {
      final updated = await DocumentService.updateFlag(
        'doc-101',
        favorite: true,
        pinned: true,
        token: 'valid-token',
      );

      expect(mockClient.updateFlagCount, 1);
      expect(updated.favorite, isTrue);
      expect(updated.pinned, isTrue);
    });

    test('deletePermanently sends DELETE and confirms erasure', () async {
      final success = await DocumentService.deletePermanently('doc-101', 'valid-token');

      expect(mockClient.deleteCount, 1);
      expect(success, isTrue);
    });
  });

  group('3. WorkspaceController Integration & Backend Sync', () {
    test('loadDocuments fetches from backend and updates controller docs', () async {
      final controller = WorkspaceController();
      controller.currentSession = UserSession(
        id: 'owner-id',
        fullName: 'Test Owner',
        email: 'owner@example.test',
        role: 'Owner',
        token: 'owner-token',
      );

      await controller.loadDocuments();

      expect(mockClient.fetchDocsCount, 1);
      expect(controller.docs.length, 1);
      expect(controller.docs.first.name, 'University Transcript');
    });

    test('saveDocText (UC07) updates document and triggers backend sync', () async {
      final controller = WorkspaceController();
      controller.currentSession = UserSession(
        id: 'owner-id',
        fullName: 'Test Owner',
        email: 'owner@example.test',
        role: 'Owner',
        token: 'owner-token',
      );
      final testDoc = Doc(
        'Old Name',
        'Academic',
        'Transcript',
        'Needs Review',
        DateTime.now(),
        id: 'doc-101',
      );
      controller.docs = [testDoc];

      await controller.saveDocText(testDoc, 'ACME Utility Tax Invoice Total: \$100.00');

      expect(mockClient.correctTextCount, 1);
      expect(testDoc.category, 'Finance');
      expect(testDoc.status, 'Ready');
    });

    test('saveDocDetails updates document and syncs to backend', () async {
      final controller = WorkspaceController();
      controller.currentSession = UserSession(
        id: 'owner-id',
        fullName: 'Test Owner',
        email: 'owner@example.test',
        role: 'Owner',
        token: 'owner-token',
      );
      final testDoc = Doc('Old', 'Other', 'File', 'Ready', DateTime.now(), id: 'doc-101');
      controller.docs = [testDoc];

      await controller.saveDocDetails(
        testDoc,
        name: 'New Custom Name',
        category: 'Finance',
        type: 'Invoice',
        author: 'Updated Author',
      );

      expect(mockClient.updateDetailsCount, 1);
      expect(testDoc.name, 'New Custom Name');
    });

    test('toggleFavorite and togglePin sync flag updates to backend', () async {
      final controller = WorkspaceController();
      controller.currentSession = UserSession(
        id: 'owner-id',
        fullName: 'Test Owner',
        email: 'owner@example.test',
        role: 'Owner',
        token: 'owner-token',
      );
      final testDoc = Doc('Doc 1', 'Other', 'File', 'Ready', DateTime.now(), id: 'doc-101');
      controller.docs = [testDoc];

      await controller.toggleFavorite(testDoc);
      expect(testDoc.favorite, isTrue);

      await controller.togglePin(testDoc);
      expect(testDoc.pinned, isTrue);

      expect(mockClient.updateFlagCount, 2);
    });

    test('hide and unhide update hidden state and sync to backend', () async {
      final controller = WorkspaceController();
      controller.currentSession = UserSession(
        id: 'owner-id',
        fullName: 'Test Owner',
        email: 'owner@example.test',
        role: 'Owner',
        token: 'owner-token',
      );
      final testDoc = Doc('Doc 1', 'Other', 'File', 'Ready', DateTime.now(), id: 'doc-101');
      controller.docs = [testDoc];

      await controller.hide(testDoc);
      expect(testDoc.hidden, isTrue);

      await controller.unhide(testDoc);
      expect(testDoc.hidden, isFalse);

      expect(mockClient.updateFlagCount, 2);
    });

    test('delete and restore update deleted state and sync to backend', () async {
      final controller = WorkspaceController();
      controller.currentSession = UserSession(
        id: 'owner-id',
        fullName: 'Test Owner',
        email: 'owner@example.test',
        role: 'Owner',
        token: 'owner-token',
      );
      final testDoc = Doc('Doc 1', 'Other', 'File', 'Ready', DateTime.now(), id: 'doc-101');
      controller.docs = [testDoc];

      await controller.delete(testDoc);
      expect(testDoc.deleted, isTrue);

      await controller.restore(testDoc);
      expect(testDoc.deleted, isFalse);

      expect(mockClient.updateFlagCount, 2);
    });

    test('permanentlyRemove deletes document from memory and backend', () async {
      final controller = WorkspaceController();
      controller.currentSession = UserSession(
        id: 'owner-id',
        fullName: 'Test Owner',
        email: 'owner@example.test',
        role: 'Owner',
        token: 'owner-token',
      );
      final testDoc = Doc('Doc 1', 'Other', 'File', 'Ready', DateTime.now(), id: 'doc-101');
      controller.docs = [testDoc];

      await controller.permanentlyRemove(testDoc);

      expect(mockClient.deleteCount, 1);
      expect(controller.docs.contains(testDoc), isFalse);
    });
  });
}

