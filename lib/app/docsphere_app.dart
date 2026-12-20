import 'package:flutter/material.dart';
import '../theme/app_theme.dart';
import '../workspace/workspace_shell.dart';

class DocSphereApp extends StatefulWidget {
  const DocSphereApp({super.key});
  @override
  State<DocSphereApp> createState() => _DocSphereAppState();
}

class _DocSphereAppState extends State<DocSphereApp> {
  ThemeMode mode = ThemeMode.light;
  @override
  Widget build(BuildContext context) => Appearance(
      change: (dark) =>
          setState(() => mode = dark ? ThemeMode.dark : ThemeMode.light),
      child: MaterialApp(
          title: 'DocSphereAI — Your Second Brain',
          debugShowCheckedModeBanner: false,
          theme: AppTheme.lightTheme,
          darkTheme: AppTheme.darkTheme,
          themeMode: mode,
          themeAnimationDuration:
              MediaQuery.maybeDisableAnimationsOf(context) == true
                  ? Duration.zero
                  : LayoutTokens.motion,
          home: const WorkspaceShell()));
}
