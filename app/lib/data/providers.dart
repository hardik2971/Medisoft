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
  final user = ref.watch(authStateProvider).value;
  if (user == null) return Stream.value(null);
  return ref.watch(repoProvider).userStream(user.uid);
});

/// For MR role, list queries are scoped to their own uid; admins/managers see everyone (null).
final scopeMrIdProvider = Provider<String?>((ref) {
  final u = ref.watch(currentUserProvider).value;
  if (u == null || u.canSeeAll) return null;
  return u.id;
});

final areasProvider = StreamProvider<List<Area>>((ref) => ref.watch(repoProvider).areas());
final doctorsProvider = StreamProvider<List<Doctor>>((ref) => ref.watch(repoProvider).doctors());
final partiesProvider = StreamProvider<List<Party>>((ref) => ref.watch(repoProvider).parties());
final productsProvider = StreamProvider<List<Product>>((ref) => ref.watch(repoProvider).products());
final usersProvider = StreamProvider<List<AppUser>>((ref) => ref.watch(repoProvider).users());
final companiesProvider = StreamProvider<List<Company>>((ref) => ref.watch(repoProvider).companies());
final categoriesProvider = StreamProvider<List<String>>((ref) => ref.watch(repoProvider).productCategories());

final doctorProvider = StreamProvider.family<Doctor?, String>((ref, id) => ref.watch(repoProvider).doctor(id));
final partyProvider = StreamProvider.family<Party?, String>((ref, id) => ref.watch(repoProvider).party(id));
final orderProvider = StreamProvider.family<SalesOrder?, String>((ref, id) => ref.watch(repoProvider).order(id));

final todayTourPlanProvider = StreamProvider<TourPlanDay?>((ref) {
  final u = ref.watch(currentUserProvider).value;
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
  final u = ref.watch(currentUserProvider).value;
  if (u == null) return Stream.value(const []);
  return ref.watch(repoProvider).expenses(month, createdBy: u.canSeeAll ? null : u.id);
});

final invoiceSettingsProvider = FutureProvider.autoDispose<InvoiceSettings>((ref) => ref.watch(repoProvider).invoiceSettings());
