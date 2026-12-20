import 'package:flutter/material.dart';
import '../../theme/app_theme.dart';
import '../../widgets/app_components.dart';
import '../../widgets/page_shell.dart';
import '../../workspace/workspace_controller.dart';

/// Admin screen displaying service telemetry, latency, and microservice uptimes.
class HealthScreen extends StatelessWidget {
  final WorkspaceController controller;

  const HealthScreen({super.key, required this.controller});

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

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final usage = c.adminOverview['usage'] as Map<String, dynamic>? ?? {};
    final services = (c.adminOverview['services'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .toList();

    return PageShell(
      title: 'Usage & Service Health',
      description:
          'Review service status, response times and processing failures.',
      content: [
        if (c.adminDataLoading) const LinearProgressIndicator(minHeight: 2),
        LayoutBuilder(
          builder: (context, box) {
            final count = box.maxWidth > 950
                ? 4
                : box.maxWidth > 540
                    ? 2
                    : 1;

            return GridView.count(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              crossAxisCount: count,
              mainAxisSpacing: 14,
              crossAxisSpacing: 14,
              childAspectRatio:
                  (box.maxWidth - (count - 1) * 14) / (count * 132),
              children: [
                StatCard(
                  label: 'Active accounts',
                  value: '${usage['accounts'] ?? c.accounts.length}',
                  icon: Icons.people_outline,
                  detail: 'All registered accounts',
                ),
                StatCard(
                  label: 'Stored documents',
                  value: '${usage['uploads'] ?? 0}',
                  icon: Icons.upload_file_outlined,
                  detail: 'Total system storage count',
                ),
                StatCard(
                  label: 'Failed processing',
                  value: '${usage['failedProcessing'] ?? 0}',
                  icon: Icons.error_outline,
                  detail: 'Documents with failed processing',
                  accentColor: context.palette.secondary,
                ),
                StatCard(
                  label: 'Services available',
                  value:
                      '${services.where((s) => s['status'] == 'Ready' || s['status'] == 'Configured').length}/${services.length}',
                  icon: Icons.speed_outlined,
                  detail:
                      'Checked ${c.adminOverview['checkedAt'] ?? 'unknown time'}',
                  accentColor: context.palette.primary,
                ),
              ],
            );
          },
        ),
        const SizedBox(height: 16),
        AppCard(
          padding: const EdgeInsets.all(22),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _title(
                context,
                'Service status',
                icon: Icons.health_and_safety_outlined,
              ),
              const SizedBox(height: 12),
              ...(services.isEmpty
                      ? [
                          <String, dynamic>{
                            'name': 'Service telemetry',
                            'status': 'Unavailable',
                            'detail': 'Could not load service checks.'
                          }
                        ]
                      : services)
                  .map(
                (s) => ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(
                    s['name']?.toString() ?? 'Service',
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  subtitle: Text([
                    s['detail']?.toString() ?? '',
                    if (s['responseTimeMs'] is num) '${s['responseTimeMs']} ms',
                    if (s['lastKnownAt'] != null)
                      'Last available ${s['lastKnownAt']}',
                  ].where((part) => part.isNotEmpty).join(' · ')),
                  trailing:
                      StatusBadge(label: s['status']?.toString() ?? 'Unknown'),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
