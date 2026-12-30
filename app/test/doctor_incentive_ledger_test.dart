import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:neosoft_mr/core/theme/app_theme.dart';
import 'package:neosoft_mr/data/models/models.dart';
import 'package:neosoft_mr/data/providers.dart';
import 'package:neosoft_mr/data/repository.dart';
import 'package:neosoft_mr/features/doctors/doctor_detail_screen.dart';
import 'package:neosoft_mr/features/doctors/doctor_incentive_ledger.dart';

class _FakeDocRepo extends Repo {
  _FakeDocRepo() : super(_FakeFs(), _FakeAuth(), _FakeFn());

  @override
  Stream<List<Visit>> visits({String? doctorId, String? mrId, DateTime? from, DateTime? to}) => Stream.value(const []);
}

class _FakeFs extends Fake implements FirebaseFirestore {}
class _FakeAuth extends Fake implements FirebaseAuth {}
class _FakeFn extends Fake implements FirebaseFunctions {}

void main() {
  const dr = Doctor(id: 'dr-1', name: 'DR. SHAH', areaId: 'a-1', areaName: 'Surat', commissionPct: 10, relatedPartyIds: ['p-1']);
  final bill1 = SalesOrder(
    id: 'o-1',
    orderNo: 101,
    billNo: 'A-101',
    partyId: 'p-1',
    partyName: 'MEDICO',
    areaName: 'Surat',
    mrId: 'mr-1',
    mrName: 'Manish',
    rateType: RateType.net,
    status: OrderStatus.billed,
    remarks: '',
    items: const [OrderItem(productId: 'pr-1', productName: 'PANTAPORT-D', qty: 10, rate: 100, gstPct: 5)],
    subTotal: 1000,
    discount: 0,
    gst: 50,
    total: 1050,
    billedAt: DateTime(2026, 12, 10),
    createdAt: DateTime(2026, 12, 10),
  );
  final bill2 = SalesOrder(
    id: 'o-2',
    orderNo: 102,
    billNo: 'A-102',
    partyId: 'p-1',
    partyName: 'MEDICO',
    areaName: 'Surat',
    mrId: 'mr-1',
    mrName: 'Manish',
    rateType: RateType.net,
    status: OrderStatus.delivered,
    remarks: '',
    items: const [OrderItem(productId: 'pr-2', productName: 'AFUSID CREAM', qty: 10, rate: 200, gstPct: 12)],
    subTotal: 2000,
    discount: 0,
    gst: 240,
    total: 2240,
    billedAt: DateTime(2026, 12, 20),
    createdAt: DateTime(2026, 12, 20),
  );

  test('computeDoctorBillIncentives automatically cuts advance FIFO across future bills', () {
    final adv = DoctorSettlement(id: 's-1', doctorId: 'dr-1', type: 'advance', amount: 350, date: DateTime(2026, 12, 1));
    // bill1 earned = 10% of 1000 = 100; bill2 earned = 15% (rule) of 2000 = 300
    final summary = computeDoctorBillIncentives(
      doctor: dr,
      orders: [bill1, bill2],
      rules: const {'p-1|pr-2': 15},
      settlements: [adv],
    );

    expect(summary.totalEarned, 400);
    expect(summary.totalAdvanceGiven, 350);
    expect(summary.totalAdvanceCut, 350);
    expect(summary.remainingAdvance, 0);
    expect(summary.netPayable, 50);

    // Bills are returned newest first: bill2 first, bill1 second
    final b2 = summary.bills[0];
    final b1 = summary.bills[1];
    expect(b1.earned, 100);
    expect(b1.advanceCut, 100);
    expect(b1.netPayable, 0);
    expect(b2.earned, 300);
    expect(b2.advanceCut, 250);
    expect(b2.netPayable, 50);
  });

  test('computeDoctorBillIncentives carries unadjusted advance forward and skips already-settled bills', () {
    final settleB1 = DoctorSettlement(
      id: 's-set',
      doctorId: 'dr-1',
      type: 'settlement',
      amount: 100,
      date: DateTime(2026, 12, 11),
      billAllocations: const [DoctorBillAllocation(orderId: 'o-1', billNo: 'A-101', amount: 100)],
    );
    final advAfter = DoctorSettlement(id: 's-adv', doctorId: 'dr-1', type: 'advance', amount: 500, date: DateTime(2026, 12, 15));

    final summary = computeDoctorBillIncentives(
      doctor: dr,
      orders: [bill1, bill2],
      rules: const {'p-1|pr-2': 15},
      settlements: [settleB1, advAfter],
    );

    expect(summary.totalSettled, 100);
    expect(summary.totalAdvanceGiven, 500);
    expect(summary.totalAdvanceCut, 300); // bill1 was already settled; cuts all 300 of bill2
    expect(summary.remainingAdvance, 200); // 200 left for future bills!
    expect(summary.netPayable, 0);
  });

  test('excess settlement amount carries forward and automatically reduces future bill incentives', () {
    // Pay 500 against bill1 (earned 100); remaining 400 cuts bill2 (earned 300) + keeps 100 credit
    final settleOver = DoctorSettlement(
      id: 's-over',
      doctorId: 'dr-1',
      type: 'settlement',
      amount: 500,
      date: DateTime(2026, 12, 11),
      billAllocations: const [DoctorBillAllocation(orderId: 'o-1', billNo: 'A-101', amount: 100)],
    );

    final summary = computeDoctorBillIncentives(
      doctor: dr,
      orders: [bill1, bill2],
      rules: const {'p-1|pr-2': 15},
      settlements: [settleOver],
    );

    expect(summary.totalEarned, 400);
    expect(summary.totalSettled, 500);
    expect(summary.unallocatedSettlement, 100); // 400 leftover settled all 300 of future bill2, leaving 100
    expect(summary.netPayable, 0);
    expect(summary.bills[0].settledAmount, 300);
    expect(summary.bills[1].settledAmount, 100);
  });

  testWidgets('DoctorDetailScreen shows Incentive tab with advance cut and settle options', (tester) async {
    const manish = AppUser(id: 'mr-1', name: 'Manish', username: 'manish', email: 'm@t.com', mobile: '', role: UserRole.mr, areaIds: [], companyList: [], active: true);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          repoProvider.overrideWithValue(_FakeDocRepo()),
          currentUserProvider.overrideWith((ref) => Stream.value(manish)),
          saleControlsProvider.overrideWith((ref) => Stream.value(const SaleControls())),
          doctorProvider('dr-1').overrideWith((ref) => Stream.value(dr)),
          partiesProvider.overrideWith((ref) => Stream.value(const [])),
          doctorSettlementsProvider('dr-1').overrideWith((ref) => Stream.value([
                DoctorSettlement(id: 'adv-1', doctorId: 'dr-1', type: 'advance', amount: 500, date: DateTime(2026, 12, 20)),
              ])),
          doctorCommissionRulesProvider('dr-1').overrideWith((ref) async => const {}),
          doctorRewardOverridesProvider('dr-1').overrideWith((ref) => Stream.value(const [])),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const DoctorDetailScreen(id: 'dr-1'),
        ),
      ),
    );

    await tester.pump();
    await tester.pump(const Duration(seconds: 1));

    expect(find.text('Incentive'), findsOneWidget);
    await tester.tap(find.text('Incentive'));
    await tester.pumpAndSettle();

    expect(find.text('Monthly Incentive Reward'), findsOneWidget);
    expect(find.text('Give Advance'), findsNothing);
    expect(find.textContaining('Bill-wise Compensation'), findsNothing);
    expect(find.textContaining('₹500.00 active — automatically cuts from future bill compensations'), findsOneWidget);

    // Switch to Ledger tab: should only show Dr only and Medical only + Share PDF.
    await tester.ensureVisible(find.text('Ledger'));
    await tester.tap(find.text('Ledger'));
    await tester.pumpAndSettle();
    expect(find.text('Both Dr & Medical'), findsNothing);
    expect(find.text('Dr only'), findsOneWidget);
    expect(find.text('Medical only'), findsOneWidget);
    expect(find.text('Share PDF'), findsOneWidget);
  });

  test('computeDoctorBillIncentives supports direct Biz (Excl. GST) mode and qty overrides', () {
    const bizDr = Doctor(
      id: 'dr-biz',
      name: 'DR. BIZ',
      areaId: 'a-1',
      areaName: 'Surat',
      commissionPct: 10,
      rewardMode: 'biz',
      relatedPartyIds: ['p-1'],
    );
    final bizSummary = computeDoctorBillIncentives(
      doctor: bizDr,
      orders: [bill1, bill2],
      rules: const {'p-1|pr-2': 15}, // ignored in biz mode
      settlements: const [],
    );
    expect(bizSummary.totalSales, 3000);
    expect(bizSummary.totalEarned, 3000); // directly pre-GST taxable invoice amount, not %

    final ovSummary = computeDoctorBillIncentives(
      doctor: dr,
      orders: [bill1],
      rules: const {},
      settlements: const [],
      qtyOverrides: const [
        {
          'partyId': 'p-1',
          'productId': 'pr-1',
          'from': '2026-12-01',
          'to': '2026-12-31',
          'billedQty': 10,
          'adjustedQty': 8,
          'deltaQty': -2,
        },
      ],
    );
    expect(ovSummary.bills.single.products.single.qty, 8);
    expect(ovSummary.totalEarned, 80); // 10% of 800
  });
}
