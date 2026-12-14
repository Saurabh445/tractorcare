import '../i18n/i18n.dart';
import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../tokens/tractorcare_tokens.dart';
import 'brand.dart';

/// A small looping farm scene for the sign-in screens: a TractorMitra-red tractor drives across a field, wheels
/// turning, dust behind it and smoke from the exhaust, under slowly drifting clouds.
///
/// Drawn in code (no image or video files) on two layers: the landscape is painted once per size, and only the moving
/// layer repaints each frame. One controller drives everything; with reduced motion asked for (or in widget tests,
/// see [animationsEnabled]) it shows a still frame.
class TractorFieldScene extends StatefulWidget {
  const TractorFieldScene({super.key, this.height});

  /// Fixed height; null fills the parent.
  final double? height;

  /// Switched off by the widget-test helper, so screens with the scene can still "settle".
  static bool animationsEnabled = true;

  @override
  State<TractorFieldScene> createState() => _TractorFieldSceneState();
}

class _TractorFieldSceneState extends State<TractorFieldScene> with SingleTickerProviderStateMixin {
  // One 45 s loop: the tractor crosses three times, the clouds once, so the loop joins up without a jump.
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(seconds: 45));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final still = reduceMotion(context) || !TractorFieldScene.animationsEnabled;
    if (still) {
      _c.stop();
      _c.value = 0.12; // tractor in view, a pleasant still picture
    } else if (!_c.isAnimating) {
      _c.repeat();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final scene = ClipRRect(
      borderRadius: BorderRadius.circular(TcRadius.md),
      child: Stack(fit: StackFit.expand, children: [
        const RepaintBoundary(child: CustomPaint(painter: _LandscapePainter())),
        RepaintBoundary(child: CustomPaint(painter: _MovingPainter(_c))),
      ]),
    );
    return Semantics(
      image: true,
      label: tr('A red TractorMitra tractor driving across a field'),
      excludeSemantics: true,
      child: widget.height == null ? scene : SizedBox(height: widget.height, width: double.infinity, child: scene),
    );
  }
}

// ---------------------------------------------------------------------------------------------------- palette

const _sky = Color(0xFFDDEFF3);
const _skyLow = Color(0xFFEFF7F2);
const _sun = Color(0xFFF7DC8A);
const _hillFar = Color(0xFFB4D3A6);
const _hillNear = Color(0xFF93BF86);
const _field = Color(0xFF8DB870);
const _fieldRow = Color(0xFF6E9F57);
const _crop = Color(0xFF4F8A45);
const _soil = Color(0xFFD8C298);
const _soilDark = Color(0xFFC2A877);
const _trunk = Color(0xFF7A5A3C);
const _tyre = Color(0xFF262B28);
const _dust = Color(0xFFC9AE80);

/// Layout shared by both layers, so the tractor sits exactly on the track.
class _Geo {
  _Geo(Size s)
      : w = s.width,
        h = s.height,
        horizon = s.height * 0.56,
        track = s.height * 0.9,
        // One tractor "unit": the tractor is about 150 x 100 units. Bounded by both sides so it suits a short phone
        // banner and a tall tablet panel alike.
        u = math.min(s.height * 0.0042, s.width * 0.0026);
  final double w, h, horizon, track, u;
}

// ------------------------------------------------------------------------------------------------- landscape

class _LandscapePainter extends CustomPainter {
  const _LandscapePainter();

  @override
  void paint(Canvas canvas, Size size) {
    final g = _Geo(size);
    final w = g.w, h = g.h;
    final p = Paint()..isAntiAlias = true;

    // Sky: two flat bands, lighter near the horizon.
    canvas.drawRect(Offset.zero & size, p..color = _sky);
    canvas.drawRect(Rect.fromLTWH(0, h * 0.34, w, h * 0.3), p..color = _skyLow);
    canvas.drawCircle(Offset(w * 0.84, h * 0.2), h * 0.075, p..color = _sun);

    // Hills.
    final far = Path()
      ..moveTo(0, h * 0.5)
      ..quadraticBezierTo(w * 0.2, h * 0.36, w * 0.45, h * 0.47)
      ..quadraticBezierTo(w * 0.7, h * 0.56, w, h * 0.42)
      ..lineTo(w, g.horizon + 4)
      ..lineTo(0, g.horizon + 4)
      ..close();
    canvas.drawPath(far, p..color = _hillFar);
    final near = Path()
      ..moveTo(0, h * 0.57)
      ..quadraticBezierTo(w * 0.3, h * 0.47, w * 0.62, h * 0.55)
      ..quadraticBezierTo(w * 0.82, h * 0.6, w, h * 0.53)
      ..lineTo(w, g.horizon + 8)
      ..lineTo(0, g.horizon + 8)
      ..close();
    canvas.drawPath(near, p..color = _hillNear);

    // A small red barn with a white silo on the far hill.
    final bx = w * 0.7, by = h * 0.5, bs = h * 0.075;
    canvas.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(bx + bs * 1.05, by - bs * 1.15, bs * 0.42, bs * 1.15), Radius.circular(bs * 0.2)), p..color = Colors.white);
    final barn = Path()
      ..moveTo(bx, by)
      ..lineTo(bx, by - bs * 0.7)
      ..lineTo(bx + bs * 0.5, by - bs * 1.05)
      ..lineTo(bx + bs, by - bs * 0.7)
      ..lineTo(bx + bs, by)
      ..close();
    canvas.drawPath(barn, p..color = TcColors.brand);
    final door = Rect.fromLTWH(bx + bs * 0.32, by - bs * 0.45, bs * 0.36, bs * 0.45);
    canvas.drawRect(door, p..color = Colors.white);
    final x = Paint()
      ..color = TcColors.brand
      ..strokeWidth = math.max(1, bs * 0.06);
    canvas.drawLine(door.topLeft, door.bottomRight, x);
    canvas.drawLine(door.topRight, door.bottomLeft, x);

    // Field with crop rows.
    canvas.drawRect(Rect.fromLTWH(0, g.horizon, w, h - g.horizon), p..color = _field);
    final rowTop = g.horizon + h * 0.03, rowBottom = g.track - h * 0.1;
    var i = 0;
    for (var y = rowTop; y < rowBottom; y += h * 0.045, i++) {
      canvas.drawRect(Rect.fromLTWH(0, y, w, h * 0.018), p..color = _fieldRow);
      // Small crop tufts along the row, offset every other row.
      final step = h * 0.07;
      for (var cx = (i.isEven ? 0.0 : step / 2); cx < w; cx += step) {
        canvas.drawCircle(Offset(cx, y + h * 0.004), h * 0.011, p..color = _crop);
      }
    }

    // Fence along the back of the field.
    final fy = g.horizon + h * 0.005;
    final post = Paint()
      ..color = Colors.white.withValues(alpha: 0.85)
      ..strokeWidth = math.max(1, h * 0.008);
    canvas.drawLine(Offset(0, fy - h * 0.03), Offset(w, fy - h * 0.03), post);
    for (var fx = w * 0.02; fx < w; fx += h * 0.09) {
      canvas.drawLine(Offset(fx, fy), Offset(fx, fy - h * 0.05), post);
    }

    // Trees.
    for (final (tx, ts) in [(w * 0.1, 1.0), (w * 0.2, 0.75), (w * 0.93, 0.9)]) {
      final s = h * 0.07 * ts;
      canvas.drawRect(Rect.fromLTWH(tx - s * 0.12, g.horizon - s * 0.9, s * 0.24, s * 0.95), p..color = _trunk);
      canvas.drawCircle(Offset(tx, g.horizon - s * 1.15), s * 0.6, p..color = TcColors.primary);
      canvas.drawCircle(Offset(tx - s * 0.32, g.horizon - s * 0.95), s * 0.42, p..color = const Color(0xFF2E7D50));
    }

    // Dirt track the tractor drives on, with two wheel ruts.
    final trackTop = g.track - h * 0.08;
    canvas.drawRect(Rect.fromLTWH(0, trackTop, w, h - trackTop), p..color = _soil);
    final rut = Paint()
      ..color = _soilDark
      ..strokeWidth = math.max(1, h * 0.01);
    canvas.drawLine(Offset(0, g.track - h * 0.02), Offset(w, g.track - h * 0.02), rut);
    canvas.drawLine(Offset(0, g.track + h * 0.045), Offset(w, g.track + h * 0.045), rut);
  }

  @override
  bool shouldRepaint(_LandscapePainter oldDelegate) => false;
}

// ---------------------------------------------------------------------------------------------- moving layer

class _MovingPainter extends CustomPainter {
  _MovingPainter(this.t) : super(repaint: t);
  final Animation<double> t;

  @override
  void paint(Canvas canvas, Size size) {
    final g = _Geo(size);
    final v = t.value; // 0..1 over the whole loop
    final p = Paint()..isAntiAlias = true;

    // Clouds: once across per loop, each at its own height and size.
    for (final (start, y, s) in [(0.0, 0.14, 1.0), (0.38, 0.27, 0.7), (0.7, 0.1, 0.85)]) {
      final span = g.w + g.h * 0.6;
      final cx = ((start + v) % 1.0) * span - g.h * 0.3;
      _cloud(canvas, Offset(cx, g.h * y), g.h * 0.06 * s, p);
    }

    // Tractor: three crossings per loop, entering on the left and leaving on the right.
    const tractorW = 150.0;
    final u = g.u;
    final lap = (v * 3) % 1.0;
    final left = -tractorW * u + lap * (g.w + tractorW * u * 2);
    final ground = g.track;
    final bob = math.sin(v * 2 * math.pi * 90) * u * 0.8; // gentle engine bounce

    // Dust behind the rear wheel and smoke from the exhaust: fixed particles that each restart on their own phase.
    for (var i = 0; i < 6; i++) {
      final ph = (v * 60 + i / 6) % 1.0;
      final at = Offset(left + (10 - ph * 46) * u, ground - (4 + ph * 18) * u);
      canvas.drawCircle(at, (4 + ph * 9) * u, p..color = _dust.withValues(alpha: (1 - ph) * 0.55));
    }
    for (var i = 0; i < 4; i++) {
      final ph = (v * 45 + i / 4) % 1.0;
      final at = Offset(left + (110 - ph * 22) * u, ground - (80 + ph * 30) * u + bob);
      canvas.drawCircle(at, (3 + ph * 8) * u, p..color = const Color(0xFFF4F4F2).withValues(alpha: (1 - ph) * 0.75));
    }

    canvas.save();
    canvas.translate(left, ground);
    _tractor(canvas, u, bob, left, p);
    canvas.restore();
  }

  void _cloud(Canvas canvas, Offset c, double r, Paint p) {
    p.color = Colors.white.withValues(alpha: 0.95);
    canvas.drawCircle(c, r, p);
    canvas.drawCircle(c + Offset(r * 0.95, r * 0.18), r * 0.78, p);
    canvas.drawCircle(c + Offset(-r * 0.9, r * 0.25), r * 0.66, p);
    canvas.drawRRect(RRect.fromRectAndRadius(Rect.fromLTRB(c.dx - r * 1.5, c.dy + r * 0.1, c.dx + r * 1.65, c.dy + r * 0.85), Radius.circular(r * 0.4)), p);
  }

  /// The tractor in local units: x to the right, y up from the ground (negative), facing right.
  void _tractor(Canvas canvas, double u, double bob, double travelled, Paint p) {
    Rect r(double l, double t, double rr, double b) => Rect.fromLTRB(l * u, -t * u + bob, rr * u, -b * u + bob);
    RRect rr(double l, double t, double rgt, double b, double rad) => RRect.fromRectAndRadius(r(l, t, rgt, b), Radius.circular(rad * u));

    // Soft shadow on the track.
    canvas.drawOval(Rect.fromLTRB(4 * u, -3 * u, 140 * u, 4 * u), p..color = const Color(0x33000000));

    // Cabin: white roof on two dark posts, light glass between them.
    canvas.drawRect(r(24, 92, 66, 54), p..color = const Color(0x66CFE8F2));
    final post = Paint()
      ..color = TcColors.text
      ..strokeWidth = 3.2 * u
      ..strokeCap = StrokeCap.round;
    canvas.drawLine(Offset(24 * u, -54 * u + bob), Offset(24 * u, -92 * u + bob), post);
    canvas.drawLine(Offset(66 * u, -54 * u + bob), Offset(66 * u, -92 * u + bob), post);
    canvas.drawRRect(rr(16, 99, 76, 90, 3), p..color = Colors.white);
    canvas.drawRRect(rr(16, 91, 76, 89, 1), p..color = TcColors.brand);

    // Exhaust pipe.
    canvas.drawRRect(rr(107, 80, 112, 52, 1.5), p..color = TcColors.text);

    // Body: hood and rear fender in red, a white brand stripe, a dark grille and a headlight.
    canvas.drawRRect(rr(52, 58, 142, 28, 6), p..color = TcColors.brand);
    canvas.drawRRect(rr(10, 64, 74, 50, 8), p..color = TcColors.brand);
    canvas.drawRect(r(58, 46, 138, 42), p..color = Colors.white);
    canvas.drawRRect(rr(138, 56, 146, 30, 2), p..color = const Color(0xFF8E1520));
    canvas.drawCircle(Offset(141 * u, -50 * u + bob), 3.2 * u, p..color = const Color(0xFFFFF4D2));
    // Green TractorMitra badge on the hood.
    canvas.drawCircle(Offset(96 * u, -50 * u + bob), 4 * u, p..color = TcColors.primary);

    // Wheels turn by the distance driven.
    _wheel(canvas, Offset(40 * u, -30 * u), 30 * u, travelled / (30 * u), p);
    _wheel(canvas, Offset(120 * u, -17 * u), 17 * u, travelled / (17 * u), p);
  }

  void _wheel(Canvas canvas, Offset c, double radius, double angle, Paint p) {
    canvas.drawCircle(c, radius, p..color = _tyre);
    // Tread lugs around the rim.
    canvas.save();
    canvas.translate(c.dx, c.dy);
    canvas.rotate(angle);
    final lug = Paint()..color = const Color(0xFF3B413D);
    for (var i = 0; i < 12; i++) {
      canvas.drawRect(Rect.fromCenter(center: Offset(0, -radius * 0.9), width: radius * 0.2, height: radius * 0.18), lug);
      canvas.rotate(math.pi / 6);
    }
    // Hub: green with white spokes and centre.
    canvas.drawCircle(Offset.zero, radius * 0.5, p..color = TcColors.primary);
    final spoke = Paint()
      ..color = Colors.white
      ..strokeWidth = math.max(1, radius * 0.08)
      ..strokeCap = StrokeCap.round;
    for (var i = 0; i < 4; i++) {
      canvas.drawLine(Offset.zero, Offset(0, -radius * 0.42), spoke);
      canvas.rotate(math.pi / 2);
    }
    canvas.drawCircle(Offset.zero, radius * 0.14, p..color = Colors.white);
    canvas.restore();
  }

  @override
  bool shouldRepaint(_MovingPainter oldDelegate) => oldDelegate.t != t;
}
