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
    final me = ref.watch(currentUserProvider).valueOrNull;
    final sc = ref.watch(saleControlsProvider).valueOrNull;
    final o = order.valueOrNull;
    final party = o != null && o.partyId.isNotEmpty ? ref.watch(partyProvider(o.partyId)).valueOrNull : null;
    final partyMr = party?.mrName.trim() ?? '';
    final salesmanName = partyMr.isNotEmpty ? partyMr : (o?.mrName ?? '');
    final isAdmin = me?.isAdmin == true;
    final deliveryOnly = o != null && o.isDeliveryOnlyFor(me);
    final next = o?.status.next;
    final myRule = me != null ? sc?.mrRules[me.id] : null;
    final canAdvance = o != null &&
        next != null &&
        (isAdmin ||
            (deliveryOnly
                ? (next == OrderStatus.ready || next == OrderStatus.dispatched || next == OrderStatus.delivered)
                : (next == OrderStatus.billed ? myRule?.canGenerateBill == true : myRule?.canAdvanceStage == true)));
    final canCancel = o != null && isAdmin && o.status != OrderStatus.cancelled && o.status != OrderStatus.delivered;

    return PremiumPage(
      title: o == null ? 'Order' : (o.billNo.isNotEmpty ? 'Bill ${o.billNo}' : 'Order #${o.orderNo}'),
      subtitle: o == null ? null : '${o.billNo.isNotEmpty ? 'Order #${o.orderNo} · ' : ''}${fmtDateTime(o.createdAt)}',
      actions: [
        if (o != null && !deliveryOnly) IconButton(icon: const Icon(Icons.ios_share_rounded), onPressed: () => _share(o)),
        if (o != null && !deliveryOnly && (o.status == OrderStatus.pending || isAdmin)) IconButton(icon: const Icon(Icons.edit_rounded), onPressed: () => context.push('/order/new', extra: o)),
      ],
      bottom: o == null || (!canAdvance && !canCancel)
          ? null
          : SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
                child: Row(children: [
                  if (canCancel)
                    Expanded(
                      child: OutlinedButton.icon(
                        style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(46), foregroundColor: AppColors.danger, side: const BorderSide(color: AppColors.danger), backgroundColor: Colors.white, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12))),
                        onPressed: _busy ? null : () => _cancel(o),
                        icon: const Icon(Icons.close_rounded, size: 18),
                        label: const Text('Cancel', style: TextStyle(fontWeight: FontWeight.w700)),
                      ),
                    ),
                  if (canCancel && canAdvance) const SizedBox(width: 10),
                  if (canAdvance) Expanded(flex: 2, child: GradientButton(label: _nextLabel(next), icon: orderStatusIcon(next), loading: _busy, onPressed: () => _advance(o, next))),
                ]),
              ),
            ),
      slivers: [
        if (order.isLoading) const SliverToBoxAdapter(child: ShimmerList(count: 4)),
        if (o != null) ...[
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: GlassCard(
                onTap: deliveryOnly ? null : () => context.push('/party/${o.partyId}'),
                child: Row(children: [
                  Avatar(name: o.partyName, gradient: AppColors.primaryGradient, heroTag: 'party-${o.partyId}'),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(o.partyName, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                      Text(deliveryOnly ? '${o.areaName} · Delivery assigned' : '${o.areaName} · $salesmanName', style: const TextStyle(color: AppColors.textMuted)),
                    ]),
                  ),
                  Pill(o.status.label.toUpperCase(), color: orderStatusColor(o.status)),
                ]),
              ).animate().fadeIn().slideY(begin: 0.1),
            ),
          ),

          // ---------------- Delivery flow stepper (compact 1-line horizontal)
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
              child: GlassCard(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
                child: _OrderStepper(order: o),
              ),
            ),
          ),

          if (deliveryOnly) ...[
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                child: GlassCard(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          const IconBubble(icon: Icons.local_shipping_rounded, gradient: AppColors.primaryGradient, size: 38),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text('Delivery · ${o.invoiceNo}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                                Text(o.partyName, style: const TextStyle(color: AppColors.textSecondary, fontWeight: FontWeight.w600, fontSize: 13)),
                              ],
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      const Text(
                        'Party, bill number, and product quantities are shown for assigned deliveries. Rates and totals are hidden.',
                        style: TextStyle(color: AppColors.textMuted, fontSize: 12),
                      ),
                    ],
                  ),
                ),
              ),
            ),
            SliverToBoxAdapter(child: SectionHeader('Items · ${o.items.length}')),
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                child: _SingleRowItemsTable(items: o.items, deliveryOnly: true),
              ),
            ),
          ] else ...[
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
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                child: _SingleRowItemsTable(items: o.items, deliveryOnly: false),
              ),
            ),
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    ClipRRect(
                      borderRadius: BorderRadius.circular(16),
                      child: Container(
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(color: AppColors.line),
                          boxShadow: AppColors.softShadow,
                        ),
                        child: Table(
                          columnWidths: const {
                            0: FlexColumnWidth(3),
                            1: FlexColumnWidth(2),
                          },
                          border: TableBorder.symmetric(
                            inside: BorderSide(color: AppColors.line.withValues(alpha: 0.8), width: 0.9),
                          ),
                          defaultVerticalAlignment: TableCellVerticalAlignment.middle,
                          children: [
                            _gridRow('Sub total', inr(o.subTotal + o.discount), shade: false),
                            _gridRow('Discount', '− ${inr(o.discount)}', shade: true),
                            _gridRow('GST', inr(o.gst), shade: false),
                            _gridRow('Round off', _fmtRoundOff(o.effectiveRoundOff), shade: true),
                            TableRow(
                              decoration: BoxDecoration(
                                gradient: LinearGradient(
                                  colors: [AppColors.primarySoft, const Color(0xFFE0F2FE)],
                                  begin: Alignment.centerLeft,
                                  end: Alignment.centerRight,
                                ),
                              ),
                              children: [
                                const Padding(
                                  padding: EdgeInsets.symmetric(horizontal: 14, vertical: 13),
                                  child: Text('Grand total', style: TextStyle(color: AppColors.primaryDeep, fontWeight: FontWeight.w900, fontSize: 16)),
                                ),
                                Padding(
                                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
                                  child: Text(
                                    inrCompact(o.roundedTotal),
                                    textAlign: TextAlign.right,
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w900,
                                      fontSize: 19,
                                      color: AppColors.primaryDeep,
                                      fontFeatures: [FontFeature.tabularFigures()],
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ).animate().fadeIn(delay: 200.ms),
                    if (o.remarks.isNotEmpty) ...[
                      const SizedBox(height: 10),
                      GlassCard(
                        padding: const EdgeInsets.all(12),
                        child: Text(o.remarks, style: const TextStyle(color: AppColors.textMuted)),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ],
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

  String _fmtRoundOff(double v) => v.abs() < 0.005 ? inr(0) : '${v >= 0 ? '+' : '−'} ${inr(v.abs())}';

  TableRow _gridRow(String k, String v, {required bool shade}) => TableRow(
        decoration: BoxDecoration(color: shade ? const Color(0xFFF8FAFC) : Colors.white),
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            child: Text(k, style: const TextStyle(color: AppColors.textSecondary, fontWeight: FontWeight.w600, fontSize: 13.5)),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            child: Text(
              v,
              textAlign: TextAlign.right,
              style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14, color: AppColors.text, fontFeatures: [FontFeature.tabularFigures()]),
            ),
          ),
        ],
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

/// Compact 1-line horizontal stepper: pending → billed → ready → dispatched → delivered.
class _OrderStepper extends StatelessWidget {
  const _OrderStepper({required this.order});
  final SalesOrder order;

  String _shortLabel(OrderStatus s) => switch (s) {
        OrderStatus.pending => 'Placed',
        OrderStatus.billed => 'Billed',
        OrderStatus.ready => 'Ready',
        OrderStatus.dispatched => 'Dispatch',
        OrderStatus.delivered => 'Delivered',
        OrderStatus.cancelled => 'Cancelled',
      };

  @override
  Widget build(BuildContext context) {
    final o = order;
    final cancelled = o.status == OrderStatus.cancelled;
    var current = kOrderFlow.indexOf(o.status);
    if (cancelled) {
      current = -1;
      for (final e in o.timeline) {
        final i = kOrderFlow.indexOf(e.status);
        if (i > current) current = i;
      }
      if (current < 0) current = 0;
    }

    final activeEv = o.timeline.where((e) => e.status == o.status).lastOrNull;
    final metaParts = <String>[
      if (activeEv != null) fmtDateTime(activeEv.at),
      if (activeEv != null && activeEv.by.isNotEmpty) 'by ${activeEv.by}',
      if (o.billNo.isNotEmpty && o.status.index >= OrderStatus.billed.index && !cancelled) 'Bill ${o.billNo}',
      if (o.transport.isNotEmpty) o.transport,
      if (o.lrNo.isNotEmpty) 'LR ${o.lrNo}',
    ];

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (var i = 0; i < kOrderFlow.length; i++)
              Expanded(
                child: _HorizontalStep(
                  label: _shortLabel(kOrderFlow[i]),
                  status: kOrderFlow[i],
                  done: i < current || (i == current && (kOrderFlow[i] == OrderStatus.delivered || cancelled)),
                  current: !cancelled && i == current && kOrderFlow[i] != OrderStatus.delivered,
                  first: i == 0,
                  last: i == kOrderFlow.length - 1,
                  leftDone: i <= current,
                  rightDone: i < current,
                  at: i <= current ? o.reachedAt(kOrderFlow[i]) : null,
                ),
              ),
          ],
        ),
        if (cancelled || metaParts.isNotEmpty) ...[
          const SizedBox(height: 8),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
            decoration: BoxDecoration(
              color: cancelled ? AppColors.danger.withValues(alpha: 0.08) : AppColors.surfaceHigh,
              borderRadius: BorderRadius.circular(8),
            ),
            child: Row(
              children: [
                if (cancelled)
                  const Padding(
                    padding: EdgeInsets.only(right: 6),
                    child: Pill('CANCELLED', color: AppColors.danger),
                  ),
                Expanded(
                  child: Text(
                    metaParts.join(' · '),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                      color: cancelled ? AppColors.danger : AppColors.textMuted,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ],
    );
  }
}

class _HorizontalStep extends StatelessWidget {
  const _HorizontalStep({
    required this.label,
    required this.status,
    required this.done,
    required this.current,
    required this.first,
    required this.last,
    required this.leftDone,
    required this.rightDone,
    required this.at,
  });

  final String label;
  final OrderStatus status;
  final bool done;
  final bool current;
  final bool first;
  final bool last;
  final bool leftDone;
  final bool rightDone;
  final DateTime? at;

  @override
  Widget build(BuildContext context) {
    final color = orderStatusColor(status);
    final active = done || current;
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Row(
          children: [
            Expanded(
              child: Container(
                height: 2.5,
                color: first ? Colors.transparent : (leftDone ? AppColors.primary : AppColors.line),
              ),
            ),
            Container(
              width: 26,
              height: 26,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                gradient: done ? LinearGradient(colors: [color, color.withValues(alpha: 0.8)]) : null,
                color: done ? null : (current ? Colors.white : AppColors.surfaceHigh),
                border: Border.all(color: active ? color : AppColors.line, width: current ? 2.2 : 1.2),
              ),
              child: Icon(
                done ? Icons.check_rounded : orderStatusIcon(status),
                size: 13,
                color: done ? Colors.white : (current ? color : AppColors.textMuted),
              ),
            ),
            Expanded(
              child: Container(
                height: 2.5,
                color: last ? Colors.transparent : (rightDone ? AppColors.primary : AppColors.line),
              ),
            ),
          ],
        ),
        const SizedBox(height: 5),
        Text(
          label,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(
            fontSize: 10.5,
            fontWeight: active ? FontWeight.w800 : FontWeight.w600,
            color: active ? AppColors.text : AppColors.textMuted,
          ),
        ),
        if (at != null)
          Text(
            fmtDateShort(at),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontSize: 9.5, color: AppColors.textMuted),
          ),
      ],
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
    final byId = <String, Batch>{for (final b in all) b.id: b};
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
            if (it.alloc.isNotEmpty) {
              for (final a in it.alloc) {
                if (rem <= 0) break;
                if (!byId.containsKey(a.batchId)) continue;
                final q = a.qty < rem ? a.qty : rem;
                if (q > 0) {
                  m[a.batchId] = (m[a.batchId] ?? 0) + q;
                  taken[a.batchId] = (taken[a.batchId] ?? 0) + q;
                  rem -= q;
                }
              }
            } else if (it.batchId.isNotEmpty && byId.containsKey(it.batchId)) {
              final b = byId[it.batchId]!;
              if (b.expiryLevel != 2) {
                final avail = b.stock - (taken[b.id] ?? 0);
                final q = avail > 0 ? (avail < rem ? avail : rem) : rem;
                if (q > 0) {
                  m[b.id] = q;
                  taken[b.id] = (taken[b.id] ?? 0) + q;
                  rem -= q;
                }
              }
            }
            for (final b in byProd[it.productId] ?? const <Batch>[]) {
              if (rem <= 0) break;
              final avail = b.stock - (taken[b.id] ?? 0);
              if (avail <= 0) continue;
              final q = avail < rem ? avail : rem;
              if (q > 0) {
                m[b.id] = (m[b.id] ?? 0) + q;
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
    final allBatches = ref.watch(stockBatchesProvider).valueOrNull;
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

class _SingleRowItemsTable extends StatelessWidget {
  const _SingleRowItemsTable({required this.items, required this.deliveryOnly});
  final List<OrderItem> items;
  final bool deliveryOnly;

  String _n(double v) => v == v.roundToDouble() ? v.toStringAsFixed(0) : v.toStringAsFixed(2);

  Widget _cellBox(String text, {Color? color, Color? fill, TextAlign align = TextAlign.center, bool bold = false}) => Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 5),
        decoration: BoxDecoration(
          color: fill ?? const Color(0xFFF8FAFC),
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: (color ?? AppColors.line).withValues(alpha: color == null ? 1 : 0.35)),
        ),
        child: Text(
          text,
          textAlign: align,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(
            fontSize: 12,
            fontWeight: bold ? FontWeight.w800 : FontWeight.w700,
            color: color ?? AppColors.text,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final hasDisc = !deliveryOnly && items.any((it) => it.discPct > 0);
    final minW = deliveryOnly ? 580.0 : (hasDisc ? 760.0 : 700.0);

    return ClipRRect(
      borderRadius: BorderRadius.circular(14),
      child: Container(
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: AppColors.line),
          boxShadow: AppColors.softShadow,
        ),
        child: LayoutBuilder(
          builder: (context, constraints) {
            final tableW = constraints.maxWidth >= minW ? constraints.maxWidth : minW;
            final table = SizedBox(
              width: tableW,
              child: Table(
                columnWidths: deliveryOnly
                    ? const {
                        0: FixedColumnWidth(40),
                        1: FlexColumnWidth(2.5),
                        2: FlexColumnWidth(1.5),
                        3: FlexColumnWidth(2.0),
                      }
                    : hasDisc
                        ? const {
                            0: FixedColumnWidth(38),
                            1: FlexColumnWidth(2.4),
                            2: FlexColumnWidth(1.5),
                            3: FlexColumnWidth(0.95),
                            4: FlexColumnWidth(0.95),
                            5: FlexColumnWidth(1.0),
                            6: FlexColumnWidth(0.8),
                            7: FlexColumnWidth(0.75),
                            8: FlexColumnWidth(1.25),
                          }
                        : const {
                            0: FixedColumnWidth(38),
                            1: FlexColumnWidth(2.5),
                            2: FlexColumnWidth(1.55),
                            3: FlexColumnWidth(0.95),
                            4: FlexColumnWidth(0.95),
                            5: FlexColumnWidth(1.05),
                            6: FlexColumnWidth(0.75),
                            7: FlexColumnWidth(1.25),
                          },
                border: TableBorder.symmetric(
                  inside: BorderSide(color: AppColors.line.withValues(alpha: 0.7), width: 0.8),
                ),
                defaultVerticalAlignment: TableCellVerticalAlignment.middle,
                children: [
                  TableRow(
                    decoration: const BoxDecoration(color: AppColors.primarySoft),
                    children: [
                      const Padding(
                        padding: EdgeInsets.symmetric(horizontal: 6, vertical: 9),
                        child: Text('#', textAlign: TextAlign.center, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                      ),
                      const Padding(
                        padding: EdgeInsets.symmetric(horizontal: 10, vertical: 9),
                        child: Text('Product', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                      ),
                      const Padding(
                        padding: EdgeInsets.symmetric(horizontal: 8, vertical: 9),
                        child: Text('Batch / Exp', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                      ),
                      if (deliveryOnly)
                        const Padding(
                          padding: EdgeInsets.symmetric(horizontal: 8, vertical: 9),
                          child: Text('Qty', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                        )
                      else ...[
                        const Padding(
                          padding: EdgeInsets.symmetric(horizontal: 6, vertical: 9),
                          child: Text('MRP', textAlign: TextAlign.center, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                        ),
                        const Padding(
                          padding: EdgeInsets.symmetric(horizontal: 6, vertical: 9),
                          child: Text('Qty', textAlign: TextAlign.center, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                        ),
                        const Padding(
                          padding: EdgeInsets.symmetric(horizontal: 6, vertical: 9),
                          child: Text('Rate', textAlign: TextAlign.center, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                        ),
                        if (hasDisc)
                          const Padding(
                            padding: EdgeInsets.symmetric(horizontal: 6, vertical: 9),
                            child: Text('Disc', textAlign: TextAlign.center, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                          ),
                        const Padding(
                          padding: EdgeInsets.symmetric(horizontal: 6, vertical: 9),
                          child: Text('GST', textAlign: TextAlign.center, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                        ),
                        const Padding(
                          padding: EdgeInsets.symmetric(horizontal: 8, vertical: 9),
                          child: Text('Amount', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                        ),
                      ],
                    ],
                  ),
                  for (final (i, it) in items.indexed)
                    TableRow(
                      decoration: BoxDecoration(color: i.isEven ? Colors.white : const Color(0xFFF8FAFC)),
                      children: [
                        Container(
                          color: AppColors.primarySoft.withValues(alpha: 0.55),
                          padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 10),
                          alignment: Alignment.center,
                          child: Container(
                            width: 22,
                            height: 22,
                            alignment: Alignment.center,
                            decoration: BoxDecoration(color: AppColors.primaryDeep, borderRadius: BorderRadius.circular(7)),
                            child: Text('${i + 1}', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 11)),
                          ),
                        ),
                        Container(
                          color: AppColors.primarySoft.withValues(alpha: 0.45),
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                it.productName,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13, color: AppColors.text),
                              ),
                              if (it.packing.isNotEmpty || it.shortQty > 0)
                                Text(
                                  [
                                    if (it.packing.isNotEmpty) it.packing,
                                    if (it.shortQty > 0) 'Short ${it.shortQty}',
                                  ].join(' · '),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w600,
                                    color: it.shortQty > 0 ? AppColors.danger : AppColors.textSecondary,
                                  ),
                                ),
                            ],
                          ),
                        ),
                        Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 6),
                          child: (it.batchNo.isEmpty && it.expiry.isEmpty)
                              ? const Text('—', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted))
                              : Wrap(
                                  spacing: 4,
                                  runSpacing: 4,
                                  children: [
                                    if (it.batchNo.isNotEmpty) Pill(it.batchNo, color: AppColors.accent),
                                    if (it.expiry.isNotEmpty) Pill(fmtExpiry(it.expiry), color: AppColors.violet),
                                  ],
                                ),
                        ),
                        if (deliveryOnly)
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                            child: Align(
                              alignment: Alignment.centerRight,
                              child: FittedBox(
                                fit: BoxFit.scaleDown,
                                alignment: Alignment.centerRight,
                                child: Pill(it.free > 0 ? 'Qty ${it.qty} + ${it.free} free' : 'Qty ${it.qty}', color: AppColors.primaryDeep),
                              ),
                            ),
                          )
                        else ...[
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
                            child: _cellBox(it.mrp > 0 ? '₹${_n(it.mrp)}' : '—'),
                          ),
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
                            child: _cellBox(it.free > 0 ? '${it.qty}+${it.free}f' : '${it.qty}'),
                          ),
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
                            child: _cellBox('₹${_n(it.rate)}', color: AppColors.primaryDeep, bold: true),
                          ),
                          if (hasDisc)
                            Padding(
                              padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
                              child: _cellBox(it.discPct > 0 ? '${_n(it.discPct)}%' : '—'),
                            ),
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
                            child: _cellBox('${_n(it.gstPct)}%'),
                          ),
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 6),
                            child: _cellBox(
                              inr(it.amount),
                              color: AppColors.primaryDeep,
                              fill: AppColors.primarySoft.withValues(alpha: 0.45),
                              align: TextAlign.right,
                              bold: true,
                            ),
                          ),
                        ],
                      ],
                    ),
                ],
              ),
            );
            if (constraints.maxWidth >= minW) return table;
            return SingleChildScrollView(scrollDirection: Axis.horizontal, child: table);
          },
        ),
      ),
    );
  }
}
