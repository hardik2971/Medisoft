import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:neosoft_mr/core/theme/app_theme.dart';
import 'package:neosoft_mr/data/models/models.dart';
import 'package:neosoft_mr/data/providers.dart';
import 'package:neosoft_mr/data/repository.dart';
import 'package:neosoft_mr/features/tour_plan/tour_plan_screen.dart';

class _FakeTpRepo implements Repo {
  @override
  Stream<List<TourPlanDay>> tourPlanMonth(String mrId, DateTime month) => Stream.value(const []);

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  testWidgets('TourPlanScreen shows only areas with the salesman doctors', (tester) async {
    const pradip = AppUser(
      id: 'mr-pradip',
      name: 'Pradip',
      username: 'pradip',
      email: 'p@test.com',
      mobile: '',
      role: UserRole.mr,
      areaIds: ['a-amroli', 'a-empty'],
      companyList: [],
      active: true,
    );

    const areas = [
      Area(id: 'a-amroli', name: 'Amroli'),
      Area(id: 'a-empty', name: 'Adajan'), // No doctors at all
      Area(id: 'a-other', name: 'Katargam'), // Only Hardik's doctor
    ];

    const doctors = [
      Doctor(id: 'd-1', name: 'Dr. One', areaId: 'a-amroli', areaName: 'Amroli', relatedPartyId: 'p-1'),
      Doctor(id: 'd-2', name: 'Dr. Other', areaId: 'a-other', areaName: 'Katargam', relatedPartyId: 'p-2'),
    ];

    const parties = [
      Party(id: 'p-1', name: 'PARTY P1', areaId: 'a-amroli', areaName: 'Amroli', mrId: 'mr-pradip', mrName: 'Pradip', relatedDoctorId: 'd-1'),
      Party(id: 'p-2', name: 'PARTY P2', areaId: 'a-other', areaName: 'Katargam', mrId: 'mr-hardik', mrName: 'Hardik', relatedDoctorId: 'd-2'),
    ];

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          repoProvider.overrideWithValue(_FakeTpRepo()),
          currentUserProvider.overrideWith((ref) => Stream.value(pradip)),
          areasProvider.overrideWith((ref) => Stream.value(areas)),
          doctorsProvider.overrideWith((ref) => Stream.value(doctors)),
          partiesProvider.overrideWith((ref) => Stream.value(parties)),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const TourPlanScreen(),
        ),
      ),
    );

    await tester.pump();
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));

    expect(find.text('Tour plan'), findsOneWidget);
    await tester.drag(find.byType(CustomScrollView).first, const Offset(0, -500));
    await tester.pump(const Duration(milliseconds: 300));

    final texts = find.byType(Text).evaluate().map((e) => (e.widget as Text).data).toList();
    expect(find.text('Amroli'), findsOneWidget, reason: 'Texts rendered: $texts');
    expect(find.text('Adajan'), findsNothing);
    expect(find.text('Katargam'), findsNothing);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 1));
  });
}
