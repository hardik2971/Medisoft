import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/business_widgets.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

class DashboardScreen extends ConsumerWidget {
  const DashboardScreen({super.key});

  String _greeting() {
    final h = DateTime.now().hour;
    return h < 12 ? 'Good morning' : (h < 17 ? 'Good afternoon' : 'Good evening');
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final user = ref.watch(currentUserProvider).value;
    final dash = ref.watch(dashboardProvider);
    final tp = ref.watch(todayTourPlanProvider);
    final parties = ref.watch(partiesProvider).value ?? const <Party>[];
    final doctors = ref.watch(doctorsProvider).value ?? const <Doctor>[];
    final stats = dash.value ?? const {};

    return Scaffold(
      backgroundColor: Colors.transparent,
      body: AuroraBackground(
        child: RefreshIndicator(
          color: AppColors.primary,
          onRefresh: () async => ref.invalidate(dashboardProvider),
          child: CustomScrollView(
            physics: const BouncingScrollPhysics(parent: AlwaysScrollableScrollPhysics()),
            slivers: [
              SliverSafeArea(
                bottom: false,
                sliver: SliverToBoxAdapter(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(20, 16, 20, 4),
                    child: Row(children: [
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(_greeting(), style: const TextStyle(color: AppColors.textMuted)),
                          Text(user?.name.isNotEmpty == true ? user!.name : 'There', style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800, letterSpacing: -0.6)),
                        ]),
                      ),
                      if (user != null) Pill(roleLabel(user.role), color: AppColors.gold, icon: Icons.workspace_premium_rounded),
                      const SizedBox(width: 10),
                      Pressable(onTap: () => context.go('/more'), child: Avatar(name: user?.name ?? '?', size: 44)),
                    ]),
                  ).animate().fadeIn(duration: 500.ms).slideY(begin: -0.2),
                ),
              ),

              // ---------------- Monthly target progress
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 14, 16, 0),
                  child: _TargetCard(target: stats['target'] is Map ? Map<String, dynamic>.from(stats['target'] as Map) : null, loading: dash.isLoading),
                ),
              ),

              // ---------------- Hero sales card
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
                  child: _HeroCard(stats: stats, loading: dash.isLoading),
                ).animate().fadeIn(duration: 600.ms, delay: 100.ms).scale(begin: const Offset(0.96, 0.96), curve: Curves.easeOutCubic),
              ),

              // ---------------- KPI grid
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(16, 14, 16, 0),
                sliver: SliverGrid.count(
                  crossAxisCount: 2,
                  mainAxisSpacing: 12,
                  crossAxisSpacing: 12,
                  childAspectRatio: 1.45,
                  children: [
                    StatTile(label: 'Visits today', value: (stats['visitsToday'] ?? 0) as num, icon: Icons.how_to_reg_rounded, gradient: AppColors.violetGradient, onTap: () => context.push('/visits')),
                    StatTile(label: 'Orders today', value: (stats['ordersToday'] ?? 0) as num, icon: Icons.shopping_bag_rounded, onTap: () => context.go('/orders')),
                    StatTile(label: 'Pending orders', value: (stats['pendingOrders'] ?? 0) as num, icon: Icons.pending_actions_rounded, gradient: AppColors.goldGradient, onTap: () => context.go('/orders')),
                    StatTile(label: 'Outstanding', value: (stats['outstanding'] ?? 0) as num, currency: true, icon: Icons.account_balance_wallet_rounded, gradient: AppColors.roseGradient, onTap: () => context.push('/outstanding')),
                  ].asMap().entries.map((e) => e.value.stagger(e.key + 2)).toList(),
                ),
              ),

              // ---------------- Quick actions
              const SliverToBoxAdapter(child: SectionHeader('Quick actions')),
              SliverToBoxAdapter(child: _QuickActions(canSeeAll: user?.canSeeAll == true)),

              // ---------------- Today's tour plan
              SliverToBoxAdapter(child: SectionHeader("Today's tour plan", action: 'Plan', onAction: () => context.push('/tour-plan'))),
              tp.when(
                loading: () => const SliverToBoxAdapter(child: ShimmerList(count: 2)),
                error: (e, _) => SliverToBoxAdapter(child: Center(child: Text(friendlyError(e)))),
                data: (plan) {
                  if (plan == null || plan.doctors.isEmpty) {
                    return SliverToBoxAdapter(
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 16),
                        child: GlassCard(
                          onTap: () => context.push('/tour-plan'),
                          child: const Row(children: [
                            IconBubble(icon: Icons.event_available_rounded, gradient: AppColors.violetGradient),
                            SizedBox(width: 14),
                            Expanded(child: Text('No doctors planned for today.\nTap to build your tour plan.', style: TextStyle(color: AppColors.textMuted))),
                            Icon(Icons.chevron_right_rounded),
                          ]),
                        ),
                      ),
                    );
                  }
                  final byId = {for (final p in parties) p.id: p};
                  final docById = {for (final d in doctors) d.id: d};
                  final done = plan.doctors.where((d) => d.visited).length;
                  return SliverList.list(children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(20, 0, 20, 10),
                      child: Row(children: [
                        Text(plan.areaNames.join(' · '), style: const TextStyle(color: AppColors.textMuted)),
                        const Spacer(),
                        Pill('$done / ${plan.doctors.length} visited', color: done == plan.doctors.length ? AppColors.primary : AppColors.warning),
                      ]),
                    ),
                    for (final (i, d) in plan.doctors.indexed)
                      Padding(
                        padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                        child: _TpDoctorTile(tp: d, outstanding: byId[docById[d.doctorId]?.relatedPartyId]?.outstanding ?? 0).stagger(i),
                      ),
                  ]);
                },
              ),

              // ---------------- 7-day trend
              const SliverToBoxAdapter(child: SectionHeader('Sales — last 7 days')),
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  child: GlassCard(child: SizedBox(height: 190, child: _TrendChart(points: List<Map>.from(stats['trend'] ?? const [])))),
                ).animate().fadeIn(delay: 300.ms),
              ),

              // ---------------- Celebrations
              ..._celebrations(context, doctors),
              const SliverToBoxAdapter(child: SizedBox(height: 120)),
            ],
          ),
        ),
      ),
    );
  }

  List<Widget> _celebrations(BuildContext context, List<Doctor> doctors) {
    final now = DateTime.now();
    bool soon(DateTime? d) {
      if (d == null) return false;
      final thisYear = DateTime(now.year, d.month, d.day);
      final diff = thisYear.difference(DateTime(now.year, now.month, now.day)).inDays;
      return diff >= 0 && diff <= 7;
    }

    final items = <(Doctor, String)>[
      for (final d in doctors)
        if (soon(d.birthDate)) (d, 'Birthday · ${fmtDateShort(d.birthDate)}'),
      for (final d in doctors)
        if (soon(d.anniversaryDate)) (d, 'Anniversary · ${fmtDateShort(d.anniversaryDate)}'),
    ];
    if (items.isEmpty) return const [];
    return [
      const SliverToBoxAdapter(child: SectionHeader('Celebrations this week')),
      SliverToBoxAdapter(
        child: SizedBox(
          height: 118,
          child: ListView.separated(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            scrollDirection: Axis.horizontal,
            itemCount: items.length,
            separatorBuilder: (_, _) => const SizedBox(width: 12),
            itemBuilder: (_, i) => SizedBox(
              width: 200,
              child: GlassCard(
                gradient: LinearGradient(colors: [AppColors.gold.withValues(alpha: 0.16), AppColors.violet.withValues(alpha: 0.08)]),
                onTap: () => context.push('/doctor/${items[i].$1.id}'),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Icon(Icons.cake_rounded, color: AppColors.gold),
                  const Spacer(),
                  Text(items[i].$1.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700)),
                  Text(items[i].$2, style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
                ]),
              ),
            ).stagger(i),
          ),
        ),
      ),
    ];
  }
}

class _HeroCard extends StatelessWidget {
  const _HeroCard({required this.stats, required this.loading});
  final Map stats;
  final bool loading;
  @override
  Widget build(BuildContext context) {
    final month = (stats['monthSales'] ?? 0) as num;
    final today = (stats['todaySales'] ?? 0) as num;
    return Container(
      padding: const EdgeInsets.all(22),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(28),
        gradient: const LinearGradient(colors: [Color(0xFF0FB884), Color(0xFF0EA5E9), Color(0xFF6D4AFF)], begin: Alignment.topLeft, end: Alignment.bottomRight),
        boxShadow: [BoxShadow(color: AppColors.accent.withValues(alpha: 0.35), blurRadius: 36, offset: const Offset(0, 16))],
      ),
      child: Stack(children: [
        Positioned(
          right: -30,
          top: -40,
          child: Container(width: 160, height: 160, decoration: BoxDecoration(shape: BoxShape.circle, color: Colors.white.withValues(alpha: 0.08))),
        ),
        Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('Sales this month · ${fmtMonth(DateTime.now())}', style: const TextStyle(color: Colors.white70, fontWeight: FontWeight.w600)),
          const SizedBox(height: 8),
          loading
              ? const SizedBox(height: 40, child: Align(alignment: Alignment.centerLeft, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2)))
              : FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: AnimatedCounter(value: month, currency: true, style: const TextStyle(fontSize: 36, fontWeight: FontWeight.w800, color: Colors.white, letterSpacing: -1)),
                ),
          const SizedBox(height: 16),
          Row(children: [
            _chip(Icons.today_rounded, 'Today ${inrCompact(today)}'),
            const SizedBox(width: 8),
            _chip(Icons.storefront_rounded, '${stats['activeParties'] ?? 0} parties billed'),
          ]),
        ]),
      ]),
    );
  }

  Widget _chip(IconData i, String t) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.16), borderRadius: BorderRadius.circular(20)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [Icon(i, size: 14, color: Colors.white), const SizedBox(width: 6), Text(t, style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w600))]),
      );
}

class _QuickActions extends StatelessWidget {
  const _QuickActions({required this.canSeeAll});
  final bool canSeeAll;
  @override
  Widget build(BuildContext context) {
    final actions = [
      (Icons.add_shopping_cart_rounded, 'Place order', AppColors.primaryGradient, '/order/new'),
      (Icons.add_location_alt_rounded, 'Add visit', AppColors.violetGradient, '/visit/new'),
      (Icons.calendar_month_rounded, 'Tour plan', AppColors.goldGradient, '/tour-plan'),
      (Icons.person_add_alt_1_rounded, 'New doctor', AppColors.roseGradient, '/doctor/new'),
      (Icons.add_business_rounded, 'New party', AppColors.primaryGradient, '/party/new'),
      (Icons.insights_rounded, 'Reports', AppColors.violetGradient, '/reports'),
      if (canSeeAll) (Icons.event_busy_rounded, 'Near expiry', AppColors.roseGradient, '/near-expiry'),
      (Icons.flag_rounded, 'Targets', AppColors.goldGradient, '/targets'),
    ];
    return SizedBox(
      height: 100,
      child: ListView.separated(
        padding: const EdgeInsets.symmetric(horizontal: 16),
        scrollDirection: Axis.horizontal,
        itemCount: actions.length,
        separatorBuilder: (_, _) => const SizedBox(width: 12),
        itemBuilder: (_, i) {
          final a = actions[i];
          return Pressable(
            onTap: () => context.push(a.$4),
            child: SizedBox(
              width: 78,
              child: Column(children: [
                IconBubble(icon: a.$1, gradient: a.$3, size: 58),
                const SizedBox(height: 8),
                Text(a.$2, textAlign: TextAlign.center, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
              ]),
            ),
          ).animate().fadeIn(delay: (200 + i * 60).ms).scale(begin: const Offset(0.6, 0.6), curve: Curves.easeOutBack);
        },
      ),
    );
  }
}

class _TpDoctorTile extends StatelessWidget {
  const _TpDoctorTile({required this.tp, required this.outstanding});
  final TpDoctor tp;
  final double outstanding;
  @override
  Widget build(BuildContext context) => GlassCard(
        padding: const EdgeInsets.all(12),
        onTap: () => context.push('/doctor/${tp.doctorId}'),
        borderColor: tp.visited ? AppColors.primary.withValues(alpha: 0.4) : null,
        child: Row(children: [
          Avatar(name: tp.doctorName, size: 42, heroTag: 'doc-${tp.doctorId}'),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(tp.doctorName, style: const TextStyle(fontWeight: FontWeight.w700)),
              Text(tp.areaName, style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
            ]),
          ),
          if (outstanding > 0) Padding(padding: const EdgeInsets.only(right: 8), child: Pill(inrCompact(outstanding), color: AppColors.danger, icon: Icons.account_balance_wallet_outlined)),
          tp.visited
              ? const Icon(Icons.verified_rounded, color: AppColors.primary)
              : IconButton.filledTonal(icon: const Icon(Icons.add_task_rounded, size: 20), onPressed: () => context.push('/visit/new?doctorId=${tp.doctorId}')),
        ]),
      );
}

class _TrendChart extends StatelessWidget {
  const _TrendChart({required this.points});
  final List<Map> points;
  @override
  Widget build(BuildContext context) {
    if (points.isEmpty) return const Center(child: Text('No sales yet', style: TextStyle(color: AppColors.textMuted)));
    final spots = [for (var i = 0; i < points.length; i++) FlSpot(i.toDouble(), ((points[i]['total'] ?? 0) as num).toDouble())];
    return LineChart(
      LineChartData(
        gridData: const FlGridData(show: false),
        borderData: FlBorderData(show: false),
        titlesData: FlTitlesData(
          leftTitles: const AxisTitles(),
          rightTitles: const AxisTitles(),
          topTitles: const AxisTitles(),
          bottomTitles: AxisTitles(
            sideTitles: SideTitles(
              showTitles: true,
              interval: 1,
              getTitlesWidget: (v, _) {
                final i = v.toInt();
                if (i < 0 || i >= points.length) return const SizedBox();
                return Padding(padding: const EdgeInsets.only(top: 6), child: Text('${points[i]['label']}', style: const TextStyle(fontSize: 10, color: AppColors.textMuted)));
              },
            ),
          ),
        ),
        lineTouchData: LineTouchData(
          touchTooltipData: LineTouchTooltipData(getTooltipColor: (_) => AppColors.surfaceHigh, getTooltipItems: (s) => s.map((e) => LineTooltipItem(inr(e.y), const TextStyle(fontWeight: FontWeight.w700))).toList()),
        ),
        lineBarsData: [
          LineChartBarData(
            spots: spots,
            isCurved: true,
            curveSmoothness: 0.35,
            barWidth: 3.5,
            gradient: AppColors.primaryGradient,
            dotData: const FlDotData(show: false),
            belowBarData: BarAreaData(show: true, gradient: LinearGradient(colors: [AppColors.primary.withValues(alpha: 0.35), Colors.transparent], begin: Alignment.topCenter, end: Alignment.bottomCenter)),
          ),
        ],
      ),
      duration: const Duration(milliseconds: 900),
      curve: Curves.easeOutCubic,
    );
  }
}

/// Monthly sales target progress (MR: own target; admin: team total). Tap → Targets screen.
class _TargetCard extends StatelessWidget {
  const _TargetCard({required this.target, required this.loading});
  final Map<String, dynamic>? target;
  final bool loading;

  @override
  Widget build(BuildContext context) {
    if (loading && target == null) return const SizedBox(height: 0);
    final amount = ((target?['amount'] ?? 0) as num).toDouble();
    final achieved = ((target?['achieved'] ?? 0) as num).toDouble();
    final pct = ((target?['pct'] ?? 0) as num).toDouble();
    if (amount <= 0) {
      return Pressable(
        onTap: () => context.push('/targets'),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 4),
          child: Row(children: [
            const Icon(Icons.flag_outlined, size: 16, color: AppColors.textMuted),
            const SizedBox(width: 6),
            Text('No target set for ${fmtMonth(DateTime.now())}', style: const TextStyle(color: AppColors.textMuted, fontSize: 12.5)),
            const Spacer(),
            const Icon(Icons.chevron_right_rounded, size: 18, color: AppColors.textMuted),
          ]),
        ),
      ).animate().fadeIn(duration: 400.ms);
    }
    final color = pctColor(pct);
    final remaining = amount - achieved;
    final now = DateTime.now();
    final daysLeft = DateTime(now.year, now.month + 1, 0).day - now.day;
    return GlassCard(
      onTap: () => context.push('/targets'),
      gradient: LinearGradient(colors: [Colors.white.withValues(alpha: 0.95), color.withValues(alpha: 0.10)], begin: Alignment.topLeft, end: Alignment.bottomRight),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          IconBubble(icon: pct >= 100 ? Icons.emoji_events_rounded : Icons.flag_rounded, gradient: pct >= 100 ? AppColors.goldGradient : AppColors.violetGradient, size: 38),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('Monthly target', style: TextStyle(fontWeight: FontWeight.w800)),
              Text('${inrCompact(achieved)} of ${inrCompact(amount)}', style: const TextStyle(color: AppColors.textMuted, fontSize: 12.5)),
            ]),
          ),
          TweenAnimationBuilder<double>(
            tween: Tween(begin: 0, end: pct),
            duration: const Duration(milliseconds: 1400),
            curve: Curves.easeOutExpo,
            builder: (_, v, _) => Text('${v.toStringAsFixed(0)}%', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w800, color: color, letterSpacing: -0.5)),
          ),
        ]),
        const SizedBox(height: 12),
        AnimatedBar(value: amount == 0 ? 0 : achieved / amount, height: 10),
        const SizedBox(height: 8),
        Text(
          remaining <= 0 ? 'Target achieved — great work!' : '${inrCompact(remaining)} to go · $daysLeft day${daysLeft == 1 ? '' : 's'} left',
          style: TextStyle(color: remaining <= 0 ? AppColors.gold : AppColors.textMuted, fontSize: 12, fontWeight: FontWeight.w600),
        ),
      ]),
    ).animate().fadeIn(duration: 500.ms, delay: 60.ms).slideY(begin: 0.1, curve: Curves.easeOutCubic);
  }
}
