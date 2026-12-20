import 'package:flutter/material.dart';
import '../../models/models.dart';
import '../../theme/app_theme.dart';
import '../../widgets/app_components.dart';
import '../../widgets/doc_row.dart';
import '../../widgets/visuals.dart';
import '../../widgets/goal_summary.dart';
import '../../widgets/page_shell.dart';
import '../../workspace/workspace_controller.dart';

/// Workspace home dashboard for document owners.
class HomeScreen extends StatelessWidget {
  final WorkspaceController controller;
  final VoidCallback? onUpload;
  final void Function(Doc doc)? onReviewText;
  final void Function(Doc doc)? onEditDoc;
  final VoidCallback? onNewGoal;

  const HomeScreen({
    super.key,
    required this.controller,
    this.onUpload,
    this.onReviewText,
    this.onEditDoc,
    this.onNewGoal,
  });

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final review =
        c.visibleDocs.where((d) => d.status == 'Needs Review').toList();
    final process = c.visibleDocs
        .where(
          (d) => [
            'Processing',
            'Pending Sorting',
            'Pending Index',
          ].contains(d.status),
        )
        .toList();
    final alerts =
        c.expiryDocs.where((d) => c.expiryState(d) != 'Valid').toList();
    final recent = [...c.visibleDocs]
      ..sort((a, b) => b.added.compareTo(a.added));

    final p = context.palette;
    final now = DateTime.now();
    final gap = context.sectionGap;
    final short = context.shortWindow;
    final narrow = MediaQuery.sizeOf(context).width < 760;
    final hero = Landscape(
        child: Container(
            constraints: BoxConstraints(minHeight: short ? 166 : 193),
            padding: EdgeInsets.symmetric(
                horizontal: narrow ? 16 : 34, vertical: 18),
            child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Row(children: [
                    Icon(Icons.calendar_today_outlined,
                        size: 16, color: p.heroSub),
                    const SizedBox(width: 8),
                    Expanded(
                        child: Text(
                            MaterialLocalizations.of(context)
                                .formatFullDate(now),
                            style: TextStyle(
                                color: p.heroSub,
                                fontWeight: FontWeight.w500,
                                fontSize: 13)))
                  ]),
                  SizedBox(height: short ? 8 : 12),
                  Text(
                      "Good ${now.hour < 12 ? 'morning' : 'afternoon'}, ${c.userName.split(' ').first}",
                      style: TextStyle(
                          color: p.heroInk,
                          fontWeight: FontWeight.w700,
                          fontSize: narrow ? 26 : 35,
                          letterSpacing: -1,
                          height: 1.15)),
                  SizedBox(height: short ? 12 : 18),
                  Wrap(spacing: 9, runSpacing: 6, children: [
                    FilledButton.icon(
                        onPressed: onUpload,
                        icon: const Icon(Icons.add, size: 18),
                        label: const Text('Add document')),
                    OutlinedButton.icon(
                        onPressed: () => c.go('AI Assistant'),
                        icon: Icon(Icons.auto_awesome_outlined,
                            color: p.primary, size: 17),
                        label:
                            Text('Ask AI', style: TextStyle(color: p.primary))),
                    IconButton(
                        tooltip: 'Smart Search',
                        onPressed: () => c.go('Smart Search'),
                        icon: Icon(Icons.search, color: p.heroInk))
                  ])
                ])));
    Widget metric(String name, int count, IconData icon, Color color,
        String tip, VoidCallback? tap) {
      return Tooltip(
          message: tip,
          child: InkWell(
              onTap: tap,
              child: Padding(
                  padding: EdgeInsets.symmetric(
                      vertical: short ? 13 : 18, horizontal: narrow ? 9 : 20),
                  child: Row(children: [
                    IconTile(icon, tint: color, size: narrow ? 33 : 43),
                    SizedBox(width: narrow ? 8 : 14),
                    Expanded(
                        child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                          Text(name,
                              style: TextStyle(
                                  color: p.muted,
                                  fontSize: narrow ? 12 : 13,
                                  fontWeight: FontWeight.w500)),
                          Text('$count',
                              style: TextStyle(
                                  fontSize: narrow ? 22 : 27,
                                  fontWeight: FontWeight.w700,
                                  height: 1.2))
                        ]))
                  ]))));
    }

    final stats = AppCard(
        padding: EdgeInsets.zero,
        child: LayoutBuilder(builder: (context, box) {
          final columns = box.maxWidth > 805
              ? 4
              : box.maxWidth > 305
                  ? 2
                  : 1;
          final items = [
            metric(
                'Active documents',
                c.visibleDocs.length,
                Icons.folder_open_outlined,
                p.primary,
                "${c.visibleDocs.where((d) => d.status == 'Ready').length} indexed and searchable",
                () => c.go('Document Library')),
            metric('Needs review', review.length, Icons.edit_note_outlined,
                p.warning, 'Review and verify extracted text', () {
              if (review.isNotEmpty) onReviewText?.call(review.first);
            }),
            metric('Processing', process.length, Icons.pending_outlined, p.info,
                'Background OCR, sorting and indexing', null),
            metric(
                'Expiry alerts',
                alerts.length,
                Icons.schedule,
                p.danger,
                'View upcoming and expired documents',
                () => c.go('Expiry Tracking'))
          ];
          return Wrap(children: [
            for (final (i, m) in items.indexed)
              SizedBox(
                  width: box.maxWidth / columns,
                  child: DecoratedBox(
                      decoration: BoxDecoration(
                          border: Border(
                              left: i % columns == 0
                                  ? BorderSide.none
                                  : BorderSide(color: p.line),
                              top: i < columns
                                  ? BorderSide.none
                                  : BorderSide(color: p.line))),
                      child: m))
          ]);
        }));
    Widget head(String name, Widget action) => Padding(
        padding: const EdgeInsets.fromLTRB(18, 6, 10, 4),
        child: Row(children: [
          Expanded(
              child:
                  Text(name, style: Theme.of(context).textTheme.titleMedium)),
          action
        ]));
    final left = AppCard(
        padding: EdgeInsets.zero,
        child: Column(children: [
          head(
              'Recent documents',
              TextButton(
                  onPressed: () => c.go('Document Library'),
                  child: const Text('View library →'))),
          if (recent.isEmpty)
            EmptyStateView(
                title: 'No documents yet',
                description: 'Add a document to start your library.',
                actionLabel: onUpload != null ? 'Add Documents' : null,
                onAction: onUpload)
          else
            for (final (i, d) in recent.take(5).indexed)
              Reveal(
                  index: i,
                  child: DocRow(
                      doc: d,
                      controller: c,
                      onReviewText: onReviewText,
                      onEditDoc: onEditDoc))
        ]));
    final right = Column(children: [
      AppCard(
          padding: const EdgeInsets.only(bottom: 6),
          child: Column(children: [
            head(
                'Needs attention',
                IconButton(
                    tooltip: 'View Expiries',
                    onPressed: () => c.go('Expiry Tracking'),
                    icon: const Icon(Icons.notifications_none_outlined,
                        size: 19))),
            if (review.isEmpty && alerts.isEmpty)
              const Padding(
                  padding: EdgeInsets.all(18),
                  child: Text('You’re all caught up.')),
            for (final d in [...alerts.take(2), ...review.take(2)])
              DocRow(
                  doc: d,
                  controller: c,
                  attention: true,
                  showReview: review.contains(d),
                  onReviewText: onReviewText,
                  onEditDoc: onEditDoc)
          ])),
      SizedBox(height: gap),
      AppCard(
          padding: const EdgeInsets.only(bottom: 10),
          child: Column(children: [
            head(
                'Goals in progress',
                Row(mainAxisSize: MainAxisSize.min, children: [
                  TextButton(
                      onPressed: () => c.go('Goal Dashboard'),
                      child: const Text('All goals →')),
                  IconButton(
                      tooltip: 'Create New Goal',
                      icon: const Icon(Icons.add, size: 18),
                      onPressed: onNewGoal)
                ])),
            for (final g in c.goals.take(2))
              Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 18),
                  child: GoalSummary(goal: g, controller: c)),
            if (c.goals.isEmpty)
              TextButton.icon(
                  onPressed: onNewGoal,
                  icon: const Icon(Icons.add),
                  label: const Text('Create New Goal'))
          ]))
    ]);
    return PageShell(title: '', description: '', content: [
      hero,
      stats,
      LayoutBuilder(
          builder: (context, box) => box.maxWidth < 850
              ? Column(children: [left, SizedBox(height: gap), right])
              : Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(flex: 19, child: left),
                  SizedBox(width: gap),
                  Expanded(flex: 10, child: right)
                ])),
      if (alerts.isNotEmpty && !c.reminderDismissed)
        NoticeBanner(
            message:
                "Expiry reminder · ${alerts.map((d) => d.name).join(', ')}",
            isWarning: true,
            actionLabel: 'View Expiries',
            onAction: () => c.go('Expiry Tracking'))
    ]);
  }
}
