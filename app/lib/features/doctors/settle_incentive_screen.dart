import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';
import 'doctor_incentive_ledger.dart';

class SettleIncentiveScreen extends ConsumerStatefulWidget {
  const SettleIncentiveScreen({
    super.key,
    required this.doctor,
    required this.pendingBills,
    this.initialBillId,
  });

  final Doctor doctor;
  final List<DoctorBillIncentive> pendingBills;
  final String? initialBillId;

  @override
  ConsumerState<SettleIncentiveScreen> createState() => _SettleIncentiveScreenState();
}

class _SettleIncentiveScreenState extends ConsumerState<SettleIncentiveScreen> {
  late final List<DoctorBillIncentive> _orderedBills;
  late final List<({String key, String label, int count})> _monthOptions;
  String? _selectedMonth;
  late final Set<String> _selected;
  late final TextEditingController _amtCtrl;
  final _refCtrl = TextEditingController();
  final _noteCtrl = TextEditingController();
  String _mode = 'Cash';
  bool _busy = false;

  final Map<String, double> _allocPreview = {};
  double _adjustedTotal = 0;
  double _excessLeft = 0;

  double _r2(double v) => (v * 100).roundToDouble() / 100;

  List<DoctorBillIncentive> get _visibleBills => _selectedMonth == null
      ? _orderedBills
      : _orderedBills.where((b) => monthKey(b.date) == _selectedMonth).toList();

  String get _drTitle {
    final n = widget.doctor.name.trim();
    return RegExp(r'^dr\.?\s', caseSensitive: false).hasMatch(n) ? n : 'Dr. $n';
  }

  @override
  void initState() {
    super.initState();
    _orderedBills = [...widget.pendingBills]..sort((a, b) {
        final cmp = a.date.compareTo(b.date);
        return cmp != 0 ? cmp : a.order.orderNo.compareTo(b.order.orderNo);
      });
    final monthCounts = <String, int>{};
    for (final b in _orderedBills) {
      final k = monthKey(b.date);
      monthCounts[k] = (monthCounts[k] ?? 0) + 1;
    }
    _monthOptions = monthCounts.entries.map((e) {
      final parts = e.key.split('-');
      final dt = DateTime(int.parse(parts[0]), int.parse(parts[1]), 1);
      return (key: e.key, label: DateFormat('MMM-yy').format(dt), count: e.value);
    }).toList();
    _selected = {
      if (widget.initialBillId != null) widget.initialBillId! else for (final b in _orderedBills) b.order.id,
    };
    final initialAmt = _selectedSum();
    _amtCtrl = TextEditingController(text: initialAmt.toStringAsFixed(2));
    _recomputeFromAmount(initialAmt, autoSelect: widget.initialBillId == null);
  }

  @override
  void dispose() {
    _amtCtrl.dispose();
    _refCtrl.dispose();
    _noteCtrl.dispose();
    super.dispose();
  }

  double _selectedSum() => _visibleBills
      .where((b) => _selected.contains(b.order.id))
      .fold<double>(0, (s, b) => s + b.netPayable);

  void _recomputeFromAmount(double entered, {required bool autoSelect}) {
    final bills = _visibleBills;
    var rem = _r2(entered < 0 ? 0 : entered);
    _allocPreview.clear();
    _adjustedTotal = 0;
    if (autoSelect) {
      _selected.clear();
      for (final b in bills) {
        if (rem <= 0.005) break;
        final take = rem < b.netPayable ? rem : _r2(b.netPayable);
        if (take > 0.005) {
          _selected.add(b.order.id);
          _allocPreview[b.order.id] = take;
          _adjustedTotal = _r2(_adjustedTotal + take);
          rem = _r2(rem - take);
        }
      }
    } else {
      for (final b in bills) {
        if (!_selected.contains(b.order.id) || rem <= 0.005) continue;
        final take = rem < b.netPayable ? rem : _r2(b.netPayable);
        if (take > 0.005) {
          _allocPreview[b.order.id] = take;
          _adjustedTotal = _r2(_adjustedTotal + take);
          rem = _r2(rem - take);
        }
      }
    }
    _excessLeft = rem > 0.005 ? rem : 0;
  }

  void _selectMonth(String? month) {
    setState(() {
      _selectedMonth = month;
      final bills = _visibleBills;
      _selected
        ..clear()
        ..addAll(bills.map((b) => b.order.id));
      final sum = _selectedSum();
      _amtCtrl.text = sum.toStringAsFixed(2);
      _recomputeFromAmount(sum, autoSelect: true);
    });
  }

  void _toggleBill(DoctorBillIncentive b) {
    setState(() {
      if (_selected.contains(b.order.id)) {
        _selected.remove(b.order.id);
      } else {
        _selected.add(b.order.id);
      }
      final sum = _selectedSum();
      _amtCtrl.text = sum.toStringAsFixed(2);
      _recomputeFromAmount(sum, autoSelect: false);
    });
  }

  void _toggleAll() {
    final bills = _visibleBills;
    setState(() {
      final allOn = bills.isNotEmpty && bills.every((b) => _selected.contains(b.order.id));
      if (allOn) {
        for (final b in bills) {
          _selected.remove(b.order.id);
        }
      } else {
        for (final b in bills) {
          _selected.add(b.order.id);
        }
      }
      final sum = _selectedSum();
      _amtCtrl.text = sum.toStringAsFixed(2);
      _recomputeFromAmount(sum, autoSelect: false);
    });
  }

  Future<void> _submit() async {
    final v = double.tryParse(_amtCtrl.text.trim()) ?? 0;
    if (v <= 0) {
      toast(context, 'Enter a valid settlement amount', error: true);
      return;
    }
    final allocs = <Map<String, dynamic>>[];
    var rem = _r2(v);
    for (final b in _visibleBills) {
      if (!_selected.contains(b.order.id) || rem <= 0.005) continue;
      final take = rem < b.netPayable ? rem : _r2(b.netPayable);
      if (take > 0.005) {
        allocs.add({'orderId': b.order.id, 'billNo': b.order.invoiceNo, 'amount': take});
        rem = _r2(rem - take);
      }
    }

    setState(() => _busy = true);
    try {
      await ref.read(repoProvider).recordDoctorSettlement(
            doctorId: widget.doctor.id,
            type: 'settlement',
            amount: v,
            mode: _mode,
            reference: _refCtrl.text.trim(),
            note: _noteCtrl.text.trim(),
            billAllocations: allocs,
          );
      if (!mounted) return;
      Navigator.pop(context, v);
    } catch (e) {
      if (mounted) {
        setState(() => _busy = false);
        toast(context, friendlyError(e), error: true);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final visibleBills = _visibleBills;
    final selectedVisibleCount = visibleBills.where((b) => _selected.contains(b.order.id)).length;
    final allChecked = visibleBills.isNotEmpty && selectedVisibleCount == visibleBills.length;
    final totalDue = visibleBills.fold<double>(0, (s, b) => s + b.netPayable);
    final remainingDue = _r2((totalDue - _adjustedTotal).clamp(0, double.infinity));

    return Scaffold(
      backgroundColor: AppColors.bg,
      appBar: AppBar(
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        titleSpacing: 0,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Settle Incentive · $_drTitle', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
            Text(
              'Oldest to newest auto-select · Due ${inr(totalDue)} (${visibleBills.length} bills)',
              style: const TextStyle(fontSize: 11.5, color: AppColors.textMuted, fontWeight: FontWeight.w500),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: visibleBills.isEmpty ? null : _toggleAll,
            child: Text(allChecked ? 'Clear' : 'Select all', style: const TextStyle(fontWeight: FontWeight.w700)),
          ),
        ],
        bottom: const PreferredSize(preferredSize: Size.fromHeight(1), child: Divider(height: 1, color: AppColors.line)),
      ),
      body: Column(
        children: [
          // Top controls: Month filter + Settlement amount
          Container(
            color: Colors.white,
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (_monthOptions.isNotEmpty) ...[
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: [
                        ChoiceChip(
                          label: Text('All (${_orderedBills.length})'),
                          selected: _selectedMonth == null,
                          onSelected: (_) => _selectMonth(null),
                        ),
                        const SizedBox(width: 6),
                        ..._monthOptions.expand((m) => [
                              ChoiceChip(
                                label: Text('${m.label} (${m.count})'),
                                selected: _selectedMonth == m.key,
                                onSelected: (_) => _selectMonth(m.key),
                              ),
                              const SizedBox(width: 6),
                            ]),
                      ],
                    ),
                  ),
                  const SizedBox(height: 8),
                ],
                Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    Expanded(
                      flex: 3,
                      child: TextFormField(
                        controller: _amtCtrl,
                        keyboardType: const TextInputType.numberWithOptions(decimal: true),
                        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
                        decoration: const InputDecoration(
                          labelText: 'Settlement amount',
                          prefixIcon: Icon(Icons.currency_rupee_rounded, size: 18),
                          isDense: true,
                          contentPadding: EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                        ),
                        onChanged: (v) => setState(() {
                          final parsed = double.tryParse(v.trim()) ?? 0;
                          _recomputeFromAmount(parsed, autoSelect: true);
                        }),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      flex: 2,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                        decoration: BoxDecoration(
                          color: remainingDue > 0.01 ? const Color(0xFFFFF7ED) : AppColors.primarySoft.withValues(alpha: 0.7),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                            color: (remainingDue > 0.01 ? AppColors.warning : AppColors.primary).withValues(alpha: 0.35),
                          ),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              'Remaining',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 10.5,
                                fontWeight: FontWeight.w700,
                                color: remainingDue > 0.01 ? AppColors.warning : AppColors.primaryDeep,
                              ),
                            ),
                            FittedBox(
                              fit: BoxFit.scaleDown,
                              alignment: Alignment.centerLeft,
                              child: Text(
                                inr(remainingDue),
                                maxLines: 1,
                                style: TextStyle(
                                  fontSize: 14.5,
                                  fontWeight: FontWeight.w800,
                                  color: remainingDue > 0.01 ? AppColors.danger : AppColors.primaryDeep,
                                  fontFeatures: const [FontFeature.tabularFigures()],
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
                if (_adjustedTotal > 0 || _excessLeft > 0.01) ...[
                  const SizedBox(height: 7),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                    decoration: BoxDecoration(
                      color: _excessLeft > 0.01 ? const Color(0xFFF5F3FF) : AppColors.primarySoft.withValues(alpha: 0.6),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: (_excessLeft > 0.01 ? AppColors.violet : AppColors.primary).withValues(alpha: 0.3)),
                    ),
                    child: Text(
                      [
                        'Adjusted on $selectedVisibleCount bill${selectedVisibleCount == 1 ? '' : 's'}: ${inr(_adjustedTotal)}',
                        if (_excessLeft > 0.01) 'Excess ${inr(_excessLeft)} → Advance/Credit (cuts from future bills)',
                      ].join(' · '),
                      style: TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w700,
                        color: _excessLeft > 0.01 ? AppColors.violet : AppColors.primaryDeep,
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
          const Divider(height: 1, color: AppColors.line),

          // Table header
          Container(
            margin: const EdgeInsets.fromLTRB(14, 10, 14, 0),
            decoration: const BoxDecoration(
              color: AppColors.primarySoft,
              borderRadius: BorderRadius.vertical(top: Radius.circular(12)),
              border: Border(
                top: BorderSide(color: AppColors.line),
                left: BorderSide(color: AppColors.line),
                right: BorderSide(color: AppColors.line),
                bottom: BorderSide(color: AppColors.line),
              ),
            ),
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
            child: const Row(
              children: [
                SizedBox(width: 34),
                Expanded(flex: 22, child: Text('Bill · Date', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep))),
                Expanded(flex: 15, child: Text('Earned', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep))),
                Expanded(flex: 18, child: Text('Adjusted', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep))),
                Expanded(flex: 14, child: Text('Balance', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep))),
              ],
            ),
          ),

          // Scrollable single-line bill list
          Expanded(
            child: Container(
              margin: const EdgeInsets.fromLTRB(14, 0, 14, 8),
              decoration: const BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.vertical(bottom: Radius.circular(12)),
                border: Border(
                  left: BorderSide(color: AppColors.line),
                  right: BorderSide(color: AppColors.line),
                  bottom: BorderSide(color: AppColors.line),
                ),
              ),
              child: ListView.separated(
                itemCount: visibleBills.length,
                separatorBuilder: (_, _) => const Divider(height: 1, color: AppColors.line),
                itemBuilder: (_, idx) {
                  final b = visibleBills[idx];
                  final on = _selected.contains(b.order.id);
                  final alloc = _allocPreview[b.order.id] ?? 0;
                  final remDue = _r2((b.netPayable - alloc).clamp(0, double.infinity));

                  return InkWell(
                    onTap: () => _toggleBill(b),
                    child: Container(
                      color: on ? AppColors.primarySoft.withValues(alpha: 0.25) : (idx.isEven ? Colors.white : const Color(0xFFF8FAFC)),
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 7),
                      child: Row(
                        children: [
                          SizedBox(
                            width: 34,
                            height: 24,
                            child: Checkbox(
                              visualDensity: VisualDensity.compact,
                              materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                              value: on,
                              onChanged: (_) => _toggleBill(b),
                            ),
                          ),
                          Expanded(
                            flex: 22,
                            child: Row(
                              children: [
                                Flexible(
                                  child: Text(
                                    '${b.order.invoiceNo} · ${fmtDateShort(b.date)}',
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppColors.text),
                                  ),
                                ),
                                if (b.isPrevFy) ...[
                                  const SizedBox(width: 4),
                                  Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
                                    decoration: BoxDecoration(
                                      color: AppColors.warning.withValues(alpha: 0.14),
                                      borderRadius: BorderRadius.circular(4),
                                    ),
                                    child: const Text('Prev FY', style: TextStyle(fontSize: 9, fontWeight: FontWeight.w800, color: AppColors.warning)),
                                  ),
                                ],
                              ],
                            ),
                          ),
                          Expanded(
                            flex: 15,
                            child: Text(
                              inr(b.earned),
                              textAlign: TextAlign.right,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: AppColors.textSecondary, fontFeatures: [FontFeature.tabularFigures()]),
                            ),
                          ),
                          Expanded(
                            flex: 18,
                            child: alloc > 0.005
                                ? Text(
                                    '${inr(alloc)}${remDue > 0.01 ? ' · Rem ${inr(remDue)}' : ' · Full'}',
                                    textAlign: TextAlign.right,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      fontSize: 11,
                                      fontWeight: FontWeight.w800,
                                      color: remDue > 0.01 ? AppColors.warning : AppColors.primaryDeep,
                                      fontFeatures: const [FontFeature.tabularFigures()],
                                    ),
                                  )
                                : const Text('—', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted)),
                          ),
                          Expanded(
                            flex: 14,
                            child: Text(
                              inr(b.netPayable),
                              textAlign: TextAlign.right,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: AppColors.danger, fontFeatures: [FontFeature.tabularFigures()]),
                            ),
                          ),
                        ],
                      ),
                    ),
                  );
                },
              ),
            ),
          ),

          // Docked compact settlement mode & submit bar
          Container(
            decoration: BoxDecoration(
              color: Colors.white,
              border: const Border(top: BorderSide(color: AppColors.line)),
              boxShadow: [BoxShadow(color: const Color(0xFF0F172A).withValues(alpha: 0.05), blurRadius: 12, offset: const Offset(0, -3))],
            ),
            child: SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(14, 10, 14, 12),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    SegmentedButton<String>(
                      segments: const [
                        ButtonSegment(value: 'Cash', label: Text('Cash')),
                        ButtonSegment(value: 'UPI', label: Text('UPI')),
                        ButtonSegment(value: 'Bank', label: Text('Bank')),
                      ],
                      selected: {_mode},
                      onSelectionChanged: (s) => setState(() => _mode = s.first),
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                          child: TextFormField(
                            controller: _refCtrl,
                            decoration: const InputDecoration(
                              labelText: 'Reference (optional)',
                              prefixIcon: Icon(Icons.tag_rounded, size: 17),
                              isDense: true,
                              contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 9),
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: TextFormField(
                            controller: _noteCtrl,
                            decoration: const InputDecoration(
                              labelText: 'Note (optional)',
                              prefixIcon: Icon(Icons.notes_rounded, size: 17),
                              isDense: true,
                              contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 9),
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    GradientButton(
                      label: 'Record Settlement',
                      icon: Icons.check_rounded,
                      loading: _busy,
                      onPressed: _submit,
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
