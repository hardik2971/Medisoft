import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

class MoreScreen extends ConsumerWidget {
  const MoreScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final u = ref.watch(currentUserProvider).value;
    final groups = <(String, List<(IconData, String, String, Gradient)>)>[
      (
        'Field work',
        [
          (Icons.calendar_month_rounded, 'Tour plan', '/tour-plan', AppColors.goldGradient),
          (Icons.history_rounded, 'Visit history', '/visits', AppColors.violetGradient),
          (Icons.account_balance_wallet_rounded, 'Outstanding', '/outstanding', AppColors.roseGradient),
        ]
      ),
      (
        'Analytics',
        [
          (Icons.insights_rounded, 'Reports', '/reports', AppColors.primaryGradient),
          (Icons.flag_rounded, 'Targets', '/targets', AppColors.goldGradient),
          (Icons.account_balance_rounded, 'Office Expense', '/expenses', AppColors.violetGradient),
        ]
      ),
      (
        'Masters',
        [
          (Icons.medication_rounded, 'Products', '/products', AppColors.violetGradient),
          (Icons.event_busy_rounded, 'Near Expiry', '/near-expiry', AppColors.roseGradient),
          (Icons.map_rounded, 'Areas', '/areas', AppColors.goldGradient),
          if (u?.isAdmin == true) (Icons.manage_accounts_rounded, 'Users', '/users', AppColors.primaryGradient),
          (Icons.business_rounded, 'Companies', '/companies', AppColors.roseGradient),
        ]
      ),
    ];

    var idx = 0;
    return PremiumPage(
      title: 'More',
      showBack: false,
      slivers: [
        if (u != null)
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: GlassCard(
                gradient: LinearGradient(colors: [AppColors.primary.withValues(alpha: 0.18), AppColors.violet.withValues(alpha: 0.1)]),
                child: Row(children: [
                  Avatar(name: u.name, size: 60),
                  const SizedBox(width: 16),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(u.name, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 18)),
                      Text(u.email, style: const TextStyle(color: AppColors.textMuted)),
                      const SizedBox(height: 6),
                      Pill(roleLabel(u.role), color: AppColors.gold, icon: Icons.workspace_premium_rounded),
                    ]),
                  ),
                ]),
              ).stagger(idx++),
            ),
          ),
        for (final g in groups) ...[
          SliverToBoxAdapter(child: SectionHeader(g.$1)),
          SliverPadding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            sliver: SliverGrid.count(
              crossAxisCount: 3,
              mainAxisSpacing: 12,
              crossAxisSpacing: 12,
              childAspectRatio: 0.95,
              children: [
                for (final it in g.$2)
                  GlassCard(
                    padding: const EdgeInsets.all(12),
                    onTap: () => context.push(it.$3),
                    child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                      IconBubble(icon: it.$1, gradient: it.$4, size: 46),
                      const SizedBox(height: 10),
                      Text(it.$2, textAlign: TextAlign.center, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5)),
                    ]),
                  ).stagger(idx++),
              ],
            ),
          ),
        ],
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 28, 16, 0),
            child: OutlinedButton.icon(
              style: OutlinedButton.styleFrom(
                minimumSize: const Size.fromHeight(54),
                foregroundColor: AppColors.danger,
                side: BorderSide(color: AppColors.danger.withValues(alpha: 0.5)),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
              ),
              icon: const Icon(Icons.logout_rounded),
              label: const Text('Sign out'),
              onPressed: () => ref.read(repoProvider).signOut(),
            ),
          ),
        ),
        const SliverToBoxAdapter(child: Padding(padding: EdgeInsets.all(16), child: Center(child: Text('Medisoft · v1.0.0', style: TextStyle(color: AppColors.textMuted, fontSize: 12))))),
      ],
    );
  }
}
