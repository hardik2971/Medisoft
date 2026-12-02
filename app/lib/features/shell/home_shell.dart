import 'dart:ui';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';

class HomeShell extends StatelessWidget {
  const HomeShell({super.key, required this.shell});
  final StatefulNavigationShell shell;

  static const _items = [
    (Icons.space_dashboard_rounded, 'Home'),
    (Icons.medical_services_rounded, 'Doctors'),
    (Icons.receipt_long_rounded, 'Orders'),
    (Icons.storefront_rounded, 'Parties'),
    (Icons.grid_view_rounded, 'More'),
  ];

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      extendBody: true,
      backgroundColor: AppColors.bg,
      body: shell,
      bottomNavigationBar: SafeArea(
        minimum: const EdgeInsets.fromLTRB(14, 0, 14, 12),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(28),
          child: BackdropFilter(
            filter: ImageFilter.blur(sigmaX: 24, sigmaY: 24),
            child: Container(
              height: 70,
              decoration: BoxDecoration(
                color: AppColors.bgElevated.withValues(alpha: 0.72),
                borderRadius: BorderRadius.circular(28),
                border: Border.all(color: AppColors.stroke),
              ),
              child: LayoutBuilder(builder: (context, c) {
                final w = c.maxWidth / _items.length;
                return Stack(children: [
                  // Sliding glowing indicator
                  AnimatedPositioned(
                    duration: const Duration(milliseconds: 450),
                    curve: Curves.easeOutBack,
                    left: shell.currentIndex * w + 8,
                    top: 8,
                    width: w - 16,
                    height: 54,
                    child: Container(
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(20),
                        gradient: LinearGradient(colors: [AppColors.primary.withValues(alpha: 0.22), AppColors.accent.withValues(alpha: 0.12)]),
                        border: Border.all(color: AppColors.primary.withValues(alpha: 0.35)),
                      ),
                    ),
                  ),
                  Row(
                    children: List.generate(_items.length, (i) {
                      final sel = i == shell.currentIndex;
                      return Expanded(
                        child: GestureDetector(
                          behavior: HitTestBehavior.opaque,
                          onTap: () {
                            HapticFeedback.lightImpact();
                            shell.goBranch(i, initialLocation: i == shell.currentIndex);
                          },
                          child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                            AnimatedScale(
                              scale: sel ? 1.15 : 1,
                              duration: const Duration(milliseconds: 300),
                              curve: Curves.easeOutBack,
                              child: Icon(_items[i].$1, color: sel ? AppColors.primary : AppColors.textMuted, size: 23),
                            ),
                            const SizedBox(height: 3),
                            AnimatedDefaultTextStyle(
                              duration: const Duration(milliseconds: 250),
                              style: TextStyle(fontSize: 11, fontWeight: sel ? FontWeight.w800 : FontWeight.w500, color: sel ? AppColors.text : AppColors.textMuted),
                              child: Text(_items[i].$2),
                            ),
                          ]),
                        ),
                      );
                    }),
                  ),
                ]);
              }),
            ),
          ),
        ),
      ),
    );
  }
}
