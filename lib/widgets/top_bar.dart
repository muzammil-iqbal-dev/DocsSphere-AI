import 'package:flutter/material.dart';
import '../theme/app_theme.dart';
import '../workspace/workspace_controller.dart';

class TopBar extends StatefulWidget {
  const TopBar(
      {super.key,
      required this.controller,
      required this.onShowNotifications,
      required this.onToggle,
      required this.focusNode});
  final WorkspaceController controller;
  final VoidCallback onShowNotifications, onToggle;
  final FocusNode focusNode;
  @override
  State<TopBar> createState() => _TopBarState();
}

class _TopBarState extends State<TopBar> {
  @override
  Widget build(BuildContext context) {
    final c = widget.controller, p = context.palette;
    final width = MediaQuery.sizeOf(context).width;
    return Container(
        height: context.shortWindow ? 60 : 68,
        padding: EdgeInsets.symmetric(
            horizontal: width < 760 ? 6 : context.pageInset - 6),
        decoration: BoxDecoration(
            color: p.surface,
            border: Border(bottom: BorderSide(color: p.line))),
        child: Row(children: [
          IconButton(
              tooltip: 'Toggle sidebar',
              icon: const Icon(Icons.vertical_split_outlined),
              onPressed: widget.onToggle),
          if (width >= 960) ...[
            const VerticalDivider(indent: 20, endIndent: 20, width: 24),
            Expanded(
                child: Text(c.page,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                        fontWeight: FontWeight.w600, fontSize: 15)))
          ],
          Expanded(
              flex: 2,
              child: Center(
                  child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 490),
                      child: TextField(
                        focusNode: widget.focusNode,
                        controller: c.searchTopBarController,
                        decoration: InputDecoration(
                            hintText: 'Search documents…',
                            fillColor: p.background,
                            isDense: true,
                            prefixIcon: const Icon(Icons.search, size: 20),
                            prefixIconConstraints: const BoxConstraints(
                                minWidth: 40, minHeight: 36),
                            suffixIconConstraints:
                                const BoxConstraints(maxHeight: 36),
                            suffixIcon: c.searchTopBarController.text.isNotEmpty
                                ? IconButton(
                                    tooltip: 'Clear search',
                                    icon: const Icon(Icons.close, size: 16),
                                    onPressed: () {
                                      c.searchTopBarController.clear();
                                      c.query = '';
                                      c.notify();
                                      setState(() {});
                                    })
                                : width < 760
                                    ? null
                                    : Padding(
                                        padding:
                                            const EdgeInsets.only(right: 9),
                                        child: DecoratedBox(
                                            decoration: BoxDecoration(
                                                color: p.surface,
                                                border:
                                                    Border.all(color: p.line),
                                                borderRadius:
                                                    BorderRadius.circular(5)),
                                            child: Padding(
                                                padding:
                                                    const EdgeInsets.symmetric(
                                                        horizontal: 6,
                                                        vertical: 2),
                                                child: Text('Ctrl K',
                                                    style: Theme.of(context)
                                                        .textTheme
                                                        .bodySmall)))),
                            contentPadding:
                                const EdgeInsets.symmetric(vertical: 9)),
                        onChanged: (v) {
                          c.query = v;
                          c.notify();
                          setState(() {});
                        },
                        onSubmitted: (v) {
                          c.query = v;
                          c.go('Smart Search');
                        },
                      )))),
          if (width >= 960) const Spacer(),
          const ThemeButton(),
          IconButton(
            tooltip: 'Notifications',
            onPressed: widget.onShowNotifications,
            icon: Badge(
              isLabelVisible: !c.admin &&
                  !c.reminderDismissed &&
                  c.expiryDocs.any((d) => c.expiryState(d) != 'Valid'),
              smallSize: 8,
              backgroundColor: p.danger,
              child: const Icon(Icons.notifications_none_outlined, size: 22),
            ),
          ),
          if (width >= 600)
            const VerticalDivider(indent: 20, endIndent: 20, width: 24),
          if (width >= 600)
            InkWell(
              borderRadius: BorderRadius.circular(AppRadius.pill),
              onTap: () => c.go('Profile'),
              child: Padding(
                padding: const EdgeInsets.all(4),
                child: CircleAvatar(
                  radius: 16,
                  backgroundColor: c.admin ? p.adminPurpleBg : p.primaryPale,
                  child: Text(
                    WorkspaceController.initials(c.userName),
                    style: TextStyle(
                      fontSize: 11.5,
                      color: c.admin ? p.adminPurple : p.primary,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
              ),
            ),
        ]));
  }
}
