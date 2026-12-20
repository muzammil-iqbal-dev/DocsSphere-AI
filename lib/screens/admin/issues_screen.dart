import 'package:flutter/material.dart';
import '../../models/models.dart';
import '../../theme/app_theme.dart';
import '../../widgets/app_components.dart';
import '../../widgets/issue_row.dart';
import '../../widgets/page_shell.dart';
import '../../workspace/workspace_controller.dart';

/// Admin screen for reviewing service issues, processing errors, and incident notes.
class IssuesScreen extends StatefulWidget {
  final WorkspaceController controller;

  const IssuesScreen({super.key, required this.controller});

  @override
  State<IssuesScreen> createState() => _IssuesScreenState();
}

class _IssuesScreenState extends State<IssuesScreen> {
  Future<void> _issueDetails(DemoIssue issue) async {
    var status = issue.status;
    final note = TextEditingController(text: issue.note);

    final saved = await showDialog<bool>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, refresh) => AlertDialog(
          scrollable: true,
          title: Text(issue.title),
          content: SizedBox(
            width: 560,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  '${issue.type} · ${issue.time} · ${issue.service}',
                  style: TextStyle(color: context.palette.muted, fontSize: 13),
                ),
                const SizedBox(height: 14),
                Text(
                  issue.detail,
                  style: const TextStyle(height: 1.5, fontSize: 13.5),
                ),
                const SizedBox(height: 14),
                const NoticeBanner(
                  message:
                      'Service diagnostic telemetry only. Contains no private document contents.',
                ),
                const SizedBox(height: 14),
                DropdownButtonFormField<String>(
                  initialValue: status,
                  decoration: const InputDecoration(labelText: 'Status'),
                  items: ['New', 'In Progress', 'Resolved']
                      .map((s) => DropdownMenuItem(value: s, child: Text(s)))
                      .toList(),
                  onChanged: (v) => refresh(() => status = v ?? status),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: note,
                  maxLines: 3,
                  decoration: const InputDecoration(
                    labelText: 'Administrative incident note',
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
              child: const Text('Save incident update'),
            ),
          ],
        ),
      ),
    );

    if (saved == true) {
      widget.controller.updateIssue(issue, status, note.text.trim());
    }
    note.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    final list = c.issues
        .where((i) => c.issueFilter == 'All' || i.status == c.issueFilter)
        .toList();

    return PageShell(
      title: 'Reported Issues',
      description:
          'Review reports, update their status and add incident notes.',
      content: [
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final status in ['All', 'New', 'In Progress', 'Resolved'])
            ChoiceChip(
                label: Text(status),
                selected: c.issueFilter == status,
                onSelected: (_) {
                  setState(() {
                    c.issueFilter = status;
                    c.notify();
                  });
                })
        ]),
        if (c.adminDataLoading) const LinearProgressIndicator(minHeight: 2),
        if (list.isEmpty)
          const AppCard(
            child: Padding(
              padding: EdgeInsets.all(28),
              child: Center(child: Text('No issues have been reported.')),
            ),
          )
        else
          AppCard(
            padding: const EdgeInsets.all(16),
            child: Column(
              children: [
                ...list.map(
                  (i) => IssueRow(
                    issue: i,
                    onTap: _issueDetails,
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }
}
