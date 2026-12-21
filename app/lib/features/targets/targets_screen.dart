import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/business_widgets.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

/// Monthly sales target vs billed sales, per salesman. Admins tap a row to set the target.
class TargetsScreen extends ConsumerStatefulWidget {
  const TargetsScreen({super.key});
  @override
  ConsumerState<TargetsScreen> createState() => _TargetsScreenState();
}

class _TargetsScreenState extends ConsumerState<TargetsScreen> {
  DateTime _month = DateTime(DateTime.now().year, DateTime.now().month);

  String get _key => monthKey(_month);

  @override
  Widget build(BuildContext context) {
    final data = ref.watch(targetsProvider(_key));
    final isAdmin = ref.watch(currentUserProvider).valueOrNull?.isAdmin == true;
    return PremiumPage(
      title: 'Sales Targets',
      subtitle: isAdmin ? 'Tap a salesman to set the target' : 'Target vs billed sales',
      actions: [IconButton(tooltip: 'Refresh', icon: const Icon(Icons.refresh_rounded), onPressed: () => ref.invalidate(targetsProvider(_key)))],
      slivers: [
        SliverToBoxAdapter(child: MonthBar(month: _month, onChanged: (m) => setState(() => _month = m))),
        const SliverToBoxAdapter(child: SizedBox(height: 14)),
        AsyncSliver(
          value: data,
          builder: (d) {
            final rows = ((d['rows'] as List?) ?? const []).whereType<Map>().map(TargetRow.fromMap).toList();
            final target = ((d['target'] ?? 0) as num).toDouble();
            final achieved = ((d['achieved'] ?? 0) as num).toDouble();
            final pct = ((d['pct'] ?? 0) as num).toDouble();
            return SliverList.list(children: [
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                child: _SummaryCard(target: target, achieved: achieved, pct: pct, month: _month),
              ),
              SectionHeader('Salesmen · ${rows.length}'),
              if (rows.isEmpty) const EmptyState(icon: Icons.groups_2_outlined, title: 'No salesmen found'),
              for (final (i, r) in rows.indexed)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                  child: GlassCard(
                    padding: const EdgeInsets.all(14),
                    onTap: isAdmin ? () => _setTarget(r) : null,
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        Avatar(name: r.mrName, size: 40),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(r.mrName, style: const TextStyle(fontWeight: FontWeight.w700)),
                            Text(
                              r.target > 0 ? '${inrCompact(r.achieved)} of ${inrCompact(r.target)} · ${r.bills} bills' : '${inrCompact(r.achieved)} billed · ${r.bills} bills · no target',
                              style: const TextStyle(color: AppColors.textMuted, fontSize: 12),
                            ),
                          ]),
                        ),
                        if (r.target > 0)
                          Text('${r.pct.toStringAsFixed(0)}%', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16, color: pctColor(r.pct)))
                        else if (isAdmin)
                          const Pill('Set target', color: AppColors.violet, icon: Icons.flag_outlined),
                        if (isAdmin && r.target > 0) const Padding(padding: EdgeInsets.only(left: 4), child: Icon(Icons.edit_outlined, size: 16, color: AppColors.textMuted)),
                      ]),
                      if (r.target > 0) ...[
                        const SizedBox(height: 10),
                        AnimatedBar(value: r.target == 0 ? 0 : r.achieved / r.target, height: 8),
                      ],
                    ]),
                  ).stagger(i),
                ),
            ]);
          },
        ),
      ],
    );
  }

  Future<void> _setTarget(TargetRow r) async {
    final c = TextEditingController(text: r.target > 0 ? r.target.toStringAsFixed(0) : '');
    final v = await showDialog<double>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Target · ${r.mrName}'),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(fmtMonth(_month), style: const TextStyle(color: AppColors.textMuted)),
          const SizedBox(height: 14),
          TextField(
            controller: c,
            autofocus: true,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
            decoration: const InputDecoration(labelText: 'Target amount', prefixIcon: Icon(Icons.currency_rupee_rounded, size: 20)),
          ),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, double.tryParse(c.text.trim()) ?? 0), child: const Text('Save')),
        ],
      ),
    );
    if (v == null || v < 0) return;
    try {
      await ref.read(repoProvider).setTarget(mrId: r.mrId, mrName: r.mrName, month: _key, amount: v);
      ref.invalidate(targetsProvider(_key));
      ref.invalidate(dashboardProvider);
      if (mounted) toast(context, 'Target for ${r.mrName} set to ${inr(v)}');
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    }
  }
}

class _SummaryCard extends StatelessWidget {
  const _SummaryCard({required this.target, required this.achieved, required this.pct, required this.month});
  final double target;
  final double achieved;
  final double pct;
  final DateTime month;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(20),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(26),
          gradient: const LinearGradient(colors: [Color(0xFF6D4AFF), Color(0xFF0EA5E9)], begin: Alignment.topLeft, end: Alignment.bottomRight),
          boxShadow: [BoxShadow(color: AppColors.violet.withValues(alpha: 0.3), blurRadius: 30, offset: const Offset(0, 14))],
        ),
        child: Row(children: [
          _Ring(pct: target > 0 ? pct : 0),
          const SizedBox(width: 18),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Achieved · ${fmtMonth(month)}', style: const TextStyle(color: Colors.white70, fontWeight: FontWeight.w600, fontSize: 12.5)),
              AnimatedCounter(value: achieved, currency: true, style: const TextStyle(color: Colors.white, fontSize: 26, fontWeight: FontWeight.w800, letterSpacing: -0.6)),
              const SizedBox(height: 4),
              Text(target > 0 ? 'Target ${inr(target)}' : 'No target set', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600)),
              if (target > 0) Text(achieved >= target ? 'Target achieved!' : '${inrCompact(target - achieved)} to go', style: const TextStyle(color: Colors.white70, fontSize: 12)),
            ]),
          ),
        ]),
      ).animate().fadeIn(duration: 500.ms).scale(begin: const Offset(0.96, 0.96), curve: Curves.easeOutCubic);
}

/// Circular animated percentage ring (white on gradient).
class _Ring extends StatelessWidget {
  const _Ring({required this.pct});
  final double pct;
  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: pct),
        duration: const Duration(milliseconds: 1400),
        curve: Curves.easeOutCubic,
        builder: (_, v, _) => SizedBox(
          width: 86,
          height: 86,
          child: Stack(alignment: Alignment.center, children: [
            SizedBox.expand(
              child: CircularProgressIndicator(
                value: (v / 100).clamp(0, 1).toDouble(),
                strokeWidth: 9,
                strokeCap: StrokeCap.round,
                backgroundColor: Colors.white.withValues(alpha: 0.2),
                valueColor: const AlwaysStoppedAnimation(Colors.white),
              ),
            ),
            Text('${v.toStringAsFixed(0)}%', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 18)),
          ]),
        ),
      );
}
