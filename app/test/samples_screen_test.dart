import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:neosoft_mr/core/theme/app_theme.dart';
import 'package:neosoft_mr/data/models/models.dart';
import 'package:neosoft_mr/data/providers.dart';
import 'package:neosoft_mr/features/samples/samples_screen.dart';

AppUser _user(UserRole role) => AppUser(
      id: 'u1',
      name: 'Mohit',
      username: 'mohit',
      email: 'mohit@test.com',
      mobile: '9999999999',
      role: role,
      areaIds: const [],
      companyList: const [],
      active: true,
    );

void main() {
  testWidgets('SamplesScreen shows MR samples for current month without exposing purchase cost to MR', (tester) async {
    final now = DateTime.now();
    final mk = '${now.year}-${now.month.toString().padLeft(2, '0')}';
    final sampleThisMonth = SampleIssue(
      id: 's1',
      sampleNo: 1,
      voucherNo: 'SMP-001',
      mrId: 'u1',
      mrName: 'Mohit',
      note: 'Monthly sample pack',
      date: now,
      monthKey: mk,
      totalQty: 12,
      totalPurchaseValue: 1850,
      items: const [
        SampleItem(productId: 'p1', productName: 'Boneport CP', qty: 12, batchNo: 'B101', purchaseRate: 154.17, purchaseValue: 1850),
      ],
    );
    final oldDate = DateTime(now.year, now.month - 2, 10);
    final oldSample = SampleIssue(
      id: 's2',
      sampleNo: 2,
      voucherNo: 'SMP-002',
      mrId: 'u1',
      mrName: 'Mohit',
      date: oldDate,
      monthKey: '${oldDate.year}-${oldDate.month.toString().padLeft(2, '0')}',
      totalQty: 5,
      totalPurchaseValue: 500,
      items: const [
        SampleItem(productId: 'p2', productName: 'Older Sample Product', qty: 5, purchaseRate: 100, purchaseValue: 500),
      ],
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          currentUserProvider.overrideWith((_) => Stream.value(_user(UserRole.mr))),
          sampleIssuesProvider.overrideWith((_) => Stream.value([sampleThisMonth, oldSample])),
        ],
        child: MaterialApp(theme: AppTheme.light, home: const SamplesScreen()),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.text('SMP-001'), findsOneWidget);
    expect(find.text('1 vouchers · 12 sample units'), findsOneWidget);
    expect(find.textContaining('Boneport CP'), findsOneWidget);
    expect(find.text('SMP-002'), findsNothing);
    expect(find.textContaining('Cost'), findsNothing);
    expect(find.byTooltip('Edit sample'), findsOneWidget);
    expect(find.byTooltip('Delete sample'), findsOneWidget);

    await tester.tap(find.text('All Months'));
    await tester.pumpAndSettle();
    expect(find.text('SMP-002'), findsOneWidget);
    expect(find.text('2 vouchers · 17 sample units'), findsOneWidget);
  });

  testWidgets('SamplesScreen shows Admin purchase cost and MR filter chips', (tester) async {
    final now = DateTime.now();
    final mk = '${now.year}-${now.month.toString().padLeft(2, '0')}';
    final s1 = SampleIssue(
      id: 's1',
      voucherNo: 'SMP-001',
      mrId: 'mr1',
      mrName: 'Pradip',
      date: now,
      monthKey: mk,
      totalQty: 10,
      totalPurchaseValue: 1200,
      items: const [SampleItem(productId: 'p1', productName: 'Prod A', qty: 10, purchaseRate: 120, purchaseValue: 1200)],
    );
    final s2 = SampleIssue(
      id: 's2',
      voucherNo: 'SMP-002',
      mrId: 'mr2',
      mrName: 'Kiran',
      date: now,
      monthKey: mk,
      totalQty: 5,
      totalPurchaseValue: 600,
      items: const [SampleItem(productId: 'p2', productName: 'Prod B', qty: 5, purchaseRate: 120, purchaseValue: 600)],
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          currentUserProvider.overrideWith((_) => Stream.value(_user(UserRole.admin))),
          sampleIssuesProvider.overrideWith((_) => Stream.value([s1, s2])),
        ],
        child: MaterialApp(theme: AppTheme.light, home: const SamplesScreen()),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.text('Pradip (10)'), findsOneWidget);
    expect(find.text('Kiran (5)'), findsOneWidget);
    expect(find.textContaining('Cost ₹1,800'), findsOneWidget);

    await tester.tap(find.text('Pradip (10)'));
    await tester.pumpAndSettle();
    expect(find.text('SMP-001'), findsOneWidget);
    expect(find.text('SMP-002'), findsNothing);
    expect(find.textContaining('Cost ₹1,200'), findsOneWidget);
  });
}
