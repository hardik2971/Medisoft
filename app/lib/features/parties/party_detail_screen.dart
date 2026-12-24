import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/business_widgets.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

final _partyHistoryProvider = StreamProvider.autoDispose.family<List<Map<String, dynamic>>, String>((ref, id) => ref.watch(repoProvider).partyHistory(id));
final _partyPaymentsProvider = StreamProvider.autoDispose.family<List<Payment>, String>((ref, id) => ref.watch(repoProvider).payments(id));

class PartyDetailScreen extends ConsumerStatefulWidget {
  const PartyDetailScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<PartyDetailScreen> createState() => _PartyDetailScreenState();
}

class _PartyDetailScreenState extends ConsumerState<PartyDetailScreen> {
  int _tab = 0;

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final sc = ref.watch(saleControlsProvider).valueOrNull;
    final party = ref.watch(partyProvider(widget.id));
    final p = party.valueOrNull;
    final showOs = p != null && (sc?.canSeePartyOutstanding(p, me) ?? true);
    return PremiumPage(
      title: p?.name ?? 'Party',
      subtitle: p == null ? null : '${p.partyType} · ${p.areaName}',
      actions: [
        if (p != null && showOs) IconButton(tooltip: 'Share outstanding', icon: const Icon(Icons.ios_share_rounded), onPressed: () => sharePartyOutstanding(ref, p)),
        if (p != null) IconButton(icon: const Icon(Icons.edit_rounded), onPressed: () => context.push('/party/${p.id}/edit')),
      ],
      fab: p == null
          ? null
          : FloatingActionButton.extended(
              backgroundColor: p.canOrder ? null : AppColors.surfaceHigh,
              foregroundColor: p.canOrder ? null : AppColors.textMuted,
              elevation: p.canOrder ? null : 0,
              onPressed: p.canOrder
                  ? () => context.push('/order/new?partyId=${p.id}')
                  : () => toast(context, p.isPending ? 'Orders are blocked until an admin approves this party.' : 'This party was rejected by admin — orders are blocked.', error: true),
              icon: Icon(p.canOrder ? Icons.add_shopping_cart_rounded : Icons.lock_outline_rounded),
              label: const Text('Place order'),
            ),
      slivers: [
        if (party.isLoading) const SliverToBoxAdapter(child: ShimmerList(count: 3, height: 110)),
        if (p != null && !p.canOrder) SliverToBoxAdapter(child: _approvalCard(p)),
        if (p != null) ...[
          if (showOs)
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                child: Container(
                  padding: const EdgeInsets.all(20),
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(26),
                    gradient: p.outstanding > 0 ? AppColors.roseGradient : AppColors.primaryGradient,
                  ),
                  child: Row(children: [
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        const Text('Outstanding', style: TextStyle(color: Colors.white70, fontWeight: FontWeight.w600)),
                        AnimatedCounter(value: p.outstanding, currency: true, style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w800, color: Colors.white)),
                        Text('Last order: ${p.lastOrderAt == null ? 'never' : fmtDate(p.lastOrderAt)}', style: const TextStyle(color: Colors.white70, fontSize: 12)),
                      ]),
                    ),
                    FilledButton.icon(
                      style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: Colors.black87),
                      onPressed: () => _receivePayment(context, p),
                      icon: const Icon(Icons.payments_rounded),
                      label: const Text('Receive'),
                    ),
                  ]),
                ).animate().fadeIn().scale(begin: const Offset(0.96, 0.96)),
              ),
            ),
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
              child: GlassCard(
                child: Wrap(runSpacing: 10, children: [
                  _kv('Contact', '${p.contactPerson} ${p.mobile}'.trim()),
                  _kv('Address', p.address),
                  _kv('Rate', p.rateType.label),
                  _kv('Scheme', p.scheme.isEmpty ? 'None' : p.scheme),
                  _kv('Discount', '${p.discountPct}%'),
                  _kv('GST', p.gstNo),
                  _kv('PAN', p.panNo),
                  _kv('DL 1 / 2', [p.dlNo1, p.dlNo2].where((e) => e.isNotEmpty).join(' / ')),
                  _kv('Doctor', p.relatedDoctorName),
                  _kv('Salesman', p.mrName),
                ]),
              ).stagger(1),
            ),
          ),
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
              child: SegmentedButton<int>(
                segments: const [
                  ButtonSegment(value: 0, label: Text('Last history'), icon: Icon(Icons.history_rounded)),
                  ButtonSegment(value: 1, label: Text('Orders'), icon: Icon(Icons.receipt_long_rounded)),
                  ButtonSegment(value: 2, label: Text('Receipts'), icon: Icon(Icons.payments_outlined)),
                ],
                selected: {_tab},
                onSelectionChanged: (s) => setState(() => _tab = s.first),
              ),
            ),
          ),
          if (_tab == 0) _historyTab(p),
          if (_tab == 1) _ordersTab(me, p),
          if (_tab == 2) _paymentsTab(p),
        ],
      ],
    );
  }

  /// "Product last history → click & update": each product the party bought, tap to re-order with that qty.
  Widget _historyTab(Party p) => AsyncSliver(
        value: ref.watch(_partyHistoryProvider(widget.id)),
        builder: (rows) {
          if (rows.isEmpty) return const SliverToBoxAdapter(child: EmptyState(icon: Icons.inventory_2_outlined, title: 'No purchase history yet'));
          final sorted = [...rows]..sort((a, b) => '${a['productName'] ?? ''}'.toLowerCase().compareTo('${b['productName'] ?? ''}'.toLowerCase()));
          return SliverList.builder(
            itemCount: sorted.length,
            itemBuilder: (_, i) {
              final r = sorted[i];
              final entries = List<Map>.from(r['entries'] ?? const []).take(5).toList();
              return Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                child: GlassCard(
                  padding: const EdgeInsets.all(14),
                  onTap: () => context.push('/order/new?partyId=${p.id}&productId=${r['productId']}'),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                      decoration: BoxDecoration(
                        color: AppColors.primarySoft,
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: AppColors.primary.withValues(alpha: 0.25)),
                      ),
                      child: Row(children: [
                        Expanded(child: Text('${r['productName']}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14, color: AppColors.primaryDeep))),
                        const Icon(Icons.replay_rounded, size: 18, color: AppColors.primaryDeep),
                      ]),
                    ),
                    if (entries.isNotEmpty) ...[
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
                              0: FlexColumnWidth(2.2),
                              1: FlexColumnWidth(1.4),
                              2: FlexColumnWidth(1.8),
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
                              for (final (idx, e) in entries.indexed)
                                TableRow(
                                  decoration: BoxDecoration(color: idx.isEven ? Colors.white : const Color(0xFFF8FAFC)),
                                  children: [
                                    Padding(
                                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                                      child: Text(
                                        fmtDateShort((e['date'] as Timestamp?)?.toDate()),
                                        style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, fontFeatures: [FontFeature.tabularFigures()]),
                                      ),
                                    ),
                                    Padding(
                                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                                      child: Text(
                                        '${e['qty']}${(e['free'] ?? 0) > 0 ? '+${e['free']}' : ''}',
                                        textAlign: TextAlign.center,
                                        style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, fontFeatures: [FontFeature.tabularFigures()]),
                                      ),
                                    ),
                                    Padding(
                                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                                      child: Text(
                                        inr((e['rate'] as num?) ?? 0),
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
                  ]),
                ).stagger(i),
              );
            },
          );
        },
      );

  Widget _ordersTab(AppUser? me, Party p) {
    final partyMr = p.mrName;
    return AsyncSliver(
      value: ref.watch(partyOrdersProvider(widget.id)),
      builder: (list) {
        if (list.isEmpty) return const SliverToBoxAdapter(child: EmptyState(icon: Icons.receipt_long_outlined, title: 'No orders yet'));
        final unpaid = effectiveUnpaidBills(list, p.outstanding);
        final dueById = {for (final u in unpaid) u.order.id: u.due};
        return SliverList.builder(
          itemCount: list.length,
          itemBuilder: (_, i) {
            final o = list[i];
            return Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
              child: OrderTile(order: o, salesmanName: partyMr, dueAmount: dueById[o.id], deliveryOnly: o.isDeliveryOnlyFor(me)).stagger(i),
            );
          },
        );
      },
    );
  }

  Widget _paymentsTab(Party p) => AsyncSliver(
        value: ref.watch(_partyPaymentsProvider(widget.id)),
        builder: (list) => list.isEmpty
            ? const SliverToBoxAdapter(child: EmptyState(icon: Icons.payments_outlined, title: 'No receipts yet'))
            : SliverList.builder(
                itemCount: list.length,
                itemBuilder: (_, i) {
                  final pay = list[i];
                  final statusColor = pay.isPending
                      ? AppColors.warning
                      : pay.isRejected
                          ? AppColors.danger
                          : AppColors.primary;
                  return Padding(
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                    child: GlassCard(
                      padding: const EdgeInsets.all(14),
                      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        IconBubble(icon: pay.isPending ? Icons.hourglass_top_rounded : Icons.south_west_rounded, size: 38),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Wrap(spacing: 6, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
                              Text('${pay.mode}${pay.reference.isEmpty ? '' : ' · ${pay.reference}'}', style: const TextStyle(fontWeight: FontWeight.w700)),
                              if (pay.isPending) Pill('PENDING APPROVAL', color: AppColors.warning),
                              if (pay.isRejected) Pill('REJECTED', color: AppColors.danger),
                            ]),
                            const SizedBox(height: 2),
                            Text(fmtDate(pay.date), style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
                            if (pay.billAllocations.isNotEmpty) ...[
                              const SizedBox(height: 6),
                              Wrap(
                                spacing: 6,
                                runSpacing: 4,
                                children: [for (final b in pay.billAllocations) Pill('${b.billNo} (${inr(b.amount)})', color: AppColors.primaryDeep)],
                              ),
                            ],
                          ]),
                        ),
                        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                          Text(
                            inr(pay.amount),
                            style: TextStyle(
                              fontWeight: FontWeight.w800,
                              color: statusColor,
                              decoration: pay.isRejected ? TextDecoration.lineThrough : null,
                            ),
                          ),
                          if (!pay.isRejected)
                            IconButton(
                              tooltip: 'Share receipt on WhatsApp',
                              visualDensity: VisualDensity.compact,
                              icon: const Icon(Icons.share_rounded, size: 18, color: AppColors.primaryDeep),
                              onPressed: () => sharePaymentReceipt(
                                p,
                                amount: pay.amount,
                                mode: pay.mode,
                                date: pay.date,
                                reference: pay.reference,
                                bills: pay.billAllocations,
                                approval: pay.approval,
                              ),
                            ),
                        ]),
                      ]),
                    ).stagger(i),
                  );
                },
              ),
      );

  /// Amber "awaiting approval" / red "rejected" banner; admins get Approve / Reject buttons.
  Widget _approvalCard(Party p) {
    final isAdmin = ref.watch(currentUserProvider).valueOrNull?.isAdmin == true;
    final color = p.isPending ? AppColors.warning : AppColors.danger;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      child: GlassCard(
        borderColor: color.withValues(alpha: 0.5),
        gradient: LinearGradient(colors: [color.withValues(alpha: 0.14), Colors.white.withValues(alpha: 0.85)], begin: Alignment.topLeft, end: Alignment.bottomRight),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            IconBubble(icon: p.isPending ? Icons.hourglass_top_rounded : Icons.block_rounded, gradient: p.isPending ? AppColors.goldGradient : AppColors.roseGradient, size: 40),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(p.isPending ? 'Awaiting approval' : 'Rejected by admin', style: TextStyle(fontWeight: FontWeight.w800, color: color, fontSize: 15)),
                Text(
                  p.isPending ? 'Rate ${p.rateType.label}${p.scheme.isEmpty ? '' : ' · scheme ${p.scheme}'} needs admin approval. Orders are blocked until then.' : 'Orders cannot be placed for this party.',
                  style: const TextStyle(color: AppColors.textMuted, fontSize: 12.5),
                ),
              ]),
            ),
          ]),
          if (isAdmin) ...[
            const SizedBox(height: 14),
            Row(children: [
              if (p.isPending) ...[
                Expanded(
                  child: OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(46), foregroundColor: AppColors.danger, side: const BorderSide(color: AppColors.danger), backgroundColor: Colors.white, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12))),
                    onPressed: () => _approve(p, false),
                    icon: const Icon(Icons.close_rounded, size: 18),
                    label: const Text('Reject', style: TextStyle(fontWeight: FontWeight.w700)),
                  ),
                ),
                const SizedBox(width: 12),
              ],
              Expanded(flex: 2, child: GradientButton(label: 'Approve', icon: Icons.verified_rounded, onPressed: () => _approve(p, true))),
            ]),
          ],
        ]),
      ).animate().fadeIn().slideY(begin: -0.1),
    );
  }

  Future<void> _approve(Party p, bool ok) async {
    try {
      await ref.read(repoProvider).setPartyApproval(p.id, ok);
      if (mounted) toast(context, ok ? '${p.name} approved' : '${p.name} rejected');
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    }
  }

  Widget _kv(String k, String v) => v.trim().isEmpty
      ? const SizedBox.shrink()
      : Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(width: 90, child: Text(k, style: const TextStyle(color: AppColors.textMuted))),
          Expanded(child: Text(v, style: const TextStyle(fontWeight: FontWeight.w600))),
        ]);

  Future<void> _receivePayment(BuildContext context, Party p) async {
    final amt = TextEditingController(text: p.outstanding > 0 ? p.outstanding.toStringAsFixed(2) : '');
    final refNo = TextEditingController();
    var mode = 'Cash';
    final selectedBills = <String>{};
    final isAdmin = ref.read(currentUserProvider).valueOrNull?.isAdmin == true;
    var requireApproval = !isAdmin;

    final res = await showModalBottomSheet<({double amount, String mode, String reference, bool requireApproval, List<Map<String, dynamic>> billAllocations})>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => Consumer(
        builder: (ctx, sheetRef, _) {
          final orders = sheetRef.watch(partyOrdersProvider(p.id)).valueOrNull ?? const <SalesOrder>[];
          final unpaid = effectiveUnpaidBills(orders, p.outstanding);
          final dueById = {for (final u in unpaid) u.order.id: u};
          return StatefulBuilder(
            builder: (ctx, setS) => ConstrainedBox(
              constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(ctx).height * 0.85),
              child: SingleChildScrollView(
                padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.viewInsetsOf(ctx).bottom + 20),
                child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Text('Receive payment', style: Theme.of(ctx).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
                  const SizedBox(height: 12),
                  if (unpaid.isNotEmpty) ...[
                    Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                      const Text('Select bills (optional)', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                      if (selectedBills.isNotEmpty)
                        TextButton(
                          onPressed: () => setS(() {
                            selectedBills.clear();
                            amt.text = p.outstanding > 0 ? p.outstanding.toStringAsFixed(2) : '';
                          }),
                          child: const Text('Clear bills'),
                        ),
                    ]),
                    Container(
                      constraints: const BoxConstraints(maxHeight: 180),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: AppColors.textMuted.withValues(alpha: 0.25)),
                      ),
                      child: ListView.separated(
                        shrinkWrap: true,
                        itemCount: unpaid.length,
                        separatorBuilder: (_, _) => Divider(height: 1, color: AppColors.textMuted.withValues(alpha: 0.15)),
                        itemBuilder: (_, idx) {
                          final u = unpaid[idx];
                          final picked = selectedBills.contains(u.order.id);
                          var remPool = double.tryParse(amt.text) ?? 0;
                          var allocForRow = 0.0;
                          for (final item in unpaid) {
                            if (!selectedBills.contains(item.order.id) || remPool <= 0.005) continue;
                            final take = remPool < item.due ? ((remPool * 100).round() / 100) : ((item.due * 100).round() / 100);
                            if (item.order.id == u.order.id) {
                              allocForRow = take;
                              break;
                            }
                            remPool = ((remPool - take) * 100).round() / 100;
                          }
                          final remainingDue = ((u.due - allocForRow) * 100).round() / 100;
                          return CheckboxListTile(
                            dense: true,
                            contentPadding: const EdgeInsets.symmetric(horizontal: 10),
                            value: picked,
                            onChanged: (v) => setS(() {
                              if (v == true) {
                                selectedBills.add(u.order.id);
                              } else {
                                selectedBills.remove(u.order.id);
                              }
                              final sum = selectedBills.fold<double>(0, (s, id) => s + (dueById[id]?.due ?? 0));
                              if (selectedBills.isNotEmpty) amt.text = sum.toStringAsFixed(2);
                            }),
                            title: Text('${u.order.invoiceNo} · ${fmtDate(u.order.createdAt)}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                            subtitle: Text('Total ${inr(u.order.total)}${u.order.paidAmount > 0 ? ' · Paid ${inr(u.order.paidAmount)}' : ''}', style: const TextStyle(fontSize: 11.5)),
                            secondary: Column(
                              mainAxisSize: MainAxisSize.min,
                              crossAxisAlignment: CrossAxisAlignment.end,
                              children: [
                                Text('Due ${inr(u.due)}', style: const TextStyle(fontWeight: FontWeight.w800, color: AppColors.danger, fontSize: 12)),
                                if (picked)
                                  Text(
                                    'Rem ${inr(remainingDue < 0 ? 0 : remainingDue)}',
                                    style: TextStyle(fontWeight: FontWeight.w700, color: remainingDue > 0.01 ? AppColors.warning : AppColors.primary, fontSize: 11),
                                  ),
                              ],
                            ),
                          );
                        },
                      ),
                    ),
                    const SizedBox(height: 12),
                  ],
                  AppField(label: 'Amount', controller: amt, icon: Icons.currency_rupee_rounded, keyboard: const TextInputType.numberWithOptions(decimal: true), onChanged: (_) => setS(() {})),
                  SegmentedButton<String>(
                    segments: const [ButtonSegment(value: 'Cash', label: Text('Cash')), ButtonSegment(value: 'Cheque', label: Text('Cheque')), ButtonSegment(value: 'UPI', label: Text('UPI/NEFT'))],
                    selected: {mode},
                    onSelectionChanged: (s) => setS(() => mode = s.first),
                  ),
                  const SizedBox(height: 12),
                  AppField(label: 'Reference / cheque no.', controller: refNo, icon: Icons.tag_rounded),
                  if (isAdmin)
                    SwitchListTile.adaptive(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('Send for Admin approval', style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700)),
                      subtitle: const Text('Bill & balance stay open until approved', style: TextStyle(fontSize: 12)),
                      value: requireApproval,
                      onChanged: (v) => setS(() => requireApproval = v),
                    )
                  else
                    Container(
                      margin: const EdgeInsets.only(bottom: 10),
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(color: AppColors.warning.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(12)),
                      child: const Row(children: [
                        Icon(Icons.hourglass_top_rounded, size: 18, color: AppColors.warning),
                        SizedBox(width: 8),
                        Expanded(child: Text('Submitted for Admin approval — selected bills clear once Admin deposits/approves.', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600))),
                      ]),
                    ),
                  GradientButton(
                    label: 'Save receipt',
                    icon: Icons.check_rounded,
                    onPressed: () {
                      final entered = double.tryParse(amt.text) ?? 0;
                      if (entered <= 0) return;
                      var left = entered;
                      final allocs = <Map<String, dynamic>>[];
                      for (final u in unpaid) {
                        if (!selectedBills.contains(u.order.id) || left <= 0.005) continue;
                        final take = left < u.due ? ((left * 100).round() / 100) : ((u.due * 100).round() / 100);
                        if (take > 0) {
                          allocs.add({'billId': u.order.id, 'billNo': u.order.invoiceNo, 'amount': take});
                          left -= take;
                        }
                      }
                      Navigator.pop(ctx, (amount: entered, mode: mode, reference: refNo.text.trim(), requireApproval: requireApproval, billAllocations: allocs));
                    },
                  ),
                ]),
              ),
            ),
          );
        },
      ),
    );
    if (res == null) return;
    try {
      final out = await ref.read(repoProvider).recordPayment(
            partyId: p.id,
            amount: res.amount,
            mode: res.mode,
            reference: res.reference,
            billAllocations: res.billAllocations,
            requireApproval: isAdmin ? res.requireApproval : true,
          );
      final approval = (out['approval'] as String?) ?? (res.requireApproval ? 'pending' : 'approved');
      final allocModels = res.billAllocations.map((e) => PaymentBillAllocation.fromMap(e)).toList();
      if (!context.mounted) return;
      await showDialog<void>(
        context: context,
        builder: (dctx) => AlertDialog(
          title: Text(approval == 'pending' ? 'Submitted for Approval' : 'Receipt Saved'),
          content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(
              approval == 'pending'
                  ? 'Payment of ${inr(res.amount)} (${res.mode}) recorded for ${p.name} and queued for Admin approval.'
                  : 'Payment of ${inr(res.amount)} (${res.mode}) recorded for ${p.name}.',
            ),
            if (allocModels.isNotEmpty) ...[
              const SizedBox(height: 8),
              Text('Bills: ${allocModels.map((b) => '${b.billNo} (${inr(b.amount)})').join(', ')}', style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
            ],
          ]),
          actions: [
            TextButton(onPressed: () => Navigator.pop(dctx), child: const Text('Close')),
            FilledButton.icon(
              icon: const Icon(Icons.share_rounded, size: 18),
              label: const Text('Share WhatsApp'),
              onPressed: () {
                Navigator.pop(dctx);
                sharePaymentReceipt(
                  p,
                  amount: res.amount,
                  mode: res.mode,
                  date: DateTime.now(),
                  reference: res.reference,
                  bills: allocModels,
                  approval: approval,
                );
              },
            ),
          ],
        ),
      );
    } catch (e) {
      if (context.mounted) toast(context, friendlyError(e), error: true);
    }
  }
}

Future<void> sharePaymentReceipt(
  Party p, {
  required double amount,
  required String mode,
  required DateTime date,
  String reference = '',
  List<PaymentBillAllocation> bills = const [],
  String approval = 'approved',
}) {
  final refPart = reference.trim().isNotEmpty ? ' (Ref: ${reference.trim()})' : '';
  final lines = <String>[
    '*MEDIPORT PHARMA PVT. LTD.*',
    '✅ *Payment Receipt Confirmed*',
    '────────────────────',
    'Party: *${p.name}*',
    'Date: ${fmtDate(date)}',
    'Amount: *${inr(amount)}*',
    'Mode: $mode$refPart',
    if (bills.isNotEmpty) 'Settled Bills:\n${bills.map((b) => '• ${b.billNo} — ${inr(b.amount)}').join('\n')}',
    'Current Outstanding: *${inr(p.outstanding < 0 ? 0 : p.outstanding)}*',
    '────────────────────',
    'Thank you!',
  ];
  return SharePlus.instance.share(ShareParams(text: lines.join('\n'), subject: 'Payment Receipt — ${p.name}'));
}

Future<void> shareOnWhatsApp(String text, {String mobile = '', String? subject}) async {
  final uri = whatsappUri(text, mobile: mobile);
  try {
    final launched = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (launched) return;
  } catch (_) {}
  await SharePlus.instance.share(ShareParams(text: text, subject: subject));
}

String _fmtReminderDue(double due) => due == due.roundToDouble() ? due.toStringAsFixed(1) : due.toStringAsFixed(2);

String buildOutstandingWhatsAppText(Party p, {List<({SalesOrder order, double due})> unpaidBills = const []}) {
  final bal = inr(p.outstanding < 0 ? 0 : p.outstanding);
  final b = StringBuffer()
    ..writeln('...OUTSTANDING PAYMENT REMINDER...')
    ..writeln()
    ..writeln('Dear ${p.name},')
    ..writeln()
    ..writeln('Your total Outstanding Balance as of ${fmtDateDash(DateTime.now())} is $bal');
  if (unpaidBills.isNotEmpty) {
    b.writeln();
    b.writeln('Pending Bills:');
    for (final u in unpaidBills) {
      final o = u.order;
      b.writeln('-------------*-------------');
      b.writeln('Invoice No : ${o.invoiceNo}');
      b.writeln('Date : ${fmtDateDash(o.billedAt ?? o.createdAt)}');
      b.writeln('Due Amount : ${_fmtReminderDue(u.due)}');
    }
    b.writeln('-------------*-------------');
  }
  b.writeln();
  b.writeln('Total pending Amount: $bal rs.');
  b.writeln();
  b.writeln('We kindly request you to clear the pending amount at the earliest.');
  b.writeln();
  b.writeln('Thank you for your continued support.');
  b.writeln();
  b.writeln('Regards,');
  b.write('Mediport Pharma Pvt Ltd');
  return b.toString();
}

Future<void> shareOutstanding(Party p, {List<({SalesOrder order, double due})> unpaidBills = const []}) => shareOnWhatsApp(
      buildOutstandingWhatsAppText(p, unpaidBills: unpaidBills),
      mobile: p.mobile,
      subject: 'Outstanding — ${p.name}',
    );

Future<void> sharePartyOutstanding(WidgetRef ref, Party p) async {
  var orders = ref.read(partyOrdersProvider(p.id)).valueOrNull;
  if (orders == null) {
    try {
      final now = DateTime.now();
      final scope = ref.read(scopeMrIdProvider);
      orders = await ref
          .read(repoProvider)
          .orders(partyId: p.id, mrId: scope, from: DateTime(now.year - 2, now.month, now.day), to: now)
          .first
          .timeout(const Duration(seconds: 3));
    } catch (_) {
      orders = const [];
    }
  }
  final unpaid = effectiveUnpaidBills(orders, p.outstanding);
  await shareOutstanding(p, unpaidBills: unpaid);
}

class OrderTile extends StatelessWidget {
  const OrderTile({super.key, required this.order, this.showParty = false, this.deliveryOnly = false, this.salesmanName, this.dueAmount, this.onTap});
  final SalesOrder order;
  final bool showParty;
  final bool deliveryOnly;
  final String? salesmanName;
  final double? dueAmount;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    final color = orderStatusColor(order.status);
    final hasBill = order.billNo.isNotEmpty;
    final badgeText = hasBill ? order.billNo : '#${order.orderNo}';
    final subPrefix = hasBill ? '#${order.orderNo} · ' : '';
    final mr = (salesmanName?.trim().isNotEmpty == true) ? salesmanName!.trim() : order.mrName;
    return GlassCard(
      padding: const EdgeInsets.all(12),
      onTap: onTap ?? () => context.push('/order/${order.id}'),
      child: Row(children: [
        Container(
          constraints: const BoxConstraints(minWidth: 68, minHeight: 38),
          padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
          alignment: Alignment.center,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(10),
            color: color.withValues(alpha: 0.12),
            border: Border.all(color: color.withValues(alpha: 0.25)),
          ),
          child: Text(
            badgeText,
            maxLines: 1,
            softWrap: false,
            style: TextStyle(color: color, fontWeight: FontWeight.w800, fontSize: 12),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(
              showParty ? order.partyName : fmtDateTime(order.createdAt),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
            ),
            const SizedBox(height: 2),
            Text(
              deliveryOnly
                  ? '$subPrefix${order.items.length} items · ${fmtDateTime(order.createdAt)} · Delivery'
                  : (showParty ? '$subPrefix${fmtDateTime(order.createdAt)} · $mr' : '$subPrefix${order.items.length} items · $mr'),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5),
            ),
          ]),
        ),
        const SizedBox(width: 8),
        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
          if (!deliveryOnly) ...[
            Text(inrCompact(order.roundedTotal), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5)),
            if (dueAmount != null && dueAmount! > 0.01)
              Padding(
                padding: const EdgeInsets.only(top: 2),
                child: Text('Due ${inr(dueAmount!)}', style: const TextStyle(color: AppColors.danger, fontWeight: FontWeight.w700, fontSize: 11)),
              ),
            const SizedBox(height: 4),
          ],
          Pill(order.status.label.toUpperCase(), color: color),
        ]),
      ]),
    );
  }
}
