import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';
import '../products/products_screens.dart';

/// Batches with stock that are expired or expire within 6 months, nearest expiry first.
class NearExpiryScreen extends ConsumerStatefulWidget {
  const NearExpiryScreen({super.key});
  @override
  ConsumerState<NearExpiryScreen> createState() => _NearExpiryScreenState();
}

class _NearExpiryScreenState extends ConsumerState<NearExpiryScreen> {
  int _tab = 1; // 1 = near expiry, 2 = expired
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final batches = ref.watch(stockBatchesProvider);
    final all = batches.valueOrNull ?? const <Batch>[];
    final expired = all.where((b) => b.expiryLevel == 2).toList();
    final near = all.where((b) => b.expiryLevel == 1).toList();
    double value(List<Batch> l) => l.fold(0, (s, b) => s + b.value);
    int units(List<Batch> l) => l.fold(0, (s, b) => s + b.stock);

    return PremiumPage(
      title: 'Near Expiry',
      subtitle: 'Batches in stock expiring within 6 months',
      slivers: [
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Row(children: [
              Expanded(child: _summary('Near expiry', near.length, units(near), value(near), AppColors.goldGradient, Icons.schedule_rounded, _tab == 1, () => setState(() => _tab = 1))),
              const SizedBox(width: 12),
              Expanded(child: _summary('Expired', expired.length, units(expired), value(expired), AppColors.roseGradient, Icons.error_outline_rounded, _tab == 2, () => setState(() => _tab = 2))),
            ]),
          ),
        ),
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 4),
            child: SegmentedButton<int>(
              segments: [
                ButtonSegment(value: 1, label: Text('Near expiry (${near.length})'), icon: const Icon(Icons.schedule_rounded)),
                ButtonSegment(value: 2, label: Text('Expired (${expired.length})'), icon: const Icon(Icons.error_outline_rounded)),
              ],
              selected: {_tab},
              onSelectionChanged: (s) => setState(() => _tab = s.first),
            ),
          ),
        ),
        SliverToBoxAdapter(child: SearchBox(hint: 'Search product or batch', onChanged: (v) => setState(() => _q = v.toLowerCase()))),
        AsyncSliver(
          value: batches,
          builder: (_) {
            final list = (_tab == 1 ? near : expired).where((b) => _q.isEmpty || '${b.productName} ${b.batchNo} ${b.supplierName}'.toLowerCase().contains(_q)).toList();
            if (list.isEmpty) {
              return SliverFillRemaining(
                hasScrollBody: false,
                child: EmptyState(icon: Icons.verified_outlined, title: _tab == 1 ? 'Nothing expiring soon' : 'No expired stock', message: 'Batches with stock are checked against today.'),
              );
            }
            return SliverList.builder(
              itemCount: list.length,
              itemBuilder: (_, i) => Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                child: KeyedSubtree(key: ValueKey('$_tab-${list[i].id}'), child: BatchTile(batch: list[i], showProduct: true).stagger(i)),
              ),
            );
          },
        ),
      ],
    );
  }

  Widget _summary(String label, int count, int units, double value, Gradient g, IconData icon, bool selected, VoidCallback onTap) => AnimatedContainer(
        duration: const Duration(milliseconds: 300),
        decoration: BoxDecoration(borderRadius: BorderRadius.circular(22), border: Border.all(color: selected ? AppColors.primary.withValues(alpha: 0.5) : Colors.transparent, width: 1.6)),
        child: GlassCard(
          onTap: onTap,
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [IconBubble(icon: icon, gradient: g, size: 36), const Spacer(), Text('$count', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 20))]),
            const SizedBox(height: 10),
            AnimatedCounter(value: value, currency: true, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 18)),
            Text('$label · $units units', style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
          ]),
        ),
      ).animate().fadeIn(duration: 400.ms).scale(begin: const Offset(0.95, 0.95));
}
