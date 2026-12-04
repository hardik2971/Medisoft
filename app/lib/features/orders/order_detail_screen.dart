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
import 'invoice_pdf.dart';

class OrderDetailScreen extends ConsumerStatefulWidget {
  const OrderDetailScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<OrderDetailScreen> createState() => _OrderDetailScreenState();
}

class _OrderDetailScreenState extends ConsumerState<OrderDetailScreen> {
  bool _busy = false;
  bool _pdfBusy = false;

  @override
  Widget build(BuildContext context) {
    final order = ref.watch(orderProvider(widget.id));
    final me = ref.watch(currentUserProvider).value;
    final o = order.value;
    final isAdmin = me?.isAdmin == true;
    final next = o?.status.next;
    final canCancel = o != null && isAdmin && o.status != OrderStatus.cancelled && o.status != OrderStatus.delivered;

    return PremiumPage(
      title: o == null ? 'Order' : 'Order #${o.orderNo}',
      subtitle: o == null ? null : '${o.billNo.isEmpty ? '' : 'Bill ${o.billNo} · '}${fmtDateTime(o.createdAt)}',
      actions: [
        if (o != null) IconButton(icon: const Icon(Icons.ios_share_rounded), onPressed: () => _share(o)),
        if (o != null && o.status == OrderStatus.pending) IconButton(icon: const Icon(Icons.edit_rounded), onPressed: () => context.push('/order/new', extra: o)),
      ],
      bottom: o == null || !isAdmin || (next == null && !canCancel)
          ? null
          : SafeArea(
              minimum: const EdgeInsets.fromLTRB(16, 0, 16, 12),
              child: Row(children: [
                if (canCancel)
                  Expanded(
                    child: OutlinedButton.icon(
                      style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(56), foregroundColor: AppColors.danger, side: const BorderSide(color: AppColors.danger), backgroundColor: Colors.white, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18))),
                      onPressed: _busy ? null : () => _cancel(o),
                      icon: const Icon(Icons.close_rounded),
                      label: const Text('Cancel'),
                    ),
                  ),
                if (canCancel && next != null) const SizedBox(width: 12),
                if (next != null) Expanded(flex: 2, child: GradientButton(label: _nextLabel(next), icon: orderStatusIcon(next), loading: _busy, onPressed: () => _advance(o, next))),
              ]),
            ),
      slivers: [
        if (order.isLoading) const SliverToBoxAdapter(child: ShimmerList(count: 4)),
        if (o != null) ...[
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: GlassCard(
                onTap: () => context.push('/party/${o.partyId}'),
                child: Row(children: [
                  Avatar(name: o.partyName, gradient: AppColors.primaryGradient, heroTag: 'party-${o.partyId}'),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(o.partyName, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                      Text('${o.areaName} · ${o.mrName}', style: const TextStyle(color: AppColors.textMuted)),
                    ]),
                  ),
                  Pill(o.status.label.toUpperCase(), color: orderStatusColor(o.status)),
                ]),
              ).animate().fadeIn().slideY(begin: 0.1),
            ),
          ),

          // ---------------- Delivery flow stepper
          const SliverToBoxAdapter(child: SectionHeader('Order progress')),
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: GlassCard(child: _OrderStepper(order: o)).animate().fadeIn(delay: 100.ms).slideY(begin: 0.06),
            ),
          ),

          if (o.status.isSold)
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                child: GlassCard(
                  padding: const EdgeInsets.all(14),
                  child: Row(children: [
                    const IconBubble(icon: Icons.picture_as_pdf_rounded, gradient: AppColors.roseGradient, size: 42),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        const Text('Invoice PDF', style: TextStyle(fontWeight: FontWeight.w800)),
                        Text('Tax invoice ${o.invoiceNo}', style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
                      ]),
                    ),
                    if (_pdfBusy)
                      const Padding(padding: EdgeInsets.all(12), child: SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4)))
                    else ...[
                      IconButton.filledTonal(tooltip: 'Share PDF', icon: const Icon(Icons.share_rounded, size: 20), onPressed: () => _invoice(o, share: true)),
                      const SizedBox(width: 6),
                      IconButton.filled(tooltip: 'Print / preview', icon: const Icon(Icons.print_rounded, size: 20), onPressed: () => _invoice(o, share: false)),
                    ],
                  ]),
                ).animate().fadeIn(delay: 160.ms).slideY(begin: 0.08),
              ),
            ),

          SliverToBoxAdapter(child: SectionHeader('Items · ${o.rateType.label}${o.scheme.isNotEmpty ? ' · Scheme ${o.scheme}' : ''}')),
          SliverList.builder(
            itemCount: o.items.length,
            itemBuilder: (_, i) {
              final it = o.items[i];
              return Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                child: GlassCard(
                  padding: const EdgeInsets.all(14),
                  child: Row(children: [
                    Text('${i + 1}', style: const TextStyle(color: AppColors.textMuted, fontWeight: FontWeight.w800)),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(it.productName, style: const TextStyle(fontWeight: FontWeight.w700)),
                        Text('${it.packing}  ${it.qty}${it.free > 0 ? '+${it.free}' : ''} × ₹${it.rate}${it.discPct > 0 ? ' − ${it.discPct}%' : ''} + GST ${it.gstPct}%', style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
                        if (it.batchNo.isNotEmpty || it.expiry.isNotEmpty || it.shortQty > 0) ...[
                          const SizedBox(height: 6),
                          Wrap(spacing: 6, runSpacing: 4, children: [
                            if (it.batchNo.isNotEmpty) Pill('Batch ${it.batchNo}', color: AppColors.accent, icon: Icons.qr_code_2_rounded),
                            if (it.expiry.isNotEmpty) Pill('Exp ${fmtExpiry(it.expiry)}', color: AppColors.violet, icon: Icons.event_rounded),
                            if (it.mrp > 0) Pill('MRP ₹${it.mrp}', color: AppColors.textMuted),
                            if (it.shortQty > 0) Pill('Short ${it.shortQty}', color: AppColors.danger, icon: Icons.warning_amber_rounded),
                          ]),
                        ],
                      ]),
                    ),
                    Text(inr(it.amount), style: const TextStyle(fontWeight: FontWeight.w800)),
                  ]),
                ).stagger(i),
              );
            },
          ),
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
              child: GlassCard(
                child: Column(children: [
                  _row('Sub total', inr(o.subTotal + o.discount)),
                  _row('Discount', '− ${inr(o.discount)}'),
                  _row('GST', inr(o.gst)),
                  const Divider(height: 22),
                  _row('Grand total', inr(o.total), bold: true),
                  if (o.remarks.isNotEmpty) ...[const Divider(height: 22), Align(alignment: Alignment.centerLeft, child: Text(o.remarks, style: const TextStyle(color: AppColors.textMuted)))],
                ]),
              ).animate().fadeIn(delay: 200.ms),
            ),
          ),
        ],
      ],
    );
  }

  String _nextLabel(OrderStatus s) => switch (s) {
        OrderStatus.billed => 'Mark billed',
        OrderStatus.ready => 'Product ready',
        OrderStatus.dispatched => 'Dispatch',
        OrderStatus.delivered => 'Mark delivered',
        _ => s.label,
      };

  Widget _row(String k, String v, {bool bold = false}) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(children: [
          Text(k, style: TextStyle(color: bold ? AppColors.text : AppColors.textMuted, fontWeight: bold ? FontWeight.w800 : FontWeight.w500, fontSize: bold ? 17 : 14)),
          const Spacer(),
          Text(v, style: TextStyle(fontWeight: bold ? FontWeight.w800 : FontWeight.w600, fontSize: bold ? 19 : 14)),
        ]),
      );

  Future<void> _advance(SalesOrder o, OrderStatus s) async {
    String? note, transport, lrNo;
    if (s == OrderStatus.dispatched) {
      final res = await _dispatchSheet(o);
      if (res == null) return;
      (transport, lrNo, note) = res;
    }
    await _setStatus(o, s, note: note, transport: transport, lrNo: lrNo);
  }

  Future<void> _cancel(SalesOrder o) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Cancel order?'),
        content: Text(o.status.isSold ? 'Stock will be restored and ${inr(o.total)} reversed from the party outstanding.' : 'This order will be cancelled.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Keep')),
          TextButton(style: TextButton.styleFrom(foregroundColor: AppColors.danger), onPressed: () => Navigator.pop(ctx, true), child: const Text('Cancel order')),
        ],
      ),
    );
    if (ok == true) await _setStatus(o, OrderStatus.cancelled);
  }

  Future<void> _setStatus(SalesOrder o, OrderStatus s, {String? note, String? transport, String? lrNo}) async {
    setState(() => _busy = true);
    try {
      await ref.read(repoProvider).setOrderStatus(o.id, s, note: note, transport: transport, lrNo: lrNo);
      if (mounted) toast(context, 'Order marked ${s.label.toLowerCase()}');
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// Transport, LR no. and note for dispatch. Returns null when dismissed.
  Future<(String, String, String)?> _dispatchSheet(SalesOrder o) {
    final transport = TextEditingController(text: o.transport);
    final lr = TextEditingController(text: o.lrNo);
    final note = TextEditingController();
    return showModalBottomSheet<(String, String, String)>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => Padding(
        padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.viewInsetsOf(ctx).bottom + 20),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            const IconBubble(icon: Icons.local_shipping_rounded, gradient: AppColors.primaryGradient, size: 40),
            const SizedBox(width: 12),
            Text('Dispatch order #${o.orderNo}', style: Theme.of(ctx).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
          ]),
          const SizedBox(height: 18),
          AppField(label: 'Transport', controller: transport, icon: Icons.local_shipping_outlined),
          AppField(label: 'LR no.', controller: lr, icon: Icons.confirmation_number_outlined, caps: TextCapitalization.characters),
          AppField(label: 'Note', controller: note, icon: Icons.notes_rounded, maxLines: 2, caps: TextCapitalization.sentences),
          GradientButton(label: 'Mark dispatched', icon: Icons.check_rounded, onPressed: () => Navigator.pop(ctx, (transport.text.trim(), lr.text.trim(), note.text.trim()))),
        ]),
      ),
    );
  }

  Future<void> _invoice(SalesOrder o, {required bool share}) async {
    setState(() => _pdfBusy = true);
    try {
      final pdf = InvoicePdf(ref.read(repoProvider));
      final scope = ref.read(scopeMrIdProvider);
      share ? await pdf.share(o, scopeMrId: scope) : await pdf.printOrPreview(o, scopeMrId: scope);
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _pdfBusy = false);
    }
  }

  void _share(SalesOrder o) {
    final b = StringBuffer('*Order #${o.orderNo}*${o.billNo.isEmpty ? '' : ' · Bill ${o.billNo}'} — ${o.partyName}\n${fmtDateTime(o.createdAt)} · ${o.status.label}\n\n');
    for (final it in o.items) {
      b.writeln('• ${it.productName} ${it.packing} — ${it.qty}${it.free > 0 ? '+${it.free}' : ''} × ₹${it.rate}');
    }
    b.writeln('\n*Total: ${inr(o.total)}*');
    if (o.transport.isNotEmpty || o.lrNo.isNotEmpty) b.writeln('Transport: ${o.transport}${o.lrNo.isEmpty ? '' : ' · LR ${o.lrNo}'}');
    SharePlus.instance.share(ShareParams(text: b.toString(), subject: 'Order #${o.orderNo}'));
  }
}

/// Animated vertical stepper: pending → billed → ready → dispatched → delivered (done / current / upcoming).
class _OrderStepper extends StatelessWidget {
  const _OrderStepper({required this.order});
  final SalesOrder order;

  @override
  Widget build(BuildContext context) {
    final o = order;
    final cancelled = o.status == OrderStatus.cancelled;
    // For a cancelled order show progress up to the last stage it actually reached.
    var current = kOrderFlow.indexOf(o.status);
    if (cancelled) {
      current = -1;
      for (final e in o.timeline) {
        final i = kOrderFlow.indexOf(e.status);
        if (i > current) current = i;
      }
      if (current < 0) current = 0;
    }

    final steps = <Widget>[];
    for (var i = 0; i < kOrderFlow.length; i++) {
      final s = kOrderFlow[i];
      final done = i < current || (i == current && (s == OrderStatus.delivered || cancelled));
      final isCurrent = i == current && !done;
      final at = i <= current ? o.reachedAt(s) : null;
      final ev = o.timeline.where((e) => e.status == s).lastOrNull;
      final detail = <String>[
        if (at != null) fmtDateTime(at),
        if (ev != null && ev.by.isNotEmpty) 'by ${ev.by}',
        if (s == OrderStatus.billed && o.billNo.isNotEmpty && i <= current) 'Bill ${o.billNo}',
        if (s == OrderStatus.dispatched && i <= current && o.transport.isNotEmpty) o.transport,
        if (s == OrderStatus.dispatched && i <= current && o.lrNo.isNotEmpty) 'LR ${o.lrNo}',
      ].join(' · ');
      steps.add(_StepRow(
        status: s,
        done: done,
        current: isCurrent,
        last: i == kOrderFlow.length - 1 && !cancelled,
        lineDone: i < current,
        detail: detail.isEmpty ? (i > current ? 'Upcoming' : '') : detail,
        note: ev?.note ?? '',
      ).animate().fadeIn(duration: 380.ms, delay: (120 + i * 90).ms).slideX(begin: 0.08, curve: Curves.easeOutCubic));
    }
    if (cancelled) {
      final ev = o.timeline.where((e) => e.status == OrderStatus.cancelled).lastOrNull;
      steps.add(_StepRow(
        status: OrderStatus.cancelled,
        done: true,
        current: false,
        last: true,
        lineDone: false,
        detail: [if (ev?.at != null) fmtDateTime(ev!.at), if (ev != null && ev.by.isNotEmpty) 'by ${ev.by}'].join(' · '),
        note: ev?.note ?? '',
      ).animate().fadeIn(duration: 380.ms, delay: 600.ms).shake(hz: 2, offset: const Offset(3, 0)));
    }
    return Column(children: steps);
  }
}

class _StepRow extends StatelessWidget {
  const _StepRow({required this.status, required this.done, required this.current, required this.last, required this.lineDone, required this.detail, required this.note});
  final OrderStatus status;
  final bool done;
  final bool current;
  final bool last;
  final bool lineDone;
  final String detail;
  final String note;

  @override
  Widget build(BuildContext context) {
    final color = orderStatusColor(status);
    final active = done || current;
    final dot = AnimatedContainer(
      duration: const Duration(milliseconds: 400),
      width: 34,
      height: 34,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        gradient: done ? LinearGradient(colors: [color, color.withValues(alpha: 0.75)]) : null,
        color: done ? null : (current ? Colors.white : AppColors.surfaceHigh),
        border: Border.all(color: active ? color : const Color(0xFFE2E8F0), width: current ? 2.4 : 1.2),
        boxShadow: active ? [BoxShadow(color: color.withValues(alpha: 0.3), blurRadius: 12, offset: const Offset(0, 4))] : null,
      ),
      child: Icon(done ? (status == OrderStatus.cancelled ? Icons.close_rounded : Icons.check_rounded) : orderStatusIcon(status), size: 17, color: done ? Colors.white : (current ? color : AppColors.textMuted)),
    );
    return IntrinsicHeight(
      child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        SizedBox(
          width: 34,
          child: Column(children: [
            current ? dot.animate(onPlay: (c) => c.repeat(reverse: true)).scale(begin: const Offset(0.92, 0.92), end: const Offset(1.06, 1.06), duration: 900.ms, curve: Curves.easeInOut) : dot,
            if (!last)
              Expanded(
                child: Container(
                  width: 3,
                  margin: const EdgeInsets.symmetric(vertical: 4),
                  decoration: BoxDecoration(borderRadius: BorderRadius.circular(3), color: const Color(0xFFE2E8F0)),
                  alignment: Alignment.topCenter,
                  child: TweenAnimationBuilder<double>(
                    tween: Tween(begin: 0, end: lineDone ? 1 : 0),
                    duration: const Duration(milliseconds: 900),
                    curve: Curves.easeOutCubic,
                    builder: (_, v, _) => FractionallySizedBox(
                      heightFactor: v,
                      child: Container(decoration: BoxDecoration(borderRadius: BorderRadius.circular(3), gradient: AppColors.primaryGradient)),
                    ),
                  ),
                ),
              ),
          ]),
        ),
        const SizedBox(width: 14),
        Expanded(
          child: Padding(
            padding: EdgeInsets.only(top: 6, bottom: last ? 0 : 18),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Text(status.label, style: TextStyle(fontWeight: FontWeight.w800, color: active ? AppColors.text : AppColors.textMuted)),
                if (current) ...[const SizedBox(width: 8), Pill('Current', color: color)],
              ]),
              if (detail.isNotEmpty) Text(detail, style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
              if (note.isNotEmpty) Text('“$note”', style: const TextStyle(color: AppColors.textMuted, fontSize: 12, fontStyle: FontStyle.italic)),
            ]),
          ),
        ),
      ]),
    );
  }
}
