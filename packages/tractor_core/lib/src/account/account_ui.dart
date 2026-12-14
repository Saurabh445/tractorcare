import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api/api_exception.dart';
import '../auth/session.dart';
import '../config.dart';
import '../device.dart';
import '../format.dart';
import '../i18n/i18n.dart';
import '../models/models.dart';
import '../theme/theme.dart';
import '../tokens/tractorcare_tokens.dart';
import '../ui/how_it_works.dart';
import '../ui/brand.dart';
import '../ui/photos.dart';
import '../ui/widgets.dart';

String? _s(Object? v) {
  final t = v?.toString().trim();
  return t == null || t.isEmpty ? null : t;
}

/// `GET me/account`: what the Profile header and Account details show.
class AppAccount {
  const AppAccount({required this.id, required this.role, this.fullName, this.phone, this.email, required this.preferredLanguage, this.photoUrl, this.memberSince});
  final String id;
  final String role;
  final String? fullName;
  final String? phone;
  final String? email;
  final String preferredLanguage;
  final String? photoUrl;
  final DateTime? memberSince;

  factory AppAccount.fromJson(Map<String, dynamic> j) => AppAccount(
        id: j['id'] as String,
        role: j['role'] as String,
        fullName: _s(j['fullName']),
        phone: _s(j['phone']),
        email: _s(j['email']),
        preferredLanguage: _s(j['preferredLanguage']) ?? 'en',
        photoUrl: _s(j['photoUrl']),
        memberSince: j['memberSince'] is String ? DateTime.tryParse(j['memberSince'] as String)?.toLocal() : null,
      );
}

final accountProvider = FutureProvider.autoDispose<AppAccount>((ref) async => AppAccount.fromJson(await ref.watch(apiClientProvider).getMap('me/account')));

/// The installed app's version ("1.0.0 (1)"). A provider so tests can answer without the platform.
final appVersionProvider = FutureProvider<String>((ref) async {
  try {
    final info = await PackageInfo.fromPlatform();
    return info.buildNumber.isEmpty ? info.version : '${info.version} (${info.buildNumber})';
  } catch (_) {
    return '–';
  }
});

// ------------------------------------------------------------------------------------------------ profile photo

/// The round profile picture: the photo when there is one, the initials otherwise. With [editable], a small camera
/// badge shows, and tapping opens View / Change / Remove.
class ProfilePhoto extends ConsumerStatefulWidget {
  const ProfilePhoto({super.key, required this.name, this.photoUrl, this.radius = 34, this.editable = false, this.onChanged});
  final String name;
  final String? photoUrl;
  final double radius;
  final bool editable;
  final VoidCallback? onChanged;

  @override
  ConsumerState<ProfilePhoto> createState() => _ProfilePhotoState();
}

class _ProfilePhotoState extends ConsumerState<ProfilePhoto> {
  bool _busy = false;

  String get _initials {
    final parts = widget.name.trim().split(RegExp(r'\s+')).where((p) => RegExp(r'^\p{L}', unicode: true).hasMatch(p)).toList();
    if (parts.isEmpty) return '?';
    return (parts.first[0] + (parts.length > 1 ? parts.last[0] : '')).toUpperCase();
  }

  Future<void> _upload() async {
    try {
      final photo = await ref.read(photoPickerProvider)(context);
      if (photo == null || !mounted) return;
      setState(() => _busy = true);
      await ref.read(apiClientProvider).putBytes('me/photo', photo.bytes, contentType: photo.contentType, fileName: photo.name);
      ref.invalidate(accountProvider);
      widget.onChanged?.call();
      if (mounted) showSnack(context, tr('Profile photo updated.'));
    } catch (e) {
      if (mounted) showSnack(context, errorText(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _remove() async {
    final sure = await confirmDialog(context, title: tr('Remove your photo?'), message: tr('Your initials will show instead.'), confirmLabel: tr('Remove'), cancelLabel: tr('Go back'), danger: true);
    if (!sure || !mounted) return;
    setState(() => _busy = true);
    final ok = await runAction(context, () => ref.read(apiClientProvider).delete('me/photo'), success: tr('Photo removed.'));
    if (ok) {
      ref.invalidate(accountProvider);
      widget.onChanged?.call();
    }
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _options() async {
    final url = widget.photoUrl;
    if (url == null) return _upload();
    final choice = await showModalBottomSheet<String>(
      context: context,
      useRootNavigator: true,
      showDragHandle: true,
      builder: (c) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(key: const Key('photo-view'), leading: const Icon(Icons.visibility_outlined), title: Text(tr('View photo')), onTap: () => Navigator.pop(c, 'view')),
          ListTile(key: const Key('photo-change'), leading: const Icon(Icons.photo_camera_outlined), title: Text(tr('Change photo')), onTap: () => Navigator.pop(c, 'change')),
          ListTile(key: const Key('photo-remove'), leading: const Icon(Icons.delete_outline, color: TcColors.danger), title: Text(tr('Remove photo'), style: const TextStyle(color: TcColors.danger)), onTap: () => Navigator.pop(c, 'remove')),
        ]),
      ),
    );
    if (!mounted) return;
    switch (choice) {
      case 'view':
        await showPhoto(context, url, title: widget.name);
      case 'change':
        await _upload();
      case 'remove':
        await _remove();
    }
  }

  @override
  Widget build(BuildContext context) {
    final r = widget.radius;
    final url = widget.photoUrl;
    final avatar = Container(
      width: r * 2,
      height: r * 2,
      decoration: BoxDecoration(shape: BoxShape.circle, color: TcColors.primarySubtle, border: Border.all(color: TcColors.surface, width: 2)),
      clipBehavior: Clip.antiAlias,
      child: AnimatedSwitcher(
        duration: const Duration(milliseconds: 250),
        child: _busy
            ? const Center(key: ValueKey('busy'), child: SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5)))
            : url == null
                ? Center(key: const ValueKey('initials'), child: Text(_initials, style: TextStyle(fontSize: r * 0.62, fontWeight: FontWeight.w700, color: TcColors.primary)))
                : NetworkPhoto(key: ValueKey(url), path: url, height: r * 2, width: r * 2, radius: r, icon: Icons.person),
      ),
    );
    if (!widget.editable) return avatar;
    return Semantics(
      button: true,
      label: url == null ? tr('Add a profile photo') : tr('Profile photo options'),
      child: GestureDetector(
        key: const Key('profile-photo'),
        onTap: _busy ? null : _options,
        child: Stack(
          clipBehavior: Clip.none,
          children: [
            avatar,
            Positioned(
              right: -2,
              bottom: -2,
              child: Container(
                padding: const EdgeInsets.all(5),
                decoration: BoxDecoration(color: TcColors.brand, shape: BoxShape.circle, border: Border.all(color: TcColors.surface, width: 2)),
                child: const Icon(Icons.photo_camera, size: 15, color: TcColors.onBrand),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

// ------------------------------------------------------------------------------------------------ menu building blocks

/// A titled group of rows on the Profile screen.
class ProfileMenuSection extends StatelessWidget {
  const ProfileMenuSection({super.key, required this.title, required this.children});
  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final rows = <Widget>[];
    for (final (i, c) in children.indexed) {
      if (i > 0) rows.add(const Divider(height: 1, indent: 60));
      rows.add(c);
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(left: 4, bottom: TcSpace.sm),
          child: Text(title.toUpperCase(), style: const TextStyle(fontSize: 12.5, letterSpacing: 0.6, fontWeight: FontWeight.w700, color: TcColors.textMuted)),
        ),
        Container(
          decoration: BoxDecoration(color: TcColors.surface, borderRadius: BorderRadius.circular(TcRadius.lg), border: Border.all(color: TcColors.border)),
          clipBehavior: Clip.antiAlias,
          child: Material(type: MaterialType.transparency, child: Column(children: rows)),
        ),
      ],
    );
  }
}

/// One row of a [ProfileMenuSection]: a tinted icon, a title, an optional line under it, and a chevron.
class ProfileMenuTile extends StatelessWidget {
  const ProfileMenuTile({super.key, required this.icon, required this.title, this.subtitle, this.onTap, this.trailing, this.danger = false, this.tint});
  final IconData icon;
  final String title;
  final String? subtitle;
  final VoidCallback? onTap;
  final Widget? trailing;
  final bool danger;
  final Color? tint;

  @override
  Widget build(BuildContext context) {
    final color = danger ? TcColors.danger : (tint ?? TcColors.primary);
    return ListTile(
      onTap: onTap,
      contentPadding: const EdgeInsets.symmetric(horizontal: TcSpace.md, vertical: 2),
      leading: Container(
        width: 36,
        height: 36,
        decoration: BoxDecoration(color: danger ? TcColors.dangerSubtle : color.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(TcRadius.lg)),
        child: Icon(icon, color: color, size: 20),
      ),
      title: Text(title, style: TextStyle(fontWeight: FontWeight.w600, fontSize: 15.5, color: danger ? TcColors.danger : TcColors.text)),
      subtitle: subtitle == null ? null : Text(subtitle!, style: const TextStyle(fontSize: 13, color: TcColors.textMuted)),
      trailing: trailing ?? (onTap == null ? null : const Icon(Icons.chevron_right, color: TcColors.textMuted)),
    );
  }
}

// ------------------------------------------------------------------------------------------------ language

/// The Language row: shows the current language; tapping opens the picker.
class LanguageTile extends ConsumerWidget {
  const LanguageTile({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final lang = ref.watch(languageProvider);
    return ProfileMenuTile(
      key: const Key('profile-language'),
      icon: Icons.translate,
      title: tr('Language'),
      subtitle: lang.nativeName,
      onTap: () => showLanguageSheet(context),
    );
  }
}

Future<void> showLanguageSheet(BuildContext context) {
  return showModalBottomSheet<void>(
    context: context,
    useRootNavigator: true,
    showDragHandle: true,
    builder: (c) => Consumer(builder: (c, ref, _) {
      final current = ref.watch(languageProvider);
      return SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(TcSpace.lg, 0, TcSpace.lg, TcSpace.lg),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(tr('Choose your language'), style: Theme.of(c).textTheme.titleLarge),
              const SizedBox(height: 4),
              Text(tr('भाषा चुनें · Choose language'), style: Theme.of(c).textTheme.bodySmall),
              const SizedBox(height: TcSpace.lg),
              for (final l in AppLanguage.values)
                Padding(
                  padding: const EdgeInsets.only(bottom: TcSpace.sm),
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 200),
                    decoration: BoxDecoration(
                      color: l == current ? TcColors.primarySubtle : TcColors.surface,
                      borderRadius: BorderRadius.circular(TcRadius.lg),
                      border: Border.all(color: l == current ? TcColors.primary : TcColors.border, width: l == current ? 1.5 : 1),
                    ),
                    clipBehavior: Clip.antiAlias,
                    child: Material(type: MaterialType.transparency, child: ListTile(
                      key: Key('language-${l.code}'),
                      leading: CircleAvatar(
                        backgroundColor: l == current ? TcColors.primary : TcColors.background,
                        child: Text(l == AppLanguage.hi ? 'अ' : 'A', style: TextStyle(fontWeight: FontWeight.w700, color: l == current ? TcColors.onPrimary : TcColors.text)),
                      ),
                      title: Text(l.nativeName, style: const TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Text(l.englishName),
                      trailing: l == current ? const Icon(Icons.check_circle, color: TcColors.primary) : null,
                      onTap: () async {
                        await ref.read(languageProvider.notifier).choose(l);
                        if (c.mounted) Navigator.pop(c);
                      },
                    )),
                  ),
                ),
            ],
          ),
        ),
      );
    }),
  );
}

// ------------------------------------------------------------------------------------------------ sign out, delete

Future<void> confirmSignOut(BuildContext context, WidgetRef ref) async {
  final mechanic = ref.read(appRoleProvider) == AppRole.mechanic;
  final sure = await confirmDialog(
    context,
    title: tr('Log out?'),
    message: mechanic ? tr('You will stop receiving job offers on this phone.') : tr('You will need your mobile number and a new code to sign in again.'),
    confirmLabel: tr('Log out'),
    cancelLabel: tr('Go back'),
  );
  if (sure) await ref.read(sessionProvider.notifier).signOut();
}

/// Two steps, so an account is never closed by accident: what happens, then typing DELETE.
Future<void> deleteAccountFlow(BuildContext context, WidgetRef ref) async {
  final mechanic = ref.read(appRoleProvider) == AppRole.mechanic;
  final first = await confirmDialog(
    context,
    title: tr('Delete your account?'),
    message: [
      tr('You will be signed out on every phone and cannot sign in to this account again.'),
      mechanic ? tr('You will stop receiving jobs. Your earnings record is kept for settlement and tax purposes.') : tr('Your saved places and photo are removed. Bills and payments are kept, as the law requires.'),
      mechanic ? tr('Jobs still in progress must be finished first.') : tr('Bookings still in progress must be finished or cancelled first.'),
    ].join('\n\n'),
    confirmLabel: tr('Continue'),
    cancelLabel: tr('Keep my account'),
    danger: true,
  );
  if (!first || !context.mounted) return;
  final confirm = TextEditingController();
  final reason = TextEditingController();
  final sure = await showDialog<bool>(
    context: context,
    builder: (c) => StatefulBuilder(
      builder: (c, setState) => AlertDialog(
        title: Text(tr('Type DELETE to confirm')),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              key: const Key('delete-reason'),
              controller: reason,
              maxLength: 300,
              decoration: InputDecoration(labelText: tr('Why are you leaving? (optional)'), counterText: ''),
            ),
            const SizedBox(height: TcSpace.md),
            TextField(
              key: const Key('delete-confirm'),
              controller: confirm,
              autofocus: true,
              textCapitalization: TextCapitalization.characters,
              onChanged: (_) => setState(() {}),
              decoration: const InputDecoration(labelText: 'DELETE'),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: Text(tr('Go back'))),
          FilledButton(
            key: const Key('delete-account-final'),
            style: dangerButtonStyle,
            onPressed: confirm.text.trim().toUpperCase() == 'DELETE' ? () => Navigator.pop(c, true) : null,
            child: Text(tr('Delete account')),
          ),
        ],
      ),
    ),
  );
  if (sure != true || !context.mounted) return;
  try {
    await ref.read(apiClientProvider).post('me/account/delete', body: {'confirm': 'DELETE', if (reason.text.trim().isNotEmpty) 'reason': reason.text.trim()});
    await ref.read(sessionProvider.notifier).accountDeleted();
  } catch (e) {
    if (context.mounted) showSnack(context, errorText(e), error: true);
  }
}

// ------------------------------------------------------------------------------------------------ account details

/// Change account details: mobile number (with a code sent to the new number), email, language; log out; delete.
class AccountDetailsScreen extends ConsumerWidget {
  const AccountDetailsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final account = ref.watch(accountProvider);
    final t = Theme.of(context).textTheme;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Account details'))),
      body: AsyncView<AppAccount>(
        value: account,
        onRetry: () => ref.invalidate(accountProvider),
        builder: (a) => ListView(
          padding: const EdgeInsets.all(TcSpace.lg),
          children: [
            ProfileMenuSection(title: tr('Sign-in details'), children: [
              ProfileMenuTile(
                key: const Key('account-phone'),
                icon: Icons.phone_iphone,
                title: tr('Mobile number'),
                subtitle: phoneForDisplay(a.phone),
                trailing: Text(tr('Change'), style: const TextStyle(color: TcColors.primary, fontWeight: FontWeight.w700)),
                onTap: () => changePhoneFlow(context, ref),
              ),
              ProfileMenuTile(
                key: const Key('account-email'),
                icon: Icons.alternate_email,
                title: tr('Email address'),
                subtitle: a.email ?? tr('Not added'),
                trailing: Text(a.email == null ? tr('Add') : tr('Change'), style: const TextStyle(color: TcColors.primary, fontWeight: FontWeight.w700)),
                onTap: () => _editEmail(context, ref, a.email),
              ),
            ]),
            const SizedBox(height: TcSpace.xl),
            ProfileMenuSection(title: tr('Preferences'), children: const [LanguageTile()]),
            const SizedBox(height: TcSpace.xl),
            ProfileMenuSection(title: tr('Account'), children: [
              ProfileMenuTile(key: const Key('account-logout'), icon: Icons.logout, title: tr('Log out'), subtitle: tr('Sign out on this phone'), onTap: () => confirmSignOut(context, ref)),
              ProfileMenuTile(key: const Key('account-delete'), icon: Icons.delete_forever_outlined, title: tr('Delete account'), subtitle: tr('Close your account for good'), danger: true, onTap: () => deleteAccountFlow(context, ref)),
            ]),
            if (a.memberSince != null) ...[
              const SizedBox(height: TcSpace.lg),
              Center(child: Text(tr('Member since {date}', {'date': '${a.memberSince!.day}/${a.memberSince!.month}/${a.memberSince!.year}'}), style: t.bodySmall)),
            ],
          ],
        ),
      ),
    );
  }

  Future<void> _editEmail(BuildContext context, WidgetRef ref, String? current) async {
    final c = TextEditingController(text: current ?? '');
    final value = await showDialog<String>(
      context: context,
      builder: (d) => AlertDialog(
        title: Text(tr('Email address')),
        content: TextField(
          key: const Key('email-field'),
          controller: c,
          autofocus: true,
          keyboardType: TextInputType.emailAddress,
          decoration: InputDecoration(labelText: tr('Email address'), helperText: tr('For receipts and help with your account. Leave empty to remove.')),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(d), child: Text(tr('Go back'))),
          FilledButton(key: const Key('email-save'), onPressed: () => Navigator.pop(d, c.text.trim()), child: Text(tr('Save'))),
        ],
      ),
    );
    if (value == null || !context.mounted) return;
    final ok = await runAction(context, () => ref.read(apiClientProvider).patch('me/account', body: {'email': value}), success: value.isEmpty ? tr('Email removed.') : tr('Email saved.'));
    if (ok) ref.invalidate(accountProvider);
  }
}

/// New number, then the code sent to it.
Future<void> changePhoneFlow(BuildContext context, WidgetRef ref) async {
  final phoneCtl = TextEditingController();
  final phone = await showDialog<String>(
    context: context,
    builder: (d) => StatefulBuilder(builder: (d, setState) {
      String? problem;
      return AlertDialog(
        title: Text(tr('New mobile number')),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(tr('We will send a code to the new number to check it is yours.'), style: Theme.of(d).textTheme.bodySmall),
          const SizedBox(height: TcSpace.md),
          TextField(
            key: const Key('new-phone'),
            controller: phoneCtl,
            autofocus: true,
            keyboardType: TextInputType.phone,
            inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9+ ]'))],
            decoration: InputDecoration(labelText: tr('Mobile number'), prefixText: AppConfig.defaultCountryCode == '+91' ? '+91 ' : null, errorText: problem),
          ),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(d), child: Text(tr('Go back'))),
          FilledButton(
            key: const Key('new-phone-send'),
            onPressed: () {
              final p = mobileNumberProblem(phoneCtl.text, AppConfig.defaultCountryCode);
              if (p != null) {
                setState(() => problem = tr(p));
                return;
              }
              Navigator.pop(d, toE164(phoneCtl.text, AppConfig.defaultCountryCode));
            },
            child: Text(tr('Send code')),
          ),
        ],
      );
    }),
  );
  if (phone == null || !context.mounted) return;
  final sent = await runAction(context, () => ref.read(apiClientProvider).post('me/phone/request', body: {'phone': phone}));
  if (!sent || !context.mounted) return;
  final codeCtl = TextEditingController();
  final code = await showDialog<String>(
    context: context,
    builder: (d) => AlertDialog(
      title: Text(tr('Enter the code')),
      content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(tr('We sent a 6-digit code to {phone}.', {'phone': phoneForDisplay(phone)}), style: Theme.of(d).textTheme.bodySmall),
        const SizedBox(height: TcSpace.md),
        TextField(
          key: const Key('new-phone-code'),
          controller: codeCtl,
          autofocus: true,
          keyboardType: TextInputType.number,
          maxLength: 6,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          decoration: InputDecoration(labelText: tr('Code'), counterText: ''),
        ),
      ]),
      actions: [
        TextButton(onPressed: () => Navigator.pop(d), child: Text(tr('Go back'))),
        FilledButton(key: const Key('new-phone-verify'), onPressed: () => Navigator.pop(d, codeCtl.text.trim()), child: Text(tr('Confirm'))),
      ],
    ),
  );
  if (code == null || !context.mounted) return;
  final ok = await runAction(context, () async {
    await ref.read(apiClientProvider).post('me/phone/verify', body: {'phone': phone, 'code': code});
    ref.read(sessionProvider.notifier).phoneChanged(phone);
  }, success: tr('Mobile number changed. Use {phone} to sign in from now on.', {'phone': phoneForDisplay(phone)}));
  if (ok) ref.invalidate(accountProvider);
}

// ------------------------------------------------------------------------------------------------ help & support

class _Faq {
  const _Faq(this.q, this.a);
  final String q;
  final String a;
}

const _customerFaqs = [
  _Faq('How do I book a service?', 'Tap Book at the bottom, choose your tractor, the services you need and a time. The price is shown before you send the request, and a verified mechanic comes to your farm.'),
  _Faq('How is the price decided?', 'Prices depend on your tractor\'s model. If the mechanic finds more work is needed, you get an estimate to approve first. Nothing extra is done without your approval.'),
  _Faq('Where do I see my payments?', 'Open Bookings and tap a booking. Its bill and every payment for it are shown there.'),
  _Faq('Can I cancel a booking?', 'Open the booking and tap Cancel. If the mechanic is already on the way, please call us as well.'),
  _Faq('Why does the app ask for my location?', 'So the mechanic can find your farm and we can offer the job to mechanics near you. You can also search for the place or pick it on the map.'),
  _Faq('How do I save Home and Farm?', 'Tap the location at the top of Home, then Add place. Give it a name and switch between saved places with one tap.'),
];

const _mechanicFaqs = [
  _Faq('How do I start getting jobs?', 'Our team checks and approves your profile first. Then choose the work you can do and your working area in Profile, and switch On duty on Home.'),
  _Faq('Why am I not getting job offers?', 'Check that you are On duty, that your skills are chosen, and that your working area is where you are. Offers only come from within your distance.'),
  _Faq('How do I change my working area?', 'Tap the location at the top of Home. Choose a saved place, your current location or a spot on the map. The distance is set in Profile.'),
  _Faq('How am I paid?', 'Earnings shows what you earned and your balance. The team settles the balance with you; each settlement is listed there.'),
  _Faq('The customer is not answering. What do I do?', 'Call the customer from the job page. If you still cannot reach them, call or message support.'),
];

/// Help & Support: questions people often ask, Call / WhatsApp / Email support, and raising a complaint.
class HelpSupportScreen extends ConsumerWidget {
  const HelpSupportScreen({super.key});

  Future<void> _launch(BuildContext context, Uri uri, String failure) async {
    try {
      final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
      if (!ok && context.mounted) showSnack(context, failure, error: true);
    } catch (_) {
      if (context.mounted) showSnack(context, failure, error: true);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final support = ref.watch(publicConfigProvider).value?.support ?? const SupportContacts();
    final mechanic = ref.watch(appRoleProvider) == AppRole.mechanic;
    final faqs = mechanic ? _mechanicFaqs : _customerFaqs;
    final t = Theme.of(context).textTheme;
    final notSet = tr('Not set up yet');
    final digits = support.whatsapp?.replaceAll(RegExp(r'\D'), '');
    return Scaffold(
      appBar: AppBar(title: Text(tr('Help & Support'))),
      body: ListView(
        padding: const EdgeInsets.all(TcSpace.lg),
        children: [
          Container(
            padding: const EdgeInsets.all(TcSpace.lg),
            decoration: BoxDecoration(color: TcColors.secondary, borderRadius: BorderRadius.circular(TcRadius.lg)),
            child: Row(children: [
              const Icon(Icons.support_agent, color: TcColors.onSecondary, size: 34),
              const SizedBox(width: TcSpace.md),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(tr('How can we help?'), style: t.titleMedium?.copyWith(color: TcColors.onSecondary)),
                  const SizedBox(height: 2),
                  Text(support.hours == null ? tr('Talk to our team or raise a complaint.') : tr('We answer {hours}.', {'hours': support.hours}), style: const TextStyle(color: TcColors.onSecondaryMuted, fontSize: 13.5)),
                ]),
              ),
            ]),
          ),
          const SizedBox(height: TcSpace.xl),
          ProfileMenuSection(title: tr('Getting started'), children: [
            ProfileMenuTile(
              key: const Key('support-how-it-works'),
              icon: Icons.route_outlined,
              title: tr('How it works'),
              subtitle: mechanic ? tr('Getting jobs, doing the work and getting paid, step by step') : tr('Adding a tractor, booking and tracking a service, step by step'),
              onTap: () => HowItWorksScreen.open(context),
            ),
          ]),
          const SizedBox(height: TcSpace.xl),
          ProfileMenuSection(title: tr('Contact us'), children: [
            ProfileMenuTile(
              key: const Key('support-call'),
              icon: Icons.call_outlined,
              title: tr('Call support'),
              subtitle: support.phone == null ? notSet : phoneForDisplay(support.phone),
              onTap: support.phone == null ? () => showSnack(context, tr('Our support number is not set up yet. Raise a complaint below and the team will contact you.')) : () => _launch(context, Uri(scheme: 'tel', path: support.phone), tr('Could not open the phone dialler. The number is {n}.', {'n': support.phone})),
            ),
            ProfileMenuTile(
              key: const Key('support-whatsapp'),
              icon: Icons.chat_outlined,
              tint: const Color(0xFF1B8A4B),
              title: tr('WhatsApp support'),
              subtitle: support.whatsapp == null ? notSet : phoneForDisplay(support.whatsapp),
              onTap: digits == null || digits.isEmpty
                  ? () => showSnack(context, tr('WhatsApp support is not set up yet. Raise a complaint below and the team will contact you.'))
                  : () => _launch(context, Uri.https('wa.me', '/$digits', {'text': tr('Hello TractorMitra, I need help.')}), tr('Could not open WhatsApp. Is it installed?')),
            ),
            if (support.email != null)
              ProfileMenuTile(
                key: const Key('support-email'),
                icon: Icons.mail_outline,
                title: tr('Email support'),
                subtitle: support.email,
                onTap: () => _launch(context, Uri(scheme: 'mailto', path: support.email, query: 'subject=TractorMitra%20help'), tr('Could not open an email app. Write to {e}.', {'e': support.email})),
              ),
          ]),
          const SizedBox(height: TcSpace.xl),
          ProfileMenuSection(title: tr('Complaints'), children: [
            ProfileMenuTile(
              key: const Key('support-raise'),
              icon: Icons.report_outlined,
              tint: TcColors.brand,
              title: tr('Raise a complaint'),
              subtitle: tr('Tell us what went wrong. Our team replies here.'),
              onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const RaiseComplaintScreen())),
            ),
            ProfileMenuTile(
              key: const Key('support-mine'),
              icon: Icons.history,
              title: tr('My complaints'),
              subtitle: tr('Status and replies'),
              onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const MyComplaintsScreen())),
            ),
          ]),
          const SizedBox(height: TcSpace.xl),
          Padding(padding: const EdgeInsets.only(left: 4, bottom: TcSpace.sm), child: Text(tr('QUESTIONS PEOPLE ASK'), style: const TextStyle(fontSize: 12.5, letterSpacing: 0.6, fontWeight: FontWeight.w700, color: TcColors.textMuted))),
          Container(
            decoration: BoxDecoration(color: TcColors.surface, borderRadius: BorderRadius.circular(TcRadius.lg), border: Border.all(color: TcColors.border)),
            clipBehavior: Clip.antiAlias,
            child: Material(
              type: MaterialType.transparency,
              child: Column(children: [
                for (final (i, f) in faqs.indexed) ...[
                  if (i > 0) const Divider(height: 1),
                  ExpansionTile(
                    key: Key('faq-$i'),
                    shape: const Border(),
                    collapsedShape: const Border(),
                    leading: const Icon(Icons.help_outline, color: TcColors.primary),
                    title: Text(tr(f.q), style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15)),
                    childrenPadding: const EdgeInsets.fromLTRB(56, 0, TcSpace.lg, TcSpace.lg),
                    expandedCrossAxisAlignment: CrossAxisAlignment.start,
                    children: [Text(tr(f.a), style: t.bodyMedium?.copyWith(height: 1.45))],
                  ),
                ],
              ]),
            ),
          ),
        ],
      ),
    );
  }
}

class BookingChoice {
  const BookingChoice(this.id, this.label);
  final String id;
  final String label;
}

/// The person's bookings (customer) or jobs (mechanic), newest first, so a complaint can name one.
final complaintBookingChoicesProvider = FutureProvider.autoDispose<List<BookingChoice>>((ref) async {
  final api = ref.watch(apiClientProvider);
  final path = ref.watch(appRoleProvider) == AppRole.mechanic ? 'mechanic/jobs' : 'bookings';
  final out = <BookingChoice>[];
  for (final scope in ['active', 'history']) {
    try {
      final res = await api.getMap(path, query: {'scope': scope, 'limit': 20});
      for (final raw in res['items'] as List) {
        final b = BookingSummary.fromJson(Map<String, dynamic>.from(raw as Map));
        out.add(BookingChoice(b.id, '${b.bookingNo} · ${b.tractorName}'));
      }
    } catch (_) {}
  }
  return out;
});

class RaiseComplaintScreen extends ConsumerStatefulWidget {
  const RaiseComplaintScreen({super.key});

  @override
  ConsumerState<RaiseComplaintScreen> createState() => _RaiseComplaintScreenState();
}

class _RaiseComplaintScreenState extends ConsumerState<RaiseComplaintScreen> {
  String _kind = 'COMPLAINT';
  String? _bookingId;
  final _subject = TextEditingController();
  final _description = TextEditingController();
  String? _error;

  static const _kinds = [
    ('COMPLAINT', Icons.report_outlined, 'A problem with a service'),
    ('BOOKING_HELP', Icons.event_note_outlined, 'Help with a booking'),
    ('SUPPORT', Icons.help_outline, 'Something else'),
  ];

  @override
  void dispose() {
    _subject.dispose();
    _description.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    if (_subject.text.trim().length < 4) return setState(() => _error = tr('Write a short title (at least 4 letters).'));
    if (_description.text.trim().length < 10) return setState(() => _error = tr('Tell us a little more (at least 10 letters).'));
    setState(() => _error = null);
    try {
      await ref.read(apiClientProvider).post('me/complaints', body: {'kind': _kind, 'subject': _subject.text.trim(), 'description': _description.text.trim(), 'bookingId': ?_bookingId});
      ref.invalidate(myComplaintsProvider);
      if (!mounted) return;
      final messenger = ScaffoldMessenger.of(context);
      Navigator.of(context).pop();
      messenger.showSnackBar(SnackBar(content: Text(tr('Complaint sent. Our team will look into it and reply under My complaints.'), style: const TextStyle(fontSize: 15))));
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final choices = ref.watch(complaintBookingChoicesProvider);
    final mechanic = ref.watch(appRoleProvider) == AppRole.mechanic;
    return Scaffold(
      appBar: AppBar(title: Text(tr('Raise a complaint'))),
      body: ListView(
        padding: const EdgeInsets.all(TcSpace.lg),
        children: [
          Text(tr('What is it about?'), style: t.titleSmall),
          const SizedBox(height: TcSpace.sm),
          for (final (value, icon, label) in _kinds)
            Padding(
              padding: const EdgeInsets.only(bottom: TcSpace.sm),
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 180),
                decoration: BoxDecoration(
                  color: _kind == value ? TcColors.primarySubtle : TcColors.surface,
                  borderRadius: BorderRadius.circular(TcRadius.lg),
                  border: Border.all(color: _kind == value ? TcColors.primary : TcColors.border, width: _kind == value ? 1.5 : 1),
                ),
                clipBehavior: Clip.antiAlias,
                child: Material(type: MaterialType.transparency, child: ListTile(
                  key: Key('complaint-kind-$value'),
                  leading: Icon(icon, color: _kind == value ? TcColors.primary : TcColors.textMuted),
                  title: Text(tr(label), style: const TextStyle(fontWeight: FontWeight.w600)),
                  trailing: _kind == value ? const Icon(Icons.radio_button_checked, color: TcColors.primary) : const Icon(Icons.radio_button_off, color: TcColors.borderStrong),
                  onTap: () => setState(() => _kind = value),
                )),
              ),
            ),
          const SizedBox(height: TcSpace.md),
          choices.maybeWhen(
            data: (list) => list.isEmpty
                ? const SizedBox.shrink()
                : DropdownButtonFormField<String?>(
                    key: const Key('complaint-booking'),
                    initialValue: _bookingId,
                    isExpanded: true,
                    decoration: InputDecoration(labelText: mechanic ? tr('Which job? (optional)') : tr('Which booking? (optional)')),
                    items: [
                      DropdownMenuItem<String?>(value: null, child: Text(tr('Not about a booking'))),
                      for (final c in list) DropdownMenuItem<String?>(value: c.id, child: Text(c.label, overflow: TextOverflow.ellipsis)),
                    ],
                    onChanged: (v) => setState(() => _bookingId = v),
                  ),
            orElse: () => const SizedBox.shrink(),
          ),
          const SizedBox(height: TcSpace.md),
          TextField(
            key: const Key('complaint-subject'),
            controller: _subject,
            maxLength: 120,
            textCapitalization: TextCapitalization.sentences,
            decoration: InputDecoration(labelText: tr('Title'), hintText: tr('The mechanic came late'), counterText: ''),
          ),
          const SizedBox(height: TcSpace.md),
          TextField(
            key: const Key('complaint-description'),
            controller: _description,
            maxLength: 2000,
            minLines: 4,
            maxLines: 8,
            textCapitalization: TextCapitalization.sentences,
            decoration: InputDecoration(labelText: tr('What happened?'), alignLabelWithHint: true),
          ),
          if (_error != null) ...[
            const SizedBox(height: TcSpace.sm),
            Text(_error!, key: const Key('complaint-error'), style: const TextStyle(color: TcColors.danger, fontSize: 15)),
          ],
          const SizedBox(height: TcSpace.lg),
          BusyButton(key: const Key('complaint-send'), label: tr('Send complaint'), brand: true, icon: Icons.send_outlined, onPressed: _send),
        ],
      ),
    );
  }
}

class MyComplaint {
  const MyComplaint({required this.id, required this.kind, required this.subject, required this.description, required this.status, required this.isOpen, this.resolution, this.bookingNo, required this.createdAt});
  final String id;
  final String kind;
  final String subject;
  final String description;
  final String status;
  final bool isOpen;
  final String? resolution;
  final String? bookingNo;
  final DateTime createdAt;

  factory MyComplaint.fromJson(Map<String, dynamic> j) => MyComplaint(
        id: j['id'] as String,
        kind: j['kind'] as String,
        subject: j['subject'] as String,
        description: j['description'] as String,
        status: j['status'] as String,
        isOpen: j['isOpen'] == true,
        resolution: _s(j['resolution']),
        bookingNo: _s(j['bookingNo']),
        createdAt: DateTime.parse(j['createdAt'] as String).toLocal(),
      );
}

final myComplaintsProvider = FutureProvider.autoDispose<List<MyComplaint>>((ref) async {
  final list = await ref.watch(apiClientProvider).getList('me/complaints');
  return [for (final c in list) MyComplaint.fromJson(c)];
});

String complaintStatusLabel(String s) => switch (s) {
      'OPEN' => tr('Received'),
      'IN_REVIEW' => tr('Being looked into'),
      'AWAITING_CUSTOMER' => tr('Waiting for your reply'),
      'RESOLVED' => tr('Resolved'),
      'REJECTED' => tr('Closed without action'),
      _ => tr('Closed'),
    };

class MyComplaintsScreen extends ConsumerWidget {
  const MyComplaintsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final list = ref.watch(myComplaintsProvider);
    final t = Theme.of(context).textTheme;
    return Scaffold(
      appBar: AppBar(title: Text(tr('My complaints'))),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(myComplaintsProvider.future),
        child: AsyncView<List<MyComplaint>>(
          value: list,
          onRetry: () => ref.invalidate(myComplaintsProvider),
          builder: (items) => items.isEmpty
              ? ListView(children: [
                  const SizedBox(height: 80),
                  EmptyView(icon: Icons.inbox_outlined, title: tr('No complaints yet'), message: tr('Anything you raise appears here with our reply.')),
                ])
              : ListView.separated(
                  padding: const EdgeInsets.all(TcSpace.lg),
                  itemCount: items.length,
                  separatorBuilder: (_, _) => const SizedBox(height: TcSpace.md),
                  itemBuilder: (_, i) {
                    final c = items[i];
                    return EntranceFade(
                      index: i,
                      child: SectionCard(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Row(children: [
                            Expanded(child: Text(c.subject, style: t.titleMedium)),
                            StatusChip(complaintStatusLabel(c.status), tone: c.isOpen ? Tone.warning : Tone.success),
                          ]),
                          const SizedBox(height: 4),
                          Text([dayTimeText(c.createdAt), if (c.bookingNo != null) c.bookingNo!].join(' · '), style: t.bodySmall),
                          const SizedBox(height: TcSpace.sm),
                          Text(c.description, style: t.bodyMedium),
                          if (c.resolution != null) ...[
                            const SizedBox(height: TcSpace.md),
                            Container(
                              width: double.infinity,
                              padding: const EdgeInsets.all(TcSpace.md),
                              decoration: BoxDecoration(color: TcColors.primarySubtle, borderRadius: BorderRadius.circular(TcRadius.md)),
                              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                Text(tr('Our reply'), style: const TextStyle(fontWeight: FontWeight.w700, color: TcColors.onPrimarySubtle)),
                                const SizedBox(height: 2),
                                Text(c.resolution!, style: t.bodyMedium),
                              ]),
                            ),
                          ],
                        ]),
                      ),
                    );
                  },
                ),
        ),
      ),
    );
  }
}

// ------------------------------------------------------------------------------------------------ about

/// About TractorMitra: what it is, the app version, how to reach the team, and the legal documents.
class AboutScreen extends ConsumerWidget {
  const AboutScreen({super.key, required this.onImageCredits});
  final VoidCallback onImageCredits;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final config = ref.watch(publicConfigProvider).value ?? PublicConfig.fallback;
    final version = ref.watch(appVersionProvider).value ?? '…';
    final mechanic = ref.watch(appRoleProvider) == AppRole.mechanic;
    final t = Theme.of(context).textTheme;
    final legal = config.legal;
    final support = config.support;
    return Scaffold(
      appBar: AppBar(title: Text(tr('About {brand}', {'brand': config.brandName}))),
      body: ListView(
        padding: const EdgeInsets.all(TcSpace.lg),
        children: [
          const SizedBox(height: TcSpace.md),
          Center(child: EntranceFade(child: BrandMark(name: config.brandName, size: 52))),
          const SizedBox(height: TcSpace.md),
          Center(child: Text(mechanic ? tr('Mechanic app · version {v}', {'v': version}) : tr('Version {v}', {'v': version}), key: const Key('about-version'), style: t.bodySmall)),
          const SizedBox(height: TcSpace.xl),
          SectionCard(
            child: Text(
              tr('{brand} brings verified tractor mechanics to farms. Book servicing and repairs, see prices before you book, follow every step of the job, and keep your tractor\'s service history in one place.', {'brand': config.brandName}),
              style: t.bodyMedium?.copyWith(height: 1.45),
            ),
          ),
          const SizedBox(height: TcSpace.xl),
          ProfileMenuSection(title: tr('Contact'), children: [
            ProfileMenuTile(icon: Icons.call_outlined, title: tr('Phone'), subtitle: support.phone == null ? tr('Not set up yet') : phoneForDisplay(support.phone)),
            ProfileMenuTile(icon: Icons.mail_outline, title: tr('Email'), subtitle: support.email ?? tr('Not set up yet')),
            if (legal.companyName != null || legal.companyAddress != null)
              ProfileMenuTile(icon: Icons.business_outlined, title: legal.companyName ?? config.brandName, subtitle: legal.companyAddress),
          ]),
          const SizedBox(height: TcSpace.xl),
          ProfileMenuSection(title: tr('Legal'), children: [
            ProfileMenuTile(
              key: const Key('about-terms'),
              icon: Icons.description_outlined,
              title: tr('Terms & Conditions'),
              subtitle: legal.termsVersion == null ? null : tr('Version {v}', {'v': legal.termsVersion}),
              onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => LegalScreen(terms: true, url: legal.termsUrl, version: legal.termsVersion))),
            ),
            ProfileMenuTile(
              key: const Key('about-privacy'),
              icon: Icons.privacy_tip_outlined,
              title: tr('Privacy Policy'),
              subtitle: legal.privacyVersion == null ? null : tr('Version {v}', {'v': legal.privacyVersion}),
              onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => LegalScreen(terms: false, url: legal.privacyUrl, version: legal.privacyVersion))),
            ),
            ProfileMenuTile(icon: Icons.photo_library_outlined, title: tr('Image credits'), subtitle: tr('Who took the photographs in this app'), onTap: onImageCredits),
            ProfileMenuTile(
              icon: Icons.map_outlined,
              title: tr('Map data'),
              subtitle: tr('© OpenStreetMap contributors'),
              onTap: () => openLink('https://www.openstreetmap.org/copyright').catchError((Object _) {}),
            ),
          ]),
          const SizedBox(height: TcSpace.xl),
          Center(child: Text(tr('Made for Indian farmers'), style: t.bodySmall)),
        ],
      ),
    );
  }
}

/// Terms & Conditions or Privacy Policy. The documents are written by the business's lawyer and published on the
/// web; the app opens the page the team set in the dashboard. Until then it says so plainly, and lists the facts the
/// app itself can state about the data it handles.
class LegalScreen extends StatelessWidget {
  const LegalScreen({super.key, required this.terms, this.url, this.version});
  final bool terms;
  final String? url;
  final String? version;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final title = terms ? tr('Terms & Conditions') : tr('Privacy Policy');
    final facts = terms
        ? [
            tr('Prices are shown before you book. Extra work needs your approval first.'),
            tr('Mechanics are checked and approved by our team before they get jobs.'),
            tr('You can cancel a booking from its page.'),
          ]
        : [
            tr('Your mobile number is used to sign you in and so the mechanic and our team can call you.'),
            tr('Your location is used to send a mechanic to your farm and to find mechanics near you. It is read only when you use the app.'),
            tr('Photos you add (your profile, your tractor, the job) are visible only to you, the mechanic on your job and our team.'),
            tr('You can delete your account at any time in Account details. Bills and payments are kept, as the law requires.'),
          ];
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: ListView(
        padding: const EdgeInsets.all(TcSpace.lg),
        children: [
          if (url != null) ...[
            SectionCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: t.titleMedium),
                if (version != null) Text(tr('Version {v}', {'v': version}), style: t.bodySmall),
                const SizedBox(height: TcSpace.md),
                Text(tr('The full document is on our website.'), style: t.bodyMedium),
                const SizedBox(height: TcSpace.md),
                BusyButton(
                  key: const Key('legal-open'),
                  label: tr('Read the full document'),
                  icon: Icons.open_in_new,
                  onPressed: () async {
                    try {
                      await openLink(url!);
                    } catch (e) {
                      if (context.mounted) showSnack(context, errorText(e), error: true);
                    }
                  },
                ),
              ]),
            ),
          ] else
            Banner2(
              tr('The full {doc} is being prepared and will be published here. Until then, these points describe how the app works.', {'doc': title}),
              tone: Tone.warning,
              icon: Icons.info_outline,
            ),
          const SizedBox(height: TcSpace.xl),
          Text(tr('In short'), style: t.titleMedium),
          const SizedBox(height: TcSpace.md),
          for (final f in facts)
            Padding(
              padding: const EdgeInsets.only(bottom: TcSpace.md),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Padding(padding: EdgeInsets.only(top: 2), child: Icon(Icons.check_circle_outline, color: TcColors.primary, size: 20)),
                const SizedBox(width: TcSpace.md),
                Expanded(child: Text(f, style: t.bodyMedium?.copyWith(height: 1.45))),
              ]),
            ),
        ],
      ),
    );
  }
}

