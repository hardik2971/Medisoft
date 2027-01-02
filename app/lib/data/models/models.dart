import 'package:cloud_firestore/cloud_firestore.dart';

import '../../core/utils/formatters.dart';

DateTime? _ts(dynamic v) => v is Timestamp ? v.toDate() : (v is DateTime ? v : null);
double _d(dynamic v) => v is num ? v.toDouble() : double.tryParse('${v ?? ''}') ?? 0;
int _i(dynamic v) => v is num ? v.toInt() : int.tryParse('${v ?? ''}') ?? 0;
String _s(dynamic v) => v?.toString() ?? '';
Timestamp? _toTs(DateTime? d) => d == null ? null : Timestamp.fromDate(d);

enum UserRole { superAdmin, admin, manager, mr }

UserRole roleFrom(String? s) => switch ((s ?? '').toLowerCase()) {
      'superadmin' => UserRole.superAdmin,
      'admin' => UserRole.admin,
      'manager' => UserRole.manager,
      _ => UserRole.mr,
    };

String roleLabel(UserRole r) => switch (r) {
      UserRole.superAdmin => 'Super Admin',
      UserRole.admin => 'Admin',
      UserRole.manager => 'Manager',
      UserRole.mr => 'Medical Rep',
    };

class AppUser {
  final String id;
  final String name;
  final String username;
  final String email;
  final String mobile;
  final UserRole role;
  final List<String> areaIds;
  final List<String> companyList;
  final bool active;

  const AppUser({
    required this.id,
    required this.name,
    required this.username,
    required this.email,
    required this.mobile,
    required this.role,
    required this.areaIds,
    required this.companyList,
    required this.active,
  });

  bool get isAdmin => role == UserRole.admin || role == UserRole.superAdmin;
  bool get canSeeAll => isAdmin || role == UserRole.manager;

  factory AppUser.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    return AppUser(
      id: d.id,
      name: _s(m['name']),
      username: _s(m['username']),
      email: _s(m['email']),
      mobile: _s(m['mobile']),
      role: roleFrom(m['role']),
      areaIds: List<String>.from(m['areaIds'] ?? const []),
      companyList: List<String>.from(m['companyList'] ?? const []),
      active: m['active'] != false,
    );
  }
}

class Area {
  final String id;
  final String name;
  final int targetDoctors;
  final bool active;
  const Area({required this.id, required this.name, this.targetDoctors = 0, this.active = true});

  factory Area.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    return Area(id: d.id, name: _s(m['name']), targetDoctors: _i(m['targetDoctors']), active: m['active'] != false);
  }

  Map<String, dynamic> toMap() => {
        'name': name,
        'nameLower': name.toLowerCase(),
        'targetDoctors': targetDoctors,
        'active': active,
        'updatedAt': FieldValue.serverTimestamp(),
      };
}

class GeoPoint2 {
  final double lat;
  final double lng;
  const GeoPoint2(this.lat, this.lng);
}

class CallScheduleRule {
  /// Multi-select weeks: subset of ['every', '1', '2', '3', '4', 'last']
  final List<String> weeks;

  /// ISO weekdays: 1 (Mon) .. 7 (Sun)
  final List<int> days;

  const CallScheduleRule({this.weeks = const ['every'], this.days = const []});

  static const weekOptions = <(String key, String shortLabel, String fullLabel)>[
    ('every', 'Every wk', 'Every week'),
    ('1', '1st wk', '1st week'),
    ('2', '2nd wk', '2nd week'),
    ('3', '3rd wk', '3rd week'),
    ('4', '4th wk', '4th week'),
    ('last', 'Last wk', 'Last week'),
  ];

  static const _weekOrder = ['every', '1', '2', '3', '4', 'last'];

  static const dayOptions = <(int iso, String shortLabel)>[
    (DateTime.monday, 'Mon'),
    (DateTime.tuesday, 'Tue'),
    (DateTime.wednesday, 'Wed'),
    (DateTime.thursday, 'Thu'),
    (DateTime.friday, 'Fri'),
    (DateTime.saturday, 'Sat'),
    (DateTime.sunday, 'Sun'),
  ];

  static List<String> normalizeWeeks(Iterable<String> raw) {
    final set = raw.map((e) => e.toLowerCase()).where((e) => _weekOrder.contains(e)).toSet();
    if (set.contains('every')) return const ['every'];
    return [for (final k in _weekOrder) if (set.contains(k)) k];
  }

  factory CallScheduleRule.fromMap(Map m) {
    final rawWeeks = m['weeks'];
    List<String> parsedWeeks;
    if (rawWeeks is List && rawWeeks.isNotEmpty) {
      parsedWeeks = normalizeWeeks(rawWeeks.map(_s));
    } else {
      final w = _s(m['week']).toLowerCase();
      parsedWeeks = w.isNotEmpty ? normalizeWeeks([w]) : const ['every'];
    }
    if (parsedWeeks.isEmpty) parsedWeeks = const ['every'];
    final rawDays = (m['days'] as List? ?? const []).map(_i).where((d) => d >= 1 && d <= 7).toSet().toList()..sort();
    return CallScheduleRule(weeks: parsedWeeks, days: rawDays);
  }

  Map<String, dynamic> toMap() {
    final w = normalizeWeeks(weeks);
    return {
      'weeks': w,
      if (w.isNotEmpty) 'week': w.first,
      'days': ([...days.toSet()]..sort()),
    };
  }

  bool matchesDate(DateTime date) {
    if (!days.contains(date.weekday) || weeks.isEmpty) return false;
    if (weeks.contains('every')) return true;
    final occ = '${(date.day - 1) ~/ 7 + 1}';
    final isLast = date.add(const Duration(days: 7)).month != date.month;
    for (final w in weeks) {
      if (w == 'last' && isLast) return true;
      if (w == occ) return true;
    }
    return false;
  }

  String get weekLabel {
    final w = normalizeWeeks(weeks);
    if (w.isEmpty) return 'Select week(s)';
    if (w.length == 1) return weekOptions.firstWhere((e) => e.$1 == w.first).$3;
    final short = [
      for (final k in w)
        weekOptions.firstWhere((e) => e.$1 == k).$2.replaceAll(' wk', ''),
    ].join(', ');
    return '$short wk';
  }

  String get summary {
    if (weeks.isEmpty) return 'Select week(s)';
    if (days.isEmpty) return '$weekLabel · Select day(s)';
    final sorted = [...days.toSet()]..sort();
    final dayNames = [for (final d in sorted) dayOptions.firstWhere((o) => o.$1 == d).$2].join(', ');
    return '$weekLabel · $dayNames';
  }
}

class Doctor {
  final String id;
  final String name;
  final String mobile;
  final String degree;
  final String speciality;
  final String address;
  final String areaId;
  final String areaName;
  final int opdCount;
  final DateTime? birthDate;
  final DateTime? anniversaryDate;
  final String location;
  final String email;
  final String relatedPartyId;
  final String relatedPartyName;
  final List<String> relatedPartyIds;
  final List<String> relatedPartyNames;
  final String certificatePhoto;
  final String letterheadPhoto;
  final List<CallScheduleRule> callSchedule;
  final String callNote;
  final double commissionPct;
  final String rewardMode; // 'pct' | 'biz'
  final String mrId;
  final String createdBy;
  final bool active;
  final DateTime? lastVisitAt;
  final int visitCount;

  const Doctor({
    this.id = '',
    required this.name,
    this.mobile = '',
    this.degree = '',
    this.speciality = '',
    this.address = '',
    required this.areaId,
    required this.areaName,
    this.opdCount = 0,
    this.birthDate,
    this.anniversaryDate,
    this.location = '',
    this.email = '',
    this.relatedPartyId = '',
    this.relatedPartyName = '',
    this.relatedPartyIds = const [],
    this.relatedPartyNames = const [],
    this.certificatePhoto = '',
    this.letterheadPhoto = '',
    this.callSchedule = const [],
    this.callNote = '',
    this.commissionPct = 0,
    this.rewardMode = 'pct',
    this.mrId = '',
    this.createdBy = '',
    this.active = true,
    this.lastVisitAt,
    this.visitCount = 0,
  });

  bool isCallDueOn(DateTime date) => callSchedule.any((r) => r.matchesDate(date));
  bool get isCallDueToday => isCallDueOn(DateTime.now());
  String get callScheduleSummary => callSchedule.where((r) => r.weeks.isNotEmpty && r.days.isNotEmpty).map((r) => r.summary).join(' · ');

  factory Doctor.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    final rawSchedule = (m['callSchedule'] as List? ?? const [])
        .whereType<Map>()
        .map(CallScheduleRule.fromMap)
        .where((r) => r.weeks.isNotEmpty && r.days.isNotEmpty)
        .toList();
    return Doctor(
      id: d.id,
      name: _s(m['name']),
      mobile: _s(m['mobile']),
      degree: _s(m['degree']),
      speciality: _s(m['speciality']),
      address: _s(m['address']),
      areaId: _s(m['areaId']),
      areaName: _s(m['areaName']),
      opdCount: _i(m['opdCount']),
      birthDate: _ts(m['birthDate']),
      anniversaryDate: _ts(m['anniversaryDate']),
      location: _s(m['location']),
      email: _s(m['email']),
      relatedPartyId: _s(m['relatedPartyId']),
      relatedPartyName: _s(m['relatedPartyName']),
      relatedPartyIds: List<String>.from(m['relatedPartyIds'] ?? const []),
      relatedPartyNames: List<String>.from(m['relatedPartyNames'] ?? const []),
      certificatePhoto: _s(m['certificatePhoto']),
      letterheadPhoto: _s(m['letterheadPhoto']),
      callSchedule: rawSchedule,
      callNote: _s(m['callNote']),
      commissionPct: _d(m['commissionPct']),
      rewardMode: _s(m['rewardMode']) == 'biz' ? 'biz' : 'pct',
      mrId: _s(m['mrId']),
      createdBy: _s(m['createdBy']),
      active: m['active'] != false,
      lastVisitAt: _ts(m['lastVisitAt']),
      visitCount: _i(m['visitCount']),
    );
  }

  Map<String, dynamic> toMap() => {
        'name': name,
        'nameLower': name.toLowerCase(),
        'mobile': mobile,
        'degree': degree,
        'speciality': speciality,
        'address': address,
        'areaId': areaId,
        'areaName': areaName,
        'opdCount': opdCount,
        'birthDate': _toTs(birthDate),
        'anniversaryDate': _toTs(anniversaryDate),
        'location': location,
        'email': email,
        'relatedPartyId': relatedPartyId,
        'relatedPartyName': relatedPartyName,
        'relatedPartyIds': relatedPartyIds,
        'relatedPartyNames': relatedPartyNames,
        'certificatePhoto': certificatePhoto,
        'letterheadPhoto': letterheadPhoto,
        'callSchedule': [for (final r in callSchedule) if (r.weeks.isNotEmpty && r.days.isNotEmpty) r.toMap()],
        'callNote': callNote,
        'commissionPct': commissionPct,
        'rewardMode': rewardMode,
        'active': active,
        'updatedAt': FieldValue.serverTimestamp(),
      };
}

class Visit {
  final String id;
  final String doctorId;
  final String doctorName;
  final String areaName;
  final String mrId;
  final String mrName;
  final DateTime visitAt;
  final String note;
  final bool isOtherDoctor;
  final List<String> productsDetailed;

  const Visit({
    this.id = '',
    required this.doctorId,
    required this.doctorName,
    required this.areaName,
    required this.mrId,
    required this.mrName,
    required this.visitAt,
    this.note = '',
    this.isOtherDoctor = false,
    this.productsDetailed = const [],
  });

  factory Visit.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    return Visit(
      id: d.id,
      doctorId: _s(m['doctorId']),
      doctorName: _s(m['doctorName']),
      areaName: _s(m['areaName']),
      mrId: _s(m['mrId']),
      mrName: _s(m['mrName']),
      visitAt: _ts(m['visitAt']) ?? DateTime.now(),
      note: _s(m['note']),
      isOtherDoctor: m['isOtherDoctor'] == true,
      productsDetailed: List<String>.from(m['productsDetailed'] ?? const []),
    );
  }

  Map<String, dynamic> toMap() => {
        'doctorId': doctorId,
        'doctorName': doctorName,
        'areaName': areaName,
        'mrId': mrId,
        'mrName': mrName,
        'visitAt': Timestamp.fromDate(visitAt),
        'note': note,
        'isOtherDoctor': isOtherDoctor,
        'productsDetailed': productsDetailed,
        'createdAt': FieldValue.serverTimestamp(),
      };
}

class TpDoctor {
  final String doctorId;
  final String doctorName;
  final String areaId;
  final String areaName;
  final bool visited;
  const TpDoctor({required this.doctorId, required this.doctorName, required this.areaId, required this.areaName, this.visited = false});

  factory TpDoctor.fromMap(Map<String, dynamic> m) => TpDoctor(
        doctorId: _s(m['doctorId']),
        doctorName: _s(m['doctorName']),
        areaId: _s(m['areaId']),
        areaName: _s(m['areaName']),
        visited: m['visited'] == true,
      );

  Map<String, dynamic> toMap() => {'doctorId': doctorId, 'doctorName': doctorName, 'areaId': areaId, 'areaName': areaName, 'visited': visited};
}

/// One document per MR per day: `tourPlans/{mrId}_{yyyy-MM-dd}`.
class TourPlanDay {
  final String id;
  final String mrId;
  final String mrName;
  final String dateKey;
  final String monthKey;
  final DateTime date;
  final List<String> areaIds;
  final List<String> areaNames;
  final List<TpDoctor> doctors;
  final String note;

  const TourPlanDay({
    this.id = '',
    required this.mrId,
    required this.mrName,
    required this.dateKey,
    required this.monthKey,
    required this.date,
    required this.areaIds,
    required this.areaNames,
    required this.doctors,
    this.note = '',
  });

  factory TourPlanDay.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    return TourPlanDay(
      id: d.id,
      mrId: _s(m['mrId']),
      mrName: _s(m['mrName']),
      dateKey: _s(m['dateKey']),
      monthKey: _s(m['monthKey']),
      date: _ts(m['date']) ?? DateTime.now(),
      areaIds: List<String>.from(m['areaIds'] ?? const []),
      areaNames: List<String>.from(m['areaNames'] ?? const []),
      doctors: ((m['doctors'] as List?) ?? const []).map((e) => TpDoctor.fromMap(Map<String, dynamic>.from(e))).toList(),
      note: _s(m['note']),
    );
  }

  Map<String, dynamic> toMap() => {
        'mrId': mrId,
        'mrName': mrName,
        'dateKey': dateKey,
        'monthKey': monthKey,
        'date': Timestamp.fromDate(date),
        'areaIds': areaIds,
        'areaNames': areaNames,
        'doctorIds': doctors.map((e) => e.doctorId).toList(),
        'doctors': doctors.map((e) => e.toMap()).toList(),
        'note': note,
        'updatedAt': FieldValue.serverTimestamp(),
      };
}

/// Party / order rate type. Firestore values: "net", "retail" (shown as PTR), "pts", "custom" (shown as Prev rate).
enum RateType { net, retail, pts, custom }

RateType rateTypeFrom(dynamic v) => switch ('${v ?? ''}'.toLowerCase()) {
      'retail' || 'ptr' => RateType.retail,
      'pts' => RateType.pts,
      'custom' || 'new' || 'new rate' || 'prev' || 'prev rate' => RateType.custom,
      _ => RateType.net,
    };

extension RateTypeX on RateType {
  /// Short label: Net / PTR / PTS / Prev rate.
  String get short => switch (this) {
        RateType.net => 'Net',
        RateType.retail => 'PTR',
        RateType.pts => 'PTS',
        RateType.custom => 'Prev rate',
      };
  String get label => switch (this) {
        RateType.net => 'Net rate',
        RateType.retail => 'PTR',
        RateType.pts => 'PTS',
        RateType.custom => 'Prev rate',
      };
}

/// Parses a scheme like "10+1" → (buy: 10, free: 1). Returns null when empty/invalid.
({int buy, int free})? parseScheme(String s) {
  final m = RegExp(r'^\s*(\d+)\s*\+\s*(\d+)\s*$').firstMatch(s);
  if (m == null) return null;
  final buy = int.parse(m.group(1)!), free = int.parse(m.group(2)!);
  return buy > 0 ? (buy: buy, free: free) : null;
}

/// Free qty the scheme gives for [qty] (same formula as the server).
int schemeFreeFor(String scheme, int qty) {
  final s = parseScheme(scheme);
  return s == null ? 0 : (qty ~/ s.buy) * s.free;
}

class Party {
  final String id;
  final String name;
  final String contactPerson;
  final String mobile;
  final String address;
  final String areaId;
  final String areaName;
  final double discountPct;
  final String gstNo;
  final String panNo;
  final String dlNo1;
  final String dlNo2;
  final RateType rateType;
  final String scheme; // e.g. "10+1", empty = none
  final String approval; // pending / approved / rejected (missing = approved)
  final String partyType; // medical / doctor / hospital
  final String taxCategory; // retail_party / tax_party / retail_bank
  final String relatedDoctorId;
  final String relatedDoctorName;
  final String mrId;
  final String mrName;
  final double outstanding;
  final DateTime? lastOrderAt;
  final bool active;

  const Party({
    this.id = '',
    required this.name,
    this.contactPerson = '',
    this.mobile = '',
    this.address = '',
    this.areaId = '',
    this.areaName = '',
    this.discountPct = 0,
    this.gstNo = '',
    this.panNo = '',
    this.dlNo1 = '',
    this.dlNo2 = '',
    this.rateType = RateType.net,
    this.scheme = '',
    this.approval = 'approved',
    this.partyType = 'Medical',
    this.taxCategory = 'retail_party',
    this.relatedDoctorId = '',
    this.relatedDoctorName = '',
    this.mrId = '',
    this.mrName = '',
    this.outstanding = 0,
    this.lastOrderAt,
    this.active = true,
  });

  bool get isPending => approval == 'pending';
  bool get isRejected => approval == 'rejected';
  bool get canOrder => !isRejected;

  factory Party.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    final appr = _s(m['approval']);
    return Party(
      id: d.id,
      name: _s(m['name']),
      contactPerson: _s(m['contactPerson']),
      mobile: _s(m['mobile']),
      address: _s(m['address']),
      areaId: _s(m['areaId']),
      areaName: _s(m['areaName']),
      discountPct: _d(m['discountPct']),
      gstNo: _s(m['gstNo']),
      panNo: _s(m['panNo']),
      dlNo1: _s(m['dlNo1']),
      dlNo2: _s(m['dlNo2']),
      rateType: rateTypeFrom(m['rateType']),
      scheme: _s(m['scheme']).trim(),
      approval: appr == 'pending' || appr == 'rejected' ? appr : 'approved',
      partyType: _s(m['partyType']).isEmpty ? 'Medical' : _s(m['partyType']),
      taxCategory: _s(m['gstNo']).isNotEmpty
          ? 'tax_party'
          : (const ['retail_party', 'tax_party', 'retail_bank'].contains(_s(m['taxCategory'])) ? _s(m['taxCategory']) : 'retail_party'),
      relatedDoctorId: _s(m['relatedDoctorId']),
      relatedDoctorName: _s(m['relatedDoctorName']),
      mrId: _s(m['mrId']),
      mrName: _s(m['mrName']),
      outstanding: _d(m['outstanding']),
      lastOrderAt: _ts(m['lastOrderAt']),
      active: m['active'] != false,
    );
  }

  /// Fields an MR may change. `name` is intentionally excluded on edit (per spec: "Edit party – not party name").
  /// `approval` is decided by the repository (see [Repo.saveParty]).
  Map<String, dynamic> toMap({bool includeName = true}) => {
        if (includeName) 'name': name,
        if (includeName) 'nameLower': name.toLowerCase(),
        'contactPerson': contactPerson,
        'mobile': mobile,
        'address': address,
        'areaId': areaId,
        'areaName': areaName,
        'discountPct': discountPct,
        'gstNo': gstNo.toUpperCase(),
        'panNo': panNo.toUpperCase(),
        'dlNo1': dlNo1,
        'dlNo2': dlNo2,
        'rateType': rateType.name,
        'scheme': scheme,
        'partyType': partyType,
        'taxCategory': gstNo.trim().isNotEmpty ? 'tax_party' : taxCategory,
        'relatedDoctorId': relatedDoctorId,
        'relatedDoctorName': relatedDoctorName,
        'mrId': mrId,
        'mrName': mrName,
        'active': active,
        'updatedAt': FieldValue.serverTimestamp(),
      };
}

class Product {
  final String id;
  final String name;
  final String category;
  final String company;
  final String packing;
  final String hsn;
  final String drugName;
  final double mrp;
  final double ptr; // price to retailer
  final double pts; // price to stockist
  final double netRate;
  final double gstPct; // sale GST
  final double purchaseRate;
  final double purchaseGstPct;
  final double retailMarginPct;
  final double wholesaleMarginPct;
  final double landingCost;
  final double discountPct;
  final int batchCount;
  final DateTime? lastPurchaseAt;
  final int stock;
  final bool active;
  final bool saleBlocked;
  final List<String> blockedMrIds;
  final List<String> images;

  const Product({
    this.id = '',
    required this.name,
    this.category = 'Allopathic',
    this.company = '',
    this.packing = '',
    this.hsn = '',
    this.drugName = '',
    this.mrp = 0,
    this.ptr = 0,
    this.pts = 0,
    this.netRate = 0,
    this.gstPct = 12,
    this.purchaseRate = 0,
    this.purchaseGstPct = 12,
    this.retailMarginPct = 23.81,
    this.wholesaleMarginPct = 10,
    this.landingCost = 0,
    this.discountPct = 0,
    this.batchCount = 0,
    this.lastPurchaseAt,
    this.stock = 0,
    this.active = true,
    this.saleBlocked = false,
    this.blockedMrIds = const [],
    this.images = const [],
  });

  double rateFor(RateType t) => switch (t) { RateType.net => netRate, RateType.retail => ptr, RateType.pts => pts, RateType.custom => mrp };

  factory Product.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    return Product(
      id: d.id,
      name: _s(m['name']),
      category: _s(m['category']),
      company: _s(m['company']),
      packing: _s(m['packing']),
      hsn: _s(m['hsn']),
      drugName: _s(m['drugName']).isNotEmpty
          ? _s(m['drugName'])
          : (_s(m['composition']).isNotEmpty ? _s(m['composition']) : _s(m['contents'])),
      mrp: _d(m['mrp']),
      ptr: _d(m['ptr']),
      pts: _d(m['pts']),
      netRate: _d(m['netRate']),
      gstPct: _d(m['gstPct']),
      purchaseRate: _d(m['purchaseRate']),
      purchaseGstPct: m['purchaseGstPct'] == null ? _d(m['gstPct']) : _d(m['purchaseGstPct']),
      retailMarginPct: m['retailMarginPct'] == null ? 23.81 : _d(m['retailMarginPct']),
      wholesaleMarginPct: m['wholesaleMarginPct'] == null ? 10 : _d(m['wholesaleMarginPct']),
      landingCost: _d(m['landingCost']),
      discountPct: _d(m['discountPct']),
      batchCount: _i(m['batchCount']),
      lastPurchaseAt: _ts(m['lastPurchaseAt']),
      stock: _i(m['stock']),
      active: m['active'] != false,
      saleBlocked: m['saleBlocked'] == true,
      blockedMrIds: List<String>.from(m['blockedMrIds'] ?? const []),
      images: [for (final s in (m['images'] as List?) ?? const []) if (_s(s).isNotEmpty) _s(s)],
    );
  }

  /// Stock is only written for new products (always 0) — afterwards purchase bills own it.
  Map<String, dynamic> toMap({bool includeStock = false}) => {
        'name': name,
        'nameLower': name.toLowerCase(),
        'category': category,
        'company': company,
        'packing': packing,
        'drugName': drugName,
        'mrp': mrp,
        'ptr': ptr,
        'pts': pts,
        'netRate': netRate,
        'gstPct': gstPct,
        'purchaseRate': purchaseRate,
        'purchaseGstPct': purchaseGstPct,
        'retailMarginPct': retailMarginPct,
        'wholesaleMarginPct': wholesaleMarginPct,
        'landingCost': landingCost,
        'discountPct': discountPct,
        if (includeStock) 'stock': stock,
        'active': active,
        'saleBlocked': saleBlocked,
        'blockedMrIds': blockedMrIds,
        if (images.isNotEmpty) 'images': images,
        'updatedAt': FieldValue.serverTimestamp(),
      };
}

class MrSaleRule {
  final String mode; // 'all' | 'onlySelected'
  final List<String> blockedProductIds;
  final List<String> allowedProductIds;
  final List<String> blockedCompanies;
  final List<String> allowedCompanies;
  final bool canGenerateBill;
  final bool canAdvanceStage;
  final bool allowCalculator;
  final String partyMode; // '' (unset) | 'own' | 'all' | 'selected'
  final List<String> allowedPartyIds;
  final bool showAllOutstanding;
  const MrSaleRule({
    this.mode = 'all',
    this.blockedProductIds = const [],
    this.allowedProductIds = const [],
    this.blockedCompanies = const [],
    this.allowedCompanies = const [],
    this.canGenerateBill = false,
    this.canAdvanceStage = false,
    this.allowCalculator = false,
    this.partyMode = '',
    this.allowedPartyIds = const [],
    this.showAllOutstanding = false,
  });

  factory MrSaleRule.fromMap(Map<String, dynamic> m) {
    final pm = _s(m['partyMode']);
    return MrSaleRule(
      mode: _s(m['mode']) == 'onlySelected' ? 'onlySelected' : 'all',
      blockedProductIds: List<String>.from(m['blockedProductIds'] ?? const []),
      allowedProductIds: List<String>.from(m['allowedProductIds'] ?? const []),
      blockedCompanies: List<String>.from(m['blockedCompanies'] ?? const []),
      allowedCompanies: List<String>.from(m['allowedCompanies'] ?? const []),
      canGenerateBill: m['canGenerateBill'] == true,
      canAdvanceStage: m['canAdvanceStage'] == true,
      allowCalculator: m['allowCalculator'] == true,
      partyMode: (pm == 'own' || pm == 'all' || pm == 'selected') ? pm : '',
      allowedPartyIds: List<String>.from(m['allowedPartyIds'] ?? const []),
      showAllOutstanding: m['showAllOutstanding'] == true,
    );
  }
}

const String kPartyDoctorPrefix = 'party_';

bool isPartyBackedDoctorId(String id) => id.startsWith(kPartyDoctorPrefix);

String unwrapPartyDoctorId(String id) => isPartyBackedDoctorId(id) ? id.substring(kPartyDoctorPrefix.length) : id;

Doctor partyAsDoctor(Party p) => Doctor(
      id: '$kPartyDoctorPrefix${p.id}',
      name: p.name,
      mobile: p.mobile,
      address: p.address,
      areaId: p.areaId,
      areaName: p.areaName,
      mrId: p.mrId,
      relatedPartyId: p.id,
      relatedPartyName: p.name,
      relatedPartyIds: [p.id],
      relatedPartyNames: [p.name],
      active: p.active,
    );

/// Combines [doctors] with active [parties] of type `Doctor` that are not already linked to a doctor record.
List<Doctor> mergeDoctorsWithDoctorParties(List<Doctor> doctors, List<Party> parties) {
  final docIds = {for (final d in doctors) d.id};
  final coveredPartyIds = <String>{
    for (final d in doctors) ...[
      if (d.relatedPartyId.isNotEmpty) d.relatedPartyId,
      ...d.relatedPartyIds,
    ],
    for (final p in parties)
      if (p.relatedDoctorId.isNotEmpty && docIds.contains(p.relatedDoctorId)) p.id,
  };
  final extra = [
    for (final p in parties)
      if (p.active && p.partyType.trim().toLowerCase() == 'doctor' && !coveredPartyIds.contains(p.id))
        partyAsDoctor(p),
  ];
  if (extra.isEmpty) return doctors;
  return [...doctors, ...extra]..sort((a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()));
}

class SaleControls {
  final String mode; // 'all' | 'onlySelected'
  final List<String> allowedProductIds;
  final List<String> blockedCompanies;
  final bool blockBelowMargin;
  final double minMarginPct;
  final Map<String, MrSaleRule> mrRules;

  const SaleControls({
    this.mode = 'all',
    this.allowedProductIds = const [],
    this.blockedCompanies = const [],
    this.blockBelowMargin = true,
    this.minMarginPct = 0,
    this.mrRules = const {},
  });

  factory SaleControls.fromMap(Map<String, dynamic> m) {
    final rawMr = (m['mrRules'] as Map?) ?? const {};
    final parsedMr = <String, MrSaleRule>{};
    rawMr.forEach((k, v) {
      if (v is Map) parsedMr[k.toString()] = MrSaleRule.fromMap(Map<String, dynamic>.from(v));
    });
    return SaleControls(
      mode: _s(m['mode']) == 'onlySelected' ? 'onlySelected' : 'all',
      allowedProductIds: List<String>.from(m['allowedProductIds'] ?? const []),
      blockedCompanies: List<String>.from(m['blockedCompanies'] ?? const []),
      blockBelowMargin: m['blockBelowMargin'] != false,
      minMarginPct: _d(m['minMarginPct']) < 0 ? 0.0 : _d(m['minMarginPct']),
      mrRules: parsedMr,
    );
  }

  /// Minimum allowed effective rate per unit over landing/purchase cost (or null if margin guard disabled/no cost).
  double? minAllowedRateFor(Product p, {Batch? batch}) {
    if (!blockBelowMargin) return null;
    final batchLanding = batch?.landingCost ?? 0;
    final batchPur = batch?.purchaseRate ?? 0;
    final cost = batchLanding > 0
        ? batchLanding
        : (p.landingCost > 0 ? p.landingCost : (batchPur > 0 ? batchPur : p.purchaseRate));
    if (cost <= 0) return null;
    return (cost * (1 + minMarginPct / 100) * 100).roundToDouble() / 100;
  }

  /// Whether [user] (admin or MR assigned to [d] via linked parties / mrId) may manage settlements/edits for [d].
  bool isDoctorAssigned(Doctor d, AppUser? user, List<Party> parties) {
    if (user == null) return false;
    if (user.isAdmin) return true;
    if (d.mrId == user.id) return true;
    final linkedIds = <String>{
      if (d.relatedPartyId.isNotEmpty) d.relatedPartyId,
      ...d.relatedPartyIds,
    };
    final linked = parties.where((p) => p.active && (linkedIds.contains(p.id) || p.relatedDoctorId == d.id)).toList();
    final meName = user.name.trim().toLowerCase();
    if (linked.any((p) => p.mrId == user.id || (p.mrId.isEmpty && meName.isNotEmpty && p.mrName.trim().toLowerCase() == meName))) return true;
    return linked.isEmpty && d.createdBy == user.id;
  }

  bool isProductAllowed(Product p, String? mrId) {
    if (!p.active || p.saleBlocked) return false;
    if (mrId != null && mrId.isNotEmpty && p.blockedMrIds.contains(mrId)) return false;
    final co = p.company.trim().toLowerCase();
    if (co.isNotEmpty && blockedCompanies.any((c) => c.trim().toLowerCase() == co)) return false;
    if (mode == 'onlySelected' && !allowedProductIds.contains(p.id)) return false;
    if (mrId != null && mrId.isNotEmpty && mrRules.containsKey(mrId)) {
      final r = mrRules[mrId]!;
      if (r.blockedProductIds.contains(p.id)) return false;
      if (co.isNotEmpty && r.blockedCompanies.any((c) => c.trim().toLowerCase() == co)) return false;
      if (r.mode == 'onlySelected') {
        final okProd = r.allowedProductIds.contains(p.id);
        final okCo = co.isNotEmpty && r.allowedCompanies.any((c) => c.trim().toLowerCase() == co);
        if (!okProd && !okCo) return false;
      }
    }
    return true;
  }

  bool isPartyAllowed(Party p, AppUser? user, {required bool forOrder}) {
    if (user == null || user.canSeeAll) return true;
    final r = mrRules[user.id];
    switch (r?.partyMode ?? '') {
      case 'all':
        return true;
      case 'own':
        return p.mrId == user.id;
      case 'selected':
        return r!.allowedPartyIds.contains(p.id);
      default:
        return forOrder ? true : (p.mrId.isEmpty || p.mrId == user.id);
    }
  }

  bool canViewAllOutstanding(AppUser? user) => user == null || user.canSeeAll || (mrRules[user.id]?.showAllOutstanding == true);

  bool canSeePartyOutstanding(Party p, AppUser? user) => canViewAllOutstanding(user) || p.mrId.isEmpty || p.mrId == user?.id;

  bool canUseCalculator(AppUser? user) => user?.isAdmin == true || (user != null && (mrRules[user.id]?.allowCalculator == true));
}

bool isMediportCompany(String company) => company.trim().toLowerCase().contains('mediport');

class OrderDraft {
  final String id;
  final String partyId;
  final String partyName;
  final String mrId;
  final RateType rateType;
  final bool ptrToNet;
  final String remarks;
  final List<OrderItem> items;
  final double estimatedTotal;
  final DateTime updatedAt;

  const OrderDraft({
    required this.id,
    required this.partyId,
    required this.partyName,
    this.mrId = '',
    this.rateType = RateType.net,
    this.ptrToNet = false,
    this.remarks = '',
    this.items = const [],
    this.estimatedTotal = 0,
    required this.updatedAt,
  });

  factory OrderDraft.fromMap(Map<String, dynamic> m) => OrderDraft(
        id: _s(m['id']),
        partyId: _s(m['partyId']),
        partyName: _s(m['partyName']),
        mrId: _s(m['mrId']),
        rateType: rateTypeFrom(m['rateType']),
        ptrToNet: m['ptrToNet'] == true,
        remarks: _s(m['remarks']),
        items: ((m['items'] as List?) ?? const []).whereType<Map>().map((e) => OrderItem.fromMap(Map<String, dynamic>.from(e))).toList(),
        estimatedTotal: _d(m['estimatedTotal']),
        updatedAt: m['updatedAtMs'] is num ? DateTime.fromMillisecondsSinceEpoch((m['updatedAtMs'] as num).toInt()) : (_ts(m['updatedAt']) ?? DateTime.now()),
      );

  Map<String, dynamic> toMap() => {
        'id': id,
        'partyId': partyId,
        'partyName': partyName,
        'mrId': mrId,
        'rateType': rateType.name,
        'ptrToNet': ptrToNet,
        'remarks': remarks,
        'items': items.map((e) => {...e.toMap(), 'mrp': e.mrp}).toList(),
        'estimatedTotal': estimatedTotal,
        'updatedAtMs': updatedAt.millisecondsSinceEpoch,
      };
}

/// Stock batch written by purchase bills (admin panel): `batches/{productId}__{batchNo}`. Read-only in the app.
class Batch {
  final String id;
  final String productId;
  final String productName;
  final String batchNo;
  final DateTime? expiry;
  final String expiryLabel;
  final double mrp;
  final double ptr;
  final double pts;
  final double netRate;
  final double purchaseRate;
  final double landingCost;
  final int stock;
  final String supplierName;
  final String archivedInFy;

  const Batch({
    required this.id,
    required this.productId,
    required this.productName,
    required this.batchNo,
    this.expiry,
    this.expiryLabel = '',
    this.mrp = 0,
    this.ptr = 0,
    this.pts = 0,
    this.netRate = 0,
    this.purchaseRate = 0,
    this.landingCost = 0,
    this.stock = 0,
    this.supplierName = '',
    this.archivedInFy = '',
  });

  double effectivePtr(Product p) {
    if (ptr > 0) return ptr;
    if (mrp > 0 && p.retailMarginPct > 0) {
      return double.parse((mrp * (1 - p.retailMarginPct / 100)).toStringAsFixed(2));
    }
    return p.ptr;
  }

  double effectivePts(Product p) {
    if (pts > 0) return pts;
    final ptrVal = effectivePtr(p);
    if (ptrVal > 0 && p.wholesaleMarginPct > 0) {
      return double.parse((ptrVal * (1 - p.wholesaleMarginPct / 100)).toStringAsFixed(2));
    }
    return p.pts;
  }

  double rateFor(RateType t, Product p) {
    return switch (t) {
      RateType.net => netRate > 0 ? netRate : p.netRate,
      RateType.retail => effectivePtr(p),
      RateType.pts => effectivePts(p),
      RateType.custom => mrp > 0 ? mrp : p.mrp,
    };
  }

  DateTime? get effectiveExpiry {
    if (expiry != null) return DateTime(expiry!.year, expiry!.month + 1, 0, 23, 59, 59);
    final m = RegExp(r'^(\d{1,2})\s*[/-]\s*(\d{2,4})$').firstMatch(expiryLabel.trim());
    if (m != null) {
      final mo = int.tryParse(m.group(1)!) ?? 0;
      var yr = int.tryParse(m.group(2)!) ?? 0;
      if (yr < 100) yr += 2000;
      if (mo >= 1 && mo <= 12) return DateTime(yr, mo + 1, 0, 23, 59, 59);
    }
    return null;
  }

  /// 2 = expired, 1 = near expiry (≤ 6 months), 0 = OK.
  int get expiryLevel {
    final e = effectiveExpiry;
    if (e == null) return 0;
    final now = DateTime.now();
    if (e.isBefore(now)) return 2;
    if (e.isBefore(DateTime(now.year, now.month + 6, now.day))) return 1;
    return 0;
  }

  String get expiryText => fmtExpiry(expiryLabel, expiry);
  double get value => stock * ptr;

  factory Batch.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    return Batch(
      id: d.id,
      productId: _s(m['productId']),
      productName: _s(m['productName']),
      batchNo: _s(m['batchNo']),
      expiry: _ts(m['expiry']),
      expiryLabel: _s(m['expiryLabel']),
      mrp: _d(m['mrp']),
      ptr: _d(m['ptr']),
      pts: _d(m['pts']),
      netRate: _d(m['netRate']),
      purchaseRate: _d(m['purchaseRate']),
      landingCost: _d(m['landingCost']),
      stock: _i(m['stock']),
      supplierName: _s(m['supplierName']),
      archivedInFy: _s(m['archivedInFy']),
    );
  }
}

int compareExpiry(Batch a, Batch b) => (a.effectiveExpiry ?? DateTime(9999)).compareTo(b.effectiveExpiry ?? DateTime(9999));

class OrderItem {
  final String productId;
  final String productName;
  final String packing;
  final int qty;
  final int free;
  final double rate;
  final bool customRate;
  final bool ptrToNet;
  final double discPct;
  final double gstPct;
  // Filled server-side when the order is billed (or pre-selected by batch).
  final String batchId;
  final String batchNo;
  final String expiry; // "MM/YY"
  final double mrp;
  final String hsn;
  final String mfg;
  final int shortQty;
  final List<({String batchId, int qty})> alloc;

  const OrderItem({
    required this.productId,
    required this.productName,
    this.packing = '',
    required this.qty,
    this.free = 0,
    required this.rate,
    this.customRate = false,
    this.ptrToNet = false,
    this.discPct = 0,
    this.gstPct = 0,
    this.batchId = '',
    this.batchNo = '',
    this.expiry = '',
    this.mrp = 0,
    this.hsn = '',
    this.mfg = '',
    this.shortQty = 0,
    this.alloc = const [],
  });

  double get gross => qty * rate;
  double get discount => gross * discPct / 100;
  double get taxable => gross - discount;
  double get gst => taxable * gstPct / 100;
  double get amount => taxable + gst;

  OrderItem copyWith({int? qty, int? free, double? rate, bool? customRate, bool? ptrToNet, double? discPct, String? batchId, String? batchNo, String? expiry, double? mrp}) => OrderItem(
        productId: productId,
        productName: productName,
        packing: packing,
        qty: qty ?? this.qty,
        free: free ?? this.free,
        rate: rate ?? this.rate,
        customRate: customRate ?? this.customRate,
        ptrToNet: ptrToNet ?? this.ptrToNet,
        discPct: discPct ?? this.discPct,
        gstPct: gstPct,
        batchId: batchId ?? this.batchId,
        batchNo: batchNo ?? this.batchNo,
        expiry: expiry ?? this.expiry,
        mrp: mrp ?? this.mrp,
        hsn: hsn,
        mfg: mfg,
        shortQty: shortQty,
      );

  factory OrderItem.fromMap(Map<String, dynamic> m) => OrderItem(
        productId: _s(m['productId']),
        productName: _s(m['productName']),
        packing: _s(m['packing']),
        qty: _i(m['qty']),
        free: _i(m['free']),
        rate: _d(m['rate']),
        customRate: m['customRate'] == true,
        ptrToNet: m['ptrToNet'] == true,
        discPct: _d(m['discPct']),
        gstPct: _d(m['gstPct']),
        batchId: _s(m['batchId']),
        batchNo: _s(m['batchNo']),
        expiry: _s(m['expiry']),
        mrp: _d(m['mrp']),
        hsn: _s(m['hsn']),
        mfg: _s(m['mfg']),
        shortQty: _i(m['shortQty']),
        alloc: [
          for (final a in (m['alloc'] as List? ?? const []).whereType<Map>())
            if (_s(a['batchId']).isNotEmpty && _i(a['qty']) > 0) (batchId: _s(a['batchId']), qty: _i(a['qty'])),
        ],
      );

  Map<String, dynamic> toMap() => {
        'productId': productId,
        'productName': productName,
        'packing': packing,
        if (batchId.isNotEmpty) 'batchId': batchId,
        'qty': qty,
        'free': free,
        'rate': rate,
        if (customRate) 'customRate': true,
        if (ptrToNet) 'ptrToNet': true,
        'discPct': discPct,
        'gstPct': gstPct,
        'amount': amount,
      };
}

/// Order flow: pending → billed → ready → dispatched → delivered, plus cancelled.
enum OrderStatus { pending, billed, ready, dispatched, delivered, cancelled }

const kOrderFlow = [OrderStatus.pending, OrderStatus.billed, OrderStatus.ready, OrderStatus.dispatched, OrderStatus.delivered];

extension OrderStatusX on OrderStatus {
  String get label => switch (this) {
        OrderStatus.pending => 'Pending',
        OrderStatus.billed => 'Billed',
        OrderStatus.ready => 'Product ready',
        OrderStatus.dispatched => 'Dispatched',
        OrderStatus.delivered => 'Delivered',
        OrderStatus.cancelled => 'Cancelled',
      };

  /// Billed or later (counts as a sale / has an invoice).
  bool get isSold => this == OrderStatus.billed || this == OrderStatus.ready || this == OrderStatus.dispatched || this == OrderStatus.delivered;

  OrderStatus? get next {
    final i = kOrderFlow.indexOf(this);
    return i < 0 || i >= kOrderFlow.length - 1 ? null : kOrderFlow[i + 1];
  }
}

class OrderEvent {
  final OrderStatus status;
  final DateTime? at;
  final String by;
  final String note;
  const OrderEvent({required this.status, this.at, this.by = '', this.note = ''});

  factory OrderEvent.fromMap(Map<String, dynamic> m) => OrderEvent(
        status: OrderStatus.values.firstWhere((s) => s.name == m['status'], orElse: () => OrderStatus.pending),
        at: _ts(m['at']),
        by: _s(m['by']),
        note: _s(m['note']),
      );
}

class SalesOrder {
  final String id;
  final int orderNo;
  final String billNo;
  final String partyId;
  final String partyName;
  final String areaName;
  final String mrId;
  final String mrName;
  final String deliveryMrId;
  final String deliveryMrName;
  final String bookedById;
  final String bookedByName;
  final RateType rateType;
  final List<OrderItem> items;
  final double subTotal;
  final double discount;
  final double gst;
  final double roundOff;
  final double total;
  final double paidAmount;
  final OrderStatus status;
  final String remarks;
  final String scheme;
  final String source;
  final bool isReturn;
  final String cnMode;
  final double cnAmount;
  final double cnUsedAmount;
  final List<OrderEvent> timeline;
  final String transport;
  final String lrNo;
  final DateTime? billedAt;
  final DateTime? dispatchedAt;
  final DateTime? deliveredAt;
  final DateTime createdAt;

  const SalesOrder({
    required this.id,
    required this.orderNo,
    this.billNo = '',
    required this.partyId,
    required this.partyName,
    required this.areaName,
    required this.mrId,
    required this.mrName,
    this.deliveryMrId = '',
    this.deliveryMrName = '',
    this.bookedById = '',
    this.bookedByName = '',
    required this.rateType,
    required this.items,
    required this.subTotal,
    required this.discount,
    required this.gst,
    this.roundOff = 0,
    required this.total,
    this.paidAmount = 0,
    required this.status,
    required this.remarks,
    this.scheme = '',
    this.source = '',
    this.isReturn = false,
    this.cnMode = '',
    this.cnAmount = 0,
    this.cnUsedAmount = 0,
    this.timeline = const [],
    this.transport = '',
    this.lrNo = '',
    this.billedAt,
    this.dispatchedAt,
    this.deliveredAt,
    required this.createdAt,
  });

  /// Last time the order reached [s] according to the timeline (with sensible fallbacks).
  DateTime? reachedAt(OrderStatus s) {
    for (final e in timeline.reversed) {
      if (e.status == s) return e.at;
    }
    return switch (s) {
      OrderStatus.pending => createdAt,
      OrderStatus.billed => billedAt,
      OrderStatus.dispatched => dispatchedAt,
      OrderStatus.delivered => deliveredAt,
      _ => null,
    };
  }

  String get invoiceNo => billNo.isNotEmpty ? billNo : '#$orderNo';

  /// Unadjusted Credit Note balance available when [isReturn] and [cnMode] == 'manual'.
  double get cnAvailable {
    if (!isReturn || cnMode != 'manual') return 0;
    final tot = cnAmount > 0 ? cnAmount : total.abs();
    final rem = ((tot - cnUsedAmount) * 100).round() / 100;
    return rem > 0 ? rem : 0;
  }

  /// True when [user] is only assigned as delivery salesman for another salesman's party/order.
  bool isDeliveryOnlyFor(AppUser? user) => user != null && !user.canSeeAll && deliveryMrId == user.id && mrId != user.id && bookedById != user.id;

  double get roundedTotal {
    if (roundOff.abs() >= 0.005 || total == total.roundToDouble()) return total.roundToDouble();
    final raw = subTotal + gst;
    return (raw > 0 ? raw : total).roundToDouble();
  }

  double get effectiveRoundOff {
    final diff = roundOff.abs() >= 0.005 ? roundOff : (roundedTotal - (subTotal + gst));
    final rounded = (diff * 100).round() / 100;
    return rounded.abs() < 0.005 ? 0 : rounded;
  }

  factory SalesOrder.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    return SalesOrder(
      id: d.id,
      orderNo: _i(m['orderNo']),
      billNo: _s(m['billNo']),
      partyId: _s(m['partyId']),
      partyName: _s(m['partyName']),
      areaName: _s(m['areaName']),
      mrId: _s(m['mrId']),
      mrName: _s(m['mrName']),
      deliveryMrId: _s(m['deliveryMrId']),
      deliveryMrName: _s(m['deliveryMrName']),
      bookedById: _s(m['bookedById']),
      bookedByName: _s(m['bookedByName']),
      rateType: rateTypeFrom(m['rateType']),
      items: ((m['items'] as List?) ?? const []).map((e) => OrderItem.fromMap(Map<String, dynamic>.from(e))).toList(),
      subTotal: _d(m['subTotal']),
      discount: _d(m['discount']),
      gst: _d(m['gst']),
      roundOff: _d(m['roundOff']),
      total: _d(m['total']),
      paidAmount: _d(m['paidAmount']),
      status: OrderStatus.values.firstWhere((s) => s.name == m['status'], orElse: () => OrderStatus.pending),
      remarks: _s(m['remarks']),
      scheme: _s(m['scheme']),
      source: _s(m['source']),
      isReturn: m['isReturn'] == true || _s(m['billNo']).startsWith('SR-'),
      cnMode: _s(m['cnMode']),
      cnAmount: _d(m['cnAmount']),
      cnUsedAmount: _d(m['cnUsedAmount']),
      timeline: ((m['timeline'] as List?) ?? const []).whereType<Map>().map((e) => OrderEvent.fromMap(Map<String, dynamic>.from(e))).toList(),
      transport: _s(m['transport']),
      lrNo: _s(m['lrNo']),
      billedAt: _ts(m['billedAt']),
      dispatchedAt: _ts(m['dispatchedAt']),
      deliveredAt: _ts(m['deliveredAt']),
      createdAt: _ts(m['createdAt']) ?? DateTime.now(),
    );
  }
}

/// Computes effective unpaid bills for a party after absorbing historical on-account settlements FIFO against [partyOutstanding].
List<({SalesOrder order, double due})> effectiveUnpaidBills(List<SalesOrder> orders, double partyOutstanding) {
  final sold = orders.where((o) => o.status.isSold && !o.isReturn && o.total > 0).toList()
    ..sort((a, b) => a.createdAt.compareTo(b.createdAt));
  final raw = <({SalesOrder order, double due, bool isImported})>[];
  var rawSum = 0.0;
  for (final o in sold) {
    final diff = o.total - o.paidAmount;
    final d = diff > 0 ? diff : 0.0;
    if (d > 0.01) {
      raw.add((order: o, due: d, isImported: o.source.startsWith('NeoSoft')));
      rawSum += d;
    }
  }
  final netOut = partyOutstanding > 0 ? partyOutstanding : 0.0;
  var credit = rawSum > netOut ? rawSum - netOut : 0.0;
  final effective = <({SalesOrder order, double due})>[];
  for (final b in raw) {
    if (!b.isImported || credit <= 0.01) {
      effective.add((order: b.order, due: b.due));
    } else if (credit >= b.due) {
      credit -= b.due;
    } else {
      effective.add((order: b.order, due: ((b.due - credit) * 100).round() / 100));
      credit = 0;
    }
  }
  return effective;
}

class ProductHistoryEntry {
  final String orderId;
  final int orderNo;
  final DateTime date;
  final int qty;
  final int free;
  final double rate;
  final double discPct;
  final double gstPct;
  final double amount;
  const ProductHistoryEntry({
    required this.orderId,
    required this.orderNo,
    required this.date,
    required this.qty,
    required this.free,
    required this.rate,
    this.discPct = 0,
    this.gstPct = 0,
    this.amount = 0,
  });

  /// Effective landed cost per unit/strip including GST & free qty: totalAmount / (qty + free).
  double netPerUnit({double fallbackGstPct = 0}) {
    final totQty = qty + free;
    if (totQty <= 0) return 0;
    if (amount > 0) return amount / totQty;
    final gst = gstPct > 0 ? gstPct : fallbackGstPct;
    final gross = qty * rate * (1 - discPct / 100);
    final withGst = gross * (1 + gst / 100);
    return withGst / totQty;
  }

  factory ProductHistoryEntry.fromMap(Map<String, dynamic> m) => ProductHistoryEntry(
        orderId: _s(m['orderId']),
        orderNo: _i(m['orderNo']),
        date: _ts(m['date']) ?? DateTime.now(),
        qty: _i(m['qty']),
        free: _i(m['free']),
        rate: _d(m['rate']),
        discPct: _d(m['discPct']),
        gstPct: _d(m['gstPct']),
        amount: _d(m['amount']),
      );
}

class PaymentBillAllocation {
  final String billId;
  final String billNo;
  final double amount;
  const PaymentBillAllocation({required this.billId, required this.billNo, required this.amount});

  factory PaymentBillAllocation.fromMap(Map<String, dynamic> m) => PaymentBillAllocation(
        billId: _s(m['billId']),
        billNo: _s(m['billNo']),
        amount: _d(m['amount']),
      );
}

class Payment {
  final String id;
  final String partyId;
  final String partyName;
  final double amount;
  final String mode;
  final String reference;
  final DateTime date;
  final String mrId;
  final String approval;
  final List<PaymentBillAllocation> billAllocations;
  const Payment({
    required this.id,
    required this.partyId,
    required this.partyName,
    required this.amount,
    required this.mode,
    required this.reference,
    required this.date,
    required this.mrId,
    this.approval = 'approved',
    this.billAllocations = const [],
  });

  bool get isPending => approval == 'pending';
  bool get isRejected => approval == 'rejected';

  factory Payment.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    final app = _s(m['approval']);
    return Payment(
      id: d.id,
      partyId: _s(m['partyId']),
      partyName: _s(m['partyName']),
      amount: _d(m['amount']),
      mode: _s(m['mode']),
      reference: _s(m['reference']),
      date: _ts(m['date']) ?? DateTime.now(),
      mrId: _s(m['mrId']),
      approval: app.isEmpty ? 'approved' : app,
      billAllocations: ((m['billAllocations'] as List?) ?? const []).whereType<Map>().map((e) => PaymentBillAllocation.fromMap(Map<String, dynamic>.from(e))).toList(),
    );
  }
}

// ============================================================ Office expense
class ExpenseCategory {
  final String id;
  final String name;
  final int order;
  final bool active;
  const ExpenseCategory({required this.id, required this.name, this.order = 99, this.active = true});

  factory ExpenseCategory.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    return ExpenseCategory(id: d.id, name: _s(m['name']), order: m['order'] == null ? 99 : _i(m['order']), active: m['active'] != false);
  }
}

/// `expenses/{auto}` — type "in" = receipt (+), "out" = payment (−).
class Expense {
  final String id;
  final String type;
  final double amount;
  final String categoryId;
  final String categoryName;
  final DateTime date;
  final String monthKey;
  final String mode;
  final String note;
  final String paidTo;
  final String createdBy;
  final String createdByName;
  final DateTime? createdAt;

  const Expense({
    this.id = '',
    required this.type,
    required this.amount,
    required this.categoryId,
    required this.categoryName,
    required this.date,
    required this.monthKey,
    this.mode = 'Cash',
    this.note = '',
    this.paidTo = '',
    required this.createdBy,
    this.createdByName = '',
    this.createdAt,
  });

  bool get isIn => type == 'in';

  factory Expense.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    return Expense(
      id: d.id,
      type: _s(m['type']) == 'in' ? 'in' : 'out',
      amount: _d(m['amount']),
      categoryId: _s(m['categoryId']),
      categoryName: _s(m['categoryName']),
      date: _ts(m['date']) ?? DateTime.now(),
      monthKey: _s(m['monthKey']),
      mode: _s(m['mode']),
      note: _s(m['note']),
      paidTo: _s(m['paidTo']),
      createdBy: _s(m['createdBy']),
      createdByName: _s(m['createdByName']),
      createdAt: _ts(m['createdAt']),
    );
  }

  Map<String, dynamic> toMap() => {
        'type': type,
        'amount': amount,
        'categoryId': categoryId,
        'categoryName': categoryName,
        'date': Timestamp.fromDate(date),
        'monthKey': monthKey,
        'mode': mode,
        'note': note,
        'paidTo': paidTo,
        'createdBy': createdBy,
        'createdByName': createdByName,
        'createdAt': FieldValue.serverTimestamp(),
      };
}

// ============================================================ Invoice settings (settings/invoice)
class InvoiceSettings {
  final String companyName;
  final String tagline;
  final String address;
  final String phone;
  final String email;
  final String gstNo;
  final String stateCode;
  final String dlNo;
  final String bankName;
  final String bankAccount;
  final String ifsc;
  final String branch;
  final String jurisdiction;
  final double interestPct;
  final List<String> terms;

  const InvoiceSettings({
    this.companyName = '',
    this.tagline = '',
    this.address = '',
    this.phone = '',
    this.email = '',
    this.gstNo = '',
    this.stateCode = '',
    this.dlNo = '',
    this.bankName = '',
    this.bankAccount = '',
    this.ifsc = '',
    this.branch = '',
    this.jurisdiction = '',
    this.interestPct = 0,
    this.terms = const [],
  });

  factory InvoiceSettings.fromMap(Map<String, dynamic> m) => InvoiceSettings(
        companyName: _s(m['companyName']),
        tagline: _s(m['tagline']),
        address: _s(m['address']),
        phone: _s(m['phone']),
        email: _s(m['email']),
        gstNo: _s(m['gstNo']),
        stateCode: _s(m['stateCode']),
        dlNo: _s(m['dlNo']),
        bankName: _s(m['bankName']),
        bankAccount: _s(m['bankAccount']),
        ifsc: _s(m['ifsc']),
        branch: _s(m['branch']),
        jurisdiction: _s(m['jurisdiction']),
        interestPct: _d(m['interestPct']),
        terms: _s(m['terms']).split('\n').map((e) => e.trim()).where((e) => e.isNotEmpty).toList(),
      );
}

// ============================================================ Sales targets
class TargetRow {
  final String mrId;
  final String mrName;
  final double target;
  final double achieved;
  final int bills;
  final double pct;
  const TargetRow({required this.mrId, required this.mrName, required this.target, required this.achieved, required this.bills, required this.pct});

  factory TargetRow.fromMap(Map m) => TargetRow(
        mrId: _s(m['mrId']),
        mrName: _s(m['mrName']),
        target: _d(m['target']),
        achieved: _d(m['achieved']),
        bills: _i(m['bills']),
        pct: _d(m['pct']),
      );
}

class AppNotification {
  final String id;
  final String userId;
  final String type;
  final String orderId;
  final String billNo;
  final String requestId;
  final String partyId;
  final String partyName;
  final String areaName;
  final double total;
  final String title;
  final String message;
  final bool read;
  final bool resolved;
  final DateTime createdAt;

  bool get isPaymentReminder => type == 'payment_reminder';
  bool get isActive => isPaymentReminder ? !resolved : !read;

  const AppNotification({
    required this.id,
    required this.userId,
    this.type = 'delivery_assigned',
    this.orderId = '',
    this.billNo = '',
    this.requestId = '',
    this.partyId = '',
    this.partyName = '',
    this.areaName = '',
    this.total = 0,
    this.title = '',
    this.message = '',
    this.read = false,
    this.resolved = false,
    required this.createdAt,
  });

  factory AppNotification.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    return AppNotification(
      id: d.id,
      userId: _s(m['userId']),
      type: _s(m['type']),
      orderId: _s(m['orderId']),
      billNo: _s(m['billNo']),
      requestId: _s(m['requestId']),
      partyId: _s(m['partyId']),
      partyName: _s(m['partyName']),
      areaName: _s(m['areaName']),
      total: _d(m['total']) > 0 ? _d(m['total']) : _d(m['amount']),
      title: _s(m['title']),
      message: _s(m['message']),
      read: m['read'] == true,
      resolved: m['resolved'] == true,
      createdAt: _ts(m['createdAt']) ?? DateTime.now(),
    );
  }
}

class PaymentCollectionRequest {
  final String id;
  final String partyId;
  final String partyName;
  final String areaName;
  final String fromMrId;
  final String fromMrName;
  final String toMrId;
  final String toMrName;
  final double amount;
  final List<PaymentBillAllocation> billAllocations;
  final String note;
  final String status; // requested | pending_approval | approved | rejected
  final String paymentId;
  final DateTime? createdAt;

  const PaymentCollectionRequest({
    required this.id,
    required this.partyId,
    required this.partyName,
    this.areaName = '',
    required this.fromMrId,
    required this.fromMrName,
    required this.toMrId,
    required this.toMrName,
    required this.amount,
    this.billAllocations = const [],
    this.note = '',
    this.status = 'requested',
    this.paymentId = '',
    this.createdAt,
  });

  bool get isAwaitingCollection => status == 'requested';
  bool get isPendingApproval => status == 'pending_approval';
  bool get isPending => status == 'requested' || status == 'pending_approval';

  factory PaymentCollectionRequest.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    final st = _s(m['status']);
    return PaymentCollectionRequest(
      id: d.id,
      partyId: _s(m['partyId']),
      partyName: _s(m['partyName']),
      areaName: _s(m['areaName']),
      fromMrId: _s(m['fromMrId']),
      fromMrName: _s(m['fromMrName']),
      toMrId: _s(m['toMrId']),
      toMrName: _s(m['toMrName']),
      amount: _d(m['amount']),
      billAllocations: ((m['billAllocations'] as List?) ?? const [])
          .whereType<Map>()
          .map((e) => PaymentBillAllocation.fromMap(Map<String, dynamic>.from(e)))
          .toList(),
      note: _s(m['note']),
      status: st.isEmpty ? 'requested' : st,
      paymentId: _s(m['paymentId']),
      createdAt: _ts(m['createdAt']),
    );
  }
}

class DoctorBillAllocation {
  final String orderId;
  final String billNo;
  final double amount;

  const DoctorBillAllocation({required this.orderId, required this.billNo, required this.amount});

  factory DoctorBillAllocation.fromMap(Map<String, dynamic> m) => DoctorBillAllocation(
        orderId: _s(m['orderId']),
        billNo: _s(m['billNo']),
        amount: _d(m['amount']),
      );

  Map<String, dynamic> toMap() => {'orderId': orderId, 'billNo': billNo, 'amount': amount};
}

/// Recorded settlement or advance against a doctor's incentive compensation (`doctorSettlements` collection).
class DoctorSettlement {
  final String id;
  final String doctorId;
  final String doctorName;
  final String type; // 'settlement' | 'advance'
  final double amount;
  final String mode;
  final String reference;
  final String note;
  final DateTime date;
  final String settledMonth;
  final String accountBookId;
  final String accountBookName;
  final String fyCode;
  final List<DoctorBillAllocation> billAllocations;
  final String createdBy;
  final String createdByName;

  const DoctorSettlement({
    required this.id,
    required this.doctorId,
    this.doctorName = '',
    this.type = 'settlement',
    required this.amount,
    this.mode = 'Cash',
    this.reference = '',
    this.note = '',
    required this.date,
    this.settledMonth = '',
    this.accountBookId = '',
    this.accountBookName = '',
    this.fyCode = '',
    this.billAllocations = const [],
    this.createdBy = '',
    this.createdByName = '',
  });

  bool get isAdvance => type.toLowerCase() == 'advance';

  factory DoctorSettlement.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    return DoctorSettlement(
      id: d.id,
      doctorId: _s(m['doctorId']),
      doctorName: _s(m['doctorName']),
      type: _s(m['type']).toLowerCase() == 'advance' ? 'advance' : 'settlement',
      amount: _d(m['amount']),
      mode: _s(m['mode']).isEmpty ? 'Cash' : _s(m['mode']),
      reference: _s(m['reference']),
      note: _s(m['note']),
      date: _ts(m['date']) ?? _ts(m['createdAt']) ?? DateTime.now(),
      settledMonth: _s(m['settledMonth']),
      accountBookId: _s(m['accountBookId']),
      accountBookName: _s(m['accountBookName']),
      fyCode: _s(m['fyCode']),
      billAllocations: ((m['billAllocations'] as List?) ?? const []).whereType<Map>().map((e) => DoctorBillAllocation.fromMap(Map<String, dynamic>.from(e))).toList(),
      createdBy: _s(m['createdBy']),
      createdByName: _s(m['createdByName']),
    );
  }
}

class CashBankAccount {
  final String id;
  final String name;
  final String book; // 'cash' | 'bank'
  final bool isDefault;
  final bool active;

  const CashBankAccount({
    required this.id,
    required this.name,
    this.book = 'cash',
    this.isDefault = false,
    this.active = true,
  });

  factory CashBankAccount.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    return CashBankAccount(
      id: d.id,
      name: _s(m['name']),
      book: _s(m['book']) == 'bank' ? 'bank' : 'cash',
      isDefault: m['isDefault'] == true,
      active: m['active'] != false,
    );
  }
}

/// Returns Indian Financial Year code e.g. 'FY2026-27' for any DateTime.
String fyCodeForDate(DateTime d) {
  final sy = d.month >= 4 ? d.year : d.year - 1;
  final ey = (sy + 1) % 100;
  return 'FY$sy-${ey.toString().padLeft(2, '0')}';
}

class FinancialYear {
  final String code;
  final String label;
  final int startYear;
  final DateTime startDate;
  final DateTime endDate;
  final String status; // 'active' | 'closing' | 'closed'
  final bool isCurrent;
  final bool stockFinalized;
  final bool rolloverCompleted;
  final String prevFyCode;
  final String nextFyCode;

  const FinancialYear({
    required this.code,
    required this.label,
    required this.startYear,
    required this.startDate,
    required this.endDate,
    this.status = 'active',
    this.isCurrent = true,
    this.stockFinalized = false,
    this.rolloverCompleted = false,
    this.prevFyCode = '',
    this.nextFyCode = '',
  });

  bool get isClosed => status == 'closed';

  static FinancialYear forDate(DateTime d) {
    final sy = d.month >= 4 ? d.year : d.year - 1;
    final ey = sy + 1;
    final ey2 = (ey % 100).toString().padLeft(2, '0');
    return FinancialYear(
      code: 'FY$sy-$ey2',
      label: 'FY $sy-$ey2',
      startYear: sy,
      startDate: DateTime(sy, 4, 1),
      endDate: DateTime(ey, 3, 31, 23, 59, 59, 999),
      nextFyCode: 'FY$ey-${((ey + 1) % 100).toString().padLeft(2, '0')}',
    );
  }

  factory FinancialYear.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    final parsedSy = _i(m['startYear']);
    final sy = parsedSy > 0 ? parsedSy : (int.tryParse(d.id.length >= 6 ? d.id.substring(2, 6) : '') ?? DateTime.now().year);
    final fb = FinancialYear.forDate(DateTime(sy, 4, 1));
    return FinancialYear(
      code: _s(m['code']).isEmpty ? d.id : _s(m['code']),
      label: _s(m['label']).isEmpty ? fb.label : _s(m['label']),
      startYear: sy,
      startDate: _ts(m['startDate']) ?? fb.startDate,
      endDate: _ts(m['endDate']) ?? fb.endDate,
      status: _s(m['status']).isEmpty ? 'active' : _s(m['status']),
      isCurrent: m['isCurrent'] == true,
      stockFinalized: m['stockFinalized'] == true,
      rolloverCompleted: m['rolloverCompleted'] == true,
      prevFyCode: _s(m['prevFyCode']),
      nextFyCode: _s(m['nextFyCode']).isEmpty ? fb.nextFyCode : _s(m['nextFyCode']),
    );
  }
}

class YearEndDoctorBalance {
  final String fyCode;
  final String doctorId;
  final String doctorName;
  final double totalEarned;
  final double totalSettled;
  final double totalAdvanceGiven;
  final double totalAdvanceCut;
  final double closingPayable;
  final double closingAdvanceBalance;

  const YearEndDoctorBalance({
    required this.fyCode,
    required this.doctorId,
    this.doctorName = '',
    this.totalEarned = 0,
    this.totalSettled = 0,
    this.totalAdvanceGiven = 0,
    this.totalAdvanceCut = 0,
    this.closingPayable = 0,
    this.closingAdvanceBalance = 0,
  });

  factory YearEndDoctorBalance.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    return YearEndDoctorBalance(
      fyCode: _s(m['fyCode']),
      doctorId: _s(m['doctorId']),
      doctorName: _s(m['doctorName']),
      totalEarned: _d(m['totalEarned']),
      totalSettled: _d(m['totalSettled']),
      totalAdvanceGiven: _d(m['totalAdvanceGiven']),
      totalAdvanceCut: _d(m['totalAdvanceCut']),
      closingPayable: _d(m['closingPayable']),
      closingAdvanceBalance: _d(m['closingAdvanceBalance']),
    );
  }
}

class SampleItem {
  final String productId;
  final String productName;
  final String packing;
  final String company;
  final int qty;
  final String batchId;
  final String batchNo;
  final String expiry;
  final double purchaseRate;
  final double purchaseValue;

  const SampleItem({
    required this.productId,
    required this.productName,
    this.packing = '',
    this.company = '',
    required this.qty,
    this.batchId = '',
    this.batchNo = '',
    this.expiry = '',
    this.purchaseRate = 0,
    this.purchaseValue = 0,
  });

  factory SampleItem.fromMap(Map<String, dynamic> m) => SampleItem(
        productId: _s(m['productId']),
        productName: _s(m['productName']),
        packing: _s(m['packing']),
        company: _s(m['company']),
        qty: _i(m['qty']),
        batchId: _s(m['batchId']),
        batchNo: _s(m['batchNo']),
        expiry: _s(m['expiry']),
        purchaseRate: _d(m['purchaseRate']),
        purchaseValue: _d(m['purchaseValue']),
      );
}

class SampleHistoryItem {
  final String productId;
  final String productName;
  final String batchNo;
  final int qty;

  const SampleHistoryItem({
    required this.productId,
    required this.productName,
    this.batchNo = '',
    this.qty = 0,
  });

  factory SampleHistoryItem.fromMap(Map<String, dynamic> m) => SampleHistoryItem(
        productId: _s(m['productId']),
        productName: _s(m['productName']),
        batchNo: _s(m['batchNo']),
        qty: _i(m['qty']),
      );
}

class SampleHistoryEntry {
  final String action;
  final DateTime? at;
  final String by;
  final String mrName;
  final String doctorName;
  final String note;
  final String dateKey;
  final int totalQty;
  final int? prevTotalQty;
  final List<String> changes;
  final List<SampleHistoryItem> items;

  const SampleHistoryEntry({
    required this.action,
    this.at,
    this.by = '',
    this.mrName = '',
    this.doctorName = '',
    this.note = '',
    this.dateKey = '',
    this.totalQty = 0,
    this.prevTotalQty,
    this.changes = const [],
    this.items = const [],
  });

  factory SampleHistoryEntry.fromMap(Map<String, dynamic> m) {
    final rawChanges = (m['changes'] as List?) ?? const [];
    final rawItems = (m['items'] as List?) ?? const [];
    return SampleHistoryEntry(
      action: _s(m['action']).isNotEmpty ? _s(m['action']) : 'created',
      at: _ts(m['at']),
      by: _s(m['by']),
      mrName: _s(m['mrName']),
      doctorName: _s(m['doctorName']),
      note: _s(m['note']),
      dateKey: _s(m['dateKey']),
      totalQty: _i(m['totalQty']),
      prevTotalQty: m['prevTotalQty'] != null ? _i(m['prevTotalQty']) : null,
      changes: [for (final c in rawChanges) if (_s(c).isNotEmpty) _s(c)],
      items: [for (final it in rawItems) if (it is Map) SampleHistoryItem.fromMap(Map<String, dynamic>.from(it))],
    );
  }
}

class SampleIssue {
  final String id;
  final int sampleNo;
  final String voucherNo;
  final String mrId;
  final String mrName;
  final String doctorId;
  final String doctorName;
  final String note;
  final DateTime date;
  final String dateKey;
  final String monthKey;
  final int totalQty;
  final double totalPurchaseValue;
  final List<SampleItem> items;
  final DateTime? createdAt;
  final String createdByName;
  final DateTime? updatedAt;
  final List<SampleHistoryEntry> history;

  const SampleIssue({
    required this.id,
    this.sampleNo = 0,
    this.voucherNo = '',
    required this.mrId,
    required this.mrName,
    this.doctorId = '',
    this.doctorName = '',
    this.note = '',
    required this.date,
    this.dateKey = '',
    this.monthKey = '',
    this.totalQty = 0,
    this.totalPurchaseValue = 0,
    this.items = const [],
    this.createdAt,
    this.createdByName = '',
    this.updatedAt,
    this.history = const [],
  });

  factory SampleIssue.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    final dt = _ts(m['date']) ?? _ts(m['createdAt']) ?? DateTime.now();
    final dk = _s(m['dateKey']);
    final mk = _s(m['monthKey']).isNotEmpty ? _s(m['monthKey']) : (dk.length >= 7 ? dk.substring(0, 7) : '');
    final rawItems = (m['items'] as List?) ?? const [];
    final rawHist = (m['history'] as List?) ?? const [];
    return SampleIssue(
      id: d.id,
      sampleNo: _i(m['sampleNo']),
      voucherNo: _s(m['voucherNo']),
      mrId: _s(m['mrId']),
      mrName: _s(m['mrName']),
      doctorId: _s(m['doctorId']),
      doctorName: _s(m['doctorName']),
      note: _s(m['note']),
      date: dt,
      dateKey: dk,
      monthKey: mk,
      totalQty: _i(m['totalQty']),
      totalPurchaseValue: _d(m['totalPurchaseValue']),
      items: [for (final it in rawItems) if (it is Map) SampleItem.fromMap(Map<String, dynamic>.from(it))],
      createdAt: _ts(m['createdAt']),
      createdByName: _s(m['createdByName']),
      updatedAt: _ts(m['updatedAt']),
      history: [for (final h in rawHist) if (h is Map) SampleHistoryEntry.fromMap(Map<String, dynamic>.from(h))],
    );
  }
}

class MrReminder {
  final String id;
  final String mrId;
  final String mrName;
  final String title;
  final String note;
  final String partyId;
  final String partyName;
  final String doctorId;
  final String doctorName;
  final DateTime dueAt;
  final String repeat; // 'none' | 'daily' | 'weekly' | 'monthly'
  final bool completed;
  final DateTime? completedAt;
  final DateTime? snoozedUntil;
  final DateTime? createdAt;

  const MrReminder({
    this.id = '',
    required this.mrId,
    this.mrName = '',
    required this.title,
    this.note = '',
    this.partyId = '',
    this.partyName = '',
    this.doctorId = '',
    this.doctorName = '',
    required this.dueAt,
    this.repeat = 'none',
    this.completed = false,
    this.completedAt,
    this.snoozedUntil,
    this.createdAt,
  });

  DateTime get effectiveAt => (snoozedUntil != null && snoozedUntil!.isAfter(dueAt)) ? snoozedUntil! : dueAt;

  bool isDueOnOrBeforeEndOfToday([DateTime? now]) {
    if (completed) return false;
    final ref = now ?? DateTime.now();
    final endOfToday = DateTime(ref.year, ref.month, ref.day, 23, 59, 59);
    return !effectiveAt.isAfter(endOfToday);
  }

  DateTime nextRepeatDueDate() {
    switch (repeat) {
      case 'daily':
        return dueAt.add(const Duration(days: 1));
      case 'weekly':
        return dueAt.add(const Duration(days: 7));
      case 'monthly':
        final targetMonth = dueAt.month + 1;
        final targetYear = dueAt.year + (targetMonth - 1) ~/ 12;
        final m = ((targetMonth - 1) % 12) + 1;
        final maxDay = DateTime(targetYear, m + 1, 0).day;
        return DateTime(targetYear, m, dueAt.day > maxDay ? maxDay : dueAt.day, dueAt.hour, dueAt.minute);
      default:
        return dueAt;
    }
  }

  factory MrReminder.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    final rep = _s(m['repeat']);
    return MrReminder(
      id: d.id,
      mrId: _s(m['mrId']),
      mrName: _s(m['mrName']),
      title: _s(m['title']),
      note: _s(m['note']),
      partyId: _s(m['partyId']),
      partyName: _s(m['partyName']),
      doctorId: _s(m['doctorId']),
      doctorName: _s(m['doctorName']),
      dueAt: _ts(m['dueAt']) ?? _ts(m['createdAt']) ?? DateTime.now(),
      repeat: const {'none', 'daily', 'weekly', 'monthly'}.contains(rep) ? rep : 'none',
      completed: m['completed'] == true,
      completedAt: _ts(m['completedAt']),
      snoozedUntil: _ts(m['snoozedUntil']),
      createdAt: _ts(m['createdAt']),
    );
  }

  Map<String, dynamic> toMap() => {
        'mrId': mrId,
        'mrName': mrName,
        'title': title,
        'note': note,
        'partyId': partyId,
        'partyName': partyName,
        'doctorId': doctorId,
        'doctorName': doctorName,
        'dueAt': Timestamp.fromDate(dueAt),
        'repeat': repeat,
        'completed': completed,
        if (completedAt != null) 'completedAt': Timestamp.fromDate(completedAt!),
        if (snoozedUntil != null) 'snoozedUntil': Timestamp.fromDate(snoozedUntil!),
        'updatedAt': FieldValue.serverTimestamp(),
        if (id.isEmpty) 'createdAt': FieldValue.serverTimestamp(),
      };
}

String dmChatId(String uidA, String uidB) {
  final ids = [uidA.trim(), uidB.trim()]..sort();
  return 'dm__${ids[0]}__${ids[1]}';
}

class ChatThread {
  final String id;
  final String type; // 'dm' | 'group'
  final String name;
  final List<String> memberIds;
  final Map<String, String> memberNames;
  final Map<String, String> memberRoles;
  final String createdBy;
  final String createdByName;
  final DateTime? createdAt;
  final String lastMessage;
  final DateTime? lastMessageAt;
  final String lastSenderId;
  final String lastSenderName;
  final Map<String, DateTime> lastReadAt;
  final Map<String, int> unreadCounts;

  const ChatThread({
    required this.id,
    required this.type,
    this.name = '',
    this.memberIds = const [],
    this.memberNames = const {},
    this.memberRoles = const {},
    this.createdBy = '',
    this.createdByName = '',
    this.createdAt,
    this.lastMessage = '',
    this.lastMessageAt,
    this.lastSenderId = '',
    this.lastSenderName = '',
    this.lastReadAt = const {},
    this.unreadCounts = const {},
  });

  bool get isGroup => type == 'group';

  String otherPeerId(String myUid) =>
      memberIds.where((id) => id != myUid).firstOrNull ?? '';

  String displayTitle(String myUid) {
    if (isGroup) return name.trim().isNotEmpty ? name.trim() : 'Group Chat';
    final other = otherPeerId(myUid);
    final n = memberNames[other] ?? '';
    return n.isNotEmpty ? n : 'Direct Chat';
  }

  bool isUnreadFor(String myUid) {
    if (lastMessageAt == null || lastSenderId.isEmpty || lastSenderId == myUid) {
      return false;
    }
    final seen = lastReadAt[myUid];
    if (seen == null) return true;
    return lastMessageAt!.isAfter(seen);
  }

  int unreadCountFor(String myUid) {
    final c = unreadCounts[myUid] ?? 0;
    if (c > 0) return c;
    return isUnreadFor(myUid) ? 1 : 0;
  }

  factory ChatThread.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    final rawNames = m['memberNames'] is Map ? Map<String, dynamic>.from(m['memberNames'] as Map) : const <String, dynamic>{};
    final rawRoles = m['memberRoles'] is Map ? Map<String, dynamic>.from(m['memberRoles'] as Map) : const <String, dynamic>{};
    final rawReads = m['lastReadAt'] is Map ? Map<String, dynamic>.from(m['lastReadAt'] as Map) : const <String, dynamic>{};
    final rawUnread = m['unreadCounts'] is Map ? Map<String, dynamic>.from(m['unreadCounts'] as Map) : const <String, dynamic>{};
    final reads = <String, DateTime>{};
    rawReads.forEach((k, v) {
      final dt = _ts(v);
      if (dt != null) reads[k] = dt;
    });
    final readsCounts = <String, int>{
      for (final e in rawUnread.entries) e.key: _i(e.value),
    };
    final rawMembers = m['memberIds'] is List
        ? (m['memberIds'] as List).map(_s).where((e) => e.isNotEmpty).toList()
        : const <String>[];
    final t = _s(m['type']);
    return ChatThread(
      id: d.id,
      type: t.isEmpty ? 'dm' : t,
      name: _s(m['name']),
      memberIds: rawMembers,
      memberNames: {for (final e in rawNames.entries) e.key: _s(e.value)},
      memberRoles: {for (final e in rawRoles.entries) e.key: _s(e.value)},
      createdBy: _s(m['createdBy']),
      createdByName: _s(m['createdByName']),
      createdAt: _ts(m['createdAt']),
      lastMessage: _s(m['lastMessage']),
      lastMessageAt: _ts(m['lastMessageAt']),
      lastSenderId: _s(m['lastSenderId']),
      lastSenderName: _s(m['lastSenderName']),
      lastReadAt: reads,
      unreadCounts: readsCounts,
    );
  }
}

class ChatMessage {
  final String id;
  final String type; // 'text' | 'image' | 'pdf'
  final String text;
  final String attachmentName;
  final String attachmentData;
  final int attachmentSize;
  final String senderId;
  final String senderName;
  final String senderRole;
  final DateTime createdAt;
  final DateTime? editedAt;

  const ChatMessage({
    required this.id,
    this.type = 'text',
    required this.text,
    this.attachmentName = '',
    this.attachmentData = '',
    this.attachmentSize = 0,
    required this.senderId,
    required this.senderName,
    this.senderRole = '',
    required this.createdAt,
    this.editedAt,
  });

  bool get isImage => type == 'image' && attachmentData.isNotEmpty;
  bool get isPdf => type == 'pdf' && attachmentData.isNotEmpty;
  bool get isEdited => editedAt != null;

  factory ChatMessage.fromDoc(DocumentSnapshot d) {
    final m = (d.data() as Map<String, dynamic>?) ?? {};
    final t = _s(m['type']);
    return ChatMessage(
      id: d.id,
      type: t.isEmpty ? 'text' : t,
      text: _s(m['text']),
      attachmentName: _s(m['attachmentName']),
      attachmentData: _s(m['attachmentData']),
      attachmentSize: _i(m['attachmentSize']),
      senderId: _s(m['senderId']),
      senderName: _s(m['senderName']),
      senderRole: _s(m['senderRole']),
      createdAt: _ts(m['createdAt']) ?? DateTime.now(),
      editedAt: _ts(m['editedAt']),
    );
  }
}
