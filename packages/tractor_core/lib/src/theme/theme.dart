import 'package:material_ui/material_ui.dart';

import '../tokens/tractorcare_tokens.dart';

/// Fonts bundled in this package (see pubspec.yaml). One family, Inter, for everything: headings are SemiBold/Bold
/// Inter in the charcoal text colour, sized for reading rather than for show.
const kBodyFont = 'packages/tractor_core/${TcFonts.body}';
const kHeadingFont = 'packages/tractor_core/${TcFonts.heading}';

/// One radius scale for both apps (and the dashboard, through the same tokens):
/// controls (buttons, inputs, chips, menus) 8, cards and panels 12, dialogs and bottom sheets 16.
/// Nothing is pill-shaped except true circles (avatars, dots).
final _control = BorderRadius.circular(TcRadius.md);
final _card = BorderRadius.circular(TcRadius.lg);
final _sheet = BorderRadius.circular(TcRadius.xl);

const _buttonText = TextStyle(fontFamily: kHeadingFont, fontSize: 15.5, fontWeight: FontWeight.w600, letterSpacing: 0.1);
const _buttonSize = Size(64, 52);
const _buttonPadding = EdgeInsets.symmetric(horizontal: 20, vertical: 12);

/// Filled buttons: [bg] at rest, a darker [pressed] shade while held, and a quiet grey when disabled so a button
/// that cannot be used never looks like one that can.
ButtonStyle _filled(Color bg, Color fg, Color pressed) => ButtonStyle(
      minimumSize: const WidgetStatePropertyAll(_buttonSize),
      padding: const WidgetStatePropertyAll(_buttonPadding),
      shape: WidgetStatePropertyAll(RoundedRectangleBorder(borderRadius: _control)),
      textStyle: const WidgetStatePropertyAll(_buttonText),
      elevation: const WidgetStatePropertyAll(0),
      backgroundColor: WidgetStateProperty.resolveWith((s) {
        if (s.contains(WidgetState.disabled)) return TcColors.border;
        if (s.contains(WidgetState.pressed)) return pressed;
        return bg;
      }),
      foregroundColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.disabled) ? TcColors.textMuted : fg),
      overlayColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.hovered) || s.contains(WidgetState.focused) ? fg.withValues(alpha: 0.08) : Colors.transparent),
      side: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.focused) ? const BorderSide(color: TcColors.accent, width: 2) : BorderSide.none),
    );

/// One theme for both apps, built from the shared design tokens (packages/design_system).
ThemeData buildTractorTheme() {
  final scheme = ColorScheme.fromSeed(seedColor: TcColors.primary, brightness: Brightness.light).copyWith(
    primary: TcColors.primary,
    onPrimary: TcColors.onPrimary,
    primaryContainer: TcColors.primarySubtle,
    onPrimaryContainer: TcColors.onPrimarySubtle,
    // Secondary green for supporting panels; the warm yellow is the tertiary accent. Selected items use the light
    // green tint, so a tinted selection reads as "this one is on".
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
    surfaceContainerLowest: TcColors.surface,
    surfaceContainerLow: TcColors.surface,
    surfaceContainer: TcColors.surface,
    surfaceContainerHigh: TcColors.surface,
    surfaceContainerHighest: TcColors.background,
    outline: TcColors.borderStrong,
    outlineVariant: TcColors.border,
    error: TcColors.danger,
    errorContainer: TcColors.dangerSubtle,
    surfaceTint: Colors.transparent,
    shadow: const Color(0xFF1D2320),
  );
  const heading = TextStyle(fontFamily: kHeadingFont, color: TcColors.text, letterSpacing: -0.1);
  final controlBorder = OutlineInputBorder(borderRadius: _control, borderSide: const BorderSide(color: TcColors.borderStrong));
  final menuShape = RoundedRectangleBorder(borderRadius: _control, side: const BorderSide(color: TcColors.border));
  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    fontFamily: kBodyFont,
    scaffoldBackgroundColor: TcColors.background,
    // A plain ripple, not the sparkle: quick feedback that does not draw attention to itself.
    splashFactory: InkRipple.splashFactory,
    highlightColor: TcColors.primary.withValues(alpha: 0.04),
    // Body text is at least 16 sp: these are people reading outdoors, often with dirty hands and tired eyes.
    textTheme: TextTheme(
      headlineMedium: heading.copyWith(fontSize: 24, fontWeight: FontWeight.w700, height: 1.25),
      headlineSmall: heading.copyWith(fontSize: 21, fontWeight: FontWeight.w700, height: 1.3),
      titleLarge: heading.copyWith(fontSize: 18, fontWeight: FontWeight.w600, height: 1.3),
      titleMedium: heading.copyWith(fontSize: 16, fontWeight: FontWeight.w600, height: 1.3),
      titleSmall: heading.copyWith(fontSize: 14.5, fontWeight: FontWeight.w600, height: 1.3),
      bodyLarge: const TextStyle(fontSize: 16, color: TcColors.text, height: 1.4),
      bodyMedium: const TextStyle(fontSize: 16, color: TcColors.text, height: 1.4),
      bodySmall: const TextStyle(fontSize: 14, color: TcColors.textMuted, height: 1.35),
      labelLarge: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
      labelMedium: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: TcColors.textMuted),
    ),
    iconTheme: const IconThemeData(color: TcColors.textMuted, size: 24),
    // A plain white bar with a hairline underneath and a charcoal title, like most commercial apps.
    appBarTheme: const AppBarTheme(
      backgroundColor: TcColors.surface,
      foregroundColor: TcColors.text,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleSpacing: 16,
      shape: Border(bottom: BorderSide(color: TcColors.border)),
      iconTheme: IconThemeData(color: TcColors.text, size: 24),
      titleTextStyle: TextStyle(fontFamily: kHeadingFont, fontSize: 18, fontWeight: FontWeight.w600, color: TcColors.text),
    ),
    cardTheme: CardThemeData(
      color: TcColors.surface,
      elevation: 0,
      margin: EdgeInsets.zero,
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(borderRadius: _card, side: const BorderSide(color: TcColors.border)),
    ),
    filledButtonTheme: FilledButtonThemeData(style: _filled(TcColors.primary, TcColors.onPrimary, TcColors.primaryPressed)),
    elevatedButtonTheme: ElevatedButtonThemeData(style: _filled(TcColors.primary, TcColors.onPrimary, TcColors.primaryPressed)),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: ButtonStyle(
        minimumSize: const WidgetStatePropertyAll(_buttonSize),
        padding: const WidgetStatePropertyAll(_buttonPadding),
        shape: WidgetStatePropertyAll(RoundedRectangleBorder(borderRadius: _control)),
        textStyle: const WidgetStatePropertyAll(_buttonText),
        backgroundColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.pressed) ? TcColors.primarySubtle : TcColors.surface),
        foregroundColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.disabled) ? TcColors.textMuted : TcColors.primary),
        overlayColor: WidgetStatePropertyAll(TcColors.primary.withValues(alpha: 0.05)),
        side: WidgetStateProperty.resolveWith((s) {
          if (s.contains(WidgetState.disabled)) return const BorderSide(color: TcColors.border);
          if (s.contains(WidgetState.focused) || s.contains(WidgetState.pressed)) return const BorderSide(color: TcColors.primary, width: 1.5);
          return const BorderSide(color: TcColors.borderStrong);
        }),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        minimumSize: const Size(48, 48),
        padding: const EdgeInsets.symmetric(horizontal: 12),
        shape: RoundedRectangleBorder(borderRadius: _control),
        foregroundColor: TcColors.primary,
        textStyle: const TextStyle(fontFamily: kHeadingFont, fontSize: 15.5, fontWeight: FontWeight.w600),
      ),
    ),
    iconButtonTheme: IconButtonThemeData(
      style: IconButton.styleFrom(minimumSize: const Size(48, 48), shape: RoundedRectangleBorder(borderRadius: _control), foregroundColor: TcColors.text),
    ),
    segmentedButtonTheme: SegmentedButtonThemeData(
      style: ButtonStyle(
        shape: WidgetStatePropertyAll(RoundedRectangleBorder(borderRadius: _control)),
        side: const WidgetStatePropertyAll(BorderSide(color: TcColors.borderStrong)),
        backgroundColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? TcColors.primarySubtle : TcColors.surface),
        foregroundColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? TcColors.onPrimarySubtle : TcColors.text),
        textStyle: const WidgetStatePropertyAll(TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: TcColors.surface,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
      border: controlBorder,
      enabledBorder: controlBorder,
      disabledBorder: OutlineInputBorder(borderRadius: _control, borderSide: const BorderSide(color: TcColors.border)),
      focusedBorder: OutlineInputBorder(borderRadius: _control, borderSide: const BorderSide(color: TcColors.primary, width: 2)),
      errorBorder: OutlineInputBorder(borderRadius: _control, borderSide: const BorderSide(color: TcColors.danger)),
      focusedErrorBorder: OutlineInputBorder(borderRadius: _control, borderSide: const BorderSide(color: TcColors.danger, width: 2)),
      labelStyle: const TextStyle(fontSize: 16, color: TcColors.textMuted),
      floatingLabelStyle: WidgetStateTextStyle.resolveWith((s) => TextStyle(
            fontSize: 15,
            fontWeight: FontWeight.w500,
            color: s.contains(WidgetState.error) ? TcColors.danger : s.contains(WidgetState.focused) ? TcColors.primary : TcColors.textMuted,
          )),
      hintStyle: TextStyle(fontSize: 16, color: TcColors.textMuted.withValues(alpha: 0.8)),
      helperStyle: const TextStyle(fontSize: 13.5, color: TcColors.textMuted),
      errorStyle: const TextStyle(fontSize: 13.5, color: TcColors.danger),
      prefixIconColor: TcColors.textMuted,
      suffixIconColor: TcColors.textMuted,
    ),
    dropdownMenuTheme: DropdownMenuThemeData(
      menuStyle: MenuStyle(
        backgroundColor: const WidgetStatePropertyAll(TcColors.surface),
        surfaceTintColor: const WidgetStatePropertyAll(Colors.transparent),
        shape: WidgetStatePropertyAll(menuShape),
        elevation: const WidgetStatePropertyAll(3),
      ),
    ),
    menuTheme: MenuThemeData(
      style: MenuStyle(
        backgroundColor: const WidgetStatePropertyAll(TcColors.surface),
        surfaceTintColor: const WidgetStatePropertyAll(Colors.transparent),
        shape: WidgetStatePropertyAll(menuShape),
        elevation: const WidgetStatePropertyAll(3),
      ),
    ),
    popupMenuTheme: PopupMenuThemeData(
      color: TcColors.surface,
      surfaceTintColor: Colors.transparent,
      elevation: 3,
      shape: menuShape,
      textStyle: const TextStyle(fontSize: 15.5, color: TcColors.text),
    ),
    dialogTheme: DialogThemeData(
      backgroundColor: TcColors.surface,
      surfaceTintColor: Colors.transparent,
      elevation: 6,
      shape: RoundedRectangleBorder(borderRadius: _sheet),
      titleTextStyle: heading.copyWith(fontSize: 19, fontWeight: FontWeight.w700, height: 1.3),
      contentTextStyle: const TextStyle(fontSize: 16, color: TcColors.text, height: 1.45),
      actionsPadding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
    ),
    bottomSheetTheme: const BottomSheetThemeData(
      backgroundColor: TcColors.surface,
      surfaceTintColor: Colors.transparent,
      modalBackgroundColor: TcColors.surface,
      elevation: 0,
      modalElevation: 8,
      dragHandleColor: TcColors.borderStrong,
      dragHandleSize: Size(40, 4),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(TcRadius.xl))),
      clipBehavior: Clip.antiAlias,
    ),
    listTileTheme: ListTileThemeData(
      iconColor: TcColors.textMuted,
      textColor: TcColors.text,
      titleTextStyle: const TextStyle(fontFamily: kBodyFont, fontSize: 16, fontWeight: FontWeight.w500, color: TcColors.text),
      subtitleTextStyle: const TextStyle(fontFamily: kBodyFont, fontSize: 14, color: TcColors.textMuted, height: 1.35),
      contentPadding: const EdgeInsets.symmetric(horizontal: 16),
      minVerticalPadding: 10,
      shape: RoundedRectangleBorder(borderRadius: _control),
    ),
    expansionTileTheme: const ExpansionTileThemeData(
      iconColor: TcColors.primary,
      collapsedIconColor: TcColors.textMuted,
      shape: Border(),
      collapsedShape: Border(),
      tilePadding: EdgeInsets.symmetric(horizontal: 16),
      childrenPadding: EdgeInsets.fromLTRB(16, 0, 16, 16),
    ),
    checkboxTheme: CheckboxThemeData(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(TcRadius.sm)),
      side: const BorderSide(color: TcColors.borderStrong, width: 1.5),
      fillColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? TcColors.primary : TcColors.surface),
      checkColor: const WidgetStatePropertyAll(TcColors.onPrimary),
    ),
    radioTheme: RadioThemeData(fillColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? TcColors.primary : TcColors.borderStrong)),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: TcColors.surface,
      // The selected tab is red: the brand's second colour marks "you are here" in both apps. A rounded rectangle,
      // like every other control, instead of the default pill.
      indicatorColor: TcColors.brandSubtle,
      indicatorShape: RoundedRectangleBorder(borderRadius: _control),
      surfaceTintColor: Colors.transparent,
      shadowColor: const Color(0xFF1D2320),
      elevation: 0,
      height: 68,
      labelBehavior: NavigationDestinationLabelBehavior.alwaysShow,
      iconTheme: WidgetStateProperty.resolveWith((s) => IconThemeData(color: s.contains(WidgetState.selected) ? TcColors.brand : TcColors.textMuted, size: 24)),
      labelTextStyle: WidgetStateProperty.resolveWith(
        (s) => TextStyle(fontSize: 12, fontWeight: s.contains(WidgetState.selected) ? FontWeight.w700 : FontWeight.w500, color: s.contains(WidgetState.selected) ? TcColors.onBrandSubtle : TcColors.textMuted),
      ),
    ),
    tabBarTheme: TabBarThemeData(
      indicator: const UnderlineTabIndicator(borderSide: BorderSide(color: TcColors.brand, width: 3), borderRadius: BorderRadius.vertical(top: Radius.circular(3))),
      indicatorSize: TabBarIndicatorSize.label,
      labelColor: TcColors.onBrandSubtle,
      unselectedLabelColor: TcColors.textMuted,
      labelStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
      unselectedLabelStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500),
      dividerColor: TcColors.border,
      overlayColor: WidgetStatePropertyAll(TcColors.brand.withValues(alpha: 0.05)),
    ),
    badgeTheme: const BadgeThemeData(backgroundColor: TcColors.brand, textColor: TcColors.onBrand),
    chipTheme: ChipThemeData(
      backgroundColor: TcColors.surface,
      selectedColor: TcColors.primarySubtle,
      showCheckmark: false,
      side: WidgetStateBorderSide.resolveWith((s) => BorderSide(color: s.contains(WidgetState.selected) ? TcColors.primary : TcColors.borderStrong, width: s.contains(WidgetState.selected) ? 1.5 : 1)),
      shape: RoundedRectangleBorder(borderRadius: _control),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      labelStyle: WidgetStateTextStyle.resolveWith(
        (s) => TextStyle(fontSize: 14.5, fontWeight: s.contains(WidgetState.selected) ? FontWeight.w600 : FontWeight.w500, color: s.contains(WidgetState.selected) ? TcColors.onPrimarySubtle : TcColors.text),
      ),
    ),
    floatingActionButtonTheme: FloatingActionButtonThemeData(
      backgroundColor: TcColors.primary,
      foregroundColor: TcColors.onPrimary,
      elevation: 2,
      highlightElevation: 4,
      shape: RoundedRectangleBorder(borderRadius: _card),
    ),
    tooltipTheme: TooltipThemeData(
      decoration: BoxDecoration(color: TcColors.text, borderRadius: BorderRadius.circular(TcRadius.sm + 2)),
      textStyle: const TextStyle(fontSize: 13, color: Colors.white),
      waitDuration: const Duration(milliseconds: 400),
    ),
    datePickerTheme: DatePickerThemeData(
      backgroundColor: TcColors.surface,
      surfaceTintColor: Colors.transparent,
      headerBackgroundColor: TcColors.primary,
      headerForegroundColor: TcColors.onPrimary,
      shape: RoundedRectangleBorder(borderRadius: _sheet),
      dayShape: WidgetStatePropertyAll(RoundedRectangleBorder(borderRadius: _control)),
      todayBorder: const BorderSide(color: TcColors.primary),
      confirmButtonStyle: TextButton.styleFrom(foregroundColor: TcColors.primary, textStyle: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15.5)),
      cancelButtonStyle: TextButton.styleFrom(foregroundColor: TcColors.textMuted, textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15.5)),
    ),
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
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: TcColors.text,
      contentTextStyle: const TextStyle(fontFamily: kBodyFont, fontSize: 15, color: Colors.white, height: 1.35),
      actionTextColor: TcColors.accent,
      elevation: 4,
      insetPadding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
      shape: RoundedRectangleBorder(borderRadius: _control),
    ),
    dividerTheme: const DividerThemeData(color: TcColors.border, space: 1, thickness: 1),
    progressIndicatorTheme: const ProgressIndicatorThemeData(color: TcColors.primary, linearTrackColor: TcColors.primarySubtle, circularTrackColor: Colors.transparent),
    switchTheme: SwitchThemeData(
      thumbColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? Colors.white : TcColors.borderStrong),
      trackColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? TcColors.primary : TcColors.background),
      trackOutlineColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? TcColors.primary : TcColors.borderStrong),
    ),
  );
}

/// The one key action on a screen (Book now, Send code, Send request, Open job): TractorMitra red. Every other filled
/// button stays green, so red keeps meaning "this is the next step".
final ButtonStyle brandButtonStyle = _filled(TcColors.brand, TcColors.onBrand, TcColors.brandHover);

/// A destructive action (delete, cancel a booking): the danger red with the same shape and states as other buttons.
final ButtonStyle dangerButtonStyle = _filled(TcColors.danger, Colors.white, const Color(0xFF991818));
