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
    final sc = ref.watch(saleControlsProvider).value;
    final o = order.value;
    final isAdmin = me?.isAdmin == true;
    final next = o?.status.next;
    final myRule = me != null ? sc?.mrRules[me.id] : null;
    final canAdvance = o != null && next != null && (isAdmin || (next == OrderStatus.billed ? myRule?.canGenerateBill == true : myRule?.canAdvanceStage == true));
    final canCancel = o != null && isAdmin && o.status != OrderStatus.cancelled && o.status != OrderStatus.delivered;

    return PremiumPage(
      title: o == null ? 'Order' : 'Order #${o.orderNo}',
      subtitle: o == null ? null : '${o.billNo.isEmpty ? '' : 'Bill ${o.billNo} · '}${fmtDateTime(o.createdAt)}',
      actions: [
        if (o != null) IconButton(icon: const Icon(Icons.ios_share_rounded), onPressed: () => _share(o)),
        if (o != null && (o.status == OrderStatus.pending || isAdmin)) IconButton(icon: const Icon(Icons.edit_rounded), onPressed: () => context.push('/order/new', extra: o)),
      ],
      bottom: o == null || (!canAdvance && !canCancel)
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
                if (canCancel && canAdvance) const SizedBox(width: 12),
                if (canAdvance) Expanded(flex: 2, child: GradientButton(label: _nextLabel(next), icon: orderStatusIcon(next), loading: _busy, onPressed: () => _advance(o, next))),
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
    List<List<Map<String, dynamic>>>? allocations;
    if (s == OrderStatus.billed) {
      allocations = await showModalBottomSheet<List<List<Map<String, dynamic>>>>(
        context: context,
        isScrollControlled: true,
        builder: (_) => _BillBatchSheet(order: o),
      );
      if (allocations == null) return;
    } else if (s == OrderStatus.dispatched) {
      final res = await _dispatchSheet(o);
      if (res == null) return;
      (transport, lrNo, note) = res;
    }
    await _setStatus(o, s, note: note, transport: transport, lrNo: lrNo, allocations: allocations);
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

  Future<void> _setStatus(SalesOrder o, OrderStatus s, {String? note, String? transport, String? lrNo, List<List<Map<String, dynamic>>>? allocations}) async {
    setState(() => _busy = true);
    try {
      await ref.read(repoProvider).setOrderStatus(o.id, s, note: note, transport: transport, lrNo: lrNo, allocations: allocations);
      if (!mounted) return;
      toast(context, 'Order marked ${s.label.toLowerCase()}');
      if (s == OrderStatus.billed) {
        await showDialog<void>(
          context: context,
          builder: (dctx) => AlertDialog(
            title: Text('Bill generated · #${o.orderNo}'),
            content: Text('Bill for ${o.partyName} (${inr(o.total)}) is ready. Generate PDF or share on WhatsApp?'),
            actions: [
              TextButton(onPressed: () => Navigator.pop(dctx), child: const Text('Close')),
              TextButton.icon(
                onPressed: () {
                  Navigator.pop(dctx);
                  _share(o);
                },
                icon: const Icon(Icons.share_rounded, size: 18),
                label: const Text('Share WhatsApp'),
              ),
              FilledButton.icon(
                onPressed: () {
                  Navigator.pop(dctx);
                  _invoice(o, share: true);
                },
                icon: const Icon(Icons.picture_as_pdf_rounded, size: 18),
                label: const Text('Generate PDF'),
              ),
            ],
          ),
        );
      }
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

class _BillBatchSheet extends ConsumerStatefulWidget {
  const _BillBatchSheet({required this.order});
  final SalesOrder order;
  @override
  ConsumerState<_BillBatchSheet> createState() => _BillBatchSheetState();
}

class _BillBatchSheetState extends ConsumerState<_BillBatchSheet> {
  final List<Map<String, int>> _picks = [];
  bool _seeded = false;

  void _seedFefo(List<Batch> all) {
    final byProd = <String, List<Batch>>{};
    for (final b in all) {
      if (b.stock <= 0 || b.expiryLevel == 2) continue;
      (byProd[b.productId] ??= []).add(b);
    }
    for (final list in byProd.values) {
      list.sort(compareExpiry);
    }
    final taken = <String, int>{};
    _picks
      ..clear()
      ..addAll([
        for (final it in widget.order.items)
          () {
            var rem = it.qty + it.free;
            final m = <String, int>{};
            for (final b in byProd[it.productId] ?? const <Batch>[]) {
              if (rem <= 0) break;
              final avail = b.stock - (taken[b.id] ?? 0);
              if (avail <= 0) continue;
              final q = avail < rem ? avail : rem;
              if (q > 0) {
                m[b.id] = q;
                taken[b.id] = (taken[b.id] ?? 0) + q;
                rem -= q;
              }
            }
            return m;
          }(),
      ]);
    _seeded = true;
  }

  @override
  Widget build(BuildContext context) {
    final allBatches = ref.watch(stockBatchesProvider).value;
    if (allBatches != null && !_seeded) _seedFefo(allBatches);

    final byProd = <String, List<Batch>>{};
    final byId = <String, Batch>{};
    if (allBatches != null) {
      for (final b in allBatches) {
        byId[b.id] = b;
        (byProd[b.productId] ??= []).add(b);
      }
      for (final list in byProd.values) {
        list.sort((a, b) {
          final aOk = (a.stock > 0 && a.expiryLevel != 2) ? 0 : 1;
          final bOk = (b.stock > 0 && b.expiryLevel != 2) ? 0 : 1;
          if (aOk != bOk) return aOk - bOk;
          return compareExpiry(a, b);
        });
      }
    }

    final totalUsedByBatch = <String, int>{};
    for (final m in _picks) {
      m.forEach((k, v) => totalUsedByBatch[k] = (totalUsedByBatch[k] ?? 0) + v);
    }

    var hasInvalid = false;
    var totalShort = 0;
    for (var i = 0; i < widget.order.items.length; i++) {
      final need = widget.order.items[i].qty + widget.order.items[i].free;
      final picked = (_picks.length > i ? _picks[i].values.fold<int>(0, (s, q) => s + q) : 0);
      if (picked > need) hasInvalid = true;
      if (picked < need) totalShort += need - picked;
    }
    final hasNegative = totalUsedByBatch.entries.any((e) => e.value > (byId[e.key]?.stock ?? 0));

    return ConstrainedBox(
      constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.85),
      child: Padding(
        padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.viewInsetsOf(context).bottom + 16),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('Generate bill · #${widget.order.orderNo}', style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
                const Text('Pick batch quantities (nearest expiry selected by default)', style: TextStyle(color: AppColors.textMuted, fontSize: 12)),
              ]),
            ),
            if (allBatches != null)
              TextButton.icon(
                onPressed: () => setState(() => _seedFefo(allBatches)),
                icon: const Icon(Icons.refresh_rounded, size: 16),
                label: const Text('Reset'),
              ),
          ]),
          const SizedBox(height: 12),
          if (allBatches == null)
            const Padding(padding: EdgeInsets.symmetric(vertical: 28), child: Center(child: CircularProgressIndicator()))
          else
            Flexible(
              child: ListView.separated(
                shrinkWrap: true,
                itemCount: widget.order.items.length,
                separatorBuilder: (_, _) => const SizedBox(height: 12),
                itemBuilder: (_, i) {
                  final it = widget.order.items[i];
                  final need = it.qty + it.free;
                  final linePicks = _picks.length > i ? _picks[i] : const <String, int>{};
                  final picked = linePicks.values.fold<int>(0, (s, q) => s + q);
                  final list = byProd[it.productId] ?? const <Batch>[];
                  return Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(borderRadius: BorderRadius.circular(16), border: Border.all(color: AppColors.stroke), color: Colors.white),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(it.productName, style: const TextStyle(fontWeight: FontWeight.w700)),
                            Text('Bill qty ${it.qty}${it.free > 0 ? ' · Free ${it.free} · Stock to pick $need pcs' : ''}', style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
                          ]),
                        ),
                        Pill(
                          picked > need ? 'Over ${picked - need}' : picked < need ? 'Stock $picked/$need' : 'Stock $picked/$need pcs',
                          color: picked > need ? AppColors.danger : picked < need ? AppColors.warning : AppColors.primary,
                        ),
                      ]),
                      if (list.isEmpty)
                        Padding(
                          padding: const EdgeInsets.only(top: 8),
                          child: Text('No non-expired batch stock · Short $need', style: const TextStyle(color: AppColors.warning, fontSize: 12, fontWeight: FontWeight.w600)),
                        )
                      else ...[
                        const SizedBox(height: 8),
                        for (final b in list) ...[
                          () {
                            final q = linePicks[b.id] ?? 0;
                            final usedOther = (totalUsedByBatch[b.id] ?? 0) - q;
                            final avail = b.stock - usedOther;
                            final rem = (need - (picked - q)).clamp(0, need);
                            final isExpired = b.expiryLevel == 2;
                            final goesNeg = q > 0 && q > avail;
                            return Padding(
                              padding: const EdgeInsets.only(top: 6),
                              child: Row(children: [
                                Expanded(
                                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                    Text('${b.batchNo} · Exp ${b.expiryText}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5)),
                                    Text(
                                      'Stock $avail${goesNeg ? ' → ${avail - q}' : ''}${b.mrp > 0 ? ' · MRP ₹${b.mrp}' : ''}${isExpired ? ' · EXPIRED' : avail <= 0 ? ' · Negative' : ''}',
                                      style: TextStyle(color: isExpired || goesNeg || avail <= 0 ? AppColors.danger : AppColors.textMuted, fontSize: 11.5),
                                    ),
                                  ]),
                                ),
                                IconButton(
                                  visualDensity: VisualDensity.compact,
                                  icon: const Icon(Icons.remove_circle_outline_rounded, size: 20),
                                  onPressed: q > 0 ? () => setState(() => _picks[i][b.id] = q - 1) : null,
                                ),
                                SizedBox(
                                  width: 34,
                                  child: Text('$q', textAlign: TextAlign.center, style: const TextStyle(fontWeight: FontWeight.w800)),
                                ),
                                IconButton(
                                  visualDensity: VisualDensity.compact,
                                  icon: const Icon(Icons.add_circle_outline_rounded, size: 20),
                                  onPressed: !isExpired && picked < need ? () => setState(() => _picks[i][b.id] = q + 1) : null,
                                ),
                                TextButton(
                                  onPressed: isExpired
                                      ? null
                                      : () => setState(() => _picks[i][b.id] = q > 0 && picked >= need ? 0 : rem),
                                  child: Text(q > 0 && picked >= need ? '0' : 'Fill'),
                                ),
                              ]),
                            );
                          }(),
                        ],
                      ],
                    ]),
                  );
                },
              ),
            ),
          if (hasNegative && !hasInvalid && allBatches != null)
            const Padding(
              padding: EdgeInsets.only(top: 8),
              child: Text('Out-of-stock batch selected — batch stock will go negative.', style: TextStyle(color: AppColors.danger, fontWeight: FontWeight.w600, fontSize: 12)),
            ),
          if (totalShort > 0 && !hasInvalid && allBatches != null)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text('Short quantity: $totalShort pcs', style: const TextStyle(color: AppColors.warning, fontWeight: FontWeight.w600, fontSize: 12)),
            ),
          const SizedBox(height: 12),
          GradientButton(
            label: 'Confirm & generate bill',
            icon: Icons.receipt_long_rounded,
            onPressed: allBatches == null || hasInvalid
                ? null
                : () => Navigator.pop(context, [
                      for (final m in _picks)
                        [for (final e in m.entries) if (e.value > 0) {'batchId': e.key, 'qty': e.value}],
                    ]),
          ),
        ]),
      ),
    );
  }
}
