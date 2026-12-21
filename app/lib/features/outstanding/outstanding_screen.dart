import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:share_plus/share_plus.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';
import '../parties/party_detail_screen.dart';

/// Outstanding report — salesman-wise, all parties, with share per party or for the whole group.
class OutstandingScreen extends ConsumerStatefulWidget {
  const OutstandingScreen({super.key});
  @override
  ConsumerState<OutstandingScreen> createState() => _OutstandingScreenState();
}

class _OutstandingScreenState extends ConsumerState<OutstandingScreen> {
  final Set<String> _expanded = {};

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final parties = ref.watch(partiesProvider);
    final sc = ref.watch(saleControlsProvider).valueOrNull;
    final scope = ref.watch(scopeMrIdProvider);
    final seeAllOs = sc?.canViewAllOutstanding(me) ?? (scope == null);
    return PremiumPage(
      title: 'Outstanding',
      subtitle: seeAllOs ? 'All parties balances (salesman-wise)' : 'My party balances',
      slivers: [
        AsyncSliver(
          value: parties,
          builder: (all) {
            final due = all.where((p) => p.outstanding > 0 && (seeAllOs || p.mrId == scope)).toList()..sort((a, b) => b.outstanding.compareTo(a.outstanding));
            if (due.isEmpty) return const SliverFillRemaining(hasScrollBody: false, child: EmptyState(icon: Icons.verified_rounded, title: 'All clear!', message: 'No party has an outstanding balance.'));
            final groups = <String, List<Party>>{};
            for (final p in due) {
              groups.putIfAbsent(p.mrName.isEmpty ? 'Unassigned' : p.mrName, () => []).add(p);
            }
            final grand = due.fold<double>(0, (s, p) => s + p.outstanding);
            final keys = groups.keys.toList()..sort((a, b) => groups[b]!.fold<double>(0, (s, p) => s + p.outstanding).compareTo(groups[a]!.fold<double>(0, (s, p) => s + p.outstanding)));
            return SliverList.list(children: [
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                child: Container(
                  padding: const EdgeInsets.all(20),
                  decoration: BoxDecoration(gradient: AppColors.roseGradient, borderRadius: BorderRadius.circular(26)),
                  child: Row(children: [
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        const Text('Total outstanding', style: TextStyle(color: Colors.white70)),
                        AnimatedCounter(value: grand, currency: true, style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w800, color: Colors.white)),
                        Text('${due.length} parties · ${groups.length} salesmen', style: const TextStyle(color: Colors.white70, fontSize: 12)),
                      ]),
                    ),
                    IconButton.filled(
                      style: IconButton.styleFrom(backgroundColor: Colors.white24),
                      icon: const Icon(Icons.ios_share_rounded, color: Colors.white),
                      onPressed: () => _shareAll(groups),
                    ),
                  ]),
                ).stagger(0),
              ),
              const SizedBox(height: 12),
              for (final (gi, k) in keys.indexed)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                  child: GlassCard(
                    padding: EdgeInsets.zero,
                    child: Column(children: [
                      ListTile(
                        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
                        leading: Avatar(name: k, size: 40),
                        title: Text(k, style: const TextStyle(fontWeight: FontWeight.w800)),
                        subtitle: Text('${groups[k]!.length} parties', style: const TextStyle(color: AppColors.textMuted)),
                        trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                          Text(inrCompact(groups[k]!.fold<double>(0, (s, p) => s + p.outstanding)), style: const TextStyle(fontWeight: FontWeight.w800, color: AppColors.danger)),
                          AnimatedRotation(turns: _expanded.contains(k) ? 0.5 : 0, duration: const Duration(milliseconds: 300), child: const Icon(Icons.expand_more_rounded)),
                        ]),
                        onTap: () => setState(() => _expanded.contains(k) ? _expanded.remove(k) : _expanded.add(k)),
                      ),
                      AnimatedSize(
                        duration: const Duration(milliseconds: 350),
                        curve: Curves.easeOutCubic,
                        child: !_expanded.contains(k)
                            ? const SizedBox(width: double.infinity)
                            : Column(children: [
                                for (final p in groups[k]!)
                                  ListTile(
                                    dense: true,
                                    title: Text(p.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                                    subtitle: Text(p.areaName, style: const TextStyle(color: AppColors.textMuted)),
                                    onTap: () => context.push('/party/${p.id}'),
                                    trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                                      Text(inr(p.outstanding), style: const TextStyle(fontWeight: FontWeight.w700)),
                                      IconButton(icon: const Icon(Icons.share_rounded, size: 18), onPressed: () => shareOutstanding(p)),
                                    ]),
                                  ),
                              ]),
                      ),
                    ]),
                  ).stagger(gi + 1),
                ),
            ]);
          },
        ),
      ],
    );
  }

  void _shareAll(Map<String, List<Party>> groups) {
    final b = StringBuffer('*Outstanding as on ${fmtDate(DateTime.now())}*\n');
    groups.forEach((mr, list) {
      b.writeln('\n*$mr*');
      for (final p in list) {
        b.writeln('• ${p.name} (${p.areaName}) — ${inr(p.outstanding)}');
      }
      b.writeln('Total: ${inr(list.fold<double>(0, (s, p) => s + p.outstanding))}');
    });
    SharePlus.instance.share(ShareParams(text: b.toString(), subject: 'Outstanding report'));
  }
}
