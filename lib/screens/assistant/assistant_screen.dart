import 'package:flutter/material.dart';
import '../../models/models.dart';
import '../../services/document_service.dart';
import '../../theme/app_theme.dart';

import '../../widgets/visuals.dart';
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
      if (mounted && _scrollController.hasClients) {
        if (context.reduceMotion) {
          _scrollController.jumpTo(_scrollController.position.maxScrollExtent);
          return;
        }
        _scrollController.animateTo(
          _scrollController.position.maxScrollExtent,
          duration: const Duration(milliseconds: 300),
          curve: Curves.easeOut,
        );
      }
    });
  }

  void _openDocRef(WorkspaceController c, String docId,
      {Doc? doc, String? name}) {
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
      c.openDoc(
          Doc(name, 'Other', 'Document', 'Ready', DateTime.now(), id: docId));
    }
  }

  (Color bg, Color fg, String label) _stateChipStyle(String state) {
    return switch (state) {
      'found' => (context.palette.successBg, context.palette.success, 'Found'),
      'expiring_soon' => (
          context.palette.warningBg,
          context.palette.warning,
          'Expiring Soon'
        ),
      'expired' => (
          context.palette.dangerBg,
          context.palette.danger,
          'Expired'
        ),
      'needs_review' => (
          context.palette.warningBg,
          context.palette.warning,
          'Needs Review'
        ),
      _ => (context.palette.surfaceSubtle, context.palette.muted, 'Missing'),
    };
  }

  Widget _buildItemRow(WorkspaceController c, AssistantItem item) {
    final (bg, fg, badgeLabel) = _stateChipStyle(item.state);
    final hasDoc = item.document != null && item.document!.id.isNotEmpty;

    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: InkWell(
        onTap: hasDoc
            ? () => _openDocRef(c, item.document!.id,
                doc: item.document, name: item.document!.name)
            : null,
        borderRadius: BorderRadius.circular(AppRadius.sm),
        child: Container(
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            color: context.palette.surfaceSubtle,
            borderRadius: BorderRadius.circular(AppRadius.sm),
            border: Border.all(color: context.palette.line),
          ),
          child: Row(
            children: [
              Icon(
                hasDoc ? Icons.description_outlined : Icons.help_outline,
                size: 16,
                color: hasDoc ? context.palette.primary : context.palette.muted,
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
                      style: TextStyle(
                        fontWeight: FontWeight.w600,
                        fontSize: 12.5,
                        color: context.palette.ink,
                      ),
                    ),
                    if (item.snippet.isNotEmpty) ...[
                      const SizedBox(height: 2),
                      Text(
                        item.snippet,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                            fontSize: 11.5, color: context.palette.muted),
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
                  style: TextStyle(
                      fontSize: 11, fontWeight: FontWeight.w700, color: fg),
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
          dataRowMaxHeight: double.infinity,
          columnSpacing: 18,
          border: TableBorder.all(
              color: context.palette.line,
              borderRadius: BorderRadius.circular(6)),
          columns: table.headers
              .map((h) => DataColumn(
                    label: Text(h,
                        style: const TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 12)),
                  ))
              .toList(),
          rows: table.rows
              .map((r) => DataRow(
                    cells: r
                        .map((cell) => DataCell(
                              ConstrainedBox(
                                constraints:
                                    const BoxConstraints(maxWidth: 180),
                                child: Text(cell,
                                    style: const TextStyle(fontSize: 12)),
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
          color: m.user ? context.palette.primaryPale : context.palette.surface,
          borderRadius: BorderRadius.circular(AppRadius.lg),
          border: m.user
              ? null
              : Border.all(
                  color: m.isError
                      ? context.palette.dangerBorder
                      : context.palette.line),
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
                      color: context.palette.primaryPale,
                      borderRadius: BorderRadius.circular(AppRadius.sm),
                    ),
                    child: Icon(
                      Icons.auto_awesome_outlined,
                      size: 14,
                      color: context.palette.primary,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Text(
                    'DocSphere AI Assistant',
                    style: TextStyle(
                      fontWeight: FontWeight.w700,
                      fontSize: 12,
                      color: context.palette.ink,
                    ),
                  ),
                ],
              ),
            if (!m.user) const SizedBox(height: 8),
            SelectableText(
              m.text,
              textDirection: _direction(m.text),
              style: TextStyle(
                color: m.user
                    ? context.palette.ink
                    : (m.isError
                        ? context.palette.danger
                        : context.palette.ink),
                height: 1.5,
                fontSize: 15,
              ),
            ),
            if (!m.user && m.items.isNotEmpty)
              ...m.items.map((it) => _buildItemRow(c, it)),
            if (!m.user && m.table != null) _buildCompareTable(m.table!),
            if (!m.user && m.sources.isNotEmpty) ...[
              const SizedBox(height: 10),
              for (final s in m.sources)
                Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Material(
                        color: context.palette.surfaceSubtle,
                        borderRadius: BorderRadius.circular(10),
                        child: ListTile(
                            leading: IconTile(Icons.description_outlined,
                                tint: context.palette.info, size: 36),
                            title: Text('${s.name} · p. ${s.page}',
                                style: Theme.of(context).textTheme.titleSmall),
                            subtitle: s.quote.isEmpty
                                ? null
                                : Text(s.quote,
                                    textDirection: _direction(s.quote),
                                    maxLines: 3,
                                    overflow: TextOverflow.ellipsis),
                            trailing: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                IconButton(
                                  tooltip: 'Show file location on laptop',
                                  icon: const Icon(Icons.folder_open_outlined,
                                      size: 18),
                                  onPressed: () => c.revealDocLocation(
                                    s.docId,
                                    sourcePath: s.sourcePath,
                                  ),
                                ),
                                const Icon(Icons.arrow_forward_ios, size: 14),
                              ],
                            ),
                            onTap: () =>
                                _openDocRef(c, s.docId, name: s.name)))),
            ] else if (m.source != null) ...[
              const SizedBox(height: 10),
              Container(
                decoration: BoxDecoration(
                  color: context.palette.surfaceSubtle,
                  borderRadius: BorderRadius.circular(AppRadius.sm),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    TextButton.icon(
                      onPressed: () => c.openDoc(m.source!),
                      icon: const Icon(Icons.source_outlined, size: 16),
                      label: Text('Source: ${m.source!.name}'),
                    ),
                    IconButton(
                      tooltip: 'Show file location on laptop',
                      icon: const Icon(Icons.folder_open_outlined, size: 18),
                      onPressed: () => c.revealDocLocation(
                        m.source!.id,
                        doc: m.source,
                      ),
                    ),
                  ],
                ),
              ),
            ],
            if (!m.user &&
                m.clarify != null &&
                m.clarify!.options.isNotEmpty) ...[
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 6,
                children: m.clarify!.options
                    .map(
                      (opt) => OutlinedButton(
                        onPressed: c.assistantLoading
                            ? null
                            : () => _sendQuestion(opt),
                        child: Text(opt),
                      ),
                    )
                    .toList(),
              ),
            ],
            if (!m.user &&
                m.uploadLabel != null &&
                widget.onUpload != null) ...[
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
                        avatar: const Icon(Icons.subdirectory_arrow_right,
                            size: 14),
                        label: Text(fu, style: const TextStyle(fontSize: 12)),
                        onPressed:
                            c.assistantLoading ? null : () => _sendQuestion(fu),
                      ),
                    )
                    .toList(),
              ),
            ],
            if (m.isError && m.retryQuery != null) ...[
              const SizedBox(height: 8),
              TextButton.icon(
                onPressed: c.assistantLoading
                    ? null
                    : () => _sendQuestion(m.retryQuery!),
                icon: const Icon(Icons.refresh, size: 16),
                label: const Text('Retry'),
              ),
            ],
          ],
        ),
      );

      return Align(
        alignment: m.user ? Alignment.centerRight : Alignment.centerLeft,
        child: Reveal(key: ObjectKey(m), child: bubble),
      );
    }).toList();

    const suggestions = [
      'When does my passport expire?',
      'What degree certificates do I have?',
      'Kya kuch expire ho raha hai?',
      'Mujhe visa apply karna hai',
    ];

    final intro = c.chat.length <= 1 &&
        !c.chat.any((m) =>
            m.user ||
            m.isError ||
            m.sources.isNotEmpty ||
            m.items.isNotEmpty ||
            m.table != null ||
            m.source != null ||
            m.clarify != null ||
            m.uploadLabel != null ||
            m.followUps.isNotEmpty) &&
        !c.assistantLoading;
    final p = context.palette;
    final prompts = LayoutBuilder(
        builder: (context, box) => Wrap(spacing: 10, runSpacing: 10, children: [
              for (final (i, s) in suggestions.indexed)
                SizedBox(
                    width: box.maxWidth < 610
                        ? box.maxWidth
                        : (box.maxWidth - 10) / 2,
                    child: OutlinedButton(
                        onPressed:
                            c.assistantLoading ? null : () => _sendQuestion(s),
                        child: Row(children: [
                          Icon(
                              [
                                Icons.schedule,
                                Icons.school_outlined,
                                Icons.calendar_month_outlined,
                                Icons.description_outlined
                              ][i],
                              color: p.primary,
                              size: 19),
                          const SizedBox(width: 12),
                          Expanded(child: Text(s)),
                          Icon(Icons.north_east, size: 16, color: p.muted)
                        ])))
            ]));
    return Center(
        child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 940),
            child: Padding(
                padding: EdgeInsets.symmetric(
                    horizontal: context.pageInset,
                    vertical: context.shortWindow ? 12 : 22),
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Expanded(
                          child: LayoutBuilder(
                              builder: (context, box) => ListView(
                                      controller: _scrollController,
                                      children: [
                                        if (intro)
                                          ConstrainedBox(
                                              constraints: BoxConstraints(
                                                  minHeight: box.maxHeight),
                                              child: Column(
                                                  mainAxisAlignment:
                                                      MainAxisAlignment.center,
                                                  children: [
                                                    const IconTile(
                                                        Icons
                                                            .auto_awesome_outlined,
                                                        size: 66),
                                                    const SizedBox(height: 18),
                                                    Text(
                                                        'What would you like to know?',
                                                        textAlign:
                                                            TextAlign.center,
                                                        style: Theme.of(context)
                                                            .textTheme
                                                            .displaySmall),
                                                    const SizedBox(height: 10),
                                                    if (c.chat.isNotEmpty)
                                                      Text(c.chat.first.text,
                                                          textAlign:
                                                              TextAlign.center,
                                                          style: TextStyle(
                                                              color: p.muted,
                                                              fontSize: 15,
                                                              height: 1.5)),
                                                    const SizedBox(height: 26),
                                                    prompts,
                                                    const SizedBox(height: 18)
                                                  ]))
                                        else ...[
                                          ...turns,
                                          if (c.assistantLoading)
                                            Row(children: [
                                              const _Thinking(),
                                              const SizedBox(width: 12),
                                              Expanded(
                                                  child: Text(c.assistantStage,
                                                      style: TextStyle(
                                                          color: p.muted))),
                                              TextButton(
                                                  onPressed:
                                                      c.cancelAssistantRequest,
                                                  child: const Text('Cancel'))
                                            ]),
                                          const SizedBox(height: 12),
                                          prompts,
                                          const SizedBox(height: 14)
                                        ]
                                      ]))),
                      Material(
                          color: p.surface,
                          shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(16),
                              side: BorderSide(
                                  color: p.primaryBorder, width: 1.5)),
                          child: Padding(
                              padding: const EdgeInsets.all(12),
                              child: Column(children: [
                                ValueListenableBuilder<TextEditingValue>(
                                    valueListenable: _textController,
                                    builder: (context, value, child) => TextField(
                                        controller: _textController,
                                        textDirection: _direction(value.text),
                                        enabled: !c.assistantLoading,
                                        decoration: InputDecoration.collapsed(
                                            hintText: c.assistantLoading
                                                ? 'AI is responding…'
                                                : 'Ask in English, Urdu, or Roman Urdu…'),
                                        onSubmitted: _sendQuestion)),
                                const SizedBox(height: 10),
                                Row(children: [
                                  if (widget.onUpload != null)
                                    TextButton.icon(
                                        onPressed: widget.onUpload,
                                        icon: const Icon(Icons.add, size: 17),
                                        label: const Text('Add document')),
                                  const Spacer(),
                                  IconButton.filled(
                                      style: IconButton.styleFrom(
                                          backgroundColor: p.primary,
                                          foregroundColor: p.onPrimary),
                                      tooltip: 'Ask',
                                      onPressed: c.assistantLoading
                                          ? null
                                          : () => _sendQuestion(
                                              _textController.text),
                                      icon: const Icon(Icons.arrow_upward))
                                ])
                              ]))),
                      const SizedBox(height: 8),
                      Text(
                          c.signedIn
                              ? 'Answers use your verified documents. Check the sources. Medical, legal and financial advice is outside scope.'
                              : 'Demonstration mode · Sign in for answers based on your documents.',
                          textAlign: TextAlign.center,
                          style: Theme.of(context).textTheme.bodySmall)
                    ]))));
  }

  TextDirection _direction(String s) =>
      RegExp(r'^[^a-zA-Z\u0600-\u06ff]*[\u0600-\u06ff]').hasMatch(s)
          ? TextDirection.rtl
          : TextDirection.ltr;
}

class _Thinking extends StatefulWidget {
  const _Thinking();
  @override
  State<_Thinking> createState() => _ThinkingState();
}

class _ThinkingState extends State<_Thinking>
    with SingleTickerProviderStateMixin {
  late final AnimationController pulse = AnimationController(
      vsync: this, duration: const Duration(milliseconds: 850));
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (context.reduceMotion) {
      pulse.stop();
    } else {
      pulse.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
      animation: pulse,
      builder: (_, child) => Row(children: [
            for (int i = 0; i < 3; i++)
              Padding(
                  padding: const EdgeInsets.all(2),
                  child: Icon(Icons.circle,
                      size: 7,
                      color: context.palette.primary.withValues(
                          alpha: 1 - (pulse.value - i / 2).abs() * .7)))
          ]));
}
