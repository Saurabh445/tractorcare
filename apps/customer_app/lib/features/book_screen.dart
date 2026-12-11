import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

import '../data/models.dart';
import '../data/providers.dart';
import '../data/request_kinds.dart';
import 'tractors_screen.dart';

/// One page for any kind of request: which tractor, what is needed, when, and where. Servicing and repair can pick from
/// the priced list or just describe the problem; spare parts, lubricants and other are described in words. The team
/// then assigns a mechanic by hand, so nothing here promises a particular mechanic or time.
class BookScreen extends ConsumerStatefulWidget {
  const BookScreen({super.key, this.tractorId, this.kind = 'SERVICING', this.note});
  final String? tractorId;
  final String kind;

  /// Words to start the request with (a recommendation's "Book service" button says what it was about).
  final String? note;

  @override
  ConsumerState<BookScreen> createState() => _BookScreenState();
}

class _BookScreenState extends ConsumerState<BookScreen> {
  String? _tractorId;
  final Set<String> _serviceIds = {};
  DateTime _date = DateTime.now().add(const Duration(days: 1));
  String? _slotId;
  final _address = TextEditingController();
  late final _notes = TextEditingController(text: widget.note ?? '');
  LatLng? _position;
  bool _locating = false;
  bool _uploading = false;
  bool _submitting = false;
  String? _error;

  /// Pictures of the problem, chosen before sending. They are uploaded right after the request is created.
  final List<PickedPhoto> _problemPhotos = [];
  static const _maxProblemPhotos = 6;

  RequestKindInfo get _kind => requestKindOf(widget.kind);

  @override
  void dispose() {
    _address.dispose();
    _notes.dispose();
    super.dispose();
  }

  void _pickTractor(Tractor t) {
    setState(() {
      _tractorId = t.id;
      _serviceIds.clear();
      _position = null;
      if (_address.text.isEmpty && t.locationLabel != null) {
        _address.text = t.locationLabel!;
      }
    });
  }

  Future<void> _addTractor() async {
    final id = await context.push<String>('/tractors/add');
    if (id == null || !mounted) return;
    ref.invalidate(tractorsProvider);
    final list = await ref.read(tractorsProvider.future);
    final added = list.where((x) => x.id == id).firstOrNull;
    if (added != null && mounted) _pickTractor(added);
  }

  Future<void> _addPhoto(Tractor t) async {
    try {
      final photo = await pickPhoto(context);
      if (photo == null) return;
      setState(() => _uploading = true);
      await ref
          .read(apiClientProvider)
          .putBytes(
            'customer/tractors/${t.id}/photo',
            photo.bytes,
            contentType: photo.contentType,
            fileName: photo.name,
          );
      ref.invalidate(tractorsProvider);
      if (mounted) showSnack(context, 'Photo added.');
    } catch (e) {
      if (mounted) showSnack(context, errorText(e), error: true);
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  Future<void> _addProblemPhoto() async {
    try {
      final photo = await ref.read(photoPickerProvider)(context);
      if (photo != null && mounted) setState(() => _problemPhotos.add(photo));
    } catch (e) {
      if (mounted) showSnack(context, errorText(e), error: true);
    }
  }

  Widget _problemPhotosSection() {
    final t = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'A photo of the problem helps the mechanic come prepared. This is optional.',
          style: t.bodySmall,
        ),
        const SizedBox(height: TcSpace.sm),
        Wrap(
          spacing: TcSpace.sm,
          runSpacing: TcSpace.sm,
          children: [
            for (var i = 0; i < _problemPhotos.length; i++)
              Stack(
                clipBehavior: Clip.none,
                children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(TcRadius.md),
                    child: Image.memory(
                      _problemPhotos[i].bytes,
                      width: 84,
                      height: 84,
                      fit: BoxFit.cover,
                      errorBuilder: (_, _, _) => Container(
                        width: 84,
                        height: 84,
                        color: TcColors.primarySubtle,
                        child: const Icon(Icons.image_outlined),
                      ),
                    ),
                  ),
                  Positioned(
                    top: -8,
                    right: -8,
                    child: IconButton.filled(
                      key: Key('problem-photo-remove-$i'),
                      tooltip: 'Remove this photo',
                      visualDensity: VisualDensity.compact,
                      style: IconButton.styleFrom(
                        backgroundColor: TcColors.secondary,
                        foregroundColor: TcColors.onSecondary,
                      ),
                      onPressed: () =>
                          setState(() => _problemPhotos.removeAt(i)),
                      icon: const Icon(Icons.close, size: 16),
                    ),
                  ),
                ],
              ),
          ],
        ),
        if (_problemPhotos.isNotEmpty) const SizedBox(height: TcSpace.sm),
        if (_problemPhotos.length < _maxProblemPhotos)
          OutlinedButton.icon(
            key: const Key('problem-photo-add'),
            onPressed: _addProblemPhoto,
            icon: const Icon(Icons.add_a_photo_outlined),
            label: Text(
              _problemPhotos.isEmpty
                  ? 'Add a photo of the problem'
                  : 'Add another photo of the problem',
            ),
          ),
      ],
    );
  }

  /// Sends the chosen pictures to the new booking. The request itself is already saved, so a failure here must not look
  /// like the request failed: it returns how many could not be sent.
  Future<int> _uploadProblemPhotos(String bookingId) async {
    var failed = 0;
    for (final p in _problemPhotos) {
      try {
        await ref
            .read(apiClientProvider)
            .postBytes(
              'bookings/$bookingId/photos',
              p.bytes,
              contentType: p.contentType,
              fileName: p.name,
            );
      } catch (_) {
        failed++;
      }
    }
    return failed;
  }

  Future<void> _useMyLocation() async {
    setState(() {
      _locating = true;
      _error = null;
    });
    try {
      final p = await currentLocation();
      if (!mounted) return;
      // No snackbar: it would sit on top of the submit button. The button below already says "saved".
      setState(() => _position = p);
    } catch (e) {
      if (mounted) showSnack(context, errorText(e), error: true);
    } finally {
      if (mounted) setState(() => _locating = false);
    }
  }

  Future<void> _submit() async {
    final notes = _notes.text.trim();
    if (_tractorId == null) {
      return setState(() => _error = 'Choose your tractor.');
    }
    if (_serviceIds.isEmpty && notes.length < 5) {
      return setState(
        () => _error = _kind.canPickServices
            ? 'Choose a service, or describe what you need.'
            : 'Tell us what you need.',
      );
    }
    if (_slotId == null) return setState(() => _error = 'Choose a time.');
    if (_address.text.trim().length < 5) {
      return setState(
        () => _error = 'Enter the address where the tractor is, so the mechanic can find it.',
      );
    }
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final res = await ref
          .read(apiClientProvider)
          .post(
            'bookings',
            body: {
              'requestKind': _kind.value,
              'tractorId': _tractorId,
              if (_serviceIds.isNotEmpty) 'serviceIds': _serviceIds.toList(),
              if (notes.isNotEmpty) 'customerNotes': notes,
              'date': apiDate(_date),
              'timeSlotId': _slotId,
              'serviceAddress': _address.text.trim(),
              if (_position != null) ...{
                'serviceLat': _position!.lat,
                'serviceLng': _position!.lng,
              },
            },
          );
      ref.invalidate(bookingsProvider('active'));
      if (!mounted) return;
      final id = (res as Map)['id'] as String;
      final failed = _problemPhotos.isEmpty
          ? 0
          : await _uploadProblemPhotos(id);
      if (!mounted) return;
      showSnack(
        context,
        failed == 0
            ? 'Request sent. Our team will choose a mechanic and let you know.'
            : 'Request sent, but ${failed == 1 ? 'one photo' : '$failed photos'} could not be uploaded. You can add ${failed == 1 ? 'it' : 'them'} from the booking page.',
        error: failed > 0,
      );
      context.pushReplacement('/bookings/$id?new=1');
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Widget _tractorSection(List<Tractor> list, Tractor? selected) {
    final t = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('1. Which tractor?', style: t.titleMedium),
        const SizedBox(height: TcSpace.sm),
        for (final x in list)
          Padding(
            padding: const EdgeInsets.only(bottom: TcSpace.sm),
            child: TractorCard(
              key: Key('tractor-${x.id}'),
              tractor: x,
              selected: x.id == _tractorId,
              onTap: () => _pickTractor(x),
            ),
          ),
        OutlinedButton.icon(
          key: const Key('add-tractor-inline'),
          onPressed: _addTractor,
          icon: const Icon(Icons.add),
          label: Text(
            list.isEmpty ? 'Add my tractor' : 'Add a different tractor',
          ),
        ),
        if (selected != null && selected.photoUrl == null) ...[
          const SizedBox(height: TcSpace.sm),
          Banner2(
            'A photo of the tractor helps the mechanic see what they are coming to.',
            tone: Tone.warning,
            icon: Icons.add_a_photo_outlined,
          ),
          const SizedBox(height: TcSpace.sm),
          OutlinedButton.icon(
            key: const Key('add-photo-inline'),
            onPressed: _uploading ? null : () => _addPhoto(selected),
            icon: _uploading
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.photo_camera_outlined),
            label: const Text('Add a photo'),
          ),
        ],
      ],
    );
  }

  Widget _servicesSection(String tractorId) {
    final t = Theme.of(context).textTheme;
    final services = ref.watch(servicesProvider(tractorId));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('Pick from the list (optional)', style: t.titleSmall),
        const SizedBox(height: 4),
        Text(
          'Choosing services shows you the price now. Or skip this and describe the job below.',
          style: t.bodySmall,
        ),
        const SizedBox(height: TcSpace.sm),
        AsyncView<List<ServiceOption>>(
          value: services,
          onRetry: () => ref.invalidate(servicesProvider(tractorId)),
          builder: (items) => items.isEmpty
              ? const Banner2(
                  'No priced services are available yet. Describe what you need below.',
                  tone: Tone.neutral,
                )
              : Column(
                  children: [
                    for (final s in items)
                      Padding(
                        padding: const EdgeInsets.only(bottom: TcSpace.sm),
                        child: Card(
                          color: _serviceIds.contains(s.id)
                              ? TcColors.primarySubtle
                              : null,
                          child: CheckboxListTile(
                            key: Key('service-${s.name}'),
                            value: _serviceIds.contains(s.id),
                            onChanged: s.bookable
                                ? (v) => setState(
                                    () => v == true
                                        ? _serviceIds.add(s.id)
                                        : _serviceIds.remove(s.id),
                                  )
                                : null,
                            controlAffinity: ListTileControlAffinity.leading,
                            contentPadding: const EdgeInsets.symmetric(
                              horizontal: 12,
                              vertical: 4,
                            ),
                            title: Text(
                              s.name,
                              style: t.bodyLarge?.copyWith(
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                            subtitle: Text(
                              !s.applicable
                                  ? 'Not available for this tractor'
                                  : s.requiresQuotation
                                  ? 'Needs a quote: describe the job below instead'
                                  : s.price == null
                                  ? 'Price not set yet: describe the job below instead'
                                  : '${s.category}${s.price!.taxRatePercent != null && s.price!.taxRatePercent != '0' ? ' · includes ${s.price!.taxRatePercent}% tax' : ''}',
                              style: t.bodySmall,
                            ),
                            secondary: s.price == null
                                ? null
                                : Text(
                                    rupees(s.price!.total),
                                    style: t.titleMedium,
                                  ),
                          ),
                        ),
                      ),
                  ],
                ),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final tractors = ref.watch(tractorsProvider);
    final slots = ref.watch(timeSlotsProvider);
    final t = Theme.of(context).textTheme;
    final kind = _kind;

    return Scaffold(
      appBar: AppBar(title: Text(kind.title)),
      body: AsyncView<List<Tractor>>(
        value: tractors,
        onRetry: () => ref.invalidate(tractorsProvider),
        builder: (list) {
          if (_tractorId == null && list.isNotEmpty) {
            final initial = list.firstWhere(
              (x) => x.id == widget.tractorId,
              orElse: () => list.first,
            );
            WidgetsBinding.instance.addPostFrameCallback(
              (_) =>
                  mounted && _tractorId == null ? _pickTractor(initial) : null,
            );
          }
          final selected = list.where((x) => x.id == _tractorId).firstOrNull;
          final services = kind.canPickServices && _tractorId != null
              ? ref.watch(servicesProvider(_tractorId!))
              : null;
          final chosen =
              services?.value
                  ?.where((s) => _serviceIds.contains(s.id))
                  .toList() ??
              const <ServiceOption>[];
          final total = addMoney(chosen.map((s) => s.price?.total ?? '0'));

          return ListView(
            padding: const EdgeInsets.all(TcSpace.lg),
            children: [
              Text(kind.subtitle, style: t.bodyMedium),
              const SizedBox(height: TcSpace.lg),
              _tractorSection(list, selected),
              if (_tractorId != null) ...[
                const SizedBox(height: TcSpace.xl),
                Text('2. What do you need?', style: t.titleMedium),
                const SizedBox(height: TcSpace.sm),
                if (kind.canPickServices) ...[
                  _servicesSection(_tractorId!),
                  const SizedBox(height: TcSpace.lg),
                ],
                TextField(
                  key: const Key('request-notes'),
                  controller: _notes,
                  minLines: 3,
                  maxLines: 5,
                  maxLength: 1000,
                  textCapitalization: TextCapitalization.sentences,
                  decoration: InputDecoration(
                    labelText: kind.describeLabel,
                    hintText: kind.describeHint,
                    alignLabelWithHint: true,
                  ),
                ),
                const SizedBox(height: TcSpace.lg),
                Text('Photos of the problem', style: t.titleSmall),
                const SizedBox(height: TcSpace.sm),
                _problemPhotosSection(),
                const SizedBox(height: TcSpace.xl),
                Text('3. When should the mechanic come?', style: t.titleMedium),
                const SizedBox(height: TcSpace.sm),
                OutlinedButton.icon(
                  key: const Key('pick-date'),
                  icon: const Icon(Icons.calendar_today_outlined),
                  label: Align(
                    alignment: Alignment.centerLeft,
                    child: Text(dayText(_date)),
                  ),
                  onPressed: () async {
                    final today = DateTime.now();
                    final d = await showDatePicker(
                      context: context,
                      initialDate: _date,
                      firstDate: today,
                      lastDate: today.add(const Duration(days: 60)),
                    );
                    if (d != null) setState(() => _date = d);
                  },
                ),
                const SizedBox(height: TcSpace.md),
                slots.when(
                  loading: () => const LoadingView(),
                  error: (e, _) => ErrorView(
                    error: e,
                    onRetry: () => ref.invalidate(timeSlotsProvider),
                  ),
                  data: (items) => Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      for (final s in items)
                        ChoiceChip(
                          key: Key('slot-${s.label}'),
                          label: Text(
                            s.label,
                            style: const TextStyle(fontSize: 15),
                          ),
                          selected: _slotId == s.id,
                          onSelected: (_) => setState(() => _slotId = s.id),
                          materialTapTargetSize: MaterialTapTargetSize.padded,
                        ),
                    ],
                  ),
                ),
                const SizedBox(height: TcSpace.xl),
                Text('4. Where is the tractor?', style: t.titleMedium),
                const SizedBox(height: TcSpace.sm),
                TextField(
                  key: const Key('address-field'),
                  controller: _address,
                  minLines: 2,
                  maxLines: 3,
                  textCapitalization: TextCapitalization.sentences,
                  decoration: const InputDecoration(
                    labelText: 'Address or landmark',
                    hintText: 'Near the water tank, Ward 4',
                  ),
                ),
                const SizedBox(height: TcSpace.sm),
                OutlinedButton.icon(
                  onPressed: _locating ? null : _useMyLocation,
                  icon: _locating
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : Icon(
                          _position != null
                              ? Icons.check_circle
                              : Icons.my_location,
                        ),
                  label: Text(
                    _position != null
                        ? 'Current location saved'
                        : 'Use my current location',
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  _position != null
                      ? 'The mechanic will see where you are.'
                      : selected?.hasLocation == true
                      ? 'If you do not tap this, we use the location saved with your tractor.'
                      : 'Tap this so the mechanic can find you on a map.',
                  style: t.bodySmall,
                ),
                const SizedBox(height: TcSpace.xl),
                if (chosen.isNotEmpty)
                  SectionCard(
                    title: 'Your price',
                    child: Column(
                      children: [
                        for (final s in chosen)
                          Padding(
                            padding: const EdgeInsets.symmetric(vertical: 3),
                            child: Row(
                              children: [
                                Expanded(child: Text(s.name)),
                                Text(rupees(s.price!.total)),
                              ],
                            ),
                          ),
                        const Divider(height: 20),
                        Row(
                          children: [
                            Expanded(
                              child: Text('Total', style: t.titleMedium),
                            ),
                            Text(
                              rupees(total),
                              key: const Key('book-total'),
                              style: t.titleMedium,
                            ),
                          ],
                        ),
                        const SizedBox(height: 6),
                        Text(
                          'This price is locked when you book. Extra parts are only added if you approve them.',
                          style: t.bodySmall,
                        ),
                      ],
                    ),
                  )
                else
                  const Banner2(
                    'No price is shown for this request. The mechanic or our team will confirm the details with you.',
                    tone: Tone.neutral,
                    icon: Icons.info_outline,
                  ),
              ],
              if (_error != null) ...[
                const SizedBox(height: TcSpace.md),
                Text(
                  _error!,
                  key: const Key('book-error'),
                  style: const TextStyle(color: TcColors.danger, fontSize: 15),
                ),
              ],
              const SizedBox(height: TcSpace.lg),
              FilledButton(
                key: const Key('place-booking'),
                style: brandButtonStyle,
                onPressed: _submitting || _tractorId == null ? null : _submit,
                child: _submitting
                    ? const SizedBox(
                        width: 22,
                        height: 22,
                        child: CircularProgressIndicator(
                          strokeWidth: 2.5,
                          color: Colors.white,
                        ),
                      )
                    : const Text('Send request'),
              ),
              const SizedBox(height: TcSpace.xl),
            ],
          );
        },
      ),
    );
  }
}
