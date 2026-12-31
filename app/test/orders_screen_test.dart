import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:neosoft_mr/core/theme/app_theme.dart';
import 'package:neosoft_mr/data/models/models.dart';
import 'package:neosoft_mr/data/providers.dart';
import 'package:neosoft_mr/data/repository.dart';
import 'package:neosoft_mr/features/orders/orders_screen.dart';

class _FakeOrdersRepo implements Repo {
  _FakeOrdersRepo(this.allOrders, {this.allSamples = const []});
  final List<SalesOrder> allOrders;
  final List<SampleIssue> allSamples;

  @override
  Stream<List<SalesOrder>> orders({String? mrId, String? partyId, required DateTime from, required DateTime to}) =>
      Stream.value(allOrders);

  @override
  Stream<List<SampleIssue>> sampleIssues({String? mrId}) => Stream.value(allSamples);

  @override
  Stream<List<Party>> parties() => Stream.value(const []);

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  const mrManish = AppUser(
    id: 'mr-manish',
    name: 'Manish',
    username: 'manish',
    email: 'manish@test.com',
    mobile: '',
    role: UserRole.mr,
    areaIds: [],
    companyList: [],
    active: true,
  );

  final sampleOrders = [
    SalesOrder(
      id: 'ord-own-pending',
      orderNo: 101,
      partyId: 'p-1',
      partyName: 'OWN PENDING MEDICAL',
      areaName: 'Surat',
      mrId: 'mr-manish',
      mrName: 'Manish',
      rateType: RateType.net,
      status: OrderStatus.pending,
      remarks: '',
      items: const [],
      subTotal: 0,
      discount: 0,
      gst: 0,
      total: 0,
      createdAt: DateTime.now(),
    ),
    SalesOrder(
      id: 'ord-own-billed-unassigned',
      orderNo: 102,
      billNo: 'SLT001',
      partyId: 'p-2',
      partyName: 'OWN UNASSIGNED BILL',
      areaName: 'Surat',
      mrId: 'mr-manish',
      mrName: 'Manish',
      rateType: RateType.net,
      status: OrderStatus.billed,
      remarks: '',
      items: const [],
      subTotal: 100,
      discount: 0,
      gst: 5,
      total: 105,
      createdAt: DateTime.now(),
    ),
    SalesOrder(
      id: 'ord-assigned-bill',
      orderNo: 103,
      billNo: 'SLT002',
      partyId: 'p-3',
      partyName: 'ASSIGNED DELIVERY BILL',
      areaName: 'Surat',
      mrId: 'mr-pradip',
      mrName: 'Pradip',
      deliveryMrId: 'mr-manish',
      deliveryMrName: 'Manish',
      rateType: RateType.net,
      status: OrderStatus.billed,
      remarks: '',
      items: const [],
      subTotal: 200,
      discount: 0,
      gst: 10,
      total: 210,
      createdAt: DateTime.now(),
    ),
    SalesOrder(
      id: 'ord-assigned-cancelled',
      orderNo: 104,
      billNo: 'SLT003',
      partyId: 'p-4',
      partyName: 'CANCELLED ASSIGNED BILL',
      areaName: 'Surat',
      mrId: 'mr-pradip',
      mrName: 'Pradip',
      deliveryMrId: 'mr-manish',
      deliveryMrName: 'Manish',
      rateType: RateType.net,
      status: OrderStatus.cancelled,
      remarks: '',
      items: const [],
      subTotal: 300,
      discount: 0,
      gst: 15,
      total: 315,
      createdAt: DateTime.now(),
    ),
    SalesOrder(
      id: 'ord-assigned-delivered',
      orderNo: 105,
      billNo: 'SLT004',
      partyId: 'p-5',
      partyName: 'ALREADY DELIVERED BILL',
      areaName: 'Surat',
      mrId: 'mr-pradip',
      mrName: 'Pradip',
      deliveryMrId: 'mr-manish',
      deliveryMrName: 'Manish',
      rateType: RateType.net,
      status: OrderStatus.delivered,
      remarks: '',
      items: const [],
      subTotal: 400,
      discount: 0,
      gst: 20,
      total: 420,
      createdAt: DateTime.now(),
    ),
    SalesOrder(
      id: 'ord-assigned-in-transit',
      orderNo: 106,
      billNo: 'SLT005',
      partyId: 'p-6',
      partyName: 'IN TRANSIT DELIVERY BILL',
      areaName: 'Surat',
      mrId: 'mr-pradip',
      mrName: 'Pradip',
      deliveryMrId: 'mr-manish',
      deliveryMrName: 'Manish',
      rateType: RateType.net,
      status: OrderStatus.dispatched,
      remarks: '',
      items: const [],
      subTotal: 500,
      discount: 0,
      gst: 25,
      total: 525,
      createdAt: DateTime.now(),
    ),
  ];

  testWidgets('Orders tab shows only own booked orders and excludes cross-salesman deliveries', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          repoProvider.overrideWithValue(_FakeOrdersRepo(sampleOrders)),
          currentUserProvider.overrideWith((ref) => Stream.value(mrManish)),
          orderDraftsProvider.overrideWithValue(const []),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const OrdersScreen(mode: OrdersViewMode.orders),
        ),
      ),
    );

    await tester.pump();
    await tester.pump(const Duration(seconds: 1));

    expect(find.text('OWN PENDING MEDICAL'), findsOneWidget);
    expect(find.text('OWN UNASSIGNED BILL'), findsOneWidget);
    expect(find.text('ASSIGNED DELIVERY BILL'), findsNothing);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 1));
  });

  testWidgets('Delivery tab shows only sold bills assigned by Admin for delivery', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          repoProvider.overrideWithValue(_FakeOrdersRepo(sampleOrders)),
          currentUserProvider.overrideWith((ref) => Stream.value(mrManish)),
          orderDraftsProvider.overrideWithValue(const []),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const OrdersScreen(mode: OrdersViewMode.delivery),
        ),
      ),
    );

    await tester.pump();
    await tester.pump(const Duration(seconds: 1));

    expect(find.text('ASSIGNED DELIVERY BILL'), findsOneWidget);
    expect(find.text('IN TRANSIT DELIVERY BILL'), findsOneWidget);
    expect(find.text('OWN UNASSIGNED BILL'), findsNothing);
    expect(find.text('OWN PENDING MEDICAL'), findsNothing);
    expect(find.text('CANCELLED ASSIGNED BILL'), findsNothing);
    expect(find.text('ALREADY DELIVERED BILL'), findsNothing);
    expect(find.text('In transit'), findsOneWidget);

    // Filter to Billed -> Dispatch only (never Dispatch + Delivered together)
    await tester.tap(find.text('Billed'));
    await tester.pump();
    expect(find.text('ASSIGNED DELIVERY BILL'), findsOneWidget);
    expect(find.text('IN TRANSIT DELIVERY BILL'), findsNothing);
    expect(find.text('Select all (1)'), findsOneWidget);
    await tester.tap(find.text('Select all (1)'));
    await tester.pump();
    expect(find.text('Dispatch (1)'), findsOneWidget);
    expect(find.text('Mark Delivered (1)'), findsNothing);

    await tester.tap(find.text('Clear'));
    await tester.pump();

    // Filter to In transit -> Mark Delivered only
    await tester.tap(find.text('In transit'));
    await tester.pump();
    expect(find.text('IN TRANSIT DELIVERY BILL'), findsOneWidget);
    expect(find.text('ASSIGNED DELIVERY BILL'), findsNothing);
    await tester.tap(find.text('Select all (1)'));
    await tester.pump();
    expect(find.text('Dispatch (1)'), findsNothing);
    expect(find.text('Mark Delivered (1)'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 1));
  });

  testWidgets('OrdersScreen displays Sample orders under All and Sample filter chip', (tester) async {
    final now = DateTime.now();
    final sample = SampleIssue(
      id: 'smp-1',
      voucherNo: 'SMP-007',
      mrId: 'mr-manish',
      mrName: 'Manish',
      doctorName: 'Amit Patel',
      date: now,
      dateKey: '${now.year}-${now.month.toString().padLeft(2, '0')}-${now.day.toString().padLeft(2, '0')}',
      monthKey: '${now.year}-${now.month.toString().padLeft(2, '0')}',
      totalQty: 5,
      items: const [SampleItem(productId: 'p1', productName: 'MOXIPORT-625', qty: 5)],
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          repoProvider.overrideWithValue(_FakeOrdersRepo(sampleOrders, allSamples: [sample])),
          currentUserProvider.overrideWith((ref) => Stream.value(mrManish)),
          orderDraftsProvider.overrideWithValue(const []),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const OrdersScreen(mode: OrdersViewMode.orders),
        ),
      ),
    );

    await tester.pump();
    await tester.pump(const Duration(seconds: 1));

    expect(find.text('Sample orders (1)'), findsOneWidget);
    expect(find.text('SMP-007'), findsOneWidget);
    expect(find.text('• MOXIPORT-625'), findsOneWidget);

    await tester.tap(find.text('Sample (1)'));
    await tester.pumpAndSettle();

    expect(find.text('SMP-007'), findsOneWidget);
    expect(find.text('OWN PENDING MEDICAL'), findsNothing);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 1));
  });
}
