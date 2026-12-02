import 'package:flutter/material.dart';
import '../../models/models.dart';
import '../../services/api_config.dart';
import '../../theme/app_theme.dart';
import '../../widgets/app_components.dart';
import '../../widgets/page_shell.dart';
import '../../workspace/workspace_controller.dart';
import '../library/library_screen.dart';
import '../../widgets/document_preview.dart';

/// Document detail screen with original simulated preview, OCR text view, metadata, and lifecycle actions.
class DocumentDetailScreen extends StatelessWidget {
  final WorkspaceController controller;
  final void Function(Doc doc)? onReviewText;
  final void Function(Doc doc)? onEditDoc;
  final void Function(Doc doc)? onPermanentlyDelete;

  const DocumentDetailScreen({
    super.key,
    required this.controller,
    this.onReviewText,
    this.onEditDoc,
    this.onPermanentlyDelete,
  });

  static String _cleanDisplayText(String raw) {
    if (raw.isEmpty) return '';
    return raw
        .replaceAll(RegExp(r'[\uF0B7\uF0A7\uF076\uF0D8\uF0FC\uE000-\uF8FF]'), '•')
        .replaceAll('\uFFFD', '')
        .replaceAll(RegExp(r'\r\n?'), '\n')
        .replaceAll(RegExp(r'[ \t]+\n'), '\n')
        .replaceAll(RegExp(r'\n{3,}'), '\n\n')
        .trim();
  }

  static String _formatSize(int bytes) {
    if (bytes <= 0) return '';
    if (bytes < 1024) return '$bytes B';
    if (bytes < 1024 * 1024) return '${(bytes / 1024).toStringAsFixed(1)} KB';
    return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
  }

  static String _fileBadge(Doc d) {
    final target = (d.originalName.isNotEmpty ? d.originalName : d.name).toLowerCase();
    final dot = target.lastIndexOf('.');
    if (dot != -1 && dot < target.length - 1) {
      return target.substring(dot + 1).toUpperCase();
    }
    if (d.mimeType.contains('/')) {
      return d.mimeType.split('/').last.toUpperCase();
    }
    return d.isImage ? 'IMAGE' : 'DOC';
  }

  void _openFullScreenPreview(
    BuildContext context,
    WorkspaceController c,
    Doc d,
  ) {
    final token = c.currentSession?.token;
    final cleanText = _cleanDisplayText(d.text);
    showDialog<void>(
      context: context,
      builder: (ctx) => Dialog(
        insetPadding: const EdgeInsets.all(24),
        backgroundColor: Colors.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.lg),
        ),
        child: SizedBox(
          width: 960,
          height: 680,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 14, 14, 12),
                child: Row(
                  children: [
                    Icon(
                      WorkspaceController.docIcon(d.category),
                      color: AppColors.primary,
                      size: 20,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        d.name,
                        style: const TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 16,
                          color: AppColors.ink,
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    IconButton(
                      onPressed: () => Navigator.pop(ctx),
                      icon: const Icon(Icons.close),
                      tooltip: 'Close preview',
                    ),
                  ],
                ),
              ),
              const Divider(height: 1),
              Expanded(
                child: Container(
                  color: const Color(0xFFF1F5F9),
                  padding: const EdgeInsets.all(20),
                  child: (d.id.isNotEmpty && d.isImage)
                      ? InteractiveViewer(
                          minScale: 0.8,
                          maxScale: 5.0,
                          child: Center(
                            child: Image.network(
                              '${ApiConfig.baseUrl}/documents/${d.id}/file',
                              headers: token != null
                                  ? {'Authorization': 'Bearer $token'}
                                  : null,
                              fit: BoxFit.contain,
                              errorBuilder: (_, __, ___) => _buildTextSheet(d, cleanText, compact: false),
                            ),
                          ),
                        )
                      : _buildTextSheet(d, cleanText, compact: false),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildPreviewCard(
    BuildContext context,
    WorkspaceController c,
    Doc d,
  ) {
    return AppCard(
      padding: const EdgeInsets.all(22),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        _title('Document preview', icon: Icons.visibility_outlined),
        const SizedBox(height: 12),
        DocumentPreview(doc: d, token: c.currentSession?.token, onChanged: (updated) {
          d.text = updated.text;
          d.pages = updated.pages;
          d.category = updated.category;
          d.type = updated.type;
          d.author = updated.author;
          d.status = updated.status;
        }),
      ]),
    );
    final token = c.currentSession?.token;
    final cleanText = _cleanDisplayText(d.text);
    final sizeLabel = _formatSize(d.size);
    final badge = _fileBadge(d);

    return AppCard(
      padding: const EdgeInsets.all(22),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _title(
            'Document preview',
            icon: Icons.visibility_outlined,
            trailing: Wrap(
              spacing: 8,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                StatusBadge(label: c.effectiveStatus(d)),
                OutlinedButton.icon(
                  onPressed: () => _openFullScreenPreview(context, c, d),
                  icon: const Icon(Icons.open_in_full_rounded, size: 15),
                  label: const Text('Expand'),
                  style: OutlinedButton.styleFrom(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                    minimumSize: Size.zero,
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    textStyle: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
          Container(
            width: double.infinity,
            constraints: const BoxConstraints(minHeight: 340, maxHeight: 460),
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              gradient: const LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [Color(0xFFF8FAFC), Color(0xFFEEF3F9)],
              ),
              borderRadius: BorderRadius.circular(AppRadius.md),
              border: Border.all(color: AppColors.line),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: AppColors.primaryPale,
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: Text(
                        badge,
                        style: const TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w700,
                          color: AppColors.primary,
                          letterSpacing: 0.4,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        d.originalName.isNotEmpty ? d.originalName : d.name,
                        style: const TextStyle(
                          fontSize: 12,
                          color: AppColors.muted,
                          fontWeight: FontWeight.w500,
                        ),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    if (sizeLabel.isNotEmpty)
                      Text(
                        sizeLabel,
                        style: const TextStyle(fontSize: 11.5, color: AppColors.muted),
                      ),
                  ],
                ),
                const SizedBox(height: 12),
                Expanded(
                  child: (d.id.isNotEmpty && d.isImage)
                      ? ClipRRect(
                          borderRadius: BorderRadius.circular(AppRadius.sm),
                          child: Container(
                            color: Colors.white,
                            child: InteractiveViewer(
                              minScale: 1.0,
                              maxScale: 4.0,
                              child: Center(
                                child: Image.network(
                                  '${ApiConfig.baseUrl}/documents/${d.id}/file',
                                  headers: token != null
                                      ? {'Authorization': 'Bearer $token'}
                                      : null,
                                  fit: BoxFit.contain,
                                  loadingBuilder: (ctx, child, progress) {
                                    if (progress == null) return child;
                                    return const Center(
                                      child: CircularProgressIndicator(strokeWidth: 2),
                                    );
                                  },
                                  errorBuilder: (_, __, ___) =>
                                      _buildTextSheet(d, cleanText, compact: true),
                                ),
                              ),
                            ),
                          ),
                        )
                      : _buildTextSheet(d, cleanText, compact: true),
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    const Icon(Icons.verified_user_outlined, size: 14, color: AppColors.primary),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        d.isImage
                            ? 'Scroll or pinch to zoom · Click Expand for full inspection'
                            : 'Formatted document sheet · Original file protected in vault',
                        style: const TextStyle(fontSize: 11.5, color: AppColors.muted),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildTextSheet(Doc d, String cleanText, {required bool compact}) {
    return Container(
      width: double.infinity,
      padding: EdgeInsets.all(compact ? 18 : 26),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(AppRadius.sm),
        border: Border.all(color: AppColors.line),
        boxShadow: AppShadows.subtle,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                padding: const EdgeInsets.all(7),
                decoration: BoxDecoration(
                  color: AppColors.primaryPale,
                  borderRadius: BorderRadius.circular(AppRadius.sm),
                ),
                child: Icon(
                  WorkspaceController.docIcon(d.category),
                  size: 16,
                  color: AppColors.primary,
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      d.name,
                      style: const TextStyle(
                        fontWeight: FontWeight.w700,
                        fontSize: 14.5,
                        color: AppColors.ink,
                      ),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    Text(
                      d.author.isNotEmpty ? '${d.type} · ${d.author}' : d.type,
                      style: const TextStyle(fontSize: 12, color: AppColors.muted),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ],
                ),
              ),
            ],
          ),
          const Divider(height: 20),
          Expanded(
            child: cleanText.isEmpty
                ? SingleChildScrollView(child: _buildSimulatedLines())
                : SingleChildScrollView(
                    child: SelectableText(
                      cleanText,
                      style: TextStyle(
                        fontSize: compact ? 13 : 14,
                        height: 1.65,
                        color: AppColors.inkSubtle,
                      ),
                    ),
                  ),
          ),
        ],
      ),
    );
  }

  Widget _title(String text, {Widget? trailing, IconData? icon}) => Row(
        children: [
          if (icon != null) ...[
            Icon(icon, size: 18, color: AppColors.primary),
            const SizedBox(width: 8),
          ],
          Expanded(
            child: Text(
              text,
              style: const TextStyle(
                fontSize: 15.5,
                fontWeight: FontWeight.w700,
                color: AppColors.ink,
              ),
            ),
          ),
          if (trailing != null) trailing,
        ],
      );

  Widget _detailField(String label, String value) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              width: 140,
              child: Text(
                label,
                style: const TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w600,
                  color: AppColors.muted,
                ),
              ),
            ),
            Expanded(
              child: Text(
                value,
                style: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  color: AppColors.ink,
                ),
              ),
            ),
          ],
        ),
      );

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final d = c.selectedDoc;
    if (d == null) return LibraryScreen(controller: c);

    if (d.deleted) {
      return PageShell(
        title: d.name,
        description: 'This document is in Deleted Documents.',
        content: const [
          NoticeBanner(
            message:
                'Restore it to return it to the library, search, expiry tracking and matching goal checklists.',
          ),
        ],
        actions: [
          OutlinedButton.icon(
            onPressed: () => c.restore(d),
            icon: const Icon(Icons.restore, size: 16),
            label: const Text('Restore'),
          ),
          OutlinedButton.icon(
            onPressed: () => onPermanentlyDelete?.call(d),
            icon: const Icon(Icons.delete_forever_outlined, size: 16),
            label: const Text('Delete permanently'),
            style: OutlinedButton.styleFrom(
              foregroundColor: AppColors.danger,
              side: const BorderSide(color: AppColors.dangerBorder),
            ),
          ),
        ],
      );
    }

    // Compute related documents safely without hardcoded index assumptions
    final related = c.docs.where((other) {
      if (other.id == d.id || other.deleted) return false;
      return other.category == d.category ||
          (other.author.isNotEmpty && other.author == d.author);
    }).take(3).toList();

    final expiry = d.expiry == null ? null : c.expiryState(d);

    // Left Column: Original simulated document preview & OCR Text
    final left = Column(
      children: [
        _buildPreviewCard(context, c, d),
        const SizedBox(height: 16),
        AppCard(
          padding: const EdgeInsets.all(22),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _title(
                'Extracted OCR text',
                icon: Icons.text_snippet_outlined,
                trailing: TextButton.icon(
                  onPressed: () => onReviewText?.call(d),
                  icon: const Icon(Icons.edit_note, size: 18),
                  label: Text(
                    d.status == 'Needs Review'
                        ? 'Review & correct text'
                        : 'Edit text',
                  ),
                ),
              ),
              const SizedBox(height: 12),
              if (d.text.isEmpty)
                const NoticeBanner(
                  message:
                      'No extracted text is available. The file is preserved while background OCR processing waits for a connected service.',
                )
              else
                Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: AppColors.surfaceSubtle,
                    borderRadius: BorderRadius.circular(AppRadius.md),
                    border: Border.all(color: AppColors.line),
                  ),
                  child: SelectableText(
                    _cleanDisplayText(d.text),
                    style: const TextStyle(
                      height: 1.65,
                      color: AppColors.inkSubtle,
                      fontSize: 13.5,
                      fontFamily: 'Consolas, monospace',
                    ),
                  ),
                ),
            ],
          ),
        ),
      ],
    );

    // Right Column: Key Details, Warnings, Lifecycle actions
    final right = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AppCard(
          padding: const EdgeInsets.all(22),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _title(
                'Document metadata',
                icon: Icons.info_outline,
                trailing: IconButton(
                  tooltip: 'Edit metadata',
                  icon: const Icon(Icons.edit_outlined, size: 18),
                  onPressed: () => onEditDoc?.call(d),
                ),
              ),
              const SizedBox(height: 14),
              _detailField('Document type', d.type),
              _detailField('Category', d.category),
              _detailField(
                'Issuing authority',
                d.author.isEmpty ? 'Not identified' : d.author,
              ),
              _detailField(
                'Date added',
                WorkspaceController.formatDate(d.added),
              ),
              _detailField(
                'Expiry date',
                WorkspaceController.formatDate(d.expiry),
              ),
              if (expiry != null) ...[
                const SizedBox(height: 8),
                Row(
                  children: [
                    const Text(
                      'Expiry Status:',
                      style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                        color: AppColors.muted,
                      ),
                    ),
                    const SizedBox(width: 8),
                    StatusBadge(label: expiry),
                  ],
                ),
              ],
              const SizedBox(height: 14),
              const Text(
                'SUMMARY',
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  color: AppColors.mutedLight,
                  letterSpacing: 0.5,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                d.summary,
                style: const TextStyle(
                  color: AppColors.inkSubtle,
                  height: 1.5,
                  fontSize: 13,
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        AppCard(
          padding: const EdgeInsets.all(22),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _title('Document actions', icon: Icons.tune_outlined),
              const SizedBox(height: 12),
              OutlinedButton.icon(
                onPressed: () => c.toggleFavorite(d),
                icon: Icon(
                  d.favorite ? Icons.star : Icons.star_border,
                  color: d.favorite ? const Color(0xFFE5A100) : null,
                ),
                label: Text(
                  d.favorite ? 'Remove from Favourites' : 'Add to Favourites',
                ),
              ),
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: () => c.togglePin(d),
                icon: Icon(
                  d.pinned ? Icons.push_pin : Icons.push_pin_outlined,
                  color: d.pinned ? AppColors.primary : null,
                ),
                label: Text(d.pinned ? 'Unpin Document' : 'Pin to Top'),
              ),
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: () => c.hide(d),
                icon: const Icon(Icons.visibility_off_outlined),
                label: const Text('Hide from Library'),
              ),
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: () => c.delete(d),
                icon: const Icon(
                  Icons.delete_outline,
                  color: AppColors.danger,
                ),
                label: const Text(
                  'Move to Deleted',
                  style: TextStyle(color: AppColors.danger),
                ),
              ),
            ],
          ),
        ),
        if (related.isNotEmpty) ...[
          const SizedBox(height: 16),
          AppCard(
            padding: const EdgeInsets.all(22),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _title(
                  'Connected documents',
                  icon: Icons.hub_outlined,
                  trailing: TextButton(
                    onPressed: () => c.go('Life Canvas'),
                    child: const Text('View map →'),
                  ),
                ),
                const SizedBox(height: 10),
                ...related.map(
                  (rel) => ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: Icon(
                      WorkspaceController.docIcon(rel.category),
                      color: AppColors.primary,
                    ),
                    title: Text(
                      rel.name,
                      style: const TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    subtitle: Text(
                      rel.category,
                      style: const TextStyle(fontSize: 11),
                    ),
                    trailing: const Icon(Icons.chevron_right, size: 18),
                    onTap: () => c.openDoc(rel),
                  ),
                ),
              ],
            ),
          ),
        ],
      ],
    );

    return PageShell(
      title: d.name,
      description:
          'Document inspection workspace with verified original and extracted text.',
      content: [
        LayoutBuilder(
          builder: (context, box) => box.maxWidth > 950
              ? Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(flex: 3, child: left),
                    const SizedBox(width: 16),
                    Expanded(flex: 2, child: right),
                  ],
                )
              : Column(children: [left, const SizedBox(height: 16), right]),
        ),
      ],
      actions: [
        OutlinedButton.icon(
          onPressed: () => c.go('Document Library'),
          icon: const Icon(Icons.arrow_back, size: 16),
          label: const Text('Back to Library'),
        ),
        FilledButton.icon(
          onPressed: () => onEditDoc?.call(d),
          icon: const Icon(Icons.edit, size: 16),
          label: const Text('Edit Details'),
        ),
      ],
      categoryBadge: d.category,
    );
  }

  Widget _buildSimulatedLines() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: List.generate(
        6,
        (i) => Container(
          height: 7,
          width: i % 3 == 0 ? 210 : 250,
          margin: const EdgeInsets.only(bottom: 10),
          decoration: BoxDecoration(
            color: const Color(0xFFE8EEF5),
            borderRadius: BorderRadius.circular(3),
          ),
        ),
      ),
    );
  }
}
