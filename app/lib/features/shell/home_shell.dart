import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';

/// Clean docked bottom navigation bar aligned with Admin Web (`#FFFFFF`, `1px` top border, emerald highlight).
/// Hosted at the outer authenticated `ShellRoute` so bottom tabs stay visible across every screen.
class HomeShell extends StatelessWidget {
  const HomeShell({
    super.key,
    required this.matchedLocation,
    required this.child,
  });
  final String matchedLocation;
  final Widget child;

  static const _items = [
    (
      Icons.space_dashboard_outlined,
      Icons.space_dashboard_rounded,
      'Home',
      '/home',
    ),
    (
      Icons.medical_services_outlined,
      Icons.medical_services_rounded,
      'Doctors',
      '/doctors',
    ),
    (
      Icons.receipt_long_outlined,
      Icons.receipt_long_rounded,
      'Orders',
      '/orders',
    ),
    (
      Icons.local_shipping_outlined,
      Icons.local_shipping_rounded,
      'Delivery',
      '/delivery',
    ),
    (
      Icons.storefront_outlined,
      Icons.storefront_rounded,
      'Parties',
      '/parties',
    ),
    (
      Icons.account_balance_wallet_outlined,
      Icons.account_balance_wallet_rounded,
      'Outstanding',
      '/dues',
    ),
    (Icons.grid_view_outlined, Icons.grid_view_rounded, 'More', '/more'),
  ];

  int _selectedIndex() {
    final loc = matchedLocation;
    if (loc.startsWith('/doctor') ||
        loc.startsWith('/visit') ||
        loc.startsWith('/tour-plan'))
      return 1;
    if (loc.startsWith('/order')) return 2;
    if (loc.startsWith('/delivery')) return 3;
    if (loc.startsWith('/part')) return 4;
    if (loc.startsWith('/dues') || loc.startsWith('/outstanding')) return 5;
    if (loc.startsWith('/more') ||
        loc.startsWith('/dr-incentive') ||
        loc.startsWith('/product') ||
        loc.startsWith('/report') ||
        loc.startsWith('/area') ||
        loc.startsWith('/user') ||
        loc.startsWith('/compan') ||
        loc.startsWith('/near-expiry') ||
        loc.startsWith('/target') ||
        loc.startsWith('/expense')) {
      return 6;
    }
    return 0;
  }

  @override
  Widget build(BuildContext context) {
    final activeIdx = _selectedIndex();
    return Scaffold(
      extendBody: false,
      backgroundColor: AppColors.bg,
      body: child,
      bottomNavigationBar: Container(
        decoration: const BoxDecoration(
          color: Colors.white,
          border: Border(top: BorderSide(color: AppColors.line)),
        ),
        child: SafeArea(
          top: false,
          child: Center(
            heightFactor: 1,
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 640),
              child: SizedBox(
                height: 60,
                child: Row(
                  children: List.generate(_items.length, (i) {
                    final sel = i == activeIdx;
                    return Expanded(
                      child: InkWell(
                        onTap: () {
                          HapticFeedback.lightImpact();
                          context.go(_items[i].$4);
                        },
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            AnimatedContainer(
                              duration: const Duration(milliseconds: 200),
                              padding: const EdgeInsets.symmetric(
                                horizontal: 8,
                                vertical: 4,
                              ),
                              decoration: BoxDecoration(
                                color: sel
                                    ? AppColors.primarySoft
                                    : Colors.transparent,
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: Icon(
                                sel ? _items[i].$2 : _items[i].$1,
                                color: sel
                                    ? AppColors.primaryDeep
                                    : AppColors.textMuted,
                                size: 20,
                              ),
                            ),
                            const SizedBox(height: 2),
                            Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 2,
                              ),
                              child: FittedBox(
                                fit: BoxFit.scaleDown,
                                child: Text(
                                  _items[i].$3,
                                  maxLines: 1,
                                  softWrap: false,
                                  style: TextStyle(
                                    fontSize: 10.5,
                                    fontWeight: sel
                                        ? FontWeight.w700
                                        : FontWeight.w500,
                                    color: sel
                                        ? AppColors.primaryDeep
                                        : AppColors.textMuted,
                                  ),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    );
                  }),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
