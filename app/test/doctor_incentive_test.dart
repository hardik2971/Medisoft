import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:neosoft_mr/core/theme/app_theme.dart';
import 'package:neosoft_mr/data/models/models.dart';
import 'package:neosoft_mr/data/providers.dart';
import 'package:neosoft_mr/data/repository.dart';
import 'package:neosoft_mr/features/reports/doctor_incentive_screen.dart';

class _FakeIncentiveRepo implements Repo {
  @override
  Future<Map<String, dynamic>> report(String type, {required DateTime from, required DateTime to, String? mrId}) async => {
        'doctors': [
          {
            'drId': 'dr-1',
            'drName': 'Dr. Amit Chauhan',
            'drArea': 'Variyav',
            'billCount': 2,
            'sales': 3000,
            'pct': 10.0,
            'incentive': 300,
            'parties': [
              {'partyId': 'p-1', 'partyName': 'SHREE KRISHNA MEDICAL'},
            ],
            'products': [
              {'productId': 'pr-1', 'productName': 'PANTAPORT-DSR', 'qty': 30, 'free': 6, 'taxable': 2000, 'pct': 10.0, 'incentive': 200},
              {'productId': 'pr-2', 'productName': 'AZIPORT-250', 'qty': 20, 'free': 0, 'taxable': 1000, 'pct': 10.0, 'incentive': 100},
            ],
          },
        ],
      };

  @override
  Future<List<DoctorSettlement>> doctorSettlementsInRange(DateTime from, DateTime to) async => const [];

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  testWidgets('DoctorIncentiveScreen shows doctor summary and product-wise incentive amounts', (tester) async {
    const mr = AppUser(
      id: 'mr-1',
      name: 'Pradip',
      username: 'pradip',
      email: 'p@test.com',
      mobile: '',
      role: UserRole.mr,
      areaIds: [],
      companyList: [],
      active: true,
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          repoProvider.overrideWithValue(_FakeIncentiveRepo()),
          currentUserProvider.overrideWith((ref) => Stream.value(mr)),
          doctorsProvider.overrideWith((ref) => Stream.value(const [Doctor(id: 'dr-1', name: 'Dr. Amit Chauhan', areaId: 'a-1', areaName: 'Variyav', mrId: 'mr-1')])),
          partiesProvider.overrideWith((ref) => Stream.value(const [])),
          saleControlsProvider.overrideWith((ref) => Stream.value(const SaleControls())),
          activeFyProvider.overrideWithValue(FinancialYear.forDate(DateTime.now())),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const DoctorIncentiveScreen(),
        ),
      ),
    );

    await tester.pump();
    await tester.pump(const Duration(seconds: 1));

    expect(find.text('Dr. Amit Chauhan'), findsOneWidget);
    expect(find.text('PANTAPORT-DSR'), findsOneWidget);
    expect(find.text('AZIPORT-250'), findsOneWidget);
    expect(find.text('30'), findsOneWidget);
    expect(find.textContaining('Settle ₹300'), findsOneWidget);
    expect(find.textContaining('₹200'), findsAtLeastNWidgets(1));
    expect(find.textContaining('₹100'), findsAtLeastNWidgets(1));
    expect(find.textContaining('₹300'), findsAtLeastNWidgets(1));

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 1));
  });
}
