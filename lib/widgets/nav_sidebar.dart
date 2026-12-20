import 'package:flutter/material.dart';
import '../theme/app_theme.dart';
import '../workspace/workspace_controller.dart';
import 'visuals.dart';

class NavSidebar extends StatelessWidget {
  const NavSidebar(
      {super.key,
      required this.controller,
      this.collapsed = false,
      this.onNavigate});
  final WorkspaceController controller;
  final bool collapsed;
  final VoidCallback? onNavigate;
  @override
  Widget build(BuildContext context) {
    final c = controller, p = context.palette;
    final nav = c.admin ? c.adminNav : c.ownerNav;
    final small = context.shortWindow;
    final sections = <String, List<String>>{
      if (c.admin)
        'Management': [
          for (final item in nav)
            if (item.$1 == 'Management') item.$3
        ]
      else ...{
        'Workspace': [
          'Home',
          'Document Library',
          'Smart Search',
          'AI Assistant',
          'Life Canvas'
        ],
        'Collections': [
          'Favourites',
          'Pinned Documents',
          'Hidden Documents',
          'Deleted Documents'
        ],
        'Planning': ['Goal Dashboard', 'Calendar', 'Expiry Tracking'],
      }
    };
    void go(String label) {
      onNavigate?.call();
      c.go(label,
          onError: () => c.toast(
              'Admin accounts cannot open private document workspaces.',
              error: true));
    }

    final wide = MediaQuery.sizeOf(context).width >= 1320;
    Widget entry(String label) {
      final item = nav.firstWhere((e) => e.$3 == label);
      final active = c.page == label ||
          (c.page == 'Document Details' && label == 'Document Library');
      final glyph = switch (label) {
        'Home' => Icons.home_outlined,
        'AI Assistant' => Icons.auto_awesome_outlined,
        'Calendar' => Icons.calendar_month_outlined,
        'Expiry Tracking' => Icons.schedule_outlined,
        _ => item.$2
      };
      final count = label == 'Expiry Tracking'
          ? c.expiryDocs.where((d) => c.expiryState(d) != 'Valid').length
          : 0;
      return Tooltip(
          message: collapsed ? label : '',
          child: Semantics(
              selected: active,
              label: collapsed ? label : null,
              child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 1),
                  child: Material(
                      color: active ? p.primaryPale : Colors.transparent,
                      animationDuration: context.reduceMotion
                          ? Duration.zero
                          : LayoutTokens.fast,
                      borderRadius: BorderRadius.circular(8),
                      child: InkWell(
                          onTap: () => go(label),
                          borderRadius: BorderRadius.circular(8),
                          child: Container(
                              constraints:
                                  BoxConstraints(minHeight: small ? 34 : 39),
                              padding: EdgeInsets.symmetric(
                                  horizontal: collapsed ? 0 : 11, vertical: 5),
                              child: Row(
                                  mainAxisAlignment: MainAxisAlignment.center,
                                  children: [
                                    Icon(glyph,
                                        size: 20,
                                        color: active ? p.primary : p.muted),
                                    if (!collapsed) ...[
                                      const SizedBox(width: 12),
                                      Expanded(
                                          child: Text(label,
                                              style: TextStyle(
                                                  fontSize: wide ? 14 : 13.5,
                                                  color: active
                                                      ? p.primary
                                                      : p.inkSubtle,
                                                  fontWeight: active
                                                      ? FontWeight.w600
                                                      : FontWeight.w500))),
                                      if (count > 0)
                                        Container(
                                            padding: const EdgeInsets.symmetric(
                                                horizontal: 7, vertical: 2),
                                            decoration: BoxDecoration(
                                                color: p.dangerBg,
                                                borderRadius:
                                                    BorderRadius.circular(7)),
                                            child: Text('$count',
                                                style: TextStyle(
                                                    color: p.danger,
                                                    fontSize: 12,
                                                    fontWeight:
                                                        FontWeight.w600)))
                                    ]
                                  ])))))));
    }

    final avatar = CircleAvatar(
        radius: 18,
        backgroundColor: p.primaryPale,
        child: Text(WorkspaceController.initials(c.userName),
            style: TextStyle(
                color: p.primary, fontSize: 13, fontWeight: FontWeight.w700)));
    return AnimatedContainer(
        duration: context.reduceMotion ? Duration.zero : LayoutTokens.motion,
        curve: Curves.easeOutCubic,
        width: collapsed
            ? 76
            : wide
                ? 242
                : 224,
        clipBehavior: Clip.hardEdge,
        decoration: BoxDecoration(
            color: p.surface, border: Border(right: BorderSide(color: p.line))),
        child: OverflowBox(
            alignment: Alignment.centerLeft,
            minWidth: collapsed
                ? 76
                : wide
                    ? 242
                    : 224,
            maxWidth: collapsed
                ? 76
                : wide
                    ? 242
                    : 224,
            child: SafeArea(
                child: Column(children: [
              SizedBox(
                  height: small ? 60 : 68,
                  child: Align(
                      alignment:
                          collapsed ? Alignment.center : Alignment.centerLeft,
                      child: Padding(
                          padding: EdgeInsets.symmetric(
                              horizontal: collapsed ? 0 : 20),
                          child: BrandLogo(compact: collapsed)))),
              Expanded(
                  child: ListView(
                      padding: EdgeInsets.symmetric(horizontal: wide ? 15 : 11),
                      children: [
                    for (final group in sections.entries) ...[
                      if (collapsed)
                        const Padding(
                            padding: EdgeInsets.symmetric(vertical: 10),
                            child: Divider())
                      else
                        Padding(
                            padding: EdgeInsets.fromLTRB(
                                12, small ? 12 : 18, 0, small ? 6 : 9),
                            child: Text(group.key.toUpperCase(),
                                style: TextStyle(
                                    color: p.muted,
                                    fontSize: 10.5,
                                    letterSpacing: 1.25,
                                    fontWeight: FontWeight.w600))),
                      ...group.value.map(entry)
                    ],
                    if (MediaQuery.sizeOf(context).height < 600) ...[
                      if (!c.admin) entry('Report Issue'),
                      entry('Settings')
                    ]
                  ])),
              const Divider(),
              Padding(
                  padding: EdgeInsets.symmetric(
                      horizontal: 12, vertical: small ? 6 : 11),
                  child: Column(children: [
                    if (MediaQuery.sizeOf(context).height >= 600) ...[
                      if (!c.admin) entry('Report Issue'),
                      entry('Settings'),
                      const Divider(height: 18)
                    ],
                    Row(children: [
                      Expanded(
                          child: Tooltip(
                              message: 'Profile',
                              child: InkWell(
                                  onTap: () => go('Profile'),
                                  borderRadius: BorderRadius.circular(8),
                                  child: Padding(
                                      padding: const EdgeInsets.symmetric(
                                          horizontal: 5, vertical: 4),
                                      child: Row(
                                          mainAxisAlignment:
                                              MainAxisAlignment.center,
                                          children: [
                                            avatar,
                                            if (!collapsed) ...[
                                              const SizedBox(width: 10),
                                              Expanded(
                                                  child: Column(
                                                      crossAxisAlignment:
                                                          CrossAxisAlignment
                                                              .start,
                                                      children: [
                                                    Text(c.userName,
                                                        maxLines: 1,
                                                        overflow: TextOverflow
                                                            .ellipsis,
                                                        style: const TextStyle(
                                                            fontWeight:
                                                                FontWeight
                                                                    .w600)),
                                                    Text(
                                                        c.admin
                                                            ? 'Administrator'
                                                            : 'Document owner',
                                                        style: Theme.of(context)
                                                            .textTheme
                                                            .bodySmall)
                                                  ]))
                                            ]
                                          ]))))),
                      if (!collapsed)
                        IconButton(
                            tooltip: 'Log out',
                            onPressed: () => c.confirmLogout(context),
                            icon: const Icon(Icons.logout, size: 19))
                    ])
                  ]))
            ]))));
  }
}
