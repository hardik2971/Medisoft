import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:neosoft_mr/core/theme/app_theme.dart';
import 'package:neosoft_mr/data/models/models.dart';
import 'package:neosoft_mr/data/providers.dart';
import 'package:neosoft_mr/data/repository.dart';
import 'package:neosoft_mr/features/orders/place_order_screen.dart';

class _FakeRepo implements Repo {
  _FakeRepo(this.histories);
  final Map<String, List<ProductHistoryEntry>> histories;

  @override
  Future<Map<String, List<ProductHistoryEntry>>> allPartyProductHistories(
    String partyId, {
    List<String> doctorPartyIds = const [],
  }) async =>
      histories;

  @override
  Future<List<ProductHistoryEntry>> productHistory(
    String partyId,
    String productId, {
    List<String> doctorPartyIds = const [],
  }) async =>
      histories[productId] ?? const [];

  @override
  Future<void> saveOrderDraft(OrderDraft d) async {}

  @override
  Future<void> deleteOrderDraft(String id) async {}

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  const ptrParty = Party(
    id: 'party-1',
    name: 'SHREEJI MEDICAL',
    areaName: 'Surat',
    mrId: 'mr-1',
    mrName: 'Pradip',
    rateType: RateType.retail,
  );

  const product = Product(
    id: 'pr-1',
    name: 'METHYPORT-LITE',
    company: 'MEDIPORT PHARMA PVT LTD',
    packing: '10x10',
    mrp: 150,
    ptr: 100,
    pts: 90,
    netRate: 80,
    gstPct: 5,
    retailMarginPct: 20,
    stock: 40,
  );

  final batch1 = Batch(
    id: 'b-1',
    productId: 'pr-1',
    productName: 'METHYPORT-LITE',
    batchNo: 'B101',
    expiryLabel: '12/27',
    mrp: 150,
    ptr: 105,
    stock: 20,
  );

  final batch2 = Batch(
    id: 'b-2',
    productId: 'pr-1',
    productName: 'METHYPORT-LITE',
    batchNo: 'B202',
    expiryLabel: '06/28',
    mrp: 200,
    ptr: 0, // Derived from MRP 200 * (1 - 20/100) = 160
    stock: 20,
  );

  test('Batch effectivePtr computes direct PTR or derives from MRP and retailMarginPct', () {
    expect(batch1.effectivePtr(product), 105);
    expect(batch2.effectivePtr(product), 160);
    expect(batch1.rateFor(RateType.retail, product), 105);
    expect(batch2.rateFor(RateType.retail, product), 160);
  });

  testWidgets('Salesman does not see PTS, sees last history, and batch selection updates PTR', (tester) async {
    const salesman = AppUser(
      id: 'mr-1',
      name: 'Pradip',
      username: 'pradip',
      email: 'pradip@test.com',
      mobile: '',
      role: UserRole.mr,
      areaIds: [],
      companyList: [],
      active: true,
    );

    final fakeRepo = _FakeRepo({
      'pr-1': [
        ProductHistoryEntry(
          orderId: 'o-1',
          orderNo: 101,
          date: DateTime(2026, 12, 10),
          qty: 5,
          free: 1,
          rate: 95,
        ),
      ],
    });

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          repoProvider.overrideWithValue(fakeRepo),
          authStateProvider.overrideWith((ref) => Stream.value(null)),
          currentUserProvider.overrideWith((ref) => Stream.value(salesman)),
          partiesProvider.overrideWith((ref) => Stream.value([ptrParty])),
          productsProvider.overrideWith((ref) => Stream.value([product])),
          saleControlsProvider.overrideWith((ref) => Stream.value(const SaleControls())),
          stockBatchesProvider.overrideWith((ref) => Stream.value([batch1, batch2])),
          orderDraftsProvider.overrideWithValue(const []),
          productBatchesProvider('pr-1').overrideWith((ref) => Stream.value([batch1, batch2])),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const PlaceOrderScreen(partyId: 'party-1'),
        ),
      ),
    );

    await tester.pump();
    await tester.pump(const Duration(seconds: 1));

    // PTS segment hidden for salesman; Net rate & PTR visible.
    expect(find.text('Net rate'), findsOneWidget);
    expect(find.text('PTR'), findsOneWidget);
    expect(find.text('PTS'), findsNothing);

    // Product last history is displayed directly under the party card.
    expect(find.textContaining('Product last history (1)'), findsOneWidget);
    expect(find.textContaining('METHYPORT-LITE · 5+1 @ ₹95.00'), findsOneWidget);

    // Tap the last history chip -> adds inline directly with NO qty/batch popup and NO purchase rate.
    await tester.tap(find.textContaining('METHYPORT-LITE · 5+1 @ ₹95.00'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));

    // Uses active batch B101's PTR (₹105) cleanly without showing batch chips or Pur rate on the order card.
    expect(find.textContaining('PTR ₹105'), findsOneWidget);
    expect(find.textContaining('B101'), findsNothing);
    expect(find.textContaining('Pur ₹'), findsNothing);

    // No modal Quantity dialog or bottom sheet popped up.
    expect(find.text('Quantity'), findsNothing);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 1));
  });

  testWidgets('Admin user sees PTS segment on PlaceOrderScreen', (tester) async {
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
          repoProvider.overrideWithValue(_FakeRepo(const {})),
          authStateProvider.overrideWith((ref) => Stream.value(null)),
          currentUserProvider.overrideWith((ref) => Stream.value(admin)),
          partiesProvider.overrideWith((ref) => Stream.value([ptrParty])),
          productsProvider.overrideWith((ref) => Stream.value([product])),
          saleControlsProvider.overrideWith((ref) => Stream.value(const SaleControls())),
          stockBatchesProvider.overrideWith((ref) => Stream.value([batch1, batch2])),
          orderDraftsProvider.overrideWithValue(const []),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const PlaceOrderScreen(partyId: 'party-1'),
        ),
      ),
    );

    await tester.pump();
    await tester.pump(const Duration(seconds: 1));

    expect(find.text('Net rate'), findsOneWidget);
    expect(find.text('PTR'), findsOneWidget);
    expect(find.text('PTS'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 1));
  });

  test('Only one draft per party is kept in orderDraftsProvider', () async {
    final container = ProviderContainer(
      overrides: [
        repoProvider.overrideWithValue(_FakeRepo(const {})),
        authStateProvider.overrideWith((ref) => Stream.value(null)),
        remoteOrderDraftsProvider.overrideWith((ref) => Stream.value([
              OrderDraft(
                id: 'old-p1',
                partyId: 'party-1',
                partyName: 'SHREEJI MEDICAL',
                mrId: 'mr-1',
                items: const [OrderItem(productId: 'pr-1', productName: 'ITEM A', qty: 1, rate: 10, gstPct: 5)],
                updatedAt: DateTime(2026, 12, 20),
              ),
              OrderDraft(
                id: 'remote-p2',
                partyId: 'party-2',
                partyName: 'OMKAR MEDICAL',
                mrId: 'mr-1',
                items: const [OrderItem(productId: 'pr-2', productName: 'ITEM B', qty: 2, rate: 20, gstPct: 5)],
                updatedAt: DateTime(2026, 12, 21),
              ),
            ])),
      ],
    );
    addTearDown(container.dispose);

    await container.read(remoteOrderDraftsProvider.future);
    final notifier = container.read(localOrderDraftsProvider.notifier);
    notifier.upsert(OrderDraft(
      id: 'new-p1',
      partyId: 'party-1',
      partyName: 'SHREEJI MEDICAL',
      mrId: 'mr-1',
      items: const [OrderItem(productId: 'pr-1', productName: 'ITEM A', qty: 5, rate: 10, gstPct: 5)],
      updatedAt: DateTime(2026, 12, 22),
    ));

    final drafts = container.read(orderDraftsProvider);
    expect(drafts.length, 2);
    expect(drafts.where((d) => d.partyId == 'party-1').single.id, 'new-p1');
    expect(drafts.where((d) => d.partyId == 'party-2').single.id, 'remote-p2');
  });

  testWidgets('New order auto-opens Select party with focus, then Add product after party selection', (tester) async {
    const salesman = AppUser(
      id: 'mr-1',
      name: 'Pradip',
      username: 'pradip',
      email: 'pradip@test.com',
      mobile: '',
      role: UserRole.mr,
      areaIds: [],
      companyList: [],
      active: true,
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          repoProvider.overrideWithValue(_FakeRepo(const {})),
          authStateProvider.overrideWith((ref) => Stream.value(null)),
          currentUserProvider.overrideWith((ref) => Stream.value(salesman)),
          partiesProvider.overrideWith((ref) => Stream.value([ptrParty])),
          productsProvider.overrideWith((ref) => Stream.value([product])),
          saleControlsProvider.overrideWith((ref) => Stream.value(const SaleControls())),
          stockBatchesProvider.overrideWith((ref) => Stream.value([batch1])),
          orderDraftsProvider.overrideWithValue(const []),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const PlaceOrderScreen(),
        ),
      ),
    );

    await tester.pump();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));

    // Party picker opened automatically and search field has autofocus.
    expect(find.text('Select party'), findsAtLeastNWidgets(2));
    final partySearch = tester.widget<TextField>(find.byType(TextField).first);
    expect(partySearch.autofocus, isTrue);

    // Selecting a party immediately opens Add product picker with autofocus.
    await tester.tap(find.text('SHREEJI MEDICAL').last);
    await tester.pump();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));

    expect(find.text('Add product'), findsAtLeastNWidgets(2));
    final prodSearch = tester.widget<TextField>(find.byType(TextField).first);
    expect(prodSearch.autofocus, isTrue);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 1));
  });

  testWidgets('PTR scheme party supports 5 qty proportional Net and A-Z last history', (tester) async {
    const schemePtrParty = Party(
      id: 'party-sch',
      name: 'SCHEME PTR MEDICAL',
      areaName: 'Surat',
      mrId: 'mr-1',
      mrName: 'Pradip',
      rateType: RateType.retail,
      scheme: '10+1',
    );
    const prodZ = Product(id: 'pr-z', name: 'ZINC TAB', company: 'MEDIPORT PHARMA PVT LTD', ptr: 110, netRate: 80, gstPct: 5, stock: 50);
    const prodA = Product(id: 'pr-a', name: 'AMOXICILLIN', company: 'MEDIPORT PHARMA PVT LTD', ptr: 110, netRate: 80, gstPct: 5, stock: 50);

    final repo = _FakeRepo({
      'pr-z': [ProductHistoryEntry(orderId: 'o1', orderNo: 1, date: DateTime(2026, 12, 22), qty: 10, free: 1, rate: 100)],
      'pr-a': [ProductHistoryEntry(orderId: 'o2', orderNo: 2, date: DateTime(2026, 12, 10), qty: 5, free: 0, rate: 90)],
    });

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          repoProvider.overrideWithValue(repo),
          authStateProvider.overrideWith((ref) => Stream.value(null)),
          currentUserProvider.overrideWith((ref) => Stream.value(const AppUser(
                id: 'mr-1',
                name: 'Pradip',
                username: 'pradip',
                email: 'p@test.com',
                mobile: '',
                role: UserRole.mr,
                areaIds: [],
                companyList: [],
                active: true,
              ))),
          partiesProvider.overrideWith((ref) => Stream.value([schemePtrParty])),
          productsProvider.overrideWith((ref) => Stream.value([prodZ, prodA])),
          saleControlsProvider.overrideWith((ref) => Stream.value(const SaleControls())),
          stockBatchesProvider.overrideWith((ref) => Stream.value(const [])),
          orderDraftsProvider.overrideWithValue(const []),
          productBatchesProvider('pr-a').overrideWith((ref) => Stream.value(const [])),
          productBatchesProvider('pr-z').overrideWith((ref) => Stream.value(const [])),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const PlaceOrderScreen(partyId: 'party-sch'),
        ),
      ),
    );

    await tester.pump();
    await tester.pump(const Duration(seconds: 1));

    // History chips sorted A-Z: AMOXICILLIN comes before ZINC TAB even though ZINC TAB is newer.
    final aTop = tester.getTopLeft(find.textContaining('AMOXICILLIN')).dy;
    final zTop = tester.getTopLeft(find.textContaining('ZINC TAB')).dy;
    expect(aTop <= zTop, isTrue);

    // Tap AMOXICILLIN -> qty 1 < 10 -> auto proportional Net (110 * 10 / 11 = 100) and Net (10+1) chip shown.
    await tester.ensureVisible(find.textContaining('AMOXICILLIN').first);
    await tester.tap(find.textContaining('AMOXICILLIN').first);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));
    await tester.drag(find.byType(CustomScrollView).first, const Offset(0, -400));
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.textContaining('Net (10+1)'), findsAtLeastNWidgets(1));
    expect(find.textContaining('₹100'), findsAtLeastNWidgets(1));

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 1));
  });

  test('ProductHistoryEntry netPerUnit computes landed 1-strip cost with GST and free qty', () {
    final hist = ProductHistoryEntry(
      orderId: 'o-vit',
      orderNo: 1001,
      date: DateTime(2026, 11, 2),
      qty: 100,
      free: 50,
      rate: 31,
      gstPct: 5,
      amount: 3255,
    );
    expect(hist.netPerUnit(), closeTo(21.70, 0.01));

    final fallbackHist = ProductHistoryEntry(
      orderId: 'o-vit2',
      orderNo: 1002,
      date: DateTime(2026, 11, 2),
      qty: 100,
      free: 55,
      rate: 31,
    );
    expect(fallbackHist.netPerUnit(fallbackGstPct: 5), closeTo(21.0, 0.01));
  });

  testWidgets('PlaceOrderScreen Sample mode shows only Product and Quantity without prices', (tester) async {
    const salesman = AppUser(
      id: 'mr-1',
      name: 'Pradip',
      username: 'pradip',
      email: 'pradip@test.com',
      mobile: '',
      role: UserRole.mr,
      areaIds: [],
      companyList: [],
      active: true,
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          repoProvider.overrideWithValue(_FakeRepo(const {})),
          currentUserProvider.overrideWith((ref) => Stream.value(salesman)),
          partiesProvider.overrideWith((ref) => Stream.value([ptrParty])),
          doctorsProvider.overrideWith((ref) => Stream.value(const [])),
          productsProvider.overrideWith((ref) => Stream.value([product])),
          saleControlsProvider.overrideWith((ref) => Stream.value(const SaleControls())),
          stockBatchesProvider.overrideWith((ref) => Stream.value(const [])),
          orderDraftsProvider.overrideWithValue(const []),
        ],
        child: MaterialApp(
          theme: AppTheme.light,
          home: const PlaceOrderScreen(partyId: 'party-1'),
        ),
      ),
    );

    await tester.pump();
    await tester.pump(const Duration(seconds: 1));

    // Switch to Sample mode.
    await tester.tap(find.text('Sample'));
    await tester.pumpAndSettle();

    expect(find.text('Place sample'), findsOneWidget);
    expect(find.text('Add sample product'), findsOneWidget);
    expect(find.text('Save sample'), findsOneWidget);
    expect(find.textContaining('GST'), findsNothing);
    expect(find.textContaining('₹'), findsNothing);

    // Add a product and verify product picker & line card omit prices.
    await tester.tap(find.text('Add sample product'));
    await tester.pumpAndSettle();

    expect(find.text('METHYPORT-LITE'), findsOneWidget);
    expect(find.text('10x10 · Stock 40'), findsOneWidget);
    expect(find.textContaining('MRP'), findsNothing);
    expect(find.textContaining('PTR'), findsNothing);

    await tester.tap(find.text('METHYPORT-LITE'));
    await tester.pumpAndSettle();

    expect(find.text('METHYPORT-LITE'), findsOneWidget);
    expect(find.text('1 items · 1 qty'), findsOneWidget);
    expect(find.textContaining('₹'), findsNothing);

    // Increment quantity via '+' icon button.
    await tester.tap(find.byIcon(Icons.add_circle_outline_rounded));
    await tester.pumpAndSettle();
    expect(find.text('1 items · 2 qty'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 1));
  });
}
