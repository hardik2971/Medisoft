import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';
import '../parties/party_detail_screen.dart' show showSharePaymentReceiptSheet;

class SettleOutstandingScreen extends ConsumerStatefulWidget {
  const SettleOutstandingScreen({super.key, this.initialPartyId, this.initialRequestId, this.showBack = true});
  final String? initialPartyId;
  final String? initialRequestId;
  final bool showBack;

  @override
  ConsumerState<SettleOutstandingScreen> createState() => _SettleOutstandingScreenState();
}

class _SettleOutstandingScreenState extends ConsumerState<SettleOutstandingScreen> {
  Party? _party;
  bool _partyInitDone = false;
  String _partyQuery = '';

  final TextEditingController _totalAdjustCtrl = TextEditingController();
  final Map<String, TextEditingController> _billCtrls = {};
  final Map<String, double> _billAllocs = {};
  final Map<String, double> _cnAllocs = {};
  double _cashOverride = 0;
  bool _syncing = false;
  bool _busy = false;
  String? _seededReqForPartyId;

  static const _monthsShort = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  double _r2(double v) => (v * 100).roundToDouble() / 100;

  @override
  void dispose() {
    _totalAdjustCtrl.dispose();
    for (final c in _billCtrls.values) {
      c.dispose();
    }
    super.dispose();
  }

  TextEditingController _ctrlForBill(String billId) =>
      _billCtrls.putIfAbsent(billId, () => TextEditingController());

  void _resetAllocations() {
    _billAllocs.clear();
    _cnAllocs.clear();
    _cashOverride = 0;
    _totalAdjustCtrl.clear();
    for (final c in _billCtrls.values) {
      c.clear();
    }
  }

  void _selectParty(Party p) {
    setState(() {
      _party = p;
      _partyQuery = '';
      _resetAllocations();
    });
  }

  String _fmtInput(double v) => v <= 0.005 ? '' : v.toStringAsFixed(2);

  double get _totalBillAllocated =>
      _r2(_billAllocs.values.fold<double>(0, (s, v) => s + v));

  double get _totalCnAllocated =>
      _r2(_cnAllocs.values.fold<double>(0, (s, v) => s + v));

  /// Cash/Bank amount to collect alongside selected CNs.
  double get _effectiveCashAmount {
    if (_totalBillAllocated > 0.005) {
      return _r2(math.max(0, _totalBillAllocated - _totalCnAllocated));
    }
    return _r2(math.max(0, _cashOverride));
  }

  double get _totalSettling => _r2(_effectiveCashAmount + _totalCnAllocated);

  void _syncTotalAdjustText() {
    if (_syncing) return;
    _syncing = true;
    final tot = _effectiveCashAmount;
    _totalAdjustCtrl.text = tot > 0.005 ? _fmtNumClean(tot) : '';
    _syncing = false;
  }

  String _fmtNumClean(double v) =>
      v == v.roundToDouble() ? '${v.toInt()}' : v.toStringAsFixed(2);

  void _onTotalAdjustTyped(String raw, List<({SalesOrder order, double due})> unpaid) {
    if (_syncing) return;
    _syncing = true;
    final entered = _r2(math.max(0, double.tryParse(raw.trim()) ?? 0));
    _billAllocs.clear();
    _cashOverride = entered;
    var pool = _r2(entered + _totalCnAllocated);
    for (final u in unpaid) {
      if (pool <= 0.005) {
        _ctrlForBill(u.order.id).clear();
        continue;
      }
      final take = _r2(math.min(u.due, pool));
      if (take > 0.005) {
        _billAllocs[u.order.id] = take;
        _ctrlForBill(u.order.id).text = _fmtInput(take);
        pool = _r2(pool - take);
      } else {
        _ctrlForBill(u.order.id).clear();
      }
    }
    _syncing = false;
    setState(() {});
  }

  void _onBillAmtChanged(String billId, String raw, double due) {
    if (_syncing) return;
    _syncing = true;
    final entered = _r2(math.max(0, math.min(due, double.tryParse(raw.trim()) ?? 0)));
    if (entered <= 0.005) {
      _billAllocs.remove(billId);
    } else {
      _billAllocs[billId] = entered;
    }
    _cashOverride = 0;
    _syncing = false;
    _syncTotalAdjustText();
    setState(() {});
  }

  void _toggleBill(SalesOrder o, double due) {
    _syncing = true;
    final cur = _billAllocs[o.id] ?? 0;
    if (cur > 0.005) {
      _billAllocs.remove(o.id);
      _ctrlForBill(o.id).clear();
    } else {
      _billAllocs[o.id] = due;
      _ctrlForBill(o.id).text = _fmtInput(due);
    }
    _cashOverride = 0;
    _syncing = false;
    _syncTotalAdjustText();
    setState(() {});
  }

  void _toggleMonth(List<({SalesOrder order, double due})> monthBills) {
    final allPicked = monthBills.isNotEmpty &&
        monthBills.every((b) => (_billAllocs[b.order.id] ?? 0) >= b.due - 0.01);
    _syncing = true;
    for (final b in monthBills) {
      if (allPicked) {
        _billAllocs.remove(b.order.id);
        _ctrlForBill(b.order.id).clear();
      } else {
        _billAllocs[b.order.id] = b.due;
        _ctrlForBill(b.order.id).text = _fmtInput(b.due);
      }
    }
    _cashOverride = 0;
    _syncing = false;
    _syncTotalAdjustText();
    setState(() {});
  }

  Future<void> _openCnSheet(List<SalesOrder> openCns) async {
    final temp = Map<String, double>.from(_cnAllocs);
    final ctrls = <String, TextEditingController>{
      for (final c in openCns)
        c.id: TextEditingController(
          text: (temp[c.id] ?? 0) > 0.005 ? _fmtInput(temp[c.id]!) : '',
        ),
    };
    final applied = await showModalBottomSheet<Map<String, double>>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) {
          final cnSum = _r2(temp.values.fold<double>(0, (s, v) => s + v));
          return Padding(
            padding: EdgeInsets.fromLTRB(
              18,
              0,
              18,
              MediaQuery.viewInsetsOf(ctx).bottom + 20,
            ),
            child: ConstrainedBox(
              constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(ctx).height * 0.72),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      const Icon(Icons.assignment_return_rounded, color: AppColors.violet, size: 20),
                      const SizedBox(width: 8),
                      const Expanded(
                        child: Text(
                          'CN Setup · Sale Return',
                          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
                        ),
                      ),
                      if (cnSum > 0.005)
                        Pill('CN ${inr(cnSum)}', color: AppColors.violet),
                    ],
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    'Select manual Credit Notes to adjust against this settlement (never auto-deducted).',
                    style: TextStyle(fontSize: 12, color: AppColors.textMuted),
                  ),
                  const SizedBox(height: 12),
                  if (openCns.isEmpty)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 24),
                      child: EmptyState(
                        icon: Icons.check_circle_outline_rounded,
                        title: 'No open Credit Notes',
                        message: 'All sale return credit notes for this party are already adjusted.',
                      ),
                    )
                  else
                    Flexible(
                      child: ListView.separated(
                        shrinkWrap: true,
                        itemCount: openCns.length,
                        separatorBuilder: (_, _) => const SizedBox(height: 8),
                        itemBuilder: (_, i) {
                          final c = openCns[i];
                          final avail = c.cnAvailable;
                          final picked = temp[c.id] ?? 0;
                          final isChecked = picked > 0.005;
                          return Container(
                            padding: const EdgeInsets.all(10),
                            decoration: BoxDecoration(
                              color: isChecked ? AppColors.violet.withValues(alpha: 0.06) : Colors.white,
                              borderRadius: BorderRadius.circular(14),
                              border: Border.all(
                                color: isChecked ? AppColors.violet : AppColors.line,
                                width: isChecked ? 1.3 : 1,
                              ),
                            ),
                            child: Row(
                              children: [
                                Checkbox(
                                  value: isChecked,
                                  activeColor: AppColors.violet,
                                  onChanged: (v) => setS(() {
                                    if (v == true) {
                                      temp[c.id] = avail;
                                      ctrls[c.id]!.text = _fmtInput(avail);
                                    } else {
                                      temp.remove(c.id);
                                      ctrls[c.id]!.clear();
                                    }
                                  }),
                                ),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(c.invoiceNo, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5, color: AppColors.violet)),
                                      Text(
                                        '${fmtDateShort(c.billedAt ?? c.createdAt)} · Avail ${inr(avail)}',
                                        style: const TextStyle(fontSize: 11.5, color: AppColors.textMuted),
                                      ),
                                    ],
                                  ),
                                ),
                                SizedBox(
                                  width: 96,
                                  child: TextField(
                                    controller: ctrls[c.id],
                                    textAlign: TextAlign.right,
                                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                                    style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13),
                                    decoration: const InputDecoration(
                                      prefixText: '₹ ',
                                      hintText: '0.00',
                                      isDense: true,
                                      contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                                    ),
                                    onChanged: (v) => setS(() {
                                      final val = _r2(math.max(0, math.min(avail, double.tryParse(v.trim()) ?? 0)));
                                      if (val <= 0.005) {
                                        temp.remove(c.id);
                                      } else {
                                        temp[c.id] = val;
                                      }
                                    }),
                                  ),
                                ),
                              ],
                            ),
                          );
                        },
                      ),
                    ),
                  if (openCns.isNotEmpty) ...[
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        TextButton(
                          onPressed: () => Navigator.pop(ctx, <String, double>{}),
                          child: const Text('Clear all'),
                        ),
                        const Spacer(),
                        FilledButton.icon(
                          style: FilledButton.styleFrom(backgroundColor: AppColors.violet),
                          icon: const Icon(Icons.check_rounded, size: 18),
                          label: Text(cnSum > 0.005 ? 'Apply CN ${inr(cnSum)}' : 'Done'),
                          onPressed: () => Navigator.pop(ctx, temp),
                        ),
                      ],
                    ),
                  ],
                ],
              ),
            ),
          );
        },
      ),
    );
    for (final c in ctrls.values) {
      c.dispose();
    }
    if (applied != null && mounted) {
      setState(() {
        _cnAllocs
          ..clear()
          ..addAll(applied..removeWhere((_, v) => v <= 0.005));
      });
      _syncTotalAdjustText();
    }
  }

  Future<void> _onSavePressed(
    Party p,
    List<({SalesOrder order, double due})> unpaid,
    List<SalesOrder> openCns,
  ) async {
    final cashAmt = _effectiveCashAmount;
    final cnAmt = _totalCnAllocated;
    if (cashAmt <= 0.005 && cnAmt <= 0.005) {
      toast(context, 'Enter adjustment amount or select bills / CN first', error: true);
      return;
    }

    final isAdmin = ref.read(currentUserProvider).valueOrNull?.isAdmin == true;
    var mode = 'Cash';
    final refCtrl = TextEditingController();
    var requireApproval = !isAdmin;

    final res = await showModalBottomSheet<({String mode, String reference, bool requireApproval})>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => Padding(
          padding: EdgeInsets.fromLTRB(
            20,
            0,
            20,
            MediaQuery.viewInsetsOf(ctx).bottom + 20,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('Confirm Settlement · ${p.name}', style: Theme.of(ctx).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
              const SizedBox(height: 10),
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: AppColors.primarySoft,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: AppColors.primary.withValues(alpha: 0.3)),
                ),
                child: Column(
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text('Cash / Bank Receipt', style: TextStyle(fontSize: 12.5, color: AppColors.textMuted, fontWeight: FontWeight.w600)),
                        Text(inr(cashAmt), style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                      ],
                    ),
                    if (cnAmt > 0.005) ...[
                      const SizedBox(height: 4),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          const Text('CN Adjusted', style: TextStyle(fontSize: 12.5, color: AppColors.textMuted, fontWeight: FontWeight.w600)),
                          Text(inr(cnAmt), style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w800, color: AppColors.violet)),
                        ],
                      ),
                    ],
                    const Divider(height: 12),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text('Remaining Balance', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
                        Text(
                          inr(math.max(0, p.outstanding - _totalSettling)),
                          style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w900, color: AppColors.danger),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              if (cashAmt > 0.005) ...[
                const SizedBox(height: 12),
                SegmentedButton<String>(
                  segments: const [
                    ButtonSegment(value: 'Cash', label: Text('Cash')),
                    ButtonSegment(value: 'Cheque', label: Text('Cheque')),
                    ButtonSegment(value: 'UPI', label: Text('UPI/NEFT')),
                  ],
                  selected: {mode},
                  onSelectionChanged: (s) => setS(() => mode = s.first),
                ),
                const SizedBox(height: 10),
                AppField(label: 'Reference / Cheque no. (optional)', controller: refCtrl, icon: Icons.tag_rounded),
              ],
              if (isAdmin)
                SwitchListTile.adaptive(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Send for Admin approval', style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700)),
                  subtitle: const Text('Bills & balance stay open until approved', style: TextStyle(fontSize: 12)),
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
                    Expanded(child: Text('Submitted for Admin approval — selected bills & CN clear once Admin approves.', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600))),
                  ]),
                ),
              GradientButton(
                label: 'Confirm & Save',
                icon: Icons.check_rounded,
                onPressed: () => Navigator.pop(ctx, (mode: mode, reference: refCtrl.text.trim(), requireApproval: requireApproval)),
              ),
            ],
          ),
        ),
      ),
    );
    final refText = res?.reference ?? '';
    refCtrl.dispose();
    if (res == null || !mounted) return;

    final billById = {for (final u in unpaid) u.order.id: u.order};
    final billAllocPayload = <Map<String, dynamic>>[
      for (final e in _billAllocs.entries)
        if (e.value > 0.005 && billById[e.key] != null)
          {'billId': e.key, 'billNo': billById[e.key]!.invoiceNo, 'amount': _r2(e.value)},
    ];
    final cnById = {for (final c in openCns) c.id: c};
    final cnAllocPayload = <Map<String, dynamic>>[
      for (final e in _cnAllocs.entries)
        if (e.value > 0.005 && cnById[e.key] != null)
          {'cnId': e.key, 'billNo': cnById[e.key]!.invoiceNo, 'amount': _r2(e.value)},
    ];

    setState(() => _busy = true);
    try {
      final myId = ref.read(currentUserProvider).valueOrNull?.id;
      final reqs = ref.read(pendingRequestsByPartyProvider)[p.id] ?? const <PaymentCollectionRequest>[];
      final matchingReq = (widget.initialRequestId != null && widget.initialRequestId!.isNotEmpty)
          ? reqs.where((r) => r.id == widget.initialRequestId).firstOrNull
          : reqs.where((r) => r.isAwaitingCollection && r.toMrId == myId).firstOrNull;
      final out = await ref.read(repoProvider).recordPayment(
            partyId: p.id,
            amount: cashAmt,
            mode: cashAmt <= 0.005 && cnAmt > 0 ? 'CN Adjustment' : res.mode,
            reference: refText,
            billAllocations: billAllocPayload,
            cnAllocations: cnAllocPayload,
            requireApproval: isAdmin ? res.requireApproval : true,
            collectionRequestId: matchingReq?.id,
          );
      final approval = (out['approval'] as String?) ?? (res.requireApproval ? 'pending' : 'approved');
      final allocModels = billAllocPayload.map((e) => PaymentBillAllocation.fromMap(e)).toList();
      if (!mounted) return;
      _resetAllocations();
      setState(() => _busy = false);
      await showDialog<void>(
        context: context,
        builder: (dctx) => AlertDialog(
          title: Text(approval == 'pending' ? 'Submitted for Approval' : 'Settlement Saved'),
          content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(
              approval == 'pending'
                  ? 'Payment ${inr(cashAmt)}${cnAmt > 0 ? ' + CN ${inr(cnAmt)}' : ''} for ${p.name} queued for Admin approval.'
                  : 'Payment ${inr(cashAmt)}${cnAmt > 0 ? ' + CN ${inr(cnAmt)}' : ''} settled for ${p.name}.',
            ),
            if (allocModels.isNotEmpty) ...[
              const SizedBox(height: 8),
              Text('Bills: ${allocModels.map((b) => '${b.billNo} (${inr(b.amount)})').join(', ')}', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
            ],
          ]),
          actions: [
            TextButton(onPressed: () => Navigator.pop(dctx), child: const Text('Done')),
            if (cashAmt > 0.005)
              FilledButton.icon(
                icon: const Icon(Icons.share_rounded, size: 18),
                label: const Text('Share WhatsApp'),
                onPressed: () {
                  Navigator.pop(dctx);
                  showSharePaymentReceiptSheet(
                    context,
                    p,
                    amount: cashAmt,
                    mode: res.mode,
                    date: DateTime.now(),
                    reference: refText,
                    bills: allocModels,
                    approval: approval,
                  );
                },
              ),
          ],
        ),
      );
      if (mounted) {
        if (widget.showBack && Navigator.of(context).canPop()) {
          Navigator.pop(context, true);
        } else {
          setState(() {
            _party = null;
            _resetAllocations();
          });
        }
      }
    } catch (e) {
      if (mounted) {
        setState(() => _busy = false);
        toast(context, friendlyError(e), error: true);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final sc = ref.watch(saleControlsProvider).valueOrNull;
    final scope = ref.watch(scopeMrIdProvider);
    ref.watch(usersProvider);
    final parties = ref.watch(partiesProvider).valueOrNull ?? const <Party>[];
    final seeAllOs = sc?.canViewAllOutstanding(me) ?? (scope == null);

    if (!_partyInitDone && widget.initialPartyId != null && parties.isNotEmpty) {
      _party = parties.where((p) => p.id == widget.initialPartyId).firstOrNull;
      _partyInitDone = true;
    } else if (_party != null) {
      final latest = parties.where((p) => p.id == _party!.id).firstOrNull;
      if (latest != null) _party = latest;
    }

    final allowedParties = parties
        .where((p) => seeAllOs || p.mrId.isEmpty || p.mrId == scope)
        .where((p) => _partyQuery.isEmpty || '${p.name} ${p.areaName} ${p.mrName}'.toLowerCase().contains(_partyQuery))
        .toList()
      ..sort((a, b) => b.outstanding.compareTo(a.outstanding));

    final p = _party;
    final ordersAsync = p == null ? null : ref.watch(partyOrdersProvider(p.id));
    final orders = ordersAsync?.valueOrNull ?? const <SalesOrder>[];
    final unpaid = p == null ? const <({SalesOrder order, double due})>[] : effectiveUnpaidBills(orders, p.outstanding);
    final openCns = orders.where((o) => o.isReturn && o.cnMode == 'manual' && o.cnAvailable > 0.01).toList();
    final saleReturns = orders
        .where((o) => o.isReturn && o.status.isSold && o.total.abs() > 0.01)
        .toList()
      ..sort((a, b) => b.createdAt.compareTo(a.createdAt));

    final monthGroups = <String, ({String label, List<({SalesOrder order, double due})> bills, double total})>{};
    for (final u in unpaid) {
      final dt = u.order.billedAt ?? u.order.createdAt;
      final mk = '${dt.year}-${dt.month.toString().padLeft(2, '0')}';
      final lbl = '${_monthsShort[(dt.month - 1).clamp(0, 11)]} ${dt.year}';
      final cur = monthGroups[mk];
      if (cur == null) {
        monthGroups[mk] = (label: lbl, bills: [u], total: u.due);
      } else {
        cur.bills.add(u);
        monthGroups[mk] = (label: lbl, bills: cur.bills, total: _r2(cur.total + u.due));
      }
    }
    final sortedMonthKeys = monthGroups.keys.toList()..sort();

    final selectedCount = unpaid.where((u) => (_billAllocs[u.order.id] ?? 0) > 0.005).length;
    final remainingTotal = p == null ? 0.0 : _r2(p.outstanding - _totalSettling);
    final nowDay = DateTime.now();
    final pendingPartyIds = ref.watch(pendingRequestPartyIdsProvider);
    final pendingReqsByParty = ref.watch(pendingRequestsByPartyProvider);
    final activePartyReqs = p == null ? const <PaymentCollectionRequest>[] : (pendingReqsByParty[p.id] ?? const <PaymentCollectionRequest>[]);
    final isPartyReqPending = p != null && (pendingPartyIds.contains(p.id) || activePartyReqs.isNotEmpty);
    final targetCollectReq = p == null
        ? null
        : ((widget.initialRequestId != null && widget.initialRequestId!.isNotEmpty)
            ? activePartyReqs.where((r) => r.id == widget.initialRequestId && r.isAwaitingCollection).firstOrNull
            : activePartyReqs.where((r) => r.isAwaitingCollection && r.toMrId == me?.id).firstOrNull);

    if (p != null &&
        targetCollectReq != null &&
        _seededReqForPartyId != '${p.id}:${targetCollectReq.id}' &&
        _billAllocs.isEmpty &&
        _cashOverride <= 0.005 &&
        unpaid.isNotEmpty) {
      _seededReqForPartyId = '${p.id}:${targetCollectReq.id}';
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted || _party?.id != p.id) return;
        setState(() {
          if (targetCollectReq.billAllocations.isNotEmpty) {
            final unpaidById = {for (final u in unpaid) u.order.id: u.due};
            for (final a in targetCollectReq.billAllocations) {
              final maxDue = unpaidById[a.billId] ?? 0;
              if (maxDue > 0) {
                final v = _r2(math.min(maxDue, a.amount));
                _billAllocs[a.billId] = v;
                _ctrlForBill(a.billId).text = _fmtInput(v);
              }
            }
          } else if (targetCollectReq.amount > 0) {
            _onTotalAdjustTyped(_fmtNumClean(targetCollectReq.amount), unpaid);
          }
          _syncTotalAdjustText();
        });
      });
    }

    return Scaffold(
      backgroundColor: AppColors.bg,
      appBar: AppBar(
        automaticallyImplyLeading: widget.showBack,
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        title: const Text('Outstanding', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
        actions: [
          if (p != null)
            TextButton.icon(
              onPressed: () {
                final billById = {for (final u in unpaid) u.order.id: u.order};
                final allocs = <Map<String, dynamic>>[
                  for (final e in _billAllocs.entries)
                    if (e.value > 0.005 && billById[e.key] != null)
                      {'billId': e.key, 'billNo': billById[e.key]!.invoiceNo, 'amount': _r2(e.value)},
                ];
                final reqAmt = _effectiveCashAmount > 0.005 ? _effectiveCashAmount : (p.outstanding > 0 ? p.outstanding : 0.0);
                showRequestMrCollectionDialog(context, ref, p, amount: reqAmt, billAllocations: allocs);
              },
              icon: const Icon(Icons.send_rounded, size: 17),
              label: const Text('Request MR', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800)),
            ),
          if (p != null)
            IconButton(
              tooltip: 'Switch party',
              icon: const Icon(Icons.swap_horiz_rounded),
              onPressed: () => setState(() {
                _party = null;
                _resetAllocations();
              }),
            ),
          IconButton(
            tooltip: 'Show salesman-wise outstanding',
            icon: const Icon(Icons.format_list_bulleted_rounded),
            onPressed: () => GoRouter.of(context).push('/outstanding/list'),
          ),
        ],
        bottom: const PreferredSize(preferredSize: Size.fromHeight(1), child: Divider(height: 1, color: AppColors.line)),
      ),
      bottomNavigationBar: p == null
          ? null
          : SafeArea(
              top: false,
              child: Container(
                padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
                decoration: const BoxDecoration(
                  color: Colors.white,
                  border: Border(top: BorderSide(color: AppColors.line)),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              const Text('Total Amt: ', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: AppColors.text)),
                              Flexible(
                                child: Text(
                                  inr(_effectiveCashAmount),
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontSize: 18,
                                    fontWeight: FontWeight.w900,
                                    color: AppColors.primaryDeep,
                                    fontFeatures: [FontFeature.tabularFigures()],
                                  ),
                                ),
                              ),
                            ],
                          ),
                          if (_totalCnAllocated > 0.005)
                            Text(
                              '+ CN Adjusted ${inr(_totalCnAllocated)} (Total ${inr(_totalSettling)})',
                              style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: AppColors.violet),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 12),
                    FilledButton.icon(
                      style: FilledButton.styleFrom(
                        backgroundColor: AppColors.primaryDeep,
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 13),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                      ),
                      onPressed: _busy ? null : () => _onSavePressed(p, unpaid, openCns),
                      icon: _busy
                          ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                          : const Icon(Icons.save_outlined, size: 18),
                      label: const Text('Save', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5)),
                    ),
                  ],
                ),
              ),
            ),
      body: p == null
          ? () {
              final allPays = ref.watch(mrPaymentsProvider).valueOrNull ?? const <Payment>[];
              return Column(
                children: [
                  SearchBox(
                    hint: 'Search Party',
                    autofocus: true,
                    onChanged: (v) => setState(() => _partyQuery = v.trim().toLowerCase()),
                  ),
                  Expanded(
                    child: ListView(
                      padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
                      children: [
                        if (allowedParties.isEmpty)
                          const EmptyState(icon: Icons.storefront_outlined, title: 'No parties found')
                        else
                          for (final pt in allowedParties)
                            Padding(
                              padding: const EdgeInsets.only(bottom: 8),
                              child: GlassCard(
                                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                                onTap: () => _selectParty(pt),
                                child: Row(
                                  children: [
                                    Avatar(name: pt.name, size: 38, gradient: AppColors.primaryGradient),
                                    const SizedBox(width: 12),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text(pt.name, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
                                          Text(
                                            [pt.address.trim(), pt.areaName, pt.mrName].where((x) => x.isNotEmpty).join(' · '),
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: const TextStyle(fontSize: 12, color: AppColors.textMuted),
                                          ),
                                          if (pendingPartyIds.contains(pt.id))
                                            Padding(
                                              padding: const EdgeInsets.only(top: 4),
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
                                    ),
                                    Text(
                                      inr(pt.outstanding),
                                      style: TextStyle(
                                        fontWeight: FontWeight.w800,
                                        fontSize: 14,
                                        color: pt.outstanding > 0 ? AppColors.danger : AppColors.primaryDeep,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                        if (allPays.isNotEmpty) ...[
                          const SizedBox(height: 12),
                          _OsHistorySection(
                            payments: allPays.take(25).toList(),
                            showPartyName: true,
                          ),
                        ],
                      ],
                    ),
                  ),
                ],
              );
            }()
          : ListView(
              padding: const EdgeInsets.fromLTRB(14, 12, 14, 24),
              children: [
                // Selected Party Header Card (tap to change party)
                GlassCard(
                  onTap: () => setState(() {
                    _party = null;
                    _resetAllocations();
                  }),
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                  child: Row(
                    children: [
                      Container(
                        width: 38,
                        height: 38,
                        decoration: BoxDecoration(color: const Color(0xFFFFF3E0), borderRadius: BorderRadius.circular(10)),
                        child: const Icon(Icons.storefront_rounded, color: AppColors.warning, size: 22),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(p.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
                            Text(
                              [p.address, p.areaName].where((x) => x.trim().isNotEmpty).join(', '),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 11.5, color: AppColors.textMuted),
                            ),
                          ],
                        ),
                      ),
                      const Icon(Icons.keyboard_arrow_down_rounded, size: 20, color: AppColors.textMuted),
                    ],
                  ),
                ),
                if (isPartyReqPending) ...[
                  const SizedBox(height: 8),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                    decoration: BoxDecoration(
                      color: const Color(0xFFFEF3C7),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: const Color(0xFFF59E0B).withValues(alpha: 0.5)),
                    ),
                    child: Row(
                      children: [
                        const Icon(Icons.pending_actions_rounded, size: 18, color: Color(0xFFB45309)),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              const Text(
                                'Payment request pending',
                                style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: Color(0xFF92400E)),
                              ),
                              if (activePartyReqs.isNotEmpty)
                                Text(
                                  activePartyReqs
                                      .map((r) => '${r.fromMrName} → ${r.toMrName} · ${inr(r.amount)} (${r.isPendingApproval ? 'Awaiting Admin approval' : 'Awaiting MR collection'})')
                                      .join('\n'),
                                  style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: Color(0xFFB45309)),
                                ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
                const SizedBox(height: 10),

                // Remaining & Bills Summary Strip
                Row(
                  children: [
                    Expanded(
                      flex: 3,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: AppColors.line),
                        ),
                        child: Row(
                          children: [
                            Container(
                              padding: const EdgeInsets.all(6),
                              decoration: BoxDecoration(color: AppColors.danger.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(8)),
                              child: const Icon(Icons.account_balance_wallet_outlined, size: 17, color: AppColors.danger),
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  const Text('Remaining', style: TextStyle(fontSize: 11, color: AppColors.textMuted, fontWeight: FontWeight.w600)),
                                  Text(
                                    inr(remainingTotal),
                                    style: TextStyle(
                                      fontSize: 15,
                                      fontWeight: FontWeight.w900,
                                      color: remainingTotal > 0.01
                                          ? AppColors.danger
                                          : remainingTotal < -0.01
                                              ? AppColors.violet
                                              : AppColors.primaryDeep,
                                      fontFeatures: const [FontFeature.tabularFigures()],
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      flex: 2,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: AppColors.line),
                        ),
                        child: Row(
                          children: [
                            Container(
                              padding: const EdgeInsets.all(6),
                              decoration: BoxDecoration(color: AppColors.accentSoft, borderRadius: BorderRadius.circular(8)),
                              child: const Icon(Icons.receipt_long_outlined, size: 17, color: AppColors.accent),
                            ),
                            const SizedBox(width: 8),
                            Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Text('Bills', style: TextStyle(fontSize: 11, color: AppColors.textMuted, fontWeight: FontWeight.w600)),
                                Text(
                                  '${unpaid.length}',
                                  style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w900, color: AppColors.accent),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),

                // Month Toggle Chips (select/deselect entire month's bills at once)
                if (sortedMonthKeys.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      const Text('Month', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: AppColors.textSecondary)),
                      const SizedBox(width: 8),
                      Expanded(
                        child: SizedBox(
                          height: 46,
                          child: ListView.separated(
                            scrollDirection: Axis.horizontal,
                            itemCount: sortedMonthKeys.length,
                            separatorBuilder: (_, _) => const SizedBox(width: 8),
                            itemBuilder: (_, idx) {
                              final g = monthGroups[sortedMonthKeys[idx]]!;
                              final isSel = g.bills.isNotEmpty && g.bills.every((b) => (_billAllocs[b.order.id] ?? 0) >= b.due - 0.01);
                              return InkWell(
                                onTap: () => _toggleMonth(g.bills),
                                borderRadius: BorderRadius.circular(12),
                                child: Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                                  decoration: BoxDecoration(
                                    color: isSel ? AppColors.primarySoft : Colors.white,
                                    borderRadius: BorderRadius.circular(12),
                                    border: Border.all(color: isSel ? AppColors.primaryDeep : AppColors.line, width: isSel ? 1.4 : 1),
                                  ),
                                  child: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Icon(
                                        isSel ? Icons.check_box_rounded : Icons.check_box_outline_blank_rounded,
                                        size: 16,
                                        color: isSel ? AppColors.primaryDeep : AppColors.textMuted,
                                      ),
                                      const SizedBox(width: 6),
                                      Column(
                                        mainAxisAlignment: MainAxisAlignment.center,
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text(g.label, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: isSel ? AppColors.primaryDeep : AppColors.text)),
                                          Text(
                                            inr(g.total),
                                            style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w700, color: AppColors.accent, fontFeatures: [FontFeature.tabularFigures()]),
                                          ),
                                        ],
                                      ),
                                    ],
                                  ),
                                ),
                              );
                            },
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
                const SizedBox(height: 10),

                // Total Adjust + CN Setup Row
                Row(
                  children: [
                    Expanded(
                      child: Container(
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: AppColors.line),
                        ),
                        child: TextField(
                          controller: _totalAdjustCtrl,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800),
                          decoration: const InputDecoration(
                            prefixText: '₹ ',
                            hintText: 'Total Adjust',
                            border: InputBorder.none,
                            enabledBorder: InputBorder.none,
                            focusedBorder: InputBorder.none,
                            contentPadding: EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                            filled: false,
                          ),
                          onChanged: (v) => _onTotalAdjustTyped(v, unpaid),
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    InkWell(
                      onTap: () => _openCnSheet(openCns),
                      borderRadius: BorderRadius.circular(14),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                        decoration: BoxDecoration(
                          color: _totalCnAllocated > 0.005 ? AppColors.violet.withValues(alpha: 0.1) : Colors.white,
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: _totalCnAllocated > 0.005 ? AppColors.violet : AppColors.accent.withValues(alpha: 0.5)),
                        ),
                        child: Row(
                          children: [
                            Icon(Icons.settings_suggest_outlined, size: 18, color: _totalCnAllocated > 0.005 ? AppColors.violet : AppColors.accent),
                            const SizedBox(width: 6),
                            Text(
                              openCns.isEmpty ? 'CN Setup' : 'CN Setup (${openCns.length})',
                              style: TextStyle(
                                fontWeight: FontWeight.w800,
                                fontSize: 13,
                                color: _totalCnAllocated > 0.005 ? AppColors.violet : AppColors.accent,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),

                if (saleReturns.isNotEmpty) ...[
                  Container(
                    margin: const EdgeInsets.only(bottom: 10),
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                    decoration: BoxDecoration(
                      color: AppColors.violet.withValues(alpha: 0.06),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: AppColors.violet.withValues(alpha: 0.3)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            const Icon(Icons.assignment_return_outlined, size: 15, color: AppColors.violet),
                            const SizedBox(width: 6),
                            Text(
                              'Sale Returns (${saleReturns.length})',
                              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: AppColors.violet),
                            ),
                            const Spacer(),
                            Text(
                              '-${inr(saleReturns.fold<double>(0, (s, r) => s + r.total.abs()))}',
                              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w900, color: AppColors.violet),
                            ),
                          ],
                        ),
                        const SizedBox(height: 4),
                        for (final ret in saleReturns)
                          InkWell(
                            onTap: () => context.push('/order/${ret.id}'),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(vertical: 3),
                              child: Row(
                                children: [
                                  Text(fmtDateShort(ret.billedAt ?? ret.createdAt), style: const TextStyle(fontSize: 11.5, color: AppColors.textSecondary, fontWeight: FontWeight.w600)),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: Text(
                                      'Return ${ret.invoiceNo}${ret.cnMode == 'manual' && ret.cnAvailable > 0.01 ? ' · Open CN ${inr(ret.cnAvailable)}' : ''}',
                                      style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppColors.violet),
                                    ),
                                  ),
                                  Text('-${inr(ret.total.abs())}', style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.violet)),
                                  const Icon(Icons.chevron_right_rounded, size: 14, color: AppColors.violet),
                                ],
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ],
                // Bills (N) + X selected header
                Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.all(5),
                      decoration: BoxDecoration(color: AppColors.accentSoft, borderRadius: BorderRadius.circular(8)),
                      child: const Icon(Icons.description_outlined, size: 15, color: AppColors.accent),
                    ),
                    const SizedBox(width: 6),
                    Text('Bills (${unpaid.length})', style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w800)),
                    const Spacer(),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                      decoration: BoxDecoration(
                        color: selectedCount > 0 ? AppColors.primarySoft : const Color(0xFFFFF7ED),
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(color: (selectedCount > 0 ? AppColors.primaryDeep : AppColors.warning).withValues(alpha: 0.35)),
                      ),
                      child: Text(
                        '$selectedCount selected',
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w800,
                          color: selectedCount > 0 ? AppColors.primaryDeep : AppColors.warning,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),

                if (ordersAsync?.isLoading == true)
                  const ShimmerList(count: 4, height: 110)
                else if (unpaid.isEmpty)
                  EmptyState(
                    icon: Icons.verified_rounded,
                    title: 'No unpaid bills',
                    message: p.outstanding > 0.01
                        ? 'Balance ${inr(p.outstanding)} is on-account — enter amount in Total Adjust above to settle.'
                        : 'This party has no pending dues.',
                  )
                else
                  for (final u in unpaid) ...[
                    () {
                      final o = u.order;
                      final billDt = o.billedAt ?? o.createdAt;
                      final days = math.max(0, nowDay.difference(billDt).inDays);
                      final pickedAmt = _billAllocs[o.id] ?? 0;
                      final isPicked = pickedAmt > 0.005;
                      final remain = _r2(math.max(0, u.due - pickedAmt));
                      final ctrl = _ctrlForBill(o.id);

                      return Container(
                        margin: const EdgeInsets.only(bottom: 10),
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(
                            color: isPicked ? AppColors.primary : AppColors.line,
                            width: isPicked ? 1.5 : 1,
                          ),
                          boxShadow: [
                            BoxShadow(
                              color: Colors.black.withValues(alpha: 0.03),
                              blurRadius: 8,
                              offset: const Offset(0, 2),
                            ),
                          ],
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Icon(
                                  isPicked ? Icons.check_circle_rounded : Icons.add_rounded,
                                  size: 18,
                                  color: isPicked ? AppColors.primaryDeep : AppColors.textMuted,
                                ),
                                const SizedBox(width: 6),
                                Expanded(
                                  child: Text(
                                    'Bill No: ${o.invoiceNo}',
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5),
                                  ),
                                ),
                                const Icon(Icons.calendar_today_rounded, size: 13, color: AppColors.textMuted),
                                const SizedBox(width: 4),
                                Text(
                                  fmtDateShort(billDt),
                                  style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppColors.accent),
                                ),
                                const SizedBox(width: 8),
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                                  decoration: BoxDecoration(
                                    color: const Color(0xFFFFF3E0),
                                    borderRadius: BorderRadius.circular(6),
                                  ),
                                  child: Text(
                                    'Days $days',
                                    style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w800, color: AppColors.warning),
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 10),
                            Row(
                              children: [
                                _billMetricBox('Bill Amt', inr(o.roundedTotal), AppColors.text),
                                const SizedBox(width: 8),
                                _billMetricBox('Remain', inr(remain), remain > 0.01 ? AppColors.danger : AppColors.primaryDeep),
                                const SizedBox(width: 8),
                                _billMetricBox('Days', '$days', AppColors.accent, flex: 2),
                              ],
                            ),
                            if (o.remarks.trim().isNotEmpty) ...[
                              const SizedBox(height: 8),
                              Container(
                                width: double.infinity,
                                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
                                decoration: BoxDecoration(
                                  color: const Color(0xFFFFFBEB),
                                  borderRadius: BorderRadius.circular(8),
                                  border: Border.all(color: AppColors.warning.withValues(alpha: 0.35)),
                                ),
                                child: Row(
                                  children: [
                                    const Icon(Icons.info_outline_rounded, size: 13, color: AppColors.warning),
                                    const SizedBox(width: 6),
                                    Expanded(
                                      child: Text(
                                        o.remarks.trim().toUpperCase(),
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w700, color: AppColors.warning),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                            const SizedBox(height: 10),
                            Row(
                              children: [
                                Expanded(
                                  child: Container(
                                    decoration: BoxDecoration(
                                      color: AppColors.surfaceHigh,
                                      borderRadius: BorderRadius.circular(10),
                                      border: Border.all(color: AppColors.line),
                                    ),
                                    child: TextField(
                                      controller: ctrl,
                                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                                      style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800),
                                      decoration: const InputDecoration(
                                        prefixText: '₹ ',
                                        hintText: 'Received',
                                        border: InputBorder.none,
                                        enabledBorder: InputBorder.none,
                                        focusedBorder: InputBorder.none,
                                        isDense: true,
                                        contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 9),
                                        filled: false,
                                      ),
                                      onChanged: (v) => _onBillAmtChanged(o.id, v, u.due),
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 10),
                                InkWell(
                                  onTap: () => _toggleBill(o, u.due),
                                  borderRadius: BorderRadius.circular(10),
                                  child: Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
                                    decoration: BoxDecoration(
                                      color: isPicked ? AppColors.primaryDeep : const Color(0xFFFFF3E0),
                                      borderRadius: BorderRadius.circular(10),
                                      border: Border.all(color: isPicked ? AppColors.primaryDeep : AppColors.warning.withValues(alpha: 0.4)),
                                    ),
                                    child: Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Icon(
                                          isPicked ? Icons.check_rounded : Icons.person_outline_rounded,
                                          size: 15,
                                          color: isPicked ? Colors.white : AppColors.warning,
                                        ),
                                        const SizedBox(width: 5),
                                        Text(
                                          isPicked ? 'Selected' : 'Select',
                                          style: TextStyle(
                                            fontSize: 12.5,
                                            fontWeight: FontWeight.w800,
                                            color: isPicked ? Colors.white : AppColors.warning,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      );
                    }(),
                  ],
                () {
                  final partyPays = (ref.watch(mrPaymentsProvider).valueOrNull ?? const <Payment>[])
                      .where((pay) => pay.partyId == p.id)
                      .toList();
                  if (partyPays.isEmpty) return const SizedBox.shrink();
                  return Padding(
                    padding: const EdgeInsets.only(top: 14),
                    child: _OsHistorySection(
                      payments: partyPays.take(20).toList(),
                      showPartyName: false,
                    ),
                  );
                }(),
              ],
            ),
    );
  }

  Widget _OsHistorySection({required List<Payment> payments, required bool showPartyName}) {
    final approvedColor = const Color(0xFF15803D);
    final pendingColor = const Color(0xFFDC2626);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Text(
            'O/S SUBMISSION HISTORY (${payments.length})',
            style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted, letterSpacing: 0.4),
          ),
        ),
        for (final pay in payments)
          () {
            final pending = pay.isPending;
            final statusColor = pending ? pendingColor : approvedColor;
            return Padding(
              padding: const EdgeInsets.only(bottom: 7),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                decoration: BoxDecoration(
                  color: statusColor.withValues(alpha: 0.06),
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: statusColor.withValues(alpha: 0.4)),
                ),
                child: Row(
                  children: [
                    Icon(
                      pending ? Icons.schedule_rounded : Icons.check_circle_rounded,
                      size: 18,
                      color: statusColor,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          if (showPartyName)
                            Text(
                              pay.partyName,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13),
                            ),
                          Text(
                            '${fmtDateShort(pay.date)} · ${pay.mode}${pay.reference.isNotEmpty ? ' · ${pay.reference}' : ''}',
                            style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: AppColors.textSecondary),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        Text(
                          inr(pay.amount),
                          style: TextStyle(
                            fontWeight: FontWeight.w900,
                            fontSize: 13.5,
                            color: statusColor,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                        const SizedBox(height: 2),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                          decoration: BoxDecoration(
                            color: statusColor,
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: Text(
                            pending ? 'Pending' : 'Approved',
                            style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w800),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            );
          }(),
      ],
    );
  }

  Widget _billMetricBox(String label, String value, Color valueColor, {int flex = 3}) => Expanded(
        flex: flex,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          decoration: BoxDecoration(
            color: AppColors.surfaceHigh,
            borderRadius: BorderRadius.circular(8),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(label, style: const TextStyle(fontSize: 10, fontWeight: FontWeight.w600, color: AppColors.textMuted)),
              const SizedBox(height: 1),
              FittedBox(
                fit: BoxFit.scaleDown,
                alignment: Alignment.centerLeft,
                child: Text(
                  value,
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w800,
                    color: valueColor,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
            ],
          ),
        ),
      );
}

Future<bool> showRequestMrCollectionDialog(
  BuildContext context,
  WidgetRef ref,
  Party party, {
  double? amount,
  List<Map<String, dynamic>>? billAllocations,
}) async {
  final initAmt = (amount != null && amount > 0) ? amount : (party.outstanding > 0 ? party.outstanding : 0.0);
  final amtCtrl = TextEditingController(text: initAmt > 0 ? (initAmt == initAmt.roundToDouble() ? '${initAmt.toInt()}' : initAmt.toStringAsFixed(2)) : '');
  final noteCtrl = TextEditingController();
  String? pickedMrId;
  String? pickedMrName;
  bool sending = false;

  final ok = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setSt) => Consumer(
        builder: (ctx, modalRef, _) {
          final me = modalRef.watch(currentUserProvider).valueOrNull;
          final usersAsync = modalRef.watch(usersProvider);
          final users = usersAsync.valueOrNull ?? const <AppUser>[];
          final mrCandidates = users
              .where((u) => u.active && u.id != me?.id && u.role == UserRole.mr)
              .toList()
            ..sort((a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()));
          final candidates = mrCandidates.isNotEmpty
              ? mrCandidates
              : (users.where((u) => u.active && u.id != me?.id).toList()
                ..sort((a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase())));

          final selectedMr = (pickedMrId != null ? candidates.where((u) => u.id == pickedMrId).firstOrNull : null)
              ?? candidates.where((u) => u.id == party.mrId).firstOrNull
              ?? candidates.firstOrNull;
          if (selectedMr != null) {
            pickedMrId = selectedMr.id;
            pickedMrName = selectedMr.name;
          }

          return Padding(
            padding: EdgeInsets.fromLTRB(20, 4, 20, MediaQuery.viewInsetsOf(ctx).bottom + 20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Text('Send Payment Collection Request', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
                const SizedBox(height: 4),
                Text(
                  '${party.name} · Outstanding ${inr(party.outstanding)}',
                  style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: AppColors.textMuted),
                ),
                const SizedBox(height: 14),
                if (usersAsync.isLoading && users.isEmpty) ...[
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        LinearProgressIndicator(minHeight: 2),
                        SizedBox(height: 8),
                        Text('Loading salesmen…', style: TextStyle(fontSize: 12.5, color: AppColors.textMuted, fontWeight: FontWeight.w600)),
                      ],
                    ),
                  ),
                ] else if (usersAsync.hasError && users.isEmpty) ...[
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    child: Text(friendlyError(usersAsync.error!), style: const TextStyle(color: AppColors.danger, fontWeight: FontWeight.w600)),
                  ),
                ] else if (candidates.isEmpty) ...[
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 12),
                    child: Text('No other active salesmen found.', style: TextStyle(color: AppColors.danger, fontWeight: FontWeight.w600)),
                  ),
                ] else ...[
                  DropdownButtonFormField<String>(
                    initialValue: selectedMr?.id,
                    isExpanded: true,
                    decoration: const InputDecoration(
                      labelText: 'Request Salesman (MR) *',
                      prefixIcon: Icon(Icons.badge_outlined, size: 20),
                    ),
                    items: [
                      for (final u in candidates)
                        DropdownMenuItem(value: u.id, child: Text(u.name)),
                    ],
                    onChanged: (id) {
                      final u = candidates.where((x) => x.id == id).firstOrNull;
                      setSt(() {
                        pickedMrId = u?.id;
                        pickedMrName = u?.name;
                      });
                    },
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: amtCtrl,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(
                      labelText: 'Collection amount (₹) *',
                      prefixIcon: Icon(Icons.currency_rupee_rounded, size: 20),
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: noteCtrl,
                    textCapitalization: TextCapitalization.sentences,
                    decoration: const InputDecoration(
                      labelText: 'Note for MR / Admin (optional)',
                      hintText: 'e.g. Collect cheque on visit',
                      prefixIcon: Icon(Icons.notes_rounded, size: 20),
                    ),
                  ),
                  if (billAllocations != null && billAllocations.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    Text(
                      'Selected bills: ${billAllocations.map((b) => '${b['billNo']} (${inr((b['amount'] as num).toDouble())})').join(', ')}',
                      style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: AppColors.primaryDeep),
                    ),
                  ],
                  const SizedBox(height: 16),
                  GradientButton(
                    label: sending ? 'Sending…' : 'Send Request',
                    icon: Icons.send_rounded,
                    loading: sending,
                    onPressed: sending || selectedMr == null
                        ? null
                        : () async {
                            final amt = double.tryParse(amtCtrl.text.trim()) ?? 0;
                            if (amt <= 0) {
                              toast(ctx, 'Enter a valid amount greater than 0', error: true);
                              return;
                            }
                            setSt(() => sending = true);
                            try {
                              await modalRef.read(repoProvider).createPaymentCollectionRequest(
                                    partyId: party.id,
                                    toMrId: selectedMr.id,
                                    amount: amt,
                                    billAllocations: billAllocations,
                                    note: noteCtrl.text.trim(),
                                  );
                              if (ctx.mounted) Navigator.pop(ctx, true);
                            } catch (e) {
                              if (ctx.mounted) {
                                toast(ctx, friendlyError(e), error: true);
                                setSt(() => sending = false);
                              }
                            }
                          },
                  ),
                ],
              ],
            ),
          );
        },
      ),
    ),
  );
  amtCtrl.dispose();
  noteCtrl.dispose();
  if (ok == true && context.mounted && pickedMrName != null) {
    toast(context, 'Collection request sent to $pickedMrName');
  }
  return ok == true;
}
