import 'dart:convert';
import 'dart:typed_data';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

final _doctorVisitsProvider = StreamProvider.autoDispose.family<List<Visit>, String>((ref, id) {
  final now = DateTime.now();
  return ref.watch(repoProvider).visits(doctorId: id, from: DateTime(now.year - 1, now.month, now.day), to: now);
});

typedef _DocBizArgs = ({String partyKey, String? mrScopeId});

class _DocBizData {
  final List<SalesOrder> orders;
  final List<Payment> payments;
  final List<Map<String, dynamic>> histories;
  const _DocBizData({this.orders = const [], this.payments = const [], this.histories = const []});
}

final _doctorBizProvider = FutureProvider.autoDispose.family<_DocBizData, _DocBizArgs>((ref, args) async {
  final ids = args.partyKey.split(',').where((e) => e.isNotEmpty).toList();
  if (ids.isEmpty) return const _DocBizData();

  final db = FirebaseFirestore.instance;
  final idSet = ids.toSet();
  final orders = <SalesOrder>[];
  final payments = <Payment>[];
  final histories = <Map<String, dynamic>>[];

  try {
    if (args.mrScopeId != null && args.mrScopeId!.isNotEmpty) {
      final snap = await db.collection('orders').where('mrId', isEqualTo: args.mrScopeId).get();
      for (final d in snap.docs) {
        final o = SalesOrder.fromDoc(d);
        if (idSet.contains(o.partyId)) orders.add(o);
      }
    } else {
      for (var i = 0; i < ids.length; i += 10) {
        final chunk = ids.sublist(i, (i + 10).clamp(0, ids.length));
        final snap = await db.collection('orders').where('partyId', whereIn: chunk).get();
        orders.addAll(snap.docs.map(SalesOrder.fromDoc));
      }
    }
  } catch (_) {}

  for (var i = 0; i < ids.length; i += 10) {
    final chunk = ids.sublist(i, (i + 10).clamp(0, ids.length));
    try {
      final pSnap = await db.collection('payments').where('partyId', whereIn: chunk).get();
      payments.addAll(pSnap.docs.map(Payment.fromDoc));
    } catch (_) {}
    try {
      final hSnap = await db.collection('partyProductHistory').where('partyId', whereIn: chunk).get();
      histories.addAll(hSnap.docs.map((d) => d.data()));
    } catch (_) {}
  }

  orders.sort((a, b) => b.createdAt.compareTo(a.createdAt));
  payments.sort((a, b) => b.date.compareTo(a.date));
  return _DocBizData(orders: orders, payments: payments, histories: histories);
});

bool _isDrSelfParty(Party p) {
  final n = p.name.toUpperCase().trim();
  return p.partyType.toLowerCase() == 'doctor' || n.endsWith('- SELF') || n.endsWith(' SELF');
}

class DoctorDetailScreen extends ConsumerStatefulWidget {
  const DoctorDetailScreen({super.key, required this.id});
  final String id;

  @override
  ConsumerState<DoctorDetailScreen> createState() => _DoctorDetailScreenState();
}

class _DoctorDetailScreenState extends ConsumerState<DoctorDetailScreen> {
  int _tab = 0; // 0: Overview & Month Biz, 1: Product History, 2: 90d Inactive, 3: Ledger, 4: Visits
  String _ledgerFilter = 'all'; // 'all', 'dr', 'medical'

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final sc = ref.watch(saleControlsProvider).valueOrNull;
    final doc = ref.watch(doctorProvider(widget.id));
    final visits = ref.watch(_doctorVisitsProvider(widget.id));
    final d = doc.valueOrNull;
    final allParties = ref.watch(partiesProvider).valueOrNull ?? const <Party>[];
    final linkedIds = <String>{
      if (d != null) ...d.relatedPartyIds,
      if (d != null && d.relatedPartyId.isNotEmpty) d.relatedPartyId,
    };
    final allLinkedParties = d == null
        ? const <Party>[]
        : allParties.where((p) => linkedIds.contains(p.id) || p.relatedDoctorId == d.id).toList();
    final orderableParties = allLinkedParties.where((p) => p.canOrder && (sc?.isPartyAllowed(p, me, forOrder: true) ?? true)).toList();

    final sortedPartyIds = allLinkedParties.map((p) => p.id).toList()..sort();
    final mrScope = (me != null && !me.canSeeAll) ? me.id : null;
    final bizAsync = sortedPartyIds.isEmpty
        ? const AsyncValue<_DocBizData>.data(_DocBizData())
        : ref.watch(_doctorBizProvider((partyKey: sortedPartyIds.join(','), mrScopeId: mrScope)));
    final biz = bizAsync.valueOrNull ?? const _DocBizData();

    final drParties = allLinkedParties.where(_isDrSelfParty).toList();
    final medParties = allLinkedParties.where((p) => !_isDrSelfParty(p)).toList();
    final drIdSet = drParties.map((p) => p.id).toSet();
    final partyById = {for (final p in allLinkedParties) p.id: p};

    bool canSeeOs(Party p) => sc?.canSeePartyOutstanding(p, me) ?? (mrScope == null || p.mrId.isEmpty || p.mrId == mrScope);
    final drOs = drParties.where(canSeeOs).fold<double>(0, (s, p) => s + p.outstanding);
    final medOs = medParties.where(canSeeOs).fold<double>(0, (s, p) => s + p.outstanding);
    final showAnyOs = allLinkedParties.any(canSeeOs);

    return PremiumPage(
      title: d == null ? 'Doctor' : (d.areaName.isNotEmpty ? '${d.name} (${d.areaName})' : d.name),
      subtitle: d == null ? null : [d.degree, d.speciality].where((e) => e.isNotEmpty).join(' · '),
      actions: [if (d != null) IconButton(icon: const Icon(Icons.edit_rounded), onPressed: () => context.push('/doctor/${widget.id}/edit'))],
      slivers: [
        if (doc.isLoading) const SliverToBoxAdapter(child: ShimmerList(count: 3, height: 120)),
        if (d != null) ...[
          // ---------------- Compact Hero Card
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: GlassCard(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(children: [
                      Avatar(name: d.name, size: 38, heroTag: 'doc-${d.id}'),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Wrap(spacing: 6, runSpacing: 6, children: [
                          if (d.isCallDueToday) const Pill('Call today', color: AppColors.primaryDeep, icon: Icons.notifications_active_rounded),
                          Pill('${d.visitCount} visits', icon: Icons.how_to_reg_rounded),
                          if (d.opdCount > 0) Pill('OPD ${d.opdCount}', color: AppColors.accent),
                          if (d.commissionPct > 0) Pill('${d.commissionPct}% comm.', color: AppColors.gold),
                        ]),
                      ),
                    ]),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton.icon(
                            style: OutlinedButton.styleFrom(
                              minimumSize: const Size(0, 36),
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                              foregroundColor: AppColors.primaryDeep,
                              side: BorderSide(color: AppColors.primary.withValues(alpha: 0.45)),
                              backgroundColor: AppColors.primarySoft,
                              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                            ),
                            onPressed: () => context.push('/visit/new?doctorId=${widget.id}'),
                            icon: const Icon(Icons.add_task_rounded, size: 15),
                            label: const Text('Add visit', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5)),
                          ),
                        ),
                        if (orderableParties.isNotEmpty) ...[
                          const SizedBox(width: 8),
                          Expanded(
                            child: Material(
                              color: Colors.transparent,
                              borderRadius: BorderRadius.circular(10),
                              child: InkWell(
                                onTap: () => _pickAndPlaceOrder(context, orderableParties),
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
                                      Icon(Icons.add_shopping_cart_rounded, size: 15, color: Colors.white),
                                      SizedBox(width: 6),
                                      Text('Place order', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5, color: Colors.white)),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ],
                      ],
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
                padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
                child: GlassCard(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          const Text('OUTSTANDING & PARTIES', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: AppColors.textMuted, letterSpacing: 0.8)),
                          const Spacer(),
                          if (showAnyOs)
                            Text('Total: ${inr(drOs + medOs)}', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13, color: (drOs + medOs) > 0 ? AppColors.danger : AppColors.primaryDeep)),
                        ],
                      ),
                      if (showAnyOs) ...[
                        const SizedBox(height: 8),
                        Row(
                          children: [
                            Expanded(child: _osMiniBox('Dr (SELF)', drOs, AppColors.violet)),
                            const SizedBox(width: 8),
                            Expanded(child: _osMiniBox('Medical Party', medOs, AppColors.accent)),
                          ],
                        ),
                      ],
                      const SizedBox(height: 8),
                      for (final (i, party) in allLinkedParties.indexed)
                        InkWell(
                          onTap: () => context.push('/party/${party.id}'),
                          borderRadius: BorderRadius.circular(8),
                          child: Padding(
                            padding: EdgeInsets.only(top: i == 0 ? 2 : 6, bottom: 2),
                            child: Row(
                              children: [
                                Pill(_isDrSelfParty(party) ? 'Dr' : 'Medical', color: _isDrSelfParty(party) ? AppColors.violet : AppColors.accent),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Text(party.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                                ),
                                if (canSeeOs(party)) ...[
                                  const SizedBox(width: 6),
                                  Text(inr(party.outstanding), style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5, color: party.outstanding > 0 ? AppColors.danger : AppColors.primaryDeep)),
                                ],
                                const SizedBox(width: 4),
                                const Icon(Icons.chevron_right_rounded, size: 17, color: AppColors.textMuted),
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
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
              child: SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: SegmentedButton<int>(
                  segments: const [
                    ButtonSegment(value: 0, label: Text('Month Biz')),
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

          if (_tab == 0) ..._buildOverviewAndMonthBiz(context, d, biz, bizAsync.isLoading),
          if (_tab == 1) ..._buildProductHistory(context, biz, partyById, orderableParties, bizAsync.isLoading),
          if (_tab == 2) ..._build90DayInactive(context, biz, orderableParties, bizAsync.isLoading),
          if (_tab == 3) ..._buildPartyLedger(context, biz, drIdSet, allLinkedParties, bizAsync.isLoading),
          if (_tab == 4) ...[
            SliverToBoxAdapter(child: SectionHeader('Visit history', action: 'See all', onAction: () => context.push('/visits?doctorId=${widget.id}'))),
            AsyncSliver(
              value: visits,
              builder: (list) => list.isEmpty
                  ? const SliverToBoxAdapter(child: EmptyState(icon: Icons.event_busy_rounded, title: 'No visits recorded'))
                  : SliverList.builder(
                      itemCount: list.length.clamp(0, 20),
                      itemBuilder: (_, i) => Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 10), child: VisitTimelineTile(visit: list[i], first: i == 0).stagger(i)),
                    ),
            ),
          ],
        ],
      ],
    );
  }

  Widget _osMiniBox(String label, double amt, Color color) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.06),
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: color.withValues(alpha: 0.2)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(label, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: color)),
            const SizedBox(height: 2),
            Text(inr(amt), style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5, color: amt > 0 ? AppColors.danger : AppColors.primaryDeep)),
          ],
        ),
      );

  Future<void> _pickAndPlaceOrder(BuildContext context, List<Party> parties, {String? productId}) async {
    final prodQuery = (productId != null && productId.isNotEmpty) ? '&productId=$productId' : '';
    if (parties.length == 1) {
      context.push('/order/new?partyId=${parties.first.id}$prodQuery');
      return;
    }
    final picked = await showPickerSheet<Party>(
      context,
      title: 'Place order for',
      items: parties,
      label: (p) => p.name,
      subtitle: (p) => '${_isDrSelfParty(p) ? 'Dr SELF' : 'Medical party'} · ${p.areaName} · O/S ${inr(p.outstanding)}',
    );
    if (picked != null && context.mounted) {
      context.push('/order/new?partyId=${picked.id}$prodQuery');
    }
  }

  List<Widget> _buildOverviewAndMonthBiz(BuildContext context, Doctor d, _DocBizData biz, bool loading) {
    final byMonth = <String, ({int count, double total})>{};
    for (final o in biz.orders) {
      if (o.status == OrderStatus.cancelled || o.isReturn) continue;
      final dt = o.billedAt ?? o.createdAt;
      final mk = '${dt.year}-${dt.month.toString().padLeft(2, '0')}';
      final cur = byMonth[mk] ?? (count: 0, total: 0.0);
      byMonth[mk] = (count: cur.count + 1, total: cur.total + o.roundedTotal);
    }
    final months = byMonth.keys.toList()..sort((a, b) => b.compareTo(a));
    final visibleMonths = months.take(12).toList();
    final totalBiz = visibleMonths.fold<double>(0, (s, mk) => s + byMonth[mk]!.total);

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
                    const Icon(Icons.bar_chart_rounded, size: 17, color: AppColors.primaryDeep),
                    const SizedBox(width: 6),
                    const Text('MONTH-WISE BIZ', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep, letterSpacing: 0.8)),
                    const Spacer(),
                    if (months.isNotEmpty)
                      Pill(inrCompact(totalBiz), color: AppColors.primaryDeep),
                  ],
                ),
                const SizedBox(height: 12),
                if (loading)
                  const Padding(padding: EdgeInsets.symmetric(vertical: 16), child: Center(child: CircularProgressIndicator(strokeWidth: 2)))
                else if (months.isEmpty)
                  const Padding(padding: EdgeInsets.symmetric(vertical: 8), child: Text('No billed orders yet across linked parties.', style: TextStyle(color: AppColors.textMuted, fontSize: 13.5)))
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
                          inside: BorderSide(color: AppColors.line.withValues(alpha: 0.7), width: 0.8),
                        ),
                        defaultVerticalAlignment: TableCellVerticalAlignment.middle,
                        children: [
                          TableRow(
                            decoration: const BoxDecoration(color: AppColors.primarySoft),
                            children: const [
                              Padding(
                                padding: EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                                child: Text('Month', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                              ),
                              Padding(
                                padding: EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                                child: Text('Business', textAlign: TextAlign.right, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                              ),
                            ],
                          ),
                          for (final (idx, mk) in visibleMonths.indexed)
                            TableRow(
                              decoration: BoxDecoration(color: idx.isEven ? Colors.white : const Color(0xFFF8FAFC)),
                              children: [
                                Padding(
                                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                                  child: Text(fmtMonth(DateTime.parse('$mk-01')), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14.5, color: AppColors.text)),
                                ),
                                Padding(
                                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                                  child: Text(inrCompact(byMonth[mk]!.total), textAlign: TextAlign.right, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: AppColors.text, fontFeatures: [FontFeature.tabularFigures()])),
                                ),
                              ],
                            ),
                          if (visibleMonths.length > 1)
                            TableRow(
                              decoration: BoxDecoration(color: AppColors.primarySoft.withValues(alpha: 0.65)),
                              children: [
                                const Padding(
                                  padding: EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                                  child: Text('Total', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5, color: AppColors.primaryDeep)),
                                ),
                                Padding(
                                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                                  child: Text(inrCompact(totalBiz), textAlign: TextAlign.right, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15.5, color: AppColors.primaryDeep, fontFeatures: [FontFeature.tabularFigures()])),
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
            child: Column(children: [
              _info(Icons.phone_iphone_rounded, 'Mobile', d.mobile),
              _info(Icons.alternate_email_rounded, 'Email', d.email),
              _info(Icons.location_on_outlined, 'Address', d.address),
              _info(Icons.pin_drop_outlined, 'Location', d.location),
              _info(Icons.cake_outlined, 'Birthdate', d.birthDate == null ? '' : fmtDate(d.birthDate)),
              _info(Icons.favorite_outline_rounded, 'Anniversary', d.anniversaryDate == null ? '' : fmtDate(d.anniversaryDate)),
              _info(Icons.event_repeat_rounded, 'Call schedule', d.callScheduleSummary),
              _info(Icons.schedule_rounded, 'Call note', d.callNote),
              _info(Icons.schedule_rounded, 'Last visit', d.lastVisitAt == null ? 'Never' : fmtDateTime(d.lastVisitAt)),
            ]),
          ),
        ),
      ),
      if (d.certificatePhoto.isNotEmpty || d.letterheadPhoto.isNotEmpty) ...[
        const SliverToBoxAdapter(child: SectionHeader('Documents')),
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Row(children: [
              if (d.certificatePhoto.isNotEmpty) Expanded(child: _docPhotoCard(context, 'Certificate', d.certificatePhoto)),
              if (d.certificatePhoto.isNotEmpty && d.letterheadPhoto.isNotEmpty) const SizedBox(width: 12),
              if (d.letterheadPhoto.isNotEmpty) Expanded(child: _docPhotoCard(context, 'Letterhead', d.letterheadPhoto)),
            ]),
          ),
        ),
      ],
    ];
  }

  List<_ProdHistGroup> _extractProductGroups(_DocBizData biz, Map<String, Party> partyById) {
    final map = <String, _ProdHistGroup>{};
    final seenEntry = <String>{};

    void addEntry(String pid, String pName, DateTime dt, int qty, int free, double rate, String partyName) {
      if (pid.isEmpty) return;
      final dedupeKey = '${pid}_${dt.year}-${dt.month}-${dt.day}_${qty}_${free}_${rate.toStringAsFixed(2)}_$partyName';
      if (!seenEntry.add(dedupeKey)) return;
      final g = map.putIfAbsent(pid, () => _ProdHistGroup(productId: pid, productName: pName));
      g.entries.add((date: dt, qty: qty, free: free, rate: rate, partyName: partyName));
    }

    for (final o in biz.orders) {
      if (o.status == OrderStatus.cancelled || o.isReturn) continue;
      final dt = o.billedAt ?? o.createdAt;
      for (final it in o.items) {
        addEntry(it.productId, it.productName, dt, it.qty, it.free, it.rate, o.partyName);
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
    list.sort((a, b) => a.productName.toLowerCase().compareTo(b.productName.toLowerCase()));
    return list;
  }

  List<Widget> _buildProductHistory(BuildContext context, _DocBizData biz, Map<String, Party> partyById, List<Party> orderableParties, bool loading) {
    if (loading) return const [SliverToBoxAdapter(child: ShimmerList(count: 3))];
    final groups = _extractProductGroups(biz, partyById);
    if (groups.isEmpty) {
      return const [SliverToBoxAdapter(child: EmptyState(icon: Icons.inventory_2_outlined, title: 'No product sale history'))];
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
              onTap: orderableParties.isEmpty ? null : () => _pickAndPlaceOrder(context, orderableParties, productId: g.productId),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                    decoration: BoxDecoration(
                      color: AppColors.primarySoft,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: AppColors.primary.withValues(alpha: 0.25)),
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            g.productName,
                            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14, color: AppColors.primaryDeep),
                          ),
                        ),
                        if (orderableParties.isNotEmpty) const Icon(Icons.replay_rounded, size: 18, color: AppColors.primaryDeep),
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
                          inside: BorderSide(color: AppColors.line.withValues(alpha: 0.7), width: 0.8),
                        ),
                        defaultVerticalAlignment: TableCellVerticalAlignment.middle,
                        children: [
                          const TableRow(
                            decoration: BoxDecoration(color: Color(0xFFF1F5F9)),
                            children: [
                              Padding(
                                padding: EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                                child: Text('Date', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: AppColors.textSecondary)),
                              ),
                              Padding(
                                padding: EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                                child: Text('Qty', textAlign: TextAlign.center, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: AppColors.textSecondary)),
                              ),
                              Padding(
                                padding: EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                                child: Text('Rate', textAlign: TextAlign.right, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: AppColors.textSecondary)),
                              ),
                            ],
                          ),
                          for (final (idx, e) in rows.indexed)
                            TableRow(
                              decoration: BoxDecoration(color: idx.isEven ? Colors.white : const Color(0xFFF8FAFC)),
                              children: [
                                Padding(
                                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(fmtDateShort(e.date), style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, fontFeatures: [FontFeature.tabularFigures()])),
                                      if (e.partyName.isNotEmpty)
                                        Text(e.partyName, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 10.5, color: AppColors.textMuted)),
                                    ],
                                  ),
                                ),
                                Padding(
                                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                                  child: Text(
                                    '${e.qty}${e.free > 0 ? '+${e.free}' : ''}',
                                    textAlign: TextAlign.center,
                                    style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, fontFeatures: [FontFeature.tabularFigures()]),
                                  ),
                                ),
                                Padding(
                                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                                  child: Text(
                                    inr(e.rate),
                                    textAlign: TextAlign.right,
                                    style: TextStyle(
                                      fontSize: 12.5,
                                      fontWeight: FontWeight.w800,
                                      color: idx == 0 ? AppColors.primaryDeep : AppColors.text,
                                      fontFeatures: const [FontFeature.tabularFigures()],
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

  List<Widget> _build90DayInactive(BuildContext context, _DocBizData biz, List<Party> orderableParties, bool loading) {
    if (loading) return const [SliverToBoxAdapter(child: ShimmerList(count: 3))];
    final groups = _extractProductGroups(biz, const {});
    final cutoff = DateTime.now().subtract(const Duration(days: 90));
    final inactive = groups.where((g) => g.entries.isNotEmpty && g.entries.first.date.isBefore(cutoff)).toList();
    if (inactive.isEmpty) {
      return const [
        SliverToBoxAdapter(
          child: EmptyState(icon: Icons.check_circle_outline_rounded, title: 'No products inactive > 90 days', message: 'All previously ordered products were ordered within the last 90 days.'),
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
              onTap: orderableParties.isNotEmpty ? () => context.push('/order/new?partyId=${orderableParties.first.id}&productId=${g.productId}') : null,
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(g.productName, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                        const SizedBox(height: 2),
                        Text(
                          'Last ${fmtDateShort(last.date)} · ${last.qty}${last.free > 0 ? '+${last.free}' : ''} @ ${inr(last.rate)}',
                          style: const TextStyle(color: AppColors.textMuted, fontSize: 12),
                        ),
                      ],
                    ),
                  ),
                  Pill('${daysAgo}d ago', color: AppColors.danger, icon: Icons.schedule_rounded),
                ],
              ),
            ),
          );
        },
      ),
    ];
  }

  List<Widget> _buildPartyLedger(BuildContext context, _DocBizData biz, Set<String> drIdSet, List<Party> allLinked, bool loading) {
    if (loading) return const [SliverToBoxAdapter(child: ShimmerList(count: 3))];

    final entries = <({DateTime date, String title, String partyName, String partyId, bool isDr, double debit, double credit, String status})>[];
    for (final o in biz.orders) {
      if (o.status == OrderStatus.cancelled || !o.status.isSold) continue;
      final isDr = drIdSet.contains(o.partyId);
      entries.add((
        date: o.billedAt ?? o.createdAt,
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
              ChoiceChip(label: const Text('Both Dr & Medical'), selected: _ledgerFilter == 'all', onSelected: (_) => setState(() => _ledgerFilter = 'all')),
              ChoiceChip(label: const Text('Dr only'), selected: _ledgerFilter == 'dr', onSelected: (_) => setState(() => _ledgerFilter = 'dr')),
              ChoiceChip(label: const Text('Medical only'), selected: _ledgerFilter == 'medical', onSelected: (_) => setState(() => _ledgerFilter = 'medical')),
            ],
          ),
        ),
      ),
      if (filtered.isEmpty)
        const SliverToBoxAdapter(child: EmptyState(icon: Icons.account_balance_outlined, title: 'No ledger entries'))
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
                    Pill(e.isDr ? 'Dr' : 'Medical', color: e.isDr ? AppColors.violet : AppColors.accent),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(e.title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
                          Text('${fmtDateShort(e.date)} · ${e.partyName}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5)),
                        ],
                      ),
                    ),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        Text(
                          isDebit ? '+ ${inr(e.debit)}' : '− ${inr(e.credit)}',
                          style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13, color: isDebit ? AppColors.danger : AppColors.primaryDeep),
                        ),
                        Text(e.status, style: const TextStyle(fontSize: 10.5, color: AppColors.textMuted)),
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

  Widget _info(IconData icon, String label, String value) => value.isEmpty
      ? const SizedBox.shrink()
      : Padding(
          padding: const EdgeInsets.symmetric(vertical: 7),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(icon, size: 18, color: AppColors.textMuted),
            const SizedBox(width: 12),
            SizedBox(width: 92, child: Text(label, style: const TextStyle(color: AppColors.textMuted))),
            Expanded(child: Text(value, style: const TextStyle(fontWeight: FontWeight.w600))),
          ]),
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
    final Widget imgWidget = bytes != null ? Image.memory(bytes, fit: BoxFit.cover) : Image.network(src, fit: BoxFit.cover);
    return GlassCard(
      padding: const EdgeInsets.all(10),
      onTap: () => showDialog<void>(
        context: context,
        builder: (ctx) => Dialog(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 8, 4),
              child: Row(children: [
                Text(label, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                const Spacer(),
                IconButton(onPressed: () => Navigator.pop(ctx), icon: const Icon(Icons.close_rounded)),
              ]),
            ),
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 520),
              child: InteractiveViewer(child: bytes != null ? Image.memory(bytes, fit: BoxFit.contain) : Image.network(src, fit: BoxFit.contain)),
            ),
            const SizedBox(height: 12),
          ]),
        ),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(label, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5)),
        const SizedBox(height: 8),
        ClipRRect(borderRadius: BorderRadius.circular(10), child: SizedBox(height: 110, width: double.infinity, child: imgWidget)),
      ]),
    );
  }
}

class _ProdHistGroup {
  final String productId;
  final String productName;
  final List<({DateTime date, int qty, int free, double rate, String partyName})> entries = [];
  _ProdHistGroup({required this.productId, required this.productName});
}

class VisitTimelineTile extends StatelessWidget {
  const VisitTimelineTile({super.key, required this.visit, this.first = false, this.showDoctor = false});
  final Visit visit;
  final bool first;
  final bool showDoctor;
  @override
  Widget build(BuildContext context) => GlassCard(
        padding: const EdgeInsets.all(14),
        onTap: showDoctor && visit.doctorId.isNotEmpty ? () => context.push('/doctor/${visit.doctorId}') : null,
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Column(children: [
            Container(
              width: 12,
              height: 12,
              decoration: BoxDecoration(shape: BoxShape.circle, gradient: first ? AppColors.primaryGradient : null, color: first ? null : AppColors.textMuted),
            ),
          ]),
          const SizedBox(width: 14),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(child: Text(showDoctor ? visit.doctorName : fmtDate(visit.visitAt), style: const TextStyle(fontWeight: FontWeight.w700))),
                Text(showDoctor ? fmtDateTime(visit.visitAt) : fmtTime(visit.visitAt), style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
              ]),
              if (showDoctor) Text(visit.areaName, style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
              if (visit.note.isNotEmpty) ...[const SizedBox(height: 6), Text(visit.note)],
              const SizedBox(height: 6),
              Wrap(spacing: 6, runSpacing: 4, children: [
                Pill(visit.mrName, color: AppColors.accent, icon: Icons.person_rounded),
                if (visit.isOtherDoctor) const Pill('Other DR', color: AppColors.gold),
                for (final p in visit.productsDetailed) Pill(p, color: AppColors.violet),
              ]),
            ]),
          ),
        ]),
      );
}
