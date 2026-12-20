import 'package:flutter/material.dart';
import '../models/doc.dart';
import '../theme/app_theme.dart';
import '../workspace/workspace_controller.dart';
import 'app_components.dart';
import 'expiry_badge.dart';
import 'visuals.dart';

/// Card representation of a document for grid view layouts.
class DocCard extends StatelessWidget {
  final Doc doc;
  final WorkspaceController controller;

  const DocCard({
    super.key,
    required this.doc,
    required this.controller,
  });

  @override
  Widget build(BuildContext context) {
    final d = doc;
    return Container(
      decoration: BoxDecoration(
        color: context.palette.surface,
        borderRadius: BorderRadius.circular(AppRadius.lg),
        border: Border.all(color: context.palette.line),
        boxShadow: AppShadows.subtle,
      ),
      child: Material(
        color: Colors.transparent,
        borderRadius: BorderRadius.circular(AppRadius.lg),
        child: InkWell(
          onTap: () => controller.openDoc(d),
          borderRadius: BorderRadius.circular(AppRadius.lg),
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    FileMark(d),
                    const Spacer(),
                    IconButton(
                        tooltip: d.pinned ? 'Unpin' : 'Pin to top',
                        onPressed: () => controller.togglePin(d),
                        icon: Icon(
                            d.pinned ? Icons.push_pin : Icons.push_pin_outlined,
                            color: d.pinned
                                ? context.palette.primary
                                : context.palette.muted,
                            size: 18)),
                    IconButton(
                        tooltip: d.favorite
                            ? 'Remove from Favorites'
                            : 'Add to Favorites',
                        onPressed: () => controller.toggleFavorite(d),
                        icon: Icon(d.favorite ? Icons.star : Icons.star_border,
                            color: d.favorite
                                ? context.palette.gold
                                : context.palette.muted,
                            size: 19)),
                  ],
                ),
                const SizedBox(height: 8),
                Container(
                    height: 108,
                    width: double.infinity,
                    clipBehavior: Clip.hardEdge,
                    padding: const EdgeInsets.fromLTRB(24, 10, 24, 0),
                    decoration: BoxDecoration(
                        color: context.palette.surfaceSubtle,
                        borderRadius: BorderRadius.circular(8)),
                    child: Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                            color: context.palette.surface,
                            boxShadow: AppShadows.card),
                        child: Text.rich(
                            TextSpan(children: [
                              TextSpan(
                                  text:
                                      '${d.author.isEmpty ? d.type : d.author}\n\n',
                                  style: const TextStyle(
                                      fontWeight: FontWeight.bold)),
                              TextSpan(
                                  text: d.text.isEmpty ? d.summary : d.text)
                            ]),
                            style: TextStyle(
                                color: context.palette.inkSubtle,
                                fontSize: 9,
                                height: 1.4),
                            overflow: TextOverflow.fade))),
                const SizedBox(height: 12),
                Text(
                  d.name,
                  style: TextStyle(
                    fontSize: 14.5,
                    fontWeight: FontWeight.w700,
                    color: context.palette.ink,
                  ),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
                const SizedBox(height: 4),
                Text(
                  d.summary,
                  style: TextStyle(
                    fontSize: 12,
                    color: context.palette.muted,
                    height: 1.4,
                  ),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                ),
                const SizedBox(height: 14),
                const Divider(height: 1),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Text(
                      d.category,
                      style: TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w600,
                        color: context.palette.inkSubtle,
                      ),
                    ),
                    const Spacer(),
                    StatusBadge(
                        label: controller.effectiveStatus(d), compact: true),
                  ],
                ),
                if (d.expiry != null)
                  Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: ExpiryBadge(doc: d, controller: controller)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
