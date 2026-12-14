import '../i18n/i18n.dart';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';

import '../api/api_exception.dart';
import '../auth/session.dart';
import '../models/models.dart';
import '../tokens/tractorcare_tokens.dart';
import 'widgets.dart';

/// A picture chosen on the phone, ready to send as the raw body of an upload.
class PickedPhoto {
  const PickedPhoto({required this.bytes, required this.name, required this.contentType});
  final Uint8List bytes;
  final String name;
  final String contentType;
}

String _contentTypeOf(String name, String? mime) {
  final m = mime?.toLowerCase();
  if (m == 'image/png' || m == 'image/webp' || m == 'image/jpeg') return m!;
  final n = name.toLowerCase();
  if (n.endsWith('.png')) return 'image/png';
  if (n.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

/// Asks "camera or gallery?", then returns the picture, or null when the person backs out. Pictures are scaled down
/// so a farm-signal upload stays small; the server accepts up to 6 MB.
Future<PickedPhoto?> pickPhoto(BuildContext context) async {
  final source = await showModalBottomSheet<ImageSource>(
    context: context,
    useRootNavigator: true,
    showDragHandle: true,
    builder: (c) => SafeArea(
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        ListTile(key: const Key('photo-camera'), leading: const Icon(Icons.photo_camera_outlined), title: Text(tr('Take a photo')), onTap: () => Navigator.pop(c, ImageSource.camera)),
        ListTile(key: const Key('photo-gallery'), leading: const Icon(Icons.photo_library_outlined), title: Text(tr('Choose from gallery')), onTap: () => Navigator.pop(c, ImageSource.gallery)),
      ]),
    ),
  );
  if (source == null) return null;
  try {
    final file = await ImagePicker().pickImage(source: source, maxWidth: 1600, maxHeight: 1600, imageQuality: 85);
    if (file == null) return null;
    final bytes = await file.readAsBytes();
    if (bytes.lengthInBytes > 6 * 1024 * 1024) {
      throw ApiException(code: 'PHOTO_TOO_BIG', message: tr('That picture is too large. Choose a smaller one.'));
    }
    return PickedPhoto(bytes: bytes, name: file.name, contentType: _contentTypeOf(file.name, file.mimeType));
  } on ApiException {
    rethrow;
  } catch (_) {
    throw ApiException(code: 'PHOTO', message: tr('Could not open the camera or gallery. Check the app has permission in your phone settings.'));
  }
}

/// One downloaded picture, kept while a screen shows it. Pictures sit behind sign-in, so they are fetched with the
/// access token rather than handed to an image widget as a bare link.
final photoBytesProvider = FutureProvider.autoDispose.family<Uint8List, String>((ref, path) async {
  final bytes = await ref.watch(apiClientProvider).getBytes(path.startsWith('/') ? path.substring(1) : path);
  if (bytes.isEmpty) throw ApiException(code: 'EMPTY_PHOTO', message: tr('No picture.'));
  return bytes;
});

/// A picture from the server, or a plain placeholder while it loads, when there is none, or when it cannot be shown.
class NetworkPhoto extends ConsumerWidget {
  const NetworkPhoto({super.key, required this.path, this.height = 160, this.width = double.infinity, this.fit = BoxFit.cover, this.icon = Icons.agriculture_outlined, this.radius = TcRadius.md});
  final String? path;
  final double height;
  final double width;
  final BoxFit fit;
  final IconData icon;
  final double radius;

  Widget _placeholder({Widget? child}) => Container(
        height: height,
        width: width,
        alignment: Alignment.center,
        decoration: BoxDecoration(color: TcColors.primarySubtle, borderRadius: BorderRadius.circular(radius)),
        child: child ?? Icon(icon, size: height.clamp(24, 64) * 0.6, color: TcColors.onPrimarySubtle),
      );

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = path;
    if (p == null) return _placeholder();
    return ref.watch(photoBytesProvider(p)).when(
          loading: () => _placeholder(child: const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2))),
          error: (_, _) => _placeholder(),
          data: (bytes) => ClipRRect(borderRadius: BorderRadius.circular(radius), child: Image.memory(bytes, height: height, width: width, fit: fit, gaplessPlayback: true, errorBuilder: (_, _, _) => _placeholder())),
        );
  }
}

/// Opens a picture full screen so the details can be pinched and read.
Future<void> showPhoto(BuildContext context, String path, {String title = 'Photo'}) {
  return Navigator.of(context, rootNavigator: true).push(MaterialPageRoute<void>(
    fullscreenDialog: true,
    builder: (c) => Scaffold(
      appBar: AppBar(title: Text(title)),
      backgroundColor: Colors.black,
      body: Consumer(builder: (c, ref, _) {
        return ref.watch(photoBytesProvider(path)).when(
              loading: () => const Center(child: CircularProgressIndicator()),
              error: (_, _) => Center(child: Text(tr('The picture could not be loaded.'), style: TextStyle(color: Colors.white))),
              data: (bytes) => InteractiveViewer(maxScale: 5, child: Center(child: Image.memory(bytes))),
            );
      }),
    ),
  ));
}

/// How a screen asks for a picture. A provider so a widget test can hand back a fixed picture instead of opening a camera.
final photoPickerProvider = Provider<Future<PickedPhoto?> Function(BuildContext)>((ref) => pickPhoto);

/// What each picture purpose is called on screen, in the order they are shown.
const photoPurposeOrder = ['REQUEST', 'BEFORE', 'INSPECTION', 'PROGRESS', 'AFTER'];
const _purposeTitle = {
  'REQUEST': 'Photos of the problem',
  'BEFORE': 'Before the work',
  'INSPECTION': 'Inspection',
  'PROGRESS': 'During the work',
  'AFTER': 'After the work',
};
const _purposeAdd = {
  'REQUEST': 'Add a photo',
  'BEFORE': 'Add a "before" photo',
  'INSPECTION': 'Add an inspection photo',
  'PROGRESS': 'Add a progress photo',
  'AFTER': 'Add an "after" photo',
};
String photoPurposeTitle(String purpose) => tr(_purposeTitle[purpose] ?? tr('Photos'));
String photoPurposeAddLabel(String purpose) => tr(_purposeAdd[purpose] ?? tr('Add a photo'));

/// Picks a picture and sends it to [path] (a booking's photos endpoint). Returns true when one was sent. A person backing
/// out is not an error; a failure is shown to them and returns false.
Future<bool> addBookingPhoto(BuildContext context, WidgetRef ref, {required String path, String? purpose, String? caption}) async {
  final PickedPhoto? photo;
  try {
    photo = await ref.read(photoPickerProvider)(context);
  } catch (e) {
    if (context.mounted) showSnack(context, errorText(e), error: true);
    return false;
  }
  if (photo == null || !context.mounted) return false;
  final picked = photo;
  final text = caption?.trim() ?? '';
  final query = <String, dynamic>{'purpose': ?purpose, if (text.isNotEmpty) 'caption': text};
  return runAction(
    context,
    () => ref.read(apiClientProvider).postBytes(path, picked.bytes, contentType: picked.contentType, fileName: picked.name, query: query),
    success: tr('Photo added.'),
  );
}

/// The pictures on a booking, grouped by what they are for, with a button for each kind the viewer may add right now.
/// Shown the same way in the customer app and the mechanic app; [addPurposes] comes from the server.
class BookingPhotosCard extends ConsumerWidget {
  const BookingPhotosCard({super.key, required this.photos, this.addPurposes = const [], this.onAdd, this.requestTitle});
  final List<BookingPhoto> photos;

  /// The purposes this person may add right now. Empty: view only.
  final List<String> addPurposes;
  final Future<void> Function(String purpose)? onAdd;

  /// Overrides the heading of the customer's own pictures (the mechanic's screen says "Customer's photos").
  final String? requestTitle;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (photos.isEmpty && (addPurposes.isEmpty || onAdd == null)) return const SizedBox.shrink();
    final t = Theme.of(context).textTheme;
    return SectionCard(
      key: const Key('photos-card'),
      title: tr('Photos'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        for (final purpose in photoPurposeOrder)
          if (photos.any((p) => p.purpose == purpose)) ...[
            Padding(
              padding: const EdgeInsets.only(bottom: TcSpace.sm),
              child: Text(purpose == 'REQUEST' ? (requestTitle ?? photoPurposeTitle(purpose)) : photoPurposeTitle(purpose), style: t.bodyMedium?.copyWith(fontWeight: FontWeight.w700)),
            ),
            Wrap(spacing: TcSpace.sm, runSpacing: TcSpace.sm, children: [
              for (final p in photos.where((p) => p.purpose == purpose))
                Semantics(
                  button: true,
                  label: '${photoPurposeTitle(p.purpose)}${p.caption == null ? '' : ': ${p.caption}'}',
                  child: InkWell(
                    key: Key('photo-${p.id}'),
                    borderRadius: BorderRadius.circular(TcRadius.md),
                    onTap: () => showPhoto(context, p.url, title: photoPurposeTitle(p.purpose)),
                    child: SizedBox(
                      width: 96,
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        NetworkPhoto(path: p.url, height: 96, width: 96, radius: TcRadius.md),
                        if (p.caption != null) Padding(padding: const EdgeInsets.only(top: 2), child: Text(p.caption!, style: t.bodySmall, maxLines: 2, overflow: TextOverflow.ellipsis)),
                      ]),
                    ),
                  ),
                ),
            ]),
            const SizedBox(height: TcSpace.lg),
          ],
        if (photos.isEmpty) Text(tr('No pictures yet.'), style: t.bodySmall),
        if (onAdd != null)
          Wrap(spacing: TcSpace.sm, runSpacing: TcSpace.sm, children: [
            for (final purpose in addPurposes)
              OutlinedButton.icon(
                key: Key('add-photo-$purpose'),
                onPressed: () => onAdd!(purpose),
                icon: const Icon(Icons.add_a_photo_outlined),
                label: Text(photoPurposeAddLabel(purpose)),
              ),
          ]),
      ]),
    );
  }
}
