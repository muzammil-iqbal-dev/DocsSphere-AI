import 'package:flutter/material.dart';
import '../../models/models.dart';
import '../../services/document_service.dart';
import '../../theme/app_theme.dart';
import '../../widgets/app_components.dart';
import '../../widgets/page_shell.dart';
import '../../workspace/workspace_controller.dart';

/// Interactive AI Assistant screen with multi-intent responses, task checklists,
/// clarify chips, follow-ups, comparison tables, and grounded citations.
class AssistantScreen extends StatefulWidget {
  final WorkspaceController controller;
  final VoidCallback? onUpload;

  const AssistantScreen({
    super.key,
    required this.controller,
    this.onUpload,
  });

  @override
  State<AssistantScreen> createState() => _AssistantScreenState();
}

class _AssistantScreenState extends State<AssistantScreen> {
  final TextEditingController _textController = TextEditingController();
  final ScrollController _scrollController = ScrollController();

  @override
  void dispose() {
    _textController.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  void _sendQuestion(String q) {
    if (q.trim().isEmpty || widget.controller.assistantLoading) return;
    widget.controller.askAssistant(q.trim());
    _textController.clear();
    setState(() {});
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollController.hasClients) {
        _scrollController.animateTo(
          _scrollController.position.maxScrollExtent,
          duration: const Duration(milliseconds: 300),
          curve: Curves.easeOut,
        );
      }
    });
  }

  void _openDocRef(WorkspaceController c, String docId, {Doc? doc, String? name}) {
    if (docId.isNotEmpty) {
      for (final d in c.docs) {
        if (d.id == docId) {
          c.openDoc(d);
          return;
        }
      }
    }
    if (doc != null) {
      c.openDoc(doc);
      return;
    }
    if (name != null && name.isNotEmpty && docId.isNotEmpty) {
      c.openDoc(Doc(name, 'Other', 'Document', 'Ready', DateTime.now(), id: docId));
    }
  }

  (Color bg, Color fg, String label) _stateChipStyle(String state) {
    return switch (state) {
      'found' => (const Color(0xFFDCFCE7), const Color(0xFF166534), 'Found'),
      'expiring_soon' => (AppColors.warningBg, const Color(0xFF92400E), 'Expiring Soon'),
      'expired' => (AppColors.dangerBg, AppColors.danger, 'Expired'),
      'needs_review' => (const Color(0xFFFFEDD5), const Color(0xFF9A3412), 'Needs Review'),
      _ => (AppColors.surfaceSubtle, AppColors.muted, 'Missing'),
    };
  }

  Widget _buildItemRow(WorkspaceController c, AssistantItem item) {
    final (bg, fg, badgeLabel) = _stateChipStyle(item.state);
    final hasDoc = item.document != null && item.document!.id.isNotEmpty;

    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: InkWell(
        onTap: hasDoc
            ? () => _openDocRef(c, item.document!.id, doc: item.document, name: item.document!.name)
            : null,
        borderRadius: BorderRadius.circular(AppRadius.sm),
        child: Container(
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            color: AppColors.surfaceSubtle,
            borderRadius: BorderRadius.circular(AppRadius.sm),
            border: Border.all(color: AppColors.line),
          ),
          child: Row(
            children: [
              Icon(
                hasDoc ? Icons.description_outlined : Icons.help_outline,
                size: 16,
                color: hasDoc ? AppColors.primary : AppColors.muted,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      item.document != null && item.document!.name != item.label
                          ? '${item.label} · ${item.document!.name}'
                          : item.label,
                      style: const TextStyle(
                        fontWeight: FontWeight.w600,
                        fontSize: 12.5,
                        color: AppColors.ink,
                      ),
                    ),
                    if (item.snippet.isNotEmpty) ...[
                      const SizedBox(height: 2),
                      Text(
                        item.snippet,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 11.5, color: AppColors.muted),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(
                  color: bg,
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  badgeLabel,
                  style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: fg),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildCompareTable(AssistantCompareTable table) {
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: DataTable(
          headingRowHeight: 36,
          dataRowMinHeight: 32,
          dataRowMaxHeight: 48,
          columnSpacing: 18,
          border: TableBorder.all(color: AppColors.line, borderRadius: BorderRadius.circular(6)),
          columns: table.headers
              .map((h) => DataColumn(
                    label: Text(h, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12)),
                  ))
              .toList(),
          rows: table.rows
              .map((r) => DataRow(
                    cells: r
                        .map((cell) => DataCell(
                              ConstrainedBox(
                                constraints: const BoxConstraints(maxWidth: 180),
                                child: Text(cell, style: const TextStyle(fontSize: 12)),
                              ),
                            ))
                        .toList(),
                  ))
              .toList(),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;

    final turns = c.chat.map((m) {
      final bubble = Container(
        constraints: const BoxConstraints(maxWidth: 740),
        margin: const EdgeInsets.symmetric(vertical: 8),
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: m.user ? AppColors.primary : AppColors.surface,
          borderRadius: BorderRadius.circular(AppRadius.lg),
          border: m.user ? null : Border.all(color: m.isError ? AppColors.dangerBorder : AppColors.line),
          boxShadow: AppShadows.subtle,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (!m.user)
              Row(
                children: [
                  Container(
                    width: 22,
                    height: 22,
                    decoration: BoxDecoration(
                      color: AppColors.primaryPale,
                      borderRadius: BorderRadius.circular(AppRadius.sm),
                    ),
                    child: const Icon(
                      Icons.smart_toy_outlined,
                      size: 14,
                      color: AppColors.primary,
                    ),
                  ),
                  const SizedBox(width: 8),
                  const Text(
                    'DocSphere AI Assistant',
                    style: TextStyle(
                      fontWeight: FontWeight.w700,
                      fontSize: 12,
                      color: AppColors.ink,
                    ),
                  ),
                ],
              ),
            if (!m.user) const SizedBox(height: 8),
            Text(
              m.text,
              style: TextStyle(
                color: m.user ? Colors.white : (m.isError ? AppColors.danger : AppColors.ink),
                height: 1.5,
                fontSize: 13.5,
              ),
            ),
            if (!m.user && m.items.isNotEmpty) ...m.items.map((it) => _buildItemRow(c, it)),
            if (!m.user && m.table != null) _buildCompareTable(m.table!),
            if (!m.user && m.sources.isNotEmpty) ...[
              const SizedBox(height: 10),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: m.sources
                    .map(
                      (s) => ActionChip(
                        avatar: const Icon(Icons.source_outlined, size: 15),
                        label: Text('Source: ${s.name} (p.${s.page})'),
                        onPressed: () => _openDocRef(c, s.docId, name: s.name),
                      ),
                    )
                    .toList(),
              ),
            ] else if (m.source != null) ...[
              const SizedBox(height: 10),
              Container(
                decoration: BoxDecoration(
                  color: AppColors.surfaceSubtle,
                  borderRadius: BorderRadius.circular(AppRadius.sm),
                ),
                child: TextButton.icon(
                  onPressed: () => c.openDoc(m.source!),
                  icon: const Icon(Icons.source_outlined, size: 16),
                  label: Text('Source: ${m.source!.name}'),
                ),
              ),
            ],
            if (!m.user && m.clarify != null && m.clarify!.options.isNotEmpty) ...[
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 6,
                children: m.clarify!.options
                    .map(
                      (opt) => OutlinedButton(
                        onPressed: c.assistantLoading ? null : () => _sendQuestion(opt),
                        child: Text(opt),
                      ),
                    )
                    .toList(),
              ),
            ],
            if (!m.user && m.uploadLabel != null && widget.onUpload != null) ...[
              const SizedBox(height: 10),
              FilledButton.icon(
                onPressed: widget.onUpload,
                icon: const Icon(Icons.upload_file, size: 16),
                label: Text(m.uploadLabel!),
              ),
            ],
            if (!m.user && m.followUps.isNotEmpty) ...[
              const SizedBox(height: 10),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: m.followUps
                    .map(
                      (fu) => ActionChip(
                        avatar: const Icon(Icons.subdirectory_arrow_right, size: 14),
                        label: Text(fu, style: const TextStyle(fontSize: 12)),
                        onPressed: c.assistantLoading ? null : () => _sendQuestion(fu),
                      ),
                    )
                    .toList(),
              ),
            ],
            if (m.isError && m.retryQuery != null) ...[
              const SizedBox(height: 8),
              TextButton.icon(
                onPressed: c.assistantLoading ? null : () => _sendQuestion(m.retryQuery!),
                icon: const Icon(Icons.refresh, size: 16),
                label: const Text('Retry'),
              ),
            ],
          ],
        ),
      );

      return Align(
        alignment: m.user ? Alignment.centerRight : Alignment.centerLeft,
        child: bubble,
      );
    }).toList();

    const suggestions = [
      'When does my passport expire?',
      'What degree certificates do I have?',
      'Kya kuch expire ho raha hai?',
      'Mujhe visa apply karna hai',
    ];

    return PageShell(
      title: 'AI Assistant',
      description:
          'Ask questions in English, Urdu, or Roman Urdu grounded directly in your verified documents.',
      content: [
        AppCard(
          padding: const EdgeInsets.all(22),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Chat turns
              Container(
                height: 380,
                padding: const EdgeInsets.symmetric(horizontal: 8),
                child: ListView(
                  controller: _scrollController,
                  children: [
                    ...turns,
                    if (c.assistantLoading)
                      Align(
                        alignment: Alignment.centerLeft,
                        child: Container(
                          constraints: const BoxConstraints(maxWidth: 720),
                          margin: const EdgeInsets.symmetric(vertical: 8),
                          padding: const EdgeInsets.all(16),
                          decoration: BoxDecoration(
                            color: AppColors.surface,
                            borderRadius: BorderRadius.circular(AppRadius.lg),
                            border: Border.all(color: AppColors.line),
                            boxShadow: AppShadows.subtle,
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(strokeWidth: 2),
                              ),
                              const SizedBox(width: 12),
                              Flexible(
                                child: Text(
                                  c.assistantStage,
                                  style: const TextStyle(
                                    color: AppColors.muted,
                                    fontSize: 13,
                                    fontStyle: FontStyle.italic,
                                  ),
                                ),
                              ),
                              const SizedBox(width: 8),
                              TextButton(
                                onPressed: c.cancelAssistantRequest,
                                child: const Text('Cancel', style: TextStyle(fontSize: 12)),
                              ),
                            ],
                          ),
                        ),
                      ),
                  ],
                ),
              ),
              const Divider(height: 24),
              // Suggestions
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: suggestions
                    .map(
                      (s) => ActionChip(
                        label: Text(s),
                        onPressed: c.assistantLoading ? null : () => _sendQuestion(s),
                      ),
                    )
                    .toList(),
              ),
              const SizedBox(height: 14),
              // Prompt Input Area
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _textController,
                      enabled: !c.assistantLoading,
                      decoration: InputDecoration(
                        hintText: c.assistantLoading
                            ? 'AI is responding…'
                            : 'Ask in English, Urdu, or Roman Urdu…',
                        prefixIcon: const Icon(Icons.chat_bubble_outline),
                      ),
                      onSubmitted: _sendQuestion,
                    ),
                  ),
                  const SizedBox(width: 10),
                  FilledButton.icon(
                    onPressed: c.assistantLoading
                        ? null
                        : () => _sendQuestion(_textController.text),
                    icon: c.assistantLoading
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : const Icon(Icons.send, size: 16),
                    label: const Text('Ask'),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              NoticeBanner(
                message: c.signedIn
                    ? 'Grounded RAG Assistant: Answers are synthesized strictly from verified documents with source citations. Scope guard prevents medical, legal, and financial advice.'
                    : 'Demonstration mode: Sign in to enable grounded RAG answering from your personal verified documents.',
              ),
            ],
          ),
        ),
      ],
    );
  }
}
