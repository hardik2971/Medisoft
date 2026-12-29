import 'dart:convert';
import 'dart:typed_data';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';
import 'doctor_incentive_ledger.dart';
import 'settle_incentive_screen.dart';

final _doctorVisitsProvider = StreamProvider.autoDispose
    .family<List<Visit>, String>((ref, id) {
      final now = DateTime.now();
      return ref
          .watch(repoProvider)
          .visits(
            doctorId: id,
            from: DateTime(now.year - 1, now.month, now.day),
            to: now,
          );
    });

typedef _DocBizArgs = ({String partyKey, String? mrScopeId});

class _DocBizData {
  final List<SalesOrder> orders;
  final List<Payment> payments;
  final List<Map<String, dynamic>> histories;
  const _DocBizData({
    this.orders = const [],
    this.payments = const [],
    this.histories = const [],
  });
}

final _doctorBizProvider = FutureProvider.autoDispose
    .family<_DocBizData, _DocBizArgs>((ref, args) async {
      final ids = args.partyKey.split(',').where((e) => e.isNotEmpty).toList();
      if (ids.isEmpty) return const _DocBizData();

      final db = FirebaseFirestore.instance;
      final idSet = ids.toSet();
      final orders = <SalesOrder>[];
      final payments = <Payment>[];
      final histories = <Map<String, dynamic>>[];

      try {
        if (args.mrScopeId != null && args.mrScopeId!.isNotEmpty) {
          final snap = await db
              .collection('orders')
              .where('mrId', isEqualTo: args.mrScopeId)
              .get();
          for (final d in snap.docs) {
            final o = SalesOrder.fromDoc(d);
            if (idSet.contains(o.partyId)) orders.add(o);
          }
        } else {
          for (var i = 0; i < ids.length; i += 10) {
            final chunk = ids.sublist(i, (i + 10).clamp(0, ids.length));
            final snap = await db
                .collection('orders')
                .where('partyId', whereIn: chunk)
                .get();
            orders.addAll(snap.docs.map(SalesOrder.fromDoc));
          }
        }
      } catch (_) {}

      for (var i = 0; i < ids.length; i += 10) {
        final chunk = ids.sublist(i, (i + 10).clamp(0, ids.length));
        try {
          final pSnap = await db
              .collection('payments')
              .where('partyId', whereIn: chunk)
              .get();
          payments.addAll(pSnap.docs.map(Payment.fromDoc));
        } catch (_) {}
        try {
          final hSnap = await db
              .collection('partyProductHistory')
              .where('partyId', whereIn: chunk)
              .get();
          histories.addAll(hSnap.docs.map((d) => d.data()));
        } catch (_) {}
      }

      orders.sort((a, b) => b.createdAt.compareTo(a.createdAt));
      payments.sort((a, b) => b.date.compareTo(a.date));
      return _DocBizData(
        orders: orders,
        payments: payments,
        histories: histories,
      );
    });

bool _isDrSelfParty(Party p) {
  final n = p.name.toUpperCase().trim();
  return p.partyType.toLowerCase() == 'doctor' ||
      n.endsWith('- SELF') ||
      n.endsWith(' SELF');
}

class DoctorDetailScreen extends ConsumerStatefulWidget {
  const DoctorDetailScreen({super.key, required this.id});
  final String id;

  @override
  ConsumerState<DoctorDetailScreen> createState() => _DoctorDetailScreenState();
}

class _DoctorDetailScreenState extends ConsumerState<DoctorDetailScreen> {
  int _tab =
      0; // 0: Overview & Month Biz, 1: Product History, 2: 90d Inactive, 3: Ledger, 4: Visits, 5: Incentive
  String _ledgerFilter = 'all'; // 'all', 'dr', 'medical'
  String? _selectedFyCode;
  bool _showPrevFyHistory = false;
  bool _reverseBills = false;
  final Set<String> _expandedIncBills = {};

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final sc = ref.watch(saleControlsProvider).valueOrNull;
    final fys =
        ref.watch(financialYearsProvider).valueOrNull ??
        const <FinancialYear>[];
    final activeFy = ref.watch(activeFyProvider);
    final viewedFy =
        (_selectedFyCode == null
            ? activeFy
            : fys.where((f) => f.code == _selectedFyCode).firstOrNull) ??
        activeFy;
    final yeDrBalances =
        ref.watch(doctorYearEndBalancesProvider(widget.id)).valueOrNull ??
        const <YearEndDoctorBalance>[];
    final prevYeBal = activeFy.prevFyCode.isEmpty
        ? null
        : yeDrBalances
              .where((b) => b.fyCode == activeFy.prevFyCode)
              .firstOrNull;
    final doc = ref.watch(doctorProvider(widget.id));
    final visits = ref.watch(_doctorVisitsProvider(widget.id));
    final d = doc.valueOrNull;
    final allParties =
        ref.watch(partiesProvider).valueOrNull ?? const <Party>[];
    final canManageDoctor =
        d != null &&
        (sc ?? const SaleControls()).isDoctorAssigned(d, me, allParties);
    final linkedIds = <String>{
      if (d != null) ...d.relatedPartyIds,
      if (d != null && d.relatedPartyId.isNotEmpty) d.relatedPartyId,
    };
    final allLinkedParties = d == null
        ? const <Party>[]
        : allParties
              .where(
                (p) => linkedIds.contains(p.id) || p.relatedDoctorId == d.id,
              )
              .toList();
    final orderableParties = allLinkedParties
        .where(
          (p) =>
              p.canOrder && (sc?.isPartyAllowed(p, me, forOrder: true) ?? true),
        )
        .toList();

    final sortedPartyIds = allLinkedParties.map((p) => p.id).toList()..sort();
    final mrScope = (me != null && !me.canSeeAll) ? me.id : null;
    final bizAsync = sortedPartyIds.isEmpty
        ? const AsyncValue<_DocBizData>.data(_DocBizData())
        : ref.watch(
            _doctorBizProvider((
              partyKey: sortedPartyIds.join(','),
              mrScopeId: mrScope,
            )),
          );
    final biz = bizAsync.valueOrNull ?? const _DocBizData();

    final drParties = allLinkedParties.where(_isDrSelfParty).toList();
    final medParties = allLinkedParties
        .where((p) => !_isDrSelfParty(p))
        .toList();
    final drIdSet = drParties.map((p) => p.id).toSet();
    final partyById = {for (final p in allLinkedParties) p.id: p};

    bool canSeeOs(Party p) =>
        sc?.canSeePartyOutstanding(p, me) ??
        (mrScope == null || p.mrId.isEmpty || p.mrId == mrScope);
    final drOs = drParties
        .where(canSeeOs)
        .fold<double>(0, (s, p) => s + p.outstanding);
    final medOs = medParties
        .where(canSeeOs)
        .fold<double>(0, (s, p) => s + p.outstanding);
    final settlementsAsync = ref.watch(doctorSettlementsProvider(widget.id));
    final rulesAsync = ref.watch(doctorCommissionRulesProvider(widget.id));
    final overridesAsync = ref.watch(doctorRewardOverridesProvider(widget.id));
    final showAnyOs = allLinkedParties.any(canSeeOs);

    return PremiumPage(
      title: d == null
          ? 'Doctor'
          : (d.areaName.isNotEmpty ? '${d.name} (${d.areaName})' : d.name),
      subtitle: d == null
          ? null
          : [d.degree, d.speciality].where((e) => e.isNotEmpty).join(' · '),
      actions: [
        if (d != null && canManageDoctor)
          IconButton(
            icon: const Icon(Icons.edit_rounded),
            onPressed: () => context.push('/doctor/${widget.id}/edit'),
          ),
      ],
      slivers: [
        if (doc.isLoading)
          const SliverToBoxAdapter(child: ShimmerList(count: 3, height: 120)),
        if (d != null) ...[
          // ---------------- Compact Hero Card
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: GlassCard(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 10,
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Avatar(name: d.name, size: 38, heroTag: 'doc-${d.id}'),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            children: [
                              if (d.isCallDueToday)
                                const Pill(
                                  'Call today',
                                  color: AppColors.primaryDeep,
                                  icon: Icons.notifications_active_rounded,
                                ),
                              Pill(
                                '${d.visitCount} visits',
                                icon: Icons.how_to_reg_rounded,
                              ),
                              if (d.opdCount > 0)
                                Pill(
                                  'OPD ${d.opdCount}',
                                  color: AppColors.accent,
                                ),
                              if (d.rewardMode == 'biz')
                                const Pill(
                                  'Biz (Excl. GST)',
                                  color: AppColors.accent,
                                )
                              else if (d.commissionPct > 0)
                                Pill(
                                  '${d.commissionPct}% comm.',
                                  color: AppColors.gold,
                                ),
                            ],
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        if (phoneDialUri(d.mobile) != null) ...[
                          OutlinedButton.icon(
                            style: OutlinedButton.styleFrom(
                              minimumSize: const Size(0, 36),
                              padding: const EdgeInsets.symmetric(
                                horizontal: 12,
                                vertical: 6,
                              ),
                              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                              foregroundColor: AppColors.accent,
                              side: BorderSide(
                                color: AppColors.accent.withValues(alpha: 0.45),
                              ),
                              backgroundColor: AppColors.accentSoft,
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(10),
                              ),
                            ),
                            onPressed: () => _callDoctor(context, d.mobile),
                            icon: const Icon(Icons.call_rounded, size: 15),
                            label: const Text(
                              'Call',
                              style: TextStyle(
                                fontWeight: FontWeight.w800,
                                fontSize: 12.5,
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                        ],
                        Expanded(
                          child: OutlinedButton.icon(
                            style: OutlinedButton.styleFrom(
                              minimumSize: const Size(0, 36),
                              padding: const EdgeInsets.symmetric(
                                horizontal: 10,
                                vertical: 6,
                              ),
                              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                              foregroundColor: AppColors.primaryDeep,
                              side: BorderSide(
                                color: AppColors.primary.withValues(
                                  alpha: 0.45,
                                ),
                              ),
                              backgroundColor: AppColors.primarySoft,
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(10),
                              ),
                            ),
                            onPressed: () => context.push(
                              '/visit/new?doctorId=${widget.id}',
                            ),
                            icon: const Icon(Icons.add_task_rounded, size: 15),
                            label: const Text(
                              'Add visit',
                              style: TextStyle(
                                fontWeight: FontWeight.w700,
                                fontSize: 12.5,
                              ),
                            ),
                          ),
                        ),
                        if (orderableParties.isNotEmpty) ...[
                          const SizedBox(width: 8),
                          Expanded(
                            child: Material(
                              color: Colors.transparent,
                              borderRadius: BorderRadius.circular(10),
                              child: InkWell(
                                onTap: () => _pickAndPlaceOrder(
                                  context,
                                  orderableParties,
                                ),
                                borderRadius: BorderRadius.circular(10),
                                child: Ink(
                                  height: 36,
                                  decoration: BoxDecoration(
                                    gradient: AppColors.primaryGradient,
                                    borderRadius: BorderRadius.circular(10),
                                  ),
                                  child: const Row(
                                    mainAxisAlignment: MainAxisAlignment.center,
                                    children: [
                                      Icon(
                                        Icons.add_shopping_cart_rounded,
                                        size: 15,
                                        color: Colors.white,
                                      ),
                                      SizedBox(width: 6),
                                      Text(
                                        'Place order',
                                        style: TextStyle(
                                          fontWeight: FontWeight.w700,
                                          fontSize: 12.5,
                                          color: Colors.white,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 8),
                    SizedBox(
                      width: double.infinity,
                      child: OutlinedButton.icon(
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(0, 36),
                          padding: const EdgeInsets.symmetric(
                            horizontal: 12,
                            vertical: 6,
                          ),
                          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                          foregroundColor: const Color(0xFF15803D),
                          side: const BorderSide(color: Color(0xFF86EFAC)),
                          backgroundColor: const Color(0xFFECFDF5),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(10),
                          ),
                        ),
                        onPressed: () => _openProductReminderSheet(
                          context,
                          d,
                          biz,
                          me?.name ?? '',
                        ),
                        icon: const Icon(Icons.chat_rounded, size: 15),
                        label: const Text(
                          'WhatsApp Product Reminder',
                          style: TextStyle(
                            fontWeight: FontWeight.w800,
                            fontSize: 12.5,
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),

          // ---------------- Split Outstanding (Dr + Medical party)
          if (allLinkedParties.isNotEmpty)
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                child: GlassCard(
                  padding: const EdgeInsets.all(10),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          const Text(
                            'OUTSTANDING & PARTIES',
                            style: TextStyle(
                              fontSize: 10.5,
                              fontWeight: FontWeight.w800,
                              color: AppColors.textMuted,
                              letterSpacing: 0.8,
                            ),
                          ),
                          const Spacer(),
                          if (showAnyOs)
                            Text(
                              'Total: ${inr(drOs + medOs)}',
                              style: TextStyle(
                                fontWeight: FontWeight.w800,
                                fontSize: 12.5,
                                color: (drOs + medOs) > 0
                                    ? AppColors.danger
                                    : AppColors.primaryDeep,
                              ),
                            ),
                        ],
                      ),
                      if (showAnyOs) ...[
                        const SizedBox(height: 6),
                        Row(
                          children: [
                            Expanded(
                              child: _osMiniBox(
                                'Dr (SELF)',
                                drOs,
                                AppColors.violet,
                              ),
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: _osMiniBox(
                                'Medical Party',
                                medOs,
                                AppColors.accent,
                              ),
                            ),
                          ],
                        ),
                      ],
                      const SizedBox(height: 6),
                      for (final (i, party) in allLinkedParties.indexed)
                        InkWell(
                          onTap: () => context.push('/party/${party.id}'),
                          borderRadius: BorderRadius.circular(8),
                          child: Padding(
                            padding: EdgeInsets.only(
                              top: i == 0 ? 2 : 4,
                              bottom: 2,
                            ),
                            child: Row(
                              children: [
                                Pill(
                                  _isDrSelfParty(party) ? 'Dr' : 'Medical',
                                  color: _isDrSelfParty(party)
                                      ? AppColors.violet
                                      : AppColors.accent,
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Text(
                                    party.name,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w700,
                                      fontSize: 12.5,
                                    ),
                                  ),
                                ),
                                if (canSeeOs(party)) ...[
                                  const SizedBox(width: 6),
                                  Text(
                                    inr(party.outstanding),
                                    style: TextStyle(
                                      fontWeight: FontWeight.w800,
                                      fontSize: 12.5,
                                      color: party.outstanding > 0
                                          ? AppColors.danger
                                          : AppColors.primaryDeep,
                                    ),
                                  ),
                                ],
                                const SizedBox(width: 2),
                                const Icon(
                                  Icons.chevron_right_rounded,
                                  size: 16,
                                  color: AppColors.textMuted,
                                ),
                              ],
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            ),

          // ---------------- Section Switcher
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
              child: SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: SegmentedButton<int>(
                  segments: const [
                    ButtonSegment(value: 0, label: Text('Month Biz')),
                    ButtonSegment(value: 5, label: Text('Incentive')),
                    ButtonSegment(value: 1, label: Text('Prod History')),
                    ButtonSegment(value: 2, label: Text('90d Inactive')),
                    ButtonSegment(value: 3, label: Text('Ledger')),
                    ButtonSegment(value: 4, label: Text('Visits')),
                  ],
                  selected: {_tab},
                  onSelectionChanged: (s) => setState(() => _tab = s.first),
                ),
              ),
            ),
          ),

          if (fys.length > 1 && (_tab == 0 || _tab == 3 || _tab == 5))
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 6),
                child: SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(
                    children: [
                      for (final f in fys) ...[
                        ChoiceChip(
                          label: Text('${f.label}${f.isClosed ? ' 🔒' : ''}'),
                          selected: viewedFy.code == f.code,
                          onSelected: (_) => setState(() {
                            _selectedFyCode = f.code;
                            _showPrevFyHistory = f.isClosed;
                          }),
                        ),
                        const SizedBox(width: 6),
                      ],
                    ],
                  ),
                ),
              ),
            ),

          if (_tab == 0)
            ..._buildOverviewAndMonthBiz(
              context,
              d,
              biz,
              viewedFy,
              fys.length > 1,
              bizAsync.isLoading,
            ),
          if (_tab == 5)
            ..._buildIncentiveTab(
              context,
              d,
              me,
              canManageDoctor,
              biz,
              rulesAsync.valueOrNull ?? const {},
              settlementsAsync.valueOrNull ?? const [],
              overridesAsync.valueOrNull ?? const [],
              activeFy,
              viewedFy,
              prevYeBal,
              bizAsync.isLoading ||
                  settlementsAsync.isLoading ||
                  rulesAsync.isLoading ||
                  overridesAsync.isLoading,
            ),
          if (_tab == 1)
            ..._buildProductHistory(
              context,
              biz,
              partyById,
              orderableParties,
              bizAsync.isLoading,
            ),
          if (_tab == 2)
            ..._build90DayInactive(
              context,
              biz,
              orderableParties,
              bizAsync.isLoading,
            ),
          if (_tab == 3)
            ..._buildPartyLedger(
              context,
              biz,
              drIdSet,
              allLinkedParties,
              viewedFy,
              fys.length > 1,
              bizAsync.isLoading,
            ),
          if (_tab == 4) ...[
            SliverToBoxAdapter(
              child: SectionHeader(
                'Visit history',
                action: 'See all',
                onAction: () => context.push('/visits?doctorId=${widget.id}'),
              ),
            ),
            AsyncSliver(
              value: visits,
              builder: (list) => list.isEmpty
                  ? const SliverToBoxAdapter(
                      child: EmptyState(
                        icon: Icons.event_busy_rounded,
                        title: 'No visits recorded',
                      ),
                    )
                  : SliverList.builder(
                      itemCount: list.length.clamp(0, 20),
                      itemBuilder: (_, i) => Padding(
                        padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                        child: VisitTimelineTile(
                          visit: list[i],
                          first: i == 0,
                        ).stagger(i),
                      ),
                    ),
            ),
          ],
        ],
      ],
    );
  }

  Widget _osMiniBox(String label, double amt, Color color) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
    decoration: BoxDecoration(
      color: color.withValues(alpha: 0.06),
      borderRadius: BorderRadius.circular(10),
      border: Border.all(color: color.withValues(alpha: 0.2)),
    ),
    child: Row(
      children: [
        Flexible(
          child: Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w700,
              color: color,
            ),
          ),
        ),
        const Spacer(),
        Text(
          inr(amt),
          style: TextStyle(
            fontWeight: FontWeight.w800,
            fontSize: 13.5,
            color: amt > 0 ? AppColors.danger : AppColors.primaryDeep,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ],
    ),
  );

  Future<void> _pickAndPlaceOrder(
    BuildContext context,
    List<Party> parties, {
    String? productId,
  }) async {
    final prodQuery = (productId != null && productId.isNotEmpty)
        ? '&productId=$productId'
        : '';
    if (parties.length == 1) {
      context.push('/order/new?partyId=${parties.first.id}$prodQuery');
      return;
    }
    final picked = await showPickerSheet<Party>(
      context,
      title: 'Place order for',
      items: parties,
      label: (p) => p.name,
      subtitle: (p) =>
          '${_isDrSelfParty(p) ? 'Dr SELF' : 'Medical party'} · ${p.areaName} · O/S ${inr(p.outstanding)}',
    );
    if (picked != null && context.mounted) {
      context.push('/order/new?partyId=${picked.id}$prodQuery');
    }
  }

  List<Widget> _buildOverviewAndMonthBiz(
    BuildContext context,
    Doctor d,
    _DocBizData biz,
    FinancialYear viewedFy,
    bool multiFy,
    bool loading,
  ) {
    final byMonth = <String, ({int count, double total})>{};
    for (final o in biz.orders) {
      if (o.status == OrderStatus.cancelled || o.isReturn) continue;
      final dt = o.billedAt ?? o.createdAt;
      if (multiFy &&
          (dt.isBefore(viewedFy.startDate) || dt.isAfter(viewedFy.endDate)))
        continue;
      final mk = '${dt.year}-${dt.month.toString().padLeft(2, '0')}';
      final cur = byMonth[mk] ?? (count: 0, total: 0.0);
      byMonth[mk] = (count: cur.count + 1, total: cur.total + o.roundedTotal);
    }
    final months = byMonth.keys.toList()..sort((a, b) => b.compareTo(a));
    final visibleMonths = months.take(12).toList();
    final totalBiz = visibleMonths.fold<double>(
      0,
      (s, mk) => s + byMonth[mk]!.total,
    );

    return [
      SliverToBoxAdapter(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: GlassCard(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Icon(
                      Icons.bar_chart_rounded,
                      size: 17,
                      color: AppColors.primaryDeep,
                    ),
                    const SizedBox(width: 6),
                    const Text(
                      'MONTH-WISE BIZ',
                      style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w800,
                        color: AppColors.primaryDeep,
                        letterSpacing: 0.8,
                      ),
                    ),
                    const Spacer(),
                    if (months.isNotEmpty)
                      Pill(inrCompact(totalBiz), color: AppColors.primaryDeep),
                  ],
                ),
                const SizedBox(height: 12),
                if (loading)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 16),
                    child: Center(
                      child: CircularProgressIndicator(strokeWidth: 2),
                    ),
                  )
                else if (months.isEmpty)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 8),
                    child: Text(
                      'No billed orders yet across linked parties.',
                      style: TextStyle(
                        color: AppColors.textMuted,
                        fontSize: 13.5,
                      ),
                    ),
                  )
                else
                  ClipRRect(
                    borderRadius: BorderRadius.circular(14),
                    child: Container(
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: AppColors.line),
                      ),
                      child: Table(
                        columnWidths: const {
                          0: FlexColumnWidth(3),
                          1: FlexColumnWidth(2),
                        },
                        border: TableBorder.symmetric(
                          inside: BorderSide(
                            color: AppColors.line.withValues(alpha: 0.7),
                            width: 0.8,
                          ),
                        ),
                        defaultVerticalAlignment:
                            TableCellVerticalAlignment.middle,
                        children: [
                          TableRow(
                            decoration: const BoxDecoration(
                              color: AppColors.primarySoft,
                            ),
                            children: const [
                              Padding(
                                padding: EdgeInsets.symmetric(
                                  horizontal: 14,
                                  vertical: 10,
                                ),
                                child: Text(
                                  'Month',
                                  style: TextStyle(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w800,
                                    color: AppColors.primaryDeep,
                                  ),
                                ),
                              ),
                              Padding(
                                padding: EdgeInsets.symmetric(
                                  horizontal: 14,
                                  vertical: 10,
                                ),
                                child: Text(
                                  'Business',
                                  textAlign: TextAlign.right,
                                  style: TextStyle(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w800,
                                    color: AppColors.primaryDeep,
                                  ),
                                ),
                              ),
                            ],
                          ),
                          for (final (idx, mk) in visibleMonths.indexed)
                            TableRow(
                              decoration: BoxDecoration(
                                color: idx.isEven
                                    ? Colors.white
                                    : const Color(0xFFF8FAFC),
                              ),
                              children: [
                                Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 14,
                                    vertical: 11,
                                  ),
                                  child: Text(
                                    fmtMonth(DateTime.parse('$mk-01')),
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w700,
                                      fontSize: 14.5,
                                      color: AppColors.text,
                                    ),
                                  ),
                                ),
                                Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 14,
                                    vertical: 11,
                                  ),
                                  child: Text(
                                    inrCompact(byMonth[mk]!.total),
                                    textAlign: TextAlign.right,
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w800,
                                      fontSize: 15,
                                      color: AppColors.text,
                                      fontFeatures: [
                                        FontFeature.tabularFigures(),
                                      ],
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          if (visibleMonths.length > 1)
                            TableRow(
                              decoration: BoxDecoration(
                                color: AppColors.primarySoft.withValues(
                                  alpha: 0.65,
                                ),
                              ),
                              children: [
                                const Padding(
                                  padding: EdgeInsets.symmetric(
                                    horizontal: 14,
                                    vertical: 11,
                                  ),
                                  child: Text(
                                    'Total',
                                    style: TextStyle(
                                      fontWeight: FontWeight.w800,
                                      fontSize: 14.5,
                                      color: AppColors.primaryDeep,
                                    ),
                                  ),
                                ),
                                Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 14,
                                    vertical: 11,
                                  ),
                                  child: Text(
                                    inrCompact(totalBiz),
                                    textAlign: TextAlign.right,
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w900,
                                      fontSize: 15.5,
                                      color: AppColors.primaryDeep,
                                      fontFeatures: [
                                        FontFeature.tabularFigures(),
                                      ],
                                    ),
                                  ),
                                ),
                              ],
                            ),
                        ],
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
      SliverToBoxAdapter(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
          child: GlassCard(
            child: Column(
              children: [
                _info(
                  Icons.phone_iphone_rounded,
                  'Mobile',
                  d.mobile,
                  onTap: phoneDialUri(d.mobile) == null
                      ? null
                      : () => _callDoctor(context, d.mobile),
                  actionLabel: 'Call',
                ),
                _info(Icons.alternate_email_rounded, 'Email', d.email),
                _info(Icons.location_on_outlined, 'Address', d.address),
                _info(Icons.pin_drop_outlined, 'Location', d.location),
                _info(
                  Icons.cake_outlined,
                  'Birthdate',
                  d.birthDate == null ? '' : fmtDate(d.birthDate),
                ),
                _info(
                  Icons.favorite_outline_rounded,
                  'Anniversary',
                  d.anniversaryDate == null ? '' : fmtDate(d.anniversaryDate),
                ),
                _info(
                  Icons.event_repeat_rounded,
                  'Call schedule',
                  d.callScheduleSummary,
                ),
                _info(Icons.schedule_rounded, 'Call note', d.callNote),
                _info(
                  Icons.schedule_rounded,
                  'Last visit',
                  d.lastVisitAt == null ? 'Never' : fmtDateTime(d.lastVisitAt),
                ),
              ],
            ),
          ),
        ),
      ),
      if (d.certificatePhoto.isNotEmpty || d.letterheadPhoto.isNotEmpty) ...[
        const SliverToBoxAdapter(child: SectionHeader('Documents')),
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Row(
              children: [
                if (d.certificatePhoto.isNotEmpty)
                  Expanded(
                    child: _docPhotoCard(
                      context,
                      'Certificate',
                      d.certificatePhoto,
                    ),
                  ),
                if (d.certificatePhoto.isNotEmpty &&
                    d.letterheadPhoto.isNotEmpty)
                  const SizedBox(width: 12),
                if (d.letterheadPhoto.isNotEmpty)
                  Expanded(
                    child: _docPhotoCard(
                      context,
                      'Letterhead',
                      d.letterheadPhoto,
                    ),
                  ),
              ],
            ),
          ),
        ),
      ],
    ];
  }

  List<_ProdHistGroup> _extractProductGroups(
    _DocBizData biz,
    Map<String, Party> partyById,
  ) {
    final map = <String, _ProdHistGroup>{};
    final seenEntry = <String>{};

    void addEntry(
      String pid,
      String pName,
      DateTime dt,
      int qty,
      int free,
      double rate,
      String partyName,
    ) {
      if (pid.isEmpty) return;
      final dedupeKey =
          '${pid}_${dt.year}-${dt.month}-${dt.day}_${qty}_${free}_${rate.toStringAsFixed(2)}_$partyName';
      if (!seenEntry.add(dedupeKey)) return;
      final g = map.putIfAbsent(
        pid,
        () => _ProdHistGroup(productId: pid, productName: pName),
      );
      g.entries.add((
        date: dt,
        qty: qty,
        free: free,
        rate: rate,
        partyName: partyName,
      ));
    }

    for (final o in biz.orders) {
      if (o.status == OrderStatus.cancelled || o.isReturn) continue;
      final dt = o.billedAt ?? o.createdAt;
      for (final it in o.items) {
        addEntry(
          it.productId,
          it.productName,
          dt,
          it.qty,
          it.free,
          it.rate,
          o.partyName,
        );
      }
    }

    for (final h in biz.histories) {
      final pid = '${h['productId'] ?? ''}';
      final pName = '${h['productName'] ?? pid}';
      final partyName = partyById['${h['partyId'] ?? ''}']?.name ?? '';
      for (final raw in (h['entries'] as List? ?? const [])) {
        if (raw is! Map) continue;
        final dt = (raw['date'] as Timestamp?)?.toDate() ?? DateTime.now();
        addEntry(
          pid,
          pName,
          dt,
          (raw['qty'] as num?)?.toInt() ?? 0,
          (raw['free'] as num?)?.toInt() ?? 0,
          (raw['rate'] as num?)?.toDouble() ?? 0,
          partyName,
        );
      }
    }

    final list = map.values.toList();
    for (final g in list) {
      g.entries.sort((a, b) => b.date.compareTo(a.date));
    }
    list.sort(
      (a, b) =>
          a.productName.toLowerCase().compareTo(b.productName.toLowerCase()),
    );
    return list;
  }

  List<Widget> _buildProductHistory(
    BuildContext context,
    _DocBizData biz,
    Map<String, Party> partyById,
    List<Party> orderableParties,
    bool loading,
  ) {
    if (loading)
      return const [SliverToBoxAdapter(child: ShimmerList(count: 3))];
    final groups = _extractProductGroups(biz, partyById);
    if (groups.isEmpty) {
      return const [
        SliverToBoxAdapter(
          child: EmptyState(
            icon: Icons.inventory_2_outlined,
            title: 'No product sale history',
          ),
        ),
      ];
    }
    return [
      SliverList.builder(
        itemCount: groups.length,
        itemBuilder: (_, i) {
          final g = groups[i];
          final rows = g.entries.take(5).toList();
          return Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
            child: GlassCard(
              padding: const EdgeInsets.all(14),
              onTap: orderableParties.isEmpty
                  ? null
                  : () => _pickAndPlaceOrder(
                      context,
                      orderableParties,
                      productId: g.productId,
                    ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 7,
                    ),
                    decoration: BoxDecoration(
                      color: AppColors.primarySoft,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(
                        color: AppColors.primary.withValues(alpha: 0.25),
                      ),
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            g.productName,
                            style: const TextStyle(
                              fontWeight: FontWeight.w800,
                              fontSize: 14,
                              color: AppColors.primaryDeep,
                            ),
                          ),
                        ),
                        if (orderableParties.isNotEmpty)
                          const Icon(
                            Icons.replay_rounded,
                            size: 18,
                            color: AppColors.primaryDeep,
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 10),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(12),
                    child: Container(
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: AppColors.line),
                      ),
                      child: Table(
                        columnWidths: const {
                          0: FlexColumnWidth(2.6),
                          1: FlexColumnWidth(1.3),
                          2: FlexColumnWidth(1.7),
                        },
                        border: TableBorder.symmetric(
                          inside: BorderSide(
                            color: AppColors.line.withValues(alpha: 0.7),
                            width: 0.8,
                          ),
                        ),
                        defaultVerticalAlignment:
                            TableCellVerticalAlignment.middle,
                        children: [
                          const TableRow(
                            decoration: BoxDecoration(color: Color(0xFFF1F5F9)),
                            children: [
                              Padding(
                                padding: EdgeInsets.symmetric(
                                  horizontal: 10,
                                  vertical: 8,
                                ),
                                child: Text(
                                  'Date',
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w800,
                                    color: AppColors.textSecondary,
                                  ),
                                ),
                              ),
                              Padding(
                                padding: EdgeInsets.symmetric(
                                  horizontal: 10,
                                  vertical: 8,
                                ),
                                child: Text(
                                  'Qty',
                                  textAlign: TextAlign.center,
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w800,
                                    color: AppColors.textSecondary,
                                  ),
                                ),
                              ),
                              Padding(
                                padding: EdgeInsets.symmetric(
                                  horizontal: 10,
                                  vertical: 8,
                                ),
                                child: Text(
                                  'Rate',
                                  textAlign: TextAlign.right,
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w800,
                                    color: AppColors.textSecondary,
                                  ),
                                ),
                              ),
                            ],
                          ),
                          for (final (idx, e) in rows.indexed)
                            TableRow(
                              decoration: BoxDecoration(
                                color: idx.isEven
                                    ? Colors.white
                                    : const Color(0xFFF8FAFC),
                              ),
                              children: [
                                Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 10,
                                    vertical: 8,
                                  ),
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        fmtDateShort(e.date),
                                        style: const TextStyle(
                                          fontSize: 12.5,
                                          fontWeight: FontWeight.w700,
                                          fontFeatures: [
                                            FontFeature.tabularFigures(),
                                          ],
                                        ),
                                      ),
                                      if (e.partyName.isNotEmpty)
                                        Text(
                                          e.partyName,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(
                                            fontSize: 10.5,
                                            color: AppColors.textMuted,
                                          ),
                                        ),
                                    ],
                                  ),
                                ),
                                Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 10,
                                    vertical: 8,
                                  ),
                                  child: Text(
                                    '${e.qty}${e.free > 0 ? '+${e.free}' : ''}',
                                    textAlign: TextAlign.center,
                                    style: const TextStyle(
                                      fontSize: 12.5,
                                      fontWeight: FontWeight.w700,
                                      fontFeatures: [
                                        FontFeature.tabularFigures(),
                                      ],
                                    ),
                                  ),
                                ),
                                Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 10,
                                    vertical: 8,
                                  ),
                                  child: Text(
                                    inr(e.rate),
                                    textAlign: TextAlign.right,
                                    style: TextStyle(
                                      fontSize: 12.5,
                                      fontWeight: FontWeight.w800,
                                      color: idx == 0
                                          ? AppColors.primaryDeep
                                          : AppColors.text,
                                      fontFeatures: const [
                                        FontFeature.tabularFigures(),
                                      ],
                                    ),
                                  ),
                                ),
                              ],
                            ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ).stagger(i),
          );
        },
      ),
    ];
  }

  List<Widget> _build90DayInactive(
    BuildContext context,
    _DocBizData biz,
    List<Party> orderableParties,
    bool loading,
  ) {
    if (loading)
      return const [SliverToBoxAdapter(child: ShimmerList(count: 3))];
    final groups = _extractProductGroups(biz, const {});
    final cutoff = DateTime.now().subtract(const Duration(days: 90));
    final inactive = groups
        .where(
          (g) => g.entries.isNotEmpty && g.entries.first.date.isBefore(cutoff),
        )
        .toList();
    if (inactive.isEmpty) {
      return const [
        SliverToBoxAdapter(
          child: EmptyState(
            icon: Icons.check_circle_outline_rounded,
            title: 'No products inactive > 90 days',
            message:
                'All previously ordered products were ordered within the last 90 days.',
          ),
        ),
      ];
    }
    return [
      SliverList.builder(
        itemCount: inactive.length,
        itemBuilder: (_, i) {
          final g = inactive[i];
          final last = g.entries.first;
          final daysAgo = DateTime.now().difference(last.date).inDays;
          return Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
            child: GlassCard(
              padding: const EdgeInsets.all(12),
              onTap: orderableParties.isNotEmpty
                  ? () => context.push(
                      '/order/new?partyId=${orderableParties.first.id}&productId=${g.productId}',
                    )
                  : null,
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          g.productName,
                          style: const TextStyle(
                            fontWeight: FontWeight.w700,
                            fontSize: 14,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          'Last ${fmtDateShort(last.date)} · ${last.qty}${last.free > 0 ? '+${last.free}' : ''} @ ${inr(last.rate)}',
                          style: const TextStyle(
                            color: AppColors.textMuted,
                            fontSize: 12,
                          ),
                        ),
                      ],
                    ),
                  ),
                  Pill(
                    '${daysAgo}d ago',
                    color: AppColors.danger,
                    icon: Icons.schedule_rounded,
                  ),
                ],
              ),
            ),
          );
        },
      ),
    ];
  }

  List<Widget> _buildPartyLedger(
    BuildContext context,
    _DocBizData biz,
    Set<String> drIdSet,
    List<Party> allLinked,
    FinancialYear viewedFy,
    bool multiFy,
    bool loading,
  ) {
    if (loading)
      return const [SliverToBoxAdapter(child: ShimmerList(count: 3))];

    double openingBf = 0.0;
    final entries =
        <
          ({
            DateTime date,
            String title,
            String partyName,
            String partyId,
            bool isDr,
            double debit,
            double credit,
            String status,
          })
        >[];
    for (final o in biz.orders) {
      if (o.status == OrderStatus.cancelled || !o.status.isSold) continue;
      final dt = o.billedAt ?? o.createdAt;
      final isDr = drIdSet.contains(o.partyId);
      final matchesFilter =
          _ledgerFilter == 'all' || (_ledgerFilter == 'dr' ? isDr : !isDr);
      if (multiFy && dt.isBefore(viewedFy.startDate)) {
        if (matchesFilter)
          openingBf += o.isReturn ? -o.roundedTotal.abs() : o.roundedTotal;
        continue;
      }
      if (multiFy && dt.isAfter(viewedFy.endDate)) continue;
      entries.add((
        date: dt,
        title: 'Bill ${o.invoiceNo}',
        partyName: o.partyName,
        partyId: o.partyId,
        isDr: isDr,
        debit: o.isReturn ? 0 : o.roundedTotal,
        credit: o.isReturn ? o.roundedTotal.abs() : 0,
        status: o.status.label,
      ));
    }
    for (final p in biz.payments) {
      if (p.isRejected) continue;
      final isDr = drIdSet.contains(p.partyId);
      final matchesFilter =
          _ledgerFilter == 'all' || (_ledgerFilter == 'dr' ? isDr : !isDr);
      if (multiFy && p.date.isBefore(viewedFy.startDate)) {
        if (matchesFilter && !p.isPending) openingBf -= p.amount;
        continue;
      }
      if (multiFy && p.date.isAfter(viewedFy.endDate)) continue;
      entries.add((
        date: p.date,
        title: 'Receipt (${p.mode})',
        partyName: p.partyName,
        partyId: p.partyId,
        isDr: isDr,
        debit: 0,
        credit: p.amount,
        status: p.isPending ? 'Pending' : 'Approved',
      ));
    }
    entries.sort((a, b) => b.date.compareTo(a.date));

    final filtered = entries.where((e) {
      if (_ledgerFilter == 'dr') return e.isDr;
      if (_ledgerFilter == 'medical') return !e.isDr;
      return true;
    }).toList();

    return [
      SliverToBoxAdapter(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
          child: Wrap(
            spacing: 8,
            children: [
              ChoiceChip(
                label: const Text('Both Dr & Medical'),
                selected: _ledgerFilter == 'all',
                onSelected: (_) => setState(() => _ledgerFilter = 'all'),
              ),
              ChoiceChip(
                label: const Text('Dr only'),
                selected: _ledgerFilter == 'dr',
                onSelected: (_) => setState(() => _ledgerFilter = 'dr'),
              ),
              ChoiceChip(
                label: const Text('Medical only'),
                selected: _ledgerFilter == 'medical',
                onSelected: (_) => setState(() => _ledgerFilter = 'medical'),
              ),
            ],
          ),
        ),
      ),
      if (multiFy && openingBf.abs() > 0.01)
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
            child: GlassCard(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              borderColor: AppColors.warning.withValues(alpha: 0.4),
              child: Row(
                children: [
                  Pill('OPENING B/F', color: AppColors.warning),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      'Opening Balance (${fmtDateShort(viewedFy.startDate)})',
                      style: const TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 13,
                      ),
                    ),
                  ),
                  Text(
                    inr(openingBf),
                    style: TextStyle(
                      fontWeight: FontWeight.w900,
                      fontSize: 13.5,
                      color: openingBf > 0
                          ? AppColors.danger
                          : AppColors.primaryDeep,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      if (filtered.isEmpty && openingBf.abs() <= 0.01)
        const SliverToBoxAdapter(
          child: EmptyState(
            icon: Icons.account_balance_outlined,
            title: 'No ledger entries',
          ),
        )
      else
        SliverList.builder(
          itemCount: filtered.length.clamp(0, 60),
          itemBuilder: (_, i) {
            final e = filtered[i];
            final isDebit = e.debit > 0;
            return Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
              child: GlassCard(
                padding: const EdgeInsets.all(12),
                onTap: () => context.push('/party/${e.partyId}'),
                child: Row(
                  children: [
                    Pill(
                      e.isDr ? 'Dr' : 'Medical',
                      color: e.isDr ? AppColors.violet : AppColors.accent,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            e.title,
                            style: const TextStyle(
                              fontWeight: FontWeight.w700,
                              fontSize: 13.5,
                            ),
                          ),
                          Text(
                            '${fmtDateShort(e.date)} · ${e.partyName}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              color: AppColors.textMuted,
                              fontSize: 11.5,
                            ),
                          ),
                        ],
                      ),
                    ),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        Text(
                          isDebit ? '+ ${inr(e.debit)}' : '− ${inr(e.credit)}',
                          style: TextStyle(
                            fontWeight: FontWeight.w800,
                            fontSize: 13,
                            color: isDebit
                                ? AppColors.danger
                                : AppColors.primaryDeep,
                          ),
                        ),
                        Text(
                          e.status,
                          style: const TextStyle(
                            fontSize: 10.5,
                            color: AppColors.textMuted,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            );
          },
        ),
    ];
  }

  Future<void> _callDoctor(BuildContext context, String mobile) async {
    final uri = phoneDialUri(mobile);
    if (uri == null) return;
    try {
      final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
      if (!ok && context.mounted)
        toast(context, 'Could not open dialer for $mobile', error: true);
    } catch (_) {
      if (context.mounted)
        toast(context, 'Could not open dialer for $mobile', error: true);
    }
  }

  Widget _info(
    IconData icon,
    String label,
    String value, {
    VoidCallback? onTap,
    String? actionLabel,
  }) => value.isEmpty
      ? const SizedBox.shrink()
      : InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(8),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 7),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                Icon(
                  icon,
                  size: 18,
                  color: onTap != null ? AppColors.accent : AppColors.textMuted,
                ),
                const SizedBox(width: 12),
                SizedBox(
                  width: 92,
                  child: Text(
                    label,
                    style: const TextStyle(color: AppColors.textMuted),
                  ),
                ),
                Expanded(
                  child: Text(
                    value,
                    style: TextStyle(
                      fontWeight: FontWeight.w600,
                      color: onTap != null ? AppColors.accent : AppColors.text,
                    ),
                  ),
                ),
                if (onTap != null && actionLabel != null)
                  Pill(
                    actionLabel,
                    color: AppColors.accent,
                    icon: Icons.call_rounded,
                  ),
              ],
            ),
          ),
        );

  Uint8List? _decodePhoto(String v) {
    final i = v.indexOf('base64,');
    if (i < 0) return null;
    try {
      return base64Decode(v.substring(i + 7));
    } catch (_) {
      return null;
    }
  }

  Widget _docPhotoCard(BuildContext context, String label, String src) {
    final bytes = _decodePhoto(src);
    final Widget imgWidget = bytes != null
        ? Image.memory(bytes, fit: BoxFit.cover)
        : Image.network(src, fit: BoxFit.cover);
    return GlassCard(
      padding: const EdgeInsets.all(10),
      onTap: () => showDialog<void>(
        context: context,
        builder: (ctx) => Dialog(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 8, 4),
                child: Row(
                  children: [
                    Text(
                      label,
                      style: const TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 16,
                      ),
                    ),
                    const Spacer(),
                    IconButton(
                      onPressed: () => Navigator.pop(ctx),
                      icon: const Icon(Icons.close_rounded),
                    ),
                  ],
                ),
              ),
              ConstrainedBox(
                constraints: const BoxConstraints(maxHeight: 520),
                child: InteractiveViewer(
                  child: bytes != null
                      ? Image.memory(bytes, fit: BoxFit.contain)
                      : Image.network(src, fit: BoxFit.contain),
                ),
              ),
              const SizedBox(height: 12),
            ],
          ),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5),
          ),
          const SizedBox(height: 8),
          ClipRRect(
            borderRadius: BorderRadius.circular(10),
            child: SizedBox(
              height: 110,
              width: double.infinity,
              child: imgWidget,
            ),
          ),
        ],
      ),
    );
  }

  List<Widget> _buildIncentiveTab(
    BuildContext context,
    Doctor d,
    AppUser? me,
    bool canManageDoctor,
    _DocBizData biz,
    Map<String, double> rules,
    List<DoctorSettlement> settlements,
    List<Map<String, dynamic>> qtyOverrides,
    FinancialYear activeFy,
    FinancialYear viewedFy,
    YearEndDoctorBalance? prevYeBal,
    bool loading,
  ) {
    final isClosedFyView = viewedFy.isClosed;
    final summary = computeDoctorBillIncentives(
      doctor: d,
      orders: biz.orders,
      rules: rules,
      settlements: settlements,
      qtyOverrides: qtyOverrides,
      activeFyStartDate: activeFy.prevFyCode.isNotEmpty && !isClosedFyView
          ? activeFy.startDate
          : null,
      maxFyEndDate: isClosedFyView ? viewedFy.endDate : null,
    );
    final creditLeft =
        ((summary.remainingAdvance + summary.unallocatedSettlement) * 100)
            .round() /
        100;
    final hasPrevBal =
        !isClosedFyView &&
        (summary.prevFyPayable > 0.01 ||
            (prevYeBal?.closingPayable ?? 0) > 0.01);
    final prevAdvBf = !isClosedFyView
        ? (prevYeBal?.closingAdvanceBalance ?? 0)
        : 0.0;
    final visibleSettlements = settlements.where((s) {
      if (isClosedFyView)
        return !s.date.isBefore(viewedFy.startDate) &&
            !s.date.isAfter(viewedFy.endDate);
      if (activeFy.prevFyCode.isEmpty) return true;
      return _showPrevFyHistory
          ? s.date.isBefore(activeFy.startDate)
          : !s.date.isBefore(activeFy.startDate);
    }).toList();
    final hasPrevSettlements =
        !isClosedFyView &&
        activeFy.prevFyCode.isNotEmpty &&
        settlements.any((s) => s.date.isBefore(activeFy.startDate));

    double r2(double v) => (v * 100).roundToDouble() / 100;
    const monthsShort = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    String fmtMk(String mk) {
      final p = mk.split('-');
      if (p.length != 2) return mk;
      final mo = int.tryParse(p[1]) ?? 1;
      return '${monthsShort[(mo - 1).clamp(0, 11)]}-${p[0].substring(p[0].length - 2)}';
    }

    final mEarnedMap = <String, ({int bills, double earned})>{};
    for (final b in summary.bills) {
      final mk = '${b.date.year}-${b.date.month.toString().padLeft(2, '0')}';
      final prev = mEarnedMap[mk] ?? (bills: 0, earned: 0.0);
      mEarnedMap[mk] = (
        bills: prev.bills + (b.isReturn ? 0 : 1),
        earned: r2(prev.earned + b.earned),
      );
    }
    final explicitMonthPaid = <String, double>{};
    var generalPayPool = r2(prevAdvBf);
    for (final s in visibleSettlements) {
      if (s.amount <= 0) continue;
      if (s.settledMonth.isNotEmpty) {
        explicitMonthPaid[s.settledMonth] = r2(
          (explicitMonthPaid[s.settledMonth] ?? 0) + s.amount,
        );
        mEarnedMap.putIfAbsent(s.settledMonth, () => (bills: 0, earned: 0.0));
      } else {
        generalPayPool = r2(generalPayPool + s.amount);
      }
    }
    final sortedKeys = mEarnedMap.keys.toList()..sort();
    final monthRowsChron = <MonthRewardSummary>[];
    for (final mk in sortedKeys) {
      final entry = mEarnedMap[mk]!;
      final direct = explicitMonthPaid[mk] ?? 0.0;
      var rem = r2(entry.earned - direct);
      var fifo = 0.0;
      if (rem > 0.01 && generalPayPool > 0.01) {
        fifo = rem < generalPayPool ? rem : generalPayPool;
        generalPayPool = r2(generalPayPool - fifo);
        rem = r2(rem - fifo);
      }
      monthRowsChron.add((
        monthKey: mk,
        label: fmtMk(mk),
        bills: entry.bills,
        earned: entry.earned,
        paid: r2(direct + fifo),
        pending: rem,
      ));
    }
    final monthRows = monthRowsChron.reversed.toList();

    return [
      SliverToBoxAdapter(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
          child: GlassCard(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
            child: LayoutBuilder(
              builder: (context, constraints) {
                final wide = constraints.maxWidth >= 540;
                final advBtn = OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(
                    minimumSize: Size(0, wide ? 34 : 36),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 11,
                      vertical: 7,
                    ),
                    foregroundColor: AppColors.violet,
                    side: BorderSide(
                      color: AppColors.violet.withValues(alpha: 0.45),
                    ),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(10),
                    ),
                  ),
                  onPressed: (isClosedFyView || !canManageDoctor)
                      ? null
                      : () => _openAdvanceSheet(context, d),
                  icon: const Icon(Icons.payments_outlined, size: 15),
                  label: const Text(
                    'Give Advance',
                    style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800),
                  ),
                );
                final settleBtn = FilledButton.icon(
                  style: FilledButton.styleFrom(
                    minimumSize: Size(0, wide ? 34 : 36),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 13,
                      vertical: 7,
                    ),
                    backgroundColor: AppColors.primaryDeep,
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(10),
                    ),
                  ),
                  onPressed: (isClosedFyView || !canManageDoctor)
                      ? null
                      : () => _openSettleSheet(
                          context,
                          d,
                          summary,
                          creditLeft,
                          monthRows: monthRows,
                        ),
                  icon: const Icon(
                    Icons.check_circle_outline_rounded,
                    size: 15,
                  ),
                  label: Text(
                    summary.signedNetPending > 0.01
                        ? 'Settle ${inr(summary.signedNetPending)}'
                        : summary.signedNetPending < -0.01
                        ? 'Settle (${inr(summary.signedNetPending)})'
                        : 'Settle',
                    style: const TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                );

                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        Container(
                          padding: const EdgeInsets.all(6),
                          decoration: BoxDecoration(
                            color: AppColors.primarySoft,
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: const Icon(
                            Icons.account_balance_wallet_rounded,
                            size: 16,
                            color: AppColors.primaryDeep,
                          ),
                        ),
                        const SizedBox(width: 9),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              const Text(
                                'Bill-wise Incentive',
                                style: TextStyle(
                                  fontWeight: FontWeight.w800,
                                  fontSize: 13.5,
                                ),
                              ),
                              Text(
                                '${d.rewardMode == 'biz' ? 'Biz (Excl. GST)' : 'Default ${d.commissionPct.toStringAsFixed(1)}%'} · ${summary.bills.length} bills · ${summary.signedNetPending < -0.01 ? 'Net Pending ${inr(summary.signedNetPending)}' : 'Payable ${inr(summary.signedNetPending)}'}',
                                style: const TextStyle(
                                  fontSize: 11,
                                  color: AppColors.textMuted,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ],
                          ),
                        ),
                        if (wide) ...[
                          advBtn,
                          const SizedBox(width: 8),
                          settleBtn,
                        ],
                      ],
                    ),
                    if (hasPrevBal) ...[
                      const SizedBox(height: 7),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 6,
                        ),
                        decoration: BoxDecoration(
                          color: const Color(0xFFFFF7ED),
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(
                            color: AppColors.warning.withValues(alpha: 0.4),
                          ),
                        ),
                        child: Row(
                          children: [
                            const Icon(
                              Icons.history_rounded,
                              size: 15,
                              color: AppColors.warning,
                            ),
                            const SizedBox(width: 7),
                            Expanded(
                              child: Text(
                                'Year-End B/F (${activeFy.prevFyCode}) Payable: ${inr(summary.prevFyPayable > 0.01 ? summary.prevFyPayable : (prevYeBal?.closingPayable ?? 0))} · Settlements post strictly in ${activeFy.label}',
                                style: const TextStyle(
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w700,
                                  color: AppColors.warning,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                    if (creditLeft > 0.01) ...[
                      const SizedBox(height: 7),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 6,
                        ),
                        decoration: BoxDecoration(
                          color: const Color(0xFFF5F3FF),
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(
                            color: AppColors.violet.withValues(alpha: 0.35),
                          ),
                        ),
                        child: Row(
                          children: [
                            const Icon(
                              Icons.auto_fix_high_rounded,
                              size: 15,
                              color: AppColors.violet,
                            ),
                            const SizedBox(width: 7),
                            Expanded(
                              child: Text(
                                prevAdvBf > 0.01
                                    ? 'Advance B/F ${inr(creditLeft)} active — automatically cuts from future bill compensations.'
                                    : 'Advance balance ${inr(creditLeft)} active — automatically cuts from future bill compensations.',
                                style: const TextStyle(
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w700,
                                  color: AppColors.violet,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                    if (!wide) ...[
                      const SizedBox(height: 7),
                      Row(
                        children: [
                          Expanded(child: advBtn),
                          const SizedBox(width: 8),
                          Expanded(child: settleBtn),
                        ],
                      ),
                    ],
                  ],
                );
              },
            ),
          ),
        ),
      ),
      if (loading && summary.bills.isEmpty)
        const SliverToBoxAdapter(
          child: Padding(
            padding: EdgeInsets.only(top: 12),
            child: ShimmerList(count: 3),
          ),
        )
      else ...[
        if (monthRows.isNotEmpty) ...[
          SliverToBoxAdapter(
            child: SectionHeader('Month-Wise Reward (${monthRows.length})'),
          ),
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(14),
                child: Container(
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: AppColors.line),
                  ),
                  child: Table(
                    columnWidths: const {
                      0: FlexColumnWidth(1.6),
                      1: FlexColumnWidth(1.5),
                      2: FlexColumnWidth(1.4),
                      3: FlexColumnWidth(1.8),
                    },
                    border: TableBorder.symmetric(
                      inside: BorderSide(
                        color: AppColors.line.withValues(alpha: 0.7),
                        width: 0.8,
                      ),
                    ),
                    defaultVerticalAlignment: TableCellVerticalAlignment.middle,
                    children: [
                      const TableRow(
                        decoration: BoxDecoration(color: AppColors.primarySoft),
                        children: [
                          Padding(
                            padding: EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 8,
                            ),
                            child: Text(
                              'Month',
                              style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w800,
                                color: AppColors.primaryDeep,
                              ),
                            ),
                          ),
                          Padding(
                            padding: EdgeInsets.symmetric(
                              horizontal: 6,
                              vertical: 8,
                            ),
                            child: Text(
                              'Earned',
                              textAlign: TextAlign.right,
                              style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w800,
                                color: AppColors.primaryDeep,
                              ),
                            ),
                          ),
                          Padding(
                            padding: EdgeInsets.symmetric(
                              horizontal: 6,
                              vertical: 8,
                            ),
                            child: Text(
                              'Paid',
                              textAlign: TextAlign.right,
                              style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w800,
                                color: AppColors.primaryDeep,
                              ),
                            ),
                          ),
                          Padding(
                            padding: EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 8,
                            ),
                            child: Text(
                              'Balance',
                              textAlign: TextAlign.right,
                              style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w800,
                                color: AppColors.primaryDeep,
                              ),
                            ),
                          ),
                        ],
                      ),
                      for (final (i, m) in monthRows.indexed)
                        TableRow(
                          decoration: BoxDecoration(
                            color: i.isEven
                                ? Colors.white
                                : const Color(0xFFF8FAFC),
                          ),
                          children: [
                            Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 8,
                                vertical: 7,
                              ),
                              child: Text(
                                '${m.label} (${m.bills})',
                                style: const TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w700,
                                  color: AppColors.text,
                                ),
                              ),
                            ),
                            Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 6,
                                vertical: 7,
                              ),
                              child: Text(
                                inr(m.earned),
                                textAlign: TextAlign.right,
                                style: const TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w700,
                                  fontFeatures: [FontFeature.tabularFigures()],
                                ),
                              ),
                            ),
                            Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 6,
                                vertical: 7,
                              ),
                              child: Text(
                                m.paid > 0.01 ? inr(m.paid) : '—',
                                textAlign: TextAlign.right,
                                style: const TextStyle(
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w700,
                                  color: AppColors.primaryDeep,
                                  fontFeatures: [FontFeature.tabularFigures()],
                                ),
                              ),
                            ),
                            Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 8,
                                vertical: 6,
                              ),
                              child: m.pending > 0.01
                                  ? Wrap(
                                      alignment: WrapAlignment.end,
                                      crossAxisAlignment:
                                          WrapCrossAlignment.center,
                                      spacing: 5,
                                      children: [
                                        Text(
                                          inr(m.pending),
                                          style: const TextStyle(
                                            fontSize: 11.5,
                                            fontWeight: FontWeight.w900,
                                            color: AppColors.danger,
                                            fontFeatures: [
                                              FontFeature.tabularFigures(),
                                            ],
                                          ),
                                        ),
                                        if (!isClosedFyView && canManageDoctor)
                                          InkWell(
                                            onTap: () => _openSettleSheet(
                                              context,
                                              d,
                                              summary,
                                              creditLeft,
                                              monthRows: monthRows,
                                              initialMonth: m.monthKey,
                                            ),
                                            borderRadius: BorderRadius.circular(
                                              6,
                                            ),
                                            child: Container(
                                              padding:
                                                  const EdgeInsets.symmetric(
                                                    horizontal: 7,
                                                    vertical: 2,
                                                  ),
                                              decoration: BoxDecoration(
                                                color: AppColors.primarySoft,
                                                borderRadius:
                                                    BorderRadius.circular(6),
                                                border: Border.all(
                                                  color: AppColors.primary
                                                      .withValues(alpha: 0.45),
                                                ),
                                              ),
                                              child: const Text(
                                                'Settle',
                                                style: TextStyle(
                                                  fontSize: 10,
                                                  fontWeight: FontWeight.w800,
                                                  color: AppColors.primaryDeep,
                                                ),
                                              ),
                                            ),
                                          ),
                                      ],
                                    )
                                  : Align(
                                      alignment: Alignment.centerRight,
                                      child: Text(
                                        m.pending < -0.01
                                            ? inr(m.pending)
                                            : 'Settled',
                                        style: TextStyle(
                                          fontSize: 11,
                                          fontWeight: FontWeight.w800,
                                          color: m.pending < -0.01
                                              ? AppColors.violet
                                              : AppColors.primaryDeep,
                                        ),
                                      ),
                                    ),
                            ),
                          ],
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ],
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 6),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    'Bill-wise Compensation (${summary.bills.length})',
                    style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
                  ),
                ),
                if (summary.bills.length > 1)
                  InkWell(
                    onTap: () => setState(() => _reverseBills = !_reverseBills),
                    borderRadius: BorderRadius.circular(8),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                      decoration: BoxDecoration(
                        color: AppColors.surfaceHigh,
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(color: AppColors.line),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Icon(Icons.swap_vert_rounded, size: 14, color: AppColors.primaryDeep),
                          const SizedBox(width: 4),
                          Text(
                            _reverseBills ? 'Oldest first' : 'Newest first',
                            style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: AppColors.primaryDeep),
                          ),
                        ],
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
        if (summary.bills.isEmpty)
          const SliverToBoxAdapter(
            child: EmptyState(
              icon: Icons.receipt_long_outlined,
              title: 'No billed orders yet',
              message:
                  'Incentive compensation per bill appears once orders for linked parties are billed. Any given advance will auto-cut from future bills.',
            ),
          )
        else
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(14),
                child: Container(
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: AppColors.line),
                  ),
                  child: Table(
                    columnWidths: const {
                      0: FlexColumnWidth(2.1),
                      1: FlexColumnWidth(1.45),
                      2: FlexColumnWidth(1.55),
                      3: FlexColumnWidth(1.7),
                    },
                    border: TableBorder.symmetric(
                      inside: BorderSide(
                        color: AppColors.line.withValues(alpha: 0.7),
                        width: 0.8,
                      ),
                    ),
                    defaultVerticalAlignment: TableCellVerticalAlignment.middle,
                    children: [
                      const TableRow(
                        decoration: BoxDecoration(color: AppColors.primarySoft),
                        children: [
                          Padding(
                            padding: EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 9,
                            ),
                            child: Text(
                              'Bill / Date',
                              style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w800,
                                color: AppColors.primaryDeep,
                              ),
                            ),
                          ),
                          Padding(
                            padding: EdgeInsets.symmetric(
                              horizontal: 6,
                              vertical: 9,
                            ),
                            child: Text(
                              'Earned',
                              textAlign: TextAlign.right,
                              style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w800,
                                color: AppColors.primaryDeep,
                              ),
                            ),
                          ),
                          Padding(
                            padding: EdgeInsets.symmetric(
                              horizontal: 6,
                              vertical: 9,
                            ),
                            child: Text(
                              'Adv / Paid',
                              textAlign: TextAlign.right,
                              style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w800,
                                color: AppColors.primaryDeep,
                              ),
                            ),
                          ),
                          Padding(
                            padding: EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 9,
                            ),
                            child: Text(
                              'Balance',
                              textAlign: TextAlign.right,
                              style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w800,
                                color: AppColors.primaryDeep,
                              ),
                            ),
                          ),
                        ],
                      ),
                      for (final (idx, b) in (_reverseBills ? summary.bills.reversed.toList() : summary.bills).indexed) ...[
                        () {
                          final expanded = _expandedIncBills.contains(
                            b.order.id,
                          );
                          final hasCut = b.advanceCut > 0.01;
                          final hasPaid = b.settledAmount > 0.01;
                          final cutPaidParts = <String>[
                            if (hasCut) 'Adv -${inr(b.advanceCut)}',
                            if (hasPaid) 'Paid ${inr(b.settledAmount)}',
                            if (b.returnAdjusted > 0.01)
                              'Ret -${inr(b.returnAdjusted)}',
                          ];
                          void toggleExpand() => setState(() {
                            if (expanded) {
                              _expandedIncBills.remove(b.order.id);
                            } else {
                              _expandedIncBills.add(b.order.id);
                            }
                          });
                          return TableRow(
                            decoration: BoxDecoration(
                              color: expanded
                                  ? const Color(0xFFF0FDF4)
                                  : (idx.isEven
                                        ? Colors.white
                                        : const Color(0xFFF8FAFC)),
                            ),
                            children: [
                              TableRowInkWell(
                                onTap: toggleExpand,
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 8,
                                    vertical: 6,
                                  ),
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Row(
                                        children: [
                                          Flexible(
                                            child: GestureDetector(
                                              onTap: () => context.push(
                                                '/order/${b.order.id}',
                                              ),
                                              child: Text(
                                                b.order.invoiceNo,
                                                maxLines: 1,
                                                overflow: TextOverflow.ellipsis,
                                                style: const TextStyle(
                                                  fontSize: 12,
                                                  fontWeight: FontWeight.w800,
                                                  color: AppColors.primaryDeep,
                                                  decoration:
                                                      TextDecoration.underline,
                                                ),
                                              ),
                                            ),
                                          ),
                                          if (b.isPrevFy) ...[
                                            const SizedBox(width: 4),
                                            Container(
                                              padding:
                                                  const EdgeInsets.symmetric(
                                                    horizontal: 4,
                                                    vertical: 1,
                                                  ),
                                              decoration: BoxDecoration(
                                                color: AppColors.warning
                                                    .withValues(alpha: 0.14),
                                                borderRadius:
                                                    BorderRadius.circular(4),
                                              ),
                                              child: const Text(
                                                'Prev FY',
                                                style: TextStyle(
                                                  fontSize: 9,
                                                  fontWeight: FontWeight.w800,
                                                  color: AppColors.warning,
                                                ),
                                              ),
                                            ),
                                          ],
                                          Text(
                                            ' · ${fmtDateShort(b.date)}',
                                            style: const TextStyle(
                                              fontSize: 10.5,
                                              color: AppColors.textMuted,
                                            ),
                                          ),
                                          Icon(
                                            expanded
                                                ? Icons.expand_less_rounded
                                                : Icons.expand_more_rounded,
                                            size: 15,
                                            color: AppColors.textMuted,
                                          ),
                                        ],
                                      ),
                                      if (b.order.partyName.isNotEmpty)
                                        Text(
                                          '${b.order.partyName} · ${b.effectivePct.toStringAsFixed(1)}%',
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(
                                            fontSize: 10,
                                            color: AppColors.textSecondary,
                                            fontWeight: FontWeight.w600,
                                          ),
                                        )
                                      else
                                        Text(
                                          '${b.effectivePct.toStringAsFixed(1)}%',
                                          style: const TextStyle(
                                            fontSize: 10,
                                            color: AppColors.textMuted,
                                          ),
                                        ),
                                    ],
                                  ),
                                ),
                              ),
                              TableRowInkWell(
                                onTap: toggleExpand,
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 6,
                                    vertical: 6,
                                  ),
                                  child: Text(
                                    inr(b.earned),
                                    textAlign: TextAlign.right,
                                    style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w800,
                                      color: b.isReturn
                                          ? AppColors.danger
                                          : AppColors.text,
                                      fontFeatures: const [
                                        FontFeature.tabularFigures(),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                              TableRowInkWell(
                                onTap: toggleExpand,
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 6,
                                    vertical: 6,
                                  ),
                                  child: cutPaidParts.isEmpty
                                      ? const Text(
                                          '—',
                                          textAlign: TextAlign.right,
                                          style: TextStyle(
                                            fontSize: 11.5,
                                            color: AppColors.textMuted,
                                          ),
                                        )
                                      : Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.end,
                                          children: [
                                            for (final part in cutPaidParts)
                                              Text(
                                                part,
                                                textAlign: TextAlign.right,
                                                style: TextStyle(
                                                  fontSize: 10.5,
                                                  fontWeight: FontWeight.w700,
                                                  color: part.startsWith('Adv')
                                                      ? AppColors.violet
                                                      : AppColors.primaryDeep,
                                                  fontFeatures: const [
                                                    FontFeature.tabularFigures(),
                                                  ],
                                                ),
                                              ),
                                          ],
                                        ),
                                ),
                              ),
                              Padding(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 6,
                                  vertical: 6,
                                ),
                                child: b.isReturn
                                    ? const Text(
                                        'Return',
                                        textAlign: TextAlign.right,
                                        style: TextStyle(
                                          fontSize: 11,
                                          fontWeight: FontWeight.w700,
                                          color: AppColors.danger,
                                        ),
                                      )
                                    : b.isSettled
                                    ? Align(
                                        alignment: Alignment.centerRight,
                                        child: Container(
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 6,
                                            vertical: 3,
                                          ),
                                          decoration: BoxDecoration(
                                            color: hasCut && !hasPaid
                                                ? const Color(0xFFF5F3FF)
                                                : AppColors.primarySoft,
                                            borderRadius: BorderRadius.circular(
                                              8,
                                            ),
                                          ),
                                          child: Text(
                                            hasCut && !hasPaid
                                                ? 'Adv Cut'
                                                : 'Settled',
                                            style: TextStyle(
                                              fontSize: 10.5,
                                              fontWeight: FontWeight.w800,
                                              color: hasCut && !hasPaid
                                                  ? AppColors.violet
                                                  : AppColors.primaryDeep,
                                            ),
                                          ),
                                        ),
                                      )
                                    : Text(
                                        inr(b.netPayable),
                                        textAlign: TextAlign.right,
                                        style: const TextStyle(
                                          fontSize: 12,
                                          fontWeight: FontWeight.w900,
                                          color: AppColors.danger,
                                          fontFeatures: [
                                            FontFeature.tabularFigures(),
                                          ],
                                        ),
                                      ),
                              ),
                            ],
                          );
                        }(),
                        if (_expandedIncBills.contains(b.order.id))
                          TableRow(
                            decoration: const BoxDecoration(
                              color: Color(0xFFF8FAFC),
                            ),
                            children: [
                              Padding(
                                padding: const EdgeInsets.fromLTRB(10, 6, 4, 8),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      'Sale (Pre-GST): ${inr(b.taxableSales)}',
                                      style: const TextStyle(
                                        fontSize: 10.5,
                                        fontWeight: FontWeight.w700,
                                        color: AppColors.textSecondary,
                                      ),
                                    ),
                                    for (final pl in b.products)
                                      Padding(
                                        padding: const EdgeInsets.only(top: 3),
                                        child: Text(
                                          '• ${pl.productName} (${pl.qty})',
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(
                                            fontSize: 10.5,
                                            color: AppColors.textMuted,
                                          ),
                                        ),
                                      ),
                                  ],
                                ),
                              ),
                              Padding(
                                padding: const EdgeInsets.fromLTRB(4, 6, 6, 8),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.end,
                                  children: [
                                    const Text(
                                      'Rate%',
                                      style: TextStyle(
                                        fontSize: 10.5,
                                        fontWeight: FontWeight.w700,
                                        color: AppColors.textSecondary,
                                      ),
                                    ),
                                    for (final pl in b.products)
                                      Padding(
                                        padding: const EdgeInsets.only(top: 3),
                                        child: Text(
                                          '${pl.pct.toStringAsFixed(1)}%',
                                          style: const TextStyle(
                                            fontSize: 10.5,
                                            color: AppColors.textMuted,
                                          ),
                                        ),
                                      ),
                                  ],
                                ),
                              ),
                              const Padding(
                                padding: EdgeInsets.all(4),
                                child: SizedBox.shrink(),
                              ),
                              Padding(
                                padding: const EdgeInsets.fromLTRB(4, 6, 8, 8),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.end,
                                  children: [
                                    const Text(
                                      'Inc.',
                                      style: TextStyle(
                                        fontSize: 10.5,
                                        fontWeight: FontWeight.w700,
                                        color: AppColors.textSecondary,
                                      ),
                                    ),
                                    for (final pl in b.products)
                                      Padding(
                                        padding: const EdgeInsets.only(top: 3),
                                        child: Text(
                                          inr(pl.incentive),
                                          style: const TextStyle(
                                            fontSize: 10.5,
                                            fontWeight: FontWeight.w700,
                                            color: AppColors.primaryDeep,
                                          ),
                                        ),
                                      ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                      ],
                      if (summary.bills.isNotEmpty)
                        TableRow(
                          decoration: BoxDecoration(
                            color: AppColors.primarySoft.withValues(
                              alpha: 0.65,
                            ),
                          ),
                          children: [
                            Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 8,
                                vertical: 8,
                              ),
                              child: Text(
                                'Total (${summary.bills.length})',
                                style: const TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w800,
                                  color: AppColors.primaryDeep,
                                ),
                              ),
                            ),
                            Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 6,
                                vertical: 8,
                              ),
                              child: Text(
                                inr(summary.totalEarned),
                                textAlign: TextAlign.right,
                                style: const TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w900,
                                  color: AppColors.primaryDeep,
                                  fontFeatures: [FontFeature.tabularFigures()],
                                ),
                              ),
                            ),
                            Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 6,
                                vertical: 8,
                              ),
                              child: Text(
                                summary.totalAdvanceCut +
                                            summary.totalSettled <=
                                        0.01
                                    ? '—'
                                    : [
                                        if (summary.totalAdvanceCut > 0.01)
                                          'Adv ${inr(summary.totalAdvanceCut)}',
                                        if (summary.totalSettled > 0.01)
                                          'Paid ${inr(summary.totalSettled)}',
                                      ].join(' · '),
                                textAlign: TextAlign.right,
                                style: const TextStyle(
                                  fontSize: 10.5,
                                  fontWeight: FontWeight.w800,
                                  color: AppColors.primaryDeep,
                                  fontFeatures: [FontFeature.tabularFigures()],
                                ),
                              ),
                            ),
                            Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 8,
                                vertical: 8,
                              ),
                              child: Text(
                                inr(summary.signedNetPending),
                                textAlign: TextAlign.right,
                                style: TextStyle(
                                  fontSize: 12.5,
                                  fontWeight: FontWeight.w900,
                                  color: summary.signedNetPending > 0.01
                                      ? AppColors.danger
                                      : summary.signedNetPending < -0.01
                                      ? AppColors.violet
                                      : AppColors.primaryDeep,
                                  fontFeatures: const [
                                    FontFeature.tabularFigures(),
                                  ],
                                ),
                              ),
                            ),
                          ],
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        SliverToBoxAdapter(
          child: SectionHeader(
            'Advance & Settlement History (${visibleSettlements.length})',
            action: hasPrevSettlements
                ? (_showPrevFyHistory ? 'Current FY' : 'Prev FY History')
                : null,
            onAction: hasPrevSettlements
                ? () => setState(() => _showPrevFyHistory = !_showPrevFyHistory)
                : null,
          ),
        ),
        if (visibleSettlements.isEmpty)
          const SliverToBoxAdapter(
            child: Padding(
              padding: EdgeInsets.symmetric(horizontal: 16),
              child: Text(
                'No advance or settlement entries recorded yet.',
                style: TextStyle(color: AppColors.textMuted, fontSize: 12.5),
              ),
            ),
          )
        else
          SliverList.builder(
            itemCount: visibleSettlements.length,
            itemBuilder: (_, i) {
              final s = visibleSettlements[i];
              final isAdv = s.isAdvance;
              final canDelete =
                  !isClosedFyView &&
                  canManageDoctor &&
                  (me?.isAdmin == true || (me != null && s.createdBy == me.id));
              return Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                child: GlassCard(
                  padding: const EdgeInsets.all(12),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Pill(
                        isAdv ? 'ADVANCE' : 'SETTLED',
                        color: isAdv ? AppColors.violet : AppColors.primaryDeep,
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '${fmtDateShort(s.date)} · ${s.mode}${s.settledMonth.isNotEmpty ? ' · ${fmtMk(s.settledMonth)}' : ''}${s.reference.isNotEmpty ? ' · ${s.reference}' : ''}',
                              style: const TextStyle(
                                fontWeight: FontWeight.w700,
                                fontSize: 13,
                              ),
                            ),
                            if (s.note.isNotEmpty)
                              Text(
                                s.note,
                                style: const TextStyle(
                                  color: AppColors.textMuted,
                                  fontSize: 11.5,
                                ),
                              ),
                            if (s.billAllocations.isNotEmpty) ...[
                              const SizedBox(height: 5),
                              Wrap(
                                spacing: 5,
                                runSpacing: 4,
                                children: [
                                  for (final a in s.billAllocations)
                                    Pill(
                                      '${a.billNo} (${inr(a.amount)})',
                                      color: AppColors.primaryDeep,
                                    ),
                                ],
                              ),
                            ],
                          ],
                        ),
                      ),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          Text(
                            inr(s.amount),
                            style: TextStyle(
                              fontWeight: FontWeight.w800,
                              fontSize: 14,
                              color: isAdv
                                  ? AppColors.violet
                                  : AppColors.primaryDeep,
                            ),
                          ),
                          if (canDelete)
                            IconButton(
                              visualDensity: VisualDensity.compact,
                              padding: EdgeInsets.zero,
                              constraints: const BoxConstraints(
                                minWidth: 28,
                                minHeight: 28,
                              ),
                              tooltip: 'Delete entry',
                              icon: const Icon(
                                Icons.delete_outline_rounded,
                                size: 17,
                                color: AppColors.danger,
                              ),
                              onPressed: () => _deleteSettlement(context, s),
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
              );
            },
          ),
      ],
    ];
  }

  String _drTitle(Doctor d) {
    final n = d.name.trim();
    return RegExp(r'^dr\.?\s', caseSensitive: false).hasMatch(n) ? n : 'Dr. $n';
  }

  Future<void> _openAdvanceSheet(BuildContext context, Doctor d) async {
    final amt = TextEditingController();
    final note = TextEditingController();
    final refNo = TextEditingController();
    var mode = 'Cash';

    final res =
        await showModalBottomSheet<
          ({double amount, String mode, String reference, String note})
        >(
          context: context,
          isScrollControlled: true,
          builder: (ctx) => StatefulBuilder(
            builder: (ctx, setS) => SingleChildScrollView(
              padding: EdgeInsets.fromLTRB(
                20,
                8,
                20,
                MediaQuery.viewInsetsOf(ctx).bottom + 20,
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    'Give Advance · ${_drTitle(d)}',
                    style: Theme.of(ctx).textTheme.titleLarge?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    'Advance automatically deducts from unsettled & future bill compensations.',
                    style: TextStyle(
                      fontSize: 12.5,
                      color: AppColors.textMuted,
                    ),
                  ),
                  const SizedBox(height: 14),
                  AppField(
                    label: 'Advance amount',
                    controller: amt,
                    icon: Icons.currency_rupee_rounded,
                    keyboard: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                  ),
                  SegmentedButton<String>(
                    segments: const [
                      ButtonSegment(value: 'Cash', label: Text('Cash')),
                      ButtonSegment(value: 'UPI', label: Text('UPI')),
                      ButtonSegment(value: 'Bank', label: Text('Bank')),
                    ],
                    selected: {mode},
                    onSelectionChanged: (s) => setS(() => mode = s.first),
                  ),
                  const SizedBox(height: 12),
                  AppField(
                    label: 'Reference (optional)',
                    controller: refNo,
                    icon: Icons.tag_rounded,
                  ),
                  AppField(
                    label: 'Note (optional)',
                    controller: note,
                    icon: Icons.notes_rounded,
                  ),
                  const SizedBox(height: 12),
                  GradientButton(
                    label: 'Record Advance',
                    icon: Icons.payments_outlined,
                    onPressed: () {
                      final v = double.tryParse(amt.text.trim()) ?? 0;
                      if (v <= 0) {
                        toast(ctx, 'Enter a valid advance amount', error: true);
                        return;
                      }
                      Navigator.pop(ctx, (
                        amount: v,
                        mode: mode,
                        reference: refNo.text.trim(),
                        note: note.text.trim(),
                      ));
                    },
                  ),
                ],
              ),
            ),
          ),
        );

    if (res == null) return;
    try {
      await ref
          .read(repoProvider)
          .recordDoctorSettlement(
            doctorId: d.id,
            type: 'advance',
            amount: res.amount,
            mode: res.mode,
            reference: res.reference,
            note: res.note,
          );
      if (context.mounted)
        toast(context, 'Advance ${inr(res.amount)} recorded');
    } catch (e) {
      if (context.mounted) toast(context, friendlyError(e), error: true);
    }
  }

  Future<void> _openSettleSheet(
    BuildContext context,
    Doctor d,
    DoctorIncentiveSummary summary,
    double creditLeft, {
    List<MonthRewardSummary> monthRows = const [],
    String? initialMonth,
  }) async {
    final settledAmt = await Navigator.of(context).push<double>(
      MaterialPageRoute<double>(
        builder: (_) => SettleIncentiveScreen(
          doctor: d,
          pendingBills: summary.bills,
          netPayable: summary.signedNetPending,
          totalEarned: summary.totalEarned,
          totalAdvanceCut: summary.totalAdvanceCut,
          remainingAdvance: creditLeft,
          totalSettled: summary.totalSettled,
          monthRows: monthRows,
          initialMonth: initialMonth,
        ),
      ),
    );
    if (settledAmt != null && context.mounted) {
      toast(context, 'Settled ${inr(settledAmt)}');
    }
  }

  Future<void> _deleteSettlement(
    BuildContext context,
    DoctorSettlement s,
  ) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Delete ${s.isAdvance ? 'advance' : 'settlement'}?'),
        content: Text(
          'Remove ${inr(s.amount)} recorded on ${fmtDateShort(s.date)}?',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          TextButton(
            style: TextButton.styleFrom(foregroundColor: AppColors.danger),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await ref.read(repoProvider).deleteDoctorSettlement(s.id);
      if (context.mounted) toast(context, 'Entry deleted');
    } catch (e) {
      if (context.mounted) toast(context, friendlyError(e), error: true);
    }
  }
}

class _ProdHistGroup {
  final String productId;
  final String productName;
  final List<
    ({DateTime date, int qty, int free, double rate, String partyName})
  >
  entries = [];
  _ProdHistGroup({required this.productId, required this.productName});
}

class VisitTimelineTile extends StatelessWidget {
  const VisitTimelineTile({
    super.key,
    required this.visit,
    this.first = false,
    this.showDoctor = false,
  });
  final Visit visit;
  final bool first;
  final bool showDoctor;
  @override
  Widget build(BuildContext context) => GlassCard(
    padding: const EdgeInsets.all(14),
    onTap: showDoctor && visit.doctorId.isNotEmpty
        ? () => context.push('/doctor/${visit.doctorId}')
        : null,
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Column(
          children: [
            Container(
              width: 12,
              height: 12,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                gradient: first ? AppColors.primaryGradient : null,
                color: first ? null : AppColors.textMuted,
              ),
            ),
          ],
        ),
        const SizedBox(width: 14),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      showDoctor ? visit.doctorName : fmtDate(visit.visitAt),
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                  ),
                  Text(
                    showDoctor
                        ? fmtDateTime(visit.visitAt)
                        : fmtTime(visit.visitAt),
                    style: const TextStyle(
                      color: AppColors.textMuted,
                      fontSize: 12,
                    ),
                  ),
                ],
              ),
              if (showDoctor)
                Text(
                  visit.areaName,
                  style: const TextStyle(
                    color: AppColors.textMuted,
                    fontSize: 12,
                  ),
                ),
              if (visit.note.isNotEmpty) ...[
                const SizedBox(height: 6),
                Text(visit.note),
              ],
              const SizedBox(height: 6),
              Wrap(
                spacing: 6,
                runSpacing: 4,
                children: [
                  Pill(
                    visit.mrName,
                    color: AppColors.accent,
                    icon: Icons.person_rounded,
                  ),
                  if (visit.isOtherDoctor)
                    const Pill('Other DR', color: AppColors.gold),
                  for (final p in visit.productsDetailed)
                    Pill(p, color: AppColors.violet),
                ],
              ),
            ],
          ),
        ),
      ],
    ),
  );
}

class DoctorReminderProduct {
  final Product product;
  final int billCount;
  final int totalQty;
  final DateTime? lastPrescribedAt;

  const DoctorReminderProduct({
    required this.product,
    this.billCount = 0,
    this.totalQty = 0,
    this.lastPrescribedAt,
  });

  bool get isPrescribed => billCount > 0;
}

List<DoctorReminderProduct> buildDoctorReminderItems(
  List<Product> products,
  List<SalesOrder> orders,
) {
  final statsById = <String, ({int count, int qty, DateTime? last})>{};
  final statsByName = <String, ({int count, int qty, DateTime? last})>{};

  for (final o in orders) {
    if (o.status == OrderStatus.cancelled || o.isReturn) continue;
    final dt = o.billedAt ?? o.createdAt;
    final seenInOrder = <String>{};
    for (final it in o.items) {
      final keyId = it.productId.trim();
      final keyName = it.productName.trim().toLowerCase();
      final qty = it.qty + it.free;
      if (keyId.isNotEmpty) {
        final firstInOrder = seenInOrder.add('id:$keyId');
        final prev = statsById[keyId];
        statsById[keyId] = (
          count: (prev?.count ?? 0) + (firstInOrder ? 1 : 0),
          qty: (prev?.qty ?? 0) + qty,
          last: prev?.last == null || dt.isAfter(prev!.last!) ? dt : prev.last,
        );
      }
      if (keyName.isNotEmpty) {
        final firstInOrder = seenInOrder.add('nm:$keyName');
        final prev = statsByName[keyName];
        statsByName[keyName] = (
          count: (prev?.count ?? 0) + (firstInOrder ? 1 : 0),
          qty: (prev?.qty ?? 0) + qty,
          last: prev?.last == null || dt.isAfter(prev!.last!) ? dt : prev.last,
        );
      }
    }
  }

  final prescribed = <DoctorReminderProduct>[];
  final others = <DoctorReminderProduct>[];

  for (final p in products) {
    final stat =
        statsById[p.id] ?? statsByName[p.name.trim().toLowerCase()];
    if (!p.active && stat == null) continue;
    final entry = DoctorReminderProduct(
      product: p,
      billCount: stat?.count ?? 0,
      totalQty: stat?.qty ?? 0,
      lastPrescribedAt: stat?.last,
    );
    if (entry.isPrescribed) {
      prescribed.add(entry);
    } else {
      others.add(entry);
    }
  }

  prescribed.sort((a, b) {
    final byBills = b.billCount.compareTo(a.billCount);
    if (byBills != 0) return byBills;
    final at = a.lastPrescribedAt;
    final bt = b.lastPrescribedAt;
    if (at != null && bt != null) {
      final byDate = bt.compareTo(at);
      if (byDate != 0) return byDate;
    }
    return a.product.name.toLowerCase().compareTo(b.product.name.toLowerCase());
  });
  others.sort(
    (a, b) =>
        a.product.name.toLowerCase().compareTo(b.product.name.toLowerCase()),
  );

  return [...prescribed, ...others];
}

String buildDoctorProductWhatsAppMessage({
  required Doctor doctor,
  required List<DoctorReminderProduct> selected,
  String mrName = '',
  String note = '',
}) {
  final docLabel = doctor.name.toLowerCase().startsWith('dr')
      ? doctor.name
      : 'Dr. ${doctor.name}';
  final buf = StringBuffer()
    ..writeln('Namaste $docLabel,')
    ..writeln()
    ..writeln(
      'Product reminder${mrName.trim().isNotEmpty ? ' from ${mrName.trim()}' : ''}:',
    );
  if (note.trim().isNotEmpty) {
    buf
      ..writeln(note.trim())
      ..writeln();
  } else {
    buf.writeln();
  }

  final prescribed = selected.where((e) => e.isPrescribed).toList();
  final other = selected.where((e) => !e.isPrescribed).toList();
  var idx = 1;

  void writeGroup(String title, List<DoctorReminderProduct> items) {
    if (items.isEmpty) return;
    buf.writeln('*$title*');
    for (final e in items) {
      final p = e.product;
      final pack = p.packing.trim().isNotEmpty ? ' (${p.packing.trim()})' : '';
      buf.writeln('${idx++}. *${p.name}*$pack');
      if (p.drugName.trim().isNotEmpty) {
        buf.writeln('   Contents: ${p.drugName.trim()}');
      } else if (p.company.trim().isNotEmpty) {
        buf.writeln('   Company: ${p.company.trim()}');
      }
    }
    buf.writeln();
  }

  writeGroup('Prescribed Products', prescribed);
  writeGroup(
    prescribed.isNotEmpty ? 'Other Available Products' : 'Selected Products',
    other,
  );

  buf.write('Please share your requirement or order. Thank you!');
  return buf.toString().trim();
}

void _openProductReminderSheet(
  BuildContext context,
  Doctor doctor,
  _DocBizData biz,
  String mrName,
) {
  showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: Colors.transparent,
    builder: (_) => _DoctorProductReminderSheet(
      doctor: doctor,
      orders: biz.orders,
      mrName: mrName,
    ),
  );
}

class _DoctorProductReminderSheet extends ConsumerStatefulWidget {
  const _DoctorProductReminderSheet({
    required this.doctor,
    required this.orders,
    required this.mrName,
  });

  final Doctor doctor;
  final List<SalesOrder> orders;
  final String mrName;

  @override
  ConsumerState<_DoctorProductReminderSheet> createState() =>
      _DoctorProductReminderSheetState();
}

class _DoctorProductReminderSheetState
    extends ConsumerState<_DoctorProductReminderSheet> {
  final _searchCtrl = TextEditingController();
  final _noteCtrl = TextEditingController();
  final Set<String> _selectedIds = {};
  bool _initialized = false;
  bool _showPreview = false;

  @override
  void dispose() {
    _searchCtrl.dispose();
    _noteCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final productsAsync = ref.watch(productsProvider);
    final products = productsAsync.valueOrNull ?? const <Product>[];
    final allItems = buildDoctorReminderItems(products, widget.orders);

    if (!_initialized && allItems.isNotEmpty) {
      _initialized = true;
      for (final item in allItems) {
        if (item.isPrescribed) _selectedIds.add(item.product.id);
      }
    }

    final q = _searchCtrl.text.trim().toLowerCase();
    final filtered = q.isEmpty
        ? allItems
        : allItems.where((e) {
            final p = e.product;
            return p.name.toLowerCase().contains(q) ||
                p.drugName.toLowerCase().contains(q) ||
                p.company.toLowerCase().contains(q) ||
                p.packing.toLowerCase().contains(q);
          }).toList();

    final prescribedList = filtered.where((e) => e.isPrescribed).toList();
    final otherList = filtered.where((e) => !e.isPrescribed).toList();
    final prescribedCount = allItems.where((e) => e.isPrescribed).length;
    final selectedItems =
        allItems.where((e) => _selectedIds.contains(e.product.id)).toList();

    final msg = selectedItems.isEmpty
        ? ''
        : buildDoctorProductWhatsAppMessage(
            doctor: widget.doctor,
            selected: selectedItems,
            mrName: widget.mrName,
            note: _noteCtrl.text,
          );

    return Container(
      height: MediaQuery.sizeOf(context).height * 0.9,
      decoration: const BoxDecoration(
        color: AppColors.bg,
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      child: Column(
        children: [
          const SizedBox(height: 10),
          Container(
            width: 40,
            height: 4,
            decoration: BoxDecoration(
              color: Colors.grey.shade300,
              borderRadius: BorderRadius.circular(2),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 12, 6),
            child: Row(
              children: [
                const IconBubble(
                  icon: Icons.chat_rounded,
                  gradient: AppColors.primaryGradient,
                  size: 36,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'WhatsApp Product Reminder · ${widget.doctor.name}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontWeight: FontWeight.w800,
                          fontSize: 15,
                        ),
                      ),
                      Text(
                        prescribedCount > 0
                            ? '$prescribedCount prescribed first · ${allItems.length} total products'
                            : '${allItems.length} active products with contents',
                        style: const TextStyle(
                          color: AppColors.textMuted,
                          fontSize: 11.5,
                        ),
                      ),
                    ],
                  ),
                ),
                IconButton(
                  icon: const Icon(Icons.close_rounded),
                  onPressed: () => Navigator.pop(context),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: TextField(
              controller: _searchCtrl,
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(
                hintText: 'Search product name, contents / salt, company…',
                prefixIcon: const Icon(Icons.search_rounded, size: 19),
                suffixIcon: _searchCtrl.text.isEmpty
                    ? null
                    : IconButton(
                        icon: const Icon(Icons.clear_rounded, size: 18),
                        onPressed: () {
                          _searchCtrl.clear();
                          setState(() {});
                        },
                      ),
                isDense: true,
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                children: [
                  if (prescribedCount > 0) ...[
                    ActionChip(
                      label: Text('Prescribed ($prescribedCount)'),
                      avatar: const Icon(
                        Icons.verified_rounded,
                        size: 16,
                        color: Color(0xFF15803D),
                      ),
                      onPressed: () => setState(() {
                        _selectedIds
                          ..clear()
                          ..addAll(
                            allItems
                                .where((e) => e.isPrescribed)
                                .map((e) => e.product.id),
                          );
                      }),
                    ),
                    const SizedBox(width: 6),
                  ],
                  ActionChip(
                    label: Text(
                      q.isEmpty ? 'Select all (${allItems.length})' : 'Select shown (${filtered.length})',
                    ),
                    onPressed: () => setState(() {
                      for (final e in filtered) {
                        _selectedIds.add(e.product.id);
                      }
                    }),
                  ),
                  const SizedBox(width: 6),
                  ActionChip(
                    label: const Text('Clear'),
                    onPressed: () => setState(() => _selectedIds.clear()),
                  ),
                  if (selectedItems.isNotEmpty) ...[
                    const SizedBox(width: 6),
                    FilterChip(
                      label: const Text('Preview msg'),
                      selected: _showPreview,
                      onSelected: (v) => setState(() => _showPreview = v),
                    ),
                  ],
                ],
              ),
            ),
          ),
          if (_showPreview && msg.isNotEmpty)
            Container(
              margin: const EdgeInsets.fromLTRB(16, 4, 16, 6),
              padding: const EdgeInsets.all(10),
              constraints: const BoxConstraints(maxHeight: 150),
              decoration: BoxDecoration(
                color: const Color(0xFFECFDF5),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: const Color(0xFF86EFAC)),
              ),
              child: SingleChildScrollView(
                child: Text(
                  msg,
                  style: const TextStyle(fontSize: 11.5, height: 1.35),
                ),
              ),
            ),
          Expanded(
            child: productsAsync.isLoading && allItems.isEmpty
                ? const Center(child: CircularProgressIndicator())
                : filtered.isEmpty
                    ? const EmptyState(
                        icon: Icons.medication_outlined,
                        title: 'No matching products',
                      )
                    : ListView(
                        padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
                        children: [
                          if (prescribedList.isNotEmpty) ...[
                            Padding(
                              padding: const EdgeInsets.symmetric(vertical: 6),
                              child: Text(
                                'ALREADY PRESCRIBED (${prescribedList.length})',
                                style: const TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w800,
                                  letterSpacing: 0.7,
                                  color: Color(0xFF15803D),
                                ),
                              ),
                            ),
                            for (final item in prescribedList)
                              _buildProductTile(item),
                          ],
                          if (otherList.isNotEmpty) ...[
                            Padding(
                              padding: const EdgeInsets.only(top: 10, bottom: 6),
                              child: Text(
                                'OTHER PRODUCTS (${otherList.length})',
                                style: const TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w800,
                                  letterSpacing: 0.7,
                                  color: AppColors.textMuted,
                                ),
                              ),
                            ),
                            for (final item in otherList)
                              _buildProductTile(item),
                          ],
                        ],
                      ),
          ),
          Container(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 14),
            decoration: BoxDecoration(
              color: Colors.white,
              border: Border(top: BorderSide(color: Colors.grey.shade200)),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: _noteCtrl,
                  onChanged: (_) {
                    if (_showPreview) setState(() {});
                  },
                  decoration: const InputDecoration(
                    hintText: 'Optional note for doctor…',
                    isDense: true,
                    contentPadding: EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 8,
                    ),
                  ),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    if (msg.isNotEmpty)
                      IconButton(
                        tooltip: 'Copy message',
                        onPressed: () async {
                          await Clipboard.setData(ClipboardData(text: msg));
                          if (!context.mounted) return;
                          ScaffoldMessenger.of(context).showSnackBar(
                            const SnackBar(content: Text('Reminder copied')),
                          );
                        },
                        icon: const Icon(Icons.copy_rounded, size: 20),
                      ),
                    Expanded(
                      child: FilledButton.icon(
                        style: FilledButton.styleFrom(
                          backgroundColor: const Color(0xFF16A34A),
                          minimumSize: const Size(0, 44),
                        ),
                        onPressed: selectedItems.isEmpty
                            ? null
                            : () async {
                                final uri = whatsappUri(
                                  msg,
                                  mobile: widget.doctor.mobile,
                                );
                                await launchUrl(
                                  uri,
                                  mode: LaunchMode.externalApplication,
                                );
                              },
                        icon: const Icon(Icons.chat_rounded, size: 18),
                        label: Text(
                          selectedItems.isEmpty
                              ? 'Select products to send'
                              : 'Send on WhatsApp (${selectedItems.length})',
                          style: const TextStyle(fontWeight: FontWeight.w800),
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildProductTile(DoctorReminderProduct item) {
    final p = item.product;
    final checked = _selectedIds.contains(p.id);
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: GlassCard(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        borderColor: checked
            ? const Color(0xFF16A34A).withValues(alpha: 0.55)
            : (item.isPrescribed
                ? AppColors.primary.withValues(alpha: 0.25)
                : null),
        onTap: () => setState(() {
          if (checked) {
            _selectedIds.remove(p.id);
          } else {
            _selectedIds.add(p.id);
          }
        }),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Checkbox(
              value: checked,
              visualDensity: VisualDensity.compact,
              activeColor: const Color(0xFF16A34A),
              onChanged: (v) => setState(() {
                if (v == true) {
                  _selectedIds.add(p.id);
                } else {
                  _selectedIds.remove(p.id);
                }
              }),
            ),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          p.name,
                          style: const TextStyle(
                            fontWeight: FontWeight.w800,
                            fontSize: 13.5,
                          ),
                        ),
                      ),
                      if (item.isPrescribed)
                        Pill(
                          'Prescribed · ${item.billCount}b',
                          color: const Color(0xFF15803D),
                        ),
                    ],
                  ),
                  if (p.drugName.trim().isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 2),
                      child: Text(
                        'Contents: ${p.drugName.trim()}',
                        style: const TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                          color: AppColors.primaryDeep,
                        ),
                      ),
                    )
                  else
                    Padding(
                      padding: const EdgeInsets.only(top: 2),
                      child: Text(
                        [
                          if (p.packing.isNotEmpty) p.packing,
                          if (p.company.isNotEmpty) p.company,
                          if (p.category.isNotEmpty) p.category,
                        ].join(' · '),
                        style: const TextStyle(
                          fontSize: 11.5,
                          color: AppColors.textMuted,
                        ),
                      ),
                    ),
                  if (p.drugName.trim().isNotEmpty &&
                      (p.packing.isNotEmpty || p.company.isNotEmpty))
                    Padding(
                      padding: const EdgeInsets.only(top: 2),
                      child: Text(
                        [
                          if (p.packing.isNotEmpty) p.packing,
                          if (p.company.isNotEmpty) p.company,
                        ].join(' · '),
                        style: const TextStyle(
                          fontSize: 11,
                          color: AppColors.textMuted,
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
