import 'package:flutter/material.dart';
import '../models/doc.dart';
import '../theme/app_theme.dart';
import '../workspace/workspace_controller.dart';
import 'app_components.dart';
import 'expiry_badge.dart';
import 'visuals.dart';

/// Row representation of a document with actions, icon, category, and status badge.
class DocRow extends StatelessWidget {
  final Doc doc;
  final WorkspaceController controller;
  final bool showReview, attention;
  final bool restore;
  final bool hidden;
  final void Function(Doc doc)? onReviewText;
  final void Function(Doc doc)? onEditDoc;

  const DocRow({
    super.key,
    required this.doc,
    required this.controller,
    this.showReview = false,
    this.attention = false,
    this.restore = false,
    this.hidden = false,
    this.onReviewText,
    this.onEditDoc,
    this.onPermanentlyDelete,
  });

  final void Function(Doc doc)? onPermanentlyDelete;

  void _handleDocAction(String action) {
    switch (action) {
      case 'Open':
        controller.openDoc(doc);
        break;
      case 'Edit':
        onEditDoc?.call(doc);
        break;
      case 'Favorite':
        controller.toggleFavorite(doc);
        break;
      case 'Pin':
        controller.togglePin(doc);
        break;
      case 'Hide':
        if (doc.hidden) {
          controller.unhide(doc);
        } else {
          controller.hide(doc);
        }
        break;
      case 'Delete':
        controller.delete(doc);
        break;
      case 'Restore':
        controller.restore(doc);
        break;
      case 'Delete permanently':
      case 'DeletePermanently':
        onPermanentlyDelete?.call(doc);
        break;
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = doc;
    return LayoutBuilder(
      builder: (context, constraints) {
        final wideLayout = constraints.maxWidth > 540;
        return Padding(
          padding: EdgeInsets.zero,
          child: Material(
            color: Colors.transparent,
            borderRadius: BorderRadius.circular(AppRadius.md),
            child: InkWell(
              onTap: () => controller.openDoc(d),
              borderRadius: BorderRadius.circular(AppRadius.md),
              child: Container(
                constraints:
                    BoxConstraints(minHeight: context.shortWindow ? 61 : 71),
                padding: EdgeInsets.symmetric(
                    horizontal: wideLayout ? 18 : 10, vertical: 6),
                decoration: BoxDecoration(
                  border: Border(top: BorderSide(color: context.palette.line)),
                ),
                child: Row(
                  children: [
                    if (attention)
                      IconTile(showReview ? Icons.edit_note : Icons.schedule,
                          tint: showReview
                              ? context.palette.warning
                              : context.palette.danger,
                          size: 36)
                    else
                      FileMark(d, width: wideLayout ? 31 : 26),
                    SizedBox(width: wideLayout ? 14 : 9),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Flexible(
                                child: Text(
                                  d.name,
                                  style: TextStyle(
                                    fontWeight: FontWeight.w600,
                                    fontSize: 14,
                                    color: context.palette.ink,
                                  ),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                              if (d.pinned) ...[
                                const SizedBox(width: 6),
                                Icon(
                                  Icons.push_pin,
                                  size: 14,
                                  color: context.palette.primary,
                                ),
                              ],
                              if (d.favorite && !wideLayout) ...[
                                const SizedBox(width: 4),
                                const Icon(
                                  Icons.star,
                                  size: 14,
                                  color: Color(0xFFE5A100),
                                ),
                              ],
                            ],
                          ),
                          const SizedBox(height: 2),
                          Text(
                            attention
                                ? (showReview
                                    ? 'Review extracted text'
                                    : '${controller.expiryState(d)} · ${WorkspaceController.formatDate(d.expiry)}')
                                : controller.page == 'Home'
                                    ? '${d.category} · ${WorkspaceController.formatDate(d.added)}'
                                    : '${d.category} · ${d.author.isEmpty ? d.type : d.author} · Added ${WorkspaceController.formatDate(d.added)}',
                            style: TextStyle(
                              fontSize: 12,
                              color: context.palette.muted,
                            ),
                            maxLines: wideLayout ? 1 : 2,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 12),
                    if (d.expiry != null &&
                        !showReview &&
                        constraints.maxWidth > 740 &&
                        !attention) ...[
                      ExpiryBadge(doc: d, controller: controller),
                      const SizedBox(width: 10),
                    ],
                    if (!attention && constraints.maxWidth > 330)
                      StatusBadge(
                          label: controller.effectiveStatus(d), compact: true),
                    if (wideLayout && !restore && !hidden)
                      IconButton(
                          tooltip: d.favorite
                              ? 'Remove from Favorites'
                              : 'Add to Favorites',
                          onPressed: () => controller.toggleFavorite(d),
                          icon: Icon(
                              d.favorite ? Icons.star : Icons.star_border,
                              size: 19,
                              color: d.favorite
                                  ? context.palette.gold
                                  : context.palette.muted)),
                    if (showReview) ...[
                      const SizedBox(width: 4),
                      IconButton(
                        tooltip: 'Review OCR text',
                        icon: const Icon(Icons.rate_review_outlined, size: 18),
                        onPressed: () => onReviewText?.call(d),
                        style: IconButton.styleFrom(
                          minimumSize: const Size(32, 32),
                          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        ),
                      ),
                    ],
                    if (restore) ...[
                      const SizedBox(width: 4),
                      IconButton(
                        tooltip: 'Restore',
                        icon: const Icon(Icons.restore, size: 18),
                        onPressed: () => controller.restore(d),
                        style: IconButton.styleFrom(
                          minimumSize: const Size(32, 32),
                          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        ),
                      ),
                    ],
                    if (hidden) ...[
                      const SizedBox(width: 4),
                      IconButton(
                        tooltip: 'Unhide',
                        icon: const Icon(Icons.visibility, size: 18),
                        onPressed: () => controller.unhide(d),
                        style: IconButton.styleFrom(
                          minimumSize: const Size(32, 32),
                          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        ),
                      ),
                    ],
                    const SizedBox(width: 6),
                    PopupMenuButton<String>(
                      tooltip: (d.deleted || restore)
                          ? 'Deleted document actions'
                          : 'Document actions',
                      onSelected: _handleDocAction,
                      itemBuilder: (_) => (d.deleted || restore)
                          ? [
                              const PopupMenuItem(
                                value: 'Restore',
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Icon(Icons.restore, size: 16),
                                    SizedBox(width: 8),
                                    Flexible(child: Text('Restore to Library')),
                                  ],
                                ),
                              ),
                              PopupMenuItem(
                                value: 'Delete permanently',
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Icon(
                                      Icons.delete_forever,
                                      size: 16,
                                      color: context.palette.danger,
                                    ),
                                    SizedBox(width: 8),
                                    Flexible(
                                      child: Text(
                                        'Delete permanently',
                                        style: TextStyle(
                                            color: context.palette.danger),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ]
                          : [
                              const PopupMenuItem(
                                value: 'Open',
                                child: Row(
                                  children: [
                                    Icon(Icons.open_in_new, size: 16),
                                    SizedBox(width: 8),
                                    Text('View Details'),
                                  ],
                                ),
                              ),
                              const PopupMenuItem(
                                value: 'Edit',
                                child: Row(
                                  children: [
                                    Icon(Icons.edit_outlined, size: 16),
                                    SizedBox(width: 8),
                                    Text('Edit Metadata'),
                                  ],
                                ),
                              ),
                              PopupMenuItem(
                                value: 'Favorite',
                                child: Row(
                                  children: [
                                    Icon(
                                      d.favorite
                                          ? Icons.star
                                          : Icons.star_border,
                                      size: 16,
                                    ),
                                    const SizedBox(width: 8),
                                    Text(
                                      d.favorite
                                          ? 'Remove from Favorites'
                                          : 'Add to Favorites',
                                    ),
                                  ],
                                ),
                              ),
                              PopupMenuItem(
                                value: 'Pin',
                                child: Row(
                                  children: [
                                    Icon(
                                      d.pinned
                                          ? Icons.push_pin
                                          : Icons.push_pin_outlined,
                                      size: 16,
                                    ),
                                    const SizedBox(width: 8),
                                    Text(d.pinned ? 'Unpin' : 'Pin to Top'),
                                  ],
                                ),
                              ),
                              PopupMenuItem(
                                value: 'Hide',
                                child: Row(
                                  children: [
                                    Icon(
                                      d.hidden
                                          ? Icons.visibility
                                          : Icons.visibility_off_outlined,
                                      size: 16,
                                    ),
                                    const SizedBox(width: 8),
                                    Text(d.hidden ? 'Unhide' : 'Hide Document'),
                                  ],
                                ),
                              ),
                              const PopupMenuDivider(),
                              PopupMenuItem(
                                value: 'Delete',
                                child: Row(
                                  children: [
                                    Icon(
                                      Icons.delete_outline,
                                      size: 16,
                                      color: context.palette.danger,
                                    ),
                                    const SizedBox(width: 8),
                                    Text(
                                      'Delete Document',
                                      style: TextStyle(
                                          color: context.palette.danger),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}
