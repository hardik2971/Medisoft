import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

/// Place order → Party name, Net/PTR, products (same as order app).
/// When a product is added, its last 4–5 purchases by this party are shown.
/// Rates are always taken live from the product master (and re-validated server-side).
class PlaceOrderScreen extends ConsumerStatefulWidget {
  const PlaceOrderScreen({super.key, this.partyId, this.productId, this.editOrder});
  final String? partyId;
  final String? productId;
  final SalesOrder? editOrder;
  @override
  ConsumerState<PlaceOrderScreen> createState() => _PlaceOrderScreenState();
}

class _PlaceOrderScreenState extends ConsumerState<PlaceOrderScreen> {
  Party? _party;
  RateType _rate = RateType.net;
  final List<OrderItem> _items = [];
  final _remarks = TextEditingController();
  bool _busy = false;
  bool _init = false;

  List<String> _siblingPartyIds(Party p, List<Party> parties) => p.relatedDoctorId.isEmpty
      ? const []
      : [for (final other in parties) if (other.relatedDoctorId == p.relatedDoctorId && other.id != p.id) other.id];

  void _initOnce(List<Party> parties, List<Product> products) {
    if (_init || parties.isEmpty) return;
    _init = true;
    final e = widget.editOrder;
    if (e != null) {
      _party = parties.where((p) => p.id == e.partyId).firstOrNull;
      _rate = e.rateType == RateType.custom ? RateType.net : e.rateType;
      _items.addAll(e.items);
      _remarks.text = e.remarks;
      return;
    }
    if (widget.partyId != null) {
      _party = parties.where((p) => p.id == widget.partyId).firstOrNull;
      if (_party != null) _rate = _party!.rateType == RateType.custom ? RateType.net : _party!.rateType;
    }
    if (widget.productId != null) {
      final prod = products.where((p) => p.id == widget.productId).firstOrNull;
      if (prod != null) WidgetsBinding.instance.addPostFrameCallback((_) => _addProduct(prod));
    }
  }

  /// Re-price every line when the master rate or rate type changes ("rate change in master auto-changes in app").
  List<OrderItem> _priced(List<Product> products, Map<String, Batch> batchById) {
    final byId = {for (final p in products) p.id: p};
    return _items.map((it) {
      if (it.customRate) return it;
      final p = byId[it.productId];
      if (p == null) return it;
      final b = it.batchId.isNotEmpty ? batchById[it.batchId] : null;
      return it.copyWith(rate: b != null ? b.rateFor(_rate, p) : p.rateFor(_rate));
    }).toList();
  }

  Future<void> _addProduct(Product p, {Batch? initialBatch, String? editKey, List<String> siblingPartyIds = const []}) async {
    if (_party == null) {
      toast(context, 'Select a party first', error: true);
      return;
    }
    final targetKey = editKey ?? '${p.id}::${initialBatch?.id ?? ''}';
    final existing = _items.indexWhere((e) => '${e.productId}::${e.batchId}' == targetKey);
    final res = await showModalBottomSheet<OrderItem>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _QtySheet(
        product: p,
        party: _party!,
        rateType: _rate,
        siblingPartyIds: siblingPartyIds,
        initialBatch: initialBatch,
        initial: existing >= 0 ? _items[existing] : null,
      ),
    );
    if (res == null) return;
    HapticFeedback.mediumImpact();
    setState(() {
      final resKey = '${res.productId}::${res.batchId}';
      final matchIdx = existing >= 0 ? existing : _items.indexWhere((e) => '${e.productId}::${e.batchId}' == resKey);
      if (matchIdx >= 0) {
        _items[matchIdx] = res;
      } else {
        _items.add(res);
      }
    });
  }

  Future<void> _submit(List<OrderItem> priced) async {
    if (_party == null || priced.isEmpty) return;
    setState(() => _busy = true);
    try {
      final payload = _rate == RateType.custom ? priced.map((e) => e.copyWith(customRate: true)).toList() : priced;
      final res = await ref.read(repoProvider).placeOrder(orderId: widget.editOrder?.id, partyId: _party!.id, rateType: _rate, items: payload, remarks: _remarks.text.trim());
      if (!mounted) return;
      HapticFeedback.heavyImpact();
      await showDialog(
        context: context,
        builder: (_) => _SuccessDialog(orderNo: res['orderNo'], total: (res['total'] as num?)?.toDouble() ?? 0),
      );
      if (mounted) context.pushReplacement('/order/${res['orderId']}');
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final parties = ref.watch(partiesProvider).value ?? const <Party>[];
    final products = ref.watch(productsProvider).value ?? const <Product>[];
    final batches = ref.watch(stockBatchesProvider).value ?? const <Batch>[];
    final batchById = {for (final b in batches) b.id: b};
    final batchesByProd = <String, List<Batch>>{};
    for (final b in batches) {
      if (b.expiryLevel == 2) continue;
      (batchesByProd[b.productId] ??= []).add(b);
    }
    for (final list in batchesByProd.values) {
      list.sort(compareExpiry);
    }
    _initOnce(parties, products);
    final priced = _priced(products, batchById);
    final sub = priced.fold<double>(0, (s, e) => s + e.taxable);
    final gst = priced.fold<double>(0, (s, e) => s + e.gst);
    final total = sub + gst;

    return PremiumPage(
      title: widget.editOrder == null ? 'Place order' : 'Update order #${widget.editOrder!.orderNo}',
      subtitle: _party?.name ?? 'Select party',
      bottom: SafeArea(
        minimum: const EdgeInsets.fromLTRB(16, 0, 16, 12),
        child: GlassCard(
          padding: const EdgeInsets.fromLTRB(18, 12, 12, 12),
          child: Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                Text('${priced.length} items · GST ${inr(gst)}', style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
                TweenAnimationBuilder<double>(
                  tween: Tween(end: total),
                  duration: const Duration(milliseconds: 500),
                  curve: Curves.easeOutCubic,
                  builder: (_, v, _) => Text(inr(v), style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
                ),
              ]),
            ),
            GradientButton(label: widget.editOrder == null ? 'Place' : 'Update', icon: Icons.send_rounded, expanded: false, loading: _busy, onPressed: priced.isEmpty || _party == null || !_party!.canOrder ? null : () => _submit(priced)),
          ]),
        ),
      ),
      slivers: [
        SliverPadding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          sliver: SliverList.list(children: [
            GlassCard(
              child: Column(children: [
                PickerField(
                  label: 'Party *',
                  icon: Icons.storefront_outlined,
                  value: _party?.name,
                  onTap: widget.editOrder != null
                      ? () {}
                      : () async {
                          final p = await showPickerSheet<Party>(context, title: 'Select party', items: parties, label: (p) => p.name, subtitle: (p) => '${p.areaName} · O/S ${inrCompact(p.outstanding)}${p.isPending ? ' · awaiting approval' : (p.isRejected ? ' · rejected' : '')}');
                          if (p != null) setState(() { _party = p; _rate = p.rateType == RateType.custom ? RateType.net : p.rateType; });
                        },
                ),
                SegmentedButton<RateType>(
                  segments: const [
                    ButtonSegment(value: RateType.net, label: Text('Net rate'), icon: Icon(Icons.sell_outlined)),
                    ButtonSegment(value: RateType.retail, label: Text('PTR'), icon: Icon(Icons.local_offer_outlined)),
                    ButtonSegment(value: RateType.pts, label: Text('PTS'), icon: Icon(Icons.warehouse_outlined)),
                  ],
                  selected: {_rate},
                  onSelectionChanged: (s) => setState(() => _rate = s.first),
                ),
                if (_party != null && parseScheme(_party!.scheme) != null) ...[
                  const SizedBox(height: 12),
                  Row(children: [
                    const Icon(Icons.card_giftcard_rounded, size: 16, color: AppColors.violet),
                    const SizedBox(width: 6),
                    Expanded(child: Text('Scheme ${_party!.scheme} applies — free qty is added automatically', style: const TextStyle(color: AppColors.violet, fontWeight: FontWeight.w600))),
                  ]).animate().fadeIn().slideX(begin: 0.05),
                ],
                if (_party != null && !_party!.canOrder) ...[
                  const SizedBox(height: 12),
                  Row(children: [
                    const Icon(Icons.lock_outline_rounded, size: 16, color: AppColors.danger),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        _party!.isPending ? 'This party is awaiting admin approval — orders are blocked.' : 'This party was rejected by admin — orders are blocked.',
                        style: const TextStyle(color: AppColors.danger, fontWeight: FontWeight.w600),
                      ),
                    ),
                  ]).animate().fadeIn().shake(hz: 3, offset: const Offset(2, 0)),
                ],
                if (_party != null && _party!.outstanding > 0) ...[
                  const SizedBox(height: 12),
                  Row(children: [const Icon(Icons.info_outline_rounded, size: 16, color: AppColors.warning), const SizedBox(width: 6), Text('Outstanding ${inr(_party!.outstanding)}', style: const TextStyle(color: AppColors.warning))]),
                ],
              ]),
            ).stagger(0),
            const SizedBox(height: 14),
            Pressable(
              onTap: () async {
                final picks = <({Product product, Batch? batch})>[
                  for (final p in products)
                    if ((batchesByProd[p.id] ?? const []).isNotEmpty)
                      for (final b in batchesByProd[p.id]!) (product: p, batch: b)
                    else
                      (product: p, batch: null),
                ];
                final pick = await showPickerSheet<({Product product, Batch? batch})>(
                  context,
                  title: 'Add product (batch-wise)',
                  items: picks,
                  label: (x) => x.batch == null ? x.product.name : '${x.product.name} · Batch ${x.batch!.batchNo}',
                  subtitle: (x) {
                    final p = x.product;
                    final b = x.batch;
                    if (b == null) {
                      return '${p.packing} · ${_rate.short} ₹${p.rateFor(_rate)} · MRP ₹${p.mrp} · Stock ${p.stock}';
                    }
                    final mrp = b.mrp > 0 ? b.mrp : p.mrp;
                    return 'Exp ${b.expiryText} · Stock ${b.stock} · ${_rate.short} ${inr(b.rateFor(_rate, p))} · MRP ${inr(mrp)}';
                  },
                );
                if (pick != null) _addProduct(pick.product, initialBatch: pick.batch, siblingPartyIds: _party != null ? _siblingPartyIds(_party!, parties) : const []);
              },
              child: Container(
                height: 60,
                decoration: BoxDecoration(borderRadius: BorderRadius.circular(18), border: Border.all(color: AppColors.primary.withValues(alpha: 0.5), width: 1.4), color: AppColors.primary.withValues(alpha: 0.06)),
                child: const Row(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(Icons.add_circle_rounded, color: AppColors.primary), SizedBox(width: 10), Text('Add product', style: TextStyle(fontWeight: FontWeight.w700, color: AppColors.primary))]),
              ),
            ).stagger(1),
            const SizedBox(height: 14),
            for (final (i, it) in priced.indexed)
              Padding(
                key: ValueKey('${it.productId}::${it.batchId}'),
                padding: const EdgeInsets.only(bottom: 10),
                child: Dismissible(
                  key: ValueKey('d-${it.productId}::${it.batchId}'),
                  direction: DismissDirection.endToStart,
                  background: Container(
                    alignment: Alignment.centerRight,
                    padding: const EdgeInsets.only(right: 24),
                    decoration: BoxDecoration(color: AppColors.danger.withValues(alpha: 0.25), borderRadius: BorderRadius.circular(22)),
                    child: const Icon(Icons.delete_outline_rounded, color: AppColors.danger),
                  ),
                  onDismissed: (_) => setState(() => _items.removeWhere((e) => e.productId == it.productId && e.batchId == it.batchId)),
                  child: GlassCard(
                    padding: const EdgeInsets.all(14),
                    onTap: () {
                      final p = products.where((p) => p.id == it.productId).firstOrNull;
                      if (p != null) {
                        _addProduct(
                          p,
                          initialBatch: it.batchId.isNotEmpty ? batchById[it.batchId] : null,
                          editKey: '${it.productId}::${it.batchId}',
                          siblingPartyIds: _party != null ? _siblingPartyIds(_party!, parties) : const [],
                        );
                      }
                    },
                    child: Row(children: [
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(it.productName, style: const TextStyle(fontWeight: FontWeight.w700)),
                          if (it.batchNo.isNotEmpty)
                            Text('Batch ${it.batchNo}${it.expiry.isNotEmpty ? ' · Exp ${fmtExpiry(it.expiry)}' : ''}', style: const TextStyle(color: AppColors.primaryDeep, fontSize: 11.5, fontWeight: FontWeight.w700)),
                          Text('${it.qty}${it.free > 0 ? ' + ${it.free} free' : ''} × ₹${it.rate}${it.customRate || _rate == RateType.custom ? ' (Prev rate)' : ''}${it.discPct > 0 ? ' · ${it.discPct}% off' : ''} · GST ${it.gstPct}%', style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
                        ]),
                      ),
                      Text(inr(it.amount), style: const TextStyle(fontWeight: FontWeight.w800)),
                    ]),
                  ),
                ),
              ).animate().fadeIn(duration: 300.ms).slideX(begin: 0.1, delay: (i * 20).ms),
            if (priced.isEmpty) const EmptyState(icon: Icons.shopping_basket_outlined, title: 'Cart is empty', message: 'Add products — their last purchase history for this party will appear.'),
            if (priced.isNotEmpty) AppField(label: 'Remarks', controller: _remarks, icon: Icons.notes_rounded, maxLines: 2, caps: TextCapitalization.sentences),
          ]),
        ),
      ],
    );
  }
}

class _QtySheet extends ConsumerStatefulWidget {
  const _QtySheet({
    required this.product,
    required this.party,
    required this.rateType,
    this.siblingPartyIds = const [],
    this.initialBatch,
    this.initial,
  });
  final Product product;
  final Party party;
  final RateType rateType;
  final List<String> siblingPartyIds;
  final Batch? initialBatch;
  final OrderItem? initial;
  @override
  ConsumerState<_QtySheet> createState() => _QtySheetState();
}

class _QtySheetState extends ConsumerState<_QtySheet> {
  late int _qty = widget.initial?.qty ?? 1;
  late String _batchId = widget.initial?.batchId ?? widget.initialBatch?.id ?? '';
  late bool _batchPicked = widget.initial != null || widget.initialBatch != null;
  late final _free = TextEditingController(text: '${widget.initial?.free ?? schemeFreeFor(widget.party.scheme, _qty)}');
  /// Once the user types a free qty (or picks history) we stop auto-filling it from the party scheme.
  late bool _freeTouched = widget.initial != null && widget.initial!.free != schemeFreeFor(widget.party.scheme, widget.initial!.qty);
  late bool _customRate = widget.initial?.customRate == true || widget.rateType == RateType.custom;
  late bool _customTouched = widget.initial != null;
  late bool _rateTouched = widget.initial?.customRate == true;
  late final _disc = TextEditingController(text: '${widget.initial?.discPct ?? widget.party.discountPct}');
  late final _rateCtrl = TextEditingController(
    text: _fmtNum(
      widget.initial?.customRate == true
          ? widget.initial!.rate
          : ((widget.initialBatch?.mrp ?? 0) > 0 ? widget.initialBatch!.mrp : widget.product.mrp),
    ),
  );
  late final Future<List<ProductHistoryEntry>> _history;
  List<ProductHistoryEntry>? _historyEntries;

  String _fmtNum(double v) => v == v.roundToDouble() ? '${v.toInt()}' : v.toStringAsFixed(2);

  double _currentMrp() {
    final allBatches = ref.read(productBatchesProvider(widget.product.id)).value ?? const <Batch>[];
    final b = allBatches.where((x) => x.id == _batchId).firstOrNull ?? widget.initialBatch;
    return (b != null && b.mrp > 0) ? b.mrp : widget.product.mrp;
  }

  @override
  void initState() {
    super.initState();
    _history = ref.read(repoProvider).productHistory(widget.party.id, widget.product.id, doctorPartyIds: widget.siblingPartyIds);
    _history.then((list) {
      if (!mounted) return;
      setState(() {
        _historyEntries = list;
        if (!_customTouched && widget.initial == null && list.isNotEmpty && list.first.rate > 0 && !_rateTouched) {
          _customRate = true;
          _rateCtrl.text = _fmtNum(list.first.rate);
        } else if (_customRate && !_rateTouched) {
          final def = list.isNotEmpty && list.first.rate > 0 ? list.first.rate : _currentMrp();
          _rateCtrl.text = _fmtNum(def);
        }
      });
    });
  }

  @override
  void dispose() {
    _free.dispose();
    _disc.dispose();
    _rateCtrl.dispose();
    super.dispose();
  }

  void _setQty(int v) => setState(() {
        _qty = v;
        if (!_freeTouched) _free.text = '${schemeFreeFor(widget.party.scheme, v)}';
      });

  @override
  Widget build(BuildContext context) {
    final p = widget.product;
    final allBatches = ref.watch(productBatchesProvider(p.id)).value ?? const <Batch>[];
    final batches = allBatches.where((b) => (b.stock > 0 && b.expiryLevel != 2) || b.id == _batchId).toList()..sort(compareExpiry);
    if (!_batchPicked && batches.isNotEmpty) {
      _batchId = batches.first.id;
      _batchPicked = true;
    }
    final selectedBatch = batches.where((b) => b.id == _batchId).firstOrNull;
    final fallbackType = widget.rateType == RateType.custom ? widget.party.rateType : widget.rateType;
    final baseRate = selectedBatch != null ? selectedBatch.rateFor(fallbackType, p) : p.rateFor(fallbackType);
    final activeMrp = (selectedBatch != null && selectedBatch.mrp > 0) ? selectedBatch.mrp : p.mrp;
    final activeStock = selectedBatch != null ? selectedBatch.stock : p.stock;
    final lastGivenRate = (_historyEntries != null && _historyEntries!.isNotEmpty && _historyEntries!.first.rate > 0) ? _historyEntries!.first.rate : null;
    final defaultNewRate = lastGivenRate ?? activeMrp;
    final typedRate = double.tryParse(_rateCtrl.text.trim());
    final activeRate = _customRate ? ((typedRate != null && typedRate >= 0) ? typedRate : defaultNewRate) : baseRate;
    final rateLabel = _customRate ? 'Prev rate' : fallbackType.short;

    return Padding(
      padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.viewInsetsOf(context).bottom + 16),
      child: SingleChildScrollView(
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(p.name, style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
          Text('${p.packing} · ${p.company} · MRP ₹$activeMrp · $rateLabel ₹${_fmtNum(activeRate)} · Stock $activeStock', style: const TextStyle(color: AppColors.textMuted)),
          if (batches.isNotEmpty) ...[
            const SizedBox(height: 14),
            const Text('BATCHES (STOCK & PRICE)', style: TextStyle(color: AppColors.primary, fontWeight: FontWeight.w800, fontSize: 12, letterSpacing: 1.2)),
            const SizedBox(height: 8),
            SizedBox(
              height: 74,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                itemCount: batches.length,
                separatorBuilder: (_, _) => const SizedBox(width: 8),
                itemBuilder: (_, i) {
                  final b = batches[i];
                  final sel = b.id == _batchId;
                  final bRate = _customRate ? defaultNewRate : b.rateFor(fallbackType, p);
                  final bMrp = b.mrp > 0 ? b.mrp : p.mrp;
                  return ChoiceChip(
                    selected: sel,
                    onSelected: (_) => setState(() {
                      _batchId = b.id;
                      _batchPicked = true;
                      if (_customRate && !_rateTouched && lastGivenRate == null) {
                        _rateCtrl.text = _fmtNum(bMrp);
                      }
                    }),
                    label: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('${b.batchNo} · Exp ${b.expiryText}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12)),
                        Text('Stock ${b.stock} · $rateLabel ${inr(bRate)} · MRP ${inr(bMrp)}', style: const TextStyle(fontSize: 11)),
                      ],
                    ),
                  );
                },
              ),
            ),
          ],
          const SizedBox(height: 16),
        const Text('LAST PURCHASES', style: TextStyle(color: AppColors.primary, fontWeight: FontWeight.w800, fontSize: 12, letterSpacing: 1.2)),
        const SizedBox(height: 8),
        FutureBuilder<List<ProductHistoryEntry>>(
          future: _history,
          builder: (_, s) {
            if (!s.hasData) return const LinearProgressIndicator(minHeight: 2);
            if (s.data!.isEmpty) return const Text('First order of this product for this party', style: TextStyle(color: AppColors.textMuted));
            return Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final h in s.data!.take(5))
                  ActionChip(
                    avatar: const Icon(Icons.history_rounded, size: 16),
                    label: Text('${fmtDateShort(h.date)} · ${h.qty}${h.free > 0 ? '+${h.free}' : ''} @ ₹${h.rate}'),
                    onPressed: () => setState(() {
                      _qty = h.qty;
                      _free.text = '${h.free}';
                      _freeTouched = true;
                      if (h.rate > 0) {
                        _customRate = true;
                        _rateTouched = true;
                        _rateCtrl.text = _fmtNum(h.rate);
                      }
                    }),
                  ),
              ],
            ).animate().fadeIn();
          },
        ),
        const SizedBox(height: 20),
        Row(children: [
          const Text('Quantity', style: TextStyle(fontWeight: FontWeight.w700)),
          const Spacer(),
          _stepBtn(Icons.remove_rounded, () => _setQty((_qty - 1).clamp(1, 99999))),
          GestureDetector(
            onTap: () async {
              final c = TextEditingController(text: '$_qty');
              final v = await showDialog<int>(
                context: context,
                builder: (ctx) => AlertDialog(
                  title: const Text('Quantity'),
                  content: TextField(controller: c, autofocus: true, keyboardType: TextInputType.number),
                  actions: [TextButton(onPressed: () => Navigator.pop(ctx, int.tryParse(c.text)), child: const Text('OK'))],
                ),
              );
              if (v != null && v > 0) _setQty(v);
            },
            child: AnimatedSwitcher(
              duration: const Duration(milliseconds: 200),
              transitionBuilder: (c, a) => ScaleTransition(scale: a, child: c),
              child: SizedBox(key: ValueKey(_qty), width: 70, child: Text('$_qty', textAlign: TextAlign.center, style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w800))),
            ),
          ),
          _stepBtn(Icons.add_rounded, () => _setQty(_qty + 1)),
        ]),
        const SizedBox(height: 16),
        if (parseScheme(widget.party.scheme) != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Pill('Scheme ${widget.party.scheme} applies · ${schemeFreeFor(widget.party.scheme, _qty)} free', color: AppColors.violet, icon: Icons.card_giftcard_rounded),
          ),
        Row(children: [
          FilterChip(
            selected: _customRate,
            avatar: Icon(_customRate ? Icons.check_circle_rounded : Icons.edit_note_rounded, size: 18),
            label: const Text('Prev rate', style: TextStyle(fontWeight: FontWeight.w700)),
            onSelected: (on) => setState(() {
              _customTouched = true;
              _customRate = on;
              if (on) {
                _rateTouched = false;
                _rateCtrl.text = _fmtNum(defaultNewRate);
              }
            }),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              _customRate
                  ? (lastGivenRate != null ? 'Default: last rate ₹${_fmtNum(lastGivenRate)}' : 'No past order · default MRP ₹${_fmtNum(activeMrp)}')
                  : '${fallbackType.short}: ₹${_fmtNum(baseRate)}',
              style: const TextStyle(color: AppColors.textMuted, fontSize: 12),
            ),
          ),
        ]),
        if (_customRate) ...[
          const SizedBox(height: 10),
          Row(children: [
            Expanded(
              child: AppField(
                label: 'Prev rate (₹)',
                controller: _rateCtrl,
                keyboard: const TextInputType.numberWithOptions(decimal: true),
                onChanged: (_) => setState(() => _rateTouched = true),
              ),
            ),
            const SizedBox(width: 8),
            TextButton(
              onPressed: () => setState(() {
                _rateTouched = false;
                _rateCtrl.text = _fmtNum(defaultNewRate);
              }),
              child: Text(lastGivenRate != null ? 'Use last' : 'Use MRP'),
            ),
          ]),
        ] else
          const SizedBox(height: 8),
        Row(children: [
          Expanded(child: AppField(label: 'Free qty', controller: _free, keyboard: TextInputType.number, onChanged: (_) => _freeTouched = true)),
          const SizedBox(width: 12),
          Expanded(child: AppField(label: 'Disc %', controller: _disc, keyboard: const TextInputType.numberWithOptions(decimal: true), onChanged: (_) => setState(() {}))),
        ]),
        GradientButton(
          label: '${widget.initial == null ? 'Add' : 'Update'} · ${inr(_qty * activeRate * (1 - (double.tryParse(_disc.text) ?? 0) / 100) * (1 + p.gstPct / 100))}',
          icon: Icons.add_shopping_cart_rounded,
          onPressed: () => Navigator.pop(
            context,
            OrderItem(
              productId: p.id,
              productName: p.name,
              packing: p.packing,
              batchId: selectedBatch?.id ?? '',
              batchNo: selectedBatch?.batchNo ?? '',
              expiry: selectedBatch?.expiryText ?? '',
              mrp: activeMrp,
              qty: _qty,
              free: math.max(int.tryParse(_free.text) ?? 0, schemeFreeFor(widget.party.scheme, _qty)),
              rate: activeRate,
              customRate: _customRate,
              discPct: double.tryParse(_disc.text) ?? 0,
              gstPct: p.gstPct,
            ),
          ),
        ),
      ]),
      ),
    );
  }

  Widget _stepBtn(IconData i, VoidCallback f) => Pressable(
        onTap: f,
        child: Container(width: 44, height: 44, decoration: BoxDecoration(gradient: AppColors.primaryGradient, borderRadius: BorderRadius.circular(14)), child: Icon(i, color: Colors.white)),
      );
}

class _SuccessDialog extends StatelessWidget {
  const _SuccessDialog({required this.orderNo, required this.total});
  final dynamic orderNo;
  final double total;
  @override
  Widget build(BuildContext context) => Dialog(
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Container(
              width: 90,
              height: 90,
              decoration: const BoxDecoration(shape: BoxShape.circle, gradient: AppColors.primaryGradient),
              child: const Icon(Icons.check_rounded, size: 52, color: Colors.white),
            ).animate().scale(begin: const Offset(0, 0), duration: 600.ms, curve: Curves.elasticOut).then().shimmer(duration: 900.ms),
            const SizedBox(height: 18),
            Text('Order #$orderNo placed', style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)).animate().fadeIn(delay: 250.ms),
            const SizedBox(height: 4),
            Text(inr(total), style: const TextStyle(color: AppColors.textMuted, fontSize: 16)).animate().fadeIn(delay: 350.ms),
            const SizedBox(height: 22),
            GradientButton(label: 'View order', onPressed: () => Navigator.pop(context)),
          ]),
        ),
      );
}
