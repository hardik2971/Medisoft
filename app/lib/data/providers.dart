import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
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
  return _retryOnPermissionDenied(ref, () => ref.watch(repoProvider).userStream(user.uid));
});

/// Guards authenticated Firestore streams so they only subscribe once an active user is loaded,
/// cleanly reset on account switch, and auto-retry transient `permission-denied` after token refresh.
Stream<T> guardedAuthStream<T>(Ref ref, Stream<T> Function() create, {T? whenSignedOut}) {
  final me = ref.watch(currentUserProvider);
  if (me.isLoading) return const Stream.empty();
  final u = me.valueOrNull;
  if (u == null || !u.active) {
    return whenSignedOut != null ? Stream<T>.value(whenSignedOut) : const Stream.empty();
  }
  return _retryOnPermissionDenied(ref, create);
}

Stream<T> _retryOnPermissionDenied<T>(Ref ref, Stream<T> Function() create) async* {
  for (var attempt = 0; attempt < 3; attempt++) {
    try {
      await for (final v in create()) {
        yield v;
      }
      return;
    } on FirebaseException catch (e) {
      if (e.code == 'permission-denied' && attempt < 2) {
        try {
          await ref.read(repoProvider).auth.currentUser?.getIdToken(true);
        } catch (_) {}
        await Future<void>.delayed(Duration(milliseconds: 400 * (attempt + 1)));
        continue;
      }
      rethrow;
    }
  }
}

/// For MR role, list queries are scoped to their own uid; admins/managers see everyone (null).
final scopeMrIdProvider = Provider<String?>((ref) {
  final u = ref.watch(currentUserProvider).valueOrNull;
  if (u == null || u.canSeeAll) return null;
  return u.id;
});

/// Null when the signed-in user may inspect party bill dues across salesmen (Admin/Manager or MR with `showAllOutstanding`).
final billScopeMrIdProvider = Provider<String?>((ref) {
  final u = ref.watch(currentUserProvider).valueOrNull;
  if (u == null || u.canSeeAll) return null;
  final sc = ref.watch(saleControlsProvider).valueOrNull;
  if (sc?.canViewAllOutstanding(u) == true) return null;
  return u.id;
});

final areasProvider = StreamProvider<List<Area>>((ref) => guardedAuthStream(ref, () => ref.watch(repoProvider).areas(), whenSignedOut: const []));
final doctorsProvider = StreamProvider<List<Doctor>>((ref) => guardedAuthStream(ref, () => ref.watch(repoProvider).doctors(), whenSignedOut: const []));
final partiesProvider = StreamProvider<List<Party>>((ref) => guardedAuthStream(ref, () => ref.watch(repoProvider).parties(), whenSignedOut: const []));
final productsProvider = StreamProvider<List<Product>>((ref) => guardedAuthStream(ref, () => ref.watch(repoProvider).products(), whenSignedOut: const []));
final saleControlsProvider = StreamProvider<SaleControls>((ref) => guardedAuthStream(ref, () => ref.watch(repoProvider).saleControls(), whenSignedOut: const SaleControls()));
final usersProvider = StreamProvider<List<AppUser>>((ref) => guardedAuthStream(ref, () => ref.watch(repoProvider).users(), whenSignedOut: const []));
final categoriesProvider = StreamProvider<List<String>>((ref) => guardedAuthStream(ref, () => ref.watch(repoProvider).productCategories(), whenSignedOut: const []));

final doctorProvider = StreamProvider.family<Doctor?, String>((ref, id) {
  if (isPartyBackedDoctorId(id)) {
    final pid = unwrapPartyDoctorId(id);
    return guardedAuthStream(
      ref,
      () => ref.watch(repoProvider).party(pid).map((p) => p == null ? null : partyAsDoctor(p)),
      whenSignedOut: null,
    );
  }
  return guardedAuthStream(ref, () => ref.watch(repoProvider).doctor(id), whenSignedOut: null);
});
final partyProvider = StreamProvider.family<Party?, String>((ref, id) => guardedAuthStream(ref, () => ref.watch(repoProvider).party(id), whenSignedOut: null));
final orderProvider = StreamProvider.family<SalesOrder?, String>((ref, id) => guardedAuthStream(ref, () => ref.watch(repoProvider).order(id), whenSignedOut: null));
final partyOrdersProvider = StreamProvider.autoDispose.family<List<SalesOrder>, String>((ref, id) {
  final scope = ref.watch(billScopeMrIdProvider);
  final parties = ref.watch(partiesProvider).valueOrNull ?? const <Party>[];
  final party = parties.where((p) => p.id == id).firstOrNull;
  final canReadByParty = scope == null || (party != null && party.mrId == scope);
  if (party != null) {
    return guardedAuthStream(
      ref,
      () => ref.watch(repoProvider).partyOrdersAll(
            party,
            mrId: canReadByParty ? null : scope,
            allowNameFallback: scope == null,
          ),
      whenSignedOut: const [],
    );
  }
  final now = DateTime.now();
  return guardedAuthStream(
    ref,
    () => ref.watch(repoProvider).orders(partyId: id, mrId: scope, from: DateTime(now.year - 5, now.month, now.day), to: now),
    whenSignedOut: const [],
  );
});

final outstandingSoldOrdersProvider = StreamProvider.autoDispose<List<SalesOrder>>((ref) {
  if (Firebase.apps.isEmpty) return Stream.value(const <SalesOrder>[]);
  final scope = ref.watch(billScopeMrIdProvider);
  return guardedAuthStream(
    ref,
    () => ref.watch(repoProvider).soldOrdersForOutstanding(mrId: scope),
    whenSignedOut: const [],
  );
});

final partyPendingBillCountProvider = Provider.autoDispose<Map<String, int>>((ref) {
  final ordersAsync = ref.watch(outstandingSoldOrdersProvider);
  final sold = ordersAsync.valueOrNull;
  if (sold == null) return const {};
  final parties = ref.watch(partiesProvider).valueOrNull ?? const <Party>[];
  final byPartyId = <String, List<SalesOrder>>{};
  final byName = <String, List<SalesOrder>>{};
  String norm(String s) => s.trim().toLowerCase().replaceAll(RegExp(r'\s+'), ' ');
  for (final o in sold) {
    if (o.partyId.isNotEmpty) (byPartyId[o.partyId] ??= []).add(o);
    final nm = norm(o.partyName);
    if (nm.isNotEmpty) (byName[nm] ??= []).add(o);
  }
  final scope = ref.watch(billScopeMrIdProvider);
  final counts = <String, int>{};
  for (final p in parties) {
    if (p.outstanding <= 0) continue;
    final direct = byPartyId[p.id];
    List<SalesOrder> list = direct ?? const [];
    if (scope == null && p.name.trim().isNotEmpty) {
      final pArea = norm(p.areaName);
      final nameMatches = byName[norm(p.name)] ?? const <SalesOrder>[];
      if (nameMatches.isNotEmpty) {
        final merged = <String, SalesOrder>{for (final o in list) o.id: o};
        for (final o in nameMatches) {
          final oArea = norm(o.areaName);
          if (pArea.isEmpty || oArea.isEmpty || oArea == pArea) merged[o.id] = o;
        }
        list = merged.values.toList();
      }
    }
    counts[p.id] = effectiveUnpaidBills(list, p.outstanding).length;
  }
  return counts;
});

final todayTourPlanProvider = StreamProvider<TourPlanDay?>((ref) {
  final u = ref.watch(currentUserProvider).valueOrNull;
  if (u == null || !u.active) return Stream.value(null);
  return _retryOnPermissionDenied(ref, () => ref.watch(repoProvider).tourPlanDay(u.id, DateTime.now()));
});

final dashboardProvider = FutureProvider<Map<String, dynamic>>((ref) {
  final uid = ref.watch(authStateProvider.select((a) => a.valueOrNull?.uid));
  if (uid == null) return const {};
  return ref.watch(repoProvider).dashboard();
});

// ---------------- Stock batches / near expiry
final productBatchesProvider = StreamProvider.autoDispose.family<List<Batch>, String>((ref, productId) => guardedAuthStream(ref, () => ref.watch(repoProvider).batchesFor(productId), whenSignedOut: const []));
final stockBatchesProvider = StreamProvider.autoDispose<List<Batch>>((ref) => guardedAuthStream(ref, () => ref.watch(repoProvider).batchesInStock(), whenSignedOut: const []));

// ---------------- Targets & office expense
final targetsProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, month) => ref.watch(repoProvider).targets(month));
final expenseCategoriesProvider = StreamProvider<List<ExpenseCategory>>((ref) => guardedAuthStream(ref, () => ref.watch(repoProvider).expenseCategories(), whenSignedOut: const []));

/// Month's expense entries — MRs only see (and may only query) their own.
final expensesProvider = StreamProvider.autoDispose.family<List<Expense>, String>((ref, month) {
  final u = ref.watch(currentUserProvider).valueOrNull;
  if (u == null || !u.active) return Stream.value(const []);
  return _retryOnPermissionDenied(ref, () => ref.watch(repoProvider).expenses(month, createdBy: u.canSeeAll ? null : u.id));
});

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

class FormDraftNotifier extends Notifier<Map<String, dynamic>?> {
  @override
  Map<String, dynamic>? build() => null;

  void save(String docId, Map<String, dynamic>? data, {bool syncRemote = true}) {
    if (data == null || data.isEmpty) {
      clear(docId, syncRemote: syncRemote);
      return;
    }
    state = Map<String, dynamic>.from(data);
    if (syncRemote && docId.isNotEmpty) {
      try {
        ref.read(repoProvider).saveFormDraft(docId, state!);
      } catch (_) {}
    }
  }

  void clear(String docId, {bool syncRemote = true}) {
    state = null;
    if (syncRemote && docId.isNotEmpty) {
      try {
        ref.read(repoProvider).deleteFormDraft(docId);
      } catch (_) {}
    }
  }
}

final partyFormDraftProvider = NotifierProvider<FormDraftNotifier, Map<String, dynamic>?>(FormDraftNotifier.new);
final doctorFormDraftProvider = NotifierProvider<FormDraftNotifier, Map<String, dynamic>?>(FormDraftNotifier.new);
final remoteOrderDraftsProvider = StreamProvider.autoDispose<List<OrderDraft>>((ref) {
  final scope = ref.watch(scopeMrIdProvider);
  return guardedAuthStream(ref, () => ref.watch(repoProvider).orderDrafts(scope), whenSignedOut: const []);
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
  final uid = ref.watch(currentUserProvider).valueOrNull?.id;
  if (uid == null || uid.isEmpty) return Stream.value(const []);
  return guardedAuthStream(ref, () => ref.watch(repoProvider).notifications(uid), whenSignedOut: const []);
});

final doctorSettlementsProvider = StreamProvider.autoDispose.family<List<DoctorSettlement>, String>(
  (ref, doctorId) => guardedAuthStream(
    ref,
    () => ref.watch(repoProvider).doctorSettlements(doctorId),
    whenSignedOut: const [],
  ),
);

final doctorRewardOverridesProvider = StreamProvider.autoDispose.family<List<Map<String, dynamic>>, String>(
  (ref, doctorId) => guardedAuthStream(
    ref,
    () => ref.watch(repoProvider).doctorRewardOverrides(doctorId),
    whenSignedOut: const [],
  ),
);

final cashBankAccountsProvider = StreamProvider.autoDispose<List<CashBankAccount>>((ref) {
  final isAdmin = ref.watch(currentUserProvider).valueOrNull?.isAdmin == true;
  if (!isAdmin) return Stream.value(const []);
  return guardedAuthStream(
    ref,
    () => ref.watch(repoProvider).cashBankAccounts(),
    whenSignedOut: const [],
  );
});

final doctorCommissionRulesProvider = FutureProvider.autoDispose.family<Map<String, double>, String>(
  (ref, doctorId) => ref.watch(repoProvider).doctorCommissionRules(doctorId),
);

final financialYearsProvider = StreamProvider.autoDispose<List<FinancialYear>>(
  (ref) => guardedAuthStream(
    ref,
    () => ref.watch(repoProvider).financialYears(),
    whenSignedOut: const [],
  ),
);

final activeFyProvider = Provider.autoDispose<FinancialYear>((ref) {
  final list = ref.watch(financialYearsProvider).valueOrNull ?? const <FinancialYear>[];
  if (list.isEmpty) return FinancialYear.forDate(DateTime.now());
  return list.where((f) => f.isCurrent).firstOrNull ??
      list.where((f) => !f.isClosed).firstOrNull ??
      list.first;
});

final doctorYearEndBalancesProvider = StreamProvider.autoDispose.family<List<YearEndDoctorBalance>, String>(
  (ref, doctorId) => guardedAuthStream(
    ref,
    () => ref.watch(repoProvider).doctorYearEndBalances(doctorId),
    whenSignedOut: const [],
  ),
);

final sampleIssuesProvider = StreamProvider.autoDispose<List<SampleIssue>>((ref) {
  final scope = ref.watch(scopeMrIdProvider);
  return guardedAuthStream(
    ref,
    () => ref.watch(repoProvider).sampleIssues(mrId: scope),
    whenSignedOut: const [],
  );
});

final mrPaymentsProvider = StreamProvider.autoDispose<List<Payment>>((ref) {
  final scope = ref.watch(scopeMrIdProvider);
  return guardedAuthStream(
    ref,
    () => ref.watch(repoProvider).mrPayments(mrId: scope),
    whenSignedOut: const [],
  );
});

final pendingPaymentsProvider = StreamProvider.autoDispose<List<Payment>>((ref) {
  final me = ref.watch(currentUserProvider);
  if (me.isLoading || me.valueOrNull == null || !me.valueOrNull!.active) return Stream.value(const <Payment>[]);
  try {
    return guardedAuthStream(ref, () => ref.watch(repoProvider).pendingPayments(), whenSignedOut: const <Payment>[]);
  } catch (_) {
    return Stream.value(const <Payment>[]);
  }
});

final paymentCollectionRequestsProvider = StreamProvider.autoDispose<List<PaymentCollectionRequest>>((ref) {
  final me = ref.watch(currentUserProvider);
  if (me.isLoading || me.valueOrNull == null || !me.valueOrNull!.active) return Stream.value(const <PaymentCollectionRequest>[]);
  try {
    return guardedAuthStream(ref, () => ref.watch(repoProvider).paymentCollectionRequests(), whenSignedOut: const <PaymentCollectionRequest>[]);
  } catch (_) {
    return Stream.value(const <PaymentCollectionRequest>[]);
  }
});

final pendingRequestsByPartyProvider = Provider.autoDispose<Map<String, List<PaymentCollectionRequest>>>((ref) {
  final reqs = ref.watch(paymentCollectionRequestsProvider).valueOrNull ?? const <PaymentCollectionRequest>[];
  final map = <String, List<PaymentCollectionRequest>>{};
  for (final r in reqs) {
    if (r.isPending && r.partyId.isNotEmpty) {
      (map[r.partyId] ??= []).add(r);
    }
  }
  return map;
});

final pendingRequestPartyIdsProvider = Provider.autoDispose<Set<String>>((ref) {
  final reqMap = ref.watch(pendingRequestsByPartyProvider);
  final pendingPays = ref.watch(pendingPaymentsProvider).valueOrNull ?? const <Payment>[];
  return <String>{
    ...reqMap.keys,
    for (final p in pendingPays)
      if (p.isPending && p.partyId.isNotEmpty) p.partyId,
  };
});

final mrRemindersProvider = StreamProvider.autoDispose<List<MrReminder>>((ref) {
  final me = ref.watch(currentUserProvider).valueOrNull;
  if (me == null) return Stream.value(const <MrReminder>[]);
  return guardedAuthStream(
    ref,
    () => ref.watch(repoProvider).mrReminders(mrId: me.id),
    whenSignedOut: const [],
  );
});

final chatsProvider = StreamProvider.autoDispose<List<ChatThread>>((ref) {
  final me = ref.watch(currentUserProvider).valueOrNull;
  if (me == null) return Stream.value(const <ChatThread>[]);
  return guardedAuthStream(
    ref,
    () => ref.watch(repoProvider).chatsForUser(me.id),
    whenSignedOut: const [],
  );
});

final chatThreadProvider = StreamProvider.autoDispose.family<ChatThread?, String>(
  (ref, chatId) => guardedAuthStream(
    ref,
    () => ref.watch(repoProvider).chatStream(chatId),
    whenSignedOut: null,
  ),
);

final chatMessagesProvider = StreamProvider.autoDispose.family<List<ChatMessage>, String>(
  (ref, chatId) => guardedAuthStream(
    ref,
    () => ref.watch(repoProvider).chatMessages(chatId),
    whenSignedOut: const [],
  ),
);
