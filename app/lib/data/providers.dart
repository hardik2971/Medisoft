import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'models/models.dart';
import 'repository.dart';

final repoProvider = Provider<Repo>((ref) => Repo(
      FirebaseFirestore.instance,
      FirebaseAuth.instance,
      FirebaseFunctions.instanceFor(region: kFunctionsRegion),
    ));

final authStateProvider = StreamProvider<User?>((ref) => FirebaseAuth.instance.authStateChanges());

/// Profile document of the signed-in user (role, areas …).
final currentUserProvider = StreamProvider<AppUser?>((ref) {
  final user = ref.watch(authStateProvider).valueOrNull;
  if (user == null) return Stream.value(null);
  return ref.watch(repoProvider).userStream(user.uid);
});

/// For MR role, list queries are scoped to their own uid; admins/managers see everyone (null).
final scopeMrIdProvider = Provider<String?>((ref) {
  final u = ref.watch(currentUserProvider).valueOrNull;
  if (u == null || u.canSeeAll) return null;
  return u.id;
});

final areasProvider = StreamProvider<List<Area>>((ref) => ref.watch(repoProvider).areas());
final doctorsProvider = StreamProvider<List<Doctor>>((ref) => ref.watch(repoProvider).doctors());
final partiesProvider = StreamProvider<List<Party>>((ref) => ref.watch(repoProvider).parties());
final productsProvider = StreamProvider<List<Product>>((ref) => ref.watch(repoProvider).products());
final saleControlsProvider = StreamProvider<SaleControls>((ref) => ref.watch(repoProvider).saleControls());
final usersProvider = StreamProvider<List<AppUser>>((ref) => ref.watch(repoProvider).users());
final companiesProvider = StreamProvider<List<Company>>((ref) => ref.watch(repoProvider).companies());
final categoriesProvider = StreamProvider<List<String>>((ref) => ref.watch(repoProvider).productCategories());

final doctorProvider = StreamProvider.family<Doctor?, String>((ref, id) => ref.watch(repoProvider).doctor(id));
final partyProvider = StreamProvider.family<Party?, String>((ref, id) => ref.watch(repoProvider).party(id));
final orderProvider = StreamProvider.family<SalesOrder?, String>((ref, id) => ref.watch(repoProvider).order(id));

final todayTourPlanProvider = StreamProvider<TourPlanDay?>((ref) {
  final u = ref.watch(currentUserProvider).valueOrNull;
  if (u == null) return Stream.value(null);
  return ref.watch(repoProvider).tourPlanDay(u.id, DateTime.now());
});

final dashboardProvider = FutureProvider.autoDispose<Map<String, dynamic>>((ref) => ref.watch(repoProvider).dashboard());

// ---------------- Stock batches / near expiry
final productBatchesProvider = StreamProvider.autoDispose.family<List<Batch>, String>((ref, productId) => ref.watch(repoProvider).batchesFor(productId));
final stockBatchesProvider = StreamProvider.autoDispose<List<Batch>>((ref) => ref.watch(repoProvider).batchesInStock());

// ---------------- Targets & office expense
final targetsProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, month) => ref.watch(repoProvider).targets(month));
final expenseCategoriesProvider = StreamProvider<List<ExpenseCategory>>((ref) => ref.watch(repoProvider).expenseCategories());

/// Month's expense entries — MRs only see (and may only query) their own.
final expensesProvider = StreamProvider.autoDispose.family<List<Expense>, String>((ref, month) {
  final u = ref.watch(currentUserProvider).valueOrNull;
  if (u == null) return Stream.value(const []);
  return ref.watch(repoProvider).expenses(month, createdBy: u.canSeeAll ? null : u.id);
});

final invoiceSettingsProvider = FutureProvider.autoDispose<InvoiceSettings>((ref) => ref.watch(repoProvider).invoiceSettings());

/// In-memory + Firestore-synced order drafts so accidental Back never loses an incomplete order.
class LocalDraftsNotifier extends Notifier<List<OrderDraft>> {
  @override
  List<OrderDraft> build() => const [];

  void upsert(OrderDraft d) {
    final staleIds = [
      for (final x in state)
        if (x.id != d.id && d.partyId.isNotEmpty && x.partyId == d.partyId) x.id,
    ];
    state = [
      d,
      ...state.where((x) => x.id != d.id && !(d.partyId.isNotEmpty && x.partyId == d.partyId)),
    ];
    final repo = ref.read(repoProvider);
    for (final sid in staleIds) {
      repo.deleteOrderDraft(sid);
    }
    repo.saveOrderDraft(d);
  }

  void remove(String id, {String? partyId}) {
    final extraIds = [
      for (final x in state)
        if (x.id != id && partyId != null && partyId.isNotEmpty && x.partyId == partyId) x.id,
    ];
    state = state.where((x) => x.id != id && !(partyId != null && partyId.isNotEmpty && x.partyId == partyId)).toList();
    final repo = ref.read(repoProvider);
    repo.deleteOrderDraft(id);
    for (final eid in extraIds) {
      repo.deleteOrderDraft(eid);
    }
  }
}

final localOrderDraftsProvider = NotifierProvider<LocalDraftsNotifier, List<OrderDraft>>(LocalDraftsNotifier.new);
final remoteOrderDraftsProvider = StreamProvider.autoDispose<List<OrderDraft>>((ref) {
  final uid = ref.watch(authStateProvider).valueOrNull?.uid;
  if (uid == null) return Stream.value(const []);
  final scope = ref.watch(scopeMrIdProvider);
  return ref.watch(repoProvider).orderDrafts(scope);
});
final orderDraftsProvider = Provider<List<OrderDraft>>((ref) {
  final local = ref.watch(localOrderDraftsProvider);
  final remote = ref.watch(remoteOrderDraftsProvider).valueOrNull ?? const <OrderDraft>[];
  final all = [...local, ...remote].where((d) => d.items.isNotEmpty).toList()
    ..sort((a, b) => b.updatedAt.compareTo(a.updatedAt));
  final seenIds = <String>{};
  final seenParties = <String>{};
  final merged = <OrderDraft>[];
  for (final d in all) {
    if (!seenIds.add(d.id)) continue;
    if (d.partyId.isNotEmpty && !seenParties.add(d.partyId)) continue;
    merged.add(d);
  }
  return merged;
});

final notificationsProvider = StreamProvider.autoDispose<List<AppNotification>>((ref) {
  final uid = ref.watch(authStateProvider).valueOrNull?.uid;
  if (uid == null) return Stream.value(const []);
  return ref.watch(repoProvider).notifications(uid);
});
