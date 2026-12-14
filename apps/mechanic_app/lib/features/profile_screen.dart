import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/models.dart';
import '../data/providers.dart';

/// Profile: who you are, your working area, language, help, your account and the app.
class ProfileScreen extends ConsumerWidget {
  const ProfileScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final profile = ref.watch(profileProvider);
    final account = ref.watch(accountProvider).value;
    final version = ref.watch(appVersionProvider).value;
    final brand = ref.watch(publicConfigProvider).value?.brandName ?? tr('TractorMitra');
    final t = Theme.of(context).textTheme;
    return Scaffold(
      appBar: AppBar(title: Text(tr('My profile'))),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(profileProvider);
          ref.invalidate(accountProvider);
          await ref.read(profileProvider.future);
        },
        child: AsyncView<MechanicProfile>(
          value: profile,
          onRetry: () => ref.invalidate(profileProvider),
          builder: (p) => ListView(
            padding: const EdgeInsets.all(TcSpace.lg),
            children: [
              EntranceFade(
                child: Container(
                  padding: const EdgeInsets.all(TcSpace.lg),
                  decoration: BoxDecoration(color: TcColors.surface, borderRadius: BorderRadius.circular(TcRadius.lg), border: Border.all(color: TcColors.border)),
                  child: Row(
                    children: [
                      ProfilePhoto(name: p.fullName, photoUrl: account?.photoUrl ?? p.photoUrl, editable: true, onChanged: () => ref.invalidate(profileProvider)),
                      const SizedBox(width: TcSpace.lg),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(children: [
                              Flexible(child: Text(p.fullName.isEmpty ? tr('Mechanic') : p.fullName, style: t.titleLarge, maxLines: 2, overflow: TextOverflow.ellipsis)),
                              if (p.approved) ...[
                                const SizedBox(width: 6),
                                const Icon(Icons.verified, color: TcColors.primary, size: 20),
                              ],
                            ]),
                            Text(phoneForDisplay(p.phone), style: t.bodySmall?.copyWith(fontSize: 14.5)),
                            const SizedBox(height: 4),
                            Text(
                              [
                                if (p.experienceYears != null) tr('{n} years experience', {'n': p.experienceYears}),
                                p.ratingCount == 0 ? tr('{n} jobs done', {'n': p.jobsCompleted}) : tr('{n} jobs · ★ {r}', {'n': p.jobsCompleted, 'r': p.ratingAvg}),
                              ].join(' · '),
                              style: t.bodySmall,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              if (p.approvalStatus != 'APPROVED') ...[
                const SizedBox(height: TcSpace.lg),
                Banner2(
                  switch (p.approvalStatus) {
                    'REJECTED' => tr('Not approved: {reason}', {'reason': p.rejectionReason ?? tr('please contact our team')}),
                    'SUSPENDED' => tr('Suspended: {reason}', {'reason': p.suspensionReason ?? tr('please contact our team')}),
                    _ => tr('Waiting for approval by our team. Complete your work details so they can approve you.'),
                  },
                  tone: p.approvalStatus == 'PENDING' ? Tone.warning : Tone.danger,
                  icon: Icons.verified_user_outlined,
                ),
              ],
              const SizedBox(height: TcSpace.xl),
              ProfileMenuSection(title: tr('Work'), children: [
                ProfileMenuTile(
                  key: const Key('profile-work'),
                  icon: Icons.engineering_outlined,
                  title: tr('Work details & skills'),
                  subtitle: p.skills.isEmpty ? tr('Choose what you can repair') : tr('{n} skills chosen', {'n': p.skills.length}),
                  onTap: () => context.push('/work-profile'),
                ),
                ProfileMenuTile(
                  key: const Key('profile-area'),
                  icon: Icons.location_on_outlined,
                  tint: TcColors.brand,
                  title: tr('Working area'),
                  subtitle: p.serviceArea == null ? tr('Not set. You get no job offers until it is.') : '${p.serviceArea!.label} · ${tr('within {km} km', {'km': p.serviceArea!.radiusKm.round()})}',
                  onTap: () => showLocationSheet(context),
                ),
              ]),
              const SizedBox(height: TcSpace.xl),
              ProfileMenuSection(title: tr('Preferences'), children: const [LanguageTile()]),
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
                ProfileMenuTile(key: const Key('profile-edit'), icon: Icons.edit_outlined, title: tr('Edit profile'), subtitle: tr('Name, workshop, experience'), onTap: () => context.push('/work-profile')),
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
      ),
    );
  }
}

/// Work details & skills: the mechanic's details, what they repair and how far they travel.
class WorkProfileScreen extends ConsumerWidget {
  const WorkProfileScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final profile = ref.watch(profileProvider);
    final categories = ref.watch(categoriesProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Work details & skills'))),
      body: AsyncView<MechanicProfile>(
        value: profile,
        onRetry: () => ref.invalidate(profileProvider),
        builder: (p) => AsyncView<List<Category>>(
          value: categories,
          onRetry: () => ref.invalidate(categoriesProvider),
          builder: (cats) => _ProfileForm(
            key: ValueKey(
              '${p.fullName}${p.skills.length}${p.serviceArea?.radiusKm}${p.serviceArea?.centerLat}${p.serviceArea?.centerLng}',
            ),
            profile: p,
            categories: cats,
          ),
        ),
      ),
    );
  }
}

class _ProfileForm extends ConsumerStatefulWidget {
  const _ProfileForm({
    super.key,
    required this.profile,
    required this.categories,
  });
  final MechanicProfile profile;
  final List<Category> categories;

  @override
  ConsumerState<_ProfileForm> createState() => _ProfileFormState();
}

class _ProfileFormState extends ConsumerState<_ProfileForm> {
  late final _name = TextEditingController(text: widget.profile.fullName);
  late final _workshop = TextEditingController(
    text: widget.profile.workshopName ?? '',
  );
  late final _years = TextEditingController(
    text: widget.profile.experienceYears?.toString() ?? '',
  );
  late final _district = TextEditingController(
    text: widget.profile.district ?? '',
  );
  late final _state = TextEditingController(text: widget.profile.state ?? '');
  late final _pincode = TextEditingController(
    text: widget.profile.pincode ?? '',
  );
  late final _areaLabel = TextEditingController(
    text: widget.profile.serviceArea?.label ?? '',
  );
  late final Set<String> _skills = {
    for (final s in widget.profile.skills) s.id,
  };
  late double _radius = (widget.profile.serviceArea?.radiusKm ?? 25).toDouble();
  LatLng? _center;
  String? _error;

  @override
  void dispose() {
    for (final c in [
      _name,
      _workshop,
      _years,
      _district,
      _state,
      _pincode,
      _areaLabel,
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _saveDetails() async {
    final api = ref.read(apiClientProvider);
    await api.patch(
      'mechanic/profile',
      body: {
        'fullName': _name.text.trim(),
        if (_workshop.text.trim().isNotEmpty)
          'workshopName': _workshop.text.trim(),
        if (int.tryParse(_years.text.trim()) != null)
          'experienceYears': int.parse(_years.text.trim()),
        if (_district.text.trim().isNotEmpty) 'district': _district.text.trim(),
        if (_state.text.trim().isNotEmpty) 'state': _state.text.trim(),
        if (_pincode.text.trim().isNotEmpty) 'pincode': _pincode.text.trim(),
      },
    );
    ref.read(sessionProvider.notifier).renamed(_name.text.trim());
  }

  Future<void> _saveAll() async {
    setState(() => _error = null);
    try {
      await _saveDetails();
      final api = ref.read(apiClientProvider);
      if (_skills.isNotEmpty) {
        await api.put(
          'mechanic/skills',
          body: {'categoryIds': _skills.toList()},
        );
      }
      final existing = widget.profile.serviceArea;
      final center =
          _center ??
          (existing == null
              ? null
              : (lat: existing.centerLat, lng: existing.centerLng));
      if (center != null) {
        await api.put(
          'mechanic/service-area',
          body: {
            'label': _areaLabel.text.trim().length >= 2
                ? _areaLabel.text.trim()
                : tr('My service area'),
            'centerLat': center.lat,
            'centerLng': center.lng,
            'radiusKm': _radius.round(),
          },
        );
      }
      ref.invalidate(profileProvider);
      ref.invalidate(accountProvider);
      await ref.read(locationProvider.notifier).refreshWorkingArea();
      if (mounted) showSnack(context, tr('Profile saved.'));
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final p = widget.profile;
    final hasCenter = _center != null || p.serviceArea != null;
    return ListView(
      padding: const EdgeInsets.all(TcSpace.lg),
      children: [
        EntranceFade(
          child: ProfileHeader(
            name: p.fullName.isEmpty ? tr('Mechanic') : p.fullName,
            subtitle: [
              if (p.experienceYears != null) '${p.experienceYears} years experience',
              '${p.jobsCompleted} jobs done',
            ].join(' · '),
          ),
        ),
        const SizedBox(height: TcSpace.lg),
        if (p.approvalStatus != 'APPROVED')
          Banner2(
            switch (p.approvalStatus) {
              'REJECTED' =>
                'Not approved: ${p.rejectionReason ?? 'please contact our team'}',
              'SUSPENDED' =>
                'Suspended: ${p.suspensionReason ?? 'please contact our team'}',
              _ => tr('Waiting for approval by our team. Complete everything below so they can approve you.'),
            },
            tone: p.approvalStatus == 'PENDING' ? Tone.warning : Tone.danger,
            icon: Icons.verified_user_outlined,
          ),
        if (p.approvalStatus != 'APPROVED') const SizedBox(height: TcSpace.lg),
        SectionCard(
          child: Row(
            children: [
              const CircleAvatar(
                radius: 26,
                backgroundColor: TcColors.primarySubtle,
                child: Icon(Icons.engineering, color: TcColors.onPrimarySubtle),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(phoneForDisplay(p.phone), style: t.titleMedium),
                    Text(
                      p.ratingCount == 0
                          ? tr('{jobsCompleted} jobs done · no ratings yet', {'jobsCompleted': p.jobsCompleted})
                          : tr('{jobsCompleted} jobs done · rated {ratingAvg} ({ratingCount})', {'jobsCompleted': p.jobsCompleted, 'ratingAvg': p.ratingAvg, 'ratingCount': p.ratingCount}),
                      style: t.bodySmall,
                    ),
                  ],
                ),
              ),
              if (p.approved) StatusChip(tr('Approved'), tone: Tone.success),
            ],
          ),
        ),
        const SizedBox(height: TcSpace.xl),
        Text(tr('About you'), style: t.titleMedium),
        const SizedBox(height: TcSpace.md),
        TextField(
          controller: _name,
          textCapitalization: TextCapitalization.words,
          decoration: InputDecoration(labelText: tr('Full name')),
        ),
        const SizedBox(height: TcSpace.md),
        TextField(
          controller: _workshop,
          textCapitalization: TextCapitalization.words,
          decoration: InputDecoration(
            labelText: tr('Workshop name (optional)'),
          ),
        ),
        const SizedBox(height: TcSpace.md),
        TextField(
          controller: _years,
          keyboardType: TextInputType.number,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          maxLength: 2,
          decoration: InputDecoration(
            labelText: tr('Years of experience'),
            counterText: '',
          ),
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
          decoration: InputDecoration(
            labelText: tr('Pincode'),
            counterText: '',
          ),
        ),
        const SizedBox(height: TcSpace.xl),
        Text(tr('What you can repair'), style: t.titleMedium),
        const SizedBox(height: 4),
        Text(
          tr('You only get offers for the work you choose here.'),
          style: t.bodySmall,
        ),
        const SizedBox(height: TcSpace.md),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final c in widget.categories)
              FilterChip(
                label: Text(c.name, style: const TextStyle(fontSize: 15)),
                selected: _skills.contains(c.id),
                onSelected: (v) => setState(
                  () => v ? _skills.add(c.id) : _skills.remove(c.id),
                ),
                materialTapTargetSize: MaterialTapTargetSize.padded,
              ),
          ],
        ),
        const SizedBox(height: TcSpace.xl),
        Text(tr('Where you work'), style: t.titleMedium),
        const SizedBox(height: 4),
        Text(
          tr('You get offers for jobs within this distance of your location.'),
          style: t.bodySmall,
        ),
        const SizedBox(height: TcSpace.md),
        TextField(
          controller: _areaLabel,
          textCapitalization: TextCapitalization.words,
          decoration: InputDecoration(
            labelText: tr('Name of your area'),
            hintText: tr('Around Sikar'),
          ),
        ),
        const SizedBox(height: TcSpace.md),
        OutlinedButton.icon(
          key: const Key('use-location'),
          onPressed: () async {
            try {
              final c = await ref.read(locationFinderProvider)();
              if (mounted) setState(() => _center = c);
            } catch (e) {
              if (context.mounted) {
                showSnack(context, errorText(e), error: true);
              }
            }
          },
          icon: Icon(hasCenter ? Icons.check_circle : Icons.my_location),
          label: Text(
            _center != null
                ? tr('New location ready to save')
                : p.serviceArea != null
                ? tr('Location saved. Update it')
                : tr('Use my current location'),
          ),
        ),
        TextButton.icon(
          key: const Key('area-pick-map'),
          onPressed: () => showLocationSheet(context),
          icon: const Icon(Icons.map_outlined),
          label: Text(tr('Choose on the map or from saved places')),
        ),
        const SizedBox(height: TcSpace.md),
        Text(tr('Work within {1} km', {'1': _radius.round()}), style: t.bodyLarge),
        Slider(
          value: _radius,
          min: 5,
          max: 100,
          divisions: 19,
          label: tr('{1} km', {'1': _radius.round()}),
          onChanged: (v) => setState(() => _radius = v),
        ),
        if (_error != null) ...[
          const SizedBox(height: TcSpace.sm),
          Text(
            _error!,
            key: const Key('profile-error'),
            style: const TextStyle(color: TcColors.danger, fontSize: 15),
          ),
        ],
        const SizedBox(height: TcSpace.lg),
        BusyButton(key: const Key('save-profile'), label: tr('Save profile'), onPressed: _saveAll),
        const SizedBox(height: TcSpace.xl),
      ],
    );
  }
}
