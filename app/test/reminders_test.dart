import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:neosoft_mr/core/theme/app_theme.dart';
import 'package:neosoft_mr/data/models/models.dart';
import 'package:neosoft_mr/data/providers.dart';
import 'package:neosoft_mr/features/dashboard/dashboard_screen.dart';
import 'package:neosoft_mr/features/doctors/doctor_detail_screen.dart';

SalesOrder _order({
  required String id,
  required OrderStatus status,
  DateTime? billedAt,
  required List<OrderItem> items,
  bool isReturn = false,
}) =>
    SalesOrder(
      id: id,
      orderNo: 1,
      partyId: 'party1',
      partyName: 'Party 1',
      areaName: 'Bhagal',
      mrId: 'mr1',
      mrName: 'MR 1',
      rateType: RateType.net,
      items: items,
      subTotal: 1000,
      discount: 0,
      gst: 120,
      total: 1120,
      status: status,
      remarks: '',
      isReturn: isReturn,
      billedAt: billedAt,
      createdAt: billedAt ?? DateTime(2026, 12, 20),
    );

void main() {
  test('AppNotification payment_reminder remains active until resolved', () {
    final activeRem = AppNotification(
      id: 'n1',
      userId: 'mr1',
      type: 'payment_reminder',
      partyId: 'p1',
      partyName: 'Shree Medical',
      total: 4500,
      title: 'Collect payment',
      message: 'Collect Rs. 4,500',
      read: true,
      resolved: false,
      createdAt: DateTime(2026, 12, 28, 10),
    );
    final resolvedRem = AppNotification(
      id: 'n2',
      userId: 'mr1',
      type: 'payment_reminder',
      partyId: 'p1',
      partyName: 'Shree Medical',
      total: 4500,
      read: true,
      resolved: true,
      createdAt: DateTime(2026, 12, 28, 10),
    );
    final deliveryUnread = AppNotification(
      id: 'n3',
      userId: 'mr1',
      type: 'delivery_assigned',
      orderId: 'o1',
      billNo: 'T-101',
      read: false,
      createdAt: DateTime(2026, 12, 28, 10),
    );
    final deliveryRead = AppNotification(
      id: 'n4',
      userId: 'mr1',
      type: 'delivery_assigned',
      orderId: 'o1',
      billNo: 'T-101',
      read: true,
      createdAt: DateTime(2026, 12, 28, 10),
    );

    expect(activeRem.isPaymentReminder, isTrue);
    expect(activeRem.isActive, isTrue);
    expect(resolvedRem.isActive, isFalse);
    expect(deliveryUnread.isActive, isTrue);
    expect(deliveryRead.isActive, isFalse);
  });

  test('buildDoctorReminderItems puts prescribed products first and preserves contents', () {
    final products = [
      const Product(id: 'p_zeta', name: 'Zeta Tab', packing: '10x10', drugName: 'Azithromycin 500mg', active: true),
      const Product(id: 'p_alpha', name: 'Alpha Cap', packing: '10x10', drugName: 'Omeprazole 20mg', active: true),
      const Product(id: 'p_pres1', name: 'Methyport-OK', packing: '10x15', drugName: 'Methylcobalamin + Pregabalin', active: true),
      const Product(id: 'p_pres2', name: 'Boneport CP', packing: '10x10', drugName: 'Calcitriol + Calcium + Zinc', active: true),
      const Product(id: 'p_inactive', name: 'Old Discontinued', packing: '10x10', drugName: 'Old Salt', active: false),
    ];

    final orders = [
      _order(
        id: 'o1',
        status: OrderStatus.billed,
        billedAt: DateTime(2026, 12, 20),
        items: const [
          OrderItem(productId: 'p_pres1', productName: 'Methyport-OK', packing: '10x15', qty: 10, rate: 100),
          OrderItem(productId: 'p_pres2', productName: 'Boneport CP', packing: '10x10', qty: 5, rate: 100),
        ],
      ),
      _order(
        id: 'o2',
        status: OrderStatus.delivered,
        billedAt: DateTime(2026, 12, 24),
        items: const [
          OrderItem(productId: 'p_pres1', productName: 'Methyport-OK', packing: '10x15', qty: 20, rate: 100),
        ],
      ),
      _order(
        id: 'o_cancel',
        status: OrderStatus.cancelled,
        billedAt: DateTime(2026, 12, 25),
        items: const [
          OrderItem(productId: 'p_alpha', productName: 'Alpha Cap', packing: '10x10', qty: 10, rate: 50),
        ],
      ),
    ];

    final list = buildDoctorReminderItems(products, orders);

    expect(list.map((e) => e.product.id).toList(), [
      'p_pres1', // 2 bills -> 1st
      'p_pres2', // 1 bill  -> 2nd
      'p_alpha', // not prescribed -> alphabetical after prescribed
      'p_zeta',  // not prescribed -> alphabetical after prescribed
    ]);
    expect(list[0].isPrescribed, isTrue);
    expect(list[0].billCount, 2);
    expect(list[2].isPrescribed, isFalse);

    const doc = Doctor(id: 'd1', name: 'Dr. Hakeem Chichi', areaId: 'a1', areaName: 'Bhagal');
    final msg = buildDoctorProductWhatsAppMessage(
      doctor: doc,
      selected: [list[0], list[2]],
      mrName: 'Mohit',
      note: 'Weekly follow-up',
    );
    expect(msg, contains('🙏 Namaste Dr. Hakeem Chichi,'));
    expect(msg, contains('🌟 Greetings from Mediport Pharma Pvt. Ltd.'));
    expect(msg, contains('📌 PRODUCT REMINDER'));
    expect(msg, contains('1. Methyport-OK'));
    expect(msg, contains('•  Methylcobalamin + Pregabalin'));
    expect(msg, contains('2. Alpha Cap'));
    expect(msg, contains('•  Omeprazole 20mg'));
    expect(msg, contains('Weekly follow-up'));
    expect(msg, contains('Team Mediport Pharma Pvt. Ltd.'));
  });

  testWidgets('DashboardScreen keeps unresolved payment_reminder visible with Collect button and hides resolved ones', (tester) async {
    final activeRem = AppNotification(
      id: 'rem1',
      userId: 'mr1',
      type: 'payment_reminder',
      partyId: 'p1',
      partyName: 'Shree Khodiyar Medical',
      total: 1455,
      title: 'Collect payment · Shree Khodiyar Medical',
      message: 'Urgent collection · Rs. 1,455',
      read: true,
      resolved: false,
      createdAt: DateTime(2026, 12, 28, 12),
    );
    final resolvedRem = AppNotification(
      id: 'rem2',
      userId: 'mr1',
      type: 'payment_reminder',
      partyId: 'p2',
      partyName: 'Already Approved Party',
      total: 500,
      title: 'Collect payment · Already Approved Party',
      read: true,
      resolved: true,
      createdAt: DateTime(2026, 12, 28, 11),
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          currentUserProvider.overrideWith((_) => Stream.value(const AppUser(
                id: 'mr1',
                name: 'Test MR',
                username: 'testmr',
                email: 'mr@test.com',
                mobile: '9999999999',
                role: UserRole.mr,
                areaIds: [],
                companyList: [],
                active: true,
              ))),
          activeFyProvider.overrideWith((_) => FinancialYear.forDate(DateTime(2026, 12, 28))),
          dashboardProvider.overrideWith((_) async => <String, dynamic>{}),
          todayTourPlanProvider.overrideWith((_) => Stream.value(null)),
          partiesProvider.overrideWith((_) => Stream.value(const <Party>[])),
          doctorsProvider.overrideWith((_) => Stream.value(const <Doctor>[])),
          notificationsProvider.overrideWith((_) => Stream.value([activeRem, resolvedRem])),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const DashboardScreen(),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.text('Collect payment · Shree Khodiyar Medical'), findsOneWidget);
    expect(find.text('Collect'), findsOneWidget);
    expect(find.byTooltip('Dismiss'), findsNothing);
    expect(find.text('Collect payment · Already Approved Party'), findsNothing);
  });
}
