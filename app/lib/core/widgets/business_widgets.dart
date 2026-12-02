import 'package:flutter/material.dart';

import '../../data/models/models.dart';
import '../theme/app_theme.dart';
import '../utils/formatters.dart';
import 'widgets.dart';

/// Shared, model-aware UI bits: status colours, approval / expiry badges, month picker, progress bar.

Color orderStatusColor(OrderStatus s) => switch (s) {
      OrderStatus.pending => AppColors.warning,
      OrderStatus.billed => AppColors.primary,
      OrderStatus.ready => AppColors.violet,
      OrderStatus.dispatched => AppColors.accent,
      OrderStatus.delivered => AppColors.primaryDeep,
      OrderStatus.cancelled => AppColors.danger,
    };

IconData orderStatusIcon(OrderStatus s) => switch (s) {
      OrderStatus.pending => Icons.hourglass_top_rounded,
      OrderStatus.billed => Icons.receipt_long_rounded,
      OrderStatus.ready => Icons.inventory_2_rounded,
      OrderStatus.dispatched => Icons.local_shipping_rounded,
      OrderStatus.delivered => Icons.verified_rounded,
      OrderStatus.cancelled => Icons.cancel_rounded,
    };

/// "Awaiting approval" (amber) / "Rejected" (red); nothing for approved parties.
class ApprovalBadge extends StatelessWidget {
  const ApprovalBadge(this.party, {super.key});
  final Party party;
  @override
  Widget build(BuildContext context) {
    if (party.isPending) return const Pill('Awaiting approval', color: AppColors.warning, icon: Icons.hourglass_top_rounded);
    if (party.isRejected) return const Pill('Rejected', color: AppColors.danger, icon: Icons.block_rounded);
    return const SizedBox.shrink();
  }
}

/// Expired (red) / Near expiry (amber) / OK (green) badge for a stock batch.
class ExpiryBadge extends StatelessWidget {
  const ExpiryBadge(this.batch, {super.key});
  final Batch batch;
  @override
  Widget build(BuildContext context) => switch (batch.expiryLevel) {
        2 => const Pill('Expired', color: AppColors.danger, icon: Icons.error_outline_rounded),
        1 => const Pill('Near expiry', color: AppColors.warning, icon: Icons.schedule_rounded),
        _ => const Pill('OK', color: AppColors.primary, icon: Icons.check_circle_outline_rounded),
      };
}

/// Prev / next month selector in a glass card.
class MonthBar extends StatelessWidget {
  const MonthBar({super.key, required this.month, required this.onChanged});
  final DateTime month;
  final ValueChanged<DateTime> onChanged;
  @override
  Widget build(BuildContext context) {
    final now = DateTime.now();
    final isCurrent = month.year == now.year && month.month == now.month;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: GlassCard(
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
        child: Row(children: [
          IconButton(icon: const Icon(Icons.chevron_left_rounded), onPressed: () => onChanged(DateTime(month.year, month.month - 1))),
          Expanded(
            child: AnimatedSwitcher(
              duration: const Duration(milliseconds: 280),
              transitionBuilder: (c, a) => FadeTransition(opacity: a, child: SlideTransition(position: Tween(begin: const Offset(0, 0.3), end: Offset.zero).animate(a), child: c)),
              child: Column(key: ValueKey(monthKey(month)), mainAxisSize: MainAxisSize.min, children: [
                Text(fmtMonth(month), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                if (isCurrent) const Text('This month', style: TextStyle(color: AppColors.textMuted, fontSize: 11)),
              ]),
            ),
          ),
          IconButton(icon: const Icon(Icons.chevron_right_rounded), onPressed: () => onChanged(DateTime(month.year, month.month + 1))),
        ]),
      ),
    );
  }
}

/// Rounded progress bar that animates from 0 to [value] (0..1, clamped; overflow shown in gold).
class AnimatedBar extends StatelessWidget {
  const AnimatedBar({super.key, required this.value, this.height = 10, this.gradient = AppColors.primaryGradient, this.track});
  final double value;
  final double height;
  final Gradient gradient;
  final Color? track;
  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: value.isNaN ? 0 : value.clamp(0, 1).toDouble()),
        duration: const Duration(milliseconds: 1200),
        curve: Curves.easeOutCubic,
        builder: (_, v, _) => Container(
          height: height,
          decoration: BoxDecoration(color: track ?? AppColors.surfaceHigh, borderRadius: BorderRadius.circular(height)),
          alignment: Alignment.centerLeft,
          child: FractionallySizedBox(
            widthFactor: v,
            child: Container(decoration: BoxDecoration(gradient: value >= 1 ? AppColors.goldGradient : gradient, borderRadius: BorderRadius.circular(height))),
          ),
        ),
      );
}

/// Colour for an achievement percentage.
Color pctColor(double pct) => pct >= 100 ? AppColors.gold : (pct >= 70 ? AppColors.primary : (pct >= 40 ? AppColors.warning : AppColors.danger));
