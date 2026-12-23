import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:neosoft_mr/core/theme/app_theme.dart';
import 'package:neosoft_mr/data/models/models.dart';
import 'package:neosoft_mr/data/providers.dart';
import 'package:neosoft_mr/features/orders/order_detail_screen.dart';

void main() {
  testWidgets('Real OrderDetailScreen renders with product-ready order', (tester) async {
    final sample = SalesOrder(
      id: 'ord-1',
      orderNo: 100028,
      billNo: 'A-28',
      partyId: 'p-1',
      partyName: 'VINAYAK MEDICAL & GEN STORE',
      areaName: 'Surat',
      mrId: 'u-1',
      mrName: 'Manish',
      rateType: RateType.net,
      scheme: '',
      status: OrderStatus.ready,
      remarks: '',
      items: const [
        OrderItem(
          productId: 'pr-1',
          productName: 'PARACETAMOL 500',
          packing: '10x10',
          qty: 10,
          free: 0,
          rate: 50,
          mrp: 80,
          discPct: 0,
          gstPct: 5,
          batchNo: 'B123',
          expiry: '12/27',
        ),
      ],
      subTotal: 500,
      discount: 0,
      gst: 25.4,
      roundOff: -0.4,
      total: 525,
      createdAt: DateTime(2026, 12, 19, 12, 0),
      timeline: [
        OrderEvent(status: OrderStatus.pending, at: DateTime(2026, 12, 19, 12, 0), by: 'Manish'),
        OrderEvent(status: OrderStatus.billed, at: DateTime(2026, 12, 19, 13, 0), by: 'Admin'),
        OrderEvent(status: OrderStatus.ready, at: DateTime(2026, 12, 19, 14, 0), by: 'Admin'),
      ],
    );

    const admin = AppUser(
      id: 'admin-1',
      name: 'Admin',
      username: 'admin',
      email: 'admin@test.com',
      mobile: '',
      role: UserRole.admin,
      areaIds: [],
      companyList: [],
      active: true,
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          orderProvider('ord-1').overrideWith((ref) => Stream.value(sample)),
          partyProvider('p-1').overrideWith((ref) => Stream.value(const Party(
                id: 'p-1',
                name: 'VINAYAK MEDICAL & GEN STORE',
                areaName: 'Surat',
                mrId: 'mr-hardik',
                mrName: 'Hardik',
              ))),
          currentUserProvider.overrideWith((ref) => Stream.value(admin)),
          saleControlsProvider.overrideWith((ref) => Stream.value(const SaleControls())),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: Builder(
            builder: (context) => ElevatedButton(
              onPressed: () => Navigator.of(context).push(
                MaterialPageRoute<void>(builder: (_) => const OrderDetailScreen(id: 'ord-1')),
              ),
              child: const Text('Open'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('Open'));
    await tester.pump();
    await tester.pump();
    await tester.pump(const Duration(seconds: 2));

    expect(find.text('Dispatch'), findsNWidgets(2));
    expect(find.text('Placed'), findsOneWidget);
    expect(find.text('Delivered'), findsOneWidget);
    expect(find.text('VINAYAK MEDICAL & GEN STORE'), findsOneWidget);
    expect(find.text('Surat · Hardik'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Round off'), 300, scrollable: find.byType(Scrollable).first);
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('Round off'), findsOneWidget);
    expect(find.text('− ₹0.40'), findsOneWidget);
    expect(find.text('₹525'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 2));
  });

  testWidgets('Cross-salesman delivery shows products and quantities but hides rates and amounts', (tester) async {
    final sample = SalesOrder(
      id: 'ord-2',
      orderNo: 100029,
      billNo: 'SLT001',
      partyId: 'p-1',
      partyName: 'OMKAR MEDICAL STORE',
      areaName: 'Botad',
      mrId: 'mr-booking',
      mrName: 'Pradip',
      deliveryMrId: 'mr-delivery',
      deliveryMrName: 'Manish',
      rateType: RateType.net,
      status: OrderStatus.dispatched,
      remarks: '',
      items: const [
        OrderItem(productId: 'pr-1', productName: 'PARACETAMOL 500', packing: '10x10', qty: 10, free: 2, rate: 50, mrp: 80, gstPct: 5),
      ],
      subTotal: 500,
      discount: 0,
      gst: 25,
      roundOff: 0,
      total: 525,
      createdAt: DateTime(2026, 12, 22, 12, 0),
    );

    const deliveryUser = AppUser(
      id: 'mr-delivery',
      name: 'Manish',
      username: 'manish',
      email: 'manish@test.com',
      mobile: '',
      role: UserRole.mr,
      areaIds: [],
      companyList: [],
      active: true,
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          orderProvider('ord-2').overrideWith((ref) => Stream.value(sample)),
          partyProvider('p-1').overrideWith((ref) => Stream.value(null)),
          currentUserProvider.overrideWith((ref) => Stream.value(deliveryUser)),
          saleControlsProvider.overrideWith((ref) => Stream.value(const SaleControls())),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const OrderDetailScreen(id: 'ord-2'),
        ),
      ),
    );

    await tester.pump();
    await tester.pump(const Duration(seconds: 2));

    expect(find.text('OMKAR MEDICAL STORE'), findsAtLeastNWidgets(1));
    expect(find.text('Bill SLT001'), findsAtLeastNWidgets(1));
    expect(find.text('PARACETAMOL 500'), findsOneWidget);
    expect(find.text('Qty 10 + 2 free'), findsOneWidget);
    expect(find.textContaining('₹50'), findsNothing);
    expect(find.textContaining('₹525'), findsNothing);
    expect(find.text('Grand total'), findsNothing);
    expect(find.text('Invoice PDF'), findsNothing);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 2));
  });
}
