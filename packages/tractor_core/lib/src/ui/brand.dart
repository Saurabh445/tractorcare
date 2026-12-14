import '../i18n/i18n.dart';
import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../tokens/tractorcare_tokens.dart';

/// The platform's photographs (openly licensed, see assets/images/credits.json and the Image credits screen). Each
/// one is used for one purpose, so no single tractor picture is repeated across every screen.
enum TcImage {
  heroField('hero-field'),
  heroPlough('hero-plough'),
  tractorRed('tractor-red'),
  workshop('workshop'),
  mechanic('mechanic'),
  servicing('service-servicing'),
  repair('service-repair'),
  parts('service-parts'),
  oil('service-oil'),
  other('service-other'),
  tools('tools'),
  engine('engine');

  const TcImage(this.id);
  final String id;
  String get asset => 'assets/images/$id.jpg';
}

/// True when the device (or the person) asks for less motion; every animation here checks it.
bool reduceMotion(BuildContext context) => MediaQuery.maybeDisableAnimationsOf(context) ?? false;

/// A photograph in a rounded frame. It fades in when decoded and falls back to a green panel with an icon if the
/// file cannot be read, so a screen never shows a broken image.
class TcPhoto extends StatelessWidget {
  const TcPhoto(this.image, {super.key, this.height, this.width, this.radius = TcRadius.md, this.fallbackIcon = Icons.agriculture, this.alignment = Alignment.center});
  final TcImage image;
  final double? height;
  final double? width;
  final double radius;
  final IconData fallbackIcon;
  final Alignment alignment;

  @override
  Widget build(BuildContext context) {
    final still = reduceMotion(context);
    return ClipRRect(
      borderRadius: BorderRadius.circular(radius),
      child: SizedBox(
        height: height,
        width: width,
        child: Image.asset(
          image.asset,
          package: 'tractor_core',
          fit: BoxFit.cover,
          alignment: alignment,
          excludeFromSemantics: true,
          frameBuilder: (context, child, frame, sync) => sync || still
              ? child
              : AnimatedOpacity(opacity: frame == null ? 0 : 1, duration: const Duration(milliseconds: 180), curve: Curves.easeOut, child: child),
          errorBuilder: (context, _, _) => Container(
            color: TcColors.primarySubtle,
            alignment: Alignment.center,
            child: Icon(fallbackIcon, size: 40, color: TcColors.primary),
          ),
        ),
      ),
    );
  }
}

/// A promotion card: text and an action on white, the photograph beside it, untouched (no tint or fade over it).
/// The same layout commercial apps use for an offer or a featured service.
class HeroBanner extends StatelessWidget {
  const HeroBanner({super.key, required this.image, required this.title, this.subtitle, this.action, this.height = 152, this.alignment = Alignment.center});
  final TcImage image;
  final String title;
  final String? subtitle;
  final Widget? action;
  final double height;
  final Alignment alignment;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Container(
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        color: TcColors.surface,
        borderRadius: BorderRadius.circular(TcRadius.md),
        border: Border.all(color: TcColors.border),
      ),
      // At least [height] tall, taller when large text needs the room (never clipped).
      child: ConstrainedBox(
        constraints: BoxConstraints(minHeight: height),
        child: IntrinsicHeight(
          child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Expanded(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(TcSpace.lg, TcSpace.lg, TcSpace.md, TcSpace.lg),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
                  Text(title, style: t.titleMedium?.copyWith(fontSize: 17, height: 1.25)),
                  if (subtitle != null) ...[
                    const SizedBox(height: 4),
                    Text(subtitle!, style: t.bodySmall),
                  ],
                  if (action != null) ...[const SizedBox(height: TcSpace.md), action!],
                ]),
              ),
            ),
            SizedBox(width: 128, child: TcPhoto(image, radius: 0, alignment: alignment)),
          ]),
        ),
      ),
    );
  }
}

/// The TractorMitra mark: a tractor in a square red tile, with the brand name beside or under it.
class BrandMark extends StatelessWidget {
  const BrandMark({super.key, required this.name, this.onDark = false, this.size = 40, this.tagline});
  final String name;
  final bool onDark;
  final double size;
  final String? tagline;

  @override
  Widget build(BuildContext context) {
    return Row(mainAxisSize: MainAxisSize.min, children: [
      Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          color: onDark ? Colors.white : TcColors.brand,
          borderRadius: BorderRadius.circular(size * 0.18),
        ),
        child: Icon(Icons.agriculture, size: size * 0.62, color: onDark ? TcColors.brand : Colors.white),
      ),
      const SizedBox(width: 10),
      Flexible(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
          Text(name, style: TextStyle(fontFamily: TcFonts.heading, package: 'tractor_core', fontSize: size * 0.46, fontWeight: FontWeight.w700, letterSpacing: -0.2, color: onDark ? Colors.white : TcColors.text, height: 1.1)),
          if (tagline != null) Text(tagline!, style: TextStyle(fontSize: 12.5, color: onDark ? const Color(0xFFDCEADF) : TcColors.textMuted)),
        ]),
      ),
    ]);
  }
}

/// A flat grey placeholder that pulses gently while content loads, instead of a blank screen. The pulse runs for a
/// limited time (no endless animation) and not at all when reduced motion is asked for.
class Skeleton extends StatefulWidget {
  const Skeleton({super.key, this.height = 16, this.width, this.radius = TcRadius.md});
  final double height;
  final double? width;
  final double radius;

  @override
  State<Skeleton> createState() => _SkeletonState();
}

class _SkeletonState extends State<Skeleton> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 900));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!reduceMotion(context) && !_c.isAnimating) _c.repeat(count: 30, reverse: true);
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ExcludeSemantics(
      child: AnimatedBuilder(
        animation: _c,
        builder: (context, _) => Container(
          height: widget.height,
          width: widget.width,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(widget.radius),
            color: Color.lerp(const Color(0xFFE7E9E6), const Color(0xFFF0F1EF), _c.value),
          ),
        ),
      ),
    );
  }
}

/// A list of card-shaped skeletons: what a screen shows while its list loads.
class SkeletonList extends StatelessWidget {
  const SkeletonList({super.key, this.count = 3, this.label = 'Loading'});
  final int count;
  final String label;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: label,
      liveRegion: true,
      child: Padding(
        padding: const EdgeInsets.all(TcSpace.lg),
        child: Column(children: [
          for (var i = 0; i < count; i++)
            Container(
              margin: const EdgeInsets.only(bottom: TcSpace.md),
              padding: const EdgeInsets.all(TcSpace.lg),
              decoration: BoxDecoration(color: TcColors.surface, borderRadius: BorderRadius.circular(TcRadius.md), border: Border.all(color: TcColors.border)),
              child: const Row(children: [
                Skeleton(height: 48, width: 48, radius: 6),
                SizedBox(width: TcSpace.md),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Skeleton(height: 14, width: 140),
                    SizedBox(height: 10),
                    Skeleton(height: 12),
                    SizedBox(height: 8),
                    Skeleton(height: 12, width: 90),
                  ]),
                ),
              ]),
            ),
        ]),
      ),
    );
  }
}

/// Kept for the cards that use it. Cards no longer shrink under a finger: the ink ripple of the card itself is the tap
/// feedback, as in platform apps.
class Pressable extends StatefulWidget {
  const Pressable({super.key, required this.child});
  final Widget child;

  @override
  State<Pressable> createState() => _PressableState();
}

class _PressableState extends State<Pressable> {
  @override
  Widget build(BuildContext context) {
    return widget.child;
  }
}

/// A short fade the first time a list appears; only the first few items are staggered, and only slightly.
class EntranceFade extends StatefulWidget {
  const EntranceFade({super.key, required this.child, this.index = 0});
  final Widget child;
  final int index;

  @override
  State<EntranceFade> createState() => _EntranceFadeState();
}

class _EntranceFadeState extends State<EntranceFade> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 200));
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    if (reduceMotion(context)) {
      _c.value = 1;
    } else {
      Future<void>.delayed(Duration(milliseconds: 25 * widget.index.clamp(0, 3)), () {
        if (mounted) _c.forward();
      });
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return FadeTransition(opacity: CurvedAnimation(parent: _c, curve: Curves.easeOut), child: widget.child);
  }
}

/// A green tick that settles in (a quick, calm scale, no bounce): the confirmation after something important succeeded (a booking sent, a job finished).
class SuccessTick extends StatelessWidget {
  const SuccessTick({super.key, this.size = 72});
  final double size;

  @override
  Widget build(BuildContext context) {
    final circle = Container(
      width: size,
      height: size,
      decoration: const BoxDecoration(color: TcColors.primary, shape: BoxShape.circle),
      child: Icon(Icons.check_rounded, color: Colors.white, size: size * 0.6),
    );
    if (reduceMotion(context)) return circle;
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: const Duration(milliseconds: 240),
      curve: Curves.easeOut,
      builder: (context, v, child) => Transform.scale(scale: 0.85 + 0.15 * v, child: Opacity(opacity: v.clamp(0, 1), child: child)),
      child: circle,
    );
  }
}

/// A round icon tile with a label under it: the service categories and quick actions.
class IconTile extends StatelessWidget {
  const IconTile({super.key, required this.icon, required this.label, required this.onTap, this.color = TcColors.primary, this.background = TcColors.primarySubtle});
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final Color color;
  final Color background;

  @override
  Widget build(BuildContext context) {
    return Pressable(
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(TcRadius.md),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: TcSpace.sm, horizontal: 4),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Container(
              width: 52,
              height: 52,
              decoration: BoxDecoration(color: background, borderRadius: BorderRadius.circular(TcRadius.md)),
              child: Icon(icon, color: color, size: 26),
            ),
            const SizedBox(height: 6),
            Text(label, textAlign: TextAlign.center, maxLines: 2, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: TcColors.text, height: 1.2)),
          ]),
        ),
      ),
    );
  }
}

/// One photograph's credit line, read from assets/images/credits.json.
class ImageCredit {
  const ImageCredit({required this.id, required this.shows, required this.author, required this.licence, this.licenceUrl, required this.source, required this.changes});
  final String id;
  final String shows;
  final String author;
  final String licence;
  final String? licenceUrl;
  final String source;
  final String changes;

  static Future<List<ImageCredit>> load() async {
    final raw = await rootBundle.loadString('packages/tractor_core/assets/images/credits.json');
    final list = (jsonDecode(raw) as Map<String, dynamic>)['images'] as List;
    return [
      for (final m in list.cast<Map<String, dynamic>>())
        ImageCredit(
          id: m['id'] as String,
          shows: m['shows'] as String,
          author: m['author'] as String,
          licence: m['licence'] as String,
          licenceUrl: m['licenceUrl'] as String?,
          source: m['source'] as String,
          changes: m['changes'] as String,
        ),
    ];
  }
}

/// Who took each photograph and under which licence: required by the licences, and reachable from Profile.
class ImageCreditsScreen extends StatelessWidget {
  const ImageCreditsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Image credits'))),
      body: FutureBuilder<List<ImageCredit>>(
        future: ImageCredit.load(),
        builder: (context, snap) {
          if (!snap.hasData) return const SkeletonList();
          return ListView(
            padding: const EdgeInsets.all(TcSpace.lg),
            children: [
              Text(tr('The photographs in this app are openly licensed. Thank you to their authors.'), style: t.bodyMedium),
              const SizedBox(height: TcSpace.lg),
              for (final c in snap.data!)
                Padding(
                  padding: const EdgeInsets.only(bottom: TcSpace.md),
                  child: Card(
                    child: InkWell(
                      borderRadius: BorderRadius.circular(TcRadius.md),
                      onTap: () => launchUrl(Uri.parse(c.source), mode: LaunchMode.externalApplication),
                      child: Padding(
                        padding: const EdgeInsets.all(TcSpace.md),
                        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          TcPhoto(TcImage.values.firstWhere((i) => i.id == c.id, orElse: () => TcImage.tools), width: 72, height: 56, radius: TcRadius.sm),
                          const SizedBox(width: TcSpace.md),
                          Expanded(
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text(c.shows, style: t.bodyMedium?.copyWith(fontWeight: FontWeight.w600)),
                              const SizedBox(height: 2),
                              Text(tr('By {author} · {licence}', {'author': c.author, 'licence': c.licence}), style: t.bodySmall),
                              Text(c.changes, style: t.bodySmall?.copyWith(fontSize: 12)),
                            ]),
                          ),
                          const Icon(Icons.open_in_new, size: 18, color: TcColors.textMuted),
                        ]),
                      ),
                    ),
                  ),
                ),
            ],
          );
        },
      ),
    );
  }
}

/// The top of a Profile screen: initials in a circle, the name and a line under it, on a plain white card.
class ProfileHeader extends StatelessWidget {
  const ProfileHeader({super.key, required this.name, this.subtitle, this.trailing});
  final String name;
  final String? subtitle;
  final Widget? trailing;

  String get _initials {
    // Words only: a note such as "(demo)" in the name is not part of anyone's initials.
    final parts = name.trim().split(RegExp(r'\s+')).where((p) => RegExp(r'^\p{L}', unicode: true).hasMatch(p)).toList();
    if (parts.isEmpty) return '?';
    return (parts.first[0] + (parts.length > 1 ? parts.last[0] : '')).toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Container(
      padding: const EdgeInsets.all(TcSpace.lg),
      decoration: BoxDecoration(
        color: TcColors.surface,
        borderRadius: BorderRadius.circular(TcRadius.md),
        border: Border.all(color: TcColors.border),
      ),
      child: Row(children: [
        CircleAvatar(
          radius: 28,
          backgroundColor: TcColors.primarySubtle,
          child: Text(_initials, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700, color: TcColors.primary)),
        ),
        const SizedBox(width: TcSpace.lg),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(name, style: t.titleLarge),
            if (subtitle != null) Text(subtitle!, style: t.bodySmall?.copyWith(fontSize: 14.5)),
          ]),
        ),
        ?trailing,
      ]),
    );
  }
}

/// A plain row that opens the Image credits screen; put it near the bottom of Profile.
class ImageCreditsTile extends StatelessWidget {
  const ImageCreditsTile({super.key, required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Card(
      clipBehavior: Clip.antiAlias,
      child: ListTile(
        onTap: onTap,
        leading: const Icon(Icons.photo_library_outlined, color: TcColors.primary),
        title: Text(tr('Image credits')),
        subtitle: Text(tr('Who took the photographs in this app')),
        trailing: const Icon(Icons.chevron_right),
      ),
    );
  }
}
