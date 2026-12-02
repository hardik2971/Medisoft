import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:share_plus/share_plus.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/business_widgets.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

final _partyHistoryProvider = StreamProvider.autoDispose.family<List<Map<String, dynamic>>, String>((ref, id) => ref.watch(repoProvider).partyHistory(id));
final _partyPaymentsProvider = StreamProvider.autoDispose.family<List<Payment>, String>((ref, id) => ref.watch(repoProvider).payments(id));
final _partyOrdersProvider = StreamProvider.autoDispose.family<List<SalesOrder>, String>((ref, id) {
  final now = DateTime.now();
  // MRs may only read their own orders (security rules), so scope the query for them.
  return ref.watch(repoProvider).orders(partyId: id, mrId: ref.watch(scopeMrIdProvider), from: DateTime(now.year - 1, now.month, now.day), to: now);
});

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
    final party = ref.watch(partyProvider(widget.id));
    final p = party.value;
    return PremiumPage(
      title: p?.name ?? 'Party',
      subtitle: p == null ? null : '${p.partyType} · ${p.areaName}',
      actions: [
        if (p != null) IconButton(tooltip: 'Share outstanding', icon: const Icon(Icons.ios_share_rounded), onPressed: () => shareOutstanding(p)),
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
          if (_tab == 1) _ordersTab(),
          if (_tab == 2) _paymentsTab(),
        ],
      ],
    );
  }

  /// "Product last history → click & update": each product the party bought, tap to re-order with that qty.
  Widget _historyTab(Party p) => AsyncSliver(
        value: ref.watch(_partyHistoryProvider(widget.id)),
        builder: (rows) => rows.isEmpty
            ? const SliverToBoxAdapter(child: EmptyState(icon: Icons.inventory_2_outlined, title: 'No purchase history yet'))
            : SliverList.builder(
                itemCount: rows.length,
                itemBuilder: (_, i) {
                  final r = rows[i];
                  final entries = List<Map>.from(r['entries'] ?? const []);
                  final last = entries.isEmpty ? null : entries.first;
                  return Padding(
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                    child: GlassCard(
                      padding: const EdgeInsets.all(14),
                      onTap: () => context.push('/order/new?partyId=${p.id}&productId=${r['productId']}'),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Row(children: [
                          Expanded(child: Text('${r['productName']}', style: const TextStyle(fontWeight: FontWeight.w700))),
                          const Icon(Icons.replay_rounded, size: 18, color: AppColors.primary),
                        ]),
                        const SizedBox(height: 8),
                        Wrap(spacing: 6, runSpacing: 6, children: [
                          for (final e in entries.take(5))
                            Pill('${fmtDateShort((e['date'] as Timestamp?)?.toDate())} · ${e['qty']}${(e['free'] ?? 0) > 0 ? '+${e['free']}' : ''} @ ₹${e['rate']}',
                                color: identical(e, last) ? AppColors.primary : AppColors.textMuted),
                        ]),
                      ]),
                    ).stagger(i),
                  );
                },
              ),
      );

  Widget _ordersTab() => AsyncSliver(
        value: ref.watch(_partyOrdersProvider(widget.id)),
        builder: (list) => list.isEmpty
            ? const SliverToBoxAdapter(child: EmptyState(icon: Icons.receipt_long_outlined, title: 'No orders yet'))
            : SliverList.builder(itemCount: list.length, itemBuilder: (_, i) => Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 10), child: OrderTile(order: list[i]).stagger(i))),
      );

  Widget _paymentsTab() => AsyncSliver(
        value: ref.watch(_partyPaymentsProvider(widget.id)),
        builder: (list) => list.isEmpty
            ? const SliverToBoxAdapter(child: EmptyState(icon: Icons.payments_outlined, title: 'No receipts yet'))
            : SliverList.builder(
                itemCount: list.length,
                itemBuilder: (_, i) => Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                  child: GlassCard(
                    padding: const EdgeInsets.all(14),
                    child: Row(children: [
                      const IconBubble(icon: Icons.south_west_rounded, size: 38),
                      const SizedBox(width: 12),
                      Expanded(child: Text('${list[i].mode}${list[i].reference.isEmpty ? '' : ' · ${list[i].reference}'}\n${fmtDate(list[i].date)}')),
                      Text(inr(list[i].amount), style: const TextStyle(fontWeight: FontWeight.w800, color: AppColors.primary)),
                    ]),
                  ).stagger(i),
                ),
              ),
      );

  /// Amber "awaiting approval" / red "rejected" banner; admins get Approve / Reject buttons.
  Widget _approvalCard(Party p) {
    final isAdmin = ref.watch(currentUserProvider).value?.isAdmin == true;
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
                    style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(48), foregroundColor: AppColors.danger, side: const BorderSide(color: AppColors.danger), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16))),
                    onPressed: () => _approve(p, false),
                    icon: const Icon(Icons.close_rounded),
                    label: const Text('Reject'),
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
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => Padding(
          padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.viewInsetsOf(ctx).bottom + 20),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Text('Receive payment', style: Theme.of(ctx).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
            const SizedBox(height: 16),
            AppField(label: 'Amount', controller: amt, icon: Icons.currency_rupee_rounded, keyboard: const TextInputType.numberWithOptions(decimal: true)),
            SegmentedButton<String>(
              segments: const [ButtonSegment(value: 'Cash', label: Text('Cash')), ButtonSegment(value: 'Cheque', label: Text('Cheque')), ButtonSegment(value: 'UPI', label: Text('UPI/NEFT'))],
              selected: {mode},
              onSelectionChanged: (s) => setS(() => mode = s.first),
            ),
            const SizedBox(height: 14),
            AppField(label: 'Reference / cheque no.', controller: refNo, icon: Icons.tag_rounded),
            GradientButton(label: 'Save receipt', icon: Icons.check_rounded, onPressed: () => Navigator.pop(ctx, true)),
          ]),
        ),
      ),
    );
    if (ok != true) return;
    final a = double.tryParse(amt.text) ?? 0;
    if (a <= 0) return;
    try {
      await ref.read(repoProvider).recordPayment(partyId: p.id, amount: a, mode: mode, reference: refNo.text.trim());
      if (context.mounted) toast(context, 'Receipt of ${inr(a)} saved');
    } catch (e) {
      if (context.mounted) toast(context, friendlyError(e), error: true);
    }
  }
}

Future<void> shareOutstanding(Party p) => SharePlus.instance.share(ShareParams(
      text: 'Dear ${p.name},\n'
          'Your outstanding balance with Mediport Pharma Pvt. Ltd. as on ${fmtDate(DateTime.now())} is *${inr(p.outstanding)}*.\n'
          'Kindly arrange the payment at the earliest.\nThank you.',
      subject: 'Outstanding — ${p.name}',
    ));

class OrderTile extends StatelessWidget {
  const OrderTile({super.key, required this.order, this.showParty = false});
  final SalesOrder order;
  final bool showParty;
  @override
  Widget build(BuildContext context) {
    final color = orderStatusColor(order.status);
    return GlassCard(
      padding: const EdgeInsets.all(14),
      onTap: () => context.push('/order/${order.id}'),
      child: Row(children: [
        Container(
          width: 46,
          height: 46,
          alignment: Alignment.center,
          decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), color: color.withValues(alpha: 0.15)),
          child: Text('#${order.orderNo}', style: TextStyle(color: color, fontWeight: FontWeight.w800, fontSize: 12)),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(showParty ? order.partyName : fmtDateTime(order.createdAt), style: const TextStyle(fontWeight: FontWeight.w700)),
            Text(showParty ? '${fmtDateTime(order.createdAt)} · ${order.mrName}' : '${order.items.length} items · ${order.mrName}', style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
          ]),
        ),
        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Text(inr(order.total), style: const TextStyle(fontWeight: FontWeight.w800)),
          const SizedBox(height: 4),
          Pill(order.status.label.toUpperCase(), color: color),
        ]),
      ]),
    );
  }
}
