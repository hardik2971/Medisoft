import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';
import '../parties/party_detail_screen.dart';
import 'settle_outstanding_screen.dart' show showRequestMrCollectionDialog;

/// Outstanding report — salesman-wise, all parties, with clickable bill-wise pending payment history and share per party or group.
class OutstandingScreen extends ConsumerStatefulWidget {
  const OutstandingScreen({super.key, this.showBack = true});
  final bool showBack;
  @override
  ConsumerState<OutstandingScreen> createState() => _OutstandingScreenState();
}

class _OutstandingScreenState extends ConsumerState<OutstandingScreen> {
  final Set<String> _collapsed = {};
  final Set<String> _expandedParties = {};
  String _q = '';
  String? _areaFilter;
  String? _mrFilter;
  bool _sortByName = false;

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final parties = ref.watch(partiesProvider);
    ref.watch(usersProvider);
    final pendingIds = ref.watch(pendingRequestPartyIdsProvider);
    final billCountMap = ref.watch(partyPendingBillCountProvider);
    final sc = ref.watch(saleControlsProvider).valueOrNull;
    final scope = ref.watch(scopeMrIdProvider);
    final seeAllOs = sc?.canViewAllOutstanding(me) ?? (scope == null);
    return PremiumPage(
      title: 'Outstanding',
      subtitle: seeAllOs ? 'All parties balances (salesman-wise)' : 'My party balances',
      showBack: widget.showBack,
      actions: [
        Padding(
          padding: const EdgeInsets.only(right: 6),
          child: FilledButton.icon(
            style: FilledButton.styleFrom(
              backgroundColor: AppColors.primaryDeep,
              foregroundColor: Colors.white,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              minimumSize: const Size(0, 34),
            ),
            onPressed: () => context.push('/outstanding/settle'),
            icon: const Icon(Icons.payments_rounded, size: 16),
            label: const Text('Settle', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800)),
          ),
        ),
      ],
      slivers: [
        AsyncSliver(
          value: parties,
          builder: (all) {
            final allDue = all.where((p) => p.outstanding > 0 && (seeAllOs || p.mrId == scope)).toList();
            if (allDue.isEmpty) return const SliverFillRemaining(hasScrollBody: false, child: EmptyState(icon: Icons.verified_rounded, title: 'All clear!', message: 'No party has an outstanding balance.'));

            final areaOptions = {for (final p in allDue) if (p.areaName.trim().isNotEmpty) p.areaName.trim()}.toList()..sort();
            final mrOptions = {for (final p in allDue) p.mrName.trim().isEmpty ? 'Unassigned' : p.mrName.trim()}.toList()..sort();
            final hasFilter = _q.isNotEmpty || _areaFilter != null || _mrFilter != null;

            final due = allDue.where((p) {
              if (_areaFilter != null && p.areaName.trim() != _areaFilter) return false;
              final pMr = p.mrName.trim().isEmpty ? 'Unassigned' : p.mrName.trim();
              if (_mrFilter != null && pMr != _mrFilter) return false;
              if (_q.isNotEmpty && !'${p.name} ${p.areaName} $pMr'.toLowerCase().contains(_q)) return false;
              return true;
            }).toList()
              ..sort((a, b) => _sortByName ? a.name.toLowerCase().compareTo(b.name.toLowerCase()) : b.outstanding.compareTo(a.outstanding));

            final groups = <String, List<Party>>{};
            for (final p in due) {
              groups.putIfAbsent(p.mrName.trim().isEmpty ? 'Unassigned' : p.mrName.trim(), () => []).add(p);
            }
            final grand = due.fold<double>(0, (s, p) => s + p.outstanding);
            final keys = groups.keys.toList()..sort((a, b) => groups[b]!.fold<double>(0, (s, p) => s + p.outstanding).compareTo(groups[a]!.fold<double>(0, (s, p) => s + p.outstanding)));

            return SliverList.list(children: [
              SearchBox(
                hint: 'Search party, area, salesman',
                onChanged: (v) => setState(() => _q = v.trim().toLowerCase()),
              ),
              SizedBox(
                height: 44,
                child: ListView(
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  children: [
                    Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: FilterChip(
                        avatar: const Icon(Icons.location_on_outlined, size: 15, color: AppColors.primaryDeep),
                        label: Text(_areaFilter ?? 'All areas'),
                        selected: _areaFilter != null,
                        onSelected: areaOptions.isEmpty
                            ? null
                            : (_) async {
                                if (_areaFilter != null) {
                                  setState(() => _areaFilter = null);
                                  return;
                                }
                                final picked = await showPickerSheet<String>(
                                  context,
                                  title: 'Filter by area',
                                  items: areaOptions,
                                  label: (a) => a,
                                  subtitle: (a) => '${allDue.where((p) => p.areaName.trim() == a).length} parties',
                                );
                                if (picked != null && mounted) setState(() => _areaFilter = picked);
                              },
                      ),
                    ),
                    if (mrOptions.length > 1)
                      Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: FilterChip(
                          avatar: const Icon(Icons.badge_outlined, size: 15, color: AppColors.primaryDeep),
                          label: Text(_mrFilter ?? 'All salesmen'),
                          selected: _mrFilter != null,
                          onSelected: (_) async {
                            if (_mrFilter != null) {
                              setState(() => _mrFilter = null);
                              return;
                            }
                            final picked = await showPickerSheet<String>(
                              context,
                              title: 'Filter by salesman',
                              items: mrOptions,
                              label: (m) => m,
                              subtitle: (m) => '${allDue.where((p) => (p.mrName.trim().isEmpty ? 'Unassigned' : p.mrName.trim()) == m).length} parties',
                            );
                            if (picked != null && mounted) setState(() => _mrFilter = picked);
                          },
                        ),
                      ),
                    Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: FilterChip(
                        avatar: const Icon(Icons.sort_rounded, size: 15, color: AppColors.violet),
                        label: Text(_sortByName ? 'Sort: A–Z' : 'Sort: Highest'),
                        selected: _sortByName,
                        onSelected: (v) => setState(() => _sortByName = v),
                      ),
                    ),
                    if (hasFilter)
                      ActionChip(
                        avatar: const Icon(Icons.close_rounded, size: 15),
                        label: const Text('Clear'),
                        onPressed: () => setState(() {
                          _q = '';
                          _areaFilter = null;
                          _mrFilter = null;
                        }),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 8),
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
                      tooltip: 'Share on WhatsApp',
                      icon: const Icon(Icons.ios_share_rounded, color: Colors.white),
                      onPressed: due.isEmpty ? null : () => _shareAll(groups),
                    ),
                  ]),
                ).stagger(0),
              ),
              const SizedBox(height: 12),
              if (due.isEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 24),
                  child: EmptyState(
                    icon: Icons.filter_alt_off_rounded,
                    title: 'No matching parties',
                    message: 'Try clearing the search or area filter.',
                    action: TextButton(
                      onPressed: () => setState(() {
                        _q = '';
                        _areaFilter = null;
                        _mrFilter = null;
                      }),
                      child: const Text('Clear filters'),
                    ),
                  ),
                ),
              for (final (gi, k) in keys.indexed)
                () {
                  final groupExpanded = hasFilter || !_collapsed.contains(k);
                  return Padding(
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
                            AnimatedRotation(turns: groupExpanded ? 0.5 : 0, duration: const Duration(milliseconds: 300), child: const Icon(Icons.expand_more_rounded)),
                          ]),
                          onTap: () => setState(() => _collapsed.contains(k) ? _collapsed.remove(k) : _collapsed.add(k)),
                        ),
                        AnimatedSize(
                          duration: const Duration(milliseconds: 350),
                          curve: Curves.easeOutCubic,
                          child: !groupExpanded
                              ? const SizedBox(width: double.infinity)
                              : Column(children: [
                                  for (final p in groups[k]!)
                                    () {
                                      final pExpanded = _expandedParties.contains(p.id);
                                      final billCount = billCountMap[p.id];
                                      final now = DateTime.now();
                                      final nowDay = DateTime(now.year, now.month, now.day);
                                      final lastDays = p.lastOrderAt == null
                                          ? null
                                          : math.max(0, nowDay.difference(DateTime(p.lastOrderAt!.year, p.lastOrderAt!.month, p.lastOrderAt!.day)).inDays);
                                      return Column(
                                        children: [
                                          Container(
                                            margin: const EdgeInsets.fromLTRB(12, 3, 12, 4),
                                            decoration: BoxDecoration(
                                              color: pExpanded ? AppColors.primarySoft : const Color(0xFFF1F5F9),
                                              borderRadius: BorderRadius.circular(12),
                                              border: Border.all(
                                                color: pExpanded ? AppColors.primary.withValues(alpha: 0.45) : AppColors.line,
                                              ),
                                            ),
                                            child: ListTile(
                                              dense: true,
                                              title: Text(
                                                p.name,
                                                style: TextStyle(
                                                  fontWeight: FontWeight.w800,
                                                  fontSize: 14,
                                                  color: pExpanded ? AppColors.primaryDeep : AppColors.text,
                                                ),
                                              ),
                                              subtitle: Column(
                                                crossAxisAlignment: CrossAxisAlignment.start,
                                                mainAxisSize: MainAxisSize.min,
                                                children: [
                                                  Text(
                                                    '${p.areaName.isNotEmpty ? '${p.areaName} · ' : ''}${lastDays != null ? '${lastDays}d · ' : ''}Tap for bill dues${billCount != null ? (billCount > 0 ? ' · $billCount ${billCount == 1 ? 'pending bill' : 'pending bills'}' : ' · On-account') : ''}',
                                                    style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5),
                                                  ),
                                                  if (pendingIds.contains(p.id))
                                                    Padding(
                                                      padding: const EdgeInsets.only(top: 3),
                                                      child: Container(
                                                        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                                                        decoration: BoxDecoration(
                                                          color: const Color(0xFFFEF3C7),
                                                          borderRadius: BorderRadius.circular(6),
                                                          border: Border.all(color: const Color(0xFFF59E0B).withValues(alpha: 0.45)),
                                                        ),
                                                        child: const Text(
                                                          'Payment request pending',
                                                          style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w800, color: Color(0xFFB45309)),
                                                        ),
                                                      ),
                                                    ),
                                                ],
                                              ),
                                              onTap: () => setState(() => pExpanded ? _expandedParties.remove(p.id) : _expandedParties.add(p.id)),
                                              trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                                                Text(inr(p.outstanding), style: const TextStyle(fontWeight: FontWeight.w800, color: AppColors.danger)),
                                                IconButton(icon: const Icon(Icons.share_rounded, size: 18, color: AppColors.primaryDeep), tooltip: 'Share on WhatsApp', onPressed: () => sharePartyOutstanding(ref, p)),
                                                Icon(pExpanded ? Icons.expand_less_rounded : Icons.expand_more_rounded, size: 18, color: AppColors.textMuted),
                                              ]),
                                            ),
                                          ),
                                          if (pExpanded) _PartyDueBillsPanel(party: p),
                                        ],
                                      );
                                    }(),
                                ]),
                        ),
                      ]),
                    ).stagger(gi + 1),
                  );
                }(),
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
    shareOnWhatsApp(b.toString(), subject: 'Outstanding report');
  }
}

class _PartyDueBillsPanel extends ConsumerWidget {
  const _PartyDueBillsPanel({required this.party});
  final Party party;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final ordersAsync = ref.watch(partyOrdersProvider(party.id));
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 0, 16, 10),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: AppColors.surfaceHigh,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppColors.line),
      ),
      child: ordersAsync.when(
        loading: () => const Padding(padding: EdgeInsets.symmetric(vertical: 8), child: LinearProgressIndicator(minHeight: 2)),
        error: (_, _) => InkWell(
          onTap: () => context.push('/party/${party.id}'),
          child: const Padding(
            padding: EdgeInsets.symmetric(vertical: 4),
            child: Row(children: [
              Expanded(child: Text('View party details & receive payment', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: AppColors.primaryDeep))),
              Icon(Icons.chevron_right_rounded, size: 18, color: AppColors.primaryDeep),
            ]),
          ),
        ),
        data: (orders) {
          final activeFy = ref.watch(activeFyProvider);
          final pendingIds = ref.watch(pendingRequestPartyIdsProvider);
          final partyReqs = ref.watch(pendingRequestsByPartyProvider)[party.id] ?? const <PaymentCollectionRequest>[];
          final unpaid = effectiveUnpaidBills(orders, party.outstanding);
          final saleReturns = orders
              .where((o) => o.isReturn && o.status.isSold && o.total.abs() > 0.01)
              .toList()
            ..sort((a, b) => a.createdAt.compareTo(b.createdAt));
          final now = DateTime.now();
          final nowDay = DateTime(now.year, now.month, now.day);
          int billDaysFor(SalesOrder o) {
            final raw = o.billedAt ?? o.createdAt;
            return math.max(0, nowDay.difference(DateTime(raw.year, raw.month, raw.day)).inDays);
          }

          final maxDays = unpaid.isEmpty ? 0 : unpaid.map((u) => billDaysFor(u.order)).reduce(math.max);
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (pendingIds.contains(party.id) || partyReqs.isNotEmpty) ...[
                Container(
                  margin: const EdgeInsets.only(bottom: 8),
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFEF3C7),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: const Color(0xFFF59E0B).withValues(alpha: 0.45)),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.pending_actions_rounded, size: 16, color: Color(0xFFB45309)),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          partyReqs.isNotEmpty
                              ? 'Payment request pending · ${partyReqs.first.fromMrName} → ${partyReqs.first.toMrName} (${inr(partyReqs.first.amount)})'
                              : 'Payment request pending',
                          style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: Color(0xFF92400E)),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
              SizedBox(
                width: double.infinity,
                child: Wrap(
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 8,
                  runSpacing: 6,
                  children: [
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          unpaid.isEmpty ? 'No bill breakdown available' : 'Pending bills (${unpaid.length})',
                          style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted),
                        ),
                        if (unpaid.isNotEmpty) ...[
                          const SizedBox(width: 6),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                            decoration: BoxDecoration(
                              color: AppColors.danger.withValues(alpha: 0.12),
                              borderRadius: BorderRadius.circular(6),
                            ),
                            child: Text(
                              '${maxDays}d',
                              style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w800, color: AppColors.danger),
                            ),
                          ),
                        ],
                      ],
                    ),
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        InkWell(
                          onTap: () => showRequestMrCollectionDialog(context, ref, party),
                          borderRadius: BorderRadius.circular(8),
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                            decoration: BoxDecoration(
                              color: const Color(0xFFFEF3C7),
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(color: const Color(0xFFF59E0B).withValues(alpha: 0.45)),
                            ),
                            child: const Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Icon(Icons.send_rounded, size: 12, color: Color(0xFFB45309)),
                                SizedBox(width: 4),
                                Text('Request MR', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: Color(0xFF92400E))),
                              ],
                            ),
                          ),
                        ),
                        InkWell(
                          onTap: () => context.push('/outstanding/settle?partyId=${party.id}'),
                          borderRadius: BorderRadius.circular(8),
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                            decoration: BoxDecoration(
                              color: AppColors.primaryDeep,
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: const Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Icon(Icons.payments_rounded, size: 12, color: Colors.white),
                                SizedBox(width: 4),
                                Text('Settle', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: Colors.white)),
                              ],
                            ),
                          ),
                        ),
                        InkWell(
                          onTap: () => context.push('/party/${party.id}'),
                          borderRadius: BorderRadius.circular(8),
                          child: const Padding(
                            padding: EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text('Open party', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppColors.primaryDeep)),
                                SizedBox(width: 2),
                                Icon(Icons.open_in_new_rounded, size: 13, color: AppColors.primaryDeep),
                              ],
                            ),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              if (unpaid.isNotEmpty) ...[
                const SizedBox(height: 8),
                ClipRRect(
                  borderRadius: BorderRadius.circular(12),
                  child: Container(
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: AppColors.line),
                    ),
                    child: Table(
                      columnWidths: const {
                        0: IntrinsicColumnWidth(),
                        1: IntrinsicColumnWidth(),
                        2: IntrinsicColumnWidth(),
                        3: FlexColumnWidth(),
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
                              padding: EdgeInsets.symmetric(horizontal: 8, vertical: 8),
                              child: Text('Date', maxLines: 1, softWrap: false, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                            ),
                            Padding(
                              padding: EdgeInsets.symmetric(horizontal: 8, vertical: 8),
                              child: Text('Bill No.', maxLines: 1, softWrap: false, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                            ),
                            Padding(
                              padding: EdgeInsets.symmetric(horizontal: 6, vertical: 8),
                              child: Text('Days', maxLines: 1, softWrap: false, textAlign: TextAlign.center, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                            ),
                            Padding(
                              padding: EdgeInsets.symmetric(horizontal: 8, vertical: 8),
                              child: Text('Amount', maxLines: 1, softWrap: false, textAlign: TextAlign.right, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                            ),
                          ],
                        ),
                        for (final (idx, u) in unpaid.indexed)
                          () {
                            final o = u.order;
                            final dt = fmtDateShort(o.billedAt ?? o.createdAt);
                            final days = billDaysFor(o);
                            final adj = ((o.total - u.due) * 100).round() / 100;
                            void openBill() => context.push('/order/${o.id}');
                            return TableRow(
                              decoration: BoxDecoration(color: idx.isEven ? Colors.white : const Color(0xFFF8FAFC)),
                              children: [
                                TableRowInkWell(
                                  onTap: openBill,
                                  child: Padding(
                                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 9),
                                    child: Text(dt, maxLines: 1, softWrap: false, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: AppColors.textSecondary, fontFeatures: [FontFeature.tabularFigures()])),
                                  ),
                                ),
                                TableRowInkWell(
                                  onTap: openBill,
                                  child: Padding(
                                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 9),
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Row(
                                          mainAxisSize: MainAxisSize.min,
                                          children: [
                                            Text(
                                              o.invoiceNo,
                                              maxLines: 1,
                                              softWrap: false,
                                              style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep),
                                            ),
                                            if ((o.billedAt ?? o.createdAt).isBefore(activeFy.startDate)) ...[
                                              const SizedBox(width: 5),
                                              Container(
                                                padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                                                decoration: BoxDecoration(
                                                  color: AppColors.warning.withValues(alpha: 0.14),
                                                  borderRadius: BorderRadius.circular(5),
                                                ),
                                                child: const Text('Prev FY', style: TextStyle(fontSize: 9.5, fontWeight: FontWeight.w800, color: AppColors.warning)),
                                              ),
                                            ],
                                          ],
                                        ),
                                        if (adj > 0.01)
                                          ConstrainedBox(
                                            constraints: const BoxConstraints(maxWidth: 130),
                                            child: Text(
                                              o.paidAmount > 0.01
                                                  ? (adj - o.paidAmount > 0.01
                                                      ? 'Bill ${inr(o.total)} · Paid ${inr(o.paidAmount)} · Adj ${inr(adj - o.paidAmount)}'
                                                      : 'Bill ${inr(o.total)} · Paid ${inr(o.paidAmount)}')
                                                  : 'Bill ${inr(o.total)} · Adj ${inr(adj)}',
                                              style: const TextStyle(fontSize: 10.5, color: AppColors.textMuted),
                                            ),
                                          ),
                                      ],
                                    ),
                                  ),
                                ),
                                TableRowInkWell(
                                  onTap: openBill,
                                  child: Padding(
                                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 9),
                                    child: Text(
                                      '${days}d',
                                      textAlign: TextAlign.center,
                                      style: TextStyle(
                                        fontSize: 12,
                                        fontWeight: FontWeight.w800,
                                        color: days >= 30 ? AppColors.danger : AppColors.textSecondary,
                                        fontFeatures: const [FontFeature.tabularFigures()],
                                      ),
                                    ),
                                  ),
                                ),
                                TableRowInkWell(
                                  onTap: openBill,
                                  child: Padding(
                                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 9),
                                    child: Row(
                                      mainAxisAlignment: MainAxisAlignment.end,
                                      children: [
                                        Flexible(
                                          child: FittedBox(
                                            fit: BoxFit.scaleDown,
                                            alignment: Alignment.centerRight,
                                            child: Text(
                                              inr(u.due),
                                              maxLines: 1,
                                              softWrap: false,
                                              textAlign: TextAlign.right,
                                              style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: AppColors.danger, fontFeatures: [FontFeature.tabularFigures()]),
                                            ),
                                          ),
                                        ),
                                        const SizedBox(width: 2),
                                        const Icon(Icons.chevron_right_rounded, size: 15, color: AppColors.textMuted),
                                      ],
                                    ),
                                  ),
                                ),
                              ],
                            );
                          }(),
                        if (unpaid.length > 1)
                          TableRow(
                            decoration: BoxDecoration(color: AppColors.primarySoft.withValues(alpha: 0.65)),
                            children: [
                              const Padding(
                                padding: EdgeInsets.symmetric(horizontal: 8, vertical: 9),
                                child: Text('Total', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                              ),
                              Padding(
                                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 9),
                                child: Text('${unpaid.length} bills', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppColors.primaryDeep)),
                              ),
                              Padding(
                                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 9),
                                child: Text('${maxDays}d', textAlign: TextAlign.center, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: AppColors.danger)),
                              ),
                              Padding(
                                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 9),
                                child: Text(
                                  inr(unpaid.fold<double>(0, (s, u) => s + u.due)),
                                  textAlign: TextAlign.right,
                                  style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w900, color: AppColors.primaryDeep, fontFeatures: [FontFeature.tabularFigures()]),
                                ),
                              ),
                            ],
                          ),
                      ],
                    ),
                  ),
                ),
              ],
              if (saleReturns.isNotEmpty) ...[
                const SizedBox(height: 8),
                Container(
                  decoration: BoxDecoration(
                    color: AppColors.violet.withValues(alpha: 0.05),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: AppColors.violet.withValues(alpha: 0.3)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Padding(
                        padding: const EdgeInsets.fromLTRB(10, 7, 10, 6),
                        child: Row(
                          children: [
                            const Icon(Icons.assignment_return_outlined, size: 14, color: AppColors.violet),
                            const SizedBox(width: 5),
                            Text(
                              'Sale Returns (${saleReturns.length})',
                              style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.violet),
                            ),
                            const Spacer(),
                            Text(
                              '-${inr(saleReturns.fold<double>(0, (s, r) => s + r.total.abs()))}',
                              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w900, color: AppColors.violet, fontFeatures: [FontFeature.tabularFigures()]),
                            ),
                          ],
                        ),
                      ),
                      const Divider(height: 1),
                      for (final ret in saleReturns)
                        InkWell(
                          onTap: () => context.push('/order/${ret.id}'),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                            child: Row(
                              children: [
                                Text(
                                  fmtDateShort(ret.billedAt ?? ret.createdAt),
                                  style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: AppColors.textSecondary, fontFeatures: [FontFeature.tabularFigures()]),
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Wrap(
                                    spacing: 6,
                                    runSpacing: 2,
                                    crossAxisAlignment: WrapCrossAlignment.center,
                                    children: [
                                      Text(
                                        'Return ${ret.invoiceNo}',
                                        style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: AppColors.violet),
                                      ),
                                      if (ret.cnMode == 'manual' && ret.cnAvailable > 0.01)
                                        Container(
                                          padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                                          decoration: BoxDecoration(
                                            color: AppColors.violet.withValues(alpha: 0.14),
                                            borderRadius: BorderRadius.circular(5),
                                          ),
                                          child: Text(
                                            'Open CN ${inr(ret.cnAvailable)}',
                                            style: const TextStyle(fontSize: 9.5, fontWeight: FontWeight.w800, color: AppColors.violet),
                                          ),
                                        ),
                                    ],
                                  ),
                                ),
                                Text(
                                  '-${inr(ret.total.abs())}',
                                  style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: AppColors.violet, fontFeatures: [FontFeature.tabularFigures()]),
                                ),
                                const SizedBox(width: 2),
                                const Icon(Icons.chevron_right_rounded, size: 15, color: AppColors.violet),
                              ],
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ],
          );
        },
      ),
    );
  }
}
