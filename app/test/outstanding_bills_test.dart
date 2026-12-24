import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:neosoft_mr/core/theme/app_theme.dart';
import 'package:neosoft_mr/core/utils/formatters.dart';
import 'package:neosoft_mr/data/models/models.dart';
import 'package:neosoft_mr/data/providers.dart';
import 'package:neosoft_mr/features/outstanding/outstanding_screen.dart';
import 'package:neosoft_mr/features/parties/party_detail_screen.dart';

void main() {
  testWidgets('OutstandingScreen expands party to show clickable bill-wise pending dues', (tester) async {
    const manish = AppUser(
      id: 'mr-manish',
      name: 'Manish',
      username: 'manish',
      email: 'm@test.com',
      mobile: '',
      role: UserRole.mr,
      areaIds: [],
      companyList: [],
      active: true,
    );

    const party = Party(
      id: 'p-1',
      name: 'HAKEEM CHICHI SONS',
      areaName: 'Bhagal',
      mrId: 'mr-manish',
      mrName: 'Manish',
      outstanding: 1500,
    );

    final bills = [
      SalesOrder(
        id: 'ord-1',
        orderNo: 101,
        billNo: 'SLR025',
        partyId: 'p-1',
        partyName: 'HAKEEM CHICHI SONS',
        areaName: 'Bhagal',
        mrId: 'mr-manish',
        mrName: 'Manish',
        rateType: RateType.net,
        items: const [],
        subTotal: 1000,
        discount: 0,
        gst: 0,
        total: 1000,
        paidAmount: 0,
        status: OrderStatus.billed,
        remarks: '',
        createdAt: DateTime(2026, 12, 20),
      ),
      SalesOrder(
        id: 'ord-2',
        orderNo: 102,
        billNo: 'SLR026',
        partyId: 'p-1',
        partyName: 'HAKEEM CHICHI SONS',
        areaName: 'Bhagal',
        mrId: 'mr-manish',
        mrName: 'Manish',
        rateType: RateType.net,
        items: const [],
        subTotal: 1000,
        discount: 0,
        gst: 0,
        total: 1000,
        paidAmount: 500,
        status: OrderStatus.delivered,
        remarks: '',
        createdAt: DateTime(2026, 12, 22),
      ),
    ];

    final router = GoRouter(
      initialLocation: '/dues',
      routes: [
        GoRoute(path: '/dues', builder: (_, _) => const OutstandingScreen(showBack: false)),
        GoRoute(path: '/order/:id', builder: (_, s) => Scaffold(body: Center(child: Text('OrderScreen:${s.pathParameters['id']}')))),
        GoRoute(path: '/party/:id', builder: (_, s) => Scaffold(body: Center(child: Text('PartyScreen:${s.pathParameters['id']}')))),
      ],
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          currentUserProvider.overrideWith((ref) => Stream.value(manish)),
          partiesProvider.overrideWith((ref) => Stream.value([party])),
          saleControlsProvider.overrideWith((ref) => Stream.value(const SaleControls())),
          partyOrdersProvider('p-1').overrideWith((ref) => Stream.value(bills)),
        ],
        child: MaterialApp.router(theme: AppTheme.light, routerConfig: router),
      ),
    );

    await tester.pump();
    await tester.pump(const Duration(seconds: 1));

    // Top filter controls visible
    expect(find.text('All areas'), findsOneWidget);
    expect(find.text('Sort: Highest'), findsOneWidget);

    // Salesman group is expanded by default, so HAKEEM CHICHI SONS is immediately visible.
    expect(find.text('HAKEEM CHICHI SONS'), findsOneWidget);
    await tester.tap(find.text('HAKEEM CHICHI SONS'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));

    expect(find.text('Pending bills (2)'), findsOneWidget);
    expect(find.textContaining('SLR026'), findsOneWidget);
    expect(find.textContaining('SLR025'), findsOneWidget);
    expect(find.textContaining('Paid ₹500.00'), findsOneWidget);
    expect(find.text('₹500.00'), findsOneWidget);
    expect(find.text('₹1,000.00'), findsOneWidget);

    // Tapping a bill opens OrderDetailScreen (/order/ord-2)
    await tester.tap(find.textContaining('SLR026'));
    await tester.pumpAndSettle();
    expect(find.text('OrderScreen:ord-2'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 1));
  });

  test('whatsappUri formats Indian mobile number and general share link', () {
    final withMobile = whatsappUri('Hello ₹500', mobile: '98765-43210');
    expect(withMobile.toString(), startsWith('https://wa.me/919876543210?text='));

    final general = whatsappUri('Summary report');
    expect(general.toString(), startsWith('https://wa.me/?text='));
  });

  test('buildOutstandingWhatsAppText includes bill-wise entries with date', () {
    const party = Party(id: 'p-1', name: 'HAKEEM CHICHI SONS', areaName: 'Bhagal', outstanding: 1500);
    final b1 = SalesOrder(
      id: 'o-1',
      orderNo: 1,
      billNo: 'SLR025',
      partyId: 'p-1',
      partyName: 'HAKEEM CHICHI SONS',
      areaName: 'Bhagal',
      mrId: 'mr-1',
      mrName: 'Manish',
      rateType: RateType.net,
      items: const [],
      subTotal: 1000,
      discount: 0,
      gst: 0,
      total: 1000,
      status: OrderStatus.billed,
      remarks: '',
      billedAt: DateTime(2026, 12, 20),
      createdAt: DateTime(2026, 12, 20),
    );
    final b2 = SalesOrder(
      id: 'o-2',
      orderNo: 2,
      billNo: 'SLR026',
      partyId: 'p-1',
      partyName: 'HAKEEM CHICHI SONS',
      areaName: 'Bhagal',
      mrId: 'mr-1',
      mrName: 'Manish',
      rateType: RateType.net,
      items: const [],
      subTotal: 1000,
      discount: 0,
      gst: 0,
      total: 1000,
      paidAmount: 500,
      status: OrderStatus.delivered,
      remarks: '',
      billedAt: DateTime(2026, 12, 22),
      createdAt: DateTime(2026, 12, 22),
    );

    final msg = buildOutstandingWhatsAppText(party, unpaidBills: [(order: b1, due: 1000), (order: b2, due: 500)]);
    expect(msg, startsWith('...OUTSTANDING PAYMENT REMINDER...'));
    expect(msg, contains('Dear HAKEEM CHICHI SONS,'));
    expect(msg, contains('Pending Bills:\n-------------*-------------'));
    expect(msg, contains('Invoice No : SLR025\nDate : 20-12-2026\nDue Amount : 1000.0'));
    expect(msg, contains('Invoice No : SLR026\nDate : 22-12-2026\nDue Amount : 500.0'));
    expect(msg, contains('Total pending Amount: ₹1,500.00 rs.'));
    expect(msg, endsWith('Regards,\nMediport Pharma Pvt Ltd'));
  });
}
