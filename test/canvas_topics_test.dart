import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:docsphere_ai/models/models.dart';
import 'package:docsphere_ai/screens/canvas/canvas_screen.dart';
import 'package:docsphere_ai/workspace/workspace_controller.dart';
import 'package:docsphere_ai/services/document_service.dart';

void main() {
  testWidgets(
      'canvas uses server memberships, opens the right file and updates on deletion',
      (tester) async {
    tester.view.physicalSize = const Size(1400, 950);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final c = WorkspaceController()
      ..currentSession = const UserSession(
          id: 'x',
          fullName: 'Student',
          email: '',
          role: 'Owner',
          token: 'test');
    final original = DocumentService.client;
    addTearDown(() {
      DocumentService.client = original;
    });
    Doc make(String id) => Doc.fromJson(
        {'id': id, 'name': id, 'originalName': '$id.pdf', 'text': 'real text'});
    c.docs = [make('one'), make('two'), make('unrelated')];
    var requests = 0;
    final headers = <String?>[];
    DocumentService.client = MockClient((r) async {
      requests++;
      headers.add(r.headers['Authorization']);
      return http.Response(
          jsonEncode({
            'nodes': [
              {'id': 'topic', 'kind': 'topic', 'label': 'Motion'},
              for (final id in ['one', 'two']) {'id': id, 'kind': 'doc'}
            ],
            'edges': [
              for (final id in ['one', 'two'])
                {
                  'a': 'topic',
                  'b': id,
                  'score': .6,
                  'reason': 'Same Topic',
                  'evidence': ['motion']
                }
            ],
            'positions': {},
            'details': {}
          }),
          200);
    });
    await tester.pumpWidget(
        MaterialApp(home: Scaffold(body: CanvasScreen(controller: c))));
    await tester.pumpAndSettle();
    expect(find.text('Motion'), findsOneWidget);
    expect(find.text('unrelated.pdf'), findsNothing);
    expect(find.text('unrelated'), findsOneWidget);
    expect(find.text('Related documents (2)'), findsOneWidget);
    await tester.tap(find.text('one.pdf'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Open Document'));
    await tester.pumpAndSettle();
    expect(c.selectedDoc?.id, 'one');
    c.docs.first.deleted = true;
    c.notify();
    await tester.pumpAndSettle();
    expect(find.text('one.pdf'), findsNothing);
    expect(find.text('Motion'), findsNothing);
    expect(find.byType(InteractiveViewer), findsNothing);
    expect(find.text('No related documents (2)'), findsOneWidget,
        reason: tester
            .widgetList<Text>(find.byType(Text))
            .map((t) => t.data)
            .join('|'));
    expect(requests, greaterThan(1));
    expect(headers, everyElement('Bearer test'));
    await tester.pumpWidget(const SizedBox());
    c.dispose();
  });

  testWidgets(
      'failed files have a retry action and a successful retry reloads the library',
      (tester) async {
    final c = WorkspaceController()
      ..currentSession = const UserSession(
          id: 'x',
          fullName: 'Student',
          email: '',
          role: 'Owner',
          token: 'test');
    final original = DocumentService.client;
    addTearDown(() {
      DocumentService.client = original;
    });
    c.docs = [
      Doc.fromJson({
        'id': 'failed',
        'name': 'lesson',
        'status': 'Failed',
        'processingError': 'OCR failed'
      })
    ];
    var retried = false;
    DocumentService.client = MockClient((r) async {
      if (r.url.path.endsWith('/reprocess')) {
        expect(r.method, 'POST');
        retried = true;
        return http.Response('{}', 200);
      }
      if (r.url.path.endsWith('/documents'))
        return http.Response(
            jsonEncode({
              'success': true,
              'documents': [
                {'id': 'failed', 'name': 'lesson', 'status': 'Ready'}
              ]
            }),
            200);
      return http.Response(
          '{"nodes":[],"edges":[],"positions":{},"details":{}}', 200);
    });
    await tester.pumpWidget(
        MaterialApp(home: Scaffold(body: CanvasScreen(controller: c))));
    await tester.pumpAndSettle();
    expect(find.text('OCR failed'), findsOneWidget);
    expect(find.text('Upload your first document'), findsNothing);
    await tester.tap(find.text('Retry Processing'));
    await tester.pumpAndSettle();
    expect(retried, isTrue);
    expect(c.docs.single.status, 'Ready');
    expect(find.text('Retry Processing'), findsNothing);
    await tester.pumpWidget(const SizedBox());
    c.dispose();
  });
}
