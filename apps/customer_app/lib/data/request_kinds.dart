import 'package:material_ui/material_ui.dart';
import 'package:tractor_core/tractor_core.dart';

/// What the customer needs, in the order of the first screen. The [value] is what the server stores.
class RequestKindInfo {
  const RequestKindInfo({
    required this.value,
    required this.title,
    required this.subtitle,
    required this.icon,
    required this.image,
    required this.shortTitle,
    required this.canPickServices,
    required this.describeLabel,
    required this.describeHint,
  });
  final String value;
  final String title;
  final String subtitle;
  final IconData icon;

  /// The photograph on the home screen's service card (a different one for each kind).
  final TcImage image;

  /// Two words at most, for small tiles.
  final String shortTitle;

  /// Only servicing and repair have a priced list to choose from; the rest are described in words.
  final bool canPickServices;
  final String describeLabel;
  final String describeHint;
}

const requestKinds = <RequestKindInfo>[
  RequestKindInfo(
    value: 'SERVICING',
    image: TcImage.servicing,
    shortTitle: 'Servicing',
    title: 'Servicing',
    subtitle: 'Regular service, oil change, checkup',
    icon: Icons.build_circle_outlined,
    canPickServices: true,
    describeLabel: 'Anything else the mechanic should know? (optional)',
    describeHint: 'Last serviced 250 hours ago',
  ),
  RequestKindInfo(
    value: 'REPAIR',
    image: TcImage.repair,
    shortTitle: 'Repair',
    title: 'Repair',
    subtitle: 'Something is broken or not working',
    icon: Icons.handyman_outlined,
    canPickServices: true,
    describeLabel: 'What is wrong with the tractor?',
    describeHint: 'Engine heats up and loses power after an hour',
  ),
  RequestKindInfo(
    value: 'SPARE_PARTS',
    image: TcImage.parts,
    shortTitle: 'Spare parts',
    title: 'Buy spare parts',
    subtitle: 'Filters, belts, clutch plate and more',
    icon: Icons.settings_outlined,
    canPickServices: false,
    describeLabel: 'Which parts do you need?',
    describeHint: 'Air filter and fuel filter, one each',
  ),
  RequestKindInfo(
    value: 'LUBRICANTS',
    image: TcImage.oil,
    shortTitle: 'Engine oil',
    title: 'Engine oil and lubricants',
    subtitle: 'Engine oil, gear oil, grease, coolant',
    icon: Icons.oil_barrel_outlined,
    canPickServices: false,
    describeLabel: 'What do you need, and how much?',
    describeHint: '15W-40 engine oil, 10 litres',
  ),
  RequestKindInfo(
    value: 'OTHER',
    image: TcImage.other,
    shortTitle: 'Other work',
    title: 'Something else',
    subtitle: 'Tell us what you need',
    icon: Icons.help_outline,
    canPickServices: false,
    describeLabel: 'What do you need?',
    describeHint: 'Describe it in your own words',
  ),
];

RequestKindInfo requestKindOf(String? value) => requestKinds.firstWhere(
  (k) => k.value == value,
  orElse: () => requestKinds.first,
);
