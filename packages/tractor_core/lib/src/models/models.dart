// Plain data classes for what the backend sends. Money stays a String ("1234.00") all the way to the screen: it is
// never converted to a double, so nothing can round it.

import '../format.dart' show addMoney;
import 'intelligence.dart' show TractorProfile;

String? _s(Object? v) => v?.toString();
DateTime? _d(Object? v) => v is String ? DateTime.tryParse(v)?.toLocal() : null;
Map<String, dynamic> _m(Object? v) => v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};
List<Map<String, dynamic>> _l(Object? v) => v is List ? [for (final e in v) _m(e)] : <Map<String, dynamic>>[];

class AuthUser {
  const AuthUser({required this.id, required this.role, this.phone, this.fullName, this.mechanicApprovalStatus, this.preferredLanguage});
  final String id;
  final String role;
  final String? phone;
  final String? fullName;
  final String? mechanicApprovalStatus;

  /// "en" or "hi": the language saved in the account.
  final String? preferredLanguage;

  factory AuthUser.fromJson(Map<String, dynamic> j) => AuthUser(
        id: j['id'] as String,
        role: j['role'] as String,
        phone: _s(j['phone']),
        fullName: _s(j['fullName']),
        mechanicApprovalStatus: _s(j['mechanicApprovalStatus']),
        preferredLanguage: _s(j['preferredLanguage']),
      );
}

/// Which Google / Apple sign-in buttons work on this server, and the public IDs their sign-in sheets need.
class SocialSignInConfig {
  const SocialSignInConfig({this.google = false, this.apple = false, this.googleClientId, this.appleServiceId});
  final bool google;
  final bool apple;
  final String? googleClientId;
  final String? appleServiceId;

  factory SocialSignInConfig.fromJson(Object? raw) {
    if (raw is! Map) return const SocialSignInConfig();
    return SocialSignInConfig(
      google: raw['google'] == true,
      apple: raw['apple'] == true,
      googleClientId: _s(raw['googleClientId']),
      appleServiceId: _s(raw['appleServiceId']),
    );
  }
}

/// Help & Support contacts, as the team set them in the dashboard. A null field is not set up yet.
class SupportContacts {
  const SupportContacts({this.phone, this.whatsapp, this.email, this.hours});
  final String? phone;
  final String? whatsapp;
  final String? email;
  final String? hours;

  factory SupportContacts.fromJson(Object? raw) {
    if (raw is! Map) return const SupportContacts();
    return SupportContacts(phone: _s(raw['phone']), whatsapp: _s(raw['whatsapp']), email: _s(raw['email']), hours: _s(raw['hours']));
  }
}

/// Company details and the legal documents, for About.
class LegalInfo {
  const LegalInfo({this.companyName, this.companyAddress, this.termsVersion, this.privacyVersion, this.termsUrl, this.privacyUrl});
  final String? companyName;
  final String? companyAddress;
  final String? termsVersion;
  final String? privacyVersion;
  final String? termsUrl;
  final String? privacyUrl;

  factory LegalInfo.fromJson(Object? raw) {
    if (raw is! Map) return const LegalInfo();
    return LegalInfo(
      companyName: _s(raw['companyName']),
      companyAddress: _s(raw['companyAddress']),
      termsVersion: _s(raw['termsVersion']),
      privacyVersion: _s(raw['privacyVersion']),
      termsUrl: _s(raw['termsUrl']),
      privacyUrl: _s(raw['privacyUrl']),
    );
  }
}

class PublicConfig {
  const PublicConfig({required this.brandName, required this.devMode, this.devNotice, required this.paymentsMode, this.socialSignIn = const SocialSignInConfig(), this.support = const SupportContacts(), this.legal = const LegalInfo()});
  final SupportContacts support;
  final LegalInfo legal;
  final String brandName;
  final bool devMode;
  final String? devNotice;
  final String paymentsMode;
  final SocialSignInConfig socialSignIn;

  static const fallback = PublicConfig(brandName: 'TractorMitra', devMode: false, paymentsMode: 'disabled');

  factory PublicConfig.fromJson(Map<String, dynamic> j) => PublicConfig(
        brandName: _s(j['brandName']) ?? 'TractorMitra',
        devMode: j['devMode'] == true,
        devNotice: _s(j['devNotice']),
        paymentsMode: _s(j['paymentsMode']) ?? 'disabled',
        socialSignIn: SocialSignInConfig.fromJson(j['socialSignIn']),
        support: SupportContacts.fromJson(j['support']),
        legal: LegalInfo.fromJson(j['legal']),
      );
}

class BookingSummary {
  const BookingSummary({
    required this.id,
    required this.bookingNo,
    required this.status,
    required this.scheduledStart,
    required this.slotLabel,
    required this.serviceAddress,
    required this.tractorName,
    required this.services,
    this.requestKind = 'SERVICING',
    this.requestLabel = 'Tractor servicing',
    this.customerName,
    this.mechanicName,
    this.quotedTotal,
    this.invoiceNo,
    this.invoiceTotal,
  });
  final String id;
  final String bookingNo;
  final String status;
  final String requestKind;
  final String requestLabel;
  final DateTime? scheduledStart;
  final String slotLabel;
  final String serviceAddress;
  final String tractorName;
  final List<String> services;
  final String? customerName;
  final String? mechanicName;
  final String? quotedTotal;
  final String? invoiceNo;
  final String? invoiceTotal;

  String get amount => invoiceTotal ?? quotedTotal ?? '';

  /// What the job is, in a few words: the chosen services, or the kind of request when none were chosen.
  String get title => services.isEmpty ? requestLabel : services.join(', ');

  factory BookingSummary.fromJson(Map<String, dynamic> j) => BookingSummary(
        id: j['id'] as String,
        bookingNo: j['bookingNo'] as String,
        status: j['status'] as String,
        scheduledStart: _d(j['scheduledStart']),
        slotLabel: _s(j['slotLabel']) ?? '',
        serviceAddress: _s(j['serviceAddress']) ?? '',
        tractorName: _s(j['tractorName']) ?? '',
        services: [for (final s in (j['services'] as List? ?? const [])) s.toString()],
        requestKind: _s(j['requestKind']) ?? 'SERVICING',
        requestLabel: _s(j['requestLabel']) ?? 'Tractor servicing',
        customerName: _s(j['customerName']),
        mechanicName: _s(j['mechanicName']),
        quotedTotal: _s(j['quotedTotal']),
        invoiceNo: _s(j['invoiceNo']),
        invoiceTotal: _s(j['invoiceTotal']),
      );
}

class MoneyLine {
  const MoneyLine({required this.description, required this.itemType, required this.quantity, required this.unitPrice, required this.taxAmount, required this.lineTotal});
  final String description;
  final String itemType;
  final String quantity;
  final String unitPrice;
  final String taxAmount;
  final String lineTotal;

  factory MoneyLine.fromJson(Map<String, dynamic> j) => MoneyLine(
        description: _s(j['description']) ?? '',
        itemType: _s(j['itemType']) ?? '',
        quantity: _s(j['quantity']) ?? '1',
        unitPrice: _s(j['unitPrice']) ?? '0.00',
        taxAmount: _s(j['taxAmount']) ?? '0.00',
        lineTotal: _s(j['lineTotal']) ?? '0.00',
      );
}

class MoneyDoc {
  const MoneyDoc({required this.number, required this.status, required this.subtotal, required this.taxTotal, required this.grandTotal, required this.lines});
  final String? number;
  final String status;
  final String subtotal;
  final String taxTotal;
  final String grandTotal;
  final List<MoneyLine> lines;

  static MoneyDoc? maybe(Object? v, {String? numberKey}) {
    if (v is! Map) return null;
    final j = _m(v);
    return MoneyDoc(
      number: numberKey == null ? null : _s(j[numberKey]),
      status: _s(j['status']) ?? '',
      subtotal: _s(j['subtotal']) ?? '0.00',
      taxTotal: _s(j['taxTotal']) ?? '0.00',
      grandTotal: _s(j['grandTotal']) ?? '0.00',
      lines: [for (final l in _l(j['lines'])) MoneyLine.fromJson(l)],
    );
  }
}

class ExtraPart {
  const ExtraPart({required this.id, required this.name, required this.quantity, required this.unitPrice, required this.lineTotal, required this.status, this.flagReason});
  final String id;
  final String name;
  final String quantity;
  final String unitPrice;
  final String lineTotal;
  final String status;
  final String? flagReason;

  factory ExtraPart.fromJson(Map<String, dynamic> j) => ExtraPart(
        id: j['id'] as String,
        name: _s(j['name']) ?? '',
        quantity: _s(j['quantity']) ?? '1',
        unitPrice: _s(j['unitPrice']) ?? '0.00',
        lineTotal: _s(j['lineTotal']) ?? '0.00',
        status: _s(j['status']) ?? '',
        flagReason: _s(j['flagReason']),
      );
}

class TimelineEntry {
  const TimelineEntry({required this.status, required this.at, required this.actorRole, this.reason});
  final String status;
  final DateTime? at;
  final String actorRole;
  final String? reason;

  factory TimelineEntry.fromJson(Map<String, dynamic> j) => TimelineEntry(status: _s(j['status']) ?? '', at: _d(j['at']), actorRole: _s(j['actorRole']) ?? '', reason: _s(j['reason']));
}

class PersonRef {
  const PersonRef({required this.id, required this.fullName, this.phone, this.ratingAvg, this.ratingCount, this.jobsCompleted});
  final String id;
  final String fullName;
  final String? phone;
  final String? ratingAvg;

  /// How many owners have rated this mechanic. Null on older servers.
  final int? ratingCount;
  final int? jobsCompleted;

  /// The average rating to show ("4.5"), or null while nobody has rated them yet.
  String? get ratingText {
    final n = double.tryParse(ratingAvg ?? '');
    if (n == null || (ratingCount ?? 0) == 0) return null;
    return n.toStringAsFixed(1);
  }

  static PersonRef? maybe(Object? v) {
    if (v is! Map) return null;
    final j = _m(v);
    return PersonRef(id: _s(j['id']) ?? '', fullName: _s(j['fullName']) ?? '', phone: _s(j['phone']), ratingAvg: _s(j['ratingAvg']), ratingCount: j['ratingCount'] is int ? j['ratingCount'] as int : null, jobsCompleted: j['jobsCompleted'] is int ? j['jobsCompleted'] as int : null);
  }
}

class PaymentInfo {
  const PaymentInfo({required this.id, required this.method, required this.status, required this.amount, required this.isSimulated, this.paidAt});
  final String id;
  final String method;
  final String status;
  final String amount;
  final bool isSimulated;
  final DateTime? paidAt;

  static PaymentInfo? maybe(Object? v) {
    if (v is! Map) return null;
    final j = _m(v);
    return PaymentInfo(id: _s(j['id']) ?? '', method: _s(j['method']) ?? '', status: _s(j['status']) ?? '', amount: _s(j['amount']) ?? '0.00', isSimulated: j['isSimulated'] == true, paidAt: _d(j['paidAt']));
  }
}

/// One printed line of a specification: "Engine power" / "45 hp".
class SpecRow {
  const SpecRow(this.label, this.value);
  final String label;
  final String value;
}

class SpecGroup {
  const SpecGroup({required this.title, required this.rows});
  final String title;
  final List<SpecRow> rows;

  factory SpecGroup.fromJson(Map<String, dynamic> j) => SpecGroup(title: _s(j['title']) ?? '', rows: [for (final r in _l(j['rows'])) SpecRow(_s(r['label']) ?? '', _s(r['value']) ?? '')]);
}

/// A tractor's specification as grouped, labelled rows. [isVerified] false means nobody has checked the figures
/// against the maker's documents, and every screen that shows them must say so.
class SpecSheet {
  const SpecSheet({required this.isVerified, this.source, this.sourceUrl, this.notes, required this.groups});
  final bool isVerified;
  final String? source;

  /// The maker's page the figures were checked against. A verified sheet normally has one.
  final String? sourceUrl;
  final String? notes;
  final List<SpecGroup> groups;

  static SpecSheet? maybe(Object? v) {
    if (v is! Map) return null;
    final j = _m(v);
    return SpecSheet(isVerified: j['isVerified'] == true, source: _s(j['source']), sourceUrl: _s(j['sourceUrl']), notes: _s(j['notes']), groups: [for (final g in _l(j['groups'])) SpecGroup.fromJson(g)]);
  }
}

class CompatiblePart {
  const CompatiblePart({required this.id, required this.name, this.brand, this.partNumber, this.category, this.position, this.notes});
  final String id;
  final String name;
  final String? brand;
  final String? partNumber;
  final String? category;
  final String? position;
  final String? notes;

  /// "OF-123 · Acme · engine": whatever is known, in a fixed order.
  String get detail => [partNumber, brand, position, notes].whereType<String>().where((x) => x.isNotEmpty).join(' · ');

  factory CompatiblePart.fromJson(Map<String, dynamic> j) =>
      CompatiblePart(id: _s(j['id']) ?? '', name: _s(j['name']) ?? '', brand: _s(j['brand']), partNumber: _s(j['partNumber']), category: _s(j['category']), position: _s(j['position']), notes: _s(j['notes']));
}

/// What a mechanic works from: the model, the variant, the specification and the spare parts known to fit.
class TechnicalSheet {
  const TechnicalSheet({required this.modelName, required this.brandName, this.horsepower, this.variantName, this.driveType, this.modelImageUrl, this.spec, required this.parts});
  final String brandName;
  final String modelName;
  final int? horsepower;
  final String? variantName;
  final String? driveType;
  final String? modelImageUrl;
  final SpecSheet? spec;
  final List<CompatiblePart> parts;

  static TechnicalSheet? maybe(Object? v) {
    if (v is! Map) return null;
    final j = _m(v);
    final model = _m(j['model']);
    final variant = j['variant'] is Map ? _m(j['variant']) : null;
    return TechnicalSheet(
      brandName: _s(model['brand']) ?? '',
      modelName: _s(model['name']) ?? '',
      horsepower: (model['horsepower'] as num?)?.toInt(),
      modelImageUrl: _s(model['imageUrl']),
      variantName: variant == null ? null : _s(variant['name']),
      driveType: variant == null ? null : _s(variant['driveType']),
      spec: SpecSheet.maybe(j['spec']),
      parts: [for (final p in _l(j['compatibleParts'])) CompatiblePart.fromJson(p)],
    );
  }
}

/// The customer's tractor as the people on the job see it.
class JobTractor {
  const JobTractor({required this.displayName, this.registration, this.horsepower, this.variantName, this.driveType, this.manufacturingYear, this.purchaseYear, this.ageYears, this.engineHours, this.photoUrl});
  final String displayName;
  final String? registration;
  final int? horsepower;
  final String? variantName;

  /// "2WD" or "4WD", as the customer chose it when they added the tractor.
  final String? driveType;
  final int? manufacturingYear;
  final int? purchaseYear;
  final int? ageYears;
  final String? engineHours;
  final String? photoUrl;

  /// "Bought 2023, 3 years old", or null when the customer did not say.
  String? get ageText {
    if (purchaseYear == null) return null;
    final age = ageYears;
    final tail = age == null ? '' : (age == 0 ? ', this year' : ', $age ${age == 1 ? 'year' : 'years'} old');
    return 'Bought $purchaseYear$tail';
  }

  factory JobTractor.fromJson(Map<String, dynamic> t) => JobTractor(
        displayName: _s(t['displayName']) ?? '',
        registration: _s(t['registrationNumber']),
        horsepower: (t['horsepower'] as num?)?.toInt(),
        variantName: _s(t['variantName']),
        driveType: _s(t['driveType']),
        manufacturingYear: (t['manufacturingYear'] as num?)?.toInt(),
        purchaseYear: (t['purchaseYear'] as num?)?.toInt(),
        ageYears: (t['ageYears'] as num?)?.toInt(),
        engineHours: _s(t['engineHours']),
        photoUrl: _s(t['photoUrl']),
      );
}

/// The button on a recommendation or message: what it opens ([kind]), its words, and what it needs (a tractor, a request kind).
class NotificationAction {
  const NotificationAction({required this.kind, required this.label, this.tractorId, this.requestKind, this.task});
  final String kind;
  final String label;
  final String? tractorId;
  final String? requestKind;
  final String? task;

  static NotificationAction? fromJson(Object? raw) {
    final j = _m(raw);
    final kind = _s(j['kind']);
    if (kind == null || kind == 'NONE') return null;
    final d = _m(j['data']);
    return NotificationAction(kind: kind, label: _s(j['label']) ?? 'Open', tractorId: _s(d['tractorId']), requestKind: _s(d['requestKind']), task: _s(d['task']));
  }
}

class AppNotification {
  const AppNotification({
    required this.id,
    required this.type,
    required this.title,
    required this.body,
    required this.isRead,
    required this.createdAt,
    this.bookingId,
    this.category = 'BOOKING',
    this.priority = 'NORMAL',
    this.basis,
    this.imageUrl,
    this.action,
    this.tractorId,
    this.tractorName,
    this.campaignId,
    this.isArchived = false,
    this.isPromotional = false,
    this.ruleSource,
  });
  final String id;
  final String type;
  final String title;
  final String body;
  final bool isRead;
  final DateTime? createdAt;
  final String? bookingId;

  /// BOOKING, MAINTENANCE, ENGINE_OIL, SPARE_PARTS, SEASONAL, SERVICE, OFFER, ANNOUNCEMENT, SERVICE_CAMP or URGENT.
  final String category;
  final String priority;

  /// Where a recommendation's advice comes from: VERIFIED_TECHNICAL, SUPPLIED_DATA or MANUAL (null on booking updates).
  final String? basis;

  /// A path like `/files/{id}`, fetched with the sign-in token.
  final String? imageUrl;
  final NotificationAction? action;
  final String? tractorId;
  final String? tractorName;
  final String? campaignId;

  /// It no longer applies (a reminder for a service since done). Shown only in the history.
  final bool isArchived;
  final bool isPromotional;
  final String? ruleSource;

  bool get isBooking => category == 'BOOKING';
  bool get isRecommendation => type == 'RECOMMENDATION' || type == 'MAINTENANCE_REMINDER' || type == 'NEXT_MAINTENANCE';
  bool get isImportant => priority == 'HIGH' || priority == 'URGENT';

  factory AppNotification.fromJson(Map<String, dynamic> j) {
    final data = _m(j['data']);
    final tractor = _m(j['tractor']);
    return AppNotification(
      id: j['id'] as String,
      type: _s(j['type']) ?? '',
      title: _s(j['title']) ?? '',
      body: _s(j['body']) ?? '',
      isRead: j['isRead'] == true,
      createdAt: _d(j['createdAt']),
      bookingId: _s(data['bookingId']),
      category: _s(j['category']) ?? 'BOOKING',
      priority: _s(j['priority']) ?? 'NORMAL',
      basis: _s(j['basis']),
      imageUrl: _s(j['imageUrl']),
      action: NotificationAction.fromJson(j['action']),
      tractorId: _s(tractor['id']),
      tractorName: _s(tractor['name']) ?? _s(data['tractorName']),
      campaignId: _s(j['campaignId']),
      isArchived: j['isArchived'] == true,
      isPromotional: data['promotional'] == true,
      ruleSource: _s(data['ruleSource']),
    );
  }
}

/// The signed-in person's notifications, newest first, with how many are still unread.
class NotificationFeed {
  const NotificationFeed({required this.unreadCount, required this.items, this.unreadByCategory = const {}});
  final int unreadCount;
  final List<AppNotification> items;

  /// Unread messages per category (BOOKING, MAINTENANCE, OFFER, ...), for the inbox tabs.
  final Map<String, int> unreadByCategory;

  List<AppNotification> get unread => [for (final n in items) if (!n.isRead) n];

  factory NotificationFeed.fromJson(Map<String, dynamic> j) => NotificationFeed(
        unreadCount: (j['unreadCount'] as num?)?.toInt() ?? 0,
        items: [for (final n in _l(j['items'])) AppNotification.fromJson(n)],
        unreadByCategory: {for (final e in _m(j['unreadByCategory']).entries) e.key: (e.value as num?)?.toInt() ?? 0},
      );
}

/// One of the 14 stages of a booking, as the server worked it out. [state] is done, current, upcoming or skipped.
class TrackerStage {
  const TrackerStage({required this.key, required this.label, required this.state, this.at});
  final String key;
  final String label;
  final String state;
  final DateTime? at;

  bool get isDone => state == 'done';
  bool get isCurrent => state == 'current';
  bool get isSkipped => state == 'skipped';

  factory TrackerStage.fromJson(Map<String, dynamic> j) => TrackerStage(key: _s(j['key']) ?? '', label: _s(j['label']) ?? '', state: _s(j['state']) ?? 'upcoming', at: _d(j['at']));
}

/// The booking's progress through the 14 stages. The same list is shown to the customer, the mechanic and the admin.
class Tracker {
  const Tracker({required this.stages, this.currentKey, this.cancelled = false});
  final List<TrackerStage> stages;
  final String? currentKey;
  final bool cancelled;

  static Tracker? maybe(Object? v) {
    if (v is! Map) return null;
    final j = _m(v);
    return Tracker(stages: [for (final x in _l(j['stages'])) TrackerStage.fromJson(x)], currentKey: _s(j['currentKey']), cancelled: j['cancelled'] == true);
  }
}

class EstimateLine {
  const EstimateLine({required this.itemType, required this.description, required this.quantity, required this.unitPrice, required this.lineTotal, this.taxAmount = '0.00'});
  final String itemType;
  final String description;
  final String quantity;
  final String unitPrice;
  final String lineTotal;
  final String taxAmount;

  /// The line's amount before tax (price x quantity).
  String get beforeTax => addMoney([lineTotal, '-$taxAmount']);

  factory EstimateLine.fromJson(Map<String, dynamic> j) =>
      EstimateLine(itemType: _s(j['itemType']) ?? 'OTHER', description: _s(j['description']) ?? '', quantity: _s(j['quantity']) ?? '1', unitPrice: _s(j['unitPrice']) ?? '0.00', lineTotal: _s(j['lineTotal']) ?? '0.00', taxAmount: _s(j['taxAmount']) ?? '0.00');
}

/// What the mechanic quoted after inspecting the tractor (kind CUSTOM) or for extra work (ADDITIONAL_WORK). The customer
/// approves or declines it; once sent its lines never change.
class Estimate {
  const Estimate({required this.id, required this.kind, required this.status, required this.revisionNo, required this.grandTotal, required this.taxTotal, required this.lines, this.notes, this.sentAt, this.decidedAt, this.decisionNote});
  final String id;
  final String kind;
  final String status;
  final int revisionNo;
  final String grandTotal;
  final String taxTotal;
  final List<EstimateLine> lines;
  final String? notes;
  final DateTime? sentAt;
  final DateTime? decidedAt;
  final String? decisionNote;

  bool get isWaiting => status == 'SENT';
  bool get isExtra => kind == 'ADDITIONAL_WORK';

  factory Estimate.fromJson(Map<String, dynamic> j) => Estimate(
        id: j['id'] as String,
        kind: _s(j['kind']) ?? 'CUSTOM',
        status: _s(j['status']) ?? 'SENT',
        revisionNo: (j['revisionNo'] as num?)?.toInt() ?? 1,
        grandTotal: _s(j['grandTotal']) ?? '0.00',
        taxTotal: _s(j['taxTotal']) ?? '0.00',
        lines: [for (final l in _l(j['lines'])) EstimateLine.fromJson(l)],
        notes: _s(j['notes']),
        sentAt: _d(j['sentAt']),
        decidedAt: _d(j['decidedAt']),
        decisionNote: _s(j['decisionNote']),
      );
}

class FaultyComponent {
  const FaultyComponent({required this.component, this.note});
  final String component;
  final String? note;
}

/// Where the mechanic is now, while on the way to the customer (the latest point only).
class LiveLocation {
  const LiveLocation({required this.lat, required this.lng, this.accuracyM, this.at});
  final double lat;
  final double lng;
  final double? accuracyM;
  final DateTime? at;

  static LiveLocation? maybe(Object? v) {
    if (v is! Map) return null;
    final j = _m(v);
    final lat = (j['lat'] as num?)?.toDouble();
    final lng = (j['lng'] as num?)?.toDouble();
    if (lat == null || lng == null) return null;
    return LiveLocation(lat: lat, lng: lng, accuracyM: (j['accuracyM'] as num?)?.toDouble(), at: _d(j['at']));
  }
}

/// One item of the mechanic's inspection checklist. [result] is OK, FIX (repair or adjust) or REPLACE (fit a new one).
class ChecklistEntry {
  const ChecklistEntry({required this.item, required this.result, this.note});
  final String item;
  final String result;
  final String? note;

  bool get needsWork => result == 'FIX' || result == 'REPLACE';

  Map<String, dynamic> toJson() => {'item': item, 'result': result, if (note != null && note!.isNotEmpty) 'note': note};

  factory ChecklistEntry.fromJson(Map<String, dynamic> j) => ChecklistEntry(item: _s(j['item']) ?? '', result: _s(j['result']) ?? 'OK', note: _s(j['note']));
}

/// The owner's rating of a completed job. [tags] are codes (ON_TIME, EXPLAINED_WORK, FAIR_PRICE, CLEAN_WORK, POLITE).
class BookingReview {
  const BookingReview({required this.rating, this.tags = const [], this.comment, this.status = 'VISIBLE', this.at});
  final int rating;
  final List<String> tags;
  final String? comment;
  final String status;
  final DateTime? at;

  static BookingReview? maybe(Object? v) {
    if (v is! Map) return null;
    final j = _m(v);
    return BookingReview(
      rating: j['rating'] is int ? j['rating'] as int : 0,
      tags: [for (final t in (j['tags'] is List ? j['tags'] as List : const [])) '$t'],
      comment: _s(j['comment']),
      status: _s(j['status']) ?? 'VISIBLE',
      at: _d(j['at']),
    );
  }
}

/// The quick tags an owner can tap when rating a job, in the order the app shows them, with their English labels.
const reviewTagLabels = <String, String>{
  'ON_TIME': 'On time',
  'EXPLAINED_WORK': 'Explained the work',
  'FAIR_PRICE': 'Fair price',
  'CLEAN_WORK': 'Clean work',
  'POLITE': 'Polite',
};

class ProgressNote {
  const ProgressNote({required this.note, this.at});
  final String note;
  final DateTime? at;
}

/// A picture on a booking. [purpose] is REQUEST (the customer's, of the problem), BEFORE, INSPECTION, PROGRESS or AFTER (the
/// mechanic's); [by] is CUSTOMER, MECHANIC or ADMIN. [url] is a server path that needs the signed-in token.
class BookingPhoto {
  const BookingPhoto({required this.id, required this.url, required this.purpose, this.caption, required this.by, this.at});
  final String id;
  final String url;
  final String purpose;
  final String? caption;
  final String by;
  final DateTime? at;

  factory BookingPhoto.fromJson(Map<String, dynamic> j) =>
      BookingPhoto(id: _s(j['id']) ?? '', url: _s(j['url']) ?? '', purpose: _s(j['purpose']) ?? 'REQUEST', caption: _s(j['caption']), by: _s(j['by']) ?? 'CUSTOMER', at: _d(j['at']));
}

class BookingDetail {
  const BookingDetail({
    required this.id,
    required this.bookingNo,
    required this.status,
    required this.scheduledStart,
    required this.slotLabel,
    required this.serviceAddress,
    required this.tractorName,
    this.tractorRegistration,
    required this.services,
    required this.customer,
    required this.mechanic,
    required this.quote,
    required this.parts,
    required this.invoice,
    required this.payment,
    required this.timeline,
    this.completionCode,
    this.cancellationReason,
    this.cancelledBy,
    this.workSummary,
    this.serviceLat,
    this.serviceLng,
    this.requestKind = 'SERVICING',
    this.requestLabel = 'Tractor servicing',
    this.customerNotes,
    this.tractor,
    this.technicalSheet,
    this.tractorIntelligence,
    this.mechanicConfirmedAt,
    this.mechanicConfirmNote,
    this.hasQuote = true,
    this.tracker,
    this.estimates = const [],
    this.inspectionStartedAt,
    this.inspectionSummary,
    this.faultyComponents = const [],
    this.progress = const [],
    this.workStartedAt,
    this.photos = const [],
    this.photoPurposes = const [],
    this.canAddPhotos = false,
    this.inspectionChecklist = const [],
    this.review,
    this.canReview = false,
    this.liveLocation,
  });

  /// Where the mechanic is, while on the way (null otherwise or when the phone has not reported for a while).
  final LiveLocation? liveLocation;

  /// The mechanic's inspection checklist (empty when they did not use it).
  final List<ChecklistEntry> inspectionChecklist;

  /// The owner's rating of the job, once given.
  final BookingReview? review;

  /// For the customer: the job is completed and not rated yet.
  final bool canReview;

  final String id;
  final String bookingNo;
  final String status;
  final DateTime? scheduledStart;
  final String slotLabel;
  final String serviceAddress;
  final double? serviceLat;
  final double? serviceLng;
  final String tractorName;
  final String? tractorRegistration;
  final List<String> services;
  final PersonRef? customer;
  final PersonRef? mechanic;
  final MoneyDoc? quote;
  final List<ExtraPart> parts;
  final MoneyDoc? invoice;
  final PaymentInfo? payment;
  final List<TimelineEntry> timeline;
  final String? completionCode;
  final String? cancellationReason;
  final String? cancelledBy;
  final String? workSummary;
  final String requestKind;
  final String requestLabel;
  final String? customerNotes;
  final JobTractor? tractor;

  /// Only sent to the mechanic and the admin, never to the customer.
  final TechnicalSheet? technicalSheet;

  /// The tractor's digital profile (specifications, oil and coolant, filters, reminders, history). Only sent to the
  /// mechanic and the admin, never to the customer.
  final TractorProfile? tractorIntelligence;
  final DateTime? mechanicConfirmedAt;
  final String? mechanicConfirmNote;

  /// False for a direct request: nothing was priced yet, so the mechanic's approved estimate sets the price.
  final bool hasQuote;

  final Tracker? tracker;
  final List<Estimate> estimates;
  final DateTime? inspectionStartedAt;
  final String? inspectionSummary;
  final List<FaultyComponent> faultyComponents;
  final List<ProgressNote> progress;

  /// When the work itself began (null while the mechanic is still inspecting or waiting for an answer).
  final DateTime? workStartedAt;

  /// Every picture on the booking, oldest first.
  final List<BookingPhoto> photos;

  /// For the mechanic: the picture purposes that are open right now (BEFORE, INSPECTION, PROGRESS, AFTER). The server decides.
  final List<String> photoPurposes;

  /// For the customer: whether they can still add pictures of the problem.
  final bool canAddPhotos;

  /// The estimate the customer still has to answer, if any.
  Estimate? get waitingEstimate {
    for (final e in estimates) {
      if (e.isWaiting) return e;
    }
    return null;
  }

  /// True once the mechanic has written down anything they found.
  bool get hasFindings => (inspectionSummary?.isNotEmpty ?? false) || faultyComponents.isNotEmpty || inspectionChecklist.isNotEmpty;

  bool get hasInspection => inspectionStartedAt != null || hasFindings;

  String get title => services.isEmpty ? requestLabel : services.join(', ');

  List<ExtraPart> get proposedParts => [for (final p in parts) if (p.status == 'PROPOSED') p];
  List<ExtraPart> get approvedParts => [for (final p in parts) if (p.status == 'APPROVED') p];

  factory BookingDetail.fromJson(Map<String, dynamic> j) {
    final tractor = _m(j['tractor']);
    final cancel = j['cancellation'];
    return BookingDetail(
      id: j['id'] as String,
      bookingNo: j['bookingNo'] as String,
      status: j['status'] as String,
      scheduledStart: _d(j['scheduledStart']),
      slotLabel: _s(_m(j['timeSlot'])['label']) ?? '',
      serviceAddress: _s(j['serviceAddress']) ?? '',
      serviceLat: (j['serviceLat'] as num?)?.toDouble(),
      serviceLng: (j['serviceLng'] as num?)?.toDouble(),
      tractorName: _s(tractor['displayName']) ?? '',
      tractorRegistration: _s(tractor['registrationNumber']),
      services: [for (final s in _l(j['services'])) _s(s['name']) ?? ''],
      customer: PersonRef.maybe(j['customer']),
      mechanic: PersonRef.maybe(j['mechanic']),
      quote: MoneyDoc.maybe(j['quote']),
      parts: [for (final p in _l(j['parts'])) ExtraPart.fromJson(p)],
      invoice: MoneyDoc.maybe(j['invoice'], numberKey: 'invoiceNo'),
      payment: PaymentInfo.maybe(j['payment']),
      timeline: [for (final t in _l(j['timeline'])) TimelineEntry.fromJson(t)],
      completionCode: _s(j['completionCode']),
      cancellationReason: cancel is Map ? _s(cancel['reason']) : null,
      cancelledBy: cancel is Map ? _s(cancel['by']) : null,
      workSummary: _s(_m(j['job'])['workSummary']),
      requestKind: _s(j['requestKind']) ?? 'SERVICING',
      requestLabel: _s(j['requestLabel']) ?? 'Tractor servicing',
      customerNotes: _s(j['customerNotes']),
      tractor: tractor.isEmpty ? null : JobTractor.fromJson(tractor),
      technicalSheet: TechnicalSheet.maybe(j['technicalSheet']),
      tractorIntelligence: TractorProfile.maybe(j['tractorIntelligence']),
      mechanicConfirmedAt: _d(_m(j['job'])['mechanicConfirmedAt']),
      mechanicConfirmNote: _s(_m(j['job'])['mechanicConfirmNote']),
      hasQuote: j['quote'] is Map,
      tracker: Tracker.maybe(j['tracker']),
      estimates: [for (final e in _l(j['estimates'])) Estimate.fromJson(e)],
      inspectionStartedAt: _d(_m(j['job'])['inspectionStartedAt']),
      inspectionSummary: _s(_m(j['job'])['inspectionSummary']),
      faultyComponents: [for (final c in _l(_m(j['job'])['faultyComponents'])) FaultyComponent(component: _s(c['component']) ?? '', note: _s(c['note']))],
      progress: [for (final p in _l(_m(j['job'])['progress'])) ProgressNote(note: _s(p['note']) ?? '', at: _d(p['at']))],
      workStartedAt: _d(_m(j['job'])['startedAt']),
      photos: [for (final p in _l(j['photos'])) BookingPhoto.fromJson(p)],
      photoPurposes: [for (final p in (j['photoPurposes'] is List ? j['photoPurposes'] as List : const [])) '$p'],
      canAddPhotos: j['canAddPhotos'] == true,
      inspectionChecklist: [for (final c in _l(_m(j['job'])['inspectionChecklist'])) ChecklistEntry.fromJson(c)],
      review: BookingReview.maybe(j['review']),
      canReview: j['canReview'] == true,
      liveLocation: LiveLocation.maybe(_m(j['job'])['liveLocation']),
    );
  }
}

class Page<T> {
  const Page(this.items, this.nextCursor);
  final List<T> items;
  final String? nextCursor;
}
