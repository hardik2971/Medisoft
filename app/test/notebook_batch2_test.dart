import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:neosoft_mr/data/models/models.dart';
import 'package:neosoft_mr/data/providers.dart';
import 'package:neosoft_mr/features/calculator/calculator_screen.dart';
import 'package:neosoft_mr/features/doctors/doctor_form_screen.dart';
import 'package:neosoft_mr/features/parties/party_detail_screen.dart';
import 'package:neosoft_mr/features/parties/party_form_screen.dart';

void main() {
  AppUser mkUser(String id, {UserRole role = UserRole.mr}) => AppUser(
        id: id,
        name: id,
        username: id,
        email: '$id@test.com',
        mobile: '',
        role: role,
        areaIds: const [],
        companyList: const [],
        active: true,
      );

  group('Calculator math parity with Admin', () {
    test('GST reverse calculation computes base rate and tax accurately', () {
      final res5 = calculateGstReverse(withGst: 105, gstPct: 5);
      expect(res5.withoutGst, 100);
      expect(res5.gstAmt, 5);

      final res18 = calculateGstReverse(withGst: 118, gstPct: 18);
      expect(res18.withoutGst, 100);
      expect(res18.gstAmt, 18);
    });

    test('Scheme calculator computes PTR, PTS, scheme rate, and final rate', () {
      final r = calculateSchemeRate(
        mrp: 100,
        retailDiscPct: 23.81,
        agencyMarginOn: true,
        drCutPct: 10,
        schemeDiscPct: 0,
        buyQty: 10,
        freeQty: 1,
      );
      expect(r.ptr, closeTo(76.19, 0.01));
      expect(r.pts, closeTo(68.57, 0.01));
      expect(r.schemeRate, closeTo(90.91, 0.01));
      expect(r.finalRate, closeTo(75.67, 0.02));
    });

    test('Scheme calculator defaults to Agency No and 20% fixed MRP discount', () {
      final r = calculateSchemeRate(mrp: 100, buyQty: 10, freeQty: 0);
      expect(r.agencyMarginAmt, 0);
      expect(r.aVal, closeTo(80.0, 0.01));
      expect(r.schemeRate, closeTo(80.0, 0.01));
      expect(r.finalRate, closeTo(80.0, 0.01));
    });
  });

  group('SaleControls calculator permission & product filtering', () {
    test('canUseCalculator allows admin always and gates MRs via allowCalculator', () {
      final admin = mkUser('a1', role: UserRole.admin);
      final mrAllowed = mkUser('mr1');
      final mrBlocked = mkUser('mr2');

      const sc = SaleControls(
        mrRules: {
          'mr1': MrSaleRule(allowCalculator: true),
          'mr2': MrSaleRule(allowCalculator: false),
        },
      );

      expect(sc.canUseCalculator(admin), isTrue);
      expect(sc.canUseCalculator(mrAllowed), isTrue);
      expect(sc.canUseCalculator(mrBlocked), isFalse);
      expect(sc.canUseCalculator(null), isFalse);
    });

    test('isProductAllowed hides globally blocked and MR-blocked products', () {
      const sc = SaleControls(
        mrRules: {
          'mr1': MrSaleRule(blockedProductIds: ['p2']),
        },
      );
      const pAllowed = Product(id: 'p1', name: 'MOXIPORT', mrp: 100, ptr: 75, pts: 67, netRate: 60, company: 'Mediport Pharma Pvt. Ltd.');
      const pGloballyBlocked = Product(id: 'p3', name: 'OLDMED', mrp: 100, ptr: 75, pts: 67, netRate: 60, saleBlocked: true);
      const pMrBlocked = Product(id: 'p2', name: 'CIPMED', mrp: 100, ptr: 75, pts: 67, netRate: 60, company: 'Cipla');

      expect(sc.isProductAllowed(pAllowed, 'mr1'), isTrue);
      expect(sc.isProductAllowed(pGloballyBlocked, 'mr1'), isFalse);
      expect(sc.isProductAllowed(pMrBlocked, 'mr1'), isFalse);
      expect(isMediportCompany(pAllowed.company), isTrue);
      expect(isMediportCompany(pMrBlocked.company), isFalse);
    });
  });

  group('PartyFormScreen Rate Type & Auto-Draft', () {
    testWidgets('shows only Net rate and PTR (no PTS) and persists draft on reopen', (tester) async {
      final container = ProviderContainer(
        overrides: [
          areasProvider.overrideWith((ref) => Stream.value(const [Area(id: 'a1', name: 'Varachha')])),
          doctorsProvider.overrideWith((ref) => Stream.value(const [])),
          currentUserProvider.overrideWith((ref) => Stream.value(mkUser('u1'))),
        ],
      );
      addTearDown(container.dispose);

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: const MaterialApp(home: PartyFormScreen()),
        ),
      );
      await tester.pumpAndSettle();

      // Verify Rate type dropdown only contains Net rate & PTR
      expect(find.text('Net rate'), findsOneWidget);
      final rateDropdown = find.byType(DropdownButtonFormField<RateType>);
      await tester.ensureVisible(rateDropdown);
      await tester.pumpAndSettle();
      await tester.tap(rateDropdown);
      await tester.pumpAndSettle();
      expect(find.text('PTR'), findsOneWidget);
      expect(find.text('PTS'), findsNothing);
      await tester.tap(find.text('PTR').last);
      await tester.pumpAndSettle();

      // Type party name and wait past debounce
      await tester.ensureVisible(find.byType(TextFormField).first);
      await tester.enterText(find.byType(TextFormField).first, 'DRAFT MEDICAL');
      await tester.pumpAndSettle(const Duration(milliseconds: 450));

      expect(container.read(partyFormDraftProvider)?['name'], 'DRAFT MEDICAL');
      expect(container.read(partyFormDraftProvider)?['rateType'], 'retail');

      // Re-mount PartyFormScreen and confirm draft is restored automatically
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: const MaterialApp(home: Scaffold(body: Text('Home'))),
        ),
      );
      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: const MaterialApp(home: PartyFormScreen()),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('DRAFT MEDICAL'), findsOneWidget);
      expect(find.textContaining('Draft auto-saved'), findsOneWidget);
    });
  });

  group('DoctorFormScreen Commission removed & Auto-Draft', () {
    testWidgets('hides Commission % and Reward mode while keeping related party and auto-draft', (tester) async {
      final container = ProviderContainer(
        overrides: [
          areasProvider.overrideWith((ref) => Stream.value(const [Area(id: 'a1', name: 'Adajan')])),
          partiesProvider.overrideWith((ref) => Stream.value(const [])),
          currentUserProvider.overrideWith((ref) => Stream.value(mkUser('u1'))),
        ],
      );
      addTearDown(container.dispose);

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: const MaterialApp(home: DoctorFormScreen()),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Commission %'), findsNothing);
      expect(find.text('Reward calculation mode'), findsNothing);
      expect(find.textContaining('Add related party'), findsOneWidget);

      await tester.enterText(find.byType(TextFormField).first, 'DR DRAFT TEST');
      await tester.pumpAndSettle(const Duration(milliseconds: 450));
      expect(container.read(doctorFormDraftProvider)?['name'], 'DR DRAFT TEST');
    });
  });

  group('Third-person / unsaved mobile receipt sheet', () {
    test('buildPaymentReceiptText includes party, amount, mode, and bills', () {
      const p = Party(id: 'p1', name: 'TEST MEDICAL', outstanding: 1200);
      final text = buildPaymentReceiptText(
        p,
        amount: 500,
        mode: 'Cash',
        date: DateTime(2026, 12, 30),
        bills: const [PaymentBillAllocation(billId: 'b1', billNo: 'SLR001', amount: 500)],
      );
      expect(text, contains('TEST MEDICAL'));
      expect(text, contains('SLR001'));
      expect(text, contains('Cash'));
    });

    testWidgets('receipt share sheet allows entering third-person WhatsApp number', (tester) async {
      const p = Party(id: 'p1', name: 'NO MOBILE PARTY', mobile: '', outstanding: 500);
      await tester.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (ctx) => Scaffold(
              body: ElevatedButton(
                onPressed: () => showSharePaymentReceiptSheet(
                  ctx,
                  p,
                  amount: 500,
                  mode: 'UPI',
                  date: DateTime(2026, 12, 30),
                ),
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('Open'));
      await tester.pumpAndSettle();

      expect(find.text('Share Payment Receipt'), findsOneWidget);
      expect(find.text('Pick Chat / Share via Apps'), findsOneWidget);
      expect(find.textContaining('Send on WhatsApp'), findsNothing);

      await tester.enterText(find.byType(TextField), '9876543210');
      await tester.pumpAndSettle();
      expect(find.text('Send on WhatsApp (9876543210)'), findsOneWidget);
    });
  });
}
