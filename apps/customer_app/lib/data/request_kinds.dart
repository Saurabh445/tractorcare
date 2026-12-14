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

/// A getter, not a list built once: the words follow the chosen language.
List<RequestKindInfo> get requestKinds => <RequestKindInfo>[
  RequestKindInfo(
    value: 'SERVICING',
    image: TcImage.servicing,
    shortTitle: tr('Servicing'),
    title: tr('Servicing'),
    subtitle: tr('Regular service, oil change, checkup'),
    icon: Icons.build_circle_outlined,
    canPickServices: true,
    describeLabel: tr('Anything else the mechanic should know? (optional)'),
    describeHint: tr('Last serviced 250 hours ago'),
  ),
  RequestKindInfo(
    value: 'REPAIR',
    image: TcImage.repair,
    shortTitle: tr('Repair'),
    title: tr('Repair'),
    subtitle: tr('Something is broken or not working'),
    icon: Icons.handyman_outlined,
    canPickServices: true,
    describeLabel: tr('What is wrong with the tractor?'),
    describeHint: tr('Engine heats up and loses power after an hour'),
  ),
  RequestKindInfo(
    value: 'SPARE_PARTS',
    image: TcImage.parts,
    shortTitle: tr('Spare parts'),
    title: tr('Buy spare parts'),
    subtitle: tr('Filters, belts, clutch plate and more'),
    icon: Icons.settings_outlined,
    canPickServices: false,
    describeLabel: tr('Which parts do you need?'),
    describeHint: tr('Air filter and fuel filter, one each'),
  ),
  RequestKindInfo(
    value: 'LUBRICANTS',
    image: TcImage.oil,
    shortTitle: tr('Engine oil'),
    title: tr('Engine oil and lubricants'),
    subtitle: tr('Engine oil, gear oil, grease, coolant'),
    icon: Icons.oil_barrel_outlined,
    canPickServices: false,
    describeLabel: tr('What do you need, and how much?'),
    describeHint: tr('15W-40 engine oil, 10 litres'),
  ),
  RequestKindInfo(
    value: 'OTHER',
    image: TcImage.other,
    shortTitle: tr('Other work'),
    title: tr('Something else'),
    subtitle: tr('Tell us what you need'),
    icon: Icons.help_outline,
    canPickServices: false,
    describeLabel: tr('What do you need?'),
    describeHint: tr('Describe it in your own words'),
  ),
];

RequestKindInfo requestKindOf(String? value) => requestKinds.firstWhere(
  (k) => k.value == value,
  orElse: () => requestKinds.first,
);
