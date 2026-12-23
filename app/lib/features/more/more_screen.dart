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
    final u = ref.watch(currentUserProvider).valueOrNull;
    final isWide = MediaQuery.sizeOf(context).width >= 680;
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
          (Icons.volunteer_activism_rounded, 'Dr. Incentive', '/dr-incentive', AppColors.violetGradient),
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
      subtitle: 'Modules, analytics & masters',
      showBack: false,
      slivers: [
        if (u != null)
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: GlassCard(
                padding: const EdgeInsets.all(14),
                child: Row(children: [
                  Avatar(name: u.name, size: 48, gradient: AppColors.primaryGradient),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(u.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                      Text(u.email, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: AppColors.textMuted, fontSize: 12.5)),
                      const SizedBox(height: 6),
                      Pill(roleLabel(u.role), color: AppColors.primaryDeep, icon: Icons.workspace_premium_rounded),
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
            sliver: SliverGrid(
              gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: isWide ? 5 : 3,
                mainAxisSpacing: 10,
                crossAxisSpacing: 10,
                mainAxisExtent: 94,
              ),
              delegate: SliverChildListDelegate([
                for (final it in g.$2)
                  GlassCard(
                    padding: const EdgeInsets.all(10),
                    onTap: () => context.push(it.$3),
                    child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                      IconBubble(icon: it.$1, gradient: it.$4, size: 38),
                      const SizedBox(height: 8),
                      Text(it.$2, textAlign: TextAlign.center, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12)),
                    ]),
                  ).stagger(idx++),
              ]),
            ),
          ),
        ],
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 20, 16, 0),
            child: OutlinedButton.icon(
              style: OutlinedButton.styleFrom(
                minimumSize: const Size.fromHeight(46),
                foregroundColor: AppColors.danger,
                backgroundColor: Colors.white,
                side: BorderSide(color: AppColors.danger.withValues(alpha: 0.4)),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
              ),
              icon: const Icon(Icons.logout_rounded, size: 18),
              label: const Text('Sign out', style: TextStyle(fontWeight: FontWeight.w700)),
              onPressed: () => ref.read(repoProvider).signOut(),
            ),
          ),
        ),
        const SliverToBoxAdapter(
          child: Padding(
            padding: EdgeInsets.all(14),
            child: Center(child: Text('Medisoft · v1.0.0', style: TextStyle(color: AppColors.textMuted, fontSize: 11.5))),
          ),
        ),
      ],
    );
  }
}
