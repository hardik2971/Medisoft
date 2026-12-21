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
  const PlaceOrderScreen({super.key, this.partyId, this.productId, this.editOrder, this.draft});
  final String? partyId;
  final String? productId;
  final SalesOrder? editOrder;
  final OrderDraft? draft;
  @override
  ConsumerState<PlaceOrderScreen> createState() => _PlaceOrderScreenState();
}

class _PlaceOrderScreenState extends ConsumerState<PlaceOrderScreen> {
  Party? _party;
  RateType _rate = RateType.net;
  bool _ptrToNet = false;
  final List<OrderItem> _items = [];
  final _remarks = TextEditingController();
  bool _busy = false;
  bool _init = false;
  late String _draftId = widget.draft?.id ?? '${ref.read(authStateProvider).valueOrNull?.uid ?? 'local'}_${DateTime.now().millisecondsSinceEpoch}';
  Map<String, List<ProductHistoryEntry>> _partyHistory = const {};
  String _loadedHistPartyId = '';

  @override
  void initState() {
    super.initState();
    _remarks.addListener(_onDraftDirty);
  }

  @override
  void dispose() {
    _remarks.removeListener(_onDraftDirty);
    _remarks.dispose();
    super.dispose();
  }

  void _onDraftDirty() {
    if (_init && widget.editOrder == null && _party != null && _items.isNotEmpty) {
      _saveDraft();
    }
  }

  void _saveDraft() {
    if (widget.editOrder != null || _party == null || _items.isEmpty) return;
    final me = ref.read(currentUserProvider).valueOrNull;
    final products = ref.read(productsProvider).valueOrNull ?? const <Product>[];
    final priced = _priced(products);
    final total = priced.fold<double>(0, (s, e) => s + e.taxable + e.gst);
    ref.read(localOrderDraftsProvider.notifier).upsert(OrderDraft(
          id: _draftId,
          partyId: _party!.id,
          partyName: _party!.name,
          mrId: me?.id ?? '',
          rateType: _rate,
          ptrToNet: _ptrToNet,
          remarks: _remarks.text.trim(),
          items: List<OrderItem>.from(priced),
          estimatedTotal: total,
          updatedAt: DateTime.now(),
        ));
  }

  void _loadPartyHistory(Party p, List<Party> parties) {
    if (_loadedHistPartyId == p.id) return;
    _loadedHistPartyId = p.id;
    ref.read(repoProvider).allPartyProductHistories(p.id, doctorPartyIds: _siblingPartyIds(p, parties)).then((map) {
      if (!mounted || _party?.id != p.id) return;
      setState(() => _partyHistory = map);
    });
  }

  double _ptrAdjustedNet(Product p, Party party) {
    final sch = parseScheme(party.scheme);
    if (sch == null || p.ptr <= 0) return p.netRate;
    return double.parse(((p.ptr * sch.buy) / (sch.buy + sch.free)).toStringAsFixed(2));
  }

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
      _ptrToNet = e.items.any((it) => it.ptrToNet);
      _items.addAll(e.items);
      _remarks.text = e.remarks;
      if (_party != null) _loadPartyHistory(_party!, parties);
      return;
    }
    final d = widget.draft;
    if (d != null) {
      _party = parties.where((p) => p.id == d.partyId).firstOrNull;
      _rate = d.rateType == RateType.custom ? RateType.net : d.rateType;
      _ptrToNet = d.ptrToNet;
      _items.addAll(d.items);
      _remarks.text = d.remarks;
      if (_party != null) _loadPartyHistory(_party!, parties);
      return;
    }
    if (widget.partyId != null) {
      _party = parties.where((p) => p.id == widget.partyId).firstOrNull;
      if (_party != null) {
        _rate = _party!.rateType == RateType.custom ? RateType.net : _party!.rateType;
        _loadPartyHistory(_party!, parties);
      }
    }
    if (widget.productId != null) {
      final prod = products.where((p) => p.id == widget.productId).firstOrNull;
      if (prod != null) WidgetsBinding.instance.addPostFrameCallback((_) => _addProduct(prod));
    }
  }

  /// Re-price every line when the master rate or rate type changes ("rate change in master auto-changes in app").
  List<OrderItem> _priced(List<Product> products) {
    final byId = {for (final p in products) p.id: p};
    return _items.map((it) {
      if (it.customRate) return it;
      final p = byId[it.productId];
      if (p == null) return it;
      if ((_ptrToNet || it.ptrToNet) && _party != null) {
        return it.copyWith(rate: _ptrAdjustedNet(p, _party!), free: 0, ptrToNet: true);
      }
      return it.copyWith(rate: p.rateFor(_rate), ptrToNet: false);
    }).toList();
  }

  Future<void> _addProduct(Product p, {int? totalStock, List<String> siblingPartyIds = const []}) async {
    if (_party == null) {
      toast(context, 'Select a party first', error: true);
      return;
    }
    final me = ref.read(currentUserProvider).valueOrNull;
    final sc = ref.read(saleControlsProvider).valueOrNull;
    final allowed = sc?.isProductAllowed(p, me?.isAdmin == true ? null : me?.id) ?? (p.active && !p.saleBlocked);
    if (!allowed) {
      toast(context, '${p.name} is blocked from sale', error: true);
      return;
    }
    final existing = _items.indexWhere((e) => e.productId == p.id);
    final res = await showModalBottomSheet<OrderItem>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _QtySheet(
        product: p,
        party: _party!,
        rateType: _rate,
        ptrToNet: _ptrToNet,
        isAdmin: me?.isAdmin == true,
        totalStock: totalStock,
        siblingPartyIds: siblingPartyIds,
        prefetchedHistory: _partyHistory[p.id],
        initial: existing >= 0 ? _items[existing] : null,
      ),
    );
    if (res == null) return;
    HapticFeedback.mediumImpact();
    setState(() {
      final matchIdx = existing >= 0 ? existing : _items.indexWhere((e) => e.productId == res.productId);
      if (matchIdx >= 0) {
        _items[matchIdx] = res;
      } else {
        _items.insert(0, res);
      }
    });
    _saveDraft();
  }

  Future<void> _submit(List<OrderItem> priced) async {
    if (_party == null || priced.isEmpty) return;
    setState(() => _busy = true);
    try {
      final payload = _rate == RateType.custom ? priced.map((e) => e.copyWith(customRate: true)).toList() : priced;
      final res = await ref.read(repoProvider).placeOrder(orderId: widget.editOrder?.id, partyId: _party!.id, rateType: _rate, items: payload, remarks: _remarks.text.trim());
      if (widget.editOrder == null) ref.read(localOrderDraftsProvider.notifier).remove(_draftId);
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
    final me = ref.watch(currentUserProvider).valueOrNull;
    final isAdmin = me?.isAdmin == true;
    final parties = ref.watch(partiesProvider).valueOrNull ?? const <Party>[];
    final products = ref.watch(productsProvider).valueOrNull ?? const <Product>[];
    final saleControls = ref.watch(saleControlsProvider).valueOrNull;
    final drafts = ref.watch(orderDraftsProvider);
    final batches = ref.watch(stockBatchesProvider).valueOrNull ?? const <Batch>[];
    final prodById = {for (final p in products) p.id: p};
    final stockByProd = <String, int>{};
    for (final b in batches) {
      if (b.expiryLevel == 2 || b.stock <= 0) continue;
      stockByProd[b.productId] = (stockByProd[b.productId] ?? 0) + b.stock;
    }
    _initOnce(parties, products);
    final priced = _priced(products);
    final sub = priced.fold<double>(0, (s, e) => s + e.taxable);
    final gst = priced.fold<double>(0, (s, e) => s + e.gst);
    final rawTotal = sub + gst;
    final total = rawTotal.roundToDouble();
    final roundOff = ((total - rawTotal) * 100).round() / 100;

    return PopScope(
      onPopInvokedWithResult: (didPop, _) {
        if (didPop && widget.editOrder == null && _party != null && _items.isNotEmpty) {
          _saveDraft();
        }
      },
      child: PremiumPage(
      title: widget.editOrder == null ? 'Place order' : 'Update order #${widget.editOrder!.orderNo}',
      subtitle: _party?.name ?? 'Select party',
      bottom: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
          child: Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                Text(
                  '${priced.length} items · GST ${inr(gst)}${roundOff.abs() >= 0.005 ? ' · R/O ${roundOff >= 0 ? '+' : '−'}${inr(roundOff.abs())}' : ''}',
                  style: const TextStyle(color: AppColors.textMuted, fontSize: 12),
                ),
                TweenAnimationBuilder<double>(
                  tween: Tween(end: total),
                  duration: const Duration(milliseconds: 400),
                  curve: Curves.easeOutCubic,
                  builder: (_, v, _) => Text(inrCompact(v.roundToDouble()), style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
                ),
              ]),
            ),
            GradientButton(label: widget.editOrder == null ? 'Place order' : 'Update order', icon: Icons.send_rounded, expanded: false, loading: _busy, onPressed: priced.isEmpty || _party == null || !_party!.canOrder ? null : () => _submit(priced)),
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
                          final allowedParties = parties.where((p) => saleControls?.isPartyAllowed(p, me, forOrder: true) ?? true).toList();
                          final p = await showPickerSheet<Party>(
                            context,
                            title: 'Select party',
                            items: allowedParties,
                            label: (p) => p.name,
                            subtitle: (p) {
                              final canOs = saleControls?.canSeePartyOutstanding(p, me) ?? true;
                              final osPart = canOs ? ' · O/S ${inrCompact(p.outstanding)}' : '';
                              return '${p.areaName}$osPart${p.isPending ? ' · awaiting approval' : (p.isRejected ? ' · rejected' : '')}';
                            },
                          );
                          if (p != null) {
                            setState(() {
                              _party = p;
                              _rate = p.rateType == RateType.custom ? RateType.net : p.rateType;
                              _ptrToNet = false;
                              _partyHistory = const {};
                              _loadedHistPartyId = '';
                            });
                            _loadPartyHistory(p, parties);
                          }
                        },
                ),
                SegmentedButton<RateType>(
                  segments: const [
                    ButtonSegment(value: RateType.net, label: Text('Net rate'), icon: Icon(Icons.sell_outlined)),
                    ButtonSegment(value: RateType.retail, label: Text('PTR'), icon: Icon(Icons.local_offer_outlined)),
                    ButtonSegment(value: RateType.pts, label: Text('PTS'), icon: Icon(Icons.warehouse_outlined)),
                  ],
                  selected: {_rate},
                  onSelectionChanged: (s) => setState(() { _rate = s.first; _ptrToNet = false; }),
                ),
                if (_party != null && _party!.rateType == RateType.retail && parseScheme(_party!.scheme) != null) ...[
                  const SizedBox(height: 10),
                  SwitchListTile.adaptive(
                    contentPadding: EdgeInsets.zero,
                    dense: true,
                    title: Text('Convert PTR + (${_party!.scheme}) → Net', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
                    subtitle: Text(_ptrToNet ? 'Adjusted Net rate applied · Free qty = 0' : 'Apply scheme free qty on PTR', style: const TextStyle(fontSize: 11.5)),
                    value: _ptrToNet,
                    onChanged: (on) => setState(() {
                      _ptrToNet = on;
                      _rate = on ? RateType.net : RateType.retail;
                      for (var i = 0; i < _items.length; i++) {
                        final it = _items[i];
                        _items[i] = on
                            ? it.copyWith(free: 0, ptrToNet: true)
                            : it.copyWith(free: math.max(it.free, schemeFreeFor(_party!.scheme, it.qty)), ptrToNet: false);
                      }
                    }),
                  ),
                ],
                if (_party != null && parseScheme(_party!.scheme) != null && !_ptrToNet) ...[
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
                if (_party != null && _party!.outstanding > 0 && (saleControls?.canSeePartyOutstanding(_party!, me) ?? true)) ...[
                  const SizedBox(height: 12),
                  Row(children: [const Icon(Icons.info_outline_rounded, size: 16, color: AppColors.warning), const SizedBox(width: 6), Text('Outstanding ${inr(_party!.outstanding)}', style: const TextStyle(color: AppColors.warning))]),
                ],
              ]),
            ).stagger(0),
            const SizedBox(height: 14),
            Pressable(
              onTap: () async {
                final saleProds = products.where((p) => saleControls?.isProductAllowed(p, isAdmin ? null : me?.id) ?? (p.active && !p.saleBlocked)).toList();
                final pick = await showPickerSheet<Product>(
                  context,
                  title: 'Add product',
                  items: saleProds,
                  label: (p) => p.name,
                  subtitle: (p) {
                    final st = stockByProd[p.id] ?? p.stock;
                    final last = _partyHistory[p.id]?.firstOrNull;
                    final ratePart = last != null && last.rate > 0
                        ? 'Prev ${inr(last.rate)}'
                        : '${_ptrToNet ? 'Net (sch.)' : _rate.short} ${inr(_ptrToNet && _party != null ? _ptrAdjustedNet(p, _party!) : p.rateFor(_rate))}';
                    final purPart = isAdmin && p.purchaseRate > 0 ? ' · Pur ${inr(p.purchaseRate)}' : '';
                    return '${p.packing} · $ratePart · MRP ${inr(p.mrp)} · Stock $st$purPart';
                  },
                );
                if (pick != null) _addProduct(pick, totalStock: stockByProd[pick.id] ?? pick.stock, siblingPartyIds: _party != null ? _siblingPartyIds(_party!, parties) : const []);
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
                  onDismissed: (_) {
                    setState(() => _items.removeWhere((e) => e.productId == it.productId && e.batchId == it.batchId));
                    if (_items.isEmpty) {
                      ref.read(localOrderDraftsProvider.notifier).remove(_draftId);
                    } else {
                      _saveDraft();
                    }
                  },
                  child: GlassCard(
                    padding: const EdgeInsets.all(14),
                    onTap: () {
                      final p = products.where((p) => p.id == it.productId).firstOrNull;
                      if (p != null) {
                        _addProduct(
                          p,
                          totalStock: stockByProd[p.id] ?? p.stock,
                          siblingPartyIds: _party != null ? _siblingPartyIds(_party!, parties) : const [],
                        );
                      }
                    },
                    child: Row(children: [
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(it.productName, style: const TextStyle(fontWeight: FontWeight.w700)),
                          Text('${it.qty}${it.free > 0 ? ' + ${it.free} free' : ''} × ₹${it.rate}${it.customRate || _rate == RateType.custom ? ' (Prev rate)' : ''}${it.discPct > 0 ? ' · ${it.discPct}% off' : ''} · GST ${it.gstPct}%', style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
                        ]),
                      ),
                      Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                        Text(inr(it.amount), style: const TextStyle(fontWeight: FontWeight.w800)),
                        if (isAdmin && (prodById[it.productId]?.purchaseRate ?? 0) > 0) ...[
                          const SizedBox(height: 3),
                          Pill('Pur ${inr(prodById[it.productId]!.purchaseRate)}', color: AppColors.accent),
                        ],
                      ]),
                    ]),
                  ),
                ),
              ).animate().fadeIn(duration: 300.ms).slideX(begin: 0.1, delay: (i * 20).ms),
            if (priced.isEmpty) const EmptyState(icon: Icons.shopping_basket_outlined, title: 'Cart is empty', message: 'Add products — newly added items appear at the top with their last party rate.'),
            if (priced.isNotEmpty) AppField(label: 'Remarks', controller: _remarks, icon: Icons.notes_rounded, maxLines: 2, caps: TextCapitalization.sentences),
            if (widget.editOrder == null && drafts.isNotEmpty) ...[
              const SizedBox(height: 12),
              GlassCard(
                borderColor: AppColors.warning.withValues(alpha: 0.45),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    const Icon(Icons.edit_document, size: 16, color: AppColors.warning),
                    const SizedBox(width: 6),
                    Text('Saved Drafts (${drafts.length})', style: const TextStyle(fontWeight: FontWeight.w800, color: AppColors.warning, fontSize: 13)),
                    const Spacer(),
                    if (_items.isNotEmpty)
                      TextButton(
                        onPressed: () {
                          ref.read(localOrderDraftsProvider.notifier).remove(_draftId);
                          setState(() {
                            _items.clear();
                            _remarks.clear();
                          });
                        },
                        child: const Text('Discard', style: TextStyle(color: AppColors.danger, fontSize: 12)),
                      ),
                  ]),
                  const SizedBox(height: 6),
                  for (final d in drafts)
                    ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: Text(d.partyName, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                      subtitle: Text('${d.items.length} items · ${inr(d.estimatedTotal)} · ${fmtDateTime(d.updatedAt)}', style: const TextStyle(fontSize: 11.5)),
                      trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                        TextButton(
                          onPressed: () {
                            final p = parties.where((x) => x.id == d.partyId).firstOrNull;
                            setState(() {
                              _draftId = d.id;
                              if (p != null) _party = p;
                              _rate = d.rateType == RateType.custom ? RateType.net : d.rateType;
                              _ptrToNet = d.ptrToNet;
                              _items
                                ..clear()
                                ..addAll(d.items);
                              _remarks.text = d.remarks;
                              _loadedHistPartyId = '';
                            });
                            if (p != null) _loadPartyHistory(p, parties);
                          },
                          child: const Text('Resume'),
                        ),
                        IconButton(
                          icon: const Icon(Icons.close_rounded, size: 18, color: AppColors.danger),
                          onPressed: () => ref.read(localOrderDraftsProvider.notifier).remove(d.id),
                        ),
                      ]),
                    ),
                ]),
              ),
            ],
          ]),
        ),
      ],
      ),
    );
  }
}

class _QtySheet extends ConsumerStatefulWidget {
  const _QtySheet({
    required this.product,
    required this.party,
    required this.rateType,
    this.ptrToNet = false,
    this.isAdmin = false,
    this.totalStock,
    this.siblingPartyIds = const [],
    this.prefetchedHistory,
    this.initial,
  });
  final Product product;
  final Party party;
  final RateType rateType;
  final bool ptrToNet;
  final bool isAdmin;
  final int? totalStock;
  final List<String> siblingPartyIds;
  final List<ProductHistoryEntry>? prefetchedHistory;
  final OrderItem? initial;
  @override
  ConsumerState<_QtySheet> createState() => _QtySheetState();
}

class _QtySheetState extends ConsumerState<_QtySheet> {
  late int _qty = widget.initial?.qty ?? 1;
  late final _free = TextEditingController(text: '${widget.initial?.free ?? (widget.ptrToNet ? 0 : schemeFreeFor(widget.party.scheme, _qty))}');
  /// Once the user types a free qty (or picks history) we stop auto-filling it from the party scheme.
  late bool _freeTouched = widget.ptrToNet || (widget.initial != null && widget.initial!.free != schemeFreeFor(widget.party.scheme, widget.initial!.qty));
  late final bool _prefetchedHasRate = widget.prefetchedHistory != null && widget.prefetchedHistory!.isNotEmpty && widget.prefetchedHistory!.first.rate > 0;
  late bool _customRate = widget.initial != null
      ? widget.initial!.customRate || widget.rateType == RateType.custom
      : (widget.rateType == RateType.custom || _prefetchedHasRate);
  late bool _customTouched = widget.initial != null;
  late bool _rateTouched = widget.initial?.customRate == true;
  late final _disc = TextEditingController(text: '${widget.initial?.discPct ?? widget.party.discountPct}');
  late final _rateCtrl = TextEditingController(
    text: _fmtNum(
      widget.initial?.customRate == true
          ? widget.initial!.rate
          : (_prefetchedHasRate ? widget.prefetchedHistory!.first.rate : widget.product.mrp),
    ),
  );
  late final Future<List<ProductHistoryEntry>> _history;
  late List<ProductHistoryEntry>? _historyEntries = widget.prefetchedHistory;

  String _fmtNum(double v) => v == v.roundToDouble() ? '${v.toInt()}' : v.toStringAsFixed(2);

  @override
  void initState() {
    super.initState();
    _history = widget.prefetchedHistory != null && widget.prefetchedHistory!.isNotEmpty
        ? Future.value(widget.prefetchedHistory!)
        : ref.read(repoProvider).productHistory(widget.party.id, widget.product.id, doctorPartyIds: widget.siblingPartyIds);
    _history.then((list) {
      if (!mounted) return;
      setState(() {
        _historyEntries = list;
        if (!_customTouched && widget.initial == null && list.isNotEmpty && list.first.rate > 0 && !_rateTouched) {
          _customRate = true;
          _rateCtrl.text = _fmtNum(list.first.rate);
        } else if (_customRate && !_rateTouched) {
          final def = list.isNotEmpty && list.first.rate > 0 ? list.first.rate : widget.product.mrp;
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
    final allBatches = ref.watch(productBatchesProvider(p.id)).valueOrNull ?? const <Batch>[];
    final batchStock = allBatches.where((b) => b.stock > 0 && b.expiryLevel != 2).fold<int>(0, (s, b) => s + b.stock);
    final activeStock = allBatches.isNotEmpty ? batchStock : (widget.totalStock ?? p.stock);
    final fallbackType = widget.rateType == RateType.custom ? widget.party.rateType : widget.rateType;
    final sch = parseScheme(widget.party.scheme);
    final baseRate = widget.ptrToNet && sch != null && p.ptr > 0
        ? double.parse(((p.ptr * sch.buy) / (sch.buy + sch.free)).toStringAsFixed(2))
        : p.rateFor(fallbackType);
    final activeMrp = p.mrp;
    final lastGivenRate = (_historyEntries != null && _historyEntries!.isNotEmpty && _historyEntries!.first.rate > 0) ? _historyEntries!.first.rate : null;
    final defaultNewRate = lastGivenRate ?? activeMrp;
    final typedRate = double.tryParse(_rateCtrl.text.trim());
    final activeRate = _customRate ? ((typedRate != null && typedRate >= 0) ? typedRate : defaultNewRate) : baseRate;
    final rateLabel = _customRate ? 'Prev rate' : (widget.ptrToNet ? 'Net (sch.)' : fallbackType.short);

    return Padding(
      padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.viewInsetsOf(context).bottom + 16),
      child: SingleChildScrollView(
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(p.name, style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
                Text('${p.packing} · ${p.company} · MRP ₹$activeMrp · $rateLabel ₹${_fmtNum(activeRate)} · Total stock $activeStock', style: const TextStyle(color: AppColors.textMuted)),
              ]),
            ),
            if (widget.isAdmin && p.purchaseRate > 0) ...[
              const SizedBox(width: 8),
              Pill('Pur ₹${_fmtNum(p.purchaseRate)}', color: AppColors.accent),
            ],
          ]),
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
              mrp: activeMrp,
              qty: _qty,
              free: widget.ptrToNet ? (int.tryParse(_free.text) ?? 0) : math.max(int.tryParse(_free.text) ?? 0, schemeFreeFor(widget.party.scheme, _qty)),
              rate: activeRate,
              customRate: _customRate,
              ptrToNet: widget.ptrToNet && !_customRate,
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
