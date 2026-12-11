import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/models.dart';
import '../data/providers.dart';

class ProfileScreen extends ConsumerWidget {
  const ProfileScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final profile = ref.watch(profileProvider);
    final categories = ref.watch(categoriesProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('My profile')),
      body: AsyncView<MechanicProfile>(
        value: profile,
        onRetry: () => ref.invalidate(profileProvider),
        builder: (p) => AsyncView<List<Category>>(
          value: categories,
          onRetry: () => ref.invalidate(categoriesProvider),
          builder: (cats) => _ProfileForm(
            key: ValueKey(
              '${p.fullName}${p.skills.length}${p.serviceArea?.radiusKm}',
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
                : 'My service area',
            'centerLat': center.lat,
            'centerLng': center.lng,
            'radiusKm': _radius.round(),
          },
        );
      }
      ref.invalidate(profileProvider);
      if (mounted) showSnack(context, 'Profile saved.');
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
            name: p.fullName.isEmpty ? 'Mechanic' : p.fullName,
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
              _ => 'Waiting for approval by our team. Complete everything below so they can approve you.',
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
                          ? '${p.jobsCompleted} jobs done · no ratings yet'
                          : '${p.jobsCompleted} jobs done · rated ${p.ratingAvg} (${p.ratingCount})',
                      style: t.bodySmall,
                    ),
                  ],
                ),
              ),
              if (p.approved) const StatusChip('Approved', tone: Tone.success),
            ],
          ),
        ),
        const SizedBox(height: TcSpace.xl),
        Text('About you', style: t.titleMedium),
        const SizedBox(height: TcSpace.md),
        TextField(
          controller: _name,
          textCapitalization: TextCapitalization.words,
          decoration: const InputDecoration(labelText: 'Full name'),
        ),
        const SizedBox(height: TcSpace.md),
        TextField(
          controller: _workshop,
          textCapitalization: TextCapitalization.words,
          decoration: const InputDecoration(
            labelText: 'Workshop name (optional)',
          ),
        ),
        const SizedBox(height: TcSpace.md),
        TextField(
          controller: _years,
          keyboardType: TextInputType.number,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          maxLength: 2,
          decoration: const InputDecoration(
            labelText: 'Years of experience',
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
                decoration: const InputDecoration(labelText: 'District'),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: TextField(
                controller: _state,
                textCapitalization: TextCapitalization.words,
                decoration: const InputDecoration(labelText: 'State'),
              ),
            ),
          ],
        ),
        const SizedBox(height: TcSpace.md),
        TextField(
          controller: _pincode,
          keyboardType: TextInputType.number,
          maxLength: 6,
          decoration: const InputDecoration(
            labelText: 'Pincode',
            counterText: '',
          ),
        ),
        const SizedBox(height: TcSpace.xl),
        Text('What you can repair', style: t.titleMedium),
        const SizedBox(height: 4),
        Text(
          'You only get offers for the work you choose here.',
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
        Text('Where you work', style: t.titleMedium),
        const SizedBox(height: 4),
        Text(
          'You get offers for jobs within this distance of your location.',
          style: t.bodySmall,
        ),
        const SizedBox(height: TcSpace.md),
        TextField(
          controller: _areaLabel,
          textCapitalization: TextCapitalization.words,
          decoration: const InputDecoration(
            labelText: 'Name of your area',
            hintText: 'Around Sikar',
          ),
        ),
        const SizedBox(height: TcSpace.md),
        OutlinedButton.icon(
          key: const Key('use-location'),
          onPressed: () async {
            try {
              final c = await currentLocation();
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
                ? 'New location ready to save'
                : p.serviceArea != null
                ? 'Location saved. Update it'
                : 'Use my current location',
          ),
        ),
        const SizedBox(height: TcSpace.md),
        Text('Work within ${_radius.round()} km', style: t.bodyLarge),
        Slider(
          value: _radius,
          min: 5,
          max: 100,
          divisions: 19,
          label: '${_radius.round()} km',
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
        BusyButton(label: 'Save profile', onPressed: _saveAll),
        const SizedBox(height: TcSpace.xl),
        ImageCreditsTile(onTap: () => context.push('/credits')),
        const SizedBox(height: TcSpace.lg),
        BusyButton(
          label: 'Sign out',
          outlined: true,
          icon: Icons.logout,
          onPressed: () async {
            final sure = await confirmDialog(
              context,
              title: 'Sign out?',
              message: 'You will stop receiving offers on this phone.',
              confirmLabel: 'Sign out',
            );
            if (sure) await ref.read(sessionProvider.notifier).signOut();
          },
        ),
        const SizedBox(height: TcSpace.xl),
      ],
    );
  }
}
