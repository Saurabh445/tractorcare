import 'package:material_ui/material_ui.dart';

import '../tokens/tractorcare_tokens.dart';

/// Fonts bundled in this package (see pubspec.yaml). One family, Inter, for everything: headings are SemiBold/Bold
/// Inter in the charcoal text colour, sized for reading rather than for show.
const kBodyFont = 'packages/tractor_core/${TcFonts.body}';
const kHeadingFont = 'packages/tractor_core/${TcFonts.heading}';

/// One theme for both apps, built from the shared design tokens (packages/design_system).
ThemeData buildTractorTheme() {
  final scheme = ColorScheme.fromSeed(seedColor: TcColors.primary, brightness: Brightness.light).copyWith(
    primary: TcColors.primary,
    onPrimary: TcColors.onPrimary,
    primaryContainer: TcColors.primarySubtle,
    onPrimaryContainer: TcColors.onPrimarySubtle,
    // Dark forest green is the secondary colour; the warm yellow is the tertiary one. Selected items (the navigation
    // bar) use the light green tint, so a tinted selection reads as "this one is on".
    secondary: TcColors.secondary,
    onSecondary: TcColors.onSecondary,
    secondaryContainer: TcColors.primarySubtle,
    onSecondaryContainer: TcColors.onPrimarySubtle,
    tertiary: TcColors.accent,
    onTertiary: TcColors.onAccent,
    tertiaryContainer: TcColors.accentSubtle,
    onTertiaryContainer: TcColors.accentText,
    surface: TcColors.surface,
    onSurface: TcColors.text,
    onSurfaceVariant: TcColors.textMuted,
    outline: TcColors.borderStrong,
    outlineVariant: TcColors.border,
    error: TcColors.danger,
    errorContainer: TcColors.dangerSubtle,
    surfaceTint: Colors.transparent,
  );
  final radius = BorderRadius.circular(TcRadius.md);
  const heading = TextStyle(fontFamily: kHeadingFont, color: TcColors.text, letterSpacing: -0.1);
  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    fontFamily: kBodyFont,
    scaffoldBackgroundColor: TcColors.background,
    // Body text is at least 16 sp: these are people reading outdoors, often with dirty hands and tired eyes.
    textTheme: TextTheme(
      headlineMedium: heading.copyWith(fontSize: 24, fontWeight: FontWeight.w700, height: 1.25),
      headlineSmall: heading.copyWith(fontSize: 21, fontWeight: FontWeight.w700, height: 1.3),
      titleLarge: heading.copyWith(fontSize: 18, fontWeight: FontWeight.w600),
      titleMedium: heading.copyWith(fontSize: 16, fontWeight: FontWeight.w600),
      bodyLarge: const TextStyle(fontSize: 16, color: TcColors.text, height: 1.4),
      bodyMedium: const TextStyle(fontSize: 16, color: TcColors.text, height: 1.4),
      bodySmall: const TextStyle(fontSize: 14, color: TcColors.textMuted, height: 1.35),
      labelLarge: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
    ),
    // A plain white bar with a hairline underneath and a charcoal title, like most commercial apps.
    appBarTheme: const AppBarTheme(
      backgroundColor: TcColors.surface,
      foregroundColor: TcColors.text,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      shape: Border(bottom: BorderSide(color: TcColors.border)),
      titleTextStyle: TextStyle(fontFamily: kHeadingFont, fontSize: 18, fontWeight: FontWeight.w600, color: TcColors.text),
    ),
    cardTheme: CardThemeData(
      color: TcColors.surface,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(TcRadius.md), side: const BorderSide(color: TcColors.border)),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(64, 50),
        shape: RoundedRectangleBorder(borderRadius: radius),
        textStyle: const TextStyle(fontFamily: kHeadingFont, fontSize: 15.5, fontWeight: FontWeight.w600, letterSpacing: 0.1),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(64, 50),
        shape: RoundedRectangleBorder(borderRadius: radius),
        side: const BorderSide(color: TcColors.borderStrong),
        foregroundColor: TcColors.primary,
        textStyle: const TextStyle(fontFamily: kHeadingFont, fontSize: 15.5, fontWeight: FontWeight.w600, letterSpacing: 0.1),
      ),
    ),
    textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(minimumSize: const Size(48, 48), textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600))),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: TcColors.surface,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
      border: OutlineInputBorder(borderRadius: radius, borderSide: const BorderSide(color: TcColors.borderStrong)),
      enabledBorder: OutlineInputBorder(borderRadius: radius, borderSide: const BorderSide(color: TcColors.borderStrong)),
      focusedBorder: OutlineInputBorder(borderRadius: radius, borderSide: const BorderSide(color: TcColors.primary, width: 2)),
      errorBorder: OutlineInputBorder(borderRadius: radius, borderSide: const BorderSide(color: TcColors.danger)),
      labelStyle: const TextStyle(fontSize: 16, color: TcColors.textMuted),
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: TcColors.surface,
      // The selected tab is red: the brand's second colour marks "you are here" in both apps.
      indicatorColor: TcColors.brandSubtle,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      height: 66,
      iconTheme: WidgetStateProperty.resolveWith((s) => IconThemeData(color: s.contains(WidgetState.selected) ? TcColors.brand : TcColors.textMuted, size: 24)),
      labelTextStyle: WidgetStateProperty.resolveWith(
        (s) => TextStyle(fontSize: 12, fontWeight: s.contains(WidgetState.selected) ? FontWeight.w600 : FontWeight.w500, color: s.contains(WidgetState.selected) ? TcColors.onBrandSubtle : TcColors.textMuted),
      ),
    ),
    tabBarTheme: const TabBarThemeData(
      indicatorColor: TcColors.brand,
      labelColor: TcColors.onBrandSubtle,
      unselectedLabelColor: TcColors.textMuted,
      labelStyle: TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
      unselectedLabelStyle: TextStyle(fontSize: 15, fontWeight: FontWeight.w500),
      dividerColor: TcColors.border,
    ),
    badgeTheme: const BadgeThemeData(backgroundColor: TcColors.brand, textColor: TcColors.onBrand),
    chipTheme: ChipThemeData(
      selectedColor: TcColors.primarySubtle,
      side: const BorderSide(color: TcColors.border),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(TcRadius.sm + 2)),
      labelStyle: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500, color: TcColors.text),
    ),
    floatingActionButtonTheme: const FloatingActionButtonThemeData(backgroundColor: TcColors.primary, foregroundColor: TcColors.onPrimary),
    // Short fade-and-slide between screens; the back gesture keeps working as before.
    pageTransitionsTheme: const PageTransitionsTheme(
      builders: {
        TargetPlatform.android: FadeForwardsPageTransitionsBuilder(),
        TargetPlatform.iOS: FadeForwardsPageTransitionsBuilder(),
        TargetPlatform.windows: FadeForwardsPageTransitionsBuilder(),
        TargetPlatform.linux: FadeForwardsPageTransitionsBuilder(),
        TargetPlatform.macOS: FadeForwardsPageTransitionsBuilder(),
        TargetPlatform.fuchsia: FadeForwardsPageTransitionsBuilder(),
      },
    ),
    snackBarTheme: SnackBarThemeData(behavior: SnackBarBehavior.floating, backgroundColor: TcColors.text, shape: RoundedRectangleBorder(borderRadius: radius)),
    dividerTheme: const DividerThemeData(color: TcColors.border, space: 1),
    progressIndicatorTheme: const ProgressIndicatorThemeData(color: TcColors.primary),
    switchTheme: SwitchThemeData(
      thumbColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? Colors.white : null),
      trackColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? TcColors.primary : null),
    ),
  );
}

/// The one key action on a screen (Book now, Send code, Send request, Open job): TractorCare red. Every other filled
/// button stays green, so red keeps meaning "this is the next step".
final ButtonStyle brandButtonStyle = FilledButton.styleFrom(backgroundColor: TcColors.brand, foregroundColor: TcColors.onBrand);
