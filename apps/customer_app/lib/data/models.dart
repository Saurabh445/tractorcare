import 'package:tractor_core/tractor_core.dart';

class Tractor {
  const Tractor({
    required this.id,
    required this.displayName,
    this.registrationNumber,
    this.horsepower,
    this.manufacturingYear,
    this.engineHours,
    this.engineHoursUpdatedAt,
    this.locationLabel,
    this.lat,
    this.lng,
    this.tractorModelId,
    this.brandName,
    this.modelName,
    this.tractorVariantId,
    this.variantName,
    this.purchaseYear,
    this.ageYears,
    this.photoUrl,
    this.driveType,
    this.seriesName,
  });
  final String id;
  final String displayName;
  final String? registrationNumber;
  final int? horsepower;
  final int? manufacturingYear;
  final String? engineHours;

  /// When the hours were last given (null: never, or before dates were kept).
  final DateTime? engineHoursUpdatedAt;

  /// The hours on the meter as a number, or null when none were ever given.
  double? get hours {
    final h = double.tryParse(engineHours ?? '');
    return h == null || (h == 0 && engineHoursUpdatedAt == null) ? null : h;
  }
  final String? locationLabel;
  final double? lat;
  final double? lng;
  final String? tractorModelId;
  final String? brandName;
  final String? modelName;
  final String? tractorVariantId;
  final String? variantName;
  final int? purchaseYear;
  final int? ageYears;

  /// "2WD" or "4WD" when the customer said which.
  final String? driveType;

  /// The product series of the model ("XP Plus / SP Plus"), when the catalogue knows it.
  final String? seriesName;

  /// A path like `/files/{id}`, fetched with the sign-in token. Null until the customer adds a picture.
  final String? photoUrl;

  bool get hasLocation => lat != null && lng != null;

  /// "Bought 2023 · 3 years old", worked out by the server from the purchase year.
  String? get ageText {
    final y = purchaseYear;
    if (y == null) return null;
    final a = ageYears;
    if (a == null) return 'Bought $y';
    return 'Bought $y · ${a == 0 ? 'this year' : '$a ${a == 1 ? 'year' : 'years'} old'}';
  }

  factory Tractor.fromJson(Map<String, dynamic> j) => Tractor(
    id: j['id'] as String,
    displayName: j['displayName']?.toString() ?? tr('Tractor'),
    registrationNumber: j['registrationNumber']?.toString(),
    horsepower: (j['horsepower'] as num?)?.toInt(),
    manufacturingYear: (j['manufacturingYear'] as num?)?.toInt(),
    engineHours: j['engineHours']?.toString(),
    engineHoursUpdatedAt: DateTime.tryParse(j['engineHoursUpdatedAt']?.toString() ?? ''),
    locationLabel: j['locationLabel']?.toString(),
    lat: (j['lat'] as num?)?.toDouble(),
    lng: (j['lng'] as num?)?.toDouble(),
    tractorModelId: j['tractorModelId']?.toString(),
    brandName: j['brandName']?.toString(),
    modelName: j['modelName']?.toString(),
    tractorVariantId: j['tractorVariantId']?.toString(),
    variantName: j['variantName']?.toString(),
    purchaseYear: (j['purchaseYear'] as num?)?.toInt(),
    ageYears: (j['ageYears'] as num?)?.toInt(),
    photoUrl: j['photoUrl']?.toString(),
    driveType: j['driveType']?.toString(),
    seriesName: j['seriesName']?.toString(),
  );
}

class ServicePrice {
  const ServicePrice({
    required this.basePrice,
    required this.labourCharge,
    required this.taxRatePercent,
    required this.total,
  });
  final String basePrice;
  final String labourCharge;
  final String? taxRatePercent;
  final String total;
}

class ServiceOption {
  const ServiceOption({
    required this.id,
    required this.name,
    required this.category,
    this.description,
    this.price,
    required this.requiresQuotation,
    required this.applicable,
    this.durationMin,
  });
  final String id;
  final String name;
  final String category;
  final String? description;
  final ServicePrice? price;
  final bool requiresQuotation;
  final bool applicable;
  final int? durationMin;

  bool get bookable => applicable && !requiresQuotation && price != null;

  factory ServiceOption.fromJson(Map<String, dynamic> j) {
    final p = j['price'];
    return ServiceOption(
      id: j['id'] as String,
      name: j['name'] as String,
      category: (j['category'] as Map?)?['name']?.toString() ?? '',
      description: j['description']?.toString(),
      requiresQuotation: j['requiresQuotation'] == true,
      applicable: j['applicable'] != false,
      durationMin: (j['estimatedDurationMin'] as num?)?.toInt(),
      price: p is Map
          ? ServicePrice(
              basePrice: p['basePrice'].toString(),
              labourCharge: p['labourCharge'].toString(),
              taxRatePercent: p['taxRatePercent']?.toString(),
              total: p['total'].toString(),
            )
          : null,
    );
  }
}

class TimeSlot {
  const TimeSlot({required this.id, required this.label});
  final String id;
  final String label;
  factory TimeSlot.fromJson(Map<String, dynamic> j) =>
      TimeSlot(id: j['id'] as String, label: j['label'] as String);
}

/// A product series ("Arjun / Novo / OJA"): the step between a brand and its models. It also says which drive types
/// the series comes in, so the app only asks 2WD or 4WD where the choice exists.
class SeriesOption {
  const SeriesOption({
    required this.id,
    required this.name,
    this.hpMin,
    this.hpMax,
    this.offers2wd = false,
    this.offers4wd = false,
  });
  final String id;
  final String name;
  final double? hpMin;
  final double? hpMax;
  final bool offers2wd;
  final bool offers4wd;

  bool get asksDriveType => offers2wd && offers4wd;

  /// "33 to 50 hp", from the supplied list; null when unknown.
  String? get hpText => rangeText(hpMin, hpMax, 'hp');

  factory SeriesOption.fromJson(Map<String, dynamic> j) => SeriesOption(
    id: j['id'] as String,
    name: j['name'] as String,
    hpMin: (j['hpMin'] as num?)?.toDouble(),
    hpMax: (j['hpMax'] as num?)?.toDouble(),
    offers2wd: j['offers2wd'] == true,
    offers4wd: j['offers4wd'] == true,
  );
}

class TractorBrand {
  const TractorBrand({
    required this.id,
    required this.name,
    required this.models,
    this.series = const [],
  });
  final String id;
  final String name;
  final List<TractorModelOption> models;
  final List<SeriesOption> series;
  factory TractorBrand.fromJson(Map<String, dynamic> j) => TractorBrand(
    id: j['id'] as String,
    name: j['name'] as String,
    models: [
      for (final m in (j['models'] as List? ?? const []))
        TractorModelOption(
          id: (m as Map)['id'] as String,
          name: m['name'] as String,
          horsepower: (m['horsepower'] as num?)?.toInt(),
          imageUrl: m['imageUrl']?.toString(),
          seriesId: m['seriesId']?.toString(),
          nameNote: m['nameNote']?.toString(),
        ),
    ],
    series: [
      for (final s in (j['series'] as List? ?? const []))
        SeriesOption.fromJson(Map<String, dynamic>.from(s as Map)),
    ],
  );
}

class TractorModelOption {
  const TractorModelOption({
    required this.id,
    required this.name,
    this.horsepower,
    this.imageUrl,
    this.seriesId,
    this.nameNote,
  });
  final String id;
  final String name;
  final int? horsepower;
  final String? imageUrl;
  final String? seriesId;

  /// How the source list wrote the name when it differs ("Written as ... in the source"); shown so nobody is misled.
  final String? nameNote;
}

class TractorVariantOption {
  const TractorVariantOption({
    required this.id,
    required this.name,
    this.driveType,
    this.yearFrom,
    this.yearTo,
    this.spec,
  });
  final String id;
  final String name;
  final String? driveType;
  final int? yearFrom;
  final int? yearTo;
  final SpecSheet? spec;

  /// "4WD · sold 2021-2025" for the variant picker.
  String get detail {
    final years = yearFrom == null
        ? null
        : (yearTo == null || yearTo == yearFrom
              ? tr('sold from {yearFrom}', {'yearFrom': yearFrom})
              : 'sold $yearFrom-$yearTo');
    return [driveType, years].whereType<String>().join(' · ');
  }
}

/// One model with the variants a customer can choose between.
class TractorModelDetail {
  const TractorModelDetail({
    required this.id,
    required this.brand,
    required this.name,
    this.horsepower,
    this.imageUrl,
    required this.variants,
  });
  final String id;
  final String brand;
  final String name;
  final int? horsepower;
  final String? imageUrl;
  final List<TractorVariantOption> variants;

  factory TractorModelDetail.fromJson(Map<String, dynamic> j) =>
      TractorModelDetail(
        id: j['id'] as String,
        brand: j['brand']?.toString() ?? '',
        name: j['name']?.toString() ?? '',
        horsepower: (j['horsepower'] as num?)?.toInt(),
        imageUrl: j['imageUrl']?.toString(),
        variants: [
          for (final v in (j['variants'] as List? ?? const []))
            TractorVariantOption(
              id: (v as Map)['id'] as String,
              name: v['name'] as String,
              driveType: v['driveType']?.toString(),
              yearFrom: (v['yearFrom'] as num?)?.toInt(),
              yearTo: (v['yearTo'] as num?)?.toInt(),
              spec: SpecSheet.maybe(v['spec']),
            ),
        ],
      );
}

class CustomerProfile {
  const CustomerProfile({
    required this.fullName,
    this.phone,
    this.addressLine,
    this.villageTown,
    this.district,
    this.state,
    this.pincode,
    this.lat,
    this.lng,
  });
  final String fullName;
  final String? phone;
  final String? addressLine;
  final String? villageTown;
  final String? district;
  final String? state;
  final String? pincode;
  final double? lat;
  final double? lng;

  factory CustomerProfile.fromJson(Map<String, dynamic> j) => CustomerProfile(
    fullName: j['fullName']?.toString() ?? '',
    phone: j['phone']?.toString(),
    addressLine: j['addressLine']?.toString(),
    villageTown: j['villageTown']?.toString(),
    district: j['district']?.toString(),
    state: j['state']?.toString(),
    pincode: j['pincode']?.toString(),
    lat: (j['lat'] as num?)?.toDouble(),
    lng: (j['lng'] as num?)?.toDouble(),
  );
}
