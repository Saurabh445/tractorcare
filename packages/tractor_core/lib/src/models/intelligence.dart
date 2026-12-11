// What the Tractor Intelligence endpoints send: a tractor's profile (specifications, oil and coolant, compatible filters,
// maintenance reminders, history) and the spare-parts finder. Figures that came from a spreadsheet carry their
// verification status and the row they were read from, and every tie to a tractor carries how sure it is.

import 'models.dart' show SpecSheet;

String? _s(Object? v) => v?.toString();
double? _n(Object? v) => v is num ? v.toDouble() : null;
int? _i(Object? v) => v is num ? v.toInt() : null;
Map<String, dynamic> _m(Object? v) => v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};
List<Map<String, dynamic>> _l(Object? v) => v is List ? [for (final e in v) _m(e)] : <Map<String, dynamic>>[];
List<String> _strings(Object? v) => v is List ? [for (final e in v) e.toString()] : <String>[];

/// "7.5", "250", never "7.50" or "250.0".
String numText(double? v) {
  if (v == null) return '';
  return v == v.roundToDouble() ? v.toInt().toString() : v.toString();
}

/// The model list as the sheet wrote it. The server's `modelsText` already carries the bracketed qualifier, e.g.
/// "275 DI, 475 DI (Bhumiputra / Sarpanch)", so the qualifier is only added when the text does not have it: shown once.
String modelsLabel(String modelsText, String? qualifier) {
  final q = qualifier?.trim();
  if (q == null || q.isEmpty || modelsText.contains(q)) return modelsText;
  return '$modelsText ($q)';
}

/// "250 to 300 hours", "250 hours", or null when unknown.
String? rangeText(double? lo, double? hi, String unit) {
  if (lo == null && hi == null) return null;
  final a = lo ?? hi!;
  final b = hi ?? lo!;
  return a == b ? '${numText(a)} $unit' : '${numText(a)} to ${numText(b)} $unit';
}

/// How sure the tie between a spreadsheet row and the tractor is. EXACT is the only one that needs no caution.
enum Tier { exact, family, group, unmatched }

Tier? tierOf(Object? v) => switch (v) {
      'EXACT' => Tier.exact,
      'FAMILY' => Tier.family,
      'GROUP' => Tier.group,
      'UNMATCHED' => Tier.unmatched,
      _ => null,
    };

String tierLabel(Tier t) => switch (t) {
      Tier.exact => 'Listed for this model',
      Tier.family => 'Similar model name: confirm',
      Tier.group => 'Listed for a group of models: confirm',
      Tier.unmatched => 'Not tied to a model',
    };

class Source {
  const Source({this.file, this.sheet, this.row});
  final String? file;
  final String? sheet;
  final int? row;

  /// "Oil & Coolant Capacity List, row 4" (the file name is in the dashboard; here the worksheet and row are enough).
  String? get text => sheet == null ? file : (row == null ? sheet : '$sheet, row $row');

  factory Source.fromJson(Object? v) {
    final j = _m(v);
    return Source(file: _s(j['file']), sheet: _s(j['sheet']), row: _i(j['row']));
  }
}

class Verification {
  const Verification({required this.status, this.note, this.verifiedAt});
  final String status; // UNVERIFIED | NEEDS_REVIEW | VERIFIED
  final String? note;
  final String? verifiedAt;

  bool get isVerified => status == 'VERIFIED';

  String get label => switch (status) {
        'VERIFIED' => 'Verified',
        'NEEDS_REVIEW' => 'Needs review',
        _ => 'Not verified',
      };

  factory Verification.fromJson(Object? v) {
    final j = _m(v);
    return Verification(status: _s(j['status']) ?? 'UNVERIFIED', note: _s(j['note']), verifiedAt: _s(j['verifiedAt']));
  }
}

class PartRef {
  const PartRef({required this.kind, this.brand, this.partNumber, this.description, this.priceHint, this.note, this.inSet = false});
  final String kind; // OEM | AFTERMARKET | INTERCHANGE
  final String? brand;
  final String? partNumber;
  final String? description;
  final double? priceHint;
  final String? note;
  final bool inSet;

  /// "Uno Minda OF5025SP", "OEM 005557147R91" ...
  String get text => [brand, partNumber ?? description].whereType<String>().where((x) => x.isNotEmpty).join(' ');

  factory PartRef.fromJson(Map<String, dynamic> j) => PartRef(
        kind: _s(j['kind']) ?? 'OEM',
        brand: _s(j['brand']),
        partNumber: _s(j['partNumber']),
        description: _s(j['description']),
        priceHint: _n(j['priceHint']),
        note: _s(j['note']),
        inSet: j['inSet'] == true,
      );
}

class FilterItem {
  const FilterItem({
    required this.entryId,
    this.sparePartId,
    required this.category,
    required this.categoryLabel,
    this.typeText,
    required this.modelsText,
    this.qualifier,
    this.tier,
    this.fitmentNotes = const [],
    this.oem = const [],
    this.aftermarket = const [],
    this.interchange = const [],
    this.approxPrice,
    this.notes,
    this.intervalHoursMin,
    this.intervalHoursMax,
    required this.verification,
    this.source = const Source(),
    this.warnings = const [],
    this.otherModels = const [],
    this.unmatchedTokens = const [],
  });
  final String entryId;
  final String? sparePartId;
  final String category; // ENGINE_OIL | FUEL | HYDRAULIC | AIR | KIT
  final String categoryLabel;
  final String? typeText;
  final String modelsText;
  final String? qualifier;
  final Tier? tier;
  final List<String> fitmentNotes;
  final List<PartRef> oem;
  final List<PartRef> aftermarket;
  final List<PartRef> interchange;
  final double? approxPrice;
  final String? notes;
  final double? intervalHoursMin;
  final double? intervalHoursMax;
  final Verification verification;
  final Source source;
  final List<String> warnings;

  /// Finder only: models this row is tied to (up to a dozen) and names it lists that are not in the catalogue.
  final List<String> otherModels;
  final List<String> unmatchedTokens;

  /// The first OEM number, for an estimate line and the service record.
  String? get primaryPartNumber => oem.map((r) => r.partNumber).whereType<String>().firstOrNull;

  /// "Engine oil filter (OEM 005557147R91)".
  String get estimateDescription {
    final no = primaryPartNumber;
    final base = typeText == null || typeText!.isEmpty ? categoryLabel : '$categoryLabel, $typeText';
    final text = no == null ? base : '$base (OEM $no)';
    return text.length > 120 ? text.substring(0, 120) : text;
  }

  factory FilterItem.fromJson(Map<String, dynamic> j) => FilterItem(
        entryId: _s(j['entryId']) ?? '',
        sparePartId: _s(j['sparePartId']),
        category: _s(j['category']) ?? 'KIT',
        categoryLabel: _s(j['categoryLabel']) ?? 'Filter',
        typeText: _s(j['typeText']),
        modelsText: _s(j['modelsText']) ?? '',
        qualifier: _s(j['qualifier']),
        tier: tierOf(j['tier']),
        fitmentNotes: _strings(j['fitmentNotes']),
        oem: [for (final r in _l(j['oem'])) PartRef.fromJson(r)],
        aftermarket: [for (final r in _l(j['aftermarket'])) PartRef.fromJson(r)],
        interchange: [for (final r in _l(j['interchange'])) PartRef.fromJson(r)],
        approxPrice: _n(j['approxPrice']),
        notes: _s(j['notes']),
        intervalHoursMin: _n(j['intervalHoursMin']),
        intervalHoursMax: _n(j['intervalHoursMax']),
        verification: Verification.fromJson(j['verification']),
        source: Source.fromJson(j['source']),
        warnings: _strings(j['warnings']),
        otherModels: [for (final m in _l(j['models'])) '${m['brand']} ${m['name']}'],
        unmatchedTokens: _strings(j['unmatchedTokens']),
      );
}

class FluidLine {
  const FluidLine({required this.kind, this.label, this.gradeText, this.litresMin, this.litresMax, this.notApplicable = false, this.intervalHoursMin, this.intervalHoursMax, this.rawText = ''});
  final String kind;
  final String? label;
  final String? gradeText;
  final double? litresMin;
  final double? litresMax;
  final bool notApplicable;
  final double? intervalHoursMin;
  final double? intervalHoursMax;
  final String rawText;

  String get title => switch (kind) {
        'ENGINE_OIL' => 'Engine oil',
        'TRANSMISSION_HYDRAULIC_OIL' => 'Transmission / hydraulic oil',
        'GEAR_OIL' => 'Gear oil',
        'STEERING_OIL' => 'Steering oil',
        'COOLANT' => 'Coolant',
        _ => label ?? kind,
      };

  String? get quantity => notApplicable ? 'Not applicable' : rangeText(litresMin, litresMax, 'litres');
  String? get interval => rangeText(intervalHoursMin, intervalHoursMax, 'hours');

  factory FluidLine.fromJson(Map<String, dynamic> j) => FluidLine(
        kind: _s(j['kind']) ?? '',
        label: _s(j['label']),
        gradeText: _s(j['gradeText']),
        litresMin: _n(j['litresMin']),
        litresMax: _n(j['litresMax']),
        notApplicable: j['notApplicable'] == true,
        intervalHoursMin: _n(j['intervalHoursMin']),
        intervalHoursMax: _n(j['intervalHoursMax']),
        rawText: _s(j['rawText']) ?? '',
      );
}

class FluidGroup {
  const FluidGroup({required this.groupId, required this.tier, this.fitmentNotes = const [], required this.modelsText, this.qualifier, this.notes, this.lines = const [], required this.verification, this.source = const Source(), this.warnings = const []});
  final String groupId;
  final Tier tier;
  final List<String> fitmentNotes;
  final String modelsText;
  final String? qualifier;
  final String? notes;
  final List<FluidLine> lines;
  final Verification verification;
  final Source source;
  final List<String> warnings;

  factory FluidGroup.fromJson(Map<String, dynamic> j) => FluidGroup(
        groupId: _s(j['groupId']) ?? '',
        tier: tierOf(j['tier']) ?? Tier.unmatched,
        fitmentNotes: _strings(j['fitmentNotes']),
        modelsText: _s(j['modelsText']) ?? '',
        qualifier: _s(j['qualifier']),
        notes: _s(j['notes']),
        lines: [for (final l in _l(j['lines'])) FluidLine.fromJson(l)],
        verification: Verification.fromJson(j['verification']),
        source: Source.fromJson(j['source']),
        warnings: _strings(j['warnings']),
      );
}

class ScheduleItem {
  const ScheduleItem({required this.task, required this.label, this.gradeText, this.intervalHoursMin, this.intervalHoursMax, this.intervalMonths, this.intervalText, this.ruleText, this.fitmentCheck, required this.verification, this.source = const Source()});
  final String task;
  final String label;
  final String? gradeText;
  final double? intervalHoursMin;
  final double? intervalHoursMax;
  final int? intervalMonths;
  final String? intervalText;
  final String? ruleText;
  final String? fitmentCheck;
  final Verification verification;
  final Source source;

  String? get interval {
    final h = rangeText(intervalHoursMin, intervalHoursMax, 'hours');
    final m = intervalMonths == null ? null : '$intervalMonths ${intervalMonths == 1 ? 'month' : 'months'}';
    final both = [h, m].whereType<String>().join(' or ');
    return both.isEmpty ? intervalText : both;
  }

  factory ScheduleItem.fromJson(Map<String, dynamic> j) => ScheduleItem(
        task: _s(j['task']) ?? '',
        label: _s(j['label']) ?? '',
        gradeText: _s(j['gradeText']),
        intervalHoursMin: _n(j['intervalHoursMin']),
        intervalHoursMax: _n(j['intervalHoursMax']),
        intervalMonths: _i(j['intervalMonths']),
        intervalText: _s(j['intervalText']),
        ruleText: _s(j['ruleText']),
        fitmentCheck: _s(j['fitmentCheck']),
        verification: Verification.fromJson(j['verification']),
        source: Source.fromJson(j['source']),
      );
}

class ReminderItem {
  const ReminderItem({required this.task, required this.label, this.intervalHoursMin, this.intervalHoursMax, this.intervalMonths, this.source = '', this.lastServiceHours, this.lastServiceOn, this.dueAtHours, this.dueOn, this.hoursRemaining, required this.status});
  final String task;
  final String label;
  final double? intervalHoursMin;
  final double? intervalHoursMax;
  final int? intervalMonths;
  final String source;
  final double? lastServiceHours;
  final String? lastServiceOn;
  final double? dueAtHours;
  final String? dueOn;
  final double? hoursRemaining;
  final String status; // OK | DUE | OVERDUE | NO_HISTORY | NO_HOURS

  factory ReminderItem.fromJson(Map<String, dynamic> j) => ReminderItem(
        task: _s(j['task']) ?? '',
        label: _s(j['label']) ?? '',
        intervalHoursMin: _n(j['intervalHoursMin']),
        intervalHoursMax: _n(j['intervalHoursMax']),
        intervalMonths: _i(j['intervalMonths']),
        source: _s(j['source']) ?? '',
        lastServiceHours: _n(j['lastServiceHours']),
        lastServiceOn: _s(j['lastServiceOn']),
        dueAtHours: _n(j['dueAtHours']),
        dueOn: _s(j['dueOn']),
        hoursRemaining: _n(j['hoursRemaining']),
        status: _s(j['status']) ?? 'NO_HISTORY',
      );
}

class HourReading {
  const HourReading({required this.hours, required this.source, required this.at});
  final double hours;
  final String source; // CUSTOMER | MECHANIC | ADMIN
  final DateTime? at;

  factory HourReading.fromJson(Map<String, dynamic> j) => HourReading(hours: _n(j['hours']) ?? 0, source: _s(j['source']) ?? '', at: DateTime.tryParse(_s(j['at']) ?? '')?.toLocal());
}

class ServiceRecord {
  const ServiceRecord({required this.id, this.task, required this.description, this.partNumber, required this.performedOn, this.engineHours, this.bookingId});
  final String id;
  final String? task;
  final String description;
  final String? partNumber;
  final String performedOn;
  final double? engineHours;
  final String? bookingId;

  factory ServiceRecord.fromJson(Map<String, dynamic> j) => ServiceRecord(
        id: _s(j['id']) ?? '',
        task: _s(j['task']),
        description: _s(j['description']) ?? '',
        partNumber: _s(j['partNumber']),
        performedOn: _s(j['performedOn']) ?? '',
        engineHours: _n(j['engineHours']),
        bookingId: _s(j['bookingId']),
      );
}

class SeriesInfo {
  const SeriesInfo({required this.name, this.hpMin, this.hpMax, this.segment, this.driveTypes, this.offers2wd = false, this.offers4wd = false, required this.verification});
  final String name;
  final double? hpMin;
  final double? hpMax;
  final String? segment;
  final String? driveTypes;
  final bool offers2wd;
  final bool offers4wd;
  final String verification;

  String? get hpText => rangeText(hpMin, hpMax, 'hp');

  factory SeriesInfo.fromJson(Map<String, dynamic> j) => SeriesInfo(
        name: _s(j['name']) ?? '',
        hpMin: _n(j['hpMin']),
        hpMax: _n(j['hpMax']),
        segment: _s(j['segment']),
        driveTypes: _s(j['driveTypes']),
        offers2wd: j['offers2wd'] == true,
        offers4wd: j['offers4wd'] == true,
        verification: _s(j['verification']) ?? 'UNVERIFIED',
      );
}

class ProfileOverview {
  const ProfileOverview({required this.modelId, required this.brand, this.manufacturer, required this.model, this.nameNote, this.series, this.horsepower, this.imageUrl, this.photos = const [], this.source = const Source(), required this.verification});
  final String modelId;
  final String brand;
  final String? manufacturer;
  final String model;
  final String? nameNote;
  final SeriesInfo? series;
  final int? horsepower;
  final String? imageUrl;
  final List<String> photos;
  final Source source;
  final String verification;

  factory ProfileOverview.fromJson(Map<String, dynamic> j) => ProfileOverview(
        modelId: _s(j['modelId']) ?? '',
        brand: _s(j['brand']) ?? '',
        manufacturer: _s(j['manufacturer']),
        model: _s(j['model']) ?? '',
        nameNote: _s(j['nameNote']),
        series: j['series'] is Map ? SeriesInfo.fromJson(_m(j['series'])) : null,
        horsepower: _i(j['horsepower']),
        imageUrl: _s(j['imageUrl']),
        photos: _strings(j['photos']),
        source: Source.fromJson(j['source']),
        verification: _s(j['verification']) ?? 'UNVERIFIED',
      );
}

class ProfileTractor {
  const ProfileTractor({this.id, required this.brand, required this.model, this.variant, this.driveType, this.manufacturingYear, this.purchaseYear, this.engineHours, this.engineHoursUpdatedAt});
  final String? id;
  final String brand;
  final String model;
  final String? variant;
  final String? driveType;
  final int? manufacturingYear;
  final int? purchaseYear;
  final double? engineHours;
  final String? engineHoursUpdatedAt;

  String get title => [brand, model].where((x) => x.isNotEmpty).join(' ');

  factory ProfileTractor.fromJson(Map<String, dynamic> j) => ProfileTractor(
        id: _s(j['id']),
        brand: _s(j['brand']) ?? '',
        model: _s(j['model']) ?? '',
        variant: _s(j['variant']),
        driveType: _s(j['driveType']),
        manufacturingYear: _i(j['manufacturingYear']),
        purchaseYear: _i(j['purchaseYear']),
        engineHours: _n(j['engineHours']),
        engineHoursUpdatedAt: _s(j['engineHoursUpdatedAt']),
      );
}

/// The whole digital profile of a tractor, as the owner, the mechanic and the admin all see it.
class TractorProfile {
  const TractorProfile({required this.matched, required this.tractor, this.overview, this.specs, this.fluids = const [], this.filters = const [], this.schedule = const [], this.reminders = const [], this.inspectionConfigured = false, this.hours = const [], this.services = const [], this.notices = const []});
  final bool matched;
  final ProfileTractor tractor;
  final ProfileOverview? overview;
  final SpecSheet? specs;
  final List<FluidGroup> fluids;
  final List<FilterItem> filters;
  final List<ScheduleItem> schedule;
  final List<ReminderItem> reminders;
  final bool inspectionConfigured;
  final List<HourReading> hours;
  final List<ServiceRecord> services;
  final List<String> notices;

  /// Reminders that need action now.
  List<ReminderItem> get dueReminders => [for (final r in reminders) if (r.status == 'DUE' || r.status == 'OVERDUE') r];

  static TractorProfile? maybe(Object? v) {
    if (v is! Map) return null;
    final j = _m(v);
    final maintenance = _m(j['maintenance']);
    final history = _m(j['history']);
    return TractorProfile(
      matched: j['matched'] == true,
      tractor: ProfileTractor.fromJson(_m(j['tractor'])),
      overview: j['overview'] is Map ? ProfileOverview.fromJson(_m(j['overview'])) : null,
      specs: SpecSheet.maybe(j['specs']),
      fluids: [for (final f in _l(j['fluids'])) FluidGroup.fromJson(f)],
      filters: [for (final f in _l(j['filters'])) FilterItem.fromJson(f)],
      schedule: [for (final s in _l(maintenance['schedule'])) ScheduleItem.fromJson(s)],
      reminders: [for (final r in _l(maintenance['reminders'])) ReminderItem.fromJson(r)],
      inspectionConfigured: maintenance['inspectionConfigured'] == true,
      hours: [for (final h in _l(history['hours'])) HourReading.fromJson(h)],
      services: [for (final s in _l(history['services'])) ServiceRecord.fromJson(s)],
      notices: _strings(j['notices']),
    );
  }
}

/// One page of the spare-parts finder.
class FoundParts {
  const FoundParts({required this.items, required this.total, required this.page, required this.pageSize, this.notice});
  final List<FilterItem> items;
  final int total;
  final int page;
  final int pageSize;
  final String? notice;

  bool get hasMore => page * pageSize < total;

  factory FoundParts.fromJson(Map<String, dynamic> j) => FoundParts(
        items: [for (final i in _l(j['items'])) FilterItem.fromJson(i)],
        total: _i(j['total']) ?? 0,
        page: _i(j['page']) ?? 1,
        pageSize: _i(j['pageSize']) ?? 20,
        notice: _s(j['notice']),
      );
}
