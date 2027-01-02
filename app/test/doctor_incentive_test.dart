import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:neosoft_mr/core/theme/app_theme.dart';
import 'package:neosoft_mr/data/models/models.dart';
import 'package:neosoft_mr/data/providers.dart';
import 'package:neosoft_mr/data/repository.dart';
import 'package:neosoft_mr/features/doctors/doctors_screen.dart';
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
              {
                'partyId': 'p-1',
                'partyName': 'SHREE KRISHNA MEDICAL',
                'sales': 3000,
                'incentive': 300,
                'products': [
                  {'productId': 'pr-1', 'productName': 'PANTAPORT-DSR', 'qty': 30, 'free': 6, 'taxable': 2000, 'pct': 10.0, 'incentive': 200},
                  {'productId': 'pr-2', 'productName': 'AZIPORT-250', 'qty': 20, 'free': 0, 'taxable': 1000, 'pct': 10.0, 'incentive': 100},
                ],
              },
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
    expect(find.text('SHREE KRISHNA MEDICAL'), findsOneWidget);
    expect(find.text('Product'), findsOneWidget);
    expect(find.text('Qty'), findsOneWidget);
    expect(find.text('Amount'), findsOneWidget);
    expect(find.text('PANTAPORT-DSR'), findsOneWidget);
    expect(find.text('30'), findsOneWidget);
    expect(find.text('AZIPORT-250'), findsOneWidget);
    expect(find.text('20'), findsOneWidget);
    expect(find.text('SHREE KRISHNA MEDICAL Total'), findsOneWidget);
    expect(find.text('Grand Total'), findsOneWidget);
    expect(find.textContaining('Settle '), findsNothing);
    expect(find.textContaining('₹200'), findsAtLeastNWidgets(1));
    expect(find.textContaining('₹100'), findsAtLeastNWidgets(1));
    expect(find.textContaining('₹300'), findsAtLeastNWidgets(1));

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 1));
  });

  testWidgets('DoctorsScreen shows only doctors assigned to signed-in salesman', (tester) async {
    const mr1 = AppUser(
      id: 'mr-1',
      name: 'Ramesh',
      username: 'ramesh',
      email: 'r@test.com',
      mobile: '',
      role: UserRole.mr,
      areaIds: [],
      companyList: [],
      active: true,
    );
    const drAssigned = Doctor(id: 'dr-a', name: 'Dr. Assigned', areaId: 'a1', areaName: 'Adajan', mrId: 'mr-1');
    const drLinkedParty = Doctor(id: 'dr-b', name: 'Dr. Linked', areaId: 'a1', areaName: 'Adajan', relatedPartyId: 'p-mr1');
    const drOther = Doctor(id: 'dr-c', name: 'Dr. Other', areaId: 'a2', areaName: 'Katargam', mrId: 'mr-2');
    const partyMr1 = Party(id: 'p-mr1', name: 'Medical 1', areaName: 'Adajan', mrId: 'mr-1', relatedDoctorId: 'dr-b');
    const drTypePartyOwn = Party(id: 'p-dr-1', name: 'Dr. Billing Own', areaName: 'Adajan', partyType: 'Doctor', mrId: 'mr-1');
    const drTypePartyOther = Party(id: 'p-dr-2', name: 'Dr. Billing Other', areaName: 'Katargam', partyType: 'Doctor', mrId: 'mr-2');

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          repoProvider.overrideWithValue(_FakeIncentiveRepo()),
          authStateProvider.overrideWith((ref) => Stream.value(null)),
          currentUserProvider.overrideWith((ref) => Stream.value(mr1)),
          doctorsProvider.overrideWith((ref) => Stream.value([drAssigned, drLinkedParty, drOther])),
          partiesProvider.overrideWith((ref) => Stream.value([partyMr1, drTypePartyOwn, drTypePartyOther])),
          areasProvider.overrideWith((ref) => Stream.value(const [])),
          saleControlsProvider.overrideWith((ref) => Stream.value(const SaleControls())),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const DoctorsScreen(),
        ),
      ),
    );

    await tester.pump();
    await tester.pump(const Duration(seconds: 1));

    expect(find.text('Dr. Assigned'), findsOneWidget);
    expect(find.text('Dr. Linked'), findsOneWidget);
    expect(find.text('Dr. Billing Own'), findsOneWidget);
    expect(find.text('Dr. Other'), findsNothing);
    expect(find.text('Dr. Billing Other'), findsNothing);
    expect(find.text('3 doctors in your territory'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 1));
  });
}
