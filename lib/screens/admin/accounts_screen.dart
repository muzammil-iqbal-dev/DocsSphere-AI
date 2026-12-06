import 'package:flutter/material.dart';
import '../../models/models.dart';
import '../../theme/app_theme.dart';
import '../../widgets/app_components.dart';
import '../../widgets/page_shell.dart';
import '../../workspace/workspace_controller.dart';

/// Admin screen for managing system user accounts and operational statuses.
class AccountsScreen extends StatefulWidget {
  final WorkspaceController controller;

  const AccountsScreen({super.key, required this.controller});

  @override
  State<AccountsScreen> createState() => _AccountsScreenState();
}

class _AccountsScreenState extends State<AccountsScreen> {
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

  Future<void> _accountDetails(DemoAccount a) async {
    final action = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Account Administration'),
        content: SizedBox(
          width: 520,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _detailField('User ID', a.id ?? 'N/A'),
                _detailField('Full Name', a.name),
                _detailField('Email', a.email),
                _detailField('Status', a.status),
                _detailField('Uploaded Docs', '${a.docCount} document(s)'),
                if (a.documents.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  const Text('Documents', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5)),
                  const SizedBox(height: 6),
                  SizedBox(
                    height: 120,
                    child: ListView(
                      shrinkWrap: true,
                      children: a.documents.map((document) {
                        final name = document['name']?.toString() ?? 'Unnamed document';
                        final category = document['category']?.toString() ?? 'Other';
                        return ListTile(
                          dense: true,
                          leading: const Icon(Icons.description_outlined, size: 18),
                          title: Text(name, style: const TextStyle(fontSize: 12.5)),
                          subtitle: Text(category, style: const TextStyle(fontSize: 11)),
                        );
                      }).toList(),
                    ),
                  ),
                ],
                _detailField(
                  'Created Date',
                  WorkspaceController.formatDate(a.created),
                ),
                _detailField('Last Activity', a.last),
                const SizedBox(height: 12),
                const NoticeBanner(
                  message:
                      'Document privacy boundary: Only aggregate document counts are visible. Personal filenames, OCR texts, and files are hidden from Admin tools.',
                  isSuccess: true,
                ),
              ],
            ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Close'),
          ),
          if (a.status == 'Active')
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
              onPressed: () => Navigator.pop(context, 'Suspend'),
              child: const Text('Suspend Account'),
            )
          else
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: AppColors.success),
              onPressed: () => Navigator.pop(context, 'Reactivate'),
              child: const Text('Reactivate Account'),
            ),
        ],
      ),
    );

    if (action == 'Suspend' || action == 'Reactivate') {
      if (!mounted) return;
      final isSuspend = action == 'Suspend';
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(isSuspend ? 'Confirm Suspend Account' : 'Confirm Reactivate Account'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                isSuspend
                    ? 'Are you sure you want to suspend this account? All active tokens will be revoked immediately.'
                    : 'Reactivate this account so the owner can sign in again?',
              ),
              const SizedBox(height: 12),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: AppColors.surfaceSubtle,
                  borderRadius: BorderRadius.circular(AppRadius.sm),
                  border: Border.all(color: AppColors.line),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    SelectableText(
                      'User ID: ${a.id ?? 'N/A'}',
                      style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5),
                    ),
                    const SizedBox(height: 4),
                    Text('Name: ${a.name}'),
                    Text('Email: ${a.email}'),
                  ],
                ),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              style: FilledButton.styleFrom(
                backgroundColor: isSuspend ? AppColors.danger : AppColors.success,
              ),
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(isSuspend ? 'Confirm Suspend' : 'Confirm Reactivate'),
            ),
          ],
        ),
      );
      if (confirmed != true) return;
      final newStatus = isSuspend ? 'Suspended' : 'Active';
      setState(() => a.status = newStatus);
      await widget.controller.updateAccountStatus(a, newStatus);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    final list = c.accounts
        .where(
          (a) =>
              (c.accountFilter == 'All' || a.status == c.accountFilter) &&
              '${a.name} ${a.email}'.toLowerCase().contains(
                    c.accountSearch.toLowerCase(),
                  ),
        )
        .toList();

    return PageShell(
      title: 'Manage Accounts',
      description:
          'Review account identities, verify operational status, and manage suspension policies.',
      content: [
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(AppRadius.lg),
            border: Border.all(color: AppColors.line),
          ),
          child: Wrap(
            spacing: 12,
            runSpacing: 10,
            children: [
              SizedBox(
                width: 300,
                child: TextField(
                  decoration: const InputDecoration(
                    prefixIcon: Icon(Icons.search, size: 18),
                    hintText: 'Search user name or email…',
                    isDense: true,
                  ),
                  onChanged: (v) {
                    setState(() {
                      c.accountSearch = v;
                      c.notify();
                    });
                  },
                ),
              ),
              Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
                decoration: BoxDecoration(
                  border: Border.all(color: AppColors.line),
                  borderRadius: BorderRadius.circular(AppRadius.md),
                ),
                child: DropdownButtonHideUnderline(
                  child: DropdownButton<String>(
                    value: c.accountFilter,
                    items: ['All', 'Active', 'Suspended']
                        .map(
                          (s) => DropdownMenuItem(value: s, child: Text(s)),
                        )
                        .toList(),
                    onChanged: (v) {
                      setState(() {
                        c.accountFilter = v ?? 'All';
                        c.notify();
                      });
                    },
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        AppCard(
          padding: const EdgeInsets.all(16),
          child: Column(
            children: [
              if (list.isEmpty)
                const Padding(
                  padding: EdgeInsets.all(32),
                  child: Text(
                    'No accounts match the criteria.',
                    style: TextStyle(color: AppColors.muted),
                  ),
                )
              else
                ...list.map(
                  (a) => ListTile(
                    leading: CircleAvatar(
                      backgroundColor: AppColors.primaryPale,
                      child: Text(
                        WorkspaceController.initials(a.name),
                        style: const TextStyle(
                          color: AppColors.primary,
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                    title: Text(
                      a.name,
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                    subtitle: Text(
                      '${a.email} · ${a.docCount} docs · ID: ${a.id ?? 'N/A'} · Registered ${WorkspaceController.formatDate(a.created)}',
                    ),
                    trailing: Wrap(
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 8,
                      children: [
                        StatusBadge(label: a.status),
                        OutlinedButton(
                          onPressed: () => _accountDetails(a),
                          child: const Text('Manage'),
                        ),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }
}
