import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:neosoft_mr/core/theme/app_theme.dart';
import 'package:neosoft_mr/data/models/models.dart';
import 'package:neosoft_mr/data/providers.dart';
import 'package:neosoft_mr/features/dashboard/dashboard_screen.dart';
import 'package:neosoft_mr/features/products/products_screens.dart';
import 'package:neosoft_mr/features/samples/samples_screen.dart';

const _mrUser = AppUser(
  id: 'mr1',
  name: 'Manish',
  username: 'manish',
  email: 'mr@test.com',
  mobile: '9999999999',
  role: UserRole.mr,
  areaIds: [],
  companyList: [],
  active: true,
);

void main() {
  testWidgets('ProductsScreen shows only Product Name, MRP, and Contains for MR app', (tester) async {
    const p1 = Product(
      id: 'p1',
      name: 'BONEPORT CP TABS',
      company: 'MEDIPORT',
      packing: '10x10',
      drugName: 'Calcitriol + Calcium + Zinc',
      mrp: 360,
      ptr: 250,
      pts: 225,
      netRate: 210,
      stock: 50,
      batchCount: 2,
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          currentUserProvider.overrideWith((_) => Stream.value(_mrUser)),
          productsProvider.overrideWith((_) => Stream.value([p1])),
        ],
        child: MaterialApp(theme: AppTheme.light, home: const ProductsScreen()),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.text('BONEPORT CP TABS'), findsOneWidget);
    expect(find.text('MRP ₹360'), findsOneWidget);
    expect(find.text('Contains: Calcitriol + Calcium + Zinc'), findsOneWidget);
    expect(find.textContaining('PTR'), findsNothing);
    expect(find.textContaining('PTS'), findsNothing);
    expect(find.textContaining('Net'), findsNothing);
    expect(find.text('MEDIPORT'), findsNothing);
  });

  testWidgets('DashboardScreen quick actions exclude Areas and Expense', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          currentUserProvider.overrideWith((_) => Stream.value(_mrUser)),
          activeFyProvider.overrideWith((_) => FinancialYear.forDate(DateTime(2026, 12, 29))),
          dashboardProvider.overrideWith((_) async => <String, dynamic>{}),
          todayTourPlanProvider.overrideWith((_) => Stream.value(null)),
          partiesProvider.overrideWith((_) => Stream.value(const <Party>[])),
          doctorsProvider.overrideWith((_) => Stream.value(const <Doctor>[])),
          notificationsProvider.overrideWith((_) => Stream.value(const <AppNotification>[])),
          mrRemindersProvider.overrideWith((_) => Stream.value(const <MrReminder>[])),
          chatsProvider.overrideWith((_) => Stream.value([
                ChatThread(
                  id: 'c-1',
                  type: 'dm',
                  memberIds: const ['mr1', 'admin1'],
                  lastMessage: 'Call me',
                  lastMessageAt: DateTime(2026, 12, 30, 12, 0),
                  lastSenderId: 'admin1',
                  unreadCounts: const {'mr1': 3},
                ),
              ])),
        ],
        child: MaterialApp(theme: AppTheme.light, home: const DashboardScreen()),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.text('Target'), findsOneWidget);
    expect(find.text('Not set'), findsOneWidget);
    expect(find.textContaining('No target set for'), findsNothing);
    expect(find.text('Visits & Plan'), findsOneWidget);
    expect(find.text('Team chat'), findsOneWidget);
    expect(find.text('3'), findsAtLeastNWidgets(2));
    expect(find.text('Reminders'), findsOneWidget);
    // Outstanding KPI tile remains in the top 2x2 grid, while Quick Actions has no Outstanding button.
    expect(find.text('Outstanding'), findsOneWidget);
    expect(find.text('Products'), findsOneWidget);
    expect(find.text('Targets'), findsNothing);
    expect(find.text('Sample'), findsNothing);
    expect(find.text('Show O/S'), findsNothing);
    expect(find.text('Dr. Incentive'), findsNothing);
    expect(find.text('Areas'), findsNothing);
    expect(find.text('Expense'), findsNothing);
    expect(find.text('Companies'), findsNothing);
    expect(find.text('Near expiry'), findsNothing);
  });

  testWidgets('SamplesScreen opens sample voucher full-screen with edit and past history', (tester) async {
    final now = DateTime.now();
    final mk = '${now.year}-${now.month.toString().padLeft(2, '0')}';
    final sNew = SampleIssue(
      id: 's2',
      voucherNo: 'SMP-002',
      mrId: 'mr1',
      mrName: 'Manish',
      doctorId: 'dr1',
      doctorName: 'Alpesh Chitroda',
      date: now,
      monthKey: mk,
      totalQty: 3,
      items: const [
        SampleItem(productId: 'p1', productName: 'ACONIUM 100 TAB', packing: '10X15', batchNo: 'B1', expiry: '05/2027', qty: 3),
      ],
      history: [
        SampleHistoryEntry(
          action: 'created',
          at: now.subtract(const Duration(hours: 2)),
          by: 'Manish',
          totalQty: 1,
          items: const [SampleHistoryItem(productId: 'p1', productName: 'ACONIUM 100 TAB', batchNo: 'B1', qty: 1)],
        ),
        SampleHistoryEntry(
          action: 'edited',
          at: now,
          by: 'Manish',
          prevTotalQty: 1,
          totalQty: 3,
          changes: const ['ACONIUM 100 TAB: 1 -> 3 qty'],
        ),
      ],
    );
    final sOld = SampleIssue(
      id: 's1',
      voucherNo: 'SMP-001',
      mrId: 'mr1',
      mrName: 'Manish',
      doctorId: 'dr1',
      doctorName: 'Alpesh Chitroda',
      date: now.subtract(const Duration(days: 5)),
      monthKey: mk,
      totalQty: 2,
      items: const [
        SampleItem(productId: 'p2', productName: 'AFUSID B CREAM', qty: 2),
      ],
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          currentUserProvider.overrideWith((ref) => Stream.value(_mrUser)),
          sampleIssuesProvider.overrideWith((ref) => Stream.value([sNew, sOld])),
        ],
        child: MaterialApp(theme: AppTheme.light, home: const SamplesScreen()),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('SMP-002'));
    await tester.pumpAndSettle();

    expect(find.byType(AppBar), findsOneWidget);
    expect(find.text('VOUCHER HISTORY (2)'), findsOneWidget);
    expect(find.text('• ACONIUM 100 TAB: 1 -> 3 qty'), findsOneWidget);
    expect(find.textContaining('PAST SAMPLES · DR. ALPESH CHITRODA'), findsOneWidget);
    expect(find.text('SMP-001'), findsOneWidget);
  });
}
