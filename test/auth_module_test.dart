import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:docsphere_ai/models/user_session.dart';
import 'package:docsphere_ai/services/auth_service.dart';
import 'package:docsphere_ai/services/auth_storage.dart';
import 'package:docsphere_ai/workspace/workspace_controller.dart';

class MockAccountClient extends http.BaseClient {
  int logoutCalls = 0;
  bool returnSuspendedOnMe = false;
  bool return401OnMe = false;

  String createTestJwt({required String role, required int expSecondsFromNow}) {
    final header = base64Url.encode(utf8.encode(jsonEncode({'alg': 'HS256', 'typ': 'JWT'})));
    final exp = (DateTime.now().millisecondsSinceEpoch ~/ 1000) + expSecondsFromNow;
    final payload = base64Url.encode(utf8.encode(jsonEncode({
      'id': 'test-user-id',
      'email': 'user@example.test',
      'role': role,
      'tv': 0,
      'exp': exp,
    })));
    return '$header.$payload.signature_mock';
  }

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    final path = request.url.path;

    if (path.endsWith('/register')) {
      final bodyStr = await request.finalize().bytesToString();
      final body = jsonDecode(bodyStr) as Map<String, dynamic>;
      if (body['email'] == 'duplicate@example.test') {
        return http.StreamedResponse(
          Stream.value(utf8.encode(jsonEncode({
            'success': false,
            'alreadyRegistered': true,
            'message': 'This email is already registered.',
          }))),
          409,
          headers: {'content-type': 'application/json'},
        );
      }
      final token = createTestJwt(role: 'Owner', expSecondsFromNow: 3600);
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode({
          'success': true,
          'token': token,
          'user': {
            'id': 'reg-id-123',
            'fullName': body['fullName'],
            'email': body['email'],
            'role': 'Owner',
          },
        }))),
        201,
        headers: {'content-type': 'application/json'},
      );
    }

    if (path.endsWith('/login')) {
      final bodyStr = await request.finalize().bytesToString();
      final body = jsonDecode(bodyStr) as Map<String, dynamic>;
      if (body['password'] == 'WrongPass123') {
        return http.StreamedResponse(
          Stream.value(utf8.encode(jsonEncode({
            'success': false,
            'message': 'Incorrect email or password.',
          }))),
          401,
          headers: {'content-type': 'application/json'},
        );
      }
      if (body['email'] == 'suspended@example.test') {
        return http.StreamedResponse(
          Stream.value(utf8.encode(jsonEncode({
            'success': false,
            'isSuspended': true,
            'message': 'Your account has been suspended.',
          }))),
          403,
          headers: {'content-type': 'application/json'},
        );
      }
      final isAdmin = body['email'] == 'admin@docsphere.ai';
      final role = isAdmin ? 'Admin' : 'Owner';
      final token = createTestJwt(role: role, expSecondsFromNow: 3600);
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode({
          'success': true,
          'token': token,
          'user': {
            'id': isAdmin ? 'admin-id' : 'owner-id',
            'fullName': isAdmin ? 'System Administrator' : 'Document Owner',
            'email': body['email'],
            'role': role,
          },
        }))),
        200,
        headers: {'content-type': 'application/json'},
      );
    }

    if (path.endsWith('/logout')) {
      logoutCalls++;
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode({'success': true, 'message': 'Logged out successfully.'}))),
        200,
        headers: {'content-type': 'application/json'},
      );
    }

    if (path.endsWith('/me')) {
      if (return401OnMe) {
        return http.StreamedResponse(
          Stream.value(utf8.encode(jsonEncode({'success': false, 'message': 'Session ended.'}))),
          401,
          headers: {'content-type': 'application/json'},
        );
      }
      if (returnSuspendedOnMe) {
        return http.StreamedResponse(
          Stream.value(utf8.encode(jsonEncode({
            'success': false,
            'isSuspended': true,
            'message': 'Your account has been suspended by an administrator.',
          }))),
          403,
          headers: {'content-type': 'application/json'},
        );
      }
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode({
          'success': true,
          'user': {
            'id': 'verified-user-id',
            'fullName': 'Verified User',
            'email': 'verified@example.test',
            'role': 'Owner',
            'isSuspended': false,
          },
        }))),
        200,
        headers: {'content-type': 'application/json'},
      );
    }

    return http.StreamedResponse(
      Stream.value(utf8.encode(jsonEncode({'success': true}))),
      200,
      headers: {'content-type': 'application/json'},
    );
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late MockAccountClient mockClient;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    mockClient = MockAccountClient();
    AuthService.client = mockClient;
  });

  group('01 Account Module - AuthStorage & Token Expiration', () {
    test('Persists and retrieves user session securely without plaintext exposure', () async {
      final session = UserSession(
        id: 'u-1',
        fullName: 'Test Owner',
        email: 'test@example.test',
        role: 'Owner',
        token: mockClient.createTestJwt(role: 'Owner', expSecondsFromNow: 3600),
      );

      await AuthStorage.saveSession(session);
      final restored = await AuthStorage.getSavedSession();

      expect(restored, isNotNull);
      expect(restored!.id, 'u-1');
      expect(restored.email, 'test@example.test');
      expect(restored.token, session.token);

      final prefs = await SharedPreferences.getInstance();
      // Ensure the raw token string is not sitting as plaintext in preferences
      expect(prefs.getString('docsphere_secure_token'), isNot(session.token));
    });

    test('Correctly identifies and discards expired tokens', () async {
      final expiredToken = mockClient.createTestJwt(role: 'Owner', expSecondsFromNow: -10);
      expect(AuthStorage.isTokenExpired(expiredToken), isTrue);

      final validToken = mockClient.createTestJwt(role: 'Owner', expSecondsFromNow: 3600);
      expect(AuthStorage.isTokenExpired(validToken), isFalse);

      final session = UserSession(
        id: 'exp-user',
        fullName: 'Expired User',
        email: 'exp@example.test',
        role: 'Owner',
        token: expiredToken,
      );
      await AuthStorage.saveSession(session);

      // getSavedSession should automatically discard expired tokens
      final restored = await AuthStorage.getSavedSession();
      expect(restored, isNull);
    });

    test('Clear removes all stored credentials', () async {
      final session = UserSession(
        id: 'u-clear',
        fullName: 'Clear Me',
        email: 'clear@example.test',
        role: 'Owner',
        token: mockClient.createTestJwt(role: 'Owner', expSecondsFromNow: 3600),
      );
      await AuthStorage.saveSession(session);
      expect(await AuthStorage.getSavedSession(), isNotNull);

      await AuthStorage.clear();
      expect(await AuthStorage.getSavedSession(), isNull);
    });
  });

  group('01 Account Module - AuthService UC01, UC02, UC03 Flows', () {
    test('UC01 Register saves session and returns Owner role', () async {
      final res = await AuthService.register(
        fullName: 'Alice Walker',
        email: 'alice@example.test',
        password: 'Password123',
        confirmPassword: 'Password123',
      );

      expect(res.success, isTrue);
      expect(res.session, isNotNull);
      expect(res.session!.role, 'Owner');
      expect(res.session!.email, 'alice@example.test');

      // Verify token was stored
      final stored = await AuthStorage.getSavedSession();
      expect(stored?.token, res.session!.token);
    });

    test('UC01 Register handles duplicate email rejection', () async {
      final res = await AuthService.register(
        fullName: 'Duplicate',
        email: 'duplicate@example.test',
        password: 'Password123',
        confirmPassword: 'Password123',
      );

      expect(res.success, isFalse);
      expect(res.isAlreadyRegistered, isTrue);
    });

    test('UC02 Login authenticates credentials and stores session', () async {
      final res = await AuthService.login(
        email: 'user@example.test',
        password: 'CorrectPass123',
      );

      expect(res.success, isTrue);
      expect(res.session, isNotNull);
      expect(res.session!.isOwner, isTrue);
      expect(await AuthStorage.getSavedSession(), isNotNull);
    });

    test('UC02 Login rejects invalid credentials without storing session', () async {
      final res = await AuthService.login(
        email: 'user@example.test',
        password: 'WrongPass123',
      );

      expect(res.success, isFalse);
      expect(res.session, isNull);
      expect(await AuthStorage.getSavedSession(), isNull);
    });

    test('UC02 Login rejects suspended account with isSuspended flag', () async {
      final res = await AuthService.login(
        email: 'suspended@example.test',
        password: 'Password123',
      );

      expect(res.success, isFalse);
      expect(res.isSuspended, isTrue);
    });

    test('UC03 Logout calls server revocation endpoint and clears local session', () async {
      // First log in
      final loginRes = await AuthService.login(
        email: 'user@example.test',
        password: 'Password123',
      );
      expect(loginRes.success, isTrue);
      expect(await AuthStorage.getSavedSession(), isNotNull);

      // Perform logout
      await AuthService.logout();
      expect(mockClient.logoutCalls, 1);
      expect(await AuthStorage.getSavedSession(), isNull);
    });

    test('Session restoration: Valid token restores session via /api/auth/me', () async {
      final token = mockClient.createTestJwt(role: 'Owner', expSecondsFromNow: 3600);
      final session = UserSession(
        id: 'pre-saved-id',
        fullName: 'Pre Saved',
        email: 'presaved@example.test',
        role: 'Owner',
        token: token,
      );
      await AuthStorage.saveSession(session);

      final restoreRes = await AuthService.restore();
      expect(restoreRes.success, isTrue);
      expect(restoreRes.session?.fullName, 'Verified User');
    });

    test('Session restoration: Revoked token (401) clears storage and fails', () async {
      final token = mockClient.createTestJwt(role: 'Owner', expSecondsFromNow: 3600);
      final session = UserSession(
        id: 'revoked-id',
        fullName: 'Revoked User',
        email: 'revoked@example.test',
        role: 'Owner',
        token: token,
      );
      await AuthStorage.saveSession(session);
      mockClient.return401OnMe = true;

      final restoreRes = await AuthService.restore();
      expect(restoreRes.success, isFalse);
      expect(await AuthStorage.getSavedSession(), isNull);
    });
  });

  group('01 Account Module - WorkspaceController Isolation & Role Routing', () {
    test('Newly registered owner lands on an empty Document Library (UC01 post-condition)', () {
      final controller = WorkspaceController();
      final newOwnerSession = UserSession(
        id: 'owner-fresh',
        fullName: 'Fresh Owner',
        email: 'fresh.owner@example.test',
        role: 'Owner',
        token: 'token',
      );

      controller.applySession(newOwnerSession);

      expect(controller.signedIn, isTrue);
      expect(controller.admin, isFalse);
      expect(controller.docs, isEmpty, reason: 'UC01 requires an empty library for new registered users');
      expect(controller.goals, isEmpty);
      expect(controller.page, 'Home');
    });

    test('Pre-seeded demo owner receives demonstration library', () {
      final controller = WorkspaceController();
      final demoSession = UserSession(
        id: 'demo-owner',
        fullName: 'Avery Rahman',
        email: 'demo.owner@docsphere.ai',
        role: 'Owner',
        token: 'token',
      );

      controller.applySession(demoSession);

      expect(controller.signedIn, isTrue);
      expect(controller.admin, isFalse);
      expect(controller.docs.isNotEmpty, isTrue, reason: 'Demo owner receives demo dataset for prototype workflows');
    });

    test('Admin session has strictly NO personal document content', () {
      final controller = WorkspaceController();
      final adminSession = UserSession(
        id: 'admin-id',
        fullName: 'System Administrator',
        email: 'admin@docsphere.ai',
        role: 'Admin',
        token: 'token',
      );

      controller.applySession(adminSession);

      expect(controller.signedIn, isTrue);
      expect(controller.admin, isTrue);
      expect(controller.docs, isEmpty, reason: 'Admin must never see or hold personal documents');
      expect(controller.goals, isEmpty);
      expect(controller.page, 'Admin Overview');
    });

    test('Role routing guard: Owner cannot navigate to Admin-only screens', () {
      final controller = WorkspaceController();
      final ownerSession = UserSession(
        id: 'owner-id',
        fullName: 'Regular Owner',
        email: 'owner@example.test',
        role: 'Owner',
        token: 'token',
      );
      controller.applySession(ownerSession);

      bool errorCalled = false;
      controller.go('Manage Accounts', onError: () => errorCalled = true);
      expect(controller.page, 'Home', reason: 'Owner navigation to Manage Accounts must be rejected');
      expect(errorCalled, isTrue);

      errorCalled = false;
      controller.go('Admin Overview', onError: () => errorCalled = true);
      expect(controller.page, 'Home', reason: 'Owner navigation to Admin Overview must be rejected');
      expect(errorCalled, isTrue);
    });

    test('Logout clears all user data and resets controller state', () {
      final controller = WorkspaceController();
      final ownerSession = UserSession(
        id: 'owner-id',
        fullName: 'Regular Owner',
        email: 'owner@example.test',
        role: 'Owner',
        token: 'token',
      );
      controller.applySession(ownerSession);
      expect(controller.signedIn, isTrue);

      controller.logout();
      expect(controller.signedIn, isFalse);
      expect(controller.admin, isFalse);
      expect(controller.docs, isEmpty);
      expect(controller.goals, isEmpty);
      expect(controller.userName, isEmpty);
      expect(controller.userEmail, isEmpty);
    });
  });
}
