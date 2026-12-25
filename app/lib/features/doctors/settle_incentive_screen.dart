import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';
import 'doctor_incentive_ledger.dart';

typedef MonthRewardSummary = ({
  String monthKey,
  String label,
  int bills,
  double earned,
  double paid,
  double pending,
});

/// Doctor-level Reward Settlement screen (completely separate from sales bills).
class SettleIncentiveScreen extends ConsumerStatefulWidget {
  const SettleIncentiveScreen({
    super.key,
    required this.doctor,
    this.pendingBills = const [],
    this.netPayable,
    this.totalEarned = 0,
    this.totalAdvanceCut = 0,
    this.remainingAdvance = 0,
    this.totalSettled = 0,
    this.monthRows = const [],
    this.initialMonth,
  });

  final Doctor doctor;
  final List<DoctorBillIncentive> pendingBills;
  final double? netPayable;
  final double totalEarned;
  final double totalAdvanceCut;
  final double remainingAdvance;
  final double totalSettled;
  final List<MonthRewardSummary> monthRows;
  final String? initialMonth;

  @override
  ConsumerState<SettleIncentiveScreen> createState() => _SettleIncentiveScreenState();
}

class _SettleIncentiveScreenState extends ConsumerState<SettleIncentiveScreen> {
  late final TextEditingController _amtCtrl;
  final _refCtrl = TextEditingController();
  final _noteCtrl = TextEditingController();
  String? _selectedMonth;
  String _mode = 'Cash';
  bool _busy = false;

  double _r2(double v) => (v * 100).roundToDouble() / 100;

  double get _totalDue => _r2(
        widget.netPayable ?? widget.pendingBills.fold<double>(0, (s, b) => s + b.netPayable),
      );

  String get _drTitle {
    final n = widget.doctor.name.trim();
    return RegExp(r'^dr\.?\s', caseSensitive: false).hasMatch(n) ? n : 'Dr. $n';
  }

  @override
  void initState() {
    super.initState();
    _selectedMonth = widget.initialMonth;
    double initialAmt = _totalDue > 0.01 ? _totalDue : 0.0;
    if (_selectedMonth != null) {
      final hit = widget.monthRows.where((m) => m.monthKey == _selectedMonth).firstOrNull;
      if (hit != null && hit.pending > 0.01) initialAmt = hit.pending;
    }
    _amtCtrl = TextEditingController(text: initialAmt > 0 ? initialAmt.toStringAsFixed(2) : '');
  }

  @override
  void dispose() {
    _amtCtrl.dispose();
    _refCtrl.dispose();
    _noteCtrl.dispose();
    super.dispose();
  }

  void _pickMonth(String? mk) {
    setState(() {
      _selectedMonth = mk;
      if (mk == null) {
        if (_totalDue > 0.01) _amtCtrl.text = _totalDue.toStringAsFixed(2);
      } else {
        final hit = widget.monthRows.where((m) => m.monthKey == mk).firstOrNull;
        if (hit != null && hit.pending > 0.01) {
          _amtCtrl.text = hit.pending.toStringAsFixed(2);
        }
      }
    });
  }

  Future<void> _submit() async {
    final v = _r2(double.tryParse(_amtCtrl.text.trim()) ?? 0);
    if (v <= 0) {
      toast(context, 'Enter a valid settlement amount', error: true);
      return;
    }

    setState(() => _busy = true);
    try {
      await ref.read(repoProvider).recordDoctorSettlement(
            doctorId: widget.doctor.id,
            type: 'settlement',
            amount: v,
            mode: _mode,
            settledMonth: _selectedMonth,
            reference: _refCtrl.text.trim(),
            note: _noteCtrl.text.trim(),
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
    final entered = _r2((double.tryParse(_amtCtrl.text.trim()) ?? 0).clamp(0, double.infinity));
    final totalDue = _totalDue;
    final remainingDue = _r2(totalDue - entered);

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
            Text('Settle Reward · $_drTitle', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
            const Text(
              'Doctor reward ledger · Separate from sales bills',
              style: TextStyle(fontSize: 11.5, color: AppColors.textMuted, fontWeight: FontWeight.w500),
            ),
          ],
        ),
        bottom: const PreferredSize(preferredSize: Size.fromHeight(1), child: Divider(height: 1, color: AppColors.line)),
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          GlassCard(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Doctor Reward Summary', style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800, color: AppColors.text)),
                const SizedBox(height: 10),
                Row(
                  children: [
                    _kpi('Total Earned', inr(widget.totalEarned), AppColors.primaryDeep),
                    _kpi('Adv Cut', inr(widget.totalAdvanceCut), AppColors.violet),
                    _kpi('Settled', inr(widget.totalSettled), AppColors.primaryDeep),
                    _kpi('Net Pending', inr(totalDue), totalDue > 0.01 ? AppColors.danger : (totalDue < -0.01 ? AppColors.violet : AppColors.primaryDeep)),
                  ],
                ),
                if (totalDue < -0.01) ...[
                  const SizedBox(height: 10),
                  Pill('Credit ${inr(totalDue.abs())} (${inr(totalDue)}) · Auto-settles on future bills', color: AppColors.violet, icon: Icons.auto_fix_high_rounded),
                ] else if (widget.remainingAdvance > 0.01) ...[
                  const SizedBox(height: 10),
                  Pill('Active Advance Balance: ${inr(widget.remainingAdvance)}', color: AppColors.violet, icon: Icons.auto_fix_high_rounded),
                ],
              ],
            ),
          ),
          if (widget.monthRows.isNotEmpty) ...[
            const SizedBox(height: 10),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                children: [
                  ChoiceChip(
                    label: const Text('Auto FIFO (All)'),
                    selected: _selectedMonth == null,
                    onSelected: (_) => _pickMonth(null),
                  ),
                  const SizedBox(width: 6),
                  ...widget.monthRows.expand((m) => [
                        ChoiceChip(
                          label: Text(m.pending > 0.01 ? '${m.label} (${inr(m.pending)})' : '${m.label} (Settled)'),
                          selected: _selectedMonth == m.monthKey,
                          onSelected: (_) => _pickMonth(m.monthKey),
                        ),
                        const SizedBox(width: 6),
                      ]),
                ],
              ),
            ),
          ],
          const SizedBox(height: 12),
          GlassCard(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    Expanded(
                      flex: 3,
                      child: TextFormField(
                        controller: _amtCtrl,
                        keyboardType: const TextInputType.numberWithOptions(decimal: true),
                        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
                        decoration: const InputDecoration(
                          labelText: 'Settlement amount',
                          hintText: '0.00',
                          prefixIcon: Icon(Icons.currency_rupee_rounded, size: 18),
                          isDense: true,
                        ),
                        onChanged: (_) => setState(() {}),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      flex: 2,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                        decoration: BoxDecoration(
                          color: remainingDue > 0.01
                              ? const Color(0xFFFFF7ED)
                              : remainingDue < -0.01
                                  ? const Color(0xFFF5F3FF)
                                  : AppColors.primarySoft.withValues(alpha: 0.7),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                            color: (remainingDue > 0.01
                                    ? AppColors.warning
                                    : remainingDue < -0.01
                                        ? AppColors.violet
                                        : AppColors.primary)
                                .withValues(alpha: 0.35),
                          ),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              remainingDue < -0.01 ? 'Net Pending' : 'Remaining',
                              style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w700, color: remainingDue < -0.01 ? AppColors.violet : AppColors.textMuted),
                            ),
                            FittedBox(
                              fit: BoxFit.scaleDown,
                              alignment: Alignment.centerLeft,
                              child: Text(
                                inr(remainingDue),
                                style: TextStyle(
                                  fontSize: 14.5,
                                  fontWeight: FontWeight.w800,
                                  color: remainingDue > 0.01
                                      ? AppColors.danger
                                      : remainingDue < -0.01
                                          ? AppColors.violet
                                          : AppColors.primaryDeep,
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
                const SizedBox(height: 12),
                SegmentedButton<String>(
                  segments: const [
                    ButtonSegment(value: 'Cash', label: Text('Cash')),
                    ButtonSegment(value: 'UPI', label: Text('UPI')),
                    ButtonSegment(value: 'Bank', label: Text('Bank')),
                  ],
                  selected: {_mode},
                  onSelectionChanged: (s) => setState(() => _mode = s.first),
                ),
                const SizedBox(height: 10),
                TextFormField(
                  controller: _refCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Reference / UTR (optional)',
                    prefixIcon: Icon(Icons.tag_rounded, size: 17),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                TextFormField(
                  controller: _noteCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Note (optional)',
                    prefixIcon: Icon(Icons.notes_rounded, size: 17),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 14),
                GradientButton(
                  label: 'Record Settlement',
                  icon: Icons.check_rounded,
                  loading: _busy,
                  onPressed: _submit,
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _kpi(String label, String val, Color color) => Expanded(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(label, style: const TextStyle(fontSize: 10.5, color: AppColors.textMuted, fontWeight: FontWeight.w600)),
            const SizedBox(height: 2),
            FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerLeft,
              child: Text(val, style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800, color: color, fontFeatures: const [FontFeature.tabularFigures()])),
            ),
          ],
        ),
      );
}
