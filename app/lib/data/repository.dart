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

  Future<String> saveDoctor(Doctor d) async {
    final map = d.toMap();
    if (d.id.isEmpty) {
      final ref = await _doctors.add({...map, 'createdBy': auth.currentUser?.uid, 'createdAt': FieldValue.serverTimestamp(), 'visitCount': 0});
      return ref.id;
    }
    await _doctors.doc(d.id).set(map, SetOptions(merge: true));
    return d.id;
  }

  // ---------------------------------------------------------------- Visits
  Future<void> addVisit(Visit v) async {
    final batch = db.batch();
    batch.set(_visits.doc(), v.toMap());
    if (v.doctorId.isNotEmpty) {
      batch.update(_doctors.doc(v.doctorId), {'lastVisitAt': Timestamp.fromDate(v.visitAt), 'visitCount': FieldValue.increment(1)});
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
  /// New products start at stock 0; afterwards stock is owned by purchase bills (batches), so it is never written here.
  Future<void> saveProduct(Product p) => p.id.isEmpty
      ? _products.add({...p.toMap(includeStock: true), 'stock': 0, 'batchCount': 0, 'createdAt': FieldValue.serverTimestamp()})
      : _products.doc(p.id).set(p.toMap(), SetOptions(merge: true));

  /// Batches of one product, nearest expiry first (sorted client-side — no composite index needed).
  Stream<List<Batch>> batchesFor(String productId) =>
      db.collection('batches').where('productId', isEqualTo: productId).snapshots().map((s) => s.docs.map(Batch.fromDoc).toList()..sort(compareExpiry));

  /// Every batch that still has stock, nearest expiry first.
  Stream<List<Batch>> batchesInStock() =>
      db.collection('batches').where('stock', isGreaterThan: 0).snapshots().map((s) => s.docs.map(Batch.fromDoc).toList()..sort(compareExpiry));

  // ---------------------------------------------------------------- Orders
  Stream<List<SalesOrder>> orders({String? mrId, String? partyId, required DateTime from, required DateTime to}) {
    Query<Map<String, dynamic>> q = _orders;
    if (mrId != null) q = q.where('mrId', isEqualTo: mrId);
    if (partyId != null) q = q.where('partyId', isEqualTo: partyId);
    q = q.where('createdAt', isGreaterThanOrEqualTo: Timestamp.fromDate(startOfDay(from))).where('createdAt', isLessThanOrEqualTo: Timestamp.fromDate(endOfDay(to)));
    return q.orderBy('createdAt', descending: true).limit(500).snapshots().map((s) => s.docs.map(SalesOrder.fromDoc).toList());
  }

  Stream<SalesOrder?> order(String id) => _orders.doc(id).snapshots().map((d) => d.exists ? SalesOrder.fromDoc(d) : null);

  /// Last 5 purchases of a product by a party — maintained server-side by `placeOrder`.
  Future<List<ProductHistoryEntry>> productHistory(String partyId, String productId) async {
    final d = await db.collection('partyProductHistory').doc('${partyId}_$productId').get();
    final list = (d.data()?['entries'] as List?) ?? const [];
    return list.map((e) => ProductHistoryEntry.fromMap(Map<String, dynamic>.from(e))).toList();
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
        'items': items.map((e) => {'productId': e.productId, 'qty': e.qty, 'free': e.free, 'discPct': e.discPct}).toList(),
      });

  Future<void> setOrderStatus(String orderId, OrderStatus s, {String? note, String? transport, String? lrNo}) => call('setOrderStatus', {
        'orderId': orderId,
        'status': s.name,
        if (note != null && note.isNotEmpty) 'note': note,
        if (transport != null && transport.isNotEmpty) 'transport': transport,
        if (lrNo != null && lrNo.isNotEmpty) 'lrNo': lrNo,
      });

  Future<InvoiceSettings> invoiceSettings() async {
    final d = await db.collection('settings').doc('invoice').get();
    return InvoiceSettings.fromMap(d.data() ?? const {});
  }

  // ---------------------------------------------------------------- Payments / outstanding
  Stream<List<Payment>> payments(String partyId) => _payments.where('partyId', isEqualTo: partyId).orderBy('date', descending: true).limit(50).snapshots().map((s) => s.docs.map(Payment.fromDoc).toList());
  Future<void> recordPayment({required String partyId, required double amount, required String mode, String reference = ''}) =>
      call('recordPayment', {'partyId': partyId, 'amount': amount, 'mode': mode, 'reference': reference});

  // ---------------------------------------------------------------- Reports (server aggregated)
  Future<Map<String, dynamic>> report(String type, {required DateTime from, required DateTime to, String? mrId}) =>
      call('getReport', {'type': type, 'from': startOfDay(from).millisecondsSinceEpoch, 'to': endOfDay(to).millisecondsSinceEpoch, 'mrId': mrId});

  Future<Map<String, dynamic>> dashboard() => call('getDashboard');

  // ---------------------------------------------------------------- Masters imported from Excel
  Stream<List<Company>> companies() => db.collection('companies').snapshots().map((s) => s.docs.map(Company.fromDoc).toList());
  Stream<List<String>> productCategories() => db.collection('productCategories').orderBy('name').snapshots().map((s) => s.docs.map((d) => '${d['name']}').toList());
  Stream<List<Map<String, dynamic>>> states() => db.collection('states').orderBy('code').snapshots().map((s) => s.docs.map((d) => d.data()).toList());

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
}
