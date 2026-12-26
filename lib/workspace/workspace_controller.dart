import 'dart:async';
import 'package:flutter/material.dart';

import '../data/demo_data.dart';
import '../models/models.dart';
import '../services/auth_service.dart';
import '../services/document_service.dart';
import '../services/file_reveal.dart';
import '../services/admin_service.dart';
import '../theme/app_theme.dart';

/// Central workspace controller holding all application state and business logic.
/// Screens receive a reference to this controller and call its methods.
class WorkspaceController extends ChangeNotifier {
  Timer? _processingPoll;
  bool _processingPollBusy = false;
  bool _controllerDisposed = false;
  @visibleForTesting
  Future<Doc> Function(String, String) processingStatusFetcher = DocumentService.fetchDocument;
  @visibleForTesting
  Duration processingPollInterval = const Duration(seconds: 5);
  bool _isProcessing(Doc d) => d.id.isNotEmpty && (d.status == 'Processing' || d.status == 'Queued' || d.status == 'Uploaded');
  void _applyProcessingUpdate(Doc target, Doc fresh, String oldText, String oldSummary) { target.status = fresh.status; target.processingStage = fresh.processingStage; target.processingError = fresh.processingError; target.ocrConfidence = fresh.ocrConfidence; if (oldText.isEmpty && target.text == oldText && fresh.text.isNotEmpty) target.text = fresh.text; if ((oldSummary.isEmpty || oldSummary == 'File received. Queued for background text extraction and semantic indexing...') && target.summary == oldSummary && fresh.summary.isNotEmpty) target.summary = fresh.summary; }
  @visibleForTesting void startProcessingPoll() { if (_controllerDisposed || _processingPoll != null || !docs.any(_isProcessing)) return; _processingPoll = Timer.periodic(processingPollInterval, (_) => _refreshProcessing()); }
  Future<void> _refreshProcessing() async { if (_controllerDisposed || _processingPollBusy) return; final token = currentSession?.token; if (token == null || token.isEmpty || !docs.any(_isProcessing)) { _processingPoll?.cancel(); _processingPoll = null; return; } _processingPollBusy = true; try { for (final doc in docs.where(_isProcessing).toList()) { final oldText = doc.text; final oldSummary = doc.summary; final selection = selectedDoc; final selectedText = selection?.text; final selectedSummary = selection?.summary; try { final fresh = await processingStatusFetcher(doc.id, token).timeout(const Duration(seconds: 15)); if (_controllerDisposed || currentSession?.token != token) return; if (fresh.id != doc.id || !docs.contains(doc) || !_isProcessing(doc)) continue; _applyProcessingUpdate(doc, fresh, oldText, oldSummary); if (selection != null && identical(selection, selectedDoc) && selection.id == doc.id && !identical(selection, doc)) _applyProcessingUpdate(selection, fresh, selectedText!, selectedSummary!); notifyListeners(); } catch (_) {} } } finally { _processingPollBusy = false; if (_controllerDisposed || !docs.any(_isProcessing) || currentSession?.token == null) { _processingPoll?.cancel(); _processingPoll = null; } } }
  // Document categories

  static const List<String> categories = [
    'Academic',
    'Research',
    'Identity',
    'Finance',
    'Legal',
    'Licence',
    'Career',
    'Presentations',
    'Other',
  ];

  // ─── Auth & session state ───────────────────────────────────────────────────
  bool signedIn = false;
  bool admin = false;
  bool realAccount = false;
  UserSession? currentSession;
  String? pendingAuthMessage;
  bool pendingAuthSuspended = false;
  String userName = 'Avery Rahman';
  String userEmail = 'demo.owner@example.test';

  // ─── Navigation ─────────────────────────────────────────────────────────────
  String page = 'Home';
  Doc? selectedDoc;

  // ─── Library state ──────────────────────────────────────────────────────────
  String categoryFilter = 'All categories';
  String sortBy = 'Recent';
  String query = '';
  bool gridView = false;
  bool favoriteFilter = false;

  // ─── UI state ───────────────────────────────────────────────────────────────
  bool reminderDismissed = false;
  String accountSearch = '';
  String accountFilter = 'All';
  String issueFilter = 'All';
  String assistantQuestion = '';
  String expiryFilter = 'All';

  // ─── Search & Assistant loading states ──────────────────────────────────────
  bool searchLoading = false;
  List<SearchResult> searchResults = [];
  String? searchError;
  bool assistantLoading = false;
  String assistantStage = 'Synthesizing answer from your documents…';
  String assistantConversationId = '';
  int _assistantRequestSeq = 0;

  // ─── Data ───────────────────────────────────────────────────────────────────
  late List<Doc> docs;
  late List<Goal> goals;
  late List<DemoAccount> accounts;
  late List<DemoIssue> issues;
  Map<String, dynamic> adminOverview = {};
  bool adminDataLoading = false;

  // ─── Chat ───────────────────────────────────────────────────────────────────
  List<ChatTurn> chat = [
    ChatTurn(
      false,
      'Welcome to DocSphereAI! Ask any question about your documents, deadlines, or extracted records. Answers include verifiable source citations.',
    ),
  ];

  // ─── Calendar state ─────────────────────────────────────────────────────────
  DateTime calendarMonth = DateTime(2026, 10);
  DateTime? selectedDate;
  Doc? selectedMapDoc;

  final TransformationController mapTransform = TransformationController();
  final TextEditingController searchTopBarController = TextEditingController();
  final GlobalKey<ScaffoldMessengerState> messengerKey =
      GlobalKey<ScaffoldMessengerState>();

  WorkspaceController() {
    resetData();
  }

  // ─── Navigation ─────────────────────────────────────────────────────────────

  List<(String, IconData, String)> get ownerNav => const [
        ('Workspace', Icons.dashboard_outlined, 'Home'),
        ('Workspace', Icons.folder_open_outlined, 'Document Library'),
        ('Workspace', Icons.star_border_outlined, 'Favourites'),
        ('Workspace', Icons.push_pin_outlined, 'Pinned Documents'),
        ('Intelligence', Icons.search, 'Smart Search'),
        ('Intelligence', Icons.smart_toy_outlined, 'AI Assistant'),
        ('Intelligence', Icons.hub_outlined, 'Life Canvas'),
        ('Intelligence', Icons.track_changes_outlined, 'Goal Dashboard'),
        ('Lifecycle', Icons.event_outlined, 'Calendar'),
        ('Lifecycle', Icons.timer_outlined, 'Expiry Tracking'),
        ('Lifecycle', Icons.visibility_off_outlined, 'Hidden Documents'),
        ('Lifecycle', Icons.delete_outline, 'Deleted Documents'),
        ('Account', Icons.flag_outlined, 'Report Issue'),
        ('Account', Icons.settings_outlined, 'Settings'),
        ('Account', Icons.person_outline, 'Profile'),
      ];

  List<(String, IconData, String)> get adminNav => const [
        ('Management', Icons.admin_panel_settings_outlined, 'Admin Overview'),
        ('Management', Icons.manage_accounts_outlined, 'Manage Accounts'),
        ('Management', Icons.bug_report_outlined, 'Reported Issues'),
        ('Management', Icons.monitor_heart_outlined, 'Usage & Service Health'),
        ('Account', Icons.settings_outlined, 'Settings'),
        ('Account', Icons.person_outline, 'Profile'),
      ];

  // ─── Auth ────────────────────────────────────────────────────────────────────

  (String, bool)? consumeAuthNotice() {
    if (pendingAuthMessage == null) return null;
    final notice = (pendingAuthMessage!, pendingAuthSuspended);
    pendingAuthMessage = null;
    pendingAuthSuspended = false;
    return notice;
  }

  // UC01, UC02: Apply a real server session. Owners start from an empty library,
  // while the pre-seeded demo owner receives the demonstration library.
  // Admins are isolated from personal documents.
  void applySession(dynamic session) {
    signedIn = true;
    admin = session.isAdmin == true;
    realAccount = true;
    currentSession = session is UserSession ? session : null;
    userName = session.fullName.toString();
    userEmail = session.email.toString();
    selectedDoc = null;

    if (admin) {
      // Document privacy boundary: Admin must never hold or read personal documents
      docs = [];
      goals = [];
      chat = [];
      page = 'Admin Overview';
      accounts = [];
      issues = [];
      loadAdminAccounts();
      loadAdminData();
    } else {
      // Document Owner workspace
      final isDemoOwner = session.email == 'demo.owner@docsphere.ai' ||
          session.email == 'demo.owner@example.test';
      if (isDemoOwner) {
        docs = DemoData.buildDocs();
        goals = DemoData.buildGoals(docs);
      } else {
        // UC01: New owner account starts with an empty Document Library
        docs = [];
        goals = [];
      }
      chat = [
        ChatTurn(
          false,
          docs.isEmpty
              ? 'Welcome to DocSphereAI. Your library is empty. Add a document when you are ready.'
              : 'Welcome to DocSphereAI! Ask any question about your documents, deadlines, or extracted records. Answers include verifiable source citations.',
        ),
      ];
      page = 'Home';
      loadDocuments();
    }
    notifyListeners();
  }

  /// Prototype entry for modules that are not backed by the account API.
  void signIn({required bool asAdmin, String? name, String? email}) {
    signedIn = true;
    admin = asAdmin;
    realAccount = false;
    currentSession = null;
    adminOverview = {};
    userName = name ?? (asAdmin ? 'Morgan Chen' : 'Avery Rahman');
    userEmail = email ??
        (asAdmin ? 'demo.admin@example.test' : 'demo.owner@example.test');
    if (asAdmin) {
      docs = [];
      goals = [];
      chat = [];
      accounts = DemoData.buildAccounts();
      issues = DemoData.buildIssues();
      page = 'Admin Overview';
    } else {
      docs = DemoData.buildDocs();
      goals = DemoData.buildGoals(docs);
      chat = [
        ChatTurn(
          false,
          'Welcome to DocSphereAI! Ask any question about your documents, deadlines, or extracted records.',
        ),
      ];
      page = 'Home';
    }
    notifyListeners();
  }

  // UC03: Log Out. Clears the in-memory workspace and credentials from this device.
  void logout() {
    signedIn = false;
    admin = false;
    realAccount = false;
    currentSession = null;
    selectedDoc = null;
    userName = '';
    userEmail = '';
    docs = [];
    goals = [];
    chat = [];
    assistantConversationId = '';
    accounts = [];
    issues = [];
    adminOverview = {};
    adminDataLoading = false;
    page = 'Home';
    notifyListeners();
  }

  // UC03: Log Out with confirmation dialog
  Future<void> confirmLogout(BuildContext context) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Confirm Log Out'),
        content: const Text(
          'Are you sure you want to log out of your DocSphereAI account? Saved session data will be cleared from this device.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'), // 3.a: Cancels and remains on current screen
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
            child: const Text('Log Out'),
          ),
        ],
      ),
    );

    if (confirmed == true) {
      await AuthService.logout();
      logout();
      toast('You have been logged out.');
    }
  }

  // ─── Page Navigation ─────────────────────────────────────────────────────────

  void go(String destination, {VoidCallback? onError}) {
    if (!signedIn) return;
    if (admin) {
      const allowedAdmin = {
        'Admin Overview',
        'Manage Accounts',
        'Reported Issues',
        'Usage & Service Health',
        'Settings',
        'Profile',
      };
      if (!allowedAdmin.contains(destination)) {
        onError?.call();
        return;
      }
    } else {
      // Strict role-based client routing: Document Owners cannot access Admin screens
      const adminOnly = {
        'Admin Overview',
        'Manage Accounts',
        'Reported Issues',
        'Usage & Service Health',
      };
      if (adminOnly.contains(destination)) {
        onError?.call();
        toast('Access denied: Document Owners cannot access Admin tools.', error: true);
        return;
      }
    }
    page = destination;
    query = '';
    categoryFilter = 'All categories';
    favoriteFilter = false;
    notifyListeners();
    if (admin && currentSession != null &&
        {'Admin Overview', 'Reported Issues', 'Usage & Service Health'}.contains(destination)) {
      loadAdminData();
      if (destination == 'Admin Overview') loadAdminAccounts();
    }
  }

  /// Admin management: Loads registered users from backend into accounts list
  Future<void> loadAdminAccounts() async {
    if (!admin || currentSession == null) {
      if (accounts.isEmpty) {
        accounts = DemoData.buildAccounts();
      }
      return;
    }
    final rawUsers = await AuthService.fetchUsers(currentSession!.token);
    if (rawUsers != null) {
      accounts = rawUsers.map((u) {
        return DemoAccount(
          u['fullName']?.toString() ?? 'User',
          u['email']?.toString() ?? '',
          u['isSuspended'] == true ? 'Suspended' : 'Active',
          DateTime.tryParse(u['createdAt']?.toString() ?? '') ?? DateTime.now(),
          'Recent',
          id: u['id']?.toString() ?? u['_id']?.toString(),
          docCount: (u['documentCount'] as num?)?.toInt() ?? 0,
          documents: (u['documents'] as List<dynamic>? ?? const [])
              .whereType<Map<String, dynamic>>()
              .toList(),
        );
      }).toList();
      notifyListeners();
    }
  }

  Future<bool> submitIssueReport(String service, String type, String detail) async {
    if (currentSession == null) {
      toast('Sign in to submit an issue report.', error: true);
      return false;
    }
    final ok = await AdminService.submitIssue(
      token: currentSession!.token,
      service: service,
      type: type,
      detail: detail,
    );
    if (ok) {
      toast('Issue reported to administrators.');
    } else {
      toast('Could not submit report. Please try again.', error: true);
    }
    return ok;
  }

  Future<void> loadAdminData() async {
    if (!admin || currentSession == null) return;
    adminDataLoading = true;
    notifyListeners();
    final token = currentSession!.token;
    final results = await Future.wait([
      AdminService.fetchOverview(token),
      AdminService.fetchIssues(token),
    ]);
    if (results[0] is Map<String, dynamic>) {
      adminOverview = results[0] as Map<String, dynamic>;
    }
    if (results[1] is List<Map<String, dynamic>>) {
      issues = (results[1] as List<Map<String, dynamic>>)
          .map(DemoIssue.fromJson)
          .toList();
    }
    adminDataLoading = false;
    notifyListeners();
  }

  // ─── Toast ───────────────────────────────────────────────────────────────────

  void toast(String message, {bool error = false}) {
    messengerKey.currentState?.hideCurrentSnackBar();
    messengerKey.currentState?.showSnackBar(
      SnackBar(
        content: Row(
          children: [
            Icon(
              error ? Icons.error_outline : Icons.check_circle_outline,
              color: Colors.white,
              size: 18,
            ),
            const SizedBox(width: 10),
            Expanded(child: Text(message)),
          ],
        ),
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.md),
        ),
        backgroundColor: error ? AppColors.danger : const Color(0xFF1E293B),
        duration: const Duration(seconds: 4),
      ),
    );
  }

  // ─── Data reset ──────────────────────────────────────────────────────────────

  void resetData() {
    docs = DemoData.buildDocs();
    goals = DemoData.buildGoals(docs);
    accounts = DemoData.buildAccounts();
    issues = DemoData.buildIssues();
    chat = [
      ChatTurn(
        false,
        'Welcome to DocSphereAI! Ask any question about your documents, deadlines, or extracted records. Answers include verifiable source citations.',
      ),
    ];
    assistantConversationId = '';
  }

  // ─── Document Actions ────────────────────────────────────────────────────────

  void openDoc(Doc d) {
    selectedDoc = d;
    page = 'Document Details';
    notifyListeners();

    // Hydrate full document details/text/mimeType when opened from lightweight search/assistant cards
    final token = currentSession?.token;
    if (token != null && token.isNotEmpty && d.id.isNotEmpty && (d.text.isEmpty || d.originalName.isEmpty)) {
      DocumentService.fetchDocument(d.id, token).then((fresh) {
        final idx = docs.indexWhere((x) => x.id == fresh.id);
        if (idx >= 0) {
          docs[idx] = fresh;
        }
        if (selectedDoc?.id == fresh.id) {
          selectedDoc = fresh;
        }
        notifyListeners();
      }).catchError((_) {});
    }
  }

  Future<void> revealDocLocation(
    String docId, {
    Doc? doc,
    String? sourcePath,
  }) async {
    var resolvedPath = (sourcePath ?? '').trim();
    if (resolvedPath.isEmpty && doc != null) {
      resolvedPath = doc.sourcePath.trim();
    }
    if (resolvedPath.isEmpty && docId.isNotEmpty) {
      final idx = docs.indexWhere((d) => d.id == docId);
      if (idx >= 0) {
        resolvedPath = docs[idx].sourcePath.trim();
      }
    }
    final token = currentSession?.token;
    if (resolvedPath.isEmpty &&
        docId.isNotEmpty &&
        token != null &&
        token.isNotEmpty) {
      try {
        final fresh = await DocumentService.fetchDocument(docId, token);
        final idx = docs.indexWhere((d) => d.id == fresh.id);
        if (idx >= 0) docs[idx] = fresh;
        resolvedPath = fresh.sourcePath.trim();
      } catch (_) {}
    }

    final result = await revealFileInExplorer(resolvedPath);
    if (result.ok) {
      toast(result.message);
      return;
    }

    // Fallback for Chrome/Web or when sourcePath wasn't captured: ask local backend to open Explorer
    if (docId.isNotEmpty && token != null && token.isNotEmpty) {
      try {
        final msg = await DocumentService.revealDocumentLocation(
          docId,
          token: token,
        );
        toast(msg);
        return;
      } catch (e) {
        toast(e.toString().replaceFirst('Exception: ', ''), error: true);
        return;
      }
    }

    toast(result.message, error: true);
  }

  Future<void> loadDocuments() async {
    final token = currentSession?.token;
    if (token == null || token.isEmpty) return;
    for (var attempt = 0; attempt < 2; attempt++) {
      try {
        final backendDocs = await DocumentService.fetchDocuments(token);
        docs = backendDocs;
        startProcessingPoll();
        if (goals.isEmpty && docs.isNotEmpty) {
          goals = DemoData.buildGoals(docs);
        }
        notifyListeners();
        return;
      } catch (e) {
        if (attempt == 0) {
          await Future.delayed(const Duration(seconds: 2));
          continue;
        }
        // Fallback for demo owner when offline
        if (currentSession?.email == 'demo.owner@docsphere.ai' && docs.isEmpty) {
          docs = DemoData.buildDocs();
          goals = DemoData.buildGoals(docs);
          notifyListeners();
        } else {
          toast('Could not load documents. Tap refresh or check backend connection.', error: true);
        }
      }
    }
  }

  Future<Doc?> uploadDocumentFile(String filePath, {String? fileName}) async {
    final token = currentSession?.token;
    if (token == null || token.isEmpty) {
      addUploadedDoc(fileName ?? filePath.split(RegExp(r'[\\/]')).last, 'doc');
      return docs.first;
    }
    try {
      final newDoc = await DocumentService.uploadFile(
        filePath: filePath,
        token: token,
        fileName: fileName,
      );
      docs.removeWhere((d) => d.id == newDoc.id);
      docs.insert(0, newDoc);
      startProcessingPoll();
      toast('Document "${newDoc.name}" uploaded (${newDoc.status}).');
      notifyListeners();
      return newDoc;
    } catch (e) {
      toast('Upload failed: $e');
      return null;
    }
  }

  Future<Doc?> uploadDocumentBytes(List<int> bytes, String fileName) async {
    final token = currentSession?.token;
    if (token == null || token.isEmpty) {
      addUploadedDoc(fileName, fileName.split('.').last);
      return docs.first;
    }
    try {
      final newDoc = await DocumentService.uploadBytes(
        bytes: bytes,
        fileName: fileName,
        token: token,
      );
      docs.removeWhere((d) => d.id == newDoc.id);
      docs.insert(0, newDoc);
      startProcessingPoll();
      toast('Document "${newDoc.name}" uploaded (${newDoc.status}).');
      notifyListeners();
      return newDoc;
    } catch (e) {
      toast('Upload failed: $e');
      return null;
    }
  }

  Future<void> toggleFavorite(Doc d) async {
    final newFav = !d.favorite;
    d.favorite = newFav;
    final token = currentSession?.token;
    if (token != null && d.id.isNotEmpty) {
      try {
        await DocumentService.updateFlag(d.id, favorite: newFav, token: token);
      } catch (_) {}
    }
    toast(d.favorite ? 'Added to Favourites' : 'Removed from Favourites');
    notifyListeners();
  }

  Future<void> togglePin(Doc d) async {
    final newPin = !d.pinned;
    d.pinned = newPin;
    final token = currentSession?.token;
    if (token != null && d.id.isNotEmpty) {
      try {
        await DocumentService.updateFlag(d.id, pinned: newPin, token: token);
      } catch (_) {}
    }
    toast(d.pinned ? 'Pinned to top' : 'Unpinned');
    notifyListeners();
  }

  Future<void> hide(Doc d) async {
    d.hidden = true;
    final token = currentSession?.token;
    if (token != null && d.id.isNotEmpty) {
      try {
        await DocumentService.updateFlag(d.id, hidden: true, token: token);
      } catch (_) {}
    }
    if (selectedDoc == d) page = 'Document Library';
    toast('Document hidden from primary library view.');
    notifyListeners();
  }

  Future<void> unhide(Doc d) async {
    d.hidden = false;
    final token = currentSession?.token;
    if (token != null && d.id.isNotEmpty) {
      try {
        await DocumentService.updateFlag(d.id, hidden: false, token: token);
      } catch (_) {}
    }
    page = 'Document Library';
    toast('Document restored to main library view.');
    notifyListeners();
  }

  Future<void> delete(Doc d) async {
    d.deleted = true;
    final token = currentSession?.token;
    if (token != null && d.id.isNotEmpty) {
      try {
        await DocumentService.updateFlag(d.id, deleted: true, token: token);
      } catch (_) {}
    }
    if (selectedDoc == d) page = 'Document Library';
    toast('Moved to Deleted Documents. Can be restored anytime.');
    notifyListeners();
  }

  Future<void> restore(Doc d) async {
    d.deleted = false;
    final token = currentSession?.token;
    if (token != null && d.id.isNotEmpty) {
      try {
        await DocumentService.updateFlag(d.id, deleted: false, token: token);
      } catch (_) {}
    }
    toast('Document restored to active library.');
    notifyListeners();
  }

  Future<void> permanentlyRemove(Doc d) async {
    final token = currentSession?.token;
    if (token != null && d.id.isNotEmpty) {
      try {
        await DocumentService.deletePermanently(d.id, token);
      } catch (_) {}
    }
    docs.remove(d);
    if (selectedDoc == d) page = 'Document Library';
    toast('Document permanently erased.');
    notifyListeners();
  }

  void addUploadedDoc(String name, String extension) {
    docs.insert(
      0,
      Doc(
        name.split('.').first,
        'Other',
        'Uploaded file',
        'Processing',
        DateTime.now(),
        summary: 'Added from local upload. Text extraction queued.',
      ),
    );
    notifyListeners();
  }

  Future<void> saveDocText(Doc d, String text) async {
    final token = currentSession?.token;
    if (token != null && d.id.isNotEmpty) {
      try {
        final updated = await DocumentService.correctText(d.id, text, token);
        d.text = updated.text;
        d.status = updated.status;
        d.category = updated.category;
        d.type = updated.type;
        d.author = updated.author;
        d.expiry = updated.expiry;
        d.summary = updated.summary;
        toast('Text corrections saved & document re-sorted.');
        notifyListeners();
        return;
      } catch (e) {
        toast('Failed to save correction to server: $e');
      }
    }
    d.text = text;
    d.status = 'Ready';
    toast('Text corrections saved. Status updated to Ready.');
    notifyListeners();
  }

  void notify() => notifyListeners();

  Future<void> saveDocDetails(
    Doc d, {
    required String name,
    required String category,
    required String type,
    required String author,
    DateTime? expiry,
    String? expiryString,
  }) async {
    DateTime? parsedExpiry = expiry;
    if (expiryString != null) {
      if (expiryString.trim().isNotEmpty) {
        try {
          parsedExpiry = DateTime.parse(expiryString.trim());
        } catch (_) {}
      } else {
        parsedExpiry = null;
      }
    }

    final token = currentSession?.token;
    if (token != null && d.id.isNotEmpty) {
      try {
        final updated = await DocumentService.updateDetails(
          d.id,
          name: name,
          category: category,
          type: type,
          author: author,
          expiry: parsedExpiry,
          token: token,
        );
        d.name = updated.name;
        d.category = updated.category;
        d.type = updated.type;
        d.author = updated.author;
        d.expiry = updated.expiry;
        toast('Document details updated.');
        notifyListeners();
        return;
      } catch (e) {
        toast('Failed to update details on server: $e');
      }
    }

    d.name = name;
    d.category = category;
    d.type = type;
    d.author = author;
    d.expiry = parsedExpiry;
    toast('Document details updated.');
    notifyListeners();
  }

  void handleDocAction(String action, Doc d) {
    switch (action) {
      case 'Open':
        openDoc(d);
        break;
      case 'Favorite':
        toggleFavorite(d);
        break;
      case 'Pin':
        togglePin(d);
        break;
      case 'Hide':
        d.hidden ? unhide(d) : hide(d);
        break;
      case 'Delete':
        delete(d);
        break;
    }
  }

  // ─── Goal Actions ─────────────────────────────────────────────────────────────

  void addGoal(String title, String description, List<GoalItem> items) {
    goals.add(Goal(title, items, description: description));
    toast('Goal "$title" created.');
    notifyListeners();
  }

  void updateGoal(Goal g, String title, String description) {
    g.title = title;
    g.description = description;
    toast('Goal updated.');
    notifyListeners();
  }

  void removeGoal(Goal g) {
    goals.remove(g);
    toast('Goal deleted.');
    notifyListeners();
  }

  // ─── Admin Actions ────────────────────────────────────────────────────────────

  Future<void> updateAccountStatus(DemoAccount a, String status) async {
    final isSuspended = status == 'Suspended';
    if (currentSession?.token != null && a.id != null) {
      final saved = await AuthService.updateSuspension(
        userId: a.id!,
        isSuspended: isSuspended,
        token: currentSession!.token,
      );
      if (!saved) {
        toast('Could not update this account. Please try again.', error: true);
        return;
      }
    }
    a.status = status;
    toast(status == 'Suspended'
        ? "${a.name}'s account has been suspended."
        : "${a.name}'s account has been reactivated.");
    notifyListeners();
  }

  void updateIssue(DemoIssue issue, String status, String note) {
    final token = currentSession?.token;
    if (token == null || issue.id == null) {
      issue.status = status;
      issue.note = note;
      toast('Issue status updated to "$status".');
      notifyListeners();
      return;
    }
    AdminService.updateIssue(issue.id!, status, note, token).then((saved) {
      if (saved) {
        issue.status = status;
        issue.note = note;
        toast('Issue status updated to "$status".');
        notifyListeners();
      } else {
        toast('Could not save the issue update.', error: true);
      }
    });
  }

  // ─── AI Assistant ─────────────────────────────────────────────────────────────

  /// UC12: Semantic search using backend API
  Future<void> smartSearch(String queryText) async {
    if (queryText.trim().isEmpty) {
      searchResults = [];
      searchError = null;
      searchLoading = false;
      notifyListeners();
      return;
    }

    final token = currentSession?.token;
    if (token == null) {
      // Fallback to client-side search when not signed in
      searchResults = [];
      searchError = null;
      searchLoading = false;
      notifyListeners();
      return;
    }

    searchLoading = true;
    searchError = null;
    notifyListeners();

    try {
      final response = await DocumentService.searchDocuments(queryText, token);
      searchResults = response.results;
      searchError = null;
    } catch (e) {
      searchResults = [];
      searchError = e.toString().replaceFirst('Exception: ', '');
    } finally {
      searchLoading = false;
      notifyListeners();
    }
  }

  void cancelAssistantRequest() {
    _assistantRequestSeq++;
    assistantLoading = false;
    assistantStage = 'Synthesizing answer from your documents…';
    notifyListeners();
  }

  /// UC13: Ask AI assistant with real backend grounded RAG + SSE streaming stages
  Future<void> askAssistant(String question) async {
    final reqSeq = ++_assistantRequestSeq;
    chat.add(ChatTurn(true, question));
    notifyListeners();

    final token = currentSession?.token;
    if (token == null) {
      // Offline fallback: no backend connection
      chat.add(ChatTurn(
        false,
        'You need to be signed in to use the AI Assistant. Please log in first.',
      ));
      notifyListeners();
      return;
    }

    // Show loading indicator with real stage tracking
    assistantLoading = true;
    assistantStage = 'Understanding your question…';
    notifyListeners();

    try {
      try {
        final v2 = await DocumentService.askAssistantStream(
          question,
          assistantConversationId,
          token,
          onStage: (stage) {
            if (reqSeq != _assistantRequestSeq || stage.isEmpty) return;
            assistantStage = '$stage…';
            notifyListeners();
          },
          isCancelled: () => reqSeq != _assistantRequestSeq,
        );
        if (reqSeq != _assistantRequestSeq) return;
        if (v2.conversationId.isNotEmpty) {
          assistantConversationId = v2.conversationId;
        }

        Doc? primaryDoc;
        if (v2.sources.isNotEmpty) {
          primaryDoc = _resolveDocById(v2.sources.first.docId, fallbackName: v2.sources.first.name);
        } else if (v2.items.isNotEmpty && v2.items.first.document != null) {
          primaryDoc = _resolveDocById(
            v2.items.first.document!.id,
            fallbackDoc: v2.items.first.document,
          );
        }

        chat.add(ChatTurn(
          false,
          v2.message,
          source: primaryDoc,
          type: v2.type,
          items: v2.items,
          sources: v2.sources,
          table: v2.table,
          clarify: v2.clarify,
          uploadLabel: v2.uploadLabel,
          followUps: v2.followUps,
        ));
      } on AssistantV2NotAvailableException {
        if (reqSeq != _assistantRequestSeq) return;
        // Fallback to legacy /api/search/ask for backward compatibility
        final response = await DocumentService.askAssistant(question, token);
        if (reqSeq != _assistantRequestSeq) return;

        Doc? sourceDoc;
        if (response.sourceDocument != null) {
          sourceDoc = _resolveDocById(
            response.sourceDocument!.id,
            fallbackDoc: response.sourceDocument,
          );
        } else if (response.sources.isNotEmpty) {
          sourceDoc = _resolveDocById(response.sources.first.id);
        }

        chat.add(ChatTurn(false, response.answer, source: sourceDoc));
      }
    } catch (e) {
      if (reqSeq != _assistantRequestSeq) return;
      final errorMsg = e.toString().replaceFirst('Exception: ', '');
      chat.add(ChatTurn(
        false,
        'Sorry, I encountered an error: $errorMsg.',
        isError: true,
        retryQuery: question,
      ));
    } finally {
      if (reqSeq == _assistantRequestSeq) {
        assistantLoading = false;
        assistantStage = 'Synthesizing answer from your documents…';
        notifyListeners();
      }
    }
  }

  Doc? _resolveDocById(String docId, {Doc? fallbackDoc, String? fallbackName}) {
    if (docId.isEmpty) return fallbackDoc;
    for (final d in docs) {
      if (d.id == docId) return d;
    }
    if (fallbackDoc != null) return fallbackDoc;
    if (fallbackName != null && fallbackName.isNotEmpty) {
      return Doc(fallbackName, 'Other', 'Document', 'Ready', DateTime.now(), id: docId);
    }
    return null;
  }

  // ─── Query/Filter Helpers ─────────────────────────────────────────────────────

  List<Doc> get visibleDocs => docs.where((d) => !d.hidden && !d.deleted).toList();

  List<Doc> filteredDocs(String mode) {
    var list = docs
        .where(
          (d) => switch (mode) {
            'Hidden Documents' => d.hidden && !d.deleted,
            'Deleted Documents' => d.deleted,
            'Favourites' => d.favorite && !d.hidden && !d.deleted,
            'Pinned Documents' => d.pinned && !d.hidden && !d.deleted,
            _ => !d.hidden && !d.deleted,
          },
        )
        .toList();

    if (categoryFilter != 'All categories') {
      list = list.where((d) => d.category == categoryFilter).toList();
    }
    if (favoriteFilter) list = list.where((d) => d.favorite).toList();
    if (query.isNotEmpty) {
      list = list
          .where(
            (d) => '${d.name} ${d.category} ${d.type} ${d.text}'
                .toLowerCase()
                .contains(query.toLowerCase()),
          )
          .toList();
    }

    list.sort((a, b) {
      if (a.pinned != b.pinned) return a.pinned ? -1 : 1;
      return switch (sortBy) {
        'Name A–Z' => a.name.compareTo(b.name),
        'Oldest' => a.added.compareTo(b.added),
        'Expiry' =>
          (a.expiry ?? DateTime(9999)).compareTo(b.expiry ?? DateTime(9999)),
        _ => b.added.compareTo(a.added),
      };
    });

    return list;
  }

  List<Doc> get expiryDocs {
    final list = docs.where((d) => !d.deleted && d.expiry != null).toList();
    list.sort((a, b) => a.expiry!.compareTo(b.expiry!));
    return list;
  }

  List<Doc> get calendarDocs =>
      docs.where((d) => !d.deleted && d.expiry != null).toList();

  String expiryState(Doc d) {
    if (d.expiry == null) return 'Valid';
    final now = DateTime.now();
    if (d.expiry!.isBefore(now)) return 'Expired';
    if (d.expiry!.difference(now).inDays <= 30) return 'Expiring Soon';
    return 'Valid';
  }

  String effectiveStatus(Doc d) =>
      d.deleted ? 'Deleted' : d.hidden ? 'Hidden' : d.status;

  // ─── Goal Helpers ─────────────────────────────────────────────────────────────

  (int, int, int) goalProgress(Goal g) {
    if (g.items.isEmpty) return (0, 0, 0);
    var ready = 0;
    for (final it in g.items) {
      final d = it.doc;
      if (d != null &&
          !d.deleted &&
          d.status == 'Ready' &&
          (d.expiry == null || d.expiry!.isAfter(DateTime.now()))) {
        ready++;
      }
    }
    final pct = ((ready / g.items.length) * 100).round();
    return (pct, ready, g.items.length);
  }

  // ─── Formatting Utilities ────────────────────────────────────────────────────

  static String formatDate(DateTime? d) =>
      d == null ? 'Not set' : '${_month(d.month)} ${d.day}, ${d.year}';

  static String _month(int m) => const [
        'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
        'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
      ][m - 1];

  static String initials(String name) => name
      .trim()
      .split(RegExp(r'\s+'))
      .take(2)
      .map((w) => w.isEmpty ? '' : w[0])
      .join()
      .toUpperCase();

  static IconData docIcon(String category) => switch (category) {
        'Academic' => Icons.school_outlined,
        'Research' => Icons.article_outlined,
        'Identity' => Icons.badge_outlined,
        'Finance' => Icons.receipt_long_outlined,
        'Legal' => Icons.gavel_outlined,
        'Licence' => Icons.credit_card_outlined,
        _ => Icons.description_outlined,
      };

  static String snippet(Doc d, String q) {
    final i = d.text.toLowerCase().indexOf(q);
    return i < 0
        ? d.summary
        : d.text
            .substring(
              i - 25 < 0 ? 0 : i - 25,
              i + 100 > d.text.length ? d.text.length : i + 100,
            )
            .replaceAll('\n', ' ');
  }

  @override
  void dispose() {
    _controllerDisposed = true; _processingPoll?.cancel();
    searchTopBarController.dispose();
    mapTransform.dispose();
    super.dispose();
  }
}
