import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:neosoft_mr/core/theme/app_theme.dart';
import 'package:neosoft_mr/features/shell/home_shell.dart';

void main() {
  testWidgets('Bottom navigation bar stays visible on tab roots and pushed inner screens', (tester) async {
    final rootKey = GlobalKey<NavigatorState>();
    final shellKey = GlobalKey<NavigatorState>();
    final router = GoRouter(
      navigatorKey: rootKey,
      initialLocation: '/home',
      routes: [
        ShellRoute(
          navigatorKey: shellKey,
          builder: (c, s, child) => HomeShell(matchedLocation: s.matchedLocation, child: child),
          routes: [
            StatefulShellRoute.indexedStack(
              builder: (c, s, shell) => shell,
              branches: [
                StatefulShellBranch(routes: [GoRoute(path: '/home', builder: (_, _) => const Center(child: Text('HomeBody')))]),
                StatefulShellBranch(routes: [GoRoute(path: '/doctors', builder: (_, _) => const Center(child: Text('DoctorsBody')))]),
                StatefulShellBranch(routes: [GoRoute(path: '/orders', builder: (_, _) => const Center(child: Text('OrdersBody')))]),
                StatefulShellBranch(routes: [GoRoute(path: '/delivery', builder: (_, _) => const Center(child: Text('DeliveryBody')))]),
                StatefulShellBranch(routes: [GoRoute(path: '/parties', builder: (_, _) => const Center(child: Text('PartiesBody')))]),
                StatefulShellBranch(routes: [GoRoute(path: '/dues', builder: (_, _) => const Center(child: Text('DuesBody')))]),
                StatefulShellBranch(routes: [GoRoute(path: '/more', builder: (_, _) => const Center(child: Text('MoreBody')))]),
              ],
            ),
            GoRoute(parentNavigatorKey: shellKey, path: '/party/:id', builder: (_, s) => Center(child: Text('Party:${s.pathParameters['id']}'))),
            GoRoute(parentNavigatorKey: shellKey, path: '/outstanding', builder: (_, _) => const Center(child: Text('PushedOutstanding'))),
          ],
        ),
      ],
    );

    await tester.pumpWidget(MaterialApp.router(theme: AppTheme.light, routerConfig: router));
    await tester.pumpAndSettle();

    expect(find.text('HomeBody'), findsOneWidget);
    for (final label in ['Home', 'Doctors', 'Orders', 'Delivery', 'Parties', 'Outstanding', 'More']) {
      expect(find.text(label), findsOneWidget);
    }

    // Push a sub-screen (/party/123) and confirm bottom nav bar stays visible
    router.push('/party/123');
    await tester.pumpAndSettle();
    expect(find.text('Party:123'), findsOneWidget);
    for (final label in ['Home', 'Doctors', 'Orders', 'Delivery', 'Parties', 'Outstanding', 'More']) {
      expect(find.text(label), findsOneWidget);
    }

    // Tap Outstanding tab while on pushed sub-screen -> navigates to /dues and keeps bottom bar
    await tester.tap(find.text('Outstanding'));
    await tester.pumpAndSettle();
    expect(find.text('DuesBody'), findsOneWidget);
    expect(find.text('Home'), findsOneWidget);
  });
}
