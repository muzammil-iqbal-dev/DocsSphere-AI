import 'package:flutter/material.dart';
import '../theme/app_theme.dart';

/// Standard page layout wrapper with responsive header, badges, actions, and consistent spacing.
class PageShell extends StatelessWidget {
  final String title;
  final String description;
  final List<Widget> content;
  final List<Widget> actions;
  final String? categoryBadge;

  const PageShell({
    super.key,
    required this.title,
    required this.description,
    required this.content,
    this.actions = const [],
    this.categoryBadge,
  });

  @override
  Widget build(BuildContext context) {
    final inset = context.pageInset;
    return SingleChildScrollView(
        key: ValueKey('page-shell-$title'),
        padding: EdgeInsets.fromLTRB(
            inset, context.shortWindow ? 18 : 28, inset, 32),
        child: Align(
            alignment: Alignment.topCenter,
            child: ConstrainedBox(
                constraints:
                    const BoxConstraints(maxWidth: LayoutTokens.maxBody),
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (title.isNotEmpty) ...[
                        LayoutBuilder(builder: (context, box) {
                          final heading = Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                if (categoryBadge != null)
                                  Padding(
                                      padding: const EdgeInsets.only(bottom: 6),
                                      child: Text(categoryBadge!.toUpperCase(),
                                          style: TextStyle(
                                              color: context.palette.primary,
                                              fontWeight: FontWeight.w600,
                                              letterSpacing: 1))),
                                Text(title,
                                    style: Theme.of(context)
                                        .textTheme
                                        .displaySmall),
                                if (description.isNotEmpty) ...[
                                  const SizedBox(height: 5),
                                  Text(description,
                                      style: TextStyle(
                                          color: context.palette.muted,
                                          height: 1.5))
                                ]
                              ]);
                          final buttons = Wrap(
                              spacing: 10, runSpacing: 8, children: actions);
                          if (actions.isEmpty) return heading;
                          return box.maxWidth < 820
                              ? Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                      heading,
                                      const SizedBox(height: 12),
                                      buttons
                                    ])
                              : Row(children: [
                                  Expanded(child: heading),
                                  const SizedBox(width: 20),
                                  ConstrainedBox(
                                      constraints: BoxConstraints(
                                          maxWidth: box.maxWidth * .48),
                                      child: buttons)
                                ]);
                        }),
                        SizedBox(height: context.sectionGap)
                      ],
                      for (final (i, widget) in content.indexed) ...[
                        if (i > 0 &&
                            widget is! SizedBox &&
                            content[i - 1] is! SizedBox)
                          SizedBox(height: context.sectionGap),
                        widget
                      ]
                    ]))));
  }
}
