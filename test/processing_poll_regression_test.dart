import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:docsphere_ai/models/models.dart';
import 'package:docsphere_ai/workspace/workspace_controller.dart';

Doc makeDoc(String status, {String body = ''}) =>
    Doc('File', 'Academic', 'PDF', status, DateTime(2026), id: '1', text: body);
UserSession makeSession() => UserSession(
    id: 'u',
    fullName: 'User',
    email: 'user@example.test',
    role: 'Owner',
    token: 'test-token');
WorkspaceController makeController(Doc d) {
  final c = WorkspaceController();
  c.docs = [d];
  c.currentSession = makeSession();
  c.processingPollInterval = const Duration(milliseconds: 10);
  return c;
}

void main() {
  testWidgets('poll updates status and preserves edits', (tester) async {
    final d = makeDoc('Uploaded', body: 'local');
    final c = makeController(d);
    c.selectedDoc = makeDoc('Processing');
    c.processingStatusFetcher =
        (id, token) async => makeDoc('Ready', body: 'server');
    c.startProcessingPoll();
    await tester.pump(const Duration(milliseconds: 10));
    await tester.pump();
    expect(d.status, 'Ready');
    expect(d.text, 'local');
    expect(c.selectedDoc!.status, 'Ready');
    expect(c.selectedDoc!.text, 'server');
    c.dispose();
  });
  testWidgets('poll retries after failure', (tester) async {
    final d = makeDoc('Processing');
    final c = makeController(d);
    int calls = 0;
    c.processingStatusFetcher = (id, token) async {
      calls++;
      if (calls == 1) throw StateError('offline');
      return makeDoc('Failed');
    };
    c.startProcessingPoll();
    await tester.pump(const Duration(milliseconds: 10));
    await tester.pump();
    expect(d.status, 'Processing');
    await tester.pump(const Duration(milliseconds: 10));
    await tester.pump();
    expect(d.status, 'Failed');
    expect(calls, 2);
    c.dispose();
  });
  testWidgets('ignores response after sign out', (tester) async {
    final d = makeDoc('Processing');
    final c = makeController(d);
    final pending = Completer<Doc>();
    c.processingStatusFetcher = (id, token) => pending.future;
    c.startProcessingPoll();
    await tester.pump(const Duration(milliseconds: 10));
    c.currentSession = null;
    pending.complete(makeDoc('Ready'));
    await tester.pump();
    expect(d.status, 'Processing');
    c.dispose();
  });
  testWidgets('poll replaces queued placeholder', (tester) async { final d = makeDoc('Uploaded')..summary = 'File received. Queued for background text extraction and semantic indexing...'; final c = makeController(d); c.processingStatusFetcher = (id, token) async => makeDoc('Ready')..summary = 'Final summary'; c.startProcessingPoll(); await tester.pump(const Duration(milliseconds: 10)); await tester.pump(); expect(d.summary, 'Final summary'); c.dispose(); });
}
