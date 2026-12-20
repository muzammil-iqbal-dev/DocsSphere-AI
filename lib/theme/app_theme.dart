import 'package:flutter/material.dart';

// Fixed high-contrast colour for the existing destructive action and toast.
abstract final class AppColors {
  static const danger = Color(0xFFB93936);
}

class Palette {
  const Palette(this.dark);
  final bool dark;
  Color get background =>
      dark ? const Color(0xFF0D181C) : const Color(0xFFF6F8F9);
  Color get surface => dark ? const Color(0xFF142328) : const Color(0xFFFFFFFF);
  Color get surfaceSubtle =>
      dark ? const Color(0xFF1B2D32) : const Color(0xFFF2F6F7);
  Color get surfaceHover =>
      dark ? const Color(0xFF20353A) : const Color(0xFFF7FAFA);
  Color get primary => dark ? const Color(0xFF65DCC2) : const Color(0xFF087768);
  Color get primaryHover =>
      dark ? const Color(0xFF9EEAD8) : const Color(0xFF066257);
  Color get primaryPale =>
      dark ? const Color(0xFF193E39) : const Color(0xFFE1F4EF);
  Color get primaryBorder =>
      dark ? const Color(0xFF2F6059) : const Color(0xFFB8E4DC);
  Color get secondary =>
      dark ? const Color(0xFF87B6FF) : const Color(0xFF357ACE);
  Color get secondaryHover =>
      dark ? const Color(0xFFB5D1FF) : const Color(0xFF265EA3);
  Color get secondaryPale =>
      dark ? const Color(0xFF213747) : const Color(0xFFEBF3FF);
  Color get secondaryBorder =>
      dark ? const Color(0xFF304955) : const Color(0xFFC9DCF4);
  Color get ink => dark ? const Color(0xFFE8F3F1) : const Color(0xFF14282C);
  Color get inkSubtle =>
      dark ? const Color(0xFFC7D8DA) : const Color(0xFF374B52);
  Color get muted => dark ? const Color(0xFFA0B6BB) : const Color(0xFF5B6E75);
  Color get mutedLight =>
      dark ? const Color(0xFFA1B4BA) : const Color(0xFF62757C);
  Color get line => dark ? const Color(0xFF2A4045) : const Color(0xFFE1E7E9);
  Color get lineSubtle =>
      dark ? const Color(0xFF22363B) : const Color(0xFFEBEFF0);
  Color get success => dark ? const Color(0xFF70DFC1) : const Color(0xFF087466);
  Color get successBg =>
      dark ? const Color(0xFF183C36) : const Color(0xFFE5F5EF);
  Color get successBorder =>
      dark ? const Color(0xFF29534D) : const Color(0xFFC1E8DD);
  Color get warning => dark ? const Color(0xFFF4B866) : const Color(0xFF97530B);
  Color get warningBg =>
      dark ? const Color(0xFF423426) : const Color(0xFFFFF3DE);
  Color get warningBorder =>
      dark ? const Color(0xFF5A4531) : const Color(0xFFF7D9AC);
  Color get danger => dark ? const Color(0xFFFF9486) : const Color(0xFFBD423D);
  Color get dangerBg =>
      dark ? const Color(0xFF462D2D) : const Color(0xFFFDEDEC);
  Color get dangerBorder =>
      dark ? const Color(0xFF5F3939) : const Color(0xFFF2D2D1);
  Color get info => dark ? const Color(0xFF87B6FF) : const Color(0xFF3269B9);
  Color get infoBg => dark ? const Color(0xFF1D3549) : const Color(0xFFECF3FF);
  Color get infoBorder =>
      dark ? const Color(0xFF2A4960) : const Color(0xFFD2E3F9);
  Color get adminPurple =>
      dark ? const Color(0xFFC8AEFF) : const Color(0xFF6B51AB);
  Color get adminPurpleBg =>
      dark ? const Color(0xFF322D45) : const Color(0xFFF2EDFF);
  Color get adminPurpleBorder =>
      dark ? const Color(0xFF4A4261) : const Color(0xFFE4DDF8);
  Color get onPrimary =>
      dark ? const Color(0xFF082821) : const Color(0xFFFFFFFF);
  Color get gold => dark ? const Color(0xFFF4B866) : const Color(0xFFE69A1B);
  Color get heroInk => dark ? const Color(0xFFE2FBF2) : const Color(0xFF103936);
  Color get heroSub => dark ? const Color(0xFFB7DBD4) : const Color(0xFF39645F);
}

extension WorkspaceStyle on BuildContext {
  Palette get palette => Palette(Theme.of(this).brightness == Brightness.dark);
  bool get reduceMotion => MediaQuery.disableAnimationsOf(this);
  bool get shortWindow => MediaQuery.sizeOf(this).height <= 850;
  double get pageInset => switch (MediaQuery.sizeOf(this).width) {
        < 760 => 15,
        < 1320 => 24,
        < 1600 => 36,
        _ => 48
      };
  double get sectionGap => shortWindow ? 16 : 22;
}

abstract final class LayoutTokens {
  static const drawer = 760.0, rail = 1100.0, maxBody = 1510.0;
  static const fast = Duration(milliseconds: 160),
      motion = Duration(milliseconds: 260);
}

class Appearance extends InheritedWidget {
  const Appearance({super.key, required this.change, required super.child});
  final ValueChanged<bool> change;
  static void setDark(BuildContext context, bool value) =>
      context.getInheritedWidgetOfExactType<Appearance>()?.change(value);
  @override
  bool updateShouldNotify(Appearance oldWidget) => false;
}

class ThemeButton extends StatelessWidget {
  const ThemeButton({super.key});
  @override
  Widget build(BuildContext context) {
    final dark = context.palette.dark;
    return IconButton(
        tooltip: dark ? 'Switch to light mode' : 'Switch to dark mode',
        onPressed: () => Appearance.setDark(context, !dark),
        icon:
            Icon(dark ? Icons.light_mode_outlined : Icons.dark_mode_outlined));
  }
}

class AppRadius {
  static const double sm = 6.0;
  static const double md = 8.0;
  static const double lg = 14.0;
  static const double xl = 18.0;
  static const double pill = 999.0;
}

class AppShadows {
  static const List<BoxShadow> subtle = [
    BoxShadow(
      color: Color(0x060F172A),
      blurRadius: 6,
      offset: Offset(0, 1),
    ),
  ];

  static const List<BoxShadow> card = [
    BoxShadow(
      color: Color(0x0A0F172A),
      blurRadius: 10,
      offset: Offset(0, 2),
    ),
  ];

  static const List<BoxShadow> hover = [
    BoxShadow(
      color: Color(0x140F172A),
      blurRadius: 18,
      offset: Offset(0, 4),
    ),
  ];

  static const List<BoxShadow> modal = [
    BoxShadow(
      color: Color(0x2E0F172A),
      blurRadius: 32,
      offset: Offset(0, 12),
    ),
  ];
}

class AppTheme {
  static final lightTheme = _build(false);
  static final darkTheme = _build(true);
  static ThemeData _build(bool dark) {
    final c = Palette(dark);
    final scheme = ColorScheme.fromSeed(
      seedColor: c.primary,
      brightness: dark ? Brightness.dark : Brightness.light,
      onPrimary: c.onPrimary,
      onSurface: c.ink,
      onSurfaceVariant: c.muted,
      primaryContainer: c.primaryPale,
      onPrimaryContainer: c.primary,
      outline: c.muted,
      outlineVariant: c.line,
      primary: c.primary,
      secondary: c.secondary,
      surface: c.surface,
      error: c.danger,
    );

    return ThemeData(
      useMaterial3: true,
      colorScheme: scheme,
      iconButtonTheme: IconButtonThemeData(
          style: IconButton.styleFrom(foregroundColor: c.inkSubtle)),
      scaffoldBackgroundColor: c.background,
      fontFamily: 'Segoe UI',
      fontFamilyFallback: const [
        'Noto Sans Arabic',
        'Noto Naskh Arabic',
        'Arial'
      ],
      hoverColor: c.primary.withValues(alpha: .065),
      focusColor: c.primary.withValues(alpha: .16),
      iconTheme: IconThemeData(color: c.inkSubtle, size: 20),
      popupMenuTheme: PopupMenuThemeData(
          color: c.surface,
          surfaceTintColor: Colors.transparent,
          elevation: 6,
          shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(AppRadius.md),
              side: BorderSide(color: c.line))),
      listTileTheme: ListTileThemeData(
          textColor: c.ink,
          iconColor: c.muted,
          shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(AppRadius.md))),
      progressIndicatorTheme: ProgressIndicatorThemeData(
          color: c.primary, linearTrackColor: c.surfaceSubtle),
      chipTheme: ChipThemeData(
          backgroundColor: c.surface,
          selectedColor: c.primaryPale,
          side: BorderSide(color: c.line),
          labelStyle: TextStyle(
              fontFamily: 'Segoe UI', color: c.inkSubtle, fontSize: 13),
          shape: const StadiumBorder()),
      typography: Typography.material2021(platform: TargetPlatform.windows),
      textTheme: TextTheme(
        displaySmall: TextStyle(
          fontSize: 30,
          fontWeight: FontWeight.w700,
          color: c.ink,
          letterSpacing: -0.5,
          height: 1.2,
        ),
        titleLarge: TextStyle(
          fontSize: 22,
          fontWeight: FontWeight.w700,
          color: c.ink,
          letterSpacing: -0.3,
          height: 1.25,
        ),
        titleMedium: TextStyle(
          fontSize: 17,
          fontWeight: FontWeight.w600,
          color: c.ink,
          height: 1.3,
        ),
        titleSmall: TextStyle(
          fontSize: 14,
          fontWeight: FontWeight.w600,
          color: c.ink,
          height: 1.3,
        ),
        bodyLarge: TextStyle(
          fontSize: 15,
          color: c.ink,
          height: 1.5,
        ),
        bodyMedium: TextStyle(
          fontSize: 13.5,
          color: c.ink,
          height: 1.5,
        ),
        bodySmall: TextStyle(
          fontSize: 12,
          color: c.muted,
          height: 1.4,
        ),
        labelLarge: TextStyle(
          fontSize: 13,
          fontWeight: FontWeight.w600,
          letterSpacing: 0.2,
        ),
        labelSmall: TextStyle(
          fontSize: 11,
          fontWeight: FontWeight.w600,
          letterSpacing: 0.4,
          color: c.muted,
        ),
      ),
      cardTheme: CardThemeData(
        color: c.surface,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.lg),
          side: BorderSide(color: c.line),
        ),
        margin: EdgeInsets.zero,
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: c.surface,
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        hintStyle: TextStyle(color: c.mutedLight, fontSize: 13.5),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.md),
          borderSide: BorderSide(color: c.line),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.md),
          borderSide: BorderSide(color: c.line),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.md),
          borderSide: BorderSide(color: c.primary, width: 1.6),
        ),
        errorBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.md),
          borderSide: BorderSide(color: c.danger),
        ),
        focusedErrorBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(AppRadius.md),
          borderSide: BorderSide(color: c.danger, width: 1.6),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: c.primary,
          foregroundColor: c.onPrimary,
          elevation: 0,
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(AppRadius.md),
          ),
          textStyle: const TextStyle(
            fontFamily: 'Segoe UI',
            fontFamilyFallback: ['Noto Sans Arabic', 'Arial'],
            fontSize: 13.5,
            fontWeight: FontWeight.w600,
            letterSpacing: 0.2,
          ),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          backgroundColor: c.surface,
          foregroundColor: c.ink,
          side: BorderSide(color: c.line),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(AppRadius.md),
          ),
          textStyle: const TextStyle(
            fontFamily: 'Segoe UI',
            fontFamilyFallback: ['Noto Sans Arabic', 'Arial'],
            fontSize: 13.5,
            fontWeight: FontWeight.w600,
            letterSpacing: 0.2,
          ),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: c.primary,
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(AppRadius.sm),
          ),
          textStyle: const TextStyle(
            fontFamily: 'Segoe UI',
            fontFamilyFallback: ['Noto Sans Arabic', 'Arial'],
            fontSize: 13,
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: c.surface,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppRadius.xl),
          side: BorderSide(color: c.line),
        ),
        titleTextStyle: TextStyle(
          fontFamily: 'Segoe UI',
          fontSize: 18,
          fontWeight: FontWeight.w700,
          color: c.ink,
        ),
      ),
      dividerTheme: DividerThemeData(
        color: c.line,
        thickness: 1,
        space: 1,
      ),
      tooltipTheme: TooltipThemeData(
        decoration: BoxDecoration(
          color: c.ink,
          borderRadius: BorderRadius.circular(AppRadius.sm),
        ),
        textStyle: TextStyle(
          fontFamily: 'Segoe UI',
          color: c.surface,
          fontSize: 11.5,
          fontWeight: FontWeight.w500,
        ),
        waitDuration: const Duration(milliseconds: 400),
      ),
    );
  }
}
