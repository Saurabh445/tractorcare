import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/models.dart';
import '../data/providers.dart';

/// Profile: who you are, your places, language and notifications, help, your account and the app.
/// My tractors stays on Home and in the bottom bar; payments stay inside each booking.
class ProfileScreen extends ConsumerWidget {
  const ProfileScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final account = ref.watch(accountProvider);
    final shown = ref.watch(locationProvider.select((s) => s.shown));
    final saved = ref.watch(savedPlacesProvider).value;
    final version = ref.watch(appVersionProvider).value;
    final brand = ref.watch(publicConfigProvider).value?.brandName ?? tr('TractorMitra');
    return Scaffold(
      appBar: AppBar(title: Text(tr('Profile'))),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(accountProvider);
          ref.invalidate(savedPlacesProvider);
          await ref.read(accountProvider.future);
        },
        child: ListView(
          padding: const EdgeInsets.all(TcSpace.lg),
          children: [
            EntranceFade(
              child: account.when(
                loading: () => const Skeleton(height: 96),
                error: (e, _) => ErrorView(error: e, onRetry: () => ref.invalidate(accountProvider)),
                data: (a) => _Header(account: a),
              ),
            ),
            const SizedBox(height: TcSpace.xl),
            ProfileMenuSection(title: tr('Your places'), children: [
              ProfileMenuTile(
                key: const Key('profile-places'),
                icon: Icons.location_on_outlined,
                tint: TcColors.brand,
                title: tr('Saved places'),
                subtitle: [
                  if (shown != null) tr('Using: {place}', {'place': shown.fromGps ? tr('Current location') : shown.title}),
                  if (saved != null) saved.isEmpty ? tr('Add Home, Farm and more') : tr('{n} saved', {'n': saved.length}),
                ].join(' · '),
                onTap: () => showLocationSheet(context),
              ),
            ]),
            const SizedBox(height: TcSpace.xl),
            ProfileMenuSection(title: tr('Preferences'), children: [
              const LanguageTile(),
              ProfileMenuTile(
                key: const Key('profile-notification-settings'),
                icon: Icons.notifications_active_outlined,
                title: tr('Notifications'),
                subtitle: tr('Reminders, offers and news you receive'),
                onTap: () => context.push('/notification-settings'),
              ),
            ]),
            const SizedBox(height: TcSpace.xl),
            ProfileMenuSection(title: tr('Help'), children: [
              ProfileMenuTile(
                key: const Key('profile-help'),
                icon: Icons.support_agent,
                title: tr('Help & Support'),
                subtitle: tr('Questions, call or WhatsApp us, raise a complaint'),
                onTap: () => context.push('/help'),
              ),
            ]),
            const SizedBox(height: TcSpace.xl),
            ProfileMenuSection(title: tr('Account'), children: [
              ProfileMenuTile(key: const Key('profile-edit'), icon: Icons.edit_outlined, title: tr('Edit profile'), subtitle: tr('Name and address'), onTap: () => context.push('/edit-profile')),
              ProfileMenuTile(key: const Key('profile-account'), icon: Icons.manage_accounts_outlined, title: tr('Account details'), subtitle: tr('Mobile number, email'), onTap: () => context.push('/account')),
              ProfileMenuTile(key: const Key('profile-logout'), icon: Icons.logout, title: tr('Log out'), onTap: () => confirmSignOut(context, ref)),
              ProfileMenuTile(key: const Key('profile-delete'), icon: Icons.delete_forever_outlined, title: tr('Delete account'), danger: true, onTap: () => deleteAccountFlow(context, ref)),
            ]),
            const SizedBox(height: TcSpace.xl),
            ProfileMenuSection(title: tr('About'), children: [
              ProfileMenuTile(
                key: const Key('profile-about'),
                icon: Icons.info_outline,
                title: tr('About {brand}', {'brand': brand}),
                subtitle: [if (version != null) tr('Version {v}', {'v': version}), tr('Terms, privacy, contact')].join(' · '),
                onTap: () => context.push('/about'),
              ),
            ]),
            const SizedBox(height: TcSpace.xl),
          ],
        ),
      ),
    );
  }
}

class _Header extends ConsumerWidget {
  const _Header({required this.account});
  final AppAccount account;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = Theme.of(context).textTheme;
    final name = account.fullName ?? '';
    return Container(
      padding: const EdgeInsets.all(TcSpace.lg),
      decoration: BoxDecoration(color: TcColors.surface, borderRadius: BorderRadius.circular(TcRadius.lg), border: Border.all(color: TcColors.border)),
      child: Row(
        children: [
          ProfilePhoto(name: name, photoUrl: account.photoUrl, editable: true),
          const SizedBox(width: TcSpace.lg),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(name.isEmpty ? tr('Your name') : name, style: t.titleLarge, maxLines: 2, overflow: TextOverflow.ellipsis),
                const SizedBox(height: 2),
                Text(phoneForDisplay(account.phone), style: t.bodySmall?.copyWith(fontSize: 14.5)),
                if (account.email != null) Text(account.email!, style: t.bodySmall, overflow: TextOverflow.ellipsis),
                const SizedBox(height: TcSpace.sm),
                SizedBox(
                  height: 34,
                  child: OutlinedButton.icon(
                    key: const Key('header-edit-profile'),
                    style: OutlinedButton.styleFrom(minimumSize: const Size(0, 34), padding: const EdgeInsets.symmetric(horizontal: 12), visualDensity: VisualDensity.compact),
                    onPressed: () => context.push('/edit-profile'),
                    icon: const Icon(Icons.edit_outlined, size: 16),
                    label: Text(tr('Edit profile')),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Edit profile: name and address. The location for bookings is chosen with the location bar.
class EditProfileScreen extends ConsumerWidget {
  const EditProfileScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final profile = ref.watch(profileProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Edit profile'))),
      body: AsyncView<CustomerProfile>(
        value: profile,
        onRetry: () => ref.invalidate(profileProvider),
        builder: (p) => _Form(profile: p),
      ),
    );
  }
}

class _Form extends ConsumerStatefulWidget {
  const _Form({required this.profile});
  final CustomerProfile profile;

  @override
  ConsumerState<_Form> createState() => _FormState();
}

class _FormState extends ConsumerState<_Form> {
  late final _name = TextEditingController(text: widget.profile.fullName);
  late final _village = TextEditingController(text: widget.profile.villageTown ?? '');
  late final _district = TextEditingController(text: widget.profile.district ?? '');
  late final _state = TextEditingController(text: widget.profile.state ?? '');
  late final _pincode = TextEditingController(text: widget.profile.pincode ?? '');
  String? _error;

  @override
  void dispose() {
    for (final c in [_name, _village, _district, _state, _pincode]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    if (_name.text.trim().length < 2) return setState(() => _error = tr('Enter your full name.'));
    setState(() => _error = null);
    try {
      await ref.read(apiClientProvider).patch(
        'customer/profile',
        body: {
          'fullName': _name.text.trim(),
          if (_village.text.trim().isNotEmpty) 'villageTown': _village.text.trim(),
          if (_district.text.trim().isNotEmpty) 'district': _district.text.trim(),
          if (_state.text.trim().isNotEmpty) 'state': _state.text.trim(),
          if (_pincode.text.trim().isNotEmpty) 'pincode': _pincode.text.trim(),
        },
      );
      ref.read(sessionProvider.notifier).renamed(_name.text.trim());
      ref.invalidate(profileProvider);
      ref.invalidate(accountProvider);
      if (!mounted) return;
      final messenger = ScaffoldMessenger.of(context);
      context.pop();
      messenger.showSnackBar(SnackBar(content: Text(tr('Profile saved.'), style: const TextStyle(fontSize: 15))));
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final account = ref.watch(accountProvider).value;
    final shown = ref.watch(locationProvider.select((s) => s.shown));
    return ListView(
      padding: const EdgeInsets.all(TcSpace.lg),
      children: [
        Center(
          child: ProfilePhoto(name: widget.profile.fullName, photoUrl: account?.photoUrl, radius: 44, editable: true),
        ),
        const SizedBox(height: TcSpace.sm),
        Center(child: Text(tr('Tap the photo to change it'), style: Theme.of(context).textTheme.bodySmall)),
        const SizedBox(height: TcSpace.xl),
        TextField(
          key: const Key('edit-name'),
          controller: _name,
          textCapitalization: TextCapitalization.words,
          decoration: InputDecoration(labelText: tr('Full name')),
        ),
        const SizedBox(height: TcSpace.md),
        TextField(
          controller: _village,
          textCapitalization: TextCapitalization.words,
          decoration: InputDecoration(labelText: tr('Village or town')),
        ),
        const SizedBox(height: TcSpace.md),
        Row(
          children: [
            Expanded(
              child: TextField(
                controller: _district,
                textCapitalization: TextCapitalization.words,
                decoration: InputDecoration(labelText: tr('District')),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: TextField(
                controller: _state,
                textCapitalization: TextCapitalization.words,
                decoration: InputDecoration(labelText: tr('State')),
              ),
            ),
          ],
        ),
        const SizedBox(height: TcSpace.md),
        TextField(
          controller: _pincode,
          keyboardType: TextInputType.number,
          maxLength: 6,
          decoration: InputDecoration(labelText: tr('Pincode'), counterText: ''),
        ),
        const SizedBox(height: TcSpace.md),
        Card(
          child: ListTile(
            leading: const Icon(Icons.location_on_outlined, color: TcColors.brand),
            title: Text(tr('Location for bookings')),
            subtitle: Text(shown == null ? tr('Not set') : (shown.fromGps ? tr('Current location: {place}', {'place': shown.title}) : '${shown.title} · ${shown.subtitle}'), maxLines: 2, overflow: TextOverflow.ellipsis),
            trailing: Text(tr('Change'), style: const TextStyle(color: TcColors.primary, fontWeight: FontWeight.w700)),
            onTap: () => showLocationSheet(context),
          ),
        ),
        if (_error != null) ...[
          const SizedBox(height: TcSpace.md),
          Text(_error!, style: const TextStyle(color: TcColors.danger, fontSize: 15)),
        ],
        const SizedBox(height: TcSpace.lg),
        BusyButton(key: const Key('edit-save'), label: tr('Save changes'), onPressed: _save),
        const SizedBox(height: TcSpace.xl),
      ],
    );
  }
}
