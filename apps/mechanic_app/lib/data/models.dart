class Offer {
  const Offer({
    required this.id,
    required this.bookingId,
    required this.bookingNo,
    required this.expiresAt,
    required this.scheduledStart,
    required this.slotLabel,
    required this.services,
    required this.tractorName,
    required this.serviceAddress,
    this.distanceKm,
    this.jobValue,
  });
  final String id;
  final String bookingId;
  final String bookingNo;
  final DateTime expiresAt;
  final DateTime? scheduledStart;
  final String slotLabel;
  final List<String> services;
  final String tractorName;
  final String serviceAddress;
  final double? distanceKm;
  final String? jobValue;

  factory Offer.fromJson(Map<String, dynamic> j) => Offer(
    id: j['id'] as String,
    bookingId: j['bookingId'] as String,
    bookingNo: j['bookingNo'] as String,
    expiresAt: DateTime.parse(j['expiresAt'] as String).toLocal(),
    scheduledStart: j['scheduledStart'] is String
        ? DateTime.parse(j['scheduledStart'] as String).toLocal()
        : null,
    slotLabel: j['slotLabel']?.toString() ?? '',
    services: [
      for (final s in (j['services'] as List? ?? const [])) s.toString(),
    ],
    tractorName: j['tractorName']?.toString() ?? 'Tractor',
    serviceAddress: j['serviceAddress']?.toString() ?? '',
    distanceKm: (j['distanceKm'] as num?)?.toDouble(),
    jobValue: j['jobValue']?.toString(),
  );
}

class Category {
  const Category({required this.id, required this.name});
  final String id;
  final String name;
}

class ServiceArea {
  const ServiceArea({
    required this.label,
    required this.centerLat,
    required this.centerLng,
    required this.radiusKm,
  });
  final String label;
  final double centerLat;
  final double centerLng;
  final int radiusKm;
}

class MechanicProfile {
  const MechanicProfile({
    required this.fullName,
    this.phone,
    this.villageTown,
    this.district,
    this.state,
    this.pincode,
    this.experienceYears,
    this.workshopName,
    this.workshopAddress,
    required this.approvalStatus,
    this.rejectionReason,
    this.suspensionReason,
    required this.isAvailable,
    required this.ratingAvg,
    required this.ratingCount,
    required this.jobsCompleted,
    required this.skills,
    this.serviceArea,
    this.photoUrl,
  });
  final String fullName;
  final String? phone;
  final String? photoUrl;
  final String? villageTown;
  final String? district;
  final String? state;
  final String? pincode;
  final int? experienceYears;
  final String? workshopName;
  final String? workshopAddress;
  final String approvalStatus;
  final String? rejectionReason;
  final String? suspensionReason;
  final bool isAvailable;
  final String ratingAvg;
  final int ratingCount;
  final int jobsCompleted;
  final List<Category> skills;
  final ServiceArea? serviceArea;

  bool get approved => approvalStatus == 'APPROVED';
  bool get profileComplete => skills.isNotEmpty && serviceArea != null;

  factory MechanicProfile.fromJson(Map<String, dynamic> j) {
    final area = j['serviceArea'];
    return MechanicProfile(
      fullName: j['fullName']?.toString() ?? '',
      phone: j['phone']?.toString(),
      photoUrl: j['photoUrl']?.toString(),
      villageTown: j['villageTown']?.toString(),
      district: j['district']?.toString(),
      state: j['state']?.toString(),
      pincode: j['pincode']?.toString(),
      experienceYears: (j['experienceYears'] as num?)?.toInt(),
      workshopName: j['workshopName']?.toString(),
      workshopAddress: j['workshopAddress']?.toString(),
      approvalStatus: j['approvalStatus']?.toString() ?? 'PENDING',
      rejectionReason: j['rejectionReason']?.toString(),
      suspensionReason: j['suspensionReason']?.toString(),
      isAvailable: j['isAvailable'] == true,
      ratingAvg: j['ratingAvg']?.toString() ?? '0',
      ratingCount: (j['ratingCount'] as num?)?.toInt() ?? 0,
      jobsCompleted: (j['jobsCompleted'] as num?)?.toInt() ?? 0,
      skills: [
        for (final s in (j['skills'] as List? ?? const []))
          Category(id: (s as Map)['id'] as String, name: s['name'] as String),
      ],
      serviceArea: area is Map
          ? ServiceArea(
              label: area['label'].toString(),
              centerLat: (area['centerLat'] as num).toDouble(),
              centerLng: (area['centerLng'] as num).toDouble(),
              radiusKm: (area['radiusKm'] as num).toInt(),
            )
          : null,
    );
  }
}

class LedgerEntry {
  const LedgerEntry({
    required this.entryType,
    required this.amount,
    this.bookingNo,
    this.memo,
    required this.occurredAt,
  });
  final String entryType;
  final String amount;
  final String? bookingNo;
  final String? memo;
  final DateTime? occurredAt;
}

class SettlementInfo {
  const SettlementInfo({
    required this.status,
    required this.netAmount,
    required this.direction,
    this.paidAt,
    this.payoutReference,
    required this.createdAt,
  });
  final String status;
  final String netAmount;
  final String direction;
  final DateTime? paidAt;
  final String? payoutReference;
  final DateTime? createdAt;
}

class Earnings {
  const Earnings({
    required this.jobsCompleted,
    required this.balance,
    required this.unsettledBalance,
    required this.totalEarned,
    required this.totalCommission,
    required this.entries,
    required this.settlements,
  });
  final int jobsCompleted;
  final String balance;
  final String unsettledBalance;
  final String totalEarned;
  final String totalCommission;
  final List<LedgerEntry> entries;
  final List<SettlementInfo> settlements;

  factory Earnings.fromJson(Map<String, dynamic> j) {
    DateTime? d(Object? v) =>
        v is String ? DateTime.tryParse(v)?.toLocal() : null;
    return Earnings(
      jobsCompleted: (j['jobsCompleted'] as num?)?.toInt() ?? 0,
      balance: j['balance']?.toString() ?? '0.00',
      unsettledBalance: j['unsettledBalance']?.toString() ?? '0.00',
      totalEarned: j['totalEarned']?.toString() ?? '0.00',
      totalCommission: j['totalCommission']?.toString() ?? '0.00',
      entries: [
        for (final e in (j['entries'] as List? ?? const []))
          LedgerEntry(
            entryType: (e as Map)['entryType'].toString(),
            amount: e['amount'].toString(),
            bookingNo: e['bookingNo']?.toString(),
            memo: e['memo']?.toString(),
            occurredAt: d(e['occurredAt']),
          ),
      ],
      settlements: [
        for (final s in (j['settlements'] as List? ?? const []))
          SettlementInfo(
            status: (s as Map)['status'].toString(),
            netAmount: s['netAmount'].toString(),
            direction: s['direction'].toString(),
            paidAt: d(s['paidAt']),
            payoutReference: s['payoutReference']?.toString(),
            createdAt: d(s['createdAt']),
          ),
      ],
    );
  }
}
