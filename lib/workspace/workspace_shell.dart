import 'dart:io';
import 'package:flutter/services.dart';
import '../widgets/visuals.dart';

import 'package:desktop_drop/desktop_drop.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';

import '../models/models.dart';
import '../screens/account/report_issue_screen.dart';
import '../screens/admin/accounts_screen.dart';
import '../screens/admin/admin_overview_screen.dart';
import '../screens/admin/health_screen.dart';
import '../screens/admin/issues_screen.dart';
import '../screens/assistant/assistant_screen.dart';
import '../screens/auth/auth_screen.dart';
import '../screens/calendar/calendar_screen.dart';
import '../screens/canvas/canvas_screen.dart';
import '../screens/details/document_detail_screen.dart';
import '../screens/expiry/expiry_screen.dart';
import '../screens/goals/goals_screen.dart';
import '../screens/home/home_screen.dart';
import '../screens/library/library_screen.dart';
import '../screens/profile/profile_screen.dart';
import '../screens/search/search_screen.dart';
import '../screens/settings/settings_screen.dart';
import '../services/api_config.dart';
import '../services/auth_service.dart';
import '../theme/app_theme.dart';
import '../widgets/app_components.dart';
import '../widgets/nav_sidebar.dart';
import '../widgets/top_bar.dart';
import 'workspace_controller.dart';

/// Top-level shell managing application layout, page routing, and modal dialogs.
class WorkspaceShell extends StatefulWidget {
  const WorkspaceShell({super.key});

  @override
  State<WorkspaceShell> createState() => _WorkspaceShellState();
}

class _WorkspaceShellState extends State<WorkspaceShell> {
  late final WorkspaceController _controller;
  bool _checkingSession = true;
  final _quickSearch = FocusNode();
  bool? _collapsed;

  bool get _isAdminRoute {
    final uri = Uri.base;
    final path = uri.path.toLowerCase().replaceAll(r'\', '/');
    final fragment = uri.fragment.toLowerCase();
    return path == '/admin' ||
        path.startsWith('/admin/') ||
        fragment == '/admin' ||
        fragment.startsWith('/admin/');
  }

  @override
  void initState() {
    super.initState();
    _controller = WorkspaceController();
    _controller.addListener(_onControllerUpdate);
    _restoreSession();
  }

  Future<void> _restoreSession() async {
    try {
      final result = await AuthService.restore();
      if (!mounted) return;
      if (result.success && result.session != null) {
        if (_isAdminRoute && !result.session!.isAdmin) {
          await AuthService.logout();
          _controller.logout();
          if (mounted) {
            setState(() {
              _controller.pendingAuthMessage =
                  'This URL is restricted to Administrator accounts.';
              _controller.pendingAuthSuspended = false;
            });
          }
        } else if (!_isAdminRoute && result.session!.isAdmin) {
          await AuthService.logout();
          _controller.logout();
        } else {
          _controller.applySession(result.session!);
        }
      } else if (result.errorMessage != null) {
        _controller.pendingAuthMessage = result.errorMessage;
        _controller.pendingAuthSuspended = result.isSuspended;
      }
    } catch (_) {
      // Stay on the sign-in screen when preferences or the network call fail.
    }
    if (mounted) setState(() => _checkingSession = false);
  }

  void _onControllerUpdate() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _quickSearch.dispose();
    _controller.removeListener(_onControllerUpdate);
    _controller.dispose();
    super.dispose();
  }

  // ─── Modal Dialogs ────────────────────────────────────────────────────────────

  Future<void> _upload() async {
    final selected = <LocalPick>[];
    String? error;
    bool dragging = false;
    bool isUploading = false;

    await showDialog<void>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, refresh) => AlertDialog(
          title: const Text('Add documents'),
          content: SizedBox(
            width: 680,
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const NoticeBanner(
                    message:
                        'We’ll extract text, organize files by category and make them searchable.',
                  ),
                  const SizedBox(height: 14),
                  // Drop Target
                  DropTarget(
                    onDragEntered: (_) => refresh(() => dragging = true),
                    onDragExited: (_) => refresh(() => dragging = false),
                    onDragDone: (details) async {
                      final good = <LocalPick>[];
                      final issues = <String>[];
                      for (final file in details.files) {
                        final ext = file.name.contains('.')
                            ? file.name.split('.').last.toLowerCase()
                            : 'doc';
                        final length = await file.length();
                        List<int>? bytes;
                        try {
                          bytes = await file.readAsBytes();
                        } catch (_) {}
                        good.add(
                          LocalPick(
                            file.name,
                            length,
                            ext,
                            path: file.path.isNotEmpty ? file.path : null,
                            bytes: bytes,
                          ),
                        );
                      }
                      refresh(() {
                        selected.addAll(good);
                        error = issues.isEmpty ? null : issues.join('\n');
                        dragging = false;
                      });
                    },
                    child: AnimatedContainer(
                      duration: context.reduceMotion
                          ? Duration.zero
                          : LayoutTokens.fast,
                      constraints: const BoxConstraints(minHeight: 184),
                      padding: const EdgeInsets.all(18),
                      decoration: BoxDecoration(
                        color: dragging
                            ? context.palette.primaryPale
                            : context.palette.background,
                        borderRadius: BorderRadius.circular(AppRadius.lg),
                        border: Border.all(
                          color: dragging
                              ? context.palette.primary
                              : context.palette.line,
                          width: 1.5,
                        ),
                      ),
                      child: Center(
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Icon(
                              Icons.cloud_upload_outlined,
                              size: 36,
                              color: dragging
                                  ? context.palette.primary
                                  : context.palette.muted,
                            ),
                            const SizedBox(height: 8),
                            Text(
                              dragging
                                  ? 'Release to add documents'
                                  : 'Drop documents, scans or photos here (PDF, PNG, JPG, TXT)',
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                                color: dragging
                                    ? context.palette.primary
                                    : context.palette.ink,
                              ),
                            ),
                            const SizedBox(height: 6),
                            Wrap(
                              spacing: 8,
                              runSpacing: 6,
                              alignment: WrapAlignment.center,
                              children: [
                                FilledButton.icon(
                                  onPressed: isUploading
                                      ? null
                                      : () async {
                                          final result =
                                              await FilePicker.pickFiles(
                                            allowMultiple: true,
                                            withData: true,
                                          );
                                          if (result != null) {
                                            refresh(() {
                                              for (final f in result.files) {
                                                selected.add(
                                                  LocalPick(
                                                    f.name,
                                                    f.size,
                                                    f.extension ?? 'doc',
                                                    path: (f.path != null &&
                                                            f.path!.isNotEmpty)
                                                        ? f.path
                                                        : null,
                                                    bytes: f.bytes,
                                                  ),
                                                );
                                              }
                                            });
                                          }
                                        },
                                  icon: const Icon(Icons.file_open_outlined,
                                      size: 16),
                                  label: const Text('Browse Files'),
                                ),
                                OutlinedButton.icon(
                                  onPressed: isUploading
                                      ? null
                                      : () async {
                                          final dirPath = await FilePicker
                                              .getDirectoryPath();
                                          if (dirPath != null) {
                                            final dir = Directory(dirPath);
                                            final folderName = dirPath
                                                .split(RegExp(r'[\\/]'))
                                                .last;
                                            final allowed = {
                                              'pdf',
                                              'png',
                                              'jpg',
                                              'jpeg',
                                              'webp',
                                              'txt'
                                            };
                                            final picked = <LocalPick>[];
                                            if (dir.existsSync()) {
                                              try {
                                                final entries = dir.listSync(
                                                    recursive: false);
                                                for (final entity in entries) {
                                                  if (entity is File) {
                                                    final name = entity
                                                        .uri.pathSegments.last;
                                                    final ext =
                                                        name.contains('.')
                                                            ? name
                                                                .split('.')
                                                                .last
                                                                .toLowerCase()
                                                            : '';
                                                    if (allowed.contains(ext)) {
                                                      picked.add(
                                                        LocalPick(
                                                          name,
                                                          entity.lengthSync(),
                                                          ext,
                                                          path: entity.path,
                                                        ),
                                                      );
                                                    }
                                                  }
                                                }
                                              } catch (e) {
                                                error =
                                                    'Error reading directory: $e';
                                              }
                                            }
                                            refresh(() {
                                              if (picked.isNotEmpty) {
                                                selected.addAll(picked);
                                                _controller.toast(
                                                    'Found ${picked.length} document(s) in $folderName');
                                              } else {
                                                _controller.toast(
                                                    'No compatible documents (PDF/Images/TXT) in $folderName');
                                              }
                                            });
                                          }
                                        },
                                  icon:
                                      const Icon(Icons.add_to_drive, size: 16),
                                  label: const Text('Sync Folder'),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                  if (error != null) ...[
                    const SizedBox(height: 10),
                    Text(
                      error!,
                      style: TextStyle(
                        color: context.palette.danger,
                        fontSize: 12,
                      ),
                    ),
                  ],
                  const SizedBox(height: 14),
                  if (isUploading)
                    const Padding(
                        padding: EdgeInsets.only(bottom: 12),
                        child: LinearProgressIndicator()),
                  if (selected.isNotEmpty) ...[
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          'SELECTED FILES (${selected.length})',
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                            color: context.palette.mutedLight,
                            letterSpacing: 0.5,
                          ),
                        ),
                        if (!isUploading)
                          TextButton(
                            onPressed: () => refresh(() => selected.clear()),
                            style: TextButton.styleFrom(
                              padding: EdgeInsets.zero,
                              minimumSize: const Size(50, 24),
                              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                            ),
                            child: const Text('Clear all',
                                style: TextStyle(fontSize: 11)),
                          ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    ...selected.asMap().entries.map((entry) {
                      final idx = entry.key;
                      final pick = entry.value;
                      return Padding(
                        padding: const EdgeInsets.only(bottom: 6),
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 10, vertical: 8),
                          decoration: BoxDecoration(
                            color: context.palette.surfaceSubtle,
                            borderRadius: BorderRadius.circular(AppRadius.md),
                            border: Border.all(color: context.palette.line),
                          ),
                          child: Row(
                            children: [
                              Icon(
                                Icons.description_outlined,
                                color: context.palette.primary,
                                size: 20,
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      pick.name,
                                      style: const TextStyle(
                                          fontWeight: FontWeight.w600,
                                          fontSize: 13),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                    Text(
                                      '${(pick.size / 1024).toStringAsFixed(1)} KB · .${pick.extension}',
                                      style: TextStyle(
                                          fontSize: 11,
                                          color: context.palette.muted),
                                    ),
                                  ],
                                ),
                              ),
                              StatusBadge(label: pick.status),
                              const SizedBox(width: 6),
                              IconButton(
                                icon: const Icon(Icons.close, size: 16),
                                onPressed: isUploading
                                    ? null
                                    : () =>
                                        refresh(() => selected.removeAt(idx)),
                              ),
                            ],
                          ),
                        ),
                      );
                    }),
                  ],
                ],
              ),
            ),
          ),
          actions: [
            TextButton(
              onPressed: isUploading ? null : () => Navigator.pop(context),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: selected.isEmpty || isUploading
                  ? null
                  : () async {
                      refresh(() => isUploading = true);
                      int successCount = 0;
                      for (final p in selected) {
                        refresh(() => p.status = 'Uploading...');
                        try {
                          Doc? doc;
                          if (p.bytes != null && p.bytes!.isNotEmpty) {
                            doc = await _controller.uploadDocumentBytes(
                              p.bytes!,
                              p.name,
                            );
                          } else if (p.path != null && p.path!.isNotEmpty) {
                            doc = await _controller.uploadDocumentFile(
                              p.path!,
                              fileName: p.name,
                            );
                          } else {
                            refresh(() => p.status = 'Failed');
                            _controller.toast(
                                'Cannot read file "${p.name}". Please pick it again.',
                                error: true);
                            continue;
                          }

                          if (doc != null) {
                            refresh(() => p.status = doc!.status);
                            successCount++;
                          } else {
                            refresh(() => p.status = 'Failed');
                          }
                        } catch (e) {
                          refresh(() => p.status = 'Failed');
                          _controller.toast('Error uploading ${p.name}: $e',
                              error: true);
                        }
                      }
                      if (context.mounted) {
                        Navigator.pop(context);
                      }
                      _controller.toast('$successCount document(s) uploaded.');
                    },
              child: isUploading
                  ? SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: context.palette.surface,
                      ),
                    )
                  : Text('Process ${selected.length} File(s)'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _reviewText(Doc d) async {
    final text = TextEditingController(text: d.text);

    final saved = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Review Extracted OCR Text: ${d.name}'),
        content: SizedBox(
          width: 880,
          height: 520,
          child: Flex(
            direction: MediaQuery.sizeOf(context).width < 740
                ? Axis.vertical
                : Axis.horizontal,
            children: [
              // Document Preview Panel
              Expanded(
                child: Container(
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: context.palette.surfaceSubtle,
                    borderRadius: BorderRadius.circular(AppRadius.md),
                    border: Border.all(color: context.palette.line),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        d.name,
                        style: const TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 13),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      const Divider(height: 14),
                      Expanded(
                        child: (d.id.isNotEmpty && d.isImage)
                            ? ClipRRect(
                                borderRadius:
                                    BorderRadius.circular(AppRadius.sm),
                                child: InteractiveViewer(
                                  minScale: 1.0,
                                  maxScale: 4.0,
                                  child: Center(
                                    child: Image.network(
                                      '${ApiConfig.baseUrl}/documents/${d.id}/file',
                                      headers:
                                          _controller.currentSession?.token !=
                                                  null
                                              ? {
                                                  'Authorization':
                                                      'Bearer ${_controller.currentSession!.token}'
                                                }
                                              : null,
                                      fit: BoxFit.contain,
                                      errorBuilder: (_, __, ___) =>
                                          _buildSimulatedLines(),
                                    ),
                                  ),
                                ),
                              )
                            : Container(
                                padding: const EdgeInsets.all(12),
                                decoration: BoxDecoration(
                                  color: context.palette.surface,
                                  borderRadius:
                                      BorderRadius.circular(AppRadius.sm),
                                  border:
                                      Border.all(color: context.palette.line),
                                ),
                                child: SingleChildScrollView(
                                  child: SelectableText(
                                    d.text.replaceAll(
                                        RegExp(r'[\uf000-\uf8ff]'), '•'),
                                    style: TextStyle(
                                        fontSize: 12,
                                        height: 1.5,
                                        color: context.palette.ink),
                                  ),
                                ),
                              ),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        'Original Document Preview (Scroll/Pinch to Zoom)',
                        style: TextStyle(
                          fontSize: 10.5,
                          color: context.palette.muted,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(width: 16, height: 16),
              // Text Correction Editor
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      'EDITABLE EXTRACTED TEXT',
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        color: context.palette.mutedLight,
                        letterSpacing: 0.5,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Expanded(
                      child: TextField(
                        controller: text,
                        maxLines: null,
                        expands: true,
                        style: const TextStyle(
                          fontFamily: 'Consolas, monospace',
                          fontSize: 13,
                          height: 1.6,
                        ),
                        decoration: const InputDecoration(
                          hintText: 'Extracted text...',
                        ),
                      ),
                    ),
                    const SizedBox(height: 10),
                    const NoticeBanner(
                      message:
                          'Saving corrected text updates the search index and recalculates entity links.',
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Save Verified Text'),
          ),
        ],
      ),
    );

    if (saved == true) {
      _controller.saveDocText(d, text.text);
    }
    text.dispose();
  }

  Widget _buildSimulatedLines() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: List.generate(
        8,
        (i) => Container(
          height: 6,
          width: i % 2 == 0 ? 210 : 250,
          margin: const EdgeInsets.only(bottom: 10),
          decoration: BoxDecoration(
            color: i == 2 ? context.palette.warningBg : context.palette.line,
            borderRadius: BorderRadius.circular(3),
            border: i == 2 ? Border.all(color: context.palette.warning) : null,
          ),
        ),
      ),
    );
  }

  Future<void> _editDoc(Doc d) async {
    final name = TextEditingController(text: d.name);
    final type = TextEditingController(text: d.type);
    final authority = TextEditingController(text: d.author);
    final expiry = TextEditingController(
      text: d.expiry == null
          ? ''
          : '${d.expiry!.year}-${d.expiry!.month.toString().padLeft(2, '0')}-${d.expiry!.day.toString().padLeft(2, '0')}',
    );
    var category = WorkspaceController.categories.contains(d.category)
        ? d.category
        : 'Other';

    final saved = await showDialog<bool>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, refresh) => AlertDialog(
          title: const Text('Edit Document Details'),
          content: SizedBox(
            width: 520,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: name,
                  decoration: const InputDecoration(labelText: 'Document Name'),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  initialValue: category,
                  decoration: const InputDecoration(labelText: 'Category'),
                  items: WorkspaceController.categories
                      .map((c) => DropdownMenuItem(value: c, child: Text(c)))
                      .toList(),
                  onChanged: (v) => refresh(() => category = v ?? category),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: type,
                  decoration: const InputDecoration(labelText: 'Document Type'),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: authority,
                  decoration:
                      const InputDecoration(labelText: 'Issuing Authority'),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: expiry,
                  decoration: const InputDecoration(
                    labelText: 'Expiry Date (YYYY-MM-DD)',
                    hintText: '2027-04-18',
                  ),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Save Details'),
            ),
          ],
        ),
      ),
    );

    if (saved == true) {
      _controller.saveDocDetails(
        d,
        name: name.text.trim(),
        category: category,
        type: type.text.trim(),
        author: authority.text.trim(),
        expiryString: expiry.text.trim(),
      );
    }

    name.dispose();
    type.dispose();
    authority.dispose();
    expiry.dispose();
  }

  Future<void> _newGoal() async {
    final title = TextEditingController();
    final desc = TextEditingController();
    final itemControllers = <TextEditingController>[
      TextEditingController(text: 'Identity document'),
    ];

    final saved = await showDialog<bool>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, refresh) => AlertDialog(
          title: const Text('Create New Goal'),
          content: SizedBox(
            width: 520,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                TextField(
                  controller: title,
                  decoration: const InputDecoration(
                    labelText: 'Goal Title',
                    hintText: 'e.g. Renew Passport or Apply for Visa',
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: desc,
                  decoration: const InputDecoration(
                    labelText: 'Description (optional)',
                  ),
                ),
                const SizedBox(height: 16),
                Text(
                  'REQUIRED DOCUMENTS CHECKLIST',
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w700,
                    color: context.palette.mutedLight,
                    letterSpacing: 0.5,
                  ),
                ),
                const SizedBox(height: 8),
                ...List.generate(itemControllers.length, (i) {
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: itemControllers[i],
                            decoration: InputDecoration(
                              labelText: 'Document Requirement ${i + 1}',
                              isDense: true,
                            ),
                          ),
                        ),
                        if (itemControllers.length > 1)
                          IconButton(
                            icon: const Icon(Icons.delete_outline, size: 18),
                            onPressed: () => refresh(
                              () => itemControllers.removeAt(i),
                            ),
                          ),
                      ],
                    ),
                  );
                }),
                TextButton.icon(
                  onPressed: () => refresh(
                    () => itemControllers.add(TextEditingController()),
                  ),
                  icon: const Icon(Icons.add, size: 16),
                  label: const Text('Add Document Requirement'),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Create Goal'),
            ),
          ],
        ),
      ),
    );

    if (saved == true && title.text.trim().isNotEmpty) {
      final items = itemControllers
          .where((c) => c.text.trim().isNotEmpty)
          .map((c) => GoalItem(c.text.trim()))
          .toList();

      _controller.goals.add(
        Goal(title.text.trim(), items, description: desc.text.trim()),
      );
      _controller.notify();
      _controller.toast('Goal "${title.text.trim()}" created.');
    }

    title.dispose();
    desc.dispose();
    for (final c in itemControllers) {
      c.dispose();
    }
  }

  Future<void> _editGoal(Goal g) async {
    final title = TextEditingController(text: g.title);
    final desc = TextEditingController(text: g.description);

    final saved = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Edit Goal'),
        content: SizedBox(
          width: 500,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: title,
                decoration: const InputDecoration(labelText: 'Goal Title'),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: desc,
                decoration: const InputDecoration(labelText: 'Description'),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Save Changes'),
          ),
        ],
      ),
    );

    if (saved == true) {
      g.title = title.text.trim();
      g.description = desc.text.trim();
      _controller.notify();
      _controller.toast('Goal updated.');
    }
    title.dispose();
    desc.dispose();
  }

  Future<void> _deleteGoal(Goal g) async {
    final confirm = await _confirm(
      'Delete Goal',
      'Are you sure you want to delete "${g.title}"? Your documents will remain safe in the library.',
      'Delete',
      danger: true,
    );
    if (confirm) {
      _controller.goals.remove(g);
      _controller.notify();
      _controller.toast('Goal deleted.');
    }
  }

  Future<bool> _confirm(
    String title,
    String message,
    String confirm, {
    bool danger = false,
  }) async =>
      await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(title),
          content: Text(message),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              style: danger
                  ? FilledButton.styleFrom(
                      backgroundColor: context.palette.danger,
                    )
                  : null,
              child: Text(confirm),
            ),
          ],
        ),
      ) ??
      false;

  Future<void> _permanentlyDelete(Doc d) async {
    final first = await _confirm(
      'Confirmation 1 of 2: Permanent Deletion',
      'This action will permanently delete "${d.name}". Are you sure you wish to proceed?',
      'Continue',
      danger: true,
    );
    if (!first) return;

    if (!mounted) return;
    final second = await _confirm(
      'Confirm permanent deletion',
      'Final confirmation: All file data, OCR text, and search vectors will be irrecoverably destroyed.',
      'Delete permanently',
      danger: true,
    );
    if (second) {
      _controller.docs.remove(d);
      if (_controller.selectedDoc == d) {
        _controller.page = 'Document Library';
      }
      _controller.notify();
      _controller.toast('Document permanently erased.');
    }
  }

  Future<void> _showNotifications() async {
    final alerts = _controller.expiryDocs
        .where((d) => _controller.expiryState(d) != 'Valid')
        .toList();

    await showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Notifications & Reminders'),
        content: SizedBox(
          width: 520,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const NoticeBanner(
                message:
                    'In-App Notification Center: Reminders notify you of upcoming and expired document deadlines.',
              ),
              const SizedBox(height: 12),
              if (alerts.isEmpty)
                Padding(
                  padding: EdgeInsets.symmetric(vertical: 24),
                  child: Center(
                    child: Text(
                      'No active expiry notifications. All documents are valid.',
                      style: TextStyle(color: context.palette.muted),
                    ),
                  ),
                )
              else
                ...alerts.map(
                  (d) => ListTile(
                    leading: Icon(
                      WorkspaceController.docIcon(d.category),
                      color: context.palette.primary,
                    ),
                    title: Text(
                      d.name,
                      style: const TextStyle(fontWeight: FontWeight.w600),
                    ),
                    subtitle: Text(
                      'Expires ${WorkspaceController.formatDate(d.expiry)}',
                    ),
                    trailing: StatusBadge(label: _controller.expiryState(d)),
                    onTap: () {
                      Navigator.pop(context);
                      _controller.openDoc(d);
                    },
                  ),
                ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Close'),
          ),
        ],
      ),
    );
  }

  void _resetDemo() async {
    final confirmed = await _confirm(
      'Reset Sample Workspace',
      'This will reset documents, goals, and accounts to the initial sample state.',
      'Reset Workspace',
      danger: true,
    );
    if (confirmed) {
      _controller.resetData();
      _controller.selectedDoc = null;
      _controller.page = _controller.admin ? 'Admin Overview' : 'Home';
      _controller.notify();
      _controller.toast('Sample workspace reset successfully.');
    }
  }

  // ─── Page Router ──────────────────────────────────────────────────────────────

  Widget _pageBody() {
    final page = _controller.page;
    switch (page) {
      case 'Home':
        return HomeScreen(
          controller: _controller,
          onUpload: _upload,
          onReviewText: _reviewText,
          onEditDoc: _editDoc,
          onNewGoal: _newGoal,
        );
      case 'Document Library':
      case 'Favourites':
      case 'Pinned Documents':
      case 'Hidden Documents':
      case 'Deleted Documents':
        return LibraryScreen(
          controller: _controller,
          mode: page,
          onUpload: _upload,
          onReviewText: _reviewText,
          onEditDoc: _editDoc,
          onPermanentlyDelete: _permanentlyDelete,
        );
      case 'Document Details':
        return DocumentDetailScreen(
          controller: _controller,
          onReviewText: _reviewText,
          onEditDoc: _editDoc,
          onPermanentlyDelete: _permanentlyDelete,
        );
      case 'Smart Search':
        return SearchScreen(controller: _controller);
      case 'AI Assistant':
        return AssistantScreen(controller: _controller, onUpload: _upload);
      case 'Life Canvas':
        return CanvasScreen(
          controller: _controller,
          onUpload: _upload,
        );
      case 'Goal Dashboard':
        return GoalsScreen(
          controller: _controller,
          onNewGoal: _newGoal,
          onEditGoal: _editGoal,
          onDeleteGoal: _deleteGoal,
          onAddDocument: _upload,
        );
      case 'Calendar':
        return CalendarScreen(
          controller: _controller,
          onReviewText: _reviewText,
          onEditDoc: _editDoc,
        );
      case 'Expiry Tracking':
        return ExpiryScreen(
          controller: _controller,
          onReviewText: _reviewText,
          onEditDoc: _editDoc,
        );
      case 'Admin Overview':
        return AdminOverviewScreen(
          controller: _controller,
          onIssueTap: (_) => _controller.go('Reported Issues'),
        );
      case 'Manage Accounts':
        return AccountsScreen(controller: _controller);
      case 'Reported Issues':
        return IssuesScreen(controller: _controller);
      case 'Usage & Service Health':
        return HealthScreen(controller: _controller);
      case 'Profile':
        return ProfileScreen(controller: _controller);
      case 'Settings':
        return SettingsScreen(
          controller: _controller,
          onShowNotifications: _showNotifications,
          onResetDemo: _resetDemo,
        );
      case 'Report Issue':
        return ReportIssueScreen(controller: _controller);
      default:
        return HomeScreen(
          controller: _controller,
          onUpload: _upload,
          onReviewText: _reviewText,
          onEditDoc: _editDoc,
          onNewGoal: _newGoal,
        );
    }
  }

  Widget _workspaceLayout(double w) {
    return CallbackShortcuts(
        bindings: {
          const SingleActivator(LogicalKeyboardKey.keyK, control: true):
              _quickSearch.requestFocus
        },
        child: Focus(
            autofocus: true,
            skipTraversal: true,
            child: Row(
              children: [
                if (w >= LayoutTokens.drawer)
                  NavSidebar(
                      controller: _controller,
                      collapsed: _collapsed ?? w < LayoutTokens.rail),
                Expanded(
                  child: Column(
                    children: [
                      Builder(
                          builder: (inner) => TopBar(
                                focusNode: _quickSearch,
                                onToggle: () {
                                  if (w < LayoutTokens.drawer) {
                                    Scaffold.of(inner).openDrawer();
                                  } else {
                                    setState(() => _collapsed =
                                        !(_collapsed ?? w < LayoutTokens.rail));
                                  }
                                },
                                controller: _controller,
                                onShowNotifications: _showNotifications,
                              )),
                      Expanded(
                        child: AnimatedSwitcher(
                          duration: context.reduceMotion
                              ? Duration.zero
                              : LayoutTokens.motion,
                          transitionBuilder: (child, animation) =>
                              FadeTransition(
                                  opacity: animation,
                                  child: SlideTransition(
                                      position: Tween<Offset>(
                                              begin: const Offset(0, .015),
                                              end: Offset.zero)
                                          .animate(animation),
                                      child: child)),
                          child: KeyedSubtree(
                            key: ValueKey(
                              '${_controller.page}-${_controller.selectedDoc?.id}',
                            ),
                            child: SizedBox.expand(child: _pageBody()),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            )));
  }

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
        builder: (context, box) => ScaffoldMessenger(
              key: _controller.messengerKey,
              child: Scaffold(
                drawer: _controller.signedIn &&
                        box.maxWidth < LayoutTokens.drawer
                    ? Drawer(
                        width: 224,
                        child: Builder(
                            builder: (drawerContext) => NavSidebar(
                                controller: _controller,
                                onNavigate: () =>
                                    Scaffold.of(drawerContext).closeDrawer())))
                    : null,
                body: _checkingSession
                    ? const SessionSplash()
                    : _controller.signedIn
                        ? _workspaceLayout(box.maxWidth)
                        : AuthScreen(
                            controller: _controller, adminOnly: _isAdminRoute),
              ),
            ));
  }
}
