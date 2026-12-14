import '../i18n/i18n.dart';
import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../api/api_exception.dart';
import '../config.dart';
import '../format.dart';
import '../models/models.dart';
import '../theme/theme.dart';
import '../tokens/tractorcare_tokens.dart';
import '../ui/brand.dart';
import '../ui/tractor_scene.dart';
import '../ui/widgets.dart';
import 'session.dart';
import 'social_sign_in.dart';

enum _Step { phone, code, name }

/// Phone number -> six-digit code -> (first time only) name. The same screen serves the customer and the mechanic app;
/// the server decides what a given phone number may do.
class LoginFlowScreen extends ConsumerStatefulWidget {
  const LoginFlowScreen({super.key, required this.headline, required this.blurb, this.notice, this.tagline});
  final String headline;
  final String blurb;
  final String? notice;


  /// Small line under the brand name.
  final String? tagline;

  @override
  ConsumerState<LoginFlowScreen> createState() => _LoginFlowScreenState();
}

class _LoginFlowScreenState extends ConsumerState<LoginFlowScreen> {
  _Step _step = _Step.phone;
  final _phone = TextEditingController();
  final _code = TextEditingController();
  final _name = TextEditingController();
  String _e164 = '';
  String? _registrationToken;
  String? _error;
  /// What is wrong with the number typed in the box; shown on the box, and cleared as soon as the number is edited.
  String? _phoneError;
  bool _busy = false;
  /// A Google/Apple account waiting for this person to confirm their mobile number once.
  SocialPending? _social;
  SocialProvider? _socialProvider;
  /// Which sign-in sheet is open, for its button's spinner.
  SocialProvider? _socialBusy;
  int _resendIn = 0;
  Timer? _timer;

  @override
  void dispose() {
    _timer?.cancel();
    _phone.dispose();
    _code.dispose();
    _name.dispose();
    super.dispose();
  }

  void _startCountdown(int seconds) {
    _timer?.cancel();
    setState(() => _resendIn = seconds);
    _timer = Timer.periodic(const Duration(seconds: 1), (t) {
      if (!mounted) return t.cancel();
      setState(() => _resendIn = (_resendIn - 1).clamp(0, 9999));
      if (_resendIn == 0) t.cancel();
    });
  }

  Future<void> _guard(Future<void> Function() body) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await body();
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.code == 'INVALID_OTP' ? tr('That code is not right. Check it and try again.') : e.message);
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _sendCode() => _guard(() async {
        // Checked on the phone, and the explanation is shown on the field itself.
        final problem = mobileNumberProblem(_phone.text, AppConfig.defaultCountryCode);
        if (problem != null) {
          if (mounted) setState(() => _phoneError = problem);
          return;
        }
        if (mounted) setState(() => _phoneError = null);
        _e164 = toE164(_phone.text, AppConfig.defaultCountryCode);
        final r = await ref.read(sessionProvider.notifier).requestOtp(_e164);
        _code.clear();
        if (mounted) setState(() => _step = _Step.code);
        _startCountdown(r.resendAfterSeconds);
      });

  Future<void> _verify() => _guard(() async {
        if (_code.text.length != 6) throw ApiException(message: tr('Enter the 6-digit code.'));
        final r = await ref.read(sessionProvider.notifier).verifyOtp(_e164, _code.text, socialLinkToken: _social?.linkToken);
        if (r.needsRegistration && mounted) {
          _registrationToken = r.registrationToken;
          if (_name.text.isEmpty && _social?.name != null) _name.text = _social!.name!;
          setState(() => _step = _Step.name);
        }
        // Signed in: the router sees the new session and moves on by itself.
      });

  Future<void> _register() => _guard(() async {
        final name = _name.text.trim();
        if (name.length < 2) throw ApiException(message: tr('Enter your full name.'));
        await ref.read(sessionProvider.notifier).register(registrationToken: _registrationToken!, fullName: name, socialLinkToken: _social?.linkToken);
      });

  /// Google / Apple: the provider's own sheet, then our server. A known account is signed in at once; a new one
  /// confirms its mobile number below (the number is how mechanics and customers reach each other).
  Future<void> _socialSignIn(SocialProvider provider) async {
    final config = ref.read(publicConfigProvider).value?.socialSignIn ?? const SocialSignInConfig();
    final ready = provider == SocialProvider.google ? config.google : config.apple;
    if (!ready) {
      setState(() => _error = tr('Sign in with {label} is not set up yet. Please use your mobile number for now.', {'label': provider.label}));
      return;
    }
    setState(() => _socialBusy = provider);
    try {
      await _guard(() async {
        final credential = await ref.read(socialTokenSourceProvider).obtain(provider, config, app: ref.read(appRoleProvider).name);
        if (credential == null) return; // closed the sheet: nothing to say
        final pending = await ref.read(sessionProvider.notifier).socialSignIn(provider.name, credential.idToken);
        if (pending != null && mounted) {
          setState(() {
            _social = SocialPending(linkToken: pending.linkToken, name: pending.name ?? credential.name, email: pending.email);
            _socialProvider = provider;
          });
        }
        // Signed in: the router moves on by itself.
      });
    } finally {
      if (mounted) setState(() => _socialBusy = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final config = ref.watch(publicConfigProvider).value;
    final t = Theme.of(context).textTheme;
    final brand = config?.brandName ?? tr('TractorMitra');
    final form = Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(widget.headline, style: t.headlineSmall),
      const SizedBox(height: 6),
      Text(widget.blurb, style: t.bodySmall?.copyWith(fontSize: 15)),
      const SizedBox(height: TcSpace.xl),
      if (widget.notice != null) ...[Banner2(widget.notice!, tone: Tone.warning, icon: Icons.info_outline), const SizedBox(height: TcSpace.lg)],
      if (config?.devMode == true && config?.devNotice != null) ...[Banner2(config!.devNotice!, tone: Tone.warning, icon: Icons.science_outlined), const SizedBox(height: TcSpace.lg)],
      // Each step slides in from the right; the fields keep their keys, so tests and screen readers find them as before.
      AnimatedSwitcher(
        duration: reduceMotion(context) ? Duration.zero : const Duration(milliseconds: 260),
        switchInCurve: Curves.easeOutCubic,
        transitionBuilder: (child, a) => FadeTransition(
          opacity: a,
          child: SlideTransition(position: Tween(begin: const Offset(0.06, 0), end: Offset.zero).animate(a), child: child),
        ),
        child: Column(key: ValueKey(_step), crossAxisAlignment: CrossAxisAlignment.stretch, children: _stepBody(context)),
      ),
      if (_error != null) ...[const SizedBox(height: TcSpace.md), Text(_error!, key: const Key('login-error'), style: const TextStyle(color: TcColors.danger, fontSize: 15))],
    ]);
    final logo = BrandMark(name: brand, size: 34, tagline: widget.tagline);
    return Scaffold(
      backgroundColor: TcColors.surface,
      body: LayoutBuilder(builder: (context, box) {
        // Wide screens (tablets, desktop browsers): the animated farm scene on the left, the form on the right.
        if (box.maxWidth >= 840) {
          return Row(children: [
            const Expanded(child: Padding(padding: EdgeInsets.all(TcSpace.lg), child: TractorFieldScene())),
            SizedBox(
              width: 480,
              child: Center(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(TcSpace.xxl),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    Align(alignment: Alignment.centerLeft, child: logo),
                    const SizedBox(height: TcSpace.xxl),
                    form,
                  ]),
                ),
              ),
            ),
          ]);
        }
        // Phones: the logo, the animated farm scene, then the form. The scene's height follows the screen, so the
        // form stays in view on small phones.
        final sceneHeight = (box.maxHeight * 0.22).clamp(130.0, 210.0);
        return SafeArea(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(TcSpace.xl, TcSpace.lg, TcSpace.xl, TcSpace.lg),
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 440),
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Align(alignment: Alignment.centerLeft, child: logo),
                  const SizedBox(height: TcSpace.lg),
                  TractorFieldScene(height: sceneHeight),
                  const SizedBox(height: TcSpace.xl),
                  form,
                ]),
              ),
            ),
          ),
        );
      }),
    );
  }

  List<Widget> _stepBody(BuildContext context) {
    switch (_step) {
      case _Step.phone:
        return [
          if (_social != null) ...[
            Banner2(
              key: const Key('social-pending'),
              'Signed in with ${_socialProvider!.label}${_social!.email != null ? ' as ${_social!.email}' : ''}. Confirm your mobile number once to finish.',
              tone: Tone.info,
              icon: Icons.verified_user_outlined,
            ),
            const SizedBox(height: TcSpace.lg),
          ],
          TextField(
            key: const Key('phone-field'),
            controller: _phone,
            keyboardType: TextInputType.phone,
            // The keyboard's action key (and Enter on a hardware keyboard) sends the code.
            textInputAction: TextInputAction.send,
            autofillHints: const [AutofillHints.telephoneNumberNational],
            // Not focused on launch: the keyboard would cover the Google / Apple choices. A tap (or typing on a
            // hardware keyboard after a tap) opens it.
            autofocus: false,
            inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9+ \-]'))],
            decoration: InputDecoration(
              labelText: tr('Mobile number'),
              prefixText: '${AppConfig.defaultCountryCode}  ',
              // "e.g." and italics: an example must never look like a number that has already been typed.
              hintText: 'e.g. 98765 43210',
              hintStyle: const TextStyle(fontStyle: FontStyle.italic, color: TcColors.textMuted),
              helperText: AppConfig.defaultCountryCode == '+91' ? tr('Just the 10 digits. +91 is added for you.') : null,
              error: _phoneError == null ? null : Text(_phoneError!, key: const Key('login-error')),
            ),
            onChanged: (_) {
              if (_phoneError != null) setState(() => _phoneError = null);
            },
            onSubmitted: (_) => _sendCode(),
          ),
          const SizedBox(height: TcSpace.lg),
          FilledButton(key: const Key('send-code'), style: brandButtonStyle, onPressed: _busy ? null : _sendCode, child: _busy && _socialBusy == null ? const _Spin() : Text(tr('Send code'))),
          if (_social == null) ...[
            const SizedBox(height: TcSpace.lg),
            const _OrDivider(),
            const SizedBox(height: TcSpace.lg),
            _SocialButton(
              key: const Key('sign-in-google'),
              label: tr('Continue with Google'),
              mark: const _GoogleMark(),
              busy: _socialBusy == SocialProvider.google,
              onPressed: _busy ? null : () => _socialSignIn(SocialProvider.google),
            ),
            const SizedBox(height: TcSpace.md),
            _SocialButton(
              key: const Key('sign-in-apple'),
              label: tr('Continue with Apple'),
              mark: const Icon(Icons.apple, size: 24, color: Colors.black),
              busy: _socialBusy == SocialProvider.apple,
              onPressed: _busy ? null : () => _socialSignIn(SocialProvider.apple),
            ),
          ] else
            TextButton(
              onPressed: _busy ? null : () => setState(() { _social = null; _socialProvider = null; }),
              child: Text(tr("Don't use {label}", {'label': _socialProvider!.label})),
            ),
        ];
      case _Step.code:
        return [
          Text(tr('Enter the 6-digit code sent to {1}', {'1': phoneForDisplay(_e164)}), style: Theme.of(context).textTheme.bodyLarge),
          const SizedBox(height: TcSpace.md),
          TextField(
            key: const Key('code-field'),
            controller: _code,
            keyboardType: TextInputType.number,
            textInputAction: TextInputAction.done,
            autofillHints: const [AutofillHints.oneTimeCode],
            autofocus: true,
            maxLength: 6,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            style: const TextStyle(fontSize: 26, letterSpacing: 8, fontWeight: FontWeight.w700),
            textAlign: TextAlign.center,
            decoration: const InputDecoration(counterText: '', hintText: '••••••'),
            onChanged: (v) {
              if (v.length == 6 && !_busy) _verify();
            },
            onSubmitted: (_) => _verify(),
          ),
          const SizedBox(height: TcSpace.lg),
          FilledButton(key: const Key('verify-code'), onPressed: _busy ? null : _verify, child: _busy ? const _Spin() : Text(tr('Continue'))),
          const SizedBox(height: TcSpace.sm),
          Wrap(alignment: WrapAlignment.spaceBetween, children: [ // Wrap, not Row: big text sizes must not overflow
            TextButton(onPressed: _busy ? null : () => setState(() => _step = _Step.phone), child: Text(tr('Change number'))),
            TextButton(onPressed: _busy || _resendIn > 0 ? null : _sendCode, child: Text(_resendIn > 0 ? tr('Resend in {_resendIn}s', {'_resendIn': _resendIn}) : tr('Resend code'))),
          ]),
        ];
      case _Step.name:
        return [
          Text(tr('Welcome! Tell us your name to finish setting up.'), style: Theme.of(context).textTheme.bodyLarge),
          const SizedBox(height: TcSpace.md),
          TextField(key: const Key('name-field'), controller: _name, autofocus: true, textCapitalization: TextCapitalization.words, textInputAction: TextInputAction.done, autofillHints: const [AutofillHints.name], decoration: InputDecoration(labelText: tr('Full name')), onSubmitted: (_) => _register()),
          const SizedBox(height: TcSpace.md),
          Text(tr('By continuing you accept the Terms of Service and Privacy Policy (draft versions while the service is being set up).'), style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: TcSpace.lg),
          FilledButton(key: const Key('register'), onPressed: _busy ? null : _register, child: _busy ? const _Spin() : Text(tr('Accept and continue'))),
        ];
    }
  }
}

class _OrDivider extends StatelessWidget {
  const _OrDivider();
  @override
  Widget build(BuildContext context) => Row(children: [
        const Expanded(child: Divider()),
        Padding(padding: const EdgeInsets.symmetric(horizontal: TcSpace.md), child: Text(tr('or'), style: Theme.of(context).textTheme.bodySmall)),
        const Expanded(child: Divider()),
      ]);
}

/// White button with the provider's mark, as Google's and Apple's own guidelines ask for.
class _SocialButton extends StatelessWidget {
  const _SocialButton({super.key, required this.label, required this.mark, required this.onPressed, this.busy = false});
  final String label;
  final Widget mark;
  final VoidCallback? onPressed;
  final bool busy;
  @override
  Widget build(BuildContext context) => OutlinedButton(
        onPressed: onPressed,
        style: OutlinedButton.styleFrom(
          backgroundColor: Colors.white,
          foregroundColor: TcColors.text,
          minimumSize: const Size.fromHeight(50),
          side: const BorderSide(color: TcColors.borderStrong),
        ),
        child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          SizedBox(width: 24, height: 24, child: busy ? const CircularProgressIndicator(strokeWidth: 2.5) : Center(child: mark)),
          const SizedBox(width: TcSpace.md),
          Flexible(child: Text(label, overflow: TextOverflow.ellipsis)),
        ]),
      );
}

/// A plain "G" in Google's four colours (no image file needed).
class _GoogleMark extends StatelessWidget {
  const _GoogleMark();
  @override
  Widget build(BuildContext context) => ShaderMask(
        shaderCallback: (r) => const SweepGradient(
          colors: [Color(0xFFEA4335), Color(0xFFFBBC05), Color(0xFF34A853), Color(0xFF4285F4), Color(0xFFEA4335)],
          stops: [0.0, 0.3, 0.5, 0.8, 1.0],
        ).createShader(r),
        child: const Text('G', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700, color: Colors.white, height: 1)),
      );
}

class _Spin extends StatelessWidget {
  const _Spin();
  @override
  Widget build(BuildContext context) => const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white));
}

/// Shown while the saved sign-in is being checked, and when the server cannot be reached at launch.
class SessionGate extends ConsumerWidget {
  const SessionGate({super.key, required this.state});
  final SessionState state;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (state is SessionOffline) {
      return Scaffold(body: ErrorView(error: ApiException(code: 'NETWORK', message: tr('Cannot reach the server. Check your internet connection and try again.')), onRetry: () => ref.read(sessionProvider.notifier).restore()));
    }
    return Scaffold(
      body: Center(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          EntranceFade(child: BrandMark(name: ref.watch(publicConfigProvider).value?.brandName ?? tr('TractorMitra'), size: 56)),
          const SizedBox(height: TcSpace.xl),
          const SizedBox(width: 28, height: 28, child: CircularProgressIndicator(strokeWidth: 3)),
        ]),
      ),
    );
  }
}
