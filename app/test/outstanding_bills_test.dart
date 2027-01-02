import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:neosoft_mr/core/theme/app_theme.dart';
import 'package:neosoft_mr/core/utils/formatters.dart';
import 'package:neosoft_mr/data/models/models.dart';
import 'package:neosoft_mr/data/providers.dart';
import 'package:neosoft_mr/features/outstanding/outstanding_screen.dart';
import 'package:neosoft_mr/features/outstanding/settle_outstanding_screen.dart';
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

  testWidgets('SettleOutstandingScreen supports month toggles, Total Adjust FIFO, and CN Setup', (tester) async {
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
      name: 'VINAYAK MEDICAL & GEN STORE',
      areaName: 'Parvat Patiya',
      mrId: 'mr-manish',
      mrName: 'Manish',
      outstanding: 1500,
    );
    final orders = [
      SalesOrder(
        id: 'o-oct',
        orderNo: 4147,
        billNo: '4147',
        partyId: 'p-1',
        partyName: 'VINAYAK MEDICAL & GEN STORE',
        areaName: 'Parvat Patiya',
        mrId: 'mr-manish',
        mrName: 'Manish',
        rateType: RateType.net,
        items: const [],
        subTotal: 1000,
        discount: 0,
        gst: 0,
        total: 1000,
        status: OrderStatus.billed,
        remarks: 'ONLY BILL 21ST MA BANNAVYU',
        billedAt: DateTime(2026, 10, 21),
        createdAt: DateTime(2026, 10, 21),
      ),
      SalesOrder(
        id: 'o-nov',
        orderNo: 4431,
        billNo: '4431',
        partyId: 'p-1',
        partyName: 'VINAYAK MEDICAL & GEN STORE',
        areaName: 'Parvat Patiya',
        mrId: 'mr-manish',
        mrName: 'Manish',
        rateType: RateType.net,
        items: const [],
        subTotal: 500,
        discount: 0,
        gst: 0,
        total: 500,
        status: OrderStatus.delivered,
        remarks: '',
        billedAt: DateTime(2026, 11, 2),
        createdAt: DateTime(2026, 11, 2),
      ),
      SalesOrder(
        id: 'cn-1',
        orderNo: 901,
        billNo: 'SR-901',
        partyId: 'p-1',
        partyName: 'VINAYAK MEDICAL & GEN STORE',
        areaName: 'Parvat Patiya',
        mrId: 'mr-manish',
        mrName: 'Manish',
        rateType: RateType.net,
        items: const [],
        subTotal: -200,
        discount: 0,
        gst: 0,
        total: -200,
        status: OrderStatus.billed,
        remarks: '',
        isReturn: true,
        cnMode: 'manual',
        cnAmount: 200,
        cnUsedAmount: 0,
        createdAt: DateTime(2026, 11, 5),
      ),
    ];

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          currentUserProvider.overrideWith((ref) => Stream.value(manish)),
          partiesProvider.overrideWith((ref) => Stream.value([party])),
          saleControlsProvider.overrideWith((ref) => Stream.value(const SaleControls())),
          partyOrdersProvider('p-1').overrideWith((ref) => Stream.value(orders)),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const SettleOutstandingScreen(initialPartyId: 'p-1'),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));

    expect(find.text('VINAYAK MEDICAL & GEN STORE'), findsOneWidget);
    expect(find.text('Oct 2026'), findsOneWidget);
    expect(find.text('Nov 2026'), findsOneWidget);
    expect(find.text('CN Setup (1)'), findsOneWidget);
    expect(find.text('Bills (2)'), findsOneWidget);
    expect(find.text('0 selected'), findsOneWidget);

    // Tap Oct 2026 month pill -> selects Oct bill automatically
    await tester.tap(find.text('Oct 2026'));
    await tester.pump();
    expect(find.text('1 selected'), findsOneWidget);
    expect(find.text('Selected'), findsOneWidget);

    // Typing Total Adjust 1200 allocates FIFO across Oct (1000) + Nov (200)
    await tester.enterText(find.widgetWithText(TextField, 'Total Adjust'), '1200');
    await tester.pump();
    expect(find.text('2 selected'), findsOneWidget);
    expect(find.text('₹1,200.00'), findsAtLeastNWidgets(1));
  });

  testWidgets('OutstandingScreen & SettleOutstandingScreen show Payment request pending and Request MR', (tester) async {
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
    const pradip = AppUser(
      id: 'mr-pradip',
      name: 'Pradip',
      username: 'pradip',
      email: 'p@test.com',
      mobile: '',
      role: UserRole.mr,
      areaIds: [],
      companyList: [],
      active: true,
    );
    const party = Party(
      id: 'p-1',
      name: 'SHREEJI PHARMA',
      areaName: 'Adajan',
      mrId: 'mr-pradip',
      mrName: 'Pradip',
      outstanding: 2500,
    );
    const req = PaymentCollectionRequest(
      id: 'req-1',
      partyId: 'p-1',
      partyName: 'SHREEJI PHARMA',
      areaName: 'Adajan',
      fromMrId: 'mr-manish',
      fromMrName: 'Manish',
      toMrId: 'mr-pradip',
      toMrName: 'Pradip',
      amount: 2500,
      status: 'requested',
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          currentUserProvider.overrideWith((ref) => Stream.value(pradip)),
          usersProvider.overrideWith((ref) => Stream.value(const [manish, pradip])),
          partiesProvider.overrideWith((ref) => Stream.value([party])),
          saleControlsProvider.overrideWith((ref) => Stream.value(const SaleControls())),
          paymentCollectionRequestsProvider.overrideWith((ref) => Stream.value([req])),
          pendingPaymentsProvider.overrideWith((ref) => Stream.value(const [])),
          partyOrdersProvider('p-1').overrideWith((ref) => Stream.value(const [])),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const OutstandingScreen(showBack: false),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));

    expect(find.text('SHREEJI PHARMA'), findsOneWidget);
    expect(find.text('Payment request pending'), findsOneWidget);

    await tester.tap(find.text('SHREEJI PHARMA'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('Request MR'), findsOneWidget);
    expect(find.textContaining('Manish → Pradip'), findsOneWidget);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          currentUserProvider.overrideWith((ref) => Stream.value(pradip)),
          usersProvider.overrideWith((ref) => Stream.value(const [manish, pradip])),
          partiesProvider.overrideWith((ref) => Stream.value([party])),
          saleControlsProvider.overrideWith((ref) => Stream.value(const SaleControls())),
          paymentCollectionRequestsProvider.overrideWith((ref) => Stream.value([req])),
          pendingPaymentsProvider.overrideWith((ref) => Stream.value(const [])),
          partyOrdersProvider('p-1').overrideWith((ref) => Stream.value(const [])),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const SettleOutstandingScreen(initialPartyId: 'p-1', initialRequestId: 'req-1'),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.text('Payment request pending'), findsOneWidget);
    expect(find.text('Request MR'), findsOneWidget);
    expect(find.textContaining('Awaiting MR collection'), findsOneWidget);

    await tester.tap(find.text('Request MR'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('Send Payment Collection Request'), findsOneWidget);
    expect(find.text('Manish'), findsOneWidget);
    expect(find.text('Send Request'), findsOneWidget);
  });

  test('billScopeMrIdProvider is null when MR has showAllOutstanding and falls back to mrId otherwise', () async {
    const pradip = AppUser(
      id: 'sm-03FQO',
      name: 'Pradip',
      username: 'pradip',
      email: 'p@test.com',
      mobile: '',
      role: UserRole.mr,
      areaIds: [],
      companyList: [],
      active: true,
    );

    final allowedContainer = ProviderContainer(
      overrides: [
        currentUserProvider.overrideWith((_) => Stream.value(pradip)),
        saleControlsProvider.overrideWith(
          (_) => Stream.value(
            const SaleControls(
              mrRules: {
                'sm-03FQO': MrSaleRule(partyMode: 'all', showAllOutstanding: true),
              },
            ),
          ),
        ),
      ],
    );
    addTearDown(allowedContainer.dispose);
    await allowedContainer.read(currentUserProvider.future);
    await allowedContainer.read(saleControlsProvider.future);
    expect(allowedContainer.read(billScopeMrIdProvider), isNull);

    final scopedContainer = ProviderContainer(
      overrides: [
        currentUserProvider.overrideWith((_) => Stream.value(pradip)),
        saleControlsProvider.overrideWith(
          (_) => Stream.value(
            const SaleControls(
              mrRules: {
                'sm-03FQO': MrSaleRule(partyMode: 'own', showAllOutstanding: false),
              },
            ),
          ),
        ),
      ],
    );
    addTearDown(scopedContainer.dispose);
    await scopedContainer.read(currentUserProvider.future);
    await scopedContainer.read(saleControlsProvider.future);
    expect(scopedContainer.read(billScopeMrIdProvider), 'sm-03FQO');
  });

  testWidgets('OutstandingScreen shows FIFO adjusted label and Sale Returns section', (tester) async {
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
      id: 'p-vishal',
      name: 'DR VISHAL ZINZALA',
      areaName: 'Bhestan',
      mrId: 'mr-manish',
      mrName: 'Manish',
      outstanding: 5847,
    );
    SalesOrder makeOrder({
      required String id,
      required int orderNo,
      required String billNo,
      required double total,
      required DateTime createdAt,
      bool isReturn = false,
    }) =>
        SalesOrder(
          id: id,
          orderNo: orderNo,
          billNo: billNo,
          isReturn: isReturn,
          source: 'NeoSoft invoice',
          partyId: 'p-vishal',
          partyName: 'DR VISHAL ZINZALA',
          areaName: 'Bhestan',
          mrId: 'mr-manish',
          mrName: 'Manish',
          rateType: RateType.net,
          items: const [],
          subTotal: total,
          discount: 0,
          gst: 0,
          total: total,
          status: OrderStatus.billed,
          remarks: '',
          createdAt: createdAt,
        );

    final orders = [
      makeOrder(id: 'inv-SLRETACCT-6', orderNo: 6, billNo: '6', total: -378, isReturn: true, createdAt: DateTime(2026, 5, 18)),
      makeOrder(id: 'inv-SLTICASH-3384', orderNo: 3384, billNo: 'T-3384', total: 1407, createdAt: DateTime(2026, 9, 19)),
      makeOrder(id: 'inv-SLTICASH-3838', orderNo: 3838, billNo: 'T-3838', total: 3518, createdAt: DateTime(2026, 10, 8)),
      makeOrder(id: 'inv-SLTICASH-4375', orderNo: 4375, billNo: 'T-4375', total: 1300, createdAt: DateTime(2026, 10, 30)),
    ];

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          currentUserProvider.overrideWith((_) => Stream.value(manish)),
          usersProvider.overrideWith((_) => Stream.value(const [manish])),
          partiesProvider.overrideWith((_) => Stream.value([party])),
          saleControlsProvider.overrideWith((_) => Stream.value(const SaleControls())),
          paymentCollectionRequestsProvider.overrideWith((_) => Stream.value(const [])),
          pendingPaymentsProvider.overrideWith((_) => Stream.value(const [])),
          partyOrdersProvider('p-vishal').overrideWith((_) => Stream.value(orders)),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const OutstandingScreen(showBack: false),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));

    await tester.tap(find.text('DR VISHAL ZINZALA'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.text('T-3384'), findsOneWidget);
    expect(find.text('₹1,029.00'), findsOneWidget);
    expect(find.textContaining('Bill ₹1,407.00'), findsOneWidget);
    expect(find.textContaining('Adj ₹378.00'), findsOneWidget);
    expect(find.text('Sale Returns (1)'), findsOneWidget);
    expect(find.text('Return 6'), findsOneWidget);
    expect(find.text('-₹378.00'), findsNWidgets(2));

    final tbl = tester.widget<Table>(find.byType(Table));
    expect(tbl.columnWidths?[0], isA<IntrinsicColumnWidth>());
    expect(tbl.columnWidths?[1], isA<IntrinsicColumnWidth>());
    expect(tbl.columnWidths?[2], isA<IntrinsicColumnWidth>());
    expect(tbl.columnWidths?[3], isA<FlexColumnWidth>());
  });
}
