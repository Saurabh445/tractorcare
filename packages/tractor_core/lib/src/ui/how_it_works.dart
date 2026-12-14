import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../auth/session.dart';
import '../i18n/i18n.dart';
import '../tokens/tractorcare_tokens.dart';
import 'brand.dart';

/// One step of the "How it works" guide. The visual is a photograph with the step's icon on it, or, for the overview
/// step, a small flow of the [flow] steps.
class GuideSlide {
  const GuideSlide({required this.title, required this.body, required this.icon, this.photo, this.points = const [], this.flow = const []});
  final String title;
  final String body;
  final IconData icon;
  final TcImage? photo;

  /// Up to three short facts under the text.
  final List<(IconData, String)> points;

  /// For the overview step: the journey in a few words each.
  final List<(IconData, String)> flow;
}

/// The eight steps for the app that is running. Every sentence describes something the app does today: mechanics are
/// assigned by the admin team (not automatically), and payments, reminders and ratings are described as they work now.
List<GuideSlide> howItWorksSlides(AppRole role) => role == AppRole.customer ? _customerSlides() : _mechanicSlides();

List<GuideSlide> _customerSlides() => [
      GuideSlide(
        icon: Icons.agriculture,
        photo: TcImage.heroField,
        title: tr('Welcome to TractorMitra'),
        body: tr('Look after your tractor in one place: book a mechanic, follow the work and keep its service on time.'),
        points: [
          (Icons.build_outlined, tr('Service and repair at your farm')),
          (Icons.inventory_2_outlined, tr('Spare parts and engine oil')),
          (Icons.notifications_outlined, tr('Updates and service reminders')),
        ],
      ),
      GuideSlide(
        icon: Icons.verified_user_outlined,
        title: tr('Your mobile number is your account'),
        body: tr('You signed in with your number and a one-time code. This phone keeps you signed in until you sign out.'),
        points: [
          (Icons.lock_outline, tr('No password to remember')),
          (Icons.translate, tr('Choose English or Hindi in Profile')),
        ],
      ),
      GuideSlide(
        icon: Icons.route_outlined,
        title: tr('How TractorMitra works'),
        body: tr('Four simple steps, from your first booking to a tractor that stays field-ready.'),
        flow: [
          (Icons.add_circle_outline, tr('Add your tractor')),
          (Icons.event_available_outlined, tr('Book a service')),
          (Icons.engineering_outlined, tr('A mechanic comes')),
          (Icons.trending_up, tr('Stay maintained')),
        ],
      ),
      GuideSlide(
        icon: Icons.add_circle_outline,
        photo: TcImage.heroPlough,
        title: tr('Add your tractor'),
        body: tr('Choose the brand and model, the year you bought it and the hour-meter reading. Add a photo if you like.'),
        points: [
          (Icons.list_alt, tr('Specifications and service schedule from the model, where we have them')),
          (Icons.speed, tr('The hour meter decides when service is due')),
        ],
      ),
      GuideSlide(
        icon: Icons.event_available_outlined,
        photo: TcImage.servicing,
        title: tr('Book a service'),
        body: tr('Choose servicing, repair, spare parts, engine oil or something else. Describe the problem, add photos and set the place.'),
        points: [
          (Icons.photo_camera_outlined, tr('Photos help the mechanic come prepared')),
          (Icons.place_outlined, tr('Your farm or a saved place')),
        ],
      ),
      GuideSlide(
        icon: Icons.engineering_outlined,
        photo: TcImage.mechanic,
        title: tr('A mechanic is assigned'),
        body: tr('Our team reviews your request and assigns a suitable mechanic near you. You are told when the mechanic confirms the visit.'),
        points: [
          (Icons.verified_outlined, tr('Mechanics are checked by our team')),
          (Icons.notifications_active_outlined, tr('A message at every change')),
        ],
      ),
      GuideSlide(
        icon: Icons.timeline,
        photo: TcImage.workshop,
        title: tr('Follow the work'),
        body: tr('See each step: on the way, arrived, inspection and work. Approve or decline the estimate before any work starts.'),
        points: [
          (Icons.receipt_long_outlined, tr('Clear estimate and invoice')),
          (Icons.pin_outlined, tr('Share your 6-digit code only when you are happy with the work')),
        ],
      ),
      GuideSlide(
        icon: Icons.trending_up,
        photo: TcImage.engine,
        title: tr('Stay maintained'),
        body: tr('Update the hour meter now and then. TractorMitra reminds you when a service falls due and keeps every past service.'),
        points: [
          (Icons.history, tr('Full service history')),
          (Icons.alarm, tr('Reminders based on hours and dates')),
        ],
      ),
    ];

List<GuideSlide> _mechanicSlides() => [
      GuideSlide(
        icon: Icons.handyman_outlined,
        photo: TcImage.mechanic,
        title: tr('Welcome, service partner'),
        body: tr('Get tractor service jobs, manage your work and keep customers updated, all from your phone.'),
        points: [
          (Icons.work_outline, tr('Jobs near you')),
          (Icons.checklist, tr('Simple steps for every job')),
          (Icons.account_balance_wallet_outlined, tr('Your earnings in one place')),
        ],
      ),
      GuideSlide(
        icon: Icons.verified_user_outlined,
        title: tr('Your registered number is your account'),
        body: tr('You signed in with your mobile number and a one-time code. Our team checks every new mechanic before they can take jobs.'),
        points: [
          (Icons.badge_outlined, tr('Keep your work profile and skills up to date')),
          (Icons.translate, tr('Choose English or Hindi in Profile')),
        ],
      ),
      GuideSlide(
        icon: Icons.route_outlined,
        title: tr('How it works for mechanics'),
        body: tr('Every job follows the same simple path.'),
        flow: [
          (Icons.toggle_on_outlined, tr('Go on duty')),
          (Icons.task_alt, tr('Accept a job')),
          (Icons.build_outlined, tr('Do the work')),
          (Icons.payments_outlined, tr('Get paid')),
        ],
      ),
      GuideSlide(
        icon: Icons.work_outline,
        photo: TcImage.tractorRed,
        title: tr('Get job requests'),
        body: tr('Switch on duty at the top of the home screen. Our team assigns jobs to mechanics who are on duty.'),
        points: [
          (Icons.agriculture, tr('Each job shows the tractor and the work needed')),
          (Icons.place_outlined, tr('And where the customer is')),
        ],
      ),
      GuideSlide(
        icon: Icons.task_alt,
        photo: TcImage.heroField,
        title: tr('Accept and go'),
        body: tr('Accept the job, or pass with a reason, before the time runs out. Then call the customer and open the place in maps.'),
        points: [
          (Icons.call_outlined, tr('Call the customer from the job')),
          (Icons.directions_outlined, tr('Directions in your maps app')),
        ],
      ),
      GuideSlide(
        icon: Icons.build_outlined,
        photo: TcImage.repair,
        title: tr('Do the service'),
        body: tr('Mark on the way and arrived, inspect with the checklist and send an estimate with parts and labour. Start work once the customer approves.'),
        points: [
          (Icons.fact_check_outlined, tr('Inspection checklist')),
          (Icons.update, tr('Progress notes keep the customer informed')),
        ],
      ),
      GuideSlide(
        icon: Icons.verified_outlined,
        photo: TcImage.workshop,
        title: tr('Complete the job'),
        body: tr('When the work is done, ask the customer for the 6-digit code shown in their app. Record it if they pay you in cash.'),
        points: [
          (Icons.pin_outlined, tr('The code confirms the customer is happy')),
          (Icons.payments_outlined, tr('Cash is confirmed by our team')),
        ],
      ),
      GuideSlide(
        icon: Icons.trending_up,
        photo: TcImage.tools,
        title: tr('Grow with TractorMitra'),
        body: tr('The Earnings tab shows what you are owed and every settlement. Good work earns good ratings from customers.'),
        points: [
          (Icons.star_outline, tr('Ratings on your profile')),
          (Icons.history, tr('Every job in your history')),
        ],
      ),
    ];

/// The guide: one step per page, swipe or Next/Back, a progress bar, Skip, and "Start using app" at the end.
/// [onDone] runs on Skip, on the last button and on Back from the first step.
class HowItWorksScreen extends ConsumerStatefulWidget {
  const HowItWorksScreen({super.key, required this.onDone, this.slides});
  final VoidCallback onDone;

  /// Defaults to the running app's steps.
  final List<GuideSlide>? slides;

  /// Opens the guide again (from Help); closing it returns to where the person was.
  static Future<void> open(BuildContext context) => Navigator.of(context).push(
        MaterialPageRoute<void>(builder: (c) => HowItWorksScreen(onDone: () => Navigator.of(c).pop())),
      );

  @override
  ConsumerState<HowItWorksScreen> createState() => _HowItWorksScreenState();
}

class _HowItWorksScreenState extends ConsumerState<HowItWorksScreen> {
  final _pages = PageController();
  int _page = 0;
  bool _finished = false;

  @override
  void dispose() {
    _pages.dispose();
    super.dispose();
  }

  void _finish() {
    if (_finished) return;
    _finished = true;
    widget.onDone();
  }

  void _go(int page, int count) {
    if (page < 0 || page >= count) return;
    if (reduceMotion(context)) {
      _pages.jumpToPage(page);
    } else {
      _pages.animateToPage(page, duration: const Duration(milliseconds: 280), curve: Curves.easeOutCubic);
    }
  }

  @override
  Widget build(BuildContext context) {
    final slides = widget.slides ?? howItWorksSlides(ref.watch(appRoleProvider));
    final last = _page == slides.length - 1;
    final t = Theme.of(context).textTheme;
    return PopScope(
      canPop: false,
      // Android back: one step back, and from the first step it leaves the guide (never traps the person).
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) return;
        if (_page > 0) {
          _go(_page - 1, slides.length);
        } else {
          _finish();
        }
      },
      child: AnnotatedRegion<SystemUiOverlayStyle>(
        value: SystemUiOverlayStyle.dark,
        child: Scaffold(
          backgroundColor: TcColors.background,
          body: SafeArea(
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(TcSpace.lg, TcSpace.sm, TcSpace.sm, 0),
                  child: Row(
                    children: [
                      BrandMark(name: ref.watch(publicConfigProvider).value?.brandName ?? tr('TractorMitra'), size: 28),
                      const Spacer(),
                      if (!last)
                        TextButton(
                          key: const Key('guide-skip'),
                          onPressed: _finish,
                          child: Text(tr('Skip')),
                        ),
                      if (last) const SizedBox(height: 48),
                    ],
                  ),
                ),
                Expanded(
                  child: PageView.builder(
                    key: const Key('guide-pages'),
                    controller: _pages,
                    itemCount: slides.length,
                    onPageChanged: (p) => setState(() => _page = p),
                    itemBuilder: (context, i) => _SlideView(slide: slides[i], index: i, count: slides.length),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(TcSpace.lg, TcSpace.sm, TcSpace.lg, TcSpace.lg),
                  child: Column(
                    children: [
                      _Progress(count: slides.length, current: _page),
                      const SizedBox(height: TcSpace.lg),
                      Row(
                        children: [
                          // Same width whether or not Back is shown, so Next never jumps.
                          SizedBox(
                            width: 104,
                            child: _page == 0
                                ? null
                                : TextButton.icon(
                                    key: const Key('guide-back'),
                                    onPressed: () => _go(_page - 1, slides.length),
                                    icon: const Icon(Icons.arrow_back, size: 18),
                                    label: Text(tr('Back')),
                                  ),
                          ),
                          const SizedBox(width: TcSpace.md),
                          Expanded(
                            child: SizedBox(
                              height: 52,
                              child: FilledButton(
                                key: Key(last ? 'guide-start' : 'guide-next'),
                                style: last ? FilledButton.styleFrom(backgroundColor: TcColors.brand, foregroundColor: TcColors.onBrand) : null,
                                onPressed: last ? _finish : () => _go(_page + 1, slides.length),
                                child: Row(
                                  mainAxisAlignment: MainAxisAlignment.center,
                                  children: [
                                    Text(last ? tr('Start using app') : tr('Next'), style: t.titleSmall?.copyWith(color: last ? TcColors.onBrand : TcColors.onPrimary, fontWeight: FontWeight.w600)),
                                    const SizedBox(width: 8),
                                    Icon(last ? Icons.check : Icons.arrow_forward, size: 20),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _SlideView extends StatelessWidget {
  const _SlideView({required this.slide, required this.index, required this.count});
  final GuideSlide slide;
  final int index;
  final int count;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return LayoutBuilder(
      builder: (context, box) {
        // The picture takes about 40% of the height on a phone, less on a short screen, so the text always fits.
        final visualHeight = (box.maxHeight * 0.42).clamp(150.0, 320.0);
        return SingleChildScrollView(
          padding: const EdgeInsets.symmetric(horizontal: TcSpace.lg),
          child: Semantics(
            label: tr('Step {n} of {total}', {'n': index + 1, 'total': count}),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const SizedBox(height: TcSpace.sm),
                SizedBox(height: visualHeight + 28, child: _Visual(slide: slide, height: visualHeight)),
                const SizedBox(height: TcSpace.md),
                Text(
                  tr('STEP {n} OF {total}', {'n': index + 1, 'total': count}),
                  style: t.labelMedium?.copyWith(color: TcColors.secondary, fontWeight: FontWeight.w700, letterSpacing: 1.1),
                ),
                const SizedBox(height: 6),
                Text(slide.title, style: t.headlineSmall?.copyWith(color: TcColors.text, fontWeight: FontWeight.w700, height: 1.2)),
                const SizedBox(height: TcSpace.sm),
                Text(slide.body, style: t.bodyLarge?.copyWith(color: TcColors.textMuted, height: 1.45)),
                if (slide.points.isNotEmpty) ...[
                  const SizedBox(height: TcSpace.lg),
                  for (final (icon, text) in slide.points)
                    Padding(
                      padding: const EdgeInsets.only(bottom: TcSpace.sm + 2),
                      child: Row(
                        children: [
                          Container(
                            width: 34,
                            height: 34,
                            decoration: BoxDecoration(color: TcColors.primarySubtle, borderRadius: BorderRadius.circular(TcRadius.sm)),
                            child: Icon(icon, size: 19, color: TcColors.primary),
                          ),
                          const SizedBox(width: TcSpace.md),
                          Expanded(child: Text(text, style: t.bodyMedium?.copyWith(color: TcColors.text, fontWeight: FontWeight.w500))),
                        ],
                      ),
                    ),
                ],
                const SizedBox(height: TcSpace.md),
              ],
            ),
          ),
        );
      },
    );
  }
}

/// The picture of a step: a photograph with the step's icon in a badge on its lower edge, the overview flow, or
/// (with neither) a large icon on a green panel.
class _Visual extends StatelessWidget {
  const _Visual({required this.slide, required this.height});
  final GuideSlide slide;
  final double height;

  @override
  Widget build(BuildContext context) {
    final Widget picture;
    if (slide.flow.isNotEmpty) {
      picture = _Flow(steps: slide.flow, height: height);
    } else if (slide.photo != null) {
      picture = TcPhoto(slide.photo!, height: height, width: double.infinity, radius: TcRadius.lg, fallbackIcon: slide.icon);
    } else {
      picture = Container(
        height: height,
        width: double.infinity,
        decoration: BoxDecoration(color: TcColors.primary, borderRadius: BorderRadius.circular(TcRadius.lg)),
        alignment: Alignment.center,
        child: Container(
          width: height * 0.46,
          height: height * 0.46,
          decoration: BoxDecoration(color: TcColors.secondary, shape: BoxShape.circle, border: Border.all(color: TcColors.leaf, width: 2)),
          child: Icon(slide.icon, size: height * 0.22, color: TcColors.onPrimary),
        ),
      );
    }
    return Stack(
      clipBehavior: Clip.none,
      children: [
        picture,
        if (slide.flow.isEmpty && slide.photo != null)
          Positioned(
            left: TcSpace.lg,
            top: height - 28,
            child: Container(
              width: 56,
              height: 56,
              decoration: BoxDecoration(
                color: TcColors.primary,
                shape: BoxShape.circle,
                border: Border.all(color: TcColors.background, width: 4),
              ),
              child: Icon(slide.icon, color: TcColors.onPrimary, size: 26),
            ),
          ),
      ],
    );
  }
}

/// The overview: the journey as numbered steps joined by a line, on the brand green.
class _Flow extends StatelessWidget {
  const _Flow({required this.steps, required this.height});
  final List<(IconData, String)> steps;
  final double height;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Container(
      height: height,
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: TcSpace.md, vertical: TcSpace.lg),
      decoration: BoxDecoration(color: TcColors.primary, borderRadius: BorderRadius.circular(TcRadius.lg)),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.spaceEvenly,
        children: [
          for (var i = 0; i < steps.length; i++)
            Flexible(
              child: Row(
                children: [
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(color: i == steps.length - 1 ? TcColors.brand : TcColors.secondary, shape: BoxShape.circle),
                    child: Icon(steps[i].$1, size: 21, color: TcColors.onPrimary),
                  ),
                  const SizedBox(width: TcSpace.md),
                  // A fixed column, so the step names line up whatever the digit's width.
                  SizedBox(width: 22, child: Text('${i + 1}', style: t.titleMedium?.copyWith(color: TcColors.leaf, fontWeight: FontWeight.w700))),
                  const SizedBox(width: TcSpace.xs),
                  Expanded(
                    child: Text(steps[i].$2, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.titleMedium?.copyWith(color: TcColors.onPrimary, fontWeight: FontWeight.w600)),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

/// One segment per step; the steps done and the current one are filled.
class _Progress extends StatelessWidget {
  const _Progress({required this.count, required this.current});
  final int count;
  final int current;

  @override
  Widget build(BuildContext context) {
    final still = reduceMotion(context);
    return Row(
      children: [
        for (var i = 0; i < count; i++)
          Expanded(
            child: AnimatedContainer(
              duration: still ? Duration.zero : const Duration(milliseconds: 220),
              height: 5,
              margin: EdgeInsets.only(right: i == count - 1 ? 0 : 5),
              decoration: BoxDecoration(
                color: i <= current ? (i == current ? TcColors.brand : TcColors.secondary) : TcColors.border,
                borderRadius: BorderRadius.circular(3),
              ),
            ),
          ),
      ],
    );
  }
}
