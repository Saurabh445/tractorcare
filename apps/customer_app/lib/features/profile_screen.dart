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
    return Scaffold(
      appBar: AppBar(title: const Text('Profile')),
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
  late final _village = TextEditingController(
    text: widget.profile.villageTown ?? '',
  );
  late final _district = TextEditingController(
    text: widget.profile.district ?? '',
  );
  late final _state = TextEditingController(text: widget.profile.state ?? '');
  late final _pincode = TextEditingController(
    text: widget.profile.pincode ?? '',
  );
  LatLng? _position;
  String? _error;
  bool _saved = false;

  @override
  void dispose() {
    for (final c in [_name, _village, _district, _state, _pincode]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    setState(() {
      _error = null;
      _saved = false;
    });
    try {
      await ref
          .read(apiClientProvider)
          .patch(
            'customer/profile',
            body: {
              'fullName': _name.text.trim(),
              if (_village.text.trim().isNotEmpty)
                'villageTown': _village.text.trim(),
              if (_district.text.trim().isNotEmpty)
                'district': _district.text.trim(),
              if (_state.text.trim().isNotEmpty) 'state': _state.text.trim(),
              if (_pincode.text.trim().isNotEmpty)
                'pincode': _pincode.text.trim(),
              if (_position != null) ...{
                'lat': _position!.lat,
                'lng': _position!.lng,
              },
            },
          );
      ref.read(sessionProvider.notifier).renamed(_name.text.trim());
      ref.invalidate(profileProvider);
      if (mounted) setState(() => _saved = true);
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: const EdgeInsets.all(TcSpace.lg),
      children: [
        EntranceFade(
          child: ProfileHeader(
            name: widget.profile.fullName,
            subtitle: phoneForDisplay(widget.profile.phone),
          ),
        ),
        const SizedBox(height: TcSpace.lg),
        TextField(
          controller: _name,
          textCapitalization: TextCapitalization.words,
          decoration: const InputDecoration(labelText: 'Full name'),
        ),
        const SizedBox(height: TcSpace.md),
        TextField(
          controller: _village,
          textCapitalization: TextCapitalization.words,
          decoration: const InputDecoration(labelText: 'Village or town'),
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
        const SizedBox(height: TcSpace.md),
        OutlinedButton.icon(
          onPressed: () async {
            try {
              final p = await currentLocation();
              if (mounted) setState(() => _position = p);
            } catch (e) {
              if (context.mounted) {
                showSnack(context, errorText(e), error: true);
              }
            }
          },
          icon: Icon(
            _position != null || widget.profile.lat != null
                ? Icons.check_circle
                : Icons.my_location,
          ),
          label: Text(
            _position != null
                ? 'New location ready to save'
                : widget.profile.lat != null
                ? 'Location saved. Update it'
                : 'Save my current location',
          ),
        ),
        if (_error != null) ...[
          const SizedBox(height: TcSpace.md),
          Text(
            _error!,
            style: const TextStyle(color: TcColors.danger, fontSize: 15),
          ),
        ],
        if (_saved) ...[
          const SizedBox(height: TcSpace.md),
          const Banner2(
            'Saved.',
            tone: Tone.success,
            icon: Icons.check_circle_outline,
          ),
        ],
        const SizedBox(height: TcSpace.lg),
        BusyButton(label: 'Save changes', onPressed: _save),
        const SizedBox(height: TcSpace.xl),
        Card(
          child: ListTile(
            key: const Key('profile-notification-settings'),
            leading: const Icon(Icons.notifications_active_outlined),
            title: const Text('Notifications'),
            subtitle: const Text('Reminders, offers and news you receive'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => context.push('/notification-settings'),
          ),
        ),
        const SizedBox(height: TcSpace.md),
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
              message: 'You will need your mobile number and a new code to sign in again.',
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
