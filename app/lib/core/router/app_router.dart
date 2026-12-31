import 'dart:async';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../data/models/models.dart';
import '../../features/auth/login_screen.dart';
import '../../features/auth/splash_screen.dart';
import '../../features/calculator/calculator_screen.dart';
import '../../features/chat/chat_screens.dart';
import '../../features/dashboard/dashboard_screen.dart';
import '../../features/doctors/doctor_detail_screen.dart';
import '../../features/doctors/doctor_form_screen.dart';
import '../../features/doctors/doctors_screen.dart';
import '../../features/expenses/expenses_screen.dart';
import '../../features/masters/masters_screens.dart';
import '../../features/orders/order_detail_screen.dart';
import '../../features/orders/orders_screen.dart';
import '../../features/orders/place_order_screen.dart';
import '../../features/outstanding/outstanding_screen.dart';
import '../../features/outstanding/settle_outstanding_screen.dart';
import '../../features/parties/parties_screen.dart';
import '../../features/parties/party_detail_screen.dart';
import '../../features/parties/party_form_screen.dart';
import '../../features/products/products_screens.dart';
import '../../features/reminders/reminders_screen.dart';
import '../../features/reports/doctor_incentive_screen.dart';
import '../../features/reports/reports_screens.dart';
import '../../features/samples/samples_screen.dart';
import '../../features/shell/home_shell.dart';
import '../../features/targets/targets_screen.dart';
import '../../features/visits/visit_screens.dart';
import 'transitions.dart';

class _AuthRefresh extends ChangeNotifier {
  _AuthRefresh() {
    _sub = FirebaseAuth.instance.authStateChanges().listen((_) => notifyListeners());
  }
  late final StreamSubscription _sub;
  @override
  void dispose() {
    _sub.cancel();
    super.dispose();
  }
}

final _rootKey = GlobalKey<NavigatorState>();
final _shellKey = GlobalKey<NavigatorState>();

final routerProvider = Provider<GoRouter>((ref) {
  final refresh = _AuthRefresh();
  ref.onDispose(refresh.dispose);

  return GoRouter(
    navigatorKey: _rootKey,
    initialLocation: '/splash',
    refreshListenable: refresh,
    redirect: (context, state) {
      final loggedIn = FirebaseAuth.instance.currentUser != null;
      final loc = state.matchedLocation;
      if (loc == '/splash') return null; // splash decides itself after its intro animation
      if (!loggedIn && loc != '/login') return '/login';
      if (loggedIn && loc == '/login') return '/home';
      return null;
    },
    routes: [
      GoRoute(path: '/splash', pageBuilder: (c, s) => fadeThroughPage(s, const SplashScreen())),
      GoRoute(path: '/login', pageBuilder: (c, s) => fadeThroughPage(s, const LoginScreen())),

      // ---------------- Authenticated shell (fixed bottom bar visible across every screen)
      ShellRoute(
        navigatorKey: _shellKey,
        builder: (c, s, child) => HomeShell(matchedLocation: s.matchedLocation, child: child),
        routes: [
          StatefulShellRoute.indexedStack(
            builder: (c, s, shell) => shell,
            branches: [
              StatefulShellBranch(routes: [GoRoute(path: '/home', pageBuilder: (c, s) => fadeThroughPage(s, const DashboardScreen()))]),
              StatefulShellBranch(routes: [GoRoute(path: '/doctors', pageBuilder: (c, s) => fadeThroughPage(s, const DoctorsScreen()))]),
              StatefulShellBranch(routes: [GoRoute(path: '/orders', pageBuilder: (c, s) => fadeThroughPage(s, const OrdersScreen(mode: OrdersViewMode.orders)))]),
              StatefulShellBranch(routes: [GoRoute(path: '/delivery', pageBuilder: (c, s) => fadeThroughPage(s, const OrdersScreen(mode: OrdersViewMode.delivery)))]),
              StatefulShellBranch(routes: [GoRoute(path: '/parties', pageBuilder: (c, s) => fadeThroughPage(s, const PartiesScreen()))]),
              StatefulShellBranch(routes: [GoRoute(path: '/dues', pageBuilder: (c, s) => fadeThroughPage(s, const OutstandingScreen(showBack: false)))]),
            ],
          ),

          // ---------------- Doctors & visits
          GoRoute(parentNavigatorKey: _shellKey, path: '/doctor/new', pageBuilder: (c, s) => slideUpPage(s, const DoctorFormScreen())),
          GoRoute(parentNavigatorKey: _shellKey, path: '/doctor/:id', pageBuilder: (c, s) => sharedAxisPage(s, DoctorDetailScreen(id: s.pathParameters['id']!))),
          GoRoute(parentNavigatorKey: _shellKey, path: '/doctor/:id/edit', pageBuilder: (c, s) => slideUpPage(s, DoctorFormScreen(id: s.pathParameters['id']))),
          GoRoute(parentNavigatorKey: _shellKey, path: '/visit/new', pageBuilder: (c, s) => slideUpPage(s, VisitsHubScreen(initialTab: 0, doctorId: s.uri.queryParameters['doctorId']))),
          GoRoute(parentNavigatorKey: _shellKey, path: '/visits', pageBuilder: (c, s) => sharedAxisPage(s, VisitsHubScreen(initialTab: 2, doctorId: s.uri.queryParameters['doctorId']))),
          GoRoute(parentNavigatorKey: _shellKey, path: '/tour-plan', pageBuilder: (c, s) => sharedAxisPage(s, const VisitsHubScreen(initialTab: 1))),
          GoRoute(parentNavigatorKey: _shellKey, path: '/reminders', pageBuilder: (c, s) => sharedAxisPage(s, const RemindersScreen())),
          GoRoute(parentNavigatorKey: _shellKey, path: '/chat', pageBuilder: (c, s) => sharedAxisPage(s, const ChatListScreen())),
          GoRoute(parentNavigatorKey: _shellKey, path: '/chat/:id', pageBuilder: (c, s) => sharedAxisPage(s, ChatRoomScreen(chatId: s.pathParameters['id']!))),

          // ---------------- Parties & orders
          GoRoute(parentNavigatorKey: _shellKey, path: '/party/new', pageBuilder: (c, s) => slideUpPage(s, const PartyFormScreen())),
          GoRoute(parentNavigatorKey: _shellKey, path: '/party/:id', pageBuilder: (c, s) => sharedAxisPage(s, PartyDetailScreen(id: s.pathParameters['id']!))),
          GoRoute(parentNavigatorKey: _shellKey, path: '/party/:id/edit', pageBuilder: (c, s) => slideUpPage(s, PartyFormScreen(id: s.pathParameters['id']))),
          GoRoute(
            parentNavigatorKey: _shellKey,
            path: '/order/new',
            pageBuilder: (c, s) => slideUpPage(
              s,
              PlaceOrderScreen(
                partyId: s.uri.queryParameters['partyId'],
                productId: s.uri.queryParameters['productId'],
                editOrder: s.extra is SalesOrder ? s.extra as SalesOrder : null,
                draft: s.extra is OrderDraft ? s.extra as OrderDraft : null,
              ),
            ),
          ),
          GoRoute(parentNavigatorKey: _shellKey, path: '/order/:id', pageBuilder: (c, s) => zoomPage(s, OrderDetailScreen(id: s.pathParameters['id']!))),
          GoRoute(
            parentNavigatorKey: _shellKey,
            path: '/outstanding',
            pageBuilder: (c, s) => sharedAxisPage(
              s,
              SettleOutstandingScreen(
                initialPartyId: s.uri.queryParameters['partyId'],
                initialRequestId: s.uri.queryParameters['requestId'],
              ),
            ),
          ),
          GoRoute(parentNavigatorKey: _shellKey, path: '/outstanding/list', pageBuilder: (c, s) => sharedAxisPage(s, const OutstandingScreen())),
          GoRoute(
            parentNavigatorKey: _shellKey,
            path: '/outstanding/settle',
            pageBuilder: (c, s) => slideUpPage(
              s,
              SettleOutstandingScreen(
                initialPartyId: s.uri.queryParameters['partyId'],
                initialRequestId: s.uri.queryParameters['requestId'],
              ),
            ),
          ),

          // ---------------- Products, reports, masters
          GoRoute(parentNavigatorKey: _shellKey, path: '/products', pageBuilder: (c, s) => sharedAxisPage(s, const ProductsScreen())),
          GoRoute(parentNavigatorKey: _shellKey, path: '/product/edit', pageBuilder: (c, s) => slideUpPage(s, ProductFormScreen(product: s.extra as Product?))),
          GoRoute(parentNavigatorKey: _shellKey, path: '/reports', pageBuilder: (c, s) => sharedAxisPage(s, const ReportsHubScreen())),
          GoRoute(parentNavigatorKey: _shellKey, path: '/reports/:type', pageBuilder: (c, s) => zoomPage(s, ReportViewScreen(type: s.pathParameters['type']!))),
          GoRoute(parentNavigatorKey: _shellKey, path: '/samples', pageBuilder: (c, s) => sharedAxisPage(s, const SamplesScreen())),
          GoRoute(parentNavigatorKey: _shellKey, path: '/dr-incentive', pageBuilder: (c, s) => sharedAxisPage(s, const DoctorIncentiveScreen())),
          GoRoute(parentNavigatorKey: _shellKey, path: '/areas', pageBuilder: (c, s) => sharedAxisPage(s, const AreasScreen())),
          GoRoute(parentNavigatorKey: _shellKey, path: '/users', pageBuilder: (c, s) => sharedAxisPage(s, const UsersScreen())),

          // ---------------- Targets & office expense
          GoRoute(parentNavigatorKey: _shellKey, path: '/targets', pageBuilder: (c, s) => sharedAxisPage(s, const TargetsScreen())),
          GoRoute(parentNavigatorKey: _shellKey, path: '/expenses', pageBuilder: (c, s) => sharedAxisPage(s, const ExpensesScreen())),
          GoRoute(parentNavigatorKey: _shellKey, path: '/calculator', pageBuilder: (c, s) => sharedAxisPage(s, const CalculatorScreen())),
        ],
      ),
    ],
  );
});
