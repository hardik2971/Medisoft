import 'dart:math' as math;

import 'package:flutter/material.dart';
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
    final user = ref.watch(currentUserProvider).valueOrNull;
    final sc = ref.watch(saleControlsProvider).valueOrNull;
    final showCalculator = sc?.canUseCalculator(user) ?? (user?.isAdmin == true);
    final activeFy = ref.watch(activeFyProvider);
    final dash = ref.watch(dashboardProvider);
    final tp = ref.watch(todayTourPlanProvider);
    final parties = ref.watch(partiesProvider).valueOrNull ?? const <Party>[];
    final rawDoctors = ref.watch(doctorsProvider).valueOrNull ?? const <Doctor>[];
    final isScopedMr = user != null && !user.canSeeAll;
    final doctors = isScopedMr
        ? rawDoctors.where((d) => (sc ?? const SaleControls()).isDoctorAssigned(d, user, parties)).toList()
        : rawDoctors;
    final notifications = ref.watch(notificationsProvider).valueOrNull ?? const <AppNotification>[];
    final mrReminders = ref.watch(mrRemindersProvider).valueOrNull ?? const <MrReminder>[];
    final chats = (ref.watch(chatsProvider).valueOrNull ?? const <ChatThread>[]).where((c) => !c.isGroup).toList();
    final unreadChatsCount = user == null ? 0 : chats.fold<int>(0, (sum, c) => sum + c.unreadCountFor(user.id));
    final todayDueReminders = mrReminders.where((r) => r.isDueOnOrBeforeEndOfToday()).toList();
    final activeNotifs = notifications.where((n) => n.isActive).toList()
      ..sort((a, b) {
        if (a.isPaymentReminder != b.isPaymentReminder) return a.isPaymentReminder ? -1 : 1;
        return b.createdAt.compareTo(a.createdAt);
      });
    final bannerNotifs = [
      ...activeNotifs.where((n) => n.isPaymentReminder),
      ...activeNotifs.where((n) => !n.isPaymentReminder).take(3),
    ];
    final stats = dash.valueOrNull ?? const {};

    final width = MediaQuery.sizeOf(context).width;
    final sideInset = math.max(0.0, (width - PremiumPage.maxContentWidth) / 2);
    final isWide = width >= 680;

    SliverToBoxAdapter box(Widget child) => SliverToBoxAdapter(
          child: sideInset > 0 ? Padding(padding: EdgeInsets.symmetric(horizontal: sideInset), child: child) : child,
        );

    return Scaffold(
      backgroundColor: AppColors.bg,
      body: AuroraBackground(
        child: RefreshIndicator(
          color: AppColors.primaryDeep,
          onRefresh: () async => ref.invalidate(dashboardProvider),
          child: CustomScrollView(
            physics: const AlwaysScrollableScrollPhysics(),
            slivers: [
              // Clean pinned top bar aligned with Admin Web
              SliverAppBar(
                pinned: true,
                toolbarHeight: 62,
                backgroundColor: Colors.white,
                surfaceTintColor: Colors.transparent,
                automaticallyImplyLeading: false,
                shape: const Border(bottom: BorderSide(color: AppColors.line)),
                titleSpacing: 16 + sideInset,
                title: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(_greeting(), style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5, fontWeight: FontWeight.w500)),
                          Text(
                            user?.name.isNotEmpty == true ? user!.name : 'Medisoft',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 17.5, letterSpacing: -0.4, color: AppColors.text),
                          ),
                        ],
                      ),
                    ),
                    if (user != null) Pill(activeFy.label, color: AppColors.accent),
                    const SizedBox(width: 4),
                    if (user != null) Pill(roleLabel(user.role), color: AppColors.primaryDeep),
                    const SizedBox(width: 4),
                    IconButton(
                      tooltip: 'Team Chat',
                      onPressed: () => context.push('/chat'),
                      icon: Badge(
                        isLabelVisible: unreadChatsCount > 0,
                        backgroundColor: AppColors.danger,
                        label: Text('$unreadChatsCount'),
                        child: const Icon(Icons.chat_bubble_outline_rounded, size: 21),
                      ),
                    ),
                    IconButton(
                      tooltip: 'Reminders',
                      onPressed: () => context.push('/reminders'),
                      icon: Badge(
                        isLabelVisible: todayDueReminders.isNotEmpty,
                        backgroundColor: AppColors.danger,
                        label: Text('${todayDueReminders.length}'),
                        child: const Icon(Icons.alarm_rounded, size: 22),
                      ),
                    ),
                    IconButton(
                      tooltip: 'Notifications',
                      onPressed: () => _showNotificationsSheet(context, ref, notifications),
                      icon: Badge(
                        isLabelVisible: activeNotifs.isNotEmpty,
                        backgroundColor: AppColors.danger,
                        label: Text('${activeNotifs.length}'),
                        child: const Icon(Icons.notifications_outlined, size: 22),
                      ),
                    ),
                    Pressable(
                      onTap: () => showDialog<void>(
                        context: context,
                        builder: (ctx) => AlertDialog(
                          title: Text(user?.name.isNotEmpty == true ? user!.name : 'Profile'),
                          content: Column(
                            mainAxisSize: MainAxisSize.min,
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              if (user?.email.isNotEmpty == true)
                                Text(user!.email, style: const TextStyle(color: AppColors.textMuted, fontSize: 13)),
                              const SizedBox(height: 6),
                              if (user != null) Pill(roleLabel(user.role), color: AppColors.primaryDeep),
                            ],
                          ),
                          actions: [
                            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close')),
                            FilledButton.icon(
                              style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
                              onPressed: () {
                                Navigator.pop(ctx);
                                ref.read(repoProvider).signOut();
                              },
                              icon: const Icon(Icons.logout_rounded, size: 16),
                              label: const Text('Sign out'),
                            ),
                          ],
                        ),
                      ),
                      child: Avatar(name: user?.name ?? '?', size: 34, gradient: AppColors.primaryGradient),
                    ),
                    const SizedBox(width: 4),
                    IconButton(
                      tooltip: 'Sign out',
                      visualDensity: VisualDensity.compact,
                      onPressed: () async {
                        final ok = await showDialog<bool>(
                          context: context,
                          builder: (ctx) => AlertDialog(
                            title: const Text('Sign out?'),
                            content: const Text('Are you sure you want to log out of your account?'),
                            actions: [
                              TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
                              FilledButton(
                                style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
                                onPressed: () => Navigator.pop(ctx, true),
                                child: const Text('Sign out'),
                              ),
                            ],
                          ),
                        );
                        if (ok == true) ref.read(repoProvider).signOut();
                      },
                      icon: const Icon(Icons.logout_rounded, size: 20, color: AppColors.danger),
                    ),
                  ],
                ),
                actions: [SizedBox(width: 12 + sideInset)],
              ),

              // ---------------- Top notifications (payment reminders persist until approved)
              if (bannerNotifs.isNotEmpty)
                box(
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                    child: Column(
                      children: [
                        for (final (ni, n) in bannerNotifs.indexed)
                          Padding(
                            padding: EdgeInsets.only(bottom: ni == bannerNotifs.length - 1 ? 0 : 8),
                            child: GlassCard(
                              padding: const EdgeInsets.all(12),
                              borderColor: n.isPaymentReminder
                                  ? AppColors.gold.withValues(alpha: 0.65)
                                  : AppColors.primary.withValues(alpha: 0.45),
                              gradient: n.isPaymentReminder
                                  ? const LinearGradient(colors: [Color(0xFFFFFBEB), Color(0xFFFFF1F2)])
                                  : const LinearGradient(colors: [AppColors.primarySoft, Color(0xFFF0F9FF)]),
                              onTap: () {
                                if (n.isPaymentReminder) {
                                  final reqSuffix = n.requestId.isNotEmpty ? '&requestId=${Uri.encodeComponent(n.requestId)}' : '';
                                  context.push(
                                    n.partyId.isNotEmpty
                                        ? '/outstanding/settle?partyId=${Uri.encodeComponent(n.partyId)}$reqSuffix'
                                        : '/outstanding',
                                  );
                                } else {
                                  ref.read(repoProvider).markNotificationRead(n.id);
                                  if (n.orderId.isNotEmpty) context.push('/order/${n.orderId}');
                                }
                              },
                              child: Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  IconBubble(
                                    icon: n.isPaymentReminder ? Icons.notifications_active_rounded : Icons.local_shipping_rounded,
                                    gradient: n.isPaymentReminder ? AppColors.goldGradient : AppColors.primaryGradient,
                                    size: 36,
                                  ),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Row(
                                          children: [
                                            Expanded(
                                              child: Text(
                                                n.title.isNotEmpty
                                                    ? n.title
                                                    : (n.isPaymentReminder ? 'Collect payment · ${n.partyName}' : 'Delivery assigned · ${n.billNo}'),
                                                style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5),
                                              ),
                                            ),
                                            if (n.total > 0)
                                              Pill(
                                                inr(n.total),
                                                color: n.isPaymentReminder ? AppColors.danger : AppColors.primaryDeep,
                                              ),
                                          ],
                                        ),
                                        const SizedBox(height: 2),
                                        Text(
                                          n.message.isNotEmpty
                                              ? n.message
                                              : (n.isPaymentReminder
                                                  ? 'Collect payment from ${n.partyName}. Active until Admin approves.'
                                                  : 'Deliver order ${n.billNo} for ${n.partyName}.'),
                                          style: const TextStyle(color: AppColors.textSecondary, fontSize: 12),
                                        ),
                                        const SizedBox(height: 3),
                                        Text(
                                          n.isPaymentReminder
                                              ? 'Tap Collect · Active until payment approved · ${fmtDateTime(n.createdAt)}'
                                              : 'Tap to open · ${fmtDateTime(n.createdAt)}',
                                          style: TextStyle(
                                            color: n.isPaymentReminder ? const Color(0xFFB45309) : AppColors.primaryDeep,
                                            fontSize: 11,
                                            fontWeight: FontWeight.w700,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  if (n.isPaymentReminder)
                                    FilledButton(
                                      style: FilledButton.styleFrom(
                                        backgroundColor: AppColors.danger,
                                        minimumSize: const Size(0, 32),
                                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                                      ),
                                      onPressed: () {
                                        final reqSuffix = n.requestId.isNotEmpty ? '&requestId=${Uri.encodeComponent(n.requestId)}' : '';
                                        context.push(
                                          n.partyId.isNotEmpty
                                              ? '/outstanding/settle?partyId=${Uri.encodeComponent(n.partyId)}$reqSuffix'
                                              : '/outstanding',
                                        );
                                      },
                                      child: const Text('Collect', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800)),
                                    )
                                  else
                                    IconButton(
                                      tooltip: 'Dismiss',
                                      visualDensity: VisualDensity.compact,
                                      icon: const Icon(Icons.check_circle_outline_rounded, size: 19, color: AppColors.primaryDeep),
                                      onPressed: () => ref.read(repoProvider).markNotificationRead(n.id),
                                    ),
                                ],
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),

              // ---------------- Hero sales card + Target badge
              box(
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                  child: _HeroCard(stats: stats, loading: dash.isLoading),
                ),
              ),

              // ---------------- Compact KPI Grid (4 cols wide, 2 cols mobile, compact 48px row — no logo)
              SliverPadding(
                padding: EdgeInsets.fromLTRB(16 + sideInset, 10, 16 + sideInset, 0),
                sliver: SliverGrid(
                  gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: isWide ? 4 : 2,
                    mainAxisSpacing: 8,
                    crossAxisSpacing: 8,
                    mainAxisExtent: 48,
                  ),
                  delegate: SliverChildListDelegate([
                    StatTile(label: 'Visits today', value: (stats['visitsToday'] ?? 0) as num, accentColor: AppColors.violet, onTap: () => context.push('/visits')),
                    StatTile(label: 'Orders today', value: (stats['ordersToday'] ?? 0) as num, accentColor: AppColors.primaryDeep, onTap: () => context.go('/orders')),
                    StatTile(label: 'Pending orders', value: (stats['pendingOrders'] ?? 0) as num, accentColor: AppColors.warning, onTap: () => context.go('/orders')),
                    StatTile(label: 'Outstanding', value: (stats['outstanding'] ?? 0) as num, currency: true, accentColor: AppColors.danger, onTap: () => context.push('/outstanding')),
                  ]),
                ),
              ),

              // ---------------- Quick actions
              box(const SectionHeader('Quick actions')),
              box(_QuickActions(canSeeAll: user?.canSeeAll == true, isAdmin: user?.isAdmin == true, showCalculator: showCalculator, unreadChatCount: unreadChatsCount)),

              // ---------------- Scheduled calls due today
              ..._scheduledCallsToday(context, doctors, sideInset),

              // ---------------- Today's tour plan
              box(SectionHeader("Today's tour plan", action: 'Manage plan', onAction: () => context.push('/tour-plan'))),
              tp.when(
                loading: () => box(const ShimmerList(count: 2)),
                error: (e, _) => box(
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: GlassCard(
                      child: Row(
                        children: [
                          const Icon(Icons.cloud_off_rounded, color: AppColors.textMuted, size: 18),
                          const SizedBox(width: 10),
                          Expanded(child: Text(friendlyError(e), style: const TextStyle(color: AppColors.textMuted, fontSize: 12.5))),
                        ],
                      ),
                    ),
                  ),
                ),
                data: (plan) {
                  if (plan == null || plan.doctors.isEmpty) {
                    return box(
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 16),
                        child: GlassCard(
                          padding: const EdgeInsets.all(12),
                          onTap: () => context.push('/tour-plan'),
                          child: const Row(children: [
                            IconBubble(icon: Icons.event_available_rounded, gradient: AppColors.violetGradient, size: 36),
                            SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text('No doctors planned today', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
                                  Text('Tap to build today’s tour plan', style: TextStyle(color: AppColors.textMuted, fontSize: 12)),
                                ],
                              ),
                            ),
                            Icon(Icons.chevron_right_rounded, color: AppColors.textMuted),
                          ]),
                        ),
                      ),
                    );
                  }
                  final byId = {for (final p in parties) p.id: p};
                  final docById = {for (final d in doctors) d.id: d};
                  final done = plan.doctors.where((d) => d.visited).length;
                  return SliverPadding(
                    padding: EdgeInsets.symmetric(horizontal: sideInset),
                    sliver: SliverList.list(children: [
                      Padding(
                        padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                        child: Row(children: [
                          Expanded(child: Text(plan.areaNames.join(' · '), style: const TextStyle(color: AppColors.textMuted, fontSize: 12.5, fontWeight: FontWeight.w500))),
                          Pill('$done / ${plan.doctors.length} visited', color: done == plan.doctors.length ? AppColors.primaryDeep : AppColors.warning),
                        ]),
                      ),
                      for (final (i, d) in plan.doctors.indexed)
                        Padding(
                          padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                          child: _TpDoctorTile(tp: d, outstanding: byId[docById[d.doctorId]?.relatedPartyId]?.outstanding ?? 0).stagger(i),
                        ),
                    ]),
                  );
                },
              ),

              // ---------------- Celebrations
              ..._celebrations(context, doctors, sideInset),
              const SliverToBoxAdapter(child: SizedBox(height: 24)),
            ],
          ),
        ),
      ),
    );
  }

  List<Widget> _scheduledCallsToday(BuildContext context, List<Doctor> doctors, double sideInset) {
    final due = doctors.where((d) => d.isCallDueToday).toList();
    if (due.isEmpty) return const [];
    return [
      SliverToBoxAdapter(
        child: sideInset > 0
            ? Padding(
                padding: EdgeInsets.symmetric(horizontal: sideInset),
                child: SectionHeader('Scheduled calls today (${due.length})', action: 'All doctors', onAction: () => context.go('/doctors')),
              )
            : SectionHeader('Scheduled calls today (${due.length})', action: 'All doctors', onAction: () => context.go('/doctors')),
      ),
      SliverToBoxAdapter(
        child: Padding(
          padding: EdgeInsets.symmetric(horizontal: sideInset),
          child: SizedBox(
            height: 82,
            child: ListView.separated(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              scrollDirection: Axis.horizontal,
              itemCount: due.length,
              separatorBuilder: (_, _) => const SizedBox(width: 8),
              itemBuilder: (_, i) {
                final d = due[i];
                return SizedBox(
                  width: 220,
                  child: GlassCard(
                    padding: const EdgeInsets.all(10),
                    borderColor: AppColors.primary.withValues(alpha: 0.4),
                    onTap: () => context.push('/doctor/${d.id}'),
                    child: Row(
                      children: [
                        Avatar(name: d.name, size: 36, gradient: AppColors.primaryGradient),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              Text(d.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                              Text(
                                d.callNote.isNotEmpty ? '${d.areaName} · ${d.callNote}' : d.areaName,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(color: AppColors.textMuted, fontSize: 11),
                              ),
                              const SizedBox(height: 2),
                              Text(d.callScheduleSummary, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: AppColors.primaryDeep, fontSize: 10.5, fontWeight: FontWeight.w700)),
                            ],
                          ),
                        ),
                        IconButton.filledTonal(
                          visualDensity: VisualDensity.compact,
                          tooltip: 'Add visit',
                          icon: const Icon(Icons.add_task_rounded, size: 17, color: AppColors.primaryDeep),
                          onPressed: () => context.push('/visit/new?doctorId=${d.id}'),
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
          ),
        ),
      ),
    ];
  }

  List<Widget> _celebrations(BuildContext context, List<Doctor> doctors, double sideInset) {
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
      SliverToBoxAdapter(
        child: sideInset > 0
            ? Padding(padding: EdgeInsets.symmetric(horizontal: sideInset), child: const SectionHeader('Celebrations this week'))
            : const SectionHeader('Celebrations this week'),
      ),
      SliverToBoxAdapter(
        child: Padding(
          padding: EdgeInsets.symmetric(horizontal: sideInset),
          child: SizedBox(
            height: 82,
            child: ListView.separated(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              scrollDirection: Axis.horizontal,
              itemCount: items.length,
              separatorBuilder: (_, _) => const SizedBox(width: 10),
              itemBuilder: (_, i) => SizedBox(
                width: 210,
                child: GlassCard(
                  padding: const EdgeInsets.all(12),
                  onTap: () => context.push('/doctor/${items[i].$1.id}'),
                  child: Row(
                    children: [
                      const IconBubble(icon: Icons.cake_rounded, gradient: AppColors.goldGradient, size: 36),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Text(items[i].$1.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
                            Text(items[i].$2, style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5)),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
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
    final target = stats['target'] is Map ? Map<String, dynamic>.from(stats['target'] as Map) : null;
    final tAmt = ((target?['amount'] ?? 0) as num).toDouble();
    final tAch = ((target?['achieved'] ?? 0) as num).toDouble();
    final tPct = ((target?['pct'] ?? 0) as num).toDouble();
    final tColor = pctColor(tPct);

    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        gradient: const LinearGradient(colors: [Color(0xFF059669), Color(0xFF0EA5E9)], begin: Alignment.topLeft, end: Alignment.bottomRight),
        boxShadow: [BoxShadow(color: AppColors.primary.withValues(alpha: 0.22), blurRadius: 18, offset: const Offset(0, 6))],
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Sales · ${fmtMonth(DateTime.now())}', style: const TextStyle(color: Colors.white70, fontSize: 12.5, fontWeight: FontWeight.w600)),
                const SizedBox(height: 4),
                loading
                    ? const SizedBox(height: 34, child: Align(alignment: Alignment.centerLeft, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2)))
                    : FittedBox(
                        fit: BoxFit.scaleDown,
                        alignment: Alignment.centerLeft,
                        child: AnimatedCounter(value: month, currency: true, style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w800, color: Colors.white, letterSpacing: -0.7)),
                      ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  children: [
                    _chip(Icons.today_rounded, 'Today ${inrCompact(today)}'),
                    _chip(Icons.storefront_rounded, '${stats['activeParties'] ?? 0} billed'),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          InkWell(
            onTap: () => context.push('/targets'),
            borderRadius: BorderRadius.circular(12),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(12)),
              child: tAmt > 0
                  ? Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(tPct >= 100 ? Icons.emoji_events_rounded : Icons.flag_rounded, size: 14, color: tColor),
                            const SizedBox(width: 4),
                            Text(
                              'Target ${tPct.toStringAsFixed(0)}%',
                              style: TextStyle(color: tColor, fontWeight: FontWeight.w900, fontSize: 12.5),
                            ),
                          ],
                        ),
                        const SizedBox(height: 2),
                        Text(
                          '${inrCompact(tAch)} / ${inrCompact(tAmt)}',
                          style: const TextStyle(color: AppColors.textMuted, fontWeight: FontWeight.w700, fontSize: 10.5),
                        ),
                        const SizedBox(height: 4),
                        SizedBox(width: 96, child: AnimatedBar(value: tAch / tAmt, height: 4)),
                      ],
                    )
                  : const Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.flag_outlined, size: 15, color: AppColors.primaryDeep),
                        SizedBox(width: 5),
                        Column(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('Target', style: TextStyle(color: AppColors.primaryDeep, fontWeight: FontWeight.w800, fontSize: 12)),
                            Text('Not set', style: TextStyle(color: AppColors.textMuted, fontWeight: FontWeight.w600, fontSize: 10.5)),
                          ],
                        ),
                      ],
                    ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _chip(IconData i, String t) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
        decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.18), borderRadius: BorderRadius.circular(8)),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(i, size: 13, color: Colors.white),
            const SizedBox(width: 5),
            Text(t, style: const TextStyle(color: Colors.white, fontSize: 11.5, fontWeight: FontWeight.w600)),
          ],
        ),
      );
}

class _QuickActions extends StatelessWidget {
  const _QuickActions({required this.canSeeAll, this.isAdmin = false, this.showCalculator = false, this.unreadChatCount = 0});
  final bool canSeeAll;
  final bool isAdmin;
  final bool showCalculator;
  final int unreadChatCount;
  @override
  Widget build(BuildContext context) {
    final actions = <(IconData, String, Gradient, String)>[
      (Icons.add_shopping_cart_rounded, 'Place order', AppColors.primaryGradient, '/order/new'),
      (Icons.event_note_rounded, 'Visits & Plan', AppColors.violetGradient, '/visits'),
      (Icons.chat_bubble_rounded, 'Team chat', AppColors.primaryGradient, '/chat'),
      (Icons.alarm_rounded, 'Reminders', AppColors.goldGradient, '/reminders'),
      (Icons.person_add_alt_1_rounded, 'New doctor', AppColors.roseGradient, '/doctor/new'),
      (Icons.add_business_rounded, 'New party', AppColors.primaryGradient, '/party/new'),
      (Icons.insights_rounded, 'Reports', AppColors.primaryGradient, '/reports'),
      (Icons.medication_rounded, 'Products', AppColors.primaryGradient, '/products'),
      if (showCalculator) (Icons.calculate_rounded, 'Calculator', AppColors.violetGradient, '/calculator'),
      if (isAdmin) (Icons.manage_accounts_rounded, 'Users', AppColors.primaryGradient, '/users'),
    ];
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: GridView.builder(
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        itemCount: actions.length,
        gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
          crossAxisCount: 4,
          mainAxisSpacing: 8,
          crossAxisSpacing: 8,
          mainAxisExtent: 78,
        ),
        itemBuilder: (_, i) {
          final a = actions[i];
          return GlassCard(
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 10),
            onTap: () => context.push(a.$4),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                if (a.$4 == '/chat')
                  Badge(
                    isLabelVisible: unreadChatCount > 0,
                    backgroundColor: AppColors.danger,
                    label: Text('$unreadChatCount'),
                    child: IconBubble(icon: a.$1, gradient: a.$3, size: 34),
                  )
                else
                  IconBubble(icon: a.$1, gradient: a.$3, size: 34),
                const SizedBox(height: 6),
                Text(
                  a.$2,
                  textAlign: TextAlign.center,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700),
                ),
              ],
            ),
          );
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
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        onTap: () => context.push('/doctor/${tp.doctorId}'),
        borderColor: tp.visited ? AppColors.primary.withValues(alpha: 0.45) : null,
        child: Row(children: [
          Avatar(name: tp.doctorName, size: 38, heroTag: 'doc-${tp.doctorId}'),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(tp.doctorName, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
              Text(tp.areaName, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5)),
            ]),
          ),
          if (outstanding > 0) Padding(padding: const EdgeInsets.only(right: 6), child: Pill(inrCompact(outstanding), color: AppColors.danger)),
          tp.visited
              ? const Icon(Icons.verified_rounded, color: AppColors.primaryDeep, size: 20)
              : IconButton.filledTonal(
                  visualDensity: VisualDensity.compact,
                  icon: const Icon(Icons.add_task_rounded, size: 18),
                  onPressed: () => context.push('/visit/new?doctorId=${tp.doctorId}'),
                ),
        ]),
      );
}

void _showNotificationsSheet(BuildContext context, WidgetRef ref, List<AppNotification> list) {
  final sorted = [...list]..sort((a, b) {
      if (a.isActive != b.isActive) return a.isActive ? -1 : 1;
      if (a.isPaymentReminder != b.isPaymentReminder) return a.isPaymentReminder ? -1 : 1;
      return b.createdAt.compareTo(a.createdAt);
    });
  showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    builder: (ctx) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 4, 16, 8),
            child: Row(
              children: [
                const Text('Notifications', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
                const Spacer(),
                if (sorted.any((n) => !n.isPaymentReminder && !n.read))
                  TextButton(
                    onPressed: () {
                      for (final n in sorted.where((x) => !x.isPaymentReminder && !x.read)) {
                        ref.read(repoProvider).markNotificationRead(n.id);
                      }
                    },
                    child: const Text('Mark all read'),
                  ),
              ],
            ),
          ),
          if (sorted.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 28),
              child: Text('No notifications yet.', style: TextStyle(color: AppColors.textMuted)),
            )
          else
            Flexible(
              child: ListView.separated(
                shrinkWrap: true,
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
                itemCount: sorted.length,
                separatorBuilder: (_, _) => const SizedBox(height: 8),
                itemBuilder: (_, i) {
                  final n = sorted[i];
                  return GlassCard(
                    padding: const EdgeInsets.all(12),
                    borderColor: n.isPaymentReminder
                        ? (!n.resolved ? AppColors.gold.withValues(alpha: 0.65) : null)
                        : (n.read ? null : AppColors.primary.withValues(alpha: 0.45)),
                    onTap: () {
                      Navigator.pop(ctx);
                      if (n.isPaymentReminder) {
                        context.push(
                          n.partyId.isNotEmpty
                              ? '/outstanding/settle?partyId=${Uri.encodeComponent(n.partyId)}'
                              : '/outstanding',
                        );
                      } else {
                        ref.read(repoProvider).markNotificationRead(n.id);
                        if (n.orderId.isNotEmpty) context.push('/order/${n.orderId}');
                      }
                    },
                    child: Row(
                      children: [
                        IconBubble(
                          icon: n.isPaymentReminder ? Icons.notifications_active_rounded : Icons.local_shipping_rounded,
                          gradient: n.isPaymentReminder
                              ? (!n.resolved ? AppColors.goldGradient : AppColors.violetGradient)
                              : (n.read ? AppColors.violetGradient : AppColors.primaryGradient),
                          size: 34,
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                n.title.isNotEmpty
                                    ? n.title
                                    : (n.isPaymentReminder ? 'Collect payment · ${n.partyName}' : 'Delivery · ${n.billNo}'),
                                style: TextStyle(fontWeight: n.isActive ? FontWeight.w800 : FontWeight.w600, fontSize: 13.5),
                              ),
                              Text(n.message, style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
                              Text(
                                n.isPaymentReminder
                                    ? '${n.resolved ? 'Approved ✓' : 'Waiting approval'} · ${fmtDateTime(n.createdAt)}'
                                    : fmtDateTime(n.createdAt),
                                style: TextStyle(
                                  color: n.isPaymentReminder && !n.resolved ? const Color(0xFFB45309) : AppColors.textMuted,
                                  fontSize: 11,
                                  fontWeight: n.isPaymentReminder ? FontWeight.w700 : FontWeight.normal,
                                ),
                              ),
                            ],
                          ),
                        ),
                        if (n.isPaymentReminder)
                          Pill(
                            n.resolved ? 'Approved' : 'Collect',
                            color: n.resolved ? AppColors.primaryDeep : AppColors.danger,
                          )
                        else if (!n.read)
                          const Icon(Icons.circle, size: 8, color: AppColors.primary),
                      ],
                    ),
                  );
                },
              ),
            ),
        ],
      ),
    ),
  );
}
