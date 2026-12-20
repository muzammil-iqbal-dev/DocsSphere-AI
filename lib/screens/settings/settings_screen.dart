import 'package:flutter/material.dart';
import '../../theme/app_theme.dart';
import '../../widgets/app_components.dart';
import '../../widgets/page_shell.dart';
import '../../workspace/workspace_controller.dart';

/// Settings screen for managing notifications, accessibility guidance, and workspace data reset.
class SettingsScreen extends StatelessWidget {
  final WorkspaceController controller;
  final VoidCallback? onShowNotifications;
  final VoidCallback? onResetDemo;

  const SettingsScreen({
    super.key,
    required this.controller,
    this.onShowNotifications,
    this.onResetDemo,
  });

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

    return PageShell(
      title: 'Settings',
      description:
          'Manage preferences, notification reminders, and local workspace data.',
      content: [
        LayoutBuilder(
          builder: (context, box) {
            final notify = AppCard(
              padding: const EdgeInsets.all(22),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _title(
                    context,
                    'Reminders & Alerts',
                    icon: Icons.notifications_active_outlined,
                  ),
                  const SizedBox(height: 10),
                  Text(
                    'Configure in-app expiry reminders for upcoming renewal deadlines.',
                    style: TextStyle(color: context.palette.muted, height: 1.5),
                  ),
                  const SizedBox(height: 14),
                  OutlinedButton.icon(
                    onPressed: onShowNotifications,
                    icon: const Icon(Icons.notifications_none),
                    label: const Text('Notification center'),
                  ),
                  TextButton(
                    onPressed: () {
                      c.reminderDismissed = false;
                      c.notify();
                      c.toast('Reminder banners restored.');
                    },
                    child: const Text('Restore dismissed home reminders'),
                  ),
                ],
              ),
            );

            final access = AppCard(
              padding: const EdgeInsets.all(22),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _title(
                    context,
                    'Accessibility & Theme',
                    icon: Icons.accessibility_new_outlined,
                  ),
                  const SizedBox(height: 10),
                  Row(children: [
                    for (final dark in [false, true])
                      Expanded(
                          child: Padding(
                              padding: const EdgeInsets.all(4),
                              child: OutlinedButton(
                                  style: OutlinedButton.styleFrom(
                                      padding: const EdgeInsets.all(9),
                                      side: BorderSide(
                                          color: context.palette.dark == dark
                                              ? context.palette.primary
                                              : context.palette.line,
                                          width: 2)),
                                  onPressed: () =>
                                      Appearance.setDark(context, dark),
                                  child: Column(children: [
                                    Container(
                                        height: 65,
                                        padding: const EdgeInsets.all(7),
                                        color: Palette(dark).background,
                                        child: Row(children: [
                                          Expanded(
                                              child: ColoredBox(
                                                  color: Palette(dark).surface,
                                                  child:
                                                      const SizedBox.expand())),
                                          const SizedBox(width: 5),
                                          Expanded(
                                              flex: 3,
                                              child: Column(
                                                  crossAxisAlignment:
                                                      CrossAxisAlignment
                                                          .stretch,
                                                  children: [
                                                    Expanded(
                                                        child: ColoredBox(
                                                            color: Palette(dark)
                                                                .primaryPale)),
                                                    const SizedBox(height: 4),
                                                    Expanded(
                                                        child: ColoredBox(
                                                            color: Palette(dark)
                                                                .surface))
                                                  ]))
                                        ])),
                                    const SizedBox(height: 5),
                                    Row(children: [
                                      Expanded(
                                          child: Text(dark ? 'Dark' : 'Light')),
                                      if (context.palette.dark == dark)
                                        Icon(Icons.check,
                                            size: 16,
                                            color: context.palette.primary)
                                    ])
                                  ]))))
                  ]),
                  const SizedBox(height: 12),
                  const NoticeBanner(
                    message:
                        'Shortcut tip: Press Tab to navigate controls, Enter to activate, and Ctrl+K to search.',
                  ),
                ],
              ),
            );

            final reset = AppCard(
              padding: const EdgeInsets.all(22),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _title(context, 'Data & Privacy',
                      icon: Icons.restart_alt_outlined),
                  const SizedBox(height: 10),
                  Text(
                    'Reset the workspace to the initial sample document set at any time.',
                    style: TextStyle(color: context.palette.muted),
                  ),
                  const SizedBox(height: 14),
                  OutlinedButton.icon(
                    onPressed: onResetDemo,
                    icon: const Icon(Icons.restore),
                    label: const Text('Reset demonstration data'),
                  ),
                ],
              ),
            );

            final session = AppCard(
              padding: const EdgeInsets.all(22),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _title(context, 'Session', icon: Icons.logout_outlined),
                  const SizedBox(height: 10),
                  Text(
                    'Return to the role access screen.',
                    style: TextStyle(color: context.palette.muted),
                  ),
                  const SizedBox(height: 14),
                  OutlinedButton.icon(
                    onPressed: () => c.confirmLogout(context),
                    icon: const Icon(Icons.logout),
                    label: const Text('Sign out'),
                  ),
                ],
              ),
            );

            final widgets = [access, notify, reset, session];

            return box.maxWidth > 850
                ? Wrap(spacing: 16, runSpacing: 16, children: [
                    for (final w in widgets)
                      SizedBox(width: (box.maxWidth - 16) / 2, child: w)
                  ])
                : Column(
                    children: widgets
                        .map(
                          (w) => Padding(
                            padding: const EdgeInsets.only(bottom: 16),
                            child: w,
                          ),
                        )
                        .toList(),
                  );
          },
        ),
      ],
    );
  }
}
