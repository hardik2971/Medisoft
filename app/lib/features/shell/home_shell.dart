import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';

/// Clean docked bottom navigation bar aligned with Admin Web (`#FFFFFF`, `1px` top border, emerald highlight).
class HomeShell extends StatelessWidget {
  const HomeShell({super.key, required this.shell});
  final StatefulNavigationShell shell;

  static const _items = [
    (Icons.space_dashboard_outlined, Icons.space_dashboard_rounded, 'Home'),
    (Icons.medical_services_outlined, Icons.medical_services_rounded, 'Doctors'),
    (Icons.receipt_long_outlined, Icons.receipt_long_rounded, 'Orders'),
    (Icons.local_shipping_outlined, Icons.local_shipping_rounded, 'Delivery'),
    (Icons.storefront_outlined, Icons.storefront_rounded, 'Parties'),
    (Icons.grid_view_outlined, Icons.grid_view_rounded, 'More'),
  ];

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      extendBody: false,
      backgroundColor: AppColors.bg,
      body: shell,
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
                    final sel = i == shell.currentIndex;
                    return Expanded(
                      child: InkWell(
                        onTap: () {
                          HapticFeedback.lightImpact();
                          shell.goBranch(i, initialLocation: i == shell.currentIndex);
                        },
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            AnimatedContainer(
                              duration: const Duration(milliseconds: 200),
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                              decoration: BoxDecoration(
                                color: sel ? AppColors.primarySoft : Colors.transparent,
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: Icon(
                                sel ? _items[i].$2 : _items[i].$1,
                                color: sel ? AppColors.primaryDeep : AppColors.textMuted,
                                size: 21,
                              ),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              _items[i].$3,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 11,
                                fontWeight: sel ? FontWeight.w700 : FontWeight.w500,
                                color: sel ? AppColors.primaryDeep : AppColors.textMuted,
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
