import 'dart:async';
import 'package:flutter/material.dart';
import '../../theme/app_theme.dart';
import '../../widgets/app_components.dart';
import '../../widgets/page_shell.dart';
import '../../workspace/workspace_controller.dart';

/// Semantic smart search screen across documents and extracted OCR text.
class SearchScreen extends StatefulWidget {
  final WorkspaceController controller;

  const SearchScreen({super.key, required this.controller});

  @override
  State<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends State<SearchScreen> {
  late final TextEditingController _textController;
  Timer? _debounce;

  @override
  void initState() {
    super.initState();
    _textController = TextEditingController(text: widget.controller.query);
    if (widget.controller.query.isNotEmpty &&
        widget.controller.signedIn &&
        widget.controller.currentSession?.token != null) {
      widget.controller.smartSearch(widget.controller.query);
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _textController.dispose();
    super.dispose();
  }

  void _performSearch(String val) {
    final c = widget.controller;
    c.query = val;
    if (c.signedIn && c.currentSession?.token != null) {
      c.smartSearch(val);
    } else {
      c.notify();
    }
  }

  void _onQueryChanged(String val) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 400), () {
      _performSearch(val);
    });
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

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    if (_textController.text != c.query) {
      _textController.text = c.query;
      _textController.selection =
          TextSelection.collapsed(offset: c.query.length);
    }

    final q = c.query.trim().toLowerCase();
    final bool useBackend = c.signedIn && c.currentSession?.token != null;

    // Fallback client-side results for offline demo mode
    final clientResults = c.visibleDocs
        .where(
          (d) =>
              d.status == 'Ready' &&
              ('${d.name} ${d.category} ${d.text} ${d.summary}'
                  .toLowerCase()
                  .contains(q)),
        )
        .toList();

    final int resultCount = useBackend ? c.searchResults.length : clientResults.length;

    return PageShell(
      title: 'Smart Search',
      description:
          'Query your personal knowledge base in natural, everyday language.',
      content: [
        AppCard(
          padding: const EdgeInsets.all(24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              TextField(
                controller: _textController,
                decoration: InputDecoration(
                  prefixIcon: const Icon(Icons.search, size: 22),
                  hintText:
                      'Try: "When does my passport expire?" or "Data science degree"',
                  suffixIcon: c.query.isNotEmpty
                      ? IconButton(
                          icon: const Icon(Icons.clear),
                          onPressed: () {
                            _debounce?.cancel();
                            _textController.clear();
                            _performSearch('');
                          },
                        )
                      : null,
                ),
                onChanged: _onQueryChanged,
                onSubmitted: (v) {
                  _debounce?.cancel();
                  _performSearch(v);
                },
              ),
              const SizedBox(height: 14),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  'Show documents about my studies',
                  'Find documents expiring soon',
                  'Search for lab invoice details',
                  'Passport renewal documents',
                ]
                    .map(
                      (s) => ActionChip(
                        label: Text(s),
                        avatar: const Icon(Icons.north_west, size: 14),
                        onPressed: () {
                          _debounce?.cancel();
                          _textController.text = s;
                          _performSearch(s);
                        },
                      ),
                    )
                    .toList(),
              ),
              const Divider(height: 32),
              _title(
                q.isEmpty
                    ? 'Search ready documents'
                    : '$resultCount matching result${resultCount == 1 ? '' : 's'}',
                icon: Icons.manage_search_outlined,
              ),
              const SizedBox(height: 12),
              if (c.searchLoading)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 36),
                  child: Center(
                    child: Column(
                      children: [
                        SizedBox(
                          width: 28,
                          height: 28,
                          child: CircularProgressIndicator(strokeWidth: 2.5),
                        ),
                        SizedBox(height: 12),
                        Text(
                          'Searching documents semantically…',
                          style: TextStyle(color: AppColors.muted, fontSize: 13),
                        ),
                      ],
                    ),
                  ),
                )
              else if (c.searchError != null && useBackend)
                Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: AppColors.dangerBg,
                    borderRadius: BorderRadius.circular(AppRadius.md),
                    border: Border.all(color: AppColors.dangerBorder),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.error_outline, color: AppColors.danger),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Text(
                          c.searchError!,
                          style: const TextStyle(
                            color: AppColors.danger,
                            fontSize: 13.5,
                          ),
                        ),
                      ),
                      TextButton.icon(
                        onPressed: () => _performSearch(c.query),
                        icon: const Icon(Icons.refresh, size: 16),
                        label: const Text('Retry'),
                      ),
                    ],
                  ),
                )
              else if (q.isEmpty)
                const Text(
                  'Enter keywords, names, authorities, or dates to find relevant documents across your library.',
                  style: TextStyle(color: AppColors.muted, fontSize: 13.5),
                )
              else if (resultCount == 0)
                const EmptyStateView(
                  title: 'No matching documents found',
                  description:
                      'Try searching with broader terms or check if the document is in Processing.',
                )
              else if (useBackend)
                ...c.searchResults.map(
                  (res) {
                    final d = res.document;
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Container(
                        decoration: BoxDecoration(
                          color: AppColors.surfaceSubtle,
                          borderRadius: BorderRadius.circular(AppRadius.md),
                          border: Border.all(color: AppColors.line),
                        ),
                        child: ListTile(
                          leading: Container(
                            width: 38,
                            height: 38,
                            decoration: BoxDecoration(
                              color: AppColors.primaryPale,
                              borderRadius: BorderRadius.circular(AppRadius.md),
                            ),
                            child: Icon(
                              WorkspaceController.docIcon(d.category),
                              color: AppColors.primary,
                              size: 19,
                            ),
                          ),
                          title: Row(
                            children: [
                              Expanded(
                                child: Text(
                                  d.name,
                                  style: const TextStyle(
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                              ),
                              if (res.score > 0)
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 6,
                                    vertical: 2,
                                  ),
                                  decoration: BoxDecoration(
                                    color: AppColors.primaryPale,
                                    borderRadius: BorderRadius.circular(
                                      AppRadius.sm,
                                    ),
                                  ),
                                  child: Text(
                                    'Score: ${res.score.toStringAsFixed(1)}',
                                    style: const TextStyle(
                                      fontSize: 11,
                                      fontWeight: FontWeight.w600,
                                      color: AppColors.primary,
                                    ),
                                  ),
                                ),
                            ],
                          ),
                          subtitle: Padding(
                            padding: const EdgeInsets.only(top: 4),
                            child: Text(
                              '${d.category}${d.author.isNotEmpty ? ' · ${d.author}' : ''} — ${res.matchingSnippet.isNotEmpty ? res.matchingSnippet : d.summary}',
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                color: AppColors.inkSubtle,
                                fontSize: 12.5,
                              ),
                            ),
                          ),
                          trailing: const Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              StatusBadge(label: 'Ready'),
                              SizedBox(width: 8),
                              Icon(Icons.chevron_right, size: 18),
                            ],
                          ),
                          onTap: () => c.openDoc(d),
                        ),
                      ),
                    );
                  },
                )
              else
                ...clientResults.map(
                  (d) => Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Container(
                      decoration: BoxDecoration(
                        color: AppColors.surfaceSubtle,
                        borderRadius: BorderRadius.circular(AppRadius.md),
                        border: Border.all(color: AppColors.line),
                      ),
                      child: ListTile(
                        leading: Container(
                          width: 38,
                          height: 38,
                          decoration: BoxDecoration(
                            color: AppColors.primaryPale,
                            borderRadius: BorderRadius.circular(AppRadius.md),
                          ),
                          child: Icon(
                            WorkspaceController.docIcon(d.category),
                            color: AppColors.primary,
                            size: 19,
                          ),
                        ),
                        title: Text(
                          d.name,
                          style: const TextStyle(fontWeight: FontWeight.w700),
                        ),
                        subtitle: Padding(
                          padding: const EdgeInsets.only(top: 4),
                          child: Text(
                            '${d.category} · ${WorkspaceController.snippet(d, q)}',
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              color: AppColors.inkSubtle,
                              fontSize: 12.5,
                            ),
                          ),
                        ),
                        trailing: const Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            StatusBadge(label: 'Ready'),
                            SizedBox(width: 8),
                            Icon(Icons.chevron_right, size: 18),
                          ],
                        ),
                        onTap: () => c.openDoc(d),
                      ),
                    ),
                  ),
                ),
              const SizedBox(height: 14),
              NoticeBanner(
                message: useBackend
                    ? 'Semantic Smart Search: Natural language multi-signal ranking (keywords, stems, semantic similarity) grounded in your documents.'
                    : 'Demonstration mode: Sign in to enable server-side semantic ranking and natural language indexing.',
              ),
            ],
          ),
        ),
      ],
    );
  }
}
