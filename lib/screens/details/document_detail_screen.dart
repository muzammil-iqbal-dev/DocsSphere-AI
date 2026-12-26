import 'package:flutter/material.dart';
import '../../models/models.dart';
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
        .replaceAll(
            RegExp(r'[\uF0B7\uF0A7\uF076\uF0D8\uF0FC\uE000-\uF8FF]'), '•')
        .replaceAll('\uFFFD', '')
        .replaceAll(RegExp(r'\r\n?'), '\n')
        .replaceAll(RegExp(r'[ \t]+\n'), '\n')
        .replaceAll(RegExp(r'\n{3,}'), '\n\n')
        .trim();
  }

  Widget _buildPreviewCard(
    BuildContext context,
    WorkspaceController c,
    Doc d,
  ) {
    return AppCard(
      padding: const EdgeInsets.all(22),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        DocumentPreview(
            doc: d,
            token: c.currentSession?.token,
            onChanged: (updated) {
              d.text = updated.text;
              d.pages = updated.pages;
              d.pageCount = updated.pageCount;
              d.previewStatus = updated.previewStatus;
              d.category = updated.category;
              d.type = updated.type;
              d.author = updated.author;
              d.status = updated.status;
            }),
      ]),
    );
  }

  Widget _title(BuildContext context, String text,
          {Widget? trailing, IconData? icon}) =>
      Row(
        children: [
          if (icon != null) ...[
            Icon(icon, size: 18, color: context.palette.primary),
            const SizedBox(width: 8),
          ],
          Expanded(
            child: Text(
              text,
              style: TextStyle(
                fontSize: 17,
                fontWeight: FontWeight.w700,
                color: context.palette.ink,
              ),
            ),
          ),
          if (trailing != null) trailing,
        ],
      );

  Widget _detailField(BuildContext context, String label, String value) =>
      Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              width: 140,
              child: Text(
                label,
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w600,
                  color: context.palette.muted,
                ),
              ),
            ),
            Expanded(
              child: Text(
                value,
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  color: context.palette.ink,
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
              foregroundColor: context.palette.danger,
              side: BorderSide(color: context.palette.dangerBorder),
            ),
          ),
        ],
      );
    }

    // Compute related documents safely without hardcoded index assumptions
    final related = c.docs
        .where((other) {
          if (other.id == d.id || other.deleted) return false;
          return other.category == d.category ||
              (other.author.isNotEmpty && other.author == d.author);
        })
        .take(3)
        .toList();

    final expiry = d.expiry == null ? null : c.expiryState(d);

    // Keep the original alongside its metadata when the window allows.
    final left = AppCard(
      padding: const EdgeInsets.all(22),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _title(
            context,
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
                  'No extracted text is available. Check the processing status for details.',
            )
          else
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: context.palette.surfaceSubtle,
                borderRadius: BorderRadius.circular(AppRadius.md),
                border: Border.all(color: context.palette.line),
              ),
              child: SelectableText(
                _cleanDisplayText(d.text),
                style: TextStyle(
                  height: 1.65,
                  color: context.palette.inkSubtle,
                  fontSize: 13.5,
                  fontFamily: 'Segoe UI',
                ),
              ),
            ),
        ],
      ),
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
                context,
                'Document metadata',
                icon: Icons.info_outline,
                trailing: IconButton(
                  tooltip: 'Edit metadata',
                  icon: const Icon(Icons.edit_outlined, size: 18),
                  onPressed: () => onEditDoc?.call(d),
                ),
              ),
              const SizedBox(height: 14),
              _detailField(context, 'Document type', d.type),
              _detailField(context, 'Category', d.category),
              _detailField(
                context,
                'Issuing authority',
                d.author.isEmpty ? 'Not identified' : d.author,
              ),
              _detailField(
                context,
                'Date added',
                WorkspaceController.formatDate(d.added),
              ),
              _detailField(
                context,
                'Expiry date',
                WorkspaceController.formatDate(d.expiry),
              ),
              if (expiry != null) ...[
                const SizedBox(height: 8),
                Row(
                  children: [
                    Text(
                      'Expiry Status:',
                      style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                        color: context.palette.muted,
                      ),
                    ),
                    const SizedBox(width: 8),
                    StatusBadge(label: expiry),
                  ],
                ),
              ],
              const SizedBox(height: 14),
              Text(
                'SUMMARY',
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  color: context.palette.mutedLight,
                  letterSpacing: 0.5,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                d.summary,
                style: TextStyle(
                  color: context.palette.inkSubtle,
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
              _title(context, 'Document actions', icon: Icons.tune_outlined),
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
                  color: d.pinned ? context.palette.primary : null,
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
                icon: Icon(
                  Icons.delete_outline,
                  color: context.palette.danger,
                ),
                label: Text(
                  'Move to Deleted',
                  style: TextStyle(color: context.palette.danger),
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
                  context,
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
                      color: context.palette.primary,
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
      description: 'Review the original file, extracted text and details.',
      content: [
        LayoutBuilder(
          builder: (context, box) => box.maxWidth > 950
              ? Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                        flex: 3,
                        child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              _buildPreviewCard(context, c, d),
                              const SizedBox(height: 16),
                              left
                            ])),
                    const SizedBox(width: 16),
                    Expanded(flex: 2, child: right),
                  ],
                )
              : Column(children: [
                  _buildPreviewCard(context, c, d),
                  const SizedBox(height: 16),
                  left,
                  const SizedBox(height: 16),
                  right
                ]),
        ),
      ],
      actions: [
        OutlinedButton.icon(
          onPressed: () => c.go('Document Library'),
          icon: const Icon(Icons.arrow_back, size: 16),
          label: const Text('Back to Library'),
        ),
        OutlinedButton.icon(
          onPressed: () => c.revealDocLocation(d.id, doc: d),
          icon: const Icon(Icons.folder_open_outlined, size: 16),
          label: const Text('Show in Folder'),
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
}
