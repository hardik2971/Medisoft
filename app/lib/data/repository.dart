import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';

import '../core/utils/formatters.dart';
import 'models/models.dart';

/// Region where the Cloud Functions are deployed (Mumbai — closest to Gujarat users).
const kFunctionsRegion = 'asia-south1';

class Repo {
  Repo(this.db, this.auth, this.functions);
  final FirebaseFirestore db;
  final FirebaseAuth auth;
  final FirebaseFunctions functions;

  CollectionReference<Map<String, dynamic>> get _users => db.collection('users');
  CollectionReference<Map<String, dynamic>> get _areas => db.collection('areas');
  CollectionReference<Map<String, dynamic>> get _doctors => db.collection('doctors');
  CollectionReference<Map<String, dynamic>> get _visits => db.collection('visits');
  CollectionReference<Map<String, dynamic>> get _tp => db.collection('tourPlans');
  CollectionReference<Map<String, dynamic>> get _parties => db.collection('parties');
  CollectionReference<Map<String, dynamic>> get _products => db.collection('products');
  CollectionReference<Map<String, dynamic>> get _orders => db.collection('orders');
  CollectionReference<Map<String, dynamic>> get _payments => db.collection('payments');

  // ---------------------------------------------------------------- Auth
  Future<void> signIn(String userOrEmail, String password) async {
    var email = userOrEmail.trim();
    if (!email.contains('@')) {
      // Allow login with the legacy NeoSoft username (e.g. "dakshil").
      final res = await call('resolveLogin', {'username': email});
      email = res['email'] as String;
    }
    await auth.signInWithEmailAndPassword(email: email, password: password);
    try {
      await auth.currentUser?.getIdToken(true);
    } catch (_) {}
  }

  Future<void> signOut() => auth.signOut();
  Future<void> resetPassword(String email) => auth.sendPasswordResetEmail(email: email.trim());

  Stream<AppUser?> userStream(String uid) => _users.doc(uid).snapshots().map((d) => d.exists ? AppUser.fromDoc(d) : null);
  Stream<List<AppUser>> users() => _users.orderBy('name').snapshots().map((s) => s.docs.map(AppUser.fromDoc).toList());

  // ---------------------------------------------------------------- Cloud Functions API
  Future<Map<String, dynamic>> call(String name, [Map<String, dynamic>? data]) async {
    final res = await functions.httpsCallable(name, options: HttpsCallableOptions(timeout: const Duration(seconds: 60))).call(data ?? {});
    final d = res.data;
    return d is Map ? Map<String, dynamic>.from(d) : {'result': d};
  }

  // ---------------------------------------------------------------- Areas
  Stream<List<Area>> areas() => _areas.orderBy('nameLower').snapshots().map((s) => s.docs.map(Area.fromDoc).where((a) => a.active).toList());
  Future<void> saveArea(Area a) => a.id.isEmpty ? _areas.add(a.toMap()) : _areas.doc(a.id).set(a.toMap(), SetOptions(merge: true));
  Future<void> deleteArea(String id) => _areas.doc(id).update({'active': false});

  // ---------------------------------------------------------------- Doctors
  Stream<List<Doctor>> doctors() => _doctors.where('active', isEqualTo: true).orderBy('nameLower').snapshots().map((s) => s.docs.map(Doctor.fromDoc).toList());
  Stream<Doctor?> doctor(String id) => _doctors.doc(id).snapshots().map((d) => d.exists ? Doctor.fromDoc(d) : null);

  Future<String> saveDoctor(Doctor d, {List<String> prevPartyIds = const []}) async {
    final uid = auth.currentUser?.uid;
    final docRef = d.id.isEmpty ? _doctors.doc() : _doctors.doc(d.id);
    final ids = [...d.relatedPartyIds];
    final names = [...d.relatedPartyNames];

    final map = Doctor(
      id: docRef.id,
      name: d.name,
      mobile: d.mobile,
      degree: d.degree,
      speciality: d.speciality,
      address: d.address,
      areaId: d.areaId,
      areaName: d.areaName,
      opdCount: d.opdCount,
      birthDate: d.birthDate,
      anniversaryDate: d.anniversaryDate,
      location: d.location,
      email: d.email,
      relatedPartyId: ids.isNotEmpty ? ids.first : '',
      relatedPartyName: names.isNotEmpty ? names.first : '',
      relatedPartyIds: ids,
      relatedPartyNames: names,
      certificatePhoto: d.certificatePhoto,
      letterheadPhoto: d.letterheadPhoto,
      callSchedule: d.callSchedule,
      callNote: d.callNote,
      commissionPct: d.commissionPct,
      active: d.active,
    ).toMap();

    final batch = db.batch();
    if (d.id.isEmpty) {
      batch.set(docRef, {...map, 'createdBy': uid, 'createdAt': FieldValue.serverTimestamp(), 'visitCount': 0});
    } else {
      batch.set(docRef, map, SetOptions(merge: true));
    }
    for (final pid in ids) {
      batch.update(_parties.doc(pid), {'relatedDoctorId': docRef.id, 'relatedDoctorName': d.name.trim(), 'updatedAt': FieldValue.serverTimestamp()});
    }
    for (final oldPid in prevPartyIds) {
      if (!ids.contains(oldPid)) {
        batch.update(_parties.doc(oldPid), {'relatedDoctorId': '', 'relatedDoctorName': '', 'updatedAt': FieldValue.serverTimestamp()});
      }
    }
    await batch.commit();
    return docRef.id;
  }

  // ---------------------------------------------------------------- Visits
  Future<void> addVisit(Visit v) async {
    final batch = db.batch();
    batch.set(_visits.doc(), v.toMap());
    if (v.doctorId.isNotEmpty) {
      if (!isPartyBackedDoctorId(v.doctorId)) {
        batch.update(_doctors.doc(v.doctorId), {'lastVisitAt': Timestamp.fromDate(v.visitAt), 'visitCount': FieldValue.increment(1)});
      }
      // Mark the doctor as visited on that day's tour plan, if planned.
      final tpRef = _tp.doc('${v.mrId}_${dayKey(v.visitAt)}');
      final tp = await tpRef.get();
      if (tp.exists) {
        final plan = TourPlanDay.fromDoc(tp);
        final updated = plan.doctors
            .map((e) => e.doctorId == v.doctorId ? TpDoctor(doctorId: e.doctorId, doctorName: e.doctorName, areaId: e.areaId, areaName: e.areaName, visited: true).toMap() : e.toMap())
            .toList();
        batch.update(tpRef, {'doctors': updated});
      }
    }
    await batch.commit();
  }

  Stream<List<Visit>> visits({String? mrId, String? doctorId, required DateTime from, required DateTime to}) {
    Query<Map<String, dynamic>> q = _visits;
    if (mrId != null) q = q.where('mrId', isEqualTo: mrId);
    if (doctorId != null) q = q.where('doctorId', isEqualTo: doctorId);
    q = q.where('visitAt', isGreaterThanOrEqualTo: Timestamp.fromDate(startOfDay(from))).where('visitAt', isLessThanOrEqualTo: Timestamp.fromDate(endOfDay(to)));
    return q.orderBy('visitAt', descending: true).limit(500).snapshots().map((s) => s.docs.map(Visit.fromDoc).toList());
  }

  // ---------------------------------------------------------------- Tour plan
  Stream<List<TourPlanDay>> tourPlanMonth(String mrId, DateTime month) =>
      _tp.where('mrId', isEqualTo: mrId).where('monthKey', isEqualTo: monthKey(month)).snapshots().map((s) => s.docs.map(TourPlanDay.fromDoc).toList()..sort((a, b) => a.date.compareTo(b.date)));

  Stream<TourPlanDay?> tourPlanDay(String mrId, DateTime day) => _tp.doc('${mrId}_${dayKey(day)}').snapshots().map((d) => d.exists ? TourPlanDay.fromDoc(d) : null);

  Future<void> saveTourPlanDay(TourPlanDay p) async {
    final ref = _tp.doc('${p.mrId}_${p.dateKey}');
    if (p.doctors.isEmpty && p.areaIds.isEmpty) {
      await ref.delete();
    } else {
      await ref.set(p.toMap());
    }
  }

  // ---------------------------------------------------------------- Parties
  Stream<List<Party>> parties() => _parties.where('active', isEqualTo: true).orderBy('nameLower').snapshots().map((s) => s.docs.map(Party.fromDoc).toList());
  Stream<Party?> party(String id) => _parties.doc(id).snapshots().map((d) => d.exists ? Party.fromDoc(d) : null);

  /// A salesman's new party — or a change to an existing party's rate type / scheme — needs admin approval
  /// (enforced by security rules: such writes must carry `approval: "pending"`).
  Future<String> saveParty(Party p, {required bool isAdmin, Party? original}) async {
    final uid = auth.currentUser?.uid;
    if (p.id.isEmpty) {
      final ref = await _parties.add({
        ...p.toMap(),
        'outstanding': 0,
        'approval': isAdmin ? 'approved' : 'pending',
        if (isAdmin) 'approvedBy': uid,
        if (isAdmin) 'approvedAt': FieldValue.serverTimestamp(),
        'createdBy': uid,
        'createdAt': FieldValue.serverTimestamp(),
      });
      return ref.id;
    }
    final pricingChanged = original != null && (original.rateType != p.rateType || original.scheme != p.scheme);
    await _parties.doc(p.id).update({
      ...p.toMap(includeName: false),
      if (!isAdmin && pricingChanged) 'approval': 'pending',
    });
    return p.id;
  }

  Future<void> setPartyApproval(String id, bool approved) => _parties.doc(id).update({
        'approval': approved ? 'approved' : 'rejected',
        'approvedBy': auth.currentUser?.uid,
        'approvedAt': FieldValue.serverTimestamp(),
      });

  // ---------------------------------------------------------------- Products
  Stream<List<Product>> products() => _products.where('active', isEqualTo: true).orderBy('nameLower').snapshots().map((s) => s.docs.map(Product.fromDoc).toList());
  Stream<SaleControls> saleControls() => db.collection('settings').doc('saleControls').snapshots().map((d) => SaleControls.fromMap(d.data() ?? const {}));
  /// New products start at stock 0; afterwards stock is owned by purchase bills (batches), so it is never written here.
  Future<void> saveProduct(Product p) => p.id.isEmpty
      ? _products.add({...p.toMap(includeStock: true), 'stock': 0, 'batchCount': 0, 'createdAt': FieldValue.serverTimestamp()})
      : _products.doc(p.id).set(p.toMap(), SetOptions(merge: true));

  /// Batches of one product, nearest expiry first (sorted client-side — no composite index needed).
  Stream<List<Batch>> batchesFor(String productId) =>
      db.collection('batches').where('productId', isEqualTo: productId).snapshots().map((s) => s.docs.map(Batch.fromDoc).where((b) => b.archivedInFy.isEmpty).toList()..sort(compareExpiry));

  /// Every batch that still has stock, nearest expiry first.
  Stream<List<Batch>> batchesInStock() =>
      db.collection('batches').where('stock', isGreaterThan: 0).snapshots().map((s) => s.docs.map(Batch.fromDoc).where((b) => b.archivedInFy.isEmpty).toList()..sort(compareExpiry));

  // ---------------------------------------------------------------- Orders
  Stream<List<SalesOrder>> orders({String? mrId, String? partyId, required DateTime from, required DateTime to}) {
    final startTs = Timestamp.fromDate(startOfDay(from));
    final endTs = Timestamp.fromDate(endOfDay(to));
    Query<Map<String, dynamic>> buildBase() {
      Query<Map<String, dynamic>> q = _orders;
      if (partyId != null) q = q.where('partyId', isEqualTo: partyId);
      return q.where('createdAt', isGreaterThanOrEqualTo: startTs).where('createdAt', isLessThanOrEqualTo: endTs).orderBy('createdAt', descending: true).limit(500);
    }

    if (mrId == null) {
      return buildBase().snapshots().map((s) => s.docs.map(SalesOrder.fromDoc).toList());
    }

    // Include own orders (`mrId`), orders booked by this MR (`bookedById`), and delivery-assigned orders (`deliveryMrId`).
    final c = StreamController<List<SalesOrder>>();
    var byMr = <SalesOrder>[];
    var byDel = <SalesOrder>[];
    var byBooked = <SalesOrder>[];
    void emit() {
      if (c.isClosed) return;
      final merged = <String, SalesOrder>{
        for (final o in byMr) o.id: o,
        for (final o in byBooked) o.id: o,
        for (final o in byDel) o.id: o,
      }.values.toList()
        ..sort((a, b) => b.createdAt.compareTo(a.createdAt));
      c.add(merged);
    }

    final startDt = startOfDay(from);
    final endDt = endOfDay(to);
    final sub1 = buildBase().where('mrId', isEqualTo: mrId).snapshots().listen((s) {
      byMr = s.docs.map(SalesOrder.fromDoc).toList();
      emit();
    }, onError: c.addError);
    // Equality-only queries so no extra composite index is required.
    final sub2 = _orders.where('deliveryMrId', isEqualTo: mrId).snapshots().listen((s) {
      byDel = s.docs
          .map(SalesOrder.fromDoc)
          .where((o) => (partyId == null || o.partyId == partyId) && !o.createdAt.isBefore(startDt) && !o.createdAt.isAfter(endDt))
          .toList();
      emit();
    }, onError: (_) {
      byDel = <SalesOrder>[];
      emit();
    });
    final sub3 = _orders.where('bookedById', isEqualTo: mrId).snapshots().listen((s) {
      byBooked = s.docs
          .map(SalesOrder.fromDoc)
          .where((o) => (partyId == null || o.partyId == partyId) && !o.createdAt.isBefore(startDt) && !o.createdAt.isAfter(endDt))
          .toList();
      emit();
    }, onError: (_) {
      byBooked = <SalesOrder>[];
      emit();
    });
    c.onCancel = () {
      sub1.cancel();
      sub2.cancel();
      sub3.cancel();
    };
    return c.stream;
  }

  static String _normPartyText(String s) => s.trim().toLowerCase().replaceAll(RegExp(r'\s+'), ' ');

  /// Streams all sold non-return orders accessible to this user for instant outstanding bill counts & sharing.
  Stream<List<SalesOrder>> soldOrdersForOutstanding({String? mrId}) {
    const soldValues = ['billed', 'ready', 'dispatched', 'delivered'];
    if (mrId == null) {
      return _orders
          .where('status', whereIn: soldValues)
          .snapshots()
          .map((s) => s.docs.map(SalesOrder.fromDoc).where((o) => !o.isReturn).toList());
    }
    final c = StreamController<List<SalesOrder>>();
    var byMr = <SalesOrder>[];
    var byDel = <SalesOrder>[];
    var byBooked = <SalesOrder>[];
    void emit() {
      if (c.isClosed) return;
      final merged = <String, SalesOrder>{
        for (final o in byMr) o.id: o,
        for (final o in byBooked) o.id: o,
        for (final o in byDel) o.id: o,
      }.values.where((o) => o.status.isSold && !o.isReturn).toList();
      c.add(merged);
    }

    final sub1 = _orders.where('mrId', isEqualTo: mrId).snapshots().listen((s) {
      byMr = s.docs.map(SalesOrder.fromDoc).toList();
      emit();
    }, onError: (_) {
      byMr = <SalesOrder>[];
      emit();
    });
    final sub2 = _orders.where('deliveryMrId', isEqualTo: mrId).snapshots().listen((s) {
      byDel = s.docs.map(SalesOrder.fromDoc).toList();
      emit();
    }, onError: (_) {
      byDel = <SalesOrder>[];
      emit();
    });
    final sub3 = _orders.where('bookedById', isEqualTo: mrId).snapshots().listen((s) {
      byBooked = s.docs.map(SalesOrder.fromDoc).toList();
      emit();
    }, onError: (_) {
      byBooked = <SalesOrder>[];
      emit();
    });
    c.onCancel = () {
      sub1.cancel();
      sub2.cancel();
      sub3.cancel();
    };
    return c.stream;
  }

  /// Fetches all orders for a single party (no 2-year / 500-doc cutoff; matches duplicate partyName when [allowNameFallback]).
  Stream<List<SalesOrder>> partyOrdersAll(Party p, {String? mrId, bool allowNameFallback = false}) {
    if (mrId != null) {
      return orders(partyId: p.id, mrId: mrId, from: DateTime(2000), to: DateTime.now().add(const Duration(days: 1)));
    }
    return _orders.where('partyId', isEqualTo: p.id).snapshots().asyncMap((snap) async {
      final merged = <String, SalesOrder>{
        for (final d in snap.docs) d.id: SalesOrder.fromDoc(d),
      };
      if (allowNameFallback && p.name.trim().isNotEmpty) {
        try {
          final byName = await _orders.where('partyName', isEqualTo: p.name.trim()).get();
          final targetName = _normPartyText(p.name);
          final targetArea = _normPartyText(p.areaName);
          for (final d in byName.docs) {
            final o = SalesOrder.fromDoc(d);
            if (o.partyId == p.id) {
              merged[o.id] = o;
              continue;
            }
            if (_normPartyText(o.partyName) != targetName) continue;
            final oArea = _normPartyText(o.areaName);
            if (targetArea.isNotEmpty && oArea.isNotEmpty && oArea != targetArea) continue;
            merged[o.id] = o;
          }
        } catch (_) {}
      }
      return merged.values.toList()..sort((a, b) => b.createdAt.compareTo(a.createdAt));
    });
  }

  /// One-shot fetch of all orders for [p] used for reliable WhatsApp outstanding sharing.
  Future<List<SalesOrder>> fetchPartyOrdersForShare(Party p, {String? mrId, bool allowNameFallback = false}) async {
    final merged = <String, SalesOrder>{};
    if (mrId == null) {
      final queries = <Future<QuerySnapshot<Map<String, dynamic>>?>>[
        _orders.where('partyId', isEqualTo: p.id).get().then<QuerySnapshot<Map<String, dynamic>>?>((s) => s).catchError((_) => null),
        if (allowNameFallback && p.name.trim().isNotEmpty)
          _orders.where('partyName', isEqualTo: p.name.trim()).get().then<QuerySnapshot<Map<String, dynamic>>?>((s) => s).catchError((_) => null),
      ];
      final snaps = await Future.wait(queries);
      final targetName = _normPartyText(p.name);
      final targetArea = _normPartyText(p.areaName);
      for (final snap in snaps) {
        if (snap == null) continue;
        for (final d in snap.docs) {
          final o = SalesOrder.fromDoc(d);
          if (o.partyId != p.id) {
            if (_normPartyText(o.partyName) != targetName) continue;
            final oArea = _normPartyText(o.areaName);
            if (targetArea.isNotEmpty && oArea.isNotEmpty && oArea != targetArea) continue;
          }
          merged[o.id] = o;
        }
      }
    } else {
      final snaps = await Future.wait([
        _orders.where('mrId', isEqualTo: mrId).where('partyId', isEqualTo: p.id).get().then<QuerySnapshot<Map<String, dynamic>>?>((s) => s).catchError((_) => null),
        _orders.where('deliveryMrId', isEqualTo: mrId).get().then<QuerySnapshot<Map<String, dynamic>>?>((s) => s).catchError((_) => null),
        _orders.where('bookedById', isEqualTo: mrId).get().then<QuerySnapshot<Map<String, dynamic>>?>((s) => s).catchError((_) => null),
      ]);
      for (final snap in snaps) {
        if (snap == null) continue;
        for (final d in snap.docs) {
          final o = SalesOrder.fromDoc(d);
          if (o.partyId == p.id) merged[o.id] = o;
        }
      }
    }
    return merged.values.toList()..sort((a, b) => a.createdAt.compareTo(b.createdAt));
  }

  Stream<SalesOrder?> order(String id) => _orders.doc(id).snapshots().map((d) => d.exists ? SalesOrder.fromDoc(d) : null);

  /// Last 5 purchases of a product by a party (falling back to sibling doctor parties & recent orders).
  Future<List<ProductHistoryEntry>> productHistory(String partyId, String productId, {List<String> doctorPartyIds = const []}) async {
    Future<List<ProductHistoryEntry>> readOne(String pid) async {
      try {
        final d = await db.collection('partyProductHistory').doc('${pid}_$productId').get();
        final list = (d.data()?['entries'] as List?) ?? const [];
        return list.map((e) => ProductHistoryEntry.fromMap(Map<String, dynamic>.from(e))).toList();
      } catch (_) {
        return const [];
      }
    }

    final own = await readOne(partyId);
    if (own.isNotEmpty) return own;
    if (doctorPartyIds.isNotEmpty) {
      final lists = await Future.wait([
        for (final pid in doctorPartyIds.where((id) => id != partyId)) readOne(pid),
      ]);
      final merged = [for (final l in lists) ...l]..sort((a, b) => b.date.compareTo(a.date));
      if (merged.isNotEmpty) return merged.take(5).toList();
    }
    try {
      final os = await _orders.where('partyId', isEqualTo: partyId).orderBy('createdAt', descending: true).limit(40).get();
      final out = <ProductHistoryEntry>[];
      for (final d in os.docs) {
        final o = SalesOrder.fromDoc(d);
        if (o.status == OrderStatus.cancelled) continue;
        final it = o.items.where((x) => x.productId == productId && x.rate > 0).firstOrNull;
        if (it != null) {
          out.add(ProductHistoryEntry(orderId: o.id, orderNo: o.orderNo, date: o.createdAt, qty: it.qty, free: it.free, rate: it.rate));
          if (out.length >= 5) break;
        }
      }
      return out;
    } catch (_) {
      return const [];
    }
  }

  /// Preload all known last-rate entries for a party (and linked doctor's parties).
  Future<Map<String, List<ProductHistoryEntry>>> allPartyProductHistories(String partyId, {List<String> doctorPartyIds = const []}) async {
    final map = <String, List<ProductHistoryEntry>>{};
    try {
      final own = await db.collection('partyProductHistory').where('partyId', isEqualTo: partyId).orderBy('lastDate', descending: true).limit(1000).get();
      for (final d in own.docs) {
        final m = d.data();
        final pid = '${m['productId'] ?? ''}';
        if (pid.isEmpty) continue;
        final entries = ((m['entries'] as List?) ?? const []).map((e) => ProductHistoryEntry.fromMap(Map<String, dynamic>.from(e))).toList();
        if (entries.isNotEmpty) map[pid] = entries;
      }
      final sibIds = doctorPartyIds.where((id) => id != partyId).take(10).toList();
      if (sibIds.isNotEmpty) {
        final sib = await db.collection('partyProductHistory').where('partyId', whereIn: sibIds).orderBy('lastDate', descending: true).limit(200).get();
        for (final d in sib.docs) {
          final m = d.data();
          final pid = '${m['productId'] ?? ''}';
          if (pid.isEmpty || map.containsKey(pid)) continue;
          final entries = ((m['entries'] as List?) ?? const []).map((e) => ProductHistoryEntry.fromMap(Map<String, dynamic>.from(e))).toList();
          if (entries.isNotEmpty) map[pid] = entries;
        }
      }
      if (map.isEmpty) {
        final os = await _orders.where('partyId', isEqualTo: partyId).orderBy('createdAt', descending: true).limit(30).get();
        for (final od in os.docs) {
          final o = SalesOrder.fromDoc(od);
          if (o.status == OrderStatus.cancelled) continue;
          for (final it in o.items) {
            if (it.productId.isEmpty || it.rate <= 0) continue;
            final list = map.putIfAbsent(it.productId, () => []);
            if (list.length < 5) {
              list.add(ProductHistoryEntry(orderId: o.id, orderNo: o.orderNo, date: o.createdAt, qty: it.qty, free: it.free, rate: it.rate));
            }
          }
        }
      }
    } catch (_) {
      // Fall back cleanly to per-product queries.
    }
    return map;
  }

  // ---------------------------------------------------------------- Order drafts
  Stream<List<OrderDraft>> orderDrafts(String? mrId) {
    Query<Map<String, dynamic>> q = db.collection('orderDrafts');
    if (mrId != null && mrId.isNotEmpty) q = q.where('mrId', isEqualTo: mrId);
    return q.snapshots().map((s) {
      final list = s.docs.map((d) => OrderDraft.fromMap({...d.data(), 'id': d.id})).toList()
        ..sort((a, b) => b.updatedAt.compareTo(a.updatedAt));
      return list;
    });
  }

  Future<void> saveOrderDraft(OrderDraft d) async {
    try {
      await db.collection('orderDrafts').doc(d.id).set(d.toMap(), SetOptions(merge: true));
    } catch (_) {}
  }

  Future<void> deleteOrderDraft(String id) async {
    try {
      await db.collection('orderDrafts').doc(id).delete();
    } catch (_) {}
  }

  // ---------------------------------------------------------------- Form drafts (New Party / New Doctor)
  Future<Map<String, dynamic>?> getFormDraft(String id) async {
    try {
      final doc = await db.collection('formDrafts').doc(id).get();
      return doc.data();
    } catch (_) {
      return null;
    }
  }

  Future<void> saveFormDraft(String id, Map<String, dynamic> data) async {
    try {
      await db.collection('formDrafts').doc(id).set({...data, 'updatedAtMs': DateTime.now().millisecondsSinceEpoch});
    } catch (_) {}
  }

  Future<void> deleteFormDraft(String id) async {
    try {
      await db.collection('formDrafts').doc(id).delete();
    } catch (_) {}
  }

  /// All products a party has bought before, newest first (for "Product last history").
  Stream<List<Map<String, dynamic>>> partyHistory(String partyId) => db
      .collection('partyProductHistory')
      .where('partyId', isEqualTo: partyId)
      .orderBy('lastDate', descending: true)
      .limit(100)
      .snapshots()
      .map((s) => s.docs.map((d) => d.data()).toList());

  Future<Map<String, dynamic>> placeOrder({String? orderId, required String partyId, required RateType rateType, required List<OrderItem> items, String remarks = ''}) => call('placeOrder', {
        'orderId': orderId,
        'partyId': partyId,
        'rateType': rateType.name,
        'remarks': remarks,
        'items': items.map((e) => e.toMap()).toList(),
      });

  Future<void> setOrderStatus(String orderId, OrderStatus s, {String? note, String? transport, String? lrNo, List<List<Map<String, dynamic>>>? allocations}) => call('setOrderStatus', {
        'orderId': orderId,
        'status': s.name,
        if (note != null && note.isNotEmpty) 'note': note,
        if (transport != null && transport.isNotEmpty) 'transport': transport,
        if (lrNo != null && lrNo.isNotEmpty) 'lrNo': lrNo,
        if (allocations != null) 'allocations': allocations,
      });

  Future<InvoiceSettings> invoiceSettings() async {
    final d = await db.collection('settings').doc('invoice').get();
    return InvoiceSettings.fromMap(d.data() ?? const {});
  }

  // ---------------------------------------------------------------- Payments / outstanding
  Stream<List<Payment>> payments(String partyId) => _payments.where('partyId', isEqualTo: partyId).orderBy('date', descending: true).limit(50).snapshots().map((s) => s.docs.map(Payment.fromDoc).toList());
  Stream<List<Payment>> pendingPayments() => _payments.where('approval', isEqualTo: 'pending').snapshots().transform(
        StreamTransformer<QuerySnapshot<Map<String, dynamic>>, List<Payment>>.fromHandlers(
          handleData: (s, sink) {
            final list = s.docs.map(Payment.fromDoc).toList()..sort((a, b) => b.date.compareTo(a.date));
            sink.add(list);
          },
          handleError: (_, _, sink) => sink.add(const <Payment>[]),
        ),
      );
  Stream<List<PaymentCollectionRequest>> paymentCollectionRequests() => db.collection('paymentCollectionRequests').snapshots().transform(
        StreamTransformer<QuerySnapshot<Map<String, dynamic>>, List<PaymentCollectionRequest>>.fromHandlers(
          handleData: (s, sink) {
            final list = s.docs.map(PaymentCollectionRequest.fromDoc).toList()
              ..sort((a, b) => (b.createdAt ?? DateTime(2000)).compareTo(a.createdAt ?? DateTime(2000)));
            sink.add(list);
          },
          handleError: (_, _, sink) => sink.add(const <PaymentCollectionRequest>[]),
        ),
      );

  Future<Map<String, dynamic>> createPaymentCollectionRequest({
    required String partyId,
    required String toMrId,
    required double amount,
    List<Map<String, dynamic>>? billAllocations,
    String note = '',
  }) =>
      call('createPaymentCollectionRequest', {
        'partyId': partyId,
        'toMrId': toMrId,
        'amount': amount,
        if (billAllocations != null && billAllocations.isNotEmpty) 'billAllocations': billAllocations,
        if (note.trim().isNotEmpty) 'note': note.trim(),
      });

  Future<Map<String, dynamic>> recordPayment({
    required String partyId,
    required double amount,
    required String mode,
    String reference = '',
    List<Map<String, dynamic>>? billAllocations,
    List<Map<String, dynamic>>? cnAllocations,
    bool? requireApproval,
    String? collectionRequestId,
  }) =>
      call('recordPayment', {
        'partyId': partyId,
        'amount': amount,
        'mode': mode,
        'reference': reference,
        if (billAllocations != null && billAllocations.isNotEmpty) 'billAllocations': billAllocations,
        if (cnAllocations != null && cnAllocations.isNotEmpty) 'cnAllocations': cnAllocations,
        if (requireApproval != null) 'requireApproval': requireApproval,
        if (collectionRequestId != null && collectionRequestId.isNotEmpty) 'collectionRequestId': collectionRequestId,
      });

  // ---------------------------------------------------------------- Reports (server aggregated)
  Future<Map<String, dynamic>> report(String type, {required DateTime from, required DateTime to, String? mrId}) =>
      call('getReport', {'type': type, 'from': startOfDay(from).millisecondsSinceEpoch, 'to': endOfDay(to).millisecondsSinceEpoch, 'mrId': mrId, 'mobile': true});

  Future<Map<String, dynamic>> dashboard() => call('getDashboard');

  // ---------------------------------------------------------------- Masters imported from Excel
  Stream<List<String>> productCategories() => db.collection('productCategories').orderBy('name').snapshots().map((s) => s.docs.map((d) => '${d['name']}').toList());

  // ---------------------------------------------------------------- Sales targets
  Future<Map<String, dynamic>> targets(String month) => call('getTargets', {'month': month});

  Future<void> setTarget({required String mrId, required String mrName, required String month, required double amount}) =>
      db.collection('targets').doc('${mrId}_$month').set({
        'mrId': mrId,
        'mrName': mrName,
        'monthKey': month,
        'amount': amount,
        'updatedAt': FieldValue.serverTimestamp(),
        'updatedBy': auth.currentUser?.uid,
      }, SetOptions(merge: true));

  // ---------------------------------------------------------------- Office expense
  Stream<List<ExpenseCategory>> expenseCategories() => db
      .collection('expenseCategories')
      .snapshots()
      .map((s) => s.docs.map(ExpenseCategory.fromDoc).where((c) => c.active).toList()..sort((a, b) => a.order != b.order ? a.order.compareTo(b.order) : a.name.compareTo(b.name)));

  /// Equality-only query (no composite index). Non-`canSeeAll` users MUST pass [createdBy] (security rules).
  Stream<List<Expense>> expenses(String month, {String? createdBy}) {
    Query<Map<String, dynamic>> q = db.collection('expenses').where('monthKey', isEqualTo: month);
    if (createdBy != null) q = q.where('createdBy', isEqualTo: createdBy);
    return q.snapshots().map((s) => s.docs.map(Expense.fromDoc).toList()..sort((a, b) => b.date.compareTo(a.date)));
  }

  Future<void> addExpense(Expense e) => db.collection('expenses').add(e.toMap());
  Future<void> deleteExpense(String id) => db.collection('expenses').doc(id).delete();

  Future<ExpenseCategory> addExpenseCategory(String name) async {
    final slug = name.trim().toLowerCase().replaceAll(RegExp(r'[^a-z0-9]+'), '-').replaceAll(RegExp(r'^-+|-+$'), '');
    final id = slug.isEmpty ? db.collection('expenseCategories').doc().id : slug;
    await db.collection('expenseCategories').doc(id).set({'name': name.trim(), 'order': 99, 'active': true});
    return ExpenseCategory(id: id, name: name.trim());
  }

  // ---------------------------------------------------------------- In-app delivery notifications
  Stream<List<AppNotification>> notifications(String uid) => db
      .collection('notifications')
      .where('userId', isEqualTo: uid)
      .snapshots()
      .transform(
        StreamTransformer<QuerySnapshot<Map<String, dynamic>>, List<AppNotification>>.fromHandlers(
          handleData: (s, sink) =>
              sink.add(s.docs.map(AppNotification.fromDoc).toList()..sort((a, b) => b.createdAt.compareTo(a.createdAt))),
          handleError: (_, _, sink) => sink.add(const <AppNotification>[]),
        ),
      );

  Future<void> markNotificationRead(String id) =>
      db.collection('notifications').doc(id).update({'read': true, 'readAt': FieldValue.serverTimestamp()});

  Future<void> registerFcmToken(String token) async {
    if (token.isEmpty) return;
    try {
      await call('registerFcmToken', {'token': token});
    } catch (_) {}
  }

  // ---------------------------------------------------------------- Doctor incentives & settlements
  Stream<List<FinancialYear>> financialYears() => db
      .collection('financialYears')
      .snapshots()
      .transform(
        StreamTransformer<QuerySnapshot<Map<String, dynamic>>, List<FinancialYear>>.fromHandlers(
          handleData: (s, sink) => sink.add(s.docs.map(FinancialYear.fromDoc).toList()..sort((a, b) => b.startYear.compareTo(a.startYear))),
          handleError: (_, _, sink) => sink.add(const <FinancialYear>[]),
        ),
      );

  Stream<List<YearEndDoctorBalance>> doctorYearEndBalances(String doctorId) => db
      .collection('yearEndDoctorBalances')
      .where('doctorId', isEqualTo: doctorId)
      .snapshots()
      .transform(
        StreamTransformer<QuerySnapshot<Map<String, dynamic>>, List<YearEndDoctorBalance>>.fromHandlers(
          handleData: (s, sink) => sink.add(s.docs.map(YearEndDoctorBalance.fromDoc).toList()..sort((a, b) => b.fyCode.compareTo(a.fyCode))),
          handleError: (_, _, sink) => sink.add(const <YearEndDoctorBalance>[]),
        ),
      );

  Future<List<DoctorSettlement>> doctorSettlementsInRange(DateTime from, DateTime to) async {
    try {
      final s = await db
          .collection('doctorSettlements')
          .where('date', isGreaterThanOrEqualTo: Timestamp.fromDate(startOfDay(from)))
          .where('date', isLessThanOrEqualTo: Timestamp.fromDate(endOfDay(to)))
          .get();
      return s.docs.map(DoctorSettlement.fromDoc).toList();
    } catch (_) {
      return const <DoctorSettlement>[];
    }
  }

  Stream<List<DoctorSettlement>> doctorSettlements(String doctorId) => db
      .collection('doctorSettlements')
      .where('doctorId', isEqualTo: doctorId)
      .snapshots()
      .transform(
        StreamTransformer<QuerySnapshot<Map<String, dynamic>>, List<DoctorSettlement>>.fromHandlers(
          handleData: (s, sink) =>
              sink.add(s.docs.map(DoctorSettlement.fromDoc).toList()..sort((a, b) => b.date.compareTo(a.date))),
          handleError: (_, _, sink) => sink.add(const <DoctorSettlement>[]),
        ),
      );

  Stream<List<Map<String, dynamic>>> doctorRewardOverrides(String doctorId) => db
      .collection('doctorRewardOverrides')
      .where('drId', isEqualTo: doctorId)
      .snapshots()
      .transform(
        StreamTransformer<QuerySnapshot<Map<String, dynamic>>, List<Map<String, dynamic>>>.fromHandlers(
          handleData: (s, sink) => sink.add(s.docs.map((d) => {'id': d.id, ...d.data()}).toList()),
          handleError: (_, _, sink) => sink.add(const <Map<String, dynamic>>[]),
        ),
      );

  Future<Map<String, double>> doctorCommissionRules(String doctorId) async {
    final rules = <String, double>{};
    Future<void> loadByField(String field) async {
      try {
        final s = await db.collection('doctorCommissions').where(field, isEqualTo: doctorId).get();
        for (final doc in s.docs) {
          final r = doc.data();
          final partyId = '${r['partyId'] ?? ''}'.trim();
          final productId = '${r['productId'] ?? ''}'.trim();
          final pct = r['pct'] != null ? ((r['pct'] as num?)?.toDouble() ?? 0) : ((r['commissionPct'] as num?)?.toDouble() ?? 0);
          if (partyId.isNotEmpty && productId.isNotEmpty) {
            rules['$partyId|$productId'] = pct;
          }
        }
      } catch (_) {}
    }

    await loadByField('drCode');
    await loadByField('doctorId');
    return rules;
  }

  Stream<List<CashBankAccount>> cashBankAccounts() => db.collection('cashBankAccounts').snapshots().transform(
        StreamTransformer<QuerySnapshot<Map<String, dynamic>>, List<CashBankAccount>>.fromHandlers(
          handleData: (s, sink) =>
              sink.add(s.docs.map(CashBankAccount.fromDoc).where((a) => a.active).toList()),
          handleError: (_, _, sink) => sink.add(const <CashBankAccount>[]),
        ),
      );

  Future<Map<String, dynamic>> recordDoctorSettlement({
    required String doctorId,
    required String type,
    required double amount,
    required String mode,
    String? accountBookId,
    String reference = '',
    String note = '',
    String? settledMonth,
    DateTime? date,
    List<Map<String, dynamic>>? billAllocations,
  }) =>
      call('recordDoctorSettlement', {
        'doctorId': doctorId,
        'type': type,
        'amount': amount,
        'mode': mode,
        if (accountBookId != null && accountBookId.isNotEmpty) 'accountBookId': accountBookId,
        'reference': reference,
        'note': note,
        if (settledMonth != null && settledMonth.isNotEmpty) 'settledMonth': settledMonth,
        if (date != null) 'date': date.millisecondsSinceEpoch,
        if (billAllocations != null && billAllocations.isNotEmpty) 'billAllocations': billAllocations,
      });

  Future<void> deleteDoctorSettlement(String id) => call('deleteDoctorSettlement', {'id': id});

  // ---------------------------------------------------------------- Product Samples (separate MR-wise vouchers; stock & profit cost only)
  Stream<List<SampleIssue>> sampleIssues({String? mrId}) {
    Query<Map<String, dynamic>> q = db.collection('sampleIssues');
    if (mrId != null && mrId.isNotEmpty) q = q.where('mrId', isEqualTo: mrId);
    return q.snapshots().transform(
          StreamTransformer<QuerySnapshot<Map<String, dynamic>>, List<SampleIssue>>.fromHandlers(
            handleData: (s, sink) =>
                sink.add(s.docs.map(SampleIssue.fromDoc).toList()..sort((a, b) => b.date.compareTo(a.date))),
            handleError: (_, _, sink) => sink.add(const <SampleIssue>[]),
          ),
        );
  }

  Future<Map<String, dynamic>> saveSampleIssue({
    String? id,
    String? mrId,
    DateTime? date,
    String? doctorId,
    String note = '',
    required List<Map<String, dynamic>> items,
  }) =>
      call('saveSampleIssue', {
        if (id != null && id.isNotEmpty) 'id': id,
        if (mrId != null && mrId.isNotEmpty) 'mrId': mrId,
        if (date != null) 'date': date.millisecondsSinceEpoch,
        if (doctorId != null && doctorId.isNotEmpty) 'doctorId': doctorId,
        'note': note,
        'items': items,
      });

  Future<void> deleteSampleIssue(String id) => call('deleteSampleIssue', {'id': id});

  // ---------------------------------------------------------------- MR Payment Submission History
  Stream<List<Payment>> mrPayments({String? mrId}) {
    Query<Map<String, dynamic>> q = _payments;
    if (mrId != null && mrId.isNotEmpty) q = q.where('mrId', isEqualTo: mrId);
    return q.snapshots().transform(
          StreamTransformer<QuerySnapshot<Map<String, dynamic>>, List<Payment>>.fromHandlers(
            handleData: (s, sink) {
              final list = s.docs.map(Payment.fromDoc).where((p) => !p.isRejected).toList()
                ..sort((a, b) => b.date.compareTo(a.date));
              sink.add(list);
            },
            handleError: (_, _, sink) => sink.add(const <Payment>[]),
          ),
        );
  }

  // ---------------------------------------------------------------- MR Personal Reminders
  Stream<List<MrReminder>> mrReminders({String? mrId}) {
    Query<Map<String, dynamic>> q = db.collection('mrReminders');
    if (mrId != null && mrId.isNotEmpty) q = q.where('mrId', isEqualTo: mrId);
    return q.snapshots().transform(
          StreamTransformer<QuerySnapshot<Map<String, dynamic>>, List<MrReminder>>.fromHandlers(
            handleData: (s, sink) {
              final list = s.docs.map(MrReminder.fromDoc).toList()
                ..sort((a, b) => a.effectiveAt.compareTo(b.effectiveAt));
              sink.add(list);
            },
            handleError: (_, _, sink) => sink.add(const <MrReminder>[]),
          ),
        );
  }

  Future<void> saveMrReminder(MrReminder r) async {
    final col = db.collection('mrReminders');
    if (r.id.isEmpty) {
      await col.add(r.toMap());
    } else {
      await col.doc(r.id).set(r.toMap(), SetOptions(merge: true));
    }
  }

  Future<void> completeMrReminder(MrReminder r) async {
    final docRef = db.collection('mrReminders').doc(r.id);
    if (r.repeat != 'none') {
      await docRef.update({
        'dueAt': Timestamp.fromDate(r.nextRepeatDueDate()),
        'completed': false,
        'snoozedUntil': FieldValue.delete(),
        'lastCompletedAt': FieldValue.serverTimestamp(),
        'updatedAt': FieldValue.serverTimestamp(),
      });
    } else {
      await docRef.update({
        'completed': true,
        'completedAt': FieldValue.serverTimestamp(),
        'snoozedUntil': FieldValue.delete(),
        'updatedAt': FieldValue.serverTimestamp(),
      });
    }
  }

  Future<void> snoozeMrReminder(String id, DateTime until) => db.collection('mrReminders').doc(id).update({
        'snoozedUntil': Timestamp.fromDate(until),
        'updatedAt': FieldValue.serverTimestamp(),
      });

  Future<void> deleteMrReminder(String id) => db.collection('mrReminders').doc(id).delete();

  // ---------------------------------------------------------------- Team & Salesman Chat
  Stream<List<ChatThread>> chatsForUser(String uid) => db
      .collection('chats')
      .where('memberIds', arrayContains: uid)
      .snapshots()
      .transform(
        StreamTransformer<QuerySnapshot<Map<String, dynamic>>, List<ChatThread>>.fromHandlers(
          handleData: (s, sink) {
            final list = s.docs.map(ChatThread.fromDoc).toList()
              ..sort((a, b) {
                final ta = a.lastMessageAt ?? a.createdAt ?? DateTime.fromMillisecondsSinceEpoch(0);
                final tb = b.lastMessageAt ?? b.createdAt ?? DateTime.fromMillisecondsSinceEpoch(0);
                return tb.compareTo(ta);
              });
            sink.add(list);
          },
          handleError: (_, _, sink) => sink.add(const <ChatThread>[]),
        ),
      );

  Stream<ChatThread?> chatStream(String chatId) =>
      db.collection('chats').doc(chatId).snapshots().map((d) => d.exists ? ChatThread.fromDoc(d) : null);

  Stream<List<ChatMessage>> chatMessages(String chatId) => db
      .collection('chats')
      .doc(chatId)
      .collection('messages')
      .orderBy('createdAt', descending: true)
      .limit(150)
      .snapshots()
      .transform(
        StreamTransformer<QuerySnapshot<Map<String, dynamic>>, List<ChatMessage>>.fromHandlers(
          handleData: (s, sink) => sink.add(s.docs.map(ChatMessage.fromDoc).toList()),
          handleError: (_, _, sink) => sink.add(const <ChatMessage>[]),
        ),
      );

  Future<String> openOrCreateDm({required AppUser me, required AppUser peer}) async {
    final chatId = dmChatId(me.id, peer.id);
    final ref = db.collection('chats').doc(chatId);
    final snap = await ref.get();
    if (!snap.exists) {
      final ids = [me.id, peer.id]..sort();
      await ref.set({
        'type': 'dm',
        'name': '',
        'memberIds': ids,
        'memberNames': {me.id: me.name, peer.id: peer.name},
        'memberRoles': {me.id: me.role.name, peer.id: peer.role.name},
        'createdBy': me.id,
        'createdByName': me.name,
        'createdAt': FieldValue.serverTimestamp(),
        'lastMessage': '',
        'lastSenderId': '',
        'lastSenderName': '',
        'lastReadAt': {me.id: FieldValue.serverTimestamp()},
      });
    }
    return chatId;
  }

  Future<void> sendChatMessage({
    required String chatId,
    required AppUser sender,
    required String text,
    String type = 'text',
    String attachmentName = '',
    String attachmentData = '',
    int attachmentSize = 0,
    List<String> memberIds = const [],
  }) async {
    final clean = text.trim();
    if (clean.isEmpty && attachmentData.isEmpty) return;
    final preview = clean.isNotEmpty
        ? clean
        : (type == 'image'
            ? '📷 Image'
            : '📄 ${attachmentName.isNotEmpty ? attachmentName : 'PDF'}');
    final chatRef = db.collection('chats').doc(chatId);
    var recipients = memberIds;
    if (recipients.isEmpty) {
      final snap = await chatRef.get();
      final raw = snap.data()?['memberIds'];
      if (raw is List) {
        recipients = raw.map((e) => e.toString()).where((e) => e.isNotEmpty).toList();
      }
    }
    final msgRef = chatRef.collection('messages').doc();
    final batch = db.batch();
    batch.set(msgRef, {
      'type': type,
      'text': clean,
      if (attachmentData.isNotEmpty) ...{
        'attachmentName': attachmentName,
        'attachmentData': attachmentData,
        'attachmentSize': attachmentSize,
      },
      'senderId': sender.id,
      'senderName': sender.name,
      'senderRole': sender.role.name,
      'createdAt': FieldValue.serverTimestamp(),
    });
    batch.update(chatRef, {
      'lastMessage': preview,
      'lastMessageAt': FieldValue.serverTimestamp(),
      'lastSenderId': sender.id,
      'lastSenderName': sender.name,
      'lastReadAt.${sender.id}': FieldValue.serverTimestamp(),
      'unreadCounts.${sender.id}': 0,
      for (final uid in recipients)
        if (uid.isNotEmpty && uid != sender.id) 'unreadCounts.$uid': FieldValue.increment(1),
    });
    await batch.commit();
  }

  Future<void> markChatRead(String chatId, String uid) async {
    try {
      await db.collection('chats').doc(chatId).update({
        'lastReadAt.$uid': FieldValue.serverTimestamp(),
        'unreadCounts.$uid': 0,
      });
    } catch (_) {}
  }

  Future<void> editChatMessage({
    required String chatId,
    required String messageId,
    required String text,
    bool isLatest = false,
  }) async {
    final clean = text.trim();
    final msgRef = db.collection('chats').doc(chatId).collection('messages').doc(messageId);
    await msgRef.update({
      'text': clean,
      'editedAt': FieldValue.serverTimestamp(),
    });
    if (isLatest && clean.isNotEmpty) {
      await db.collection('chats').doc(chatId).update({'lastMessage': clean});
    }
  }
}
