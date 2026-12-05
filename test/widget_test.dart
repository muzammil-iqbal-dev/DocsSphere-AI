import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:docsphere_ai/main.dart';
import 'package:docsphere_ai/services/auth_service.dart';

class MockTestClient extends http.BaseClient {
  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    final path = request.url.path;
    if (path.endsWith('/login')) {
      final body = await request.finalize().bytesToString();
      final isOwner = body.contains('demo.owner');
      final resp = jsonEncode({
        'success': true,
        'token': isOwner ? 'test-owner-token' : 'test-admin-token',
        'user': {
          'id': isOwner ? 'owner-1' : 'admin-1',
          'fullName': isOwner ? 'Avery Rahman' : 'System Administrator',
          'email': isOwner ? 'demo.owner@docsphere.ai' : 'admin@docsphere.ai',
          'role': isOwner ? 'Owner' : 'Admin',
        },
      });
      return http.StreamedResponse(
        Stream.value(utf8.encode(resp)),
        200,
        headers: {'content-type': 'application/json'},
      );
    }
    if (path.endsWith('/me')) {
      final isOwner = request.headers['authorization']?.contains('owner') ?? true;
      final resp = jsonEncode({
        'success': true,
        'user': {
          'id': isOwner ? 'owner-1' : 'admin-1',
          'fullName': isOwner ? 'Avery Rahman' : 'System Administrator',
          'email': isOwner ? 'demo.owner@docsphere.ai' : 'admin@docsphere.ai',
          'role': isOwner ? 'Owner' : 'Admin',
          'isSuspended': false,
        },
      });
      return http.StreamedResponse(
        Stream.value(utf8.encode(resp)),
        200,
        headers: {'content-type': 'application/json'},
      );
    }
    return http.StreamedResponse(
      Stream.value(utf8.encode('{"success": true}')),
      200,
      headers: {'content-type': 'application/json'},
    );
  }
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    AuthService.client = MockTestClient();
  });
  testWidgets(
      'Owner demo opens the private workspace and can unhide a document',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(1440, 960));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(const DocSphereApp());
    await tester.pumpAndSettle();
    await tester.tap(find.text('Open Owner demo'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Good '), findsOneWidget);

    await tester.tap(find.text('Hidden Documents'));
    await tester.pumpAndSettle();
    expect(find.text('Conference Notes'), findsOneWidget);
    await tester.tap(find.byTooltip('Unhide').first);
    await tester.pumpAndSettle();
    expect(find.text('Document Library'), findsWidgets);
    expect(find.text('Conference Notes'), findsOneWidget);
  });

  testWidgets('Admin has no route to private document content',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(1440, 960));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(const DocSphereApp());
    await tester.pumpAndSettle();
    final fields = find.byType(TextField);
    await tester.enterText(fields.at(0), 'admin@docsphere.ai');
    await tester.enterText(fields.at(1), 'Admin@DocSphere2026');
    await tester.tap(find.byType(FilledButton).first);
    await tester.pumpAndSettle();
    expect(find.text('Admin Overview'), findsWidgets);
    expect(find.text('Manage Accounts'), findsOneWidget);
    expect(find.text('Academic Transcript'), findsNothing);
    expect(find.text('Passport'), findsNothing);
    expect(find.text('Document Library'), findsNothing);
  });

  testWidgets('Permanent document deletion requires two confirmations',
      (tester) async {
    await tester.binding.setSurfaceSize(const Size(1440, 960));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(const DocSphereApp());
    await tester.pumpAndSettle();
    await tester.tap(find.text('Open Owner demo'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Deleted Documents'));
    await tester.pumpAndSettle();
    expect(find.text('Old Membership Card'), findsOneWidget);

    await tester.tap(find.byTooltip('Deleted document actions').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Delete permanently').last);
    await tester.pumpAndSettle();
    expect(find.textContaining('Confirmation 1 of 2'), findsOneWidget);
    await tester.tap(find.text('Continue'));
    await tester.pumpAndSettle();
    expect(find.text('Confirm permanent deletion'), findsOneWidget);
    await tester.tap(find.text('Delete permanently').last);
    await tester.pumpAndSettle();
    expect(find.text('Old Membership Card'), findsNothing);
  });
}
