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
  bool _isSample = false;
  Party? _party;
  RateType _rate = RateType.net;
  bool _ptrToNet = false;
  final List<OrderItem> _items = [];
  final List<({Product product, int qty})> _sampleItems = [];
  DateTime _sampleDate = DateTime.now();
  Doctor? _sampleDoctor;
  final List<String> _lineKeys = [];
  int _nextLineSeq = 0;
  final _remarks = TextEditingController();
  bool _busy = false;
  bool _init = false;
  bool _autoOpenedParty = false;
  late String _draftId = widget.draft?.id ??
      (widget.partyId != null && widget.partyId!.isNotEmpty
          ? _draftKeyForParty(widget.partyId!)
          : '${ref.read(authStateProvider).valueOrNull?.uid ?? 'local'}_${DateTime.now().millisecondsSinceEpoch}');
  Map<String, List<ProductHistoryEntry>> _partyHistory = const {};
  String _loadedHistPartyId = '';
  bool _histLoading = false;
  bool _histOpen = true;
  String? _focusedLineKey;
  int _focusSeq = 0;
  final Set<String> _freeTouchedKeys = {};
  final Set<String> _manualRateKeys = {};

  String _allocLineKey() => 'ln_${_nextLineSeq++}';

  void _syncKeysFromItems() {
    _lineKeys
      ..clear()
      ..addAll(List.generate(_items.length, (_) => _allocLineKey()));
  }

  String _draftKeyForParty(String partyId) => '${ref.read(authStateProvider).valueOrNull?.uid ?? 'local'}_party_$partyId';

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
    _draftId = _draftKeyForParty(_party!.id);
    final me = ref.read(currentUserProvider).valueOrNull;
    final products = ref.read(productsProvider).valueOrNull ?? const <Product>[];
    final batches = ref.read(stockBatchesProvider).valueOrNull ?? const <Batch>[];
    final batchById = {for (final b in batches) b.id: b};
    final priced = _priced(products, batchById: batchById);
    final total = priced.fold<double>(0, (s, e) => s + e.taxable + e.gst);
    ref.read(localOrderDraftsProvider.notifier).upsert(OrderDraft(
          id: _draftId,
          partyId: _party!.id,
          partyName: _party!.name,
          mrId: me?.id ?? '',
          rateType: _sanitizeRate(_rate, me?.isAdmin == true),
          ptrToNet: _ptrToNet,
          remarks: _remarks.text.trim(),
          items: List<OrderItem>.from(priced),
          estimatedTotal: total,
          updatedAt: DateTime.now(),
        ));
  }

  RateType _sanitizeRate(RateType r, bool isAdmin) {
    if (r == RateType.custom) return RateType.net;
    if (!isAdmin && r == RateType.pts) return RateType.net;
    return r;
  }

  void _loadPartyHistory(Party p, List<Party> parties) {
    if (_loadedHistPartyId == p.id) return;
    _loadedHistPartyId = p.id;
    _histLoading = true;
    ref.read(repoProvider).allPartyProductHistories(p.id, doctorPartyIds: _siblingPartyIds(p, parties)).then((map) {
      if (!mounted || _party?.id != p.id) return;
      setState(() {
        _partyHistory = map;
        _histLoading = false;
      });
    });
  }

  double _ptrAdjustedNet(Product p, Party party, {Batch? batch}) {
    final sch = parseScheme(party.scheme);
    final ptrVal = batch != null ? batch.effectivePtr(p) : p.ptr;
    if (sch == null || ptrVal <= 0) return batch != null && batch.netRate > 0 ? batch.netRate : p.netRate;
    return double.parse(((ptrVal * sch.buy) / (sch.buy + sch.free)).toStringAsFixed(2));
  }

  List<String> _siblingPartyIds(Party p, List<Party> parties) => p.relatedDoctorId.isEmpty
      ? const []
      : [for (final other in parties) if (other.relatedDoctorId == p.relatedDoctorId && other.id != p.id) other.id];

  void _selectParty(Party p, List<Party> parties, bool isAdmin) {
    final existingDraft = widget.editOrder == null
        ? ref.read(orderDraftsProvider).where((d) => d.partyId == p.id).firstOrNull
        : null;
    _draftId = existingDraft?.id ?? _draftKeyForParty(p.id);
    _party = p;
    _partyHistory = const {};
    _loadedHistPartyId = '';
    _histOpen = true;
    if (existingDraft != null && _items.isEmpty && existingDraft.items.isNotEmpty) {
      _rate = _sanitizeRate(existingDraft.rateType, isAdmin);
      _ptrToNet = existingDraft.ptrToNet;
      _items
        ..clear()
        ..addAll(existingDraft.items);
      _syncKeysFromItems();
      _remarks.text = existingDraft.remarks;
    } else {
      _rate = _sanitizeRate(p.rateType, isAdmin);
      _ptrToNet = false;
    }
    _loadPartyHistory(p, parties);
  }

  void _initOnce(List<Party> parties, List<Product> products, bool isAdmin) {
    if (_init || parties.isEmpty) return;
    _init = true;
    final e = widget.editOrder;
    if (e != null) {
      _party = parties.where((p) => p.id == e.partyId).firstOrNull;
      _rate = _sanitizeRate(e.rateType, isAdmin);
      _ptrToNet = e.items.any((it) => it.ptrToNet);
      _items.addAll(e.items);
      _syncKeysFromItems();
      _remarks.text = e.remarks;
      if (_party != null) _loadPartyHistory(_party!, parties);
      return;
    }
    final d = widget.draft;
    if (d != null) {
      _party = parties.where((p) => p.id == d.partyId).firstOrNull;
      _rate = _sanitizeRate(d.rateType, isAdmin);
      _ptrToNet = d.ptrToNet;
      _items.addAll(d.items);
      _syncKeysFromItems();
      _remarks.text = d.remarks;
      if (_party != null) _loadPartyHistory(_party!, parties);
      return;
    }
    if (widget.partyId != null) {
      final p = parties.where((p) => p.id == widget.partyId).firstOrNull;
      if (p != null) _selectParty(p, parties, isAdmin);
    }
    if (widget.productId != null) {
      final prod = products.where((p) => p.id == widget.productId).firstOrNull;
      if (prod != null) WidgetsBinding.instance.addPostFrameCallback((_) => _addProduct(prod));
    }
  }

  /// Re-price every line when the master rate, batch, or rate type changes.
  List<OrderItem> _priced(List<Product> products, {Map<String, Batch> batchById = const {}}) {
    final byId = {for (final p in products) p.id: p};
    final isAdmin = ref.read(currentUserProvider).valueOrNull?.isAdmin == true;
    final activeRateType = _sanitizeRate(_rate, isAdmin);
    final sch = _party != null ? parseScheme(_party!.scheme) : null;
    return _items.map((it) {
      if (it.customRate) return it;
      final p = byId[it.productId];
      if (p == null) return it;
      final b = it.batchId.isNotEmpty ? batchById[it.batchId] : null;
      final underSchemeMin = activeRateType == RateType.retail && sch != null && it.qty < sch.buy;
      if ((_ptrToNet || it.ptrToNet || underSchemeMin) && _party != null) {
        return it.copyWith(rate: _ptrAdjustedNet(p, _party!, batch: b), free: 0, ptrToNet: true);
      }
      final nextRate = b != null ? b.rateFor(activeRateType, p) : p.rateFor(activeRateType);
      return it.copyWith(rate: nextRate, ptrToNet: false);
    }).toList();
  }

  void _updateItemAt(int idx, OrderItem Function(OrderItem cur) fn) {
    if (idx < 0 || idx >= _items.length) return;
    setState(() {
      _items[idx] = fn(_items[idx]);
      if (idx < _lineKeys.length) _focusedLineKey = _lineKeys[idx];
    });
    _saveDraft();
  }

  void _removeItemAt(int idx) {
    if (idx < 0 || idx >= _items.length) return;
    final key = idx < _lineKeys.length ? _lineKeys[idx] : null;
    setState(() {
      _items.removeAt(idx);
      if (idx < _lineKeys.length) _lineKeys.removeAt(idx);
      if (key != null) {
        _freeTouchedKeys.remove(key);
        _manualRateKeys.remove(key);
      }
    });
    if (_items.isEmpty) {
      ref.read(localOrderDraftsProvider.notifier).remove(_draftId, partyId: _party?.id);
    } else {
      _saveDraft();
    }
  }

  void _addProduct(
    Product p, {
    int qty = 1,
    int? free,
    double? rateOverride,
    int? totalStock,
    List<Batch> batches = const [],
    List<String> siblingPartyIds = const [],
  }) {
    if (_party == null) {
      toast(context, 'Select a party first', error: true);
      return;
    }
    final me = ref.read(currentUserProvider).valueOrNull;
    final isAdmin = me?.isAdmin == true;
    final sc = ref.read(saleControlsProvider).valueOrNull;
    final allowed = sc?.isProductAllowed(p, isAdmin ? null : me?.id) ?? (p.active && !p.saleBlocked);
    if (!allowed) {
      toast(context, '${p.name} is blocked from sale', error: true);
      return;
    }

    var prodBatches = batches;
    if (prodBatches.isEmpty) {
      final all = ref.read(stockBatchesProvider).valueOrNull ?? const <Batch>[];
      prodBatches = [
        for (final b in all)
          if (b.productId == p.id && b.expiryLevel != 2) b,
      ]..sort((a, b) => (b.stock > 0 ? 1 : 0).compareTo(a.stock > 0 ? 1 : 0) != 0 ? (b.stock > 0 ? 1 : 0).compareTo(a.stock > 0 ? 1 : 0) : compareExpiry(a, b));
    }
    final defaultBatch = prodBatches.where((b) => b.stock > 0).firstOrNull ?? prodBatches.firstOrNull;
    final activeRateType = _sanitizeRate(_rate, isAdmin);
    final preferStandardRate = activeRateType == RateType.retail || activeRateType == RateType.pts;
    final lastEntry = _partyHistory[p.id]?.firstOrNull;
    final hasExplicitRate = rateOverride != null && rateOverride > 0;
    final usePrevRate = hasExplicitRate || (!preferStandardRate && lastEntry != null && lastEntry.rate > 0);
    final sch = parseScheme(_party!.scheme);
    final underSchemeMin = activeRateType == RateType.retail && sch != null && qty < sch.buy;
    final useAdjustedNet = _ptrToNet || underSchemeMin;
    final activeMrp = (defaultBatch?.mrp ?? 0) > 0 ? defaultBatch!.mrp : p.mrp;
    final rate = hasExplicitRate
        ? rateOverride
        : usePrevRate
            ? lastEntry!.rate
            : (useAdjustedNet ? _ptrAdjustedNet(p, _party!, batch: defaultBatch) : (defaultBatch != null ? defaultBatch.rateFor(activeRateType, p) : p.rateFor(activeRateType)));
    final useScheme = !useAdjustedNet && !usePrevRate;
    final effFree = useAdjustedNet ? 0 : math.max(free ?? 0, useScheme ? schemeFreeFor(_party!.scheme, qty) : 0);
    final newKey = _allocLineKey();
    if (free != null || hasExplicitRate) _freeTouchedKeys.add(newKey);
    if (hasExplicitRate) _manualRateKeys.add(newKey);

    final newItem = OrderItem(
      productId: p.id,
      productName: p.name,
      packing: p.packing,
      mrp: activeMrp,
      batchId: defaultBatch?.id ?? '',
      batchNo: defaultBatch?.batchNo ?? '',
      expiry: defaultBatch?.expiryLabel ?? '',
      qty: qty,
      free: effFree,
      rate: rate,
      customRate: usePrevRate,
      ptrToNet: useAdjustedNet && !usePrevRate,
      discPct: _party!.discountPct,
      gstPct: p.gstPct,
    );

    HapticFeedback.mediumImpact();
    setState(() {
      _items.insert(0, newItem);
      _lineKeys.insert(0, newKey);
      _focusedLineKey = newKey;
      _focusSeq++;
    });
    _saveDraft();

    if (!_partyHistory.containsKey(p.id)) {
      final partyId = _party!.id;
      ref.read(repoProvider).productHistory(partyId, p.id, doctorPartyIds: siblingPartyIds).then((hist) {
        if (!mounted || _party?.id != partyId) return;
        setState(() {
          _partyHistory = {..._partyHistory, p.id: hist};
          if (!preferStandardRate && !_manualRateKeys.contains(newKey) && hist.isNotEmpty && hist.first.rate > 0) {
            final idx = _lineKeys.indexOf(newKey);
            if (idx >= 0 && !_items[idx].customRate) {
              _items[idx] = _items[idx].copyWith(rate: hist.first.rate, customRate: true, ptrToNet: false);
              _saveDraft();
            }
          }
        });
      });
    }
  }

  Future<void> _submit(List<OrderItem> priced) async {
    if (_party == null || priced.isEmpty) return;
    for (final it in priced) {
      if (it.qty <= 0 && it.free <= 0) {
        toast(context, '${it.productName}: Qty and Free cannot both be 0', error: true);
        return;
      }
    }
    final me = ref.read(currentUserProvider).valueOrNull;
    final isAdmin = me?.isAdmin == true;
    if (!isAdmin) {
      final sc = ref.read(saleControlsProvider).valueOrNull ?? const SaleControls();
      if (sc.blockBelowMargin) {
        final products = ref.read(productsProvider).valueOrNull ?? const <Product>[];
        final prodById = {for (final p in products) p.id: p};
        final batches = ref.read(stockBatchesProvider).valueOrNull ?? const <Batch>[];
        final batchById = {for (final b in batches) b.id: b};
        for (final it in priced) {
          if (it.qty <= 0) continue;
          final p = prodById[it.productId];
          if (p == null) continue;
          final b = it.batchId.isNotEmpty ? batchById[it.batchId] : null;
          final minRate = sc.minAllowedRateFor(p, batch: b);
          if (minRate == null) continue;
          final stdFree = (!it.ptrToNet && !it.customRate) ? schemeFreeFor(_party!.scheme, it.qty) : 0;
          final extraFree = math.max(0, it.free - stdFree);
          final effectiveRate = ((it.qty * it.rate * (1 - it.discPct / 100)) / (it.qty + extraFree) * 100).roundToDouble() / 100;
          if ((it.customRate || it.discPct > 0 || extraFree > 0 || sc.minMarginPct > 0) && effectiveRate < minRate - 0.01) {
            toast(
              context,
              '${p.name}: Rate ${inr(effectiveRate)} is below min ${sc.minMarginPct.toStringAsFixed(0)}% margin (${inr(minRate)})',
              error: true,
            );
            return;
          }
        }
      }
    }
    setState(() => _busy = true);
    try {
      final payload = _rate == RateType.custom ? priced.map((e) => e.copyWith(customRate: true)).toList() : priced;
      final res = await ref.read(repoProvider).placeOrder(orderId: widget.editOrder?.id, partyId: _party!.id, rateType: _rate, items: payload, remarks: _remarks.text.trim());
      if (widget.editOrder == null) ref.read(localOrderDraftsProvider.notifier).remove(_draftId, partyId: _party?.id);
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
    final batchById = {for (final b in batches) b.id: b};
    final batchesByProd = <String, List<Batch>>{};
    for (final b in batches) {
      if (b.expiryLevel == 2) continue;
      (batchesByProd[b.productId] ??= []).add(b);
      if (b.stock > 0) stockByProd[b.productId] = (stockByProd[b.productId] ?? 0) + b.stock;
    }
    for (final list in batchesByProd.values) {
      list.sort((a, b) => (b.stock > 0 ? 1 : 0).compareTo(a.stock > 0 ? 1 : 0) != 0 ? (b.stock > 0 ? 1 : 0).compareTo(a.stock > 0 ? 1 : 0) : compareExpiry(a, b));
    }
    _initOnce(parties, products, isAdmin);
    final activeRateType = _sanitizeRate(_rate, isAdmin);
    if (_rate != activeRateType) _rate = activeRateType;

    Future<void> openProductPicker() async {
      final pick = await showModalBottomSheet<Product>(
        context: context,
        isScrollControlled: true,
        builder: (_) => _LiveOrderProductSheet(
          party: _party,
          rateType: _sanitizeRate(_rate, isAdmin),
          ptrToNet: _ptrToNet,
          partyHistory: _partyHistory,
          sampleOnly: _isSample,
        ),
      );
      if (pick != null && mounted) {
        if (_isSample) {
          setState(() {
            final idx = _sampleItems.indexWhere((x) => x.product.id == pick.id);
            if (idx >= 0) {
              _sampleItems[idx] = (product: pick, qty: _sampleItems[idx].qty + 1);
            } else {
              _sampleItems.insert(0, (product: pick, qty: 1));
            }
          });
          return;
        }
        final curParties = ref.read(partiesProvider).valueOrNull ?? parties;
        final curBatches = ref.read(stockBatchesProvider).valueOrNull ?? batches;
        final curStockByProd = <String, int>{};
        final curBatchesByProd = <String, List<Batch>>{};
        for (final b in curBatches) {
          if (b.expiryLevel == 2) continue;
          (curBatchesByProd[b.productId] ??= []).add(b);
          if (b.stock > 0) curStockByProd[b.productId] = (curStockByProd[b.productId] ?? 0) + b.stock;
        }
        for (final list in curBatchesByProd.values) {
          list.sort((a, b) => (b.stock > 0 ? 1 : 0).compareTo(a.stock > 0 ? 1 : 0) != 0 ? (b.stock > 0 ? 1 : 0).compareTo(a.stock > 0 ? 1 : 0) : compareExpiry(a, b));
        }
        _addProduct(
          pick,
          totalStock: curStockByProd[pick.id] ?? pick.stock,
          batches: curBatchesByProd[pick.id] ?? const [],
          siblingPartyIds: _party != null ? _siblingPartyIds(_party!, curParties) : const [],
        );
      }
    }

    Future<void> openPartyPicker() async {
      bool switchSample = false;
      final p = await showModalBottomSheet<Party>(
        context: context,
        isScrollControlled: true,
        builder: (sheetCtx) => _LiveOrderPartySheet(
          showSampleShortcut: widget.editOrder == null,
          onSelectSample: () {
            switchSample = true;
            Navigator.pop(sheetCtx);
          },
        ),
      );
      if (switchSample && mounted) {
        setState(() => _isSample = true);
        await openProductPicker();
        return;
      }
      if (p != null && mounted) {
        final curParties = ref.read(partiesProvider).valueOrNull ?? parties;
        setState(() {
          _isSample = false;
          _selectParty(p, curParties, isAdmin);
        });
        if (p.canOrder) await openProductPicker();
      }
    }

    Future<void> submitSample() async {
      final valid = _sampleItems.where((x) => x.qty > 0).toList();
      if (valid.isEmpty) {
        toast(context, 'Add at least 1 product with quantity > 0', error: true);
        return;
      }
      setState(() => _busy = true);
      try {
        final out = await ref.read(repoProvider).saveSampleIssue(
              mrId: me?.id,
              date: DateTime(_sampleDate.year, _sampleDate.month, _sampleDate.day, 12),
              doctorId: _sampleDoctor?.id,
              note: _remarks.text.trim(),
              items: [
                for (final it in valid) {'productId': it.product.id, 'qty': it.qty},
              ],
            );
        if (!mounted) return;
        HapticFeedback.heavyImpact();
        toast(context, 'Sample saved ${out['voucherNo'] ?? ''}');
        context.go('/orders');
      } catch (e) {
        if (mounted) toast(context, friendlyError(e), error: true);
      } finally {
        if (mounted) setState(() => _busy = false);
      }
    }

    if (!_autoOpenedParty && widget.editOrder == null && widget.draft == null && widget.partyId == null && parties.isNotEmpty) {
      _autoOpenedParty = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && !_isSample && _party == null && widget.editOrder == null && widget.draft == null) {
          openPartyPicker();
        }
      });
    }

    if (_isSample && widget.editOrder == null) {
      final doctors = ref.watch(doctorsProvider).valueOrNull ?? const <Doctor>[];
      final totalSampleQty = _sampleItems.fold<int>(0, (s, x) => s + x.qty);
      return PremiumPage(
        title: 'Place sample',
        subtitle: _sampleItems.isEmpty ? 'Product & quantity only' : '${_sampleItems.length} products · $totalSampleQty qty',
        actions: [
          TextButton.icon(
            onPressed: () => context.push('/samples'),
            icon: const Icon(Icons.history_rounded, size: 17),
            label: const Text('History', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
          ),
        ],
        bottom: SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Text('Sample Voucher', style: TextStyle(color: AppColors.textMuted, fontSize: 12)),
                      Text(
                        '${_sampleItems.length} items · $totalSampleQty qty',
                        style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800),
                      ),
                    ],
                  ),
                ),
                GradientButton(
                  label: 'Save sample',
                  icon: Icons.check_rounded,
                  expanded: false,
                  loading: _busy,
                  onPressed: _sampleItems.isEmpty || totalSampleQty <= 0 ? null : submitSample,
                ),
              ],
            ),
          ),
        ),
        slivers: [
          SliverPadding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            sliver: SliverList.list(children: [
              GlassCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    SegmentedButton<bool>(
                      segments: const [
                        ButtonSegment(value: false, label: Text('Order'), icon: Icon(Icons.shopping_cart_outlined)),
                        ButtonSegment(value: true, label: Text('Sample'), icon: Icon(Icons.science_outlined)),
                      ],
                      selected: {_isSample},
                      onSelectionChanged: (s) => setState(() => _isSample = s.first),
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: DateField(
                            label: 'Date',
                            icon: Icons.event_rounded,
                            value: _sampleDate,
                            firstDate: DateTime(2024),
                            lastDate: DateTime.now().add(const Duration(days: 7)),
                            onChanged: (d) {
                              if (d != null) setState(() => _sampleDate = d);
                            },
                          ),
                        ),
                      ],
                    ),
                    PickerField(
                      label: 'Doctor (optional)',
                      icon: Icons.medical_services_outlined,
                      value: _sampleDoctor?.name,
                      onClear: () => setState(() => _sampleDoctor = null),
                      onTap: () async {
                        final d = await showPickerSheet<Doctor>(
                          context,
                          title: 'Select doctor (optional)',
                          items: doctors,
                          label: (d) => d.name,
                          subtitle: (d) => d.areaName,
                        );
                        if (d != null) setState(() => _sampleDoctor = d);
                      },
                    ),
                    const Row(
                      children: [
                        Icon(Icons.info_outline_rounded, size: 15, color: AppColors.primaryDeep),
                        SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            'Product & quantity only · No price needed (stock deducted only)',
                            style: TextStyle(fontSize: 11.5, color: AppColors.primaryDeep, fontWeight: FontWeight.w600),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 14),
              Pressable(
                onTap: openProductPicker,
                child: Container(
                  height: 60,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(18),
                    border: Border.all(color: AppColors.primary.withValues(alpha: 0.5), width: 1.4),
                    color: AppColors.primary.withValues(alpha: 0.06),
                  ),
                  child: const Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Icon(Icons.add_circle_rounded, color: AppColors.primary),
                      SizedBox(width: 10),
                      Text('Add sample product', style: TextStyle(fontWeight: FontWeight.w700, color: AppColors.primary)),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 14),
              for (var i = 0; i < _sampleItems.length; i++)
                Padding(
                  key: ValueKey('smp-${_sampleItems[i].product.id}'),
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _SampleQtyLineCard(
                    product: _sampleItems[i].product,
                    qty: _sampleItems[i].qty,
                    stock: stockByProd[_sampleItems[i].product.id] ?? _sampleItems[i].product.stock,
                    onChanged: (nextQty) => setState(() {
                      _sampleItems[i] = (product: _sampleItems[i].product, qty: nextQty);
                    }),
                    onDelete: () => setState(() => _sampleItems.removeAt(i)),
                  ),
                ),
              if (_sampleItems.isEmpty)
                const EmptyState(
                  icon: Icons.science_outlined,
                  title: 'No sample products',
                  message: 'Tap "Add sample product" to select products and enter quantity.',
                ),
              if (_sampleItems.isNotEmpty)
                AppField(
                  label: 'Note / Remarks (optional)',
                  controller: _remarks,
                  icon: Icons.notes_rounded,
                  maxLines: 2,
                  caps: TextCapitalization.sentences,
                ),
            ]),
          ),
        ],
      );
    }

    final priced = _priced(products, batchById: batchById);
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
                if (widget.editOrder == null) ...[
                  SegmentedButton<bool>(
                    segments: const [
                      ButtonSegment(value: false, label: Text('Order'), icon: Icon(Icons.shopping_cart_outlined)),
                      ButtonSegment(value: true, label: Text('Sample'), icon: Icon(Icons.science_outlined)),
                    ],
                    selected: {_isSample},
                    onSelectionChanged: (s) => setState(() => _isSample = s.first),
                  ),
                  const SizedBox(height: 12),
                ],
                PickerField(
                  label: 'Party *',
                  icon: Icons.storefront_outlined,
                  value: _party?.name,
                  onTap: widget.editOrder != null ? () {} : openPartyPicker,
                ),
                SegmentedButton<RateType>(
                  segments: [
                    const ButtonSegment(value: RateType.net, label: Text('Net rate'), icon: Icon(Icons.sell_outlined)),
                    const ButtonSegment(value: RateType.retail, label: Text('PTR'), icon: Icon(Icons.local_offer_outlined)),
                    if (isAdmin) const ButtonSegment(value: RateType.pts, label: Text('PTS'), icon: Icon(Icons.warehouse_outlined)),
                  ],
                  selected: {activeRateType},
                  onSelectionChanged: (s) => setState(() { _rate = _sanitizeRate(s.first, isAdmin); _ptrToNet = false; }),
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
                if (_party != null && _party!.isPending) ...[
                  const SizedBox(height: 12),
                  Row(children: [
                    const Icon(Icons.hourglass_top_rounded, size: 16, color: AppColors.warning),
                    const SizedBox(width: 6),
                    const Expanded(
                      child: Text(
                        'New party awaiting admin approval — order will be saved as pending until Admin approves the party.',
                        style: TextStyle(color: AppColors.warning, fontWeight: FontWeight.w600),
                      ),
                    ),
                  ]).animate().fadeIn().slideX(begin: 0.05),
                ] else if (_party != null && _party!.isRejected) ...[
                  const SizedBox(height: 12),
                  Row(children: [
                    const Icon(Icons.lock_outline_rounded, size: 16, color: AppColors.danger),
                    const SizedBox(width: 6),
                    const Expanded(
                      child: Text(
                        'This party was rejected by admin — orders are blocked.',
                        style: TextStyle(color: AppColors.danger, fontWeight: FontWeight.w600),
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
            if (_party != null) ...[
              const SizedBox(height: 12),
              Builder(builder: (_) {
                final visibleHist = [
                  for (final entry in _partyHistory.entries)
                    if (entry.value.isNotEmpty &&
                        prodById[entry.key] != null &&
                        (saleControls?.isProductAllowed(prodById[entry.key]!, isAdmin ? null : me?.id) ??
                            (prodById[entry.key]!.active && !prodById[entry.key]!.saleBlocked)))
                      (product: prodById[entry.key]!, latest: entry.value.first),
                ]..sort((a, b) => a.product.name.toLowerCase().compareTo(b.product.name.toLowerCase()));
                return GlassCard(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    InkWell(
                      onTap: () => setState(() => _histOpen = !_histOpen),
                      borderRadius: BorderRadius.circular(10),
                      child: Row(children: [
                        const Icon(Icons.history_rounded, size: 17, color: AppColors.primary),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(
                            'Product last history${_histLoading ? '' : ' (${visibleHist.length})'} · tap to add',
                            style: const TextStyle(color: AppColors.primaryDeep, fontWeight: FontWeight.w800, fontSize: 12),
                          ),
                        ),
                        Icon(_histOpen ? Icons.expand_less_rounded : Icons.expand_more_rounded, size: 18, color: AppColors.textMuted),
                      ]),
                    ),
                    if (_histOpen) ...[
                      const SizedBox(height: 8),
                      if (_histLoading)
                        const LinearProgressIndicator(minHeight: 2)
                      else if (visibleHist.isEmpty)
                        const Text('No previous purchases for this party.', style: TextStyle(color: AppColors.textMuted, fontSize: 12))
                      else
                        ConstrainedBox(
                          constraints: const BoxConstraints(maxHeight: 136),
                          child: SingleChildScrollView(
                            child: Wrap(
                              spacing: 6,
                              runSpacing: 6,
                              children: [
                                for (final h in visibleHist)
                                  () {
                                    final inCart = _items.any((x) => x.productId == h.product.id);
                                    final e = h.latest;
                                    final qtyStr = '${e.qty}${e.free > 0 ? '+${e.free}' : ''}';
                                    final netStrip = e.netPerUnit(fallbackGstPct: h.product.gstPct);
                                    final netStripStr = netStrip == netStrip.roundToDouble() ? '${netStrip.toInt()}' : netStrip.toStringAsFixed(2);
                                    return ActionChip(
                                      visualDensity: VisualDensity.compact,
                                      backgroundColor: inCart ? AppColors.primarySoft : null,
                                      side: BorderSide(color: inCart ? AppColors.primary : AppColors.line),
                                      label: Text(
                                        '${h.product.name} · $qtyStr @ ${inr(e.rate)} · ${fmtDateShort(e.date)}${netStrip > 0 ? ' · ₹$netStripStr Net' : ''}',
                                        style: TextStyle(
                                          fontSize: 11.5,
                                          fontWeight: FontWeight.w600,
                                          color: inCart ? AppColors.primaryDeep : AppColors.text,
                                        ),
                                      ),
                                      onPressed: () => _addProduct(
                                        h.product,
                                        totalStock: stockByProd[h.product.id] ?? h.product.stock,
                                        batches: batchesByProd[h.product.id] ?? const [],
                                        siblingPartyIds: _siblingPartyIds(_party!, parties),
                                      ),
                                    );
                                  }(),
                              ],
                            ),
                          ),
                        ),
                    ],
                  ]),
                );
              }),
            ],
            const SizedBox(height: 14),
            Pressable(
              onTap: openProductPicker,
              child: Container(
                height: 60,
                decoration: BoxDecoration(borderRadius: BorderRadius.circular(18), border: Border.all(color: AppColors.primary.withValues(alpha: 0.5), width: 1.4), color: AppColors.primary.withValues(alpha: 0.06)),
                child: const Row(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(Icons.add_circle_rounded, color: AppColors.primary), SizedBox(width: 10), Text('Add product', style: TextStyle(fontWeight: FontWeight.w700, color: AppColors.primary))]),
              ),
            ).stagger(1),
            const SizedBox(height: 14),
            for (final (i, it) in priced.indexed)
              () {
                final prod = prodById[it.productId];
                final itemBatches = batchesByProd[it.productId] ?? const <Batch>[];
                final lineKey = i < _lineKeys.length ? _lineKeys[i] : '${it.productId}_$i';
                return Padding(
                  key: ValueKey(lineKey),
                  padding: const EdgeInsets.only(bottom: 10),
                  child: Dismissible(
                    key: ValueKey('d-$lineKey'),
                    direction: DismissDirection.endToStart,
                    background: Container(
                      alignment: Alignment.centerRight,
                      padding: const EdgeInsets.only(right: 24),
                      decoration: BoxDecoration(color: AppColors.danger.withValues(alpha: 0.25), borderRadius: BorderRadius.circular(22)),
                      child: const Icon(Icons.delete_outline_rounded, color: AppColors.danger),
                    ),
                    onDismissed: (_) => _removeItemAt(i),
                    child: _OrderLineCard(
                      item: it,
                      product: prod,
                      party: _party,
                      rateType: activeRateType,
                      ptrToNet: _ptrToNet,
                      isAdmin: isAdmin,
                      saleControls: saleControls,
                      isSelected: _focusedLineKey == lineKey,
                      focusSeq: _focusedLineKey == lineKey ? _focusSeq : 0,
                      batches: itemBatches,
                      stockCount: stockByProd[it.productId] ?? prod?.stock ?? 0,
                      history: _partyHistory[it.productId] ?? const [],
                      freeTouched: _freeTouchedKeys.contains(lineKey),
                      onFocus: () {
                        if (_focusedLineKey != lineKey) {
                          setState(() => _focusedLineKey = lineKey);
                        }
                      },
                      onFreeTouched: () => _freeTouchedKeys.add(lineKey),
                      onManualRate: () => _manualRateKeys.add(lineKey),
                      onChanged: (next) => _updateItemAt(i, (_) => next),
                      onDelete: () => _removeItemAt(i),
                    ),
                  ),
                ).animate().fadeIn(duration: 240.ms).slideX(begin: 0.06, delay: (i * 15).ms);
              }(),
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
                          ref.read(localOrderDraftsProvider.notifier).remove(_draftId, partyId: _party?.id);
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
                              _rate = _sanitizeRate(d.rateType, isAdmin);
                              _ptrToNet = d.ptrToNet;
                              _items
                                ..clear()
                                ..addAll(d.items);
                              _syncKeysFromItems();
                              _remarks.text = d.remarks;
                              _loadedHistPartyId = '';
                              _histOpen = true;
                            });
                            if (p != null) _loadPartyHistory(p, parties);
                          },
                          child: const Text('Resume'),
                        ),
                        IconButton(
                          icon: const Icon(Icons.close_rounded, size: 18, color: AppColors.danger),
                          onPressed: () => ref.read(localOrderDraftsProvider.notifier).remove(d.id, partyId: d.partyId),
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

class _OrderLineCard extends ConsumerStatefulWidget {
  const _OrderLineCard({
    required this.item,
    required this.product,
    required this.party,
    required this.rateType,
    required this.ptrToNet,
    required this.isAdmin,
    this.saleControls,
    required this.isSelected,
    required this.focusSeq,
    required this.batches,
    required this.stockCount,
    required this.history,
    required this.freeTouched,
    required this.onFocus,
    required this.onFreeTouched,
    required this.onManualRate,
    required this.onChanged,
    required this.onDelete,
  });

  final OrderItem item;
  final Product? product;
  final Party? party;
  final RateType rateType;
  final bool ptrToNet;
  final bool isAdmin;
  final SaleControls? saleControls;
  final bool isSelected;
  final int focusSeq;
  final List<Batch> batches;
  final int stockCount;
  final List<ProductHistoryEntry> history;
  final bool freeTouched;
  final VoidCallback onFocus;
  final VoidCallback onFreeTouched;
  final VoidCallback onManualRate;
  final ValueChanged<OrderItem> onChanged;
  final VoidCallback onDelete;

  @override
  ConsumerState<_OrderLineCard> createState() => _OrderLineCardState();
}

class _OrderLineCardState extends ConsumerState<_OrderLineCard> {
  late final TextEditingController _qtyCtrl = TextEditingController(text: '${widget.item.qty}');
  late final TextEditingController _freeCtrl = TextEditingController(text: widget.item.free > 0 ? '${widget.item.free}' : '');
  late final TextEditingController _discCtrl = TextEditingController(text: _fmtNum(widget.item.discPct));
  late final TextEditingController _rateCtrl = TextEditingController(text: _fmtNum(widget.item.rate));
  final FocusNode _qtyFocus = FocusNode();
  final FocusNode _freeFocus = FocusNode();
  final FocusNode _discFocus = FocusNode();
  final FocusNode _rateFocus = FocusNode();
  bool _showHist = false;

  String _fmtNum(double v) => v == v.roundToDouble() ? '${v.toInt()}' : v.toStringAsFixed(2);
  String _freeText(int v) => v > 0 ? '$v' : '';

  @override
  void initState() {
    super.initState();
    for (final fn in [_qtyFocus, _freeFocus, _discFocus, _rateFocus]) {
      fn.addListener(() {
        if (fn.hasFocus) {
          widget.onFocus();
          if (fn == _freeFocus) {
            if (_freeCtrl.text.trim() == '0') {
              _freeCtrl.clear();
            } else if (_freeCtrl.text.isNotEmpty) {
              _freeCtrl.selection = TextSelection(baseOffset: 0, extentOffset: _freeCtrl.text.length);
            }
          }
        } else if (fn == _qtyFocus && _qtyCtrl.text.trim().isEmpty) {
          _qtyCtrl.text = '${widget.item.qty}';
        } else if (fn == _freeFocus) {
          final want = _freeText(widget.item.free);
          if (_freeCtrl.text.trim().isEmpty || _freeCtrl.text.trim() == '0') _freeCtrl.text = want;
        } else if (fn == _discFocus && _discCtrl.text.trim().isEmpty) {
          _discCtrl.text = _fmtNum(widget.item.discPct);
        } else if (fn == _rateFocus && _rateCtrl.text.trim().isEmpty) {
          _rateCtrl.text = _fmtNum(widget.item.rate);
        }
      });
    }
    if (widget.focusSeq > 0) _requestQtyFocus();
  }

  void _requestQtyFocus() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      _qtyFocus.requestFocus();
      _qtyCtrl.selection = TextSelection(baseOffset: 0, extentOffset: _qtyCtrl.text.length);
    });
  }

  @override
  void didUpdateWidget(covariant _OrderLineCard old) {
    super.didUpdateWidget(old);
    if (widget.focusSeq != old.focusSeq && widget.focusSeq > 0) {
      _requestQtyFocus();
    }
    if (!_qtyFocus.hasFocus && '${widget.item.qty}' != _qtyCtrl.text) {
      _qtyCtrl.text = '${widget.item.qty}';
    }
    final wantFree = _freeText(widget.item.free);
    if (!_freeFocus.hasFocus && wantFree != _freeCtrl.text) {
      _freeCtrl.text = wantFree;
    }
    if (!_discFocus.hasFocus && double.tryParse(_discCtrl.text) != widget.item.discPct) {
      _discCtrl.text = _fmtNum(widget.item.discPct);
    }
    if (!_rateFocus.hasFocus && double.tryParse(_rateCtrl.text) != widget.item.rate) {
      _rateCtrl.text = _fmtNum(widget.item.rate);
    }
  }

  @override
  void dispose() {
    _qtyCtrl.dispose();
    _freeCtrl.dispose();
    _discCtrl.dispose();
    _rateCtrl.dispose();
    _qtyFocus.dispose();
    _freeFocus.dispose();
    _discFocus.dispose();
    _rateFocus.dispose();
    super.dispose();
  }

  void _applyQty(int v, {bool fromField = false}) {
    final nextQty = v.clamp(0, 99999);
    final sch = widget.party != null ? parseScheme(widget.party!.scheme) : null;
    final fallbackType = widget.rateType == RateType.custom ? (widget.party?.rateType ?? RateType.net) : widget.rateType;
    final underSchemeMin = fallbackType == RateType.retail && sch != null && nextQty < sch.buy && !widget.item.customRate;
    final useScheme = !widget.ptrToNet && !widget.item.ptrToNet && !underSchemeMin && !widget.item.customRate && !widget.freeTouched && widget.party != null;
    final nextFree = (widget.ptrToNet || widget.item.ptrToNet || underSchemeMin)
        ? 0
        : (useScheme ? schemeFreeFor(widget.party!.scheme, nextQty) : widget.item.free);
    if (!fromField || !_qtyFocus.hasFocus) {
      _qtyCtrl.text = '$nextQty';
      if (_qtyFocus.hasFocus) {
        _qtyCtrl.selection = TextSelection.collapsed(offset: _qtyCtrl.text.length);
      }
    }
    if (useScheme || widget.ptrToNet || widget.item.ptrToNet || underSchemeMin) _freeCtrl.text = _freeText(nextFree);
    widget.onChanged(widget.item.copyWith(qty: nextQty, free: nextFree));
  }

  @override
  Widget build(BuildContext context) {
    final it = widget.item;
    final p = widget.product;
    final prodBatches = widget.batches.isNotEmpty
        ? widget.batches
        : (ref.watch(productBatchesProvider(it.productId)).valueOrNull ?? const <Batch>[])
            .where((b) => b.expiryLevel != 2)
            .toList();
    final selectedBatch = it.batchId.isNotEmpty ? prodBatches.where((b) => b.id == it.batchId).firstOrNull : null;
    final activeMrp = (selectedBatch != null && selectedBatch.mrp > 0) ? selectedBatch.mrp : (it.mrp > 0 ? it.mrp : (p?.mrp ?? 0));
    final fallbackType = widget.rateType == RateType.custom ? (widget.party?.rateType ?? RateType.net) : widget.rateType;
    final sch = widget.party != null ? parseScheme(widget.party!.scheme) : null;
    final isPropNet = !it.customRate && (widget.ptrToNet || it.ptrToNet || (fallbackType == RateType.retail && sch != null && it.qty < sch.buy));
    final rateTag = it.customRate
        ? 'Prev'
        : isPropNet
            ? (sch != null ? 'Net (${widget.party!.scheme})' : 'Net')
            : fallbackType.short;
    final lastGivenRate = widget.history.isNotEmpty && widget.history.first.rate > 0 ? widget.history.first.rate : null;
    final infoParts = [
      if (it.packing.isNotEmpty) it.packing,
      '$rateTag ₹${_fmtNum(it.rate)}',
      if (activeMrp > 0) 'MRP ₹${_fmtNum(activeMrp)}',
      'Stk ${widget.stockCount}',
    ];

    return GestureDetector(
      onTap: widget.onFocus,
      child: GlassCard(
        padding: const EdgeInsets.all(12),
        borderColor: widget.isSelected ? AppColors.primaryDeep : null,
        gradient: widget.isSelected
            ? const LinearGradient(colors: [Color(0xFFECFDF5), Color(0xFFF0FDF4)])
            : null,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Wrap(
                        spacing: 6,
                        runSpacing: 4,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          Text(it.productName, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
                          Text('(${infoParts.join(' · ')})', style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5)),
                          if (widget.history.isNotEmpty)
                            InkWell(
                              onTap: () => setState(() => _showHist = !_showHist),
                              borderRadius: BorderRadius.circular(8),
                              child: Container(
                                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                decoration: BoxDecoration(
                                  color: _showHist ? AppColors.primarySoft : AppColors.surfaceHigh,
                                  borderRadius: BorderRadius.circular(8),
                                  border: Border.all(color: _showHist ? AppColors.primary : AppColors.line),
                                ),
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    const Icon(Icons.history_rounded, size: 12, color: AppColors.primaryDeep),
                                    const SizedBox(width: 3),
                                    Text('Last ${widget.history.length}', style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w700, color: AppColors.primaryDeep)),
                                    Icon(_showHist ? Icons.expand_less_rounded : Icons.expand_more_rounded, size: 13, color: AppColors.primaryDeep),
                                  ],
                                ),
                              ),
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(inr(it.amount), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
                    if (it.qty + it.free > 0 && it.amount > 0)
                      Text(
                        '₹${_fmtNum(it.amount / (it.qty + it.free))} Net',
                        style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w700, color: AppColors.primaryDeep),
                      ),
                  ],
                ),
                IconButton(
                  visualDensity: VisualDensity.compact,
                  padding: EdgeInsets.zero,
                  constraints: const BoxConstraints(minWidth: 28, minHeight: 28),
                  icon: const Icon(Icons.delete_outline_rounded, size: 18, color: AppColors.textMuted),
                  onPressed: widget.onDelete,
                ),
              ],
            ),
            if (_showHist && widget.history.isNotEmpty) ...[
              const SizedBox(height: 8),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  for (final h in widget.history.take(5))
                    () {
                      final netStrip = h.netPerUnit(fallbackGstPct: it.gstPct);
                      final netStripStr = _fmtNum(netStrip);
                      return ActionChip(
                        visualDensity: VisualDensity.compact,
                        avatar: const Icon(Icons.history_rounded, size: 14),
                        label: Text(
                          '${fmtDateShort(h.date)} · ${h.qty}${h.free > 0 ? '+${h.free}' : ''} @ ₹${_fmtNum(h.rate)}${netStrip > 0 ? ' · ₹$netStripStr Net' : ''}',
                          style: const TextStyle(fontSize: 11),
                        ),
                        onPressed: () {
                          widget.onFreeTouched();
                          widget.onManualRate();
                          _qtyCtrl.text = '${h.qty}';
                          _freeCtrl.text = _freeText(h.free);
                          if (h.rate > 0) _rateCtrl.text = _fmtNum(h.rate);
                          widget.onChanged(it.copyWith(
                            qty: h.qty,
                            free: h.free,
                            rate: h.rate > 0 ? h.rate : it.rate,
                            customRate: h.rate > 0 ? true : it.customRate,
                            ptrToNet: false,
                          ));
                        },
                      );
                    }(),
                ],
              ),
            ],
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                // Qty with - / input / +
                Container(
                  height: 36,
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: AppColors.line),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      InkWell(
                        onTap: () => _applyQty(it.qty - 1),
                        borderRadius: const BorderRadius.horizontal(left: Radius.circular(10)),
                        child: const Padding(padding: EdgeInsets.symmetric(horizontal: 8, vertical: 7), child: Icon(Icons.remove_rounded, size: 16)),
                      ),
                      SizedBox(
                        width: 44,
                        child: TextField(
                          controller: _qtyCtrl,
                          focusNode: _qtyFocus,
                          textAlign: TextAlign.center,
                          keyboardType: TextInputType.number,
                          style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5),
                          decoration: const InputDecoration(
                            isDense: true,
                            border: InputBorder.none,
                            enabledBorder: InputBorder.none,
                            focusedBorder: InputBorder.none,
                            contentPadding: EdgeInsets.symmetric(vertical: 6),
                            filled: false,
                          ),
                          onChanged: (v) {
                            final parsed = v.trim().isEmpty ? 0 : int.tryParse(v.trim());
                            if (parsed != null && parsed >= 0) _applyQty(parsed, fromField: true);
                          },
                        ),
                      ),
                      InkWell(
                        onTap: () => _applyQty(it.qty + 1),
                        borderRadius: const BorderRadius.horizontal(right: Radius.circular(10)),
                        child: const Padding(padding: EdgeInsets.symmetric(horizontal: 8, vertical: 7), child: Icon(Icons.add_rounded, size: 16)),
                      ),
                    ],
                  ),
                ),
                _miniNumField(
                  label: 'Free',
                  controller: _freeCtrl,
                  focusNode: _freeFocus,
                  width: 54,
                  hintText: '0',
                  onChanged: (v) {
                    widget.onFreeTouched();
                    final parsed = v.trim().isEmpty ? 0 : int.tryParse(v.trim());
                    if (parsed != null && parsed >= 0) widget.onChanged(it.copyWith(free: parsed));
                  },
                ),
                _miniNumField(
                  label: 'Disc%',
                  controller: _discCtrl,
                  focusNode: _discFocus,
                  width: 58,
                  decimal: true,
                  onChanged: (v) {
                    final parsed = v.trim().isEmpty ? 0.0 : double.tryParse(v.trim());
                    if (parsed != null && parsed >= 0 && parsed <= 100) widget.onChanged(it.copyWith(discPct: parsed));
                  },
                ),
                FilterChip(
                  visualDensity: VisualDensity.compact,
                  selected: it.customRate,
                  label: const Text('Prev rate', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700)),
                  onSelected: (on) {
                    widget.onManualRate();
                    if (on) {
                      final def = lastGivenRate ?? activeMrp;
                      _rateCtrl.text = _fmtNum(def);
                      widget.onChanged(it.copyWith(customRate: true, rate: def, ptrToNet: false));
                    } else if (p != null) {
                      final sch = widget.party != null ? parseScheme(widget.party!.scheme) : null;
                      final bPtr = selectedBatch != null ? selectedBatch.effectivePtr(p) : p.ptr;
                      final std = widget.ptrToNet && sch != null && bPtr > 0
                          ? double.parse(((bPtr * sch.buy) / (sch.buy + sch.free)).toStringAsFixed(2))
                          : (selectedBatch != null ? selectedBatch.rateFor(fallbackType, p) : p.rateFor(fallbackType));
                      _rateCtrl.text = _fmtNum(std);
                      widget.onChanged(it.copyWith(customRate: false, rate: std, ptrToNet: widget.ptrToNet));
                    }
                  },
                ),
                if (fallbackType == RateType.retail && !it.customRate && p != null)
                  FilterChip(
                    visualDensity: VisualDensity.compact,
                    selected: isPropNet,
                    label: Text(sch != null ? 'Net (${widget.party!.scheme})' : 'Net', style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700)),
                    onSelected: (on) {
                      final bPtr = selectedBatch != null ? selectedBatch.effectivePtr(p) : p.ptr;
                      if (on) {
                        final netVal = sch != null && bPtr > 0
                            ? double.parse(((bPtr * sch.buy) / (sch.buy + sch.free)).toStringAsFixed(2))
                            : (selectedBatch != null && selectedBatch.netRate > 0 ? selectedBatch.netRate : p.netRate);
                        _freeCtrl.text = '';
                        _rateCtrl.text = _fmtNum(netVal);
                        widget.onChanged(it.copyWith(ptrToNet: true, free: 0, rate: netVal));
                      } else {
                        final std = selectedBatch != null ? selectedBatch.rateFor(RateType.retail, p) : p.ptr;
                        final schFree = widget.party != null ? schemeFreeFor(widget.party!.scheme, it.qty) : 0;
                        _freeCtrl.text = _freeText(schFree);
                        _rateCtrl.text = _fmtNum(std);
                        widget.onChanged(it.copyWith(ptrToNet: false, free: schFree, rate: std));
                      }
                    },
                  ),
                if (it.customRate)
                  _miniNumField(
                    label: '₹',
                    controller: _rateCtrl,
                    focusNode: _rateFocus,
                    width: 74,
                    decimal: true,
                    onChanged: (v) {
                      widget.onManualRate();
                      final parsed = double.tryParse(v.trim());
                      if (parsed != null && parsed >= 0) widget.onChanged(it.copyWith(customRate: true, rate: parsed));
                    },
                  ),
              ],
            ),
            if (!widget.isAdmin && p != null) ...[
              () {
                final sc = widget.saleControls ?? const SaleControls();
                final minRate = sc.minAllowedRateFor(p, batch: selectedBatch);
                if (minRate == null) return const SizedBox.shrink();
                final stdFree = (!it.ptrToNet && !it.customRate && widget.party != null) ? schemeFreeFor(widget.party!.scheme, it.qty) : 0;
                final extraFree = math.max(0, it.free - stdFree);
                final effectiveRate = ((it.qty * it.rate * (1 - it.discPct / 100)) / (it.qty + extraFree) * 100).roundToDouble() / 100;
                if ((it.customRate || it.discPct > 0 || extraFree > 0 || sc.minMarginPct > 0) && effectiveRate < minRate - 0.01) {
                  return Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: Pill('Below min margin (min ${inr(minRate)})', color: AppColors.danger, icon: Icons.block_rounded),
                  );
                }
                return const SizedBox.shrink();
              }(),
            ],
          ],
        ),
      ),
    );
  }

  Widget _miniNumField({
    required String label,
    required TextEditingController controller,
    required FocusNode focusNode,
    required double width,
    bool decimal = false,
    String? hintText,
    required ValueChanged<String> onChanged,
  }) =>
      Container(
        height: 36,
        padding: const EdgeInsets.symmetric(horizontal: 8),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: AppColors.line),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(label, style: const TextStyle(color: AppColors.textMuted, fontSize: 11, fontWeight: FontWeight.w600)),
            const SizedBox(width: 4),
            SizedBox(
              width: width - 26,
              child: TextField(
                controller: controller,
                focusNode: focusNode,
                textAlign: TextAlign.right,
                keyboardType: TextInputType.numberWithOptions(decimal: decimal),
                style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5),
                decoration: InputDecoration(
                  isDense: true,
                  hintText: hintText,
                  hintStyle: const TextStyle(color: AppColors.textMuted, fontWeight: FontWeight.w600, fontSize: 12.5),
                  border: InputBorder.none,
                  enabledBorder: InputBorder.none,
                  focusedBorder: InputBorder.none,
                  contentPadding: const EdgeInsets.symmetric(vertical: 6),
                  filled: false,
                ),
                onChanged: onChanged,
              ),
            ),
          ],
        ),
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

class _LiveOrderProductSheet extends ConsumerStatefulWidget {
  const _LiveOrderProductSheet({
    required this.party,
    required this.rateType,
    required this.ptrToNet,
    required this.partyHistory,
    this.sampleOnly = false,
  });
  final Party? party;
  final RateType rateType;
  final bool ptrToNet;
  final Map<String, List<ProductHistoryEntry>> partyHistory;
  final bool sampleOnly;

  @override
  ConsumerState<_LiveOrderProductSheet> createState() => _LiveOrderProductSheetState();
}

class _LiveOrderProductSheetState extends ConsumerState<_LiveOrderProductSheet> {
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final isAdmin = me?.isAdmin == true;
    final productsAsync = ref.watch(productsProvider);
    final saleControls = ref.watch(saleControlsProvider).valueOrNull;
    final batches = ref.watch(stockBatchesProvider).valueOrNull ?? const <Batch>[];

    final products = productsAsync.valueOrNull ?? const <Product>[];
    final stockByProd = <String, int>{};
    final batchesByProd = <String, List<Batch>>{};
    for (final b in batches) {
      if (b.expiryLevel == 2) continue;
      (batchesByProd[b.productId] ??= []).add(b);
      if (b.stock > 0) stockByProd[b.productId] = (stockByProd[b.productId] ?? 0) + b.stock;
    }
    for (final list in batchesByProd.values) {
      list.sort((a, b) => (b.stock > 0 ? 1 : 0).compareTo(a.stock > 0 ? 1 : 0) != 0 ? (b.stock > 0 ? 1 : 0).compareTo(a.stock > 0 ? 1 : 0) : compareExpiry(a, b));
    }

    final saleProds = products
        .where((p) => saleControls?.isProductAllowed(p, isAdmin ? null : me?.id) ?? (p.active && !p.saleBlocked))
        .where((p) => _q.trim().isEmpty || p.name.toLowerCase().contains(_q.trim().toLowerCase()))
        .toList();

    final viewH = MediaQuery.sizeOf(context).height;
    final kbH = MediaQuery.viewInsetsOf(context).bottom;
    final sheetH = (viewH - kbH - 48).clamp(220.0, viewH * 0.78);

    return Padding(
      padding: EdgeInsets.only(bottom: kbH),
      child: SizedBox(
        height: sheetH,
        child: Column(
          children: [
            Text('Add product', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
            const SizedBox(height: 8),
            SearchBox(autofocus: true, onChanged: (v) => setState(() => _q = v)),
            Expanded(
              child: (productsAsync.isLoading && products.isEmpty)
                  ? const Center(child: CircularProgressIndicator())
                  : saleProds.isEmpty
                      ? const EmptyState(icon: Icons.search_off_rounded, title: 'Nothing found')
                      : ListView.separated(
                          itemCount: saleProds.length,
                          separatorBuilder: (_, _) => const Divider(height: 1),
                          itemBuilder: (_, i) {
                            final p = saleProds[i];
                            final st = stockByProd[p.id] ?? p.stock;
                            final refBatch = batchesByProd[p.id]?.firstOrNull;
                            final last = widget.partyHistory[p.id]?.firstOrNull;
                            final allowPrev = widget.rateType != RateType.retail && widget.rateType != RateType.pts;
                            final sch = widget.party != null ? parseScheme(widget.party!.scheme) : null;
                            final rateVal = widget.ptrToNet && widget.party != null
                                ? (() {
                                    final bPtr = refBatch != null ? refBatch.effectivePtr(p) : p.ptr;
                                    if (sch != null && bPtr > 0) {
                                      return double.parse(((bPtr * sch.buy) / (sch.buy + sch.free)).toStringAsFixed(2));
                                    }
                                    return (refBatch?.netRate ?? 0) > 0 ? refBatch!.netRate : p.netRate;
                                  })()
                                : (refBatch != null ? refBatch.rateFor(widget.rateType, p) : p.rateFor(widget.rateType));
                            final mrpVal = (refBatch?.mrp ?? 0) > 0 ? refBatch!.mrp : p.mrp;
                            final ratePart = allowPrev && last != null && last.rate > 0
                                ? 'Prev ${inr(last.rate)}'
                                : '${widget.ptrToNet ? 'Net (sch.)' : widget.rateType.short} ${inr(rateVal)}';
                            final sub = widget.sampleOnly
                                ? '${p.packing.isNotEmpty ? '${p.packing} · ' : ''}Stock $st'
                                : '${p.packing} · $ratePart · MRP ${inr(mrpVal)} · Stock $st';
                            return ListTile(
                              leading: Avatar(name: p.name, size: 36, gradient: AppColors.primaryGradient),
                              title: Text(p.name, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5)),
                              subtitle: Text(sub, style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
                              onTap: () => Navigator.pop(context, p),
                            );
                          },
                        ),
            ),
          ],
        ),
      ),
    );
  }
}

class _LiveOrderPartySheet extends ConsumerStatefulWidget {
  const _LiveOrderPartySheet({this.showSampleShortcut = false, this.onSelectSample});
  final bool showSampleShortcut;
  final VoidCallback? onSelectSample;

  @override
  ConsumerState<_LiveOrderPartySheet> createState() => _LiveOrderPartySheetState();
}

class _LiveOrderPartySheetState extends ConsumerState<_LiveOrderPartySheet> {
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final partiesAsync = ref.watch(partiesProvider);
    final saleControls = ref.watch(saleControlsProvider).valueOrNull;
    final parties = partiesAsync.valueOrNull ?? const <Party>[];
    final allowed = parties
        .where((p) => saleControls?.isPartyAllowed(p, me, forOrder: true) ?? true)
        .where((p) => _q.trim().isEmpty || p.name.toLowerCase().contains(_q.trim().toLowerCase()) || p.areaName.toLowerCase().contains(_q.trim().toLowerCase()))
        .toList();

    final viewH = MediaQuery.sizeOf(context).height;
    final kbH = MediaQuery.viewInsetsOf(context).bottom;
    final sheetH = (viewH - kbH - 48).clamp(220.0, viewH * 0.78);

    return Padding(
      padding: EdgeInsets.only(bottom: kbH),
      child: SizedBox(
        height: sheetH,
        child: Column(
          children: [
            Text('Select party', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
            const SizedBox(height: 8),
            SearchBox(autofocus: true, onChanged: (v) => setState(() => _q = v)),
            if (widget.showSampleShortcut && widget.onSelectSample != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                child: InkWell(
                  borderRadius: BorderRadius.circular(12),
                  onTap: widget.onSelectSample,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                    decoration: BoxDecoration(
                      color: AppColors.primarySoft,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: AppColors.primary.withValues(alpha: 0.35)),
                    ),
                    child: const Row(
                      children: [
                        Icon(Icons.science_rounded, size: 18, color: AppColors.primaryDeep),
                        SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            'New Sample Voucher (Product & Qty only)',
                            style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep),
                          ),
                        ),
                        Icon(Icons.chevron_right_rounded, size: 18, color: AppColors.primaryDeep),
                      ],
                    ),
                  ),
                ),
              ),
            Expanded(
              child: (partiesAsync.isLoading && parties.isEmpty)
                  ? const Center(child: CircularProgressIndicator())
                  : allowed.isEmpty
                      ? const EmptyState(icon: Icons.search_off_rounded, title: 'Nothing found')
                      : ListView.separated(
                          itemCount: allowed.length,
                          separatorBuilder: (_, _) => const Divider(height: 1),
                          itemBuilder: (_, i) {
                            final p = allowed[i];
                            final canOs = saleControls?.canSeePartyOutstanding(p, me) ?? true;
                            final osPart = canOs ? ' · O/S ${inrCompact(p.outstanding)}' : '';
                            final sub = '${p.areaName}$osPart${p.isPending ? ' · awaiting approval' : (p.isRejected ? ' · rejected' : '')}';
                            return ListTile(
                              leading: Avatar(name: p.name, size: 36, gradient: AppColors.primaryGradient),
                              title: Text(p.name, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5)),
                              subtitle: Text(sub, style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
                              onTap: () => Navigator.pop(context, p),
                            );
                          },
                        ),
            ),
          ],
        ),
      ),
    );
  }
}

class _SampleQtyLineCard extends StatelessWidget {
  const _SampleQtyLineCard({
    required this.product,
    required this.qty,
    required this.stock,
    required this.onChanged,
    required this.onDelete,
  });
  final Product product;
  final int qty;
  final int stock;
  final ValueChanged<int> onChanged;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    return GlassCard(
      padding: const EdgeInsets.all(14),
      child: Row(
        children: [
          const IconBubble(icon: Icons.science_rounded, gradient: AppColors.goldGradient, size: 38),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(product.name, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
                const SizedBox(height: 2),
                Text(
                  '${product.packing.isNotEmpty ? '${product.packing} · ' : ''}Stock $stock',
                  style: const TextStyle(fontSize: 11.5, color: AppColors.textMuted),
                ),
              ],
            ),
          ),
          IconButton(
            visualDensity: VisualDensity.compact,
            onPressed: qty > 1 ? () => onChanged(qty - 1) : null,
            icon: const Icon(Icons.remove_circle_outline_rounded, size: 22),
          ),
          SizedBox(
            width: 52,
            child: TextFormField(
              key: ValueKey('sq-${product.id}-$qty'),
              initialValue: '$qty',
              keyboardType: TextInputType.number,
              textAlign: TextAlign.center,
              style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
              decoration: const InputDecoration(isDense: true, contentPadding: EdgeInsets.symmetric(horizontal: 6, vertical: 8)),
              onChanged: (v) {
                final n = int.tryParse(v.trim());
                if (n != null && n > 0) onChanged(n);
              },
            ),
          ),
          IconButton(
            visualDensity: VisualDensity.compact,
            onPressed: () => onChanged(qty + 1),
            icon: const Icon(Icons.add_circle_outline_rounded, size: 22, color: AppColors.primaryDeep),
          ),
          IconButton(
            visualDensity: VisualDensity.compact,
            tooltip: 'Remove',
            onPressed: onDelete,
            icon: const Icon(Icons.delete_outline_rounded, size: 20, color: AppColors.danger),
          ),
        ],
      ),
    );
  }
}
