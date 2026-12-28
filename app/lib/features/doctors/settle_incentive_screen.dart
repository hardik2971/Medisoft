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

/// Doctor-level Reward Settlement screen (matching Admin Dr Reward Settlement options; separate from sales bills).
class SettleIncentiveScreen extends ConsumerStatefulWidget {
  const SettleIncentiveScreen({
    super.key,
    required this.doctor,
    this.pendingBills = const [],
    this.netPayable,
    this.periodReward,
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
  final double? periodReward;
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
  DateTime _date = DateTime.now();
  String _mode = 'Cash';
  String? _accountBookId;
  bool _busy = false;
  bool _reverseBills = true;

  static const _modes = [
    ('Cash', 'Cash'),
    ('UPI', 'UPI'),
    ('NEFT', 'NEFT / RTGS'),
    ('Cheque', 'Cheque'),
  ];

  static const _monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  double _r2(double v) => (v * 100).roundToDouble() / 100;

  double get _totalDue => _r2(
        widget.netPayable ?? widget.pendingBills.fold<double>(0, (s, b) => s + b.netPayable),
      );

  String get _drTitle {
    final n = widget.doctor.name.trim();
    return RegExp(r'^dr\.?\s', caseSensitive: false).hasMatch(n) ? n : 'Dr. $n';
  }

  String _fmtMonthLabel(String mk) {
    final m = RegExp(r'^(\d{4})-(\d{2})$').firstMatch(mk);
    if (m == null) return mk;
    final y = int.tryParse(m.group(1)!) ?? 2026;
    final mo = int.tryParse(m.group(2)!) ?? 1;
    if (mo < 1 || mo > 12) return mk;
    return '${_monthNames[mo - 1]}-${(y % 100).toString().padLeft(2, '0')}';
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

  void _pickMonth(String? mk, {double? exactAmt}) {
    setState(() {
      _selectedMonth = mk;
      if (exactAmt != null && exactAmt > 0.01) {
        _amtCtrl.text = exactAmt.toStringAsFixed(2);
      } else if (mk == null) {
        if (_totalDue > 0.01) _amtCtrl.text = _totalDue.toStringAsFixed(2);
      } else {
        final hit = widget.monthRows.where((m) => m.monthKey == mk).firstOrNull;
        if (hit != null && hit.pending > 0.01) {
          _amtCtrl.text = hit.pending.toStringAsFixed(2);
        }
      }
    });
  }

  List<CashBankAccount> _accountsForMode(List<CashBankAccount> all, String mode) {
    final targetBook = mode == 'Cash' ? 'cash' : 'bank';
    return all.where((a) => a.book == targetBook).toList();
  }

  String? _resolvedBookId(List<CashBankAccount> all) {
    final matching = _accountsForMode(all, _mode);
    if (matching.isEmpty) return null;
    if (_accountBookId != null && matching.any((a) => a.id == _accountBookId)) {
      return _accountBookId;
    }
    return (matching.where((a) => a.isDefault).firstOrNull ?? matching.first).id;
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _date,
      firstDate: DateTime(2020),
      lastDate: DateTime(2035),
    );
    if (picked != null && mounted) {
      setState(() => _date = DateTime(picked.year, picked.month, picked.day, 12));
    }
  }

  Future<void> _submit(String? bookAccId) async {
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
            accountBookId: bookAccId,
            date: _date,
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

  Future<void> _deleteEntry(DoctorSettlement s) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Delete ${s.isAdvance ? 'advance' : 'payment'}?'),
        content: Text('Remove ${inr(s.amount)} recorded on ${fmtDate(s.date)}? This also updates the Cash/Bank Book.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() => _busy = true);
    try {
      await ref.read(repoProvider).deleteDoctorSettlement(s.id);
      if (mounted) toast(context, 'Settlement entry deleted');
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final activeFy = ref.watch(activeFyProvider);
    final allAccounts = ref.watch(cashBankAccountsProvider).valueOrNull ?? const <CashBankAccount>[];
    final settlementsAsync = ref.watch(doctorSettlementsProvider(widget.doctor.id));
    final allSettlements = settlementsAsync.valueOrNull ?? const <DoctorSettlement>[];
    final fySettlements = allSettlements
        .where((s) => (s.fyCode.isEmpty ? fyCodeForDate(s.date) : s.fyCode) == activeFy.code)
        .toList();

    final matchingBooks = _accountsForMode(allAccounts, _mode);
    final effectiveBookId = _resolvedBookId(allAccounts);

    final entered = _r2((double.tryParse(_amtCtrl.text.trim()) ?? 0).clamp(0, double.infinity));
    final totalDue = _totalDue;
    final periodReward = widget.periodReward;
    final remainingDue = _r2(totalDue - entered);
    final fyPaidDisplay = widget.totalSettled + widget.totalAdvanceCut;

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
            Text('Dr Reward Settlement · $_drTitle', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
            Text(
              '${activeFy.label} · Separate from sales bills · Synced with Cash/Bank Book',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 11.5, color: AppColors.textMuted, fontWeight: FontWeight.w500),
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
                Row(
                  children: [
                    if (periodReward != null) _kpi('Period Reward', inr(periodReward), AppColors.text),
                    _kpi('FY Earned', inr(widget.totalEarned), AppColors.primaryDeep),
                    _kpi('FY Paid', inr(fyPaidDisplay), AppColors.primaryDeep),
                    _kpi('Net Pending', inr(totalDue), totalDue > 0.01 ? AppColors.danger : (totalDue < -0.01 ? AppColors.violet : AppColors.primaryDeep)),
                  ],
                ),
                if (totalDue < -0.01) ...[
                  const SizedBox(height: 10),
                  Pill('Overpaid / Credit ${inr(totalDue.abs())} (${inr(totalDue)}) · Auto-settles on future bills', color: AppColors.violet, icon: Icons.auto_fix_high_rounded),
                ] else if (widget.remainingAdvance > 0.01) ...[
                  const SizedBox(height: 10),
                  Pill('Active Advance Balance: ${inr(widget.remainingAdvance)}', color: AppColors.violet, icon: Icons.auto_fix_high_rounded),
                ],
              ],
            ),
          ),
          const SizedBox(height: 12),
          GlassCard(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (totalDue > 0.01 || (periodReward != null && periodReward > 0.01 && (periodReward - totalDue).abs() > 0.01)) ...[
                  Wrap(
                    alignment: WrapAlignment.spaceBetween,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    spacing: 8,
                    runSpacing: 6,
                    children: [
                      const Text('ADD PAYMENT', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: AppColors.textMuted, letterSpacing: 0.6)),
                      Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: [
                          if (totalDue > 0.01)
                            OutlinedButton(
                              style: OutlinedButton.styleFrom(
                                visualDensity: VisualDensity.compact,
                                foregroundColor: AppColors.primaryDeep,
                                side: BorderSide(color: AppColors.primary.withValues(alpha: 0.45)),
                                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(9)),
                              ),
                              onPressed: () => setState(() => _amtCtrl.text = totalDue.toStringAsFixed(2)),
                              child: Text('Fill Pending ${inr(totalDue)}', style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700)),
                            ),
                          if (periodReward != null && periodReward > 0.01 && (periodReward - totalDue).abs() > 0.01)
                            OutlinedButton(
                              style: OutlinedButton.styleFrom(
                                visualDensity: VisualDensity.compact,
                                foregroundColor: AppColors.accent,
                                side: BorderSide(color: AppColors.accent.withValues(alpha: 0.45)),
                                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(9)),
                              ),
                              onPressed: () => setState(() => _amtCtrl.text = periodReward.toStringAsFixed(2)),
                              child: Text('Fill Period ${inr(periodReward)}', style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700)),
                            ),
                        ],
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                ],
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
                          labelText: 'Amount (₹)',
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
                              remainingDue < -0.01 ? 'Credit C/F' : 'Remaining',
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
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: DropdownButtonFormField<String?>(
                        initialValue: widget.monthRows.any((m) => m.monthKey == _selectedMonth) ? _selectedMonth : null,
                        isExpanded: true,
                        decoration: const InputDecoration(
                          labelText: 'For Month',
                          isDense: true,
                        ),
                        items: [
                          const DropdownMenuItem<String?>(value: null, child: Text('Auto FIFO (All)', overflow: TextOverflow.ellipsis)),
                          ...widget.monthRows.map(
                            (m) => DropdownMenuItem<String?>(
                              value: m.monthKey,
                              child: Text(
                                m.pending > 0.01 ? '${m.label} (${inr(m.pending)})' : '${m.label} (Settled)',
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ),
                        ],
                        onChanged: (v) => _pickMonth(v),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: InkWell(
                        onTap: _pickDate,
                        borderRadius: BorderRadius.circular(12),
                        child: InputDecorator(
                          decoration: const InputDecoration(
                            labelText: 'Date',
                            isDense: true,
                            suffixIcon: Icon(Icons.calendar_today_rounded, size: 16),
                          ),
                          child: Text(
                            fmtDate(_date),
                            style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: DropdownButtonFormField<String>(
                        initialValue: _mode,
                        isExpanded: true,
                        decoration: const InputDecoration(
                          labelText: 'Mode',
                          isDense: true,
                        ),
                        items: [
                          for (final m in _modes) DropdownMenuItem<String>(value: m.$1, child: Text(m.$2)),
                        ],
                        onChanged: (v) {
                          if (v == null) return;
                          setState(() {
                            _mode = v;
                            _accountBookId = null;
                          });
                        },
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: DropdownButtonFormField<String?>(
                        initialValue: effectiveBookId,
                        isExpanded: true,
                        decoration: const InputDecoration(
                          labelText: 'Cash / Bank Account',
                          isDense: true,
                        ),
                        items: matchingBooks.isEmpty
                            ? [
                                DropdownMenuItem<String?>(
                                  value: null,
                                  child: Text('Default ${_mode == 'Cash' ? 'Cash' : 'Bank'} Book', overflow: TextOverflow.ellipsis),
                                ),
                              ]
                            : [
                                for (final a in matchingBooks)
                                  DropdownMenuItem<String?>(
                                    value: a.id,
                                    child: Text(a.name, overflow: TextOverflow.ellipsis),
                                  ),
                              ],
                        onChanged: matchingBooks.isEmpty ? null : (v) => setState(() => _accountBookId = v),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                TextFormField(
                  controller: _refCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Reference / UTR (optional)',
                    hintText: 'UTR / Cheque / Receipt ref',
                    prefixIcon: Icon(Icons.tag_rounded, size: 17),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                TextFormField(
                  controller: _noteCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Note (optional)',
                    hintText: 'e.g. Dec month reward settled',
                    prefixIcon: Icon(Icons.notes_rounded, size: 17),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 14),
                GradientButton(
                  label: 'Record Payment',
                  icon: Icons.check_rounded,
                  loading: _busy,
                  onPressed: () => _submit(effectiveBookId),
                ),
              ],
            ),
          ),
          if (widget.monthRows.isNotEmpty) ...[
            const SizedBox(height: 14),
            GlassCard(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('MONTH-WISE REWARD (${widget.monthRows.length})', style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted, letterSpacing: 0.6)),
                  const SizedBox(height: 8),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                    decoration: BoxDecoration(color: AppColors.surfaceHigh, borderRadius: BorderRadius.circular(8)),
                    child: const Row(
                      children: [
                        Expanded(flex: 3, child: Text('Month', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted))),
                        Expanded(flex: 3, child: Text('Earned', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted))),
                        Expanded(flex: 2, child: Text('Paid', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted))),
                        Expanded(flex: 4, child: Text('Balance', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted))),
                      ],
                    ),
                  ),
                  for (final m in widget.monthRows)
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                      decoration: BoxDecoration(
                        color: _selectedMonth == m.monthKey ? AppColors.primarySoft.withValues(alpha: 0.55) : null,
                        border: const Border(bottom: BorderSide(color: AppColors.line, width: 0.6)),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            flex: 3,
                            child: Text(
                              '${m.label} (${m.bills})',
                              style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                            ),
                          ),
                          Expanded(
                            flex: 3,
                            child: Text(
                              inr(m.earned),
                              textAlign: TextAlign.right,
                              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppColors.primaryDeep, fontFeatures: [FontFeature.tabularFigures()]),
                            ),
                          ),
                          Expanded(
                            flex: 2,
                            child: Text(
                              m.paid > 0.01 ? inr(m.paid) : '—',
                              textAlign: TextAlign.right,
                              style: const TextStyle(fontSize: 12, color: AppColors.textMuted, fontFeatures: [FontFeature.tabularFigures()]),
                            ),
                          ),
                          Expanded(
                            flex: 4,
                            child: Row(
                              mainAxisAlignment: MainAxisAlignment.end,
                              children: [
                                Flexible(
                                  child: Text(
                                    m.pending > 0.01 ? inr(m.pending) : 'Settled',
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w800,
                                      color: m.pending > 0.01 ? AppColors.danger : AppColors.primaryDeep,
                                      fontFeatures: const [FontFeature.tabularFigures()],
                                    ),
                                  ),
                                ),
                                if (m.pending > 0.01) ...[
                                  const SizedBox(width: 6),
                                  InkWell(
                                    onTap: () => _pickMonth(m.monthKey, exactAmt: m.pending),
                                    borderRadius: BorderRadius.circular(8),
                                    child: Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                      decoration: BoxDecoration(
                                        color: _selectedMonth == m.monthKey ? AppColors.primaryDeep : AppColors.primarySoft,
                                        borderRadius: BorderRadius.circular(8),
                                      ),
                                      child: Text(
                                        'Settle',
                                        style: TextStyle(
                                          fontSize: 11,
                                          fontWeight: FontWeight.w800,
                                          color: _selectedMonth == m.monthKey ? Colors.white : AppColors.primaryDeep,
                                        ),
                                      ),
                                    ),
                                  ),
                                ],
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
            ),
          ],
          if (widget.pendingBills.isNotEmpty) ...[
            const SizedBox(height: 14),
            GlassCard(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          'BILLS IN INCENTIVE (${widget.pendingBills.length})',
                          style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted, letterSpacing: 0.6),
                        ),
                      ),
                      if (widget.pendingBills.length > 1)
                        TextButton.icon(
                          style: TextButton.styleFrom(
                            visualDensity: VisualDensity.compact,
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                            minimumSize: Size.zero,
                          ),
                          onPressed: () => setState(() => _reverseBills = !_reverseBills),
                          icon: const Icon(Icons.swap_vert_rounded, size: 15),
                          label: Text(
                            _reverseBills ? 'Oldest first' : 'Newest first',
                            style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700),
                          ),
                        ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                    decoration: BoxDecoration(color: AppColors.surfaceHigh, borderRadius: BorderRadius.circular(8)),
                    child: const Row(
                      children: [
                        Expanded(flex: 4, child: Text('Bill / Date', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted))),
                        Expanded(flex: 3, child: Text('Earned', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted))),
                        Expanded(flex: 3, child: Text('Balance', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted))),
                      ],
                    ),
                  ),
                  for (final b in (_reverseBills ? widget.pendingBills.reversed.toList() : widget.pendingBills))
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                      decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: AppColors.line, width: 0.6))),
                      child: Row(
                        children: [
                          Expanded(
                            flex: 4,
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  b.order.billNo.isNotEmpty ? b.order.billNo : '#${b.order.orderNo}',
                                  style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep),
                                ),
                                Text(
                                  '${fmtDateShort(b.date)} · ${b.order.partyName}',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(fontSize: 11, color: AppColors.textMuted),
                                ),
                              ],
                            ),
                          ),
                          Expanded(
                            flex: 3,
                            child: Text(
                              inr(b.earned),
                              textAlign: TextAlign.right,
                              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, fontFeatures: [FontFeature.tabularFigures()]),
                            ),
                          ),
                          Expanded(
                            flex: 3,
                            child: Text(
                              b.isSettled ? 'Settled' : inr(b.netPayable),
                              textAlign: TextAlign.right,
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w800,
                                color: b.isSettled ? AppColors.primaryDeep : AppColors.danger,
                                fontFeatures: const [FontFeature.tabularFigures()],
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 14),
          GlassCard(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'SETTLEMENT & ADVANCE HISTORY (${fySettlements.length})',
                  style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted, letterSpacing: 0.6),
                ),
                const SizedBox(height: 8),
                if (fySettlements.isEmpty)
                  Text(
                    'No settlements recorded in ${activeFy.label} yet.',
                    style: const TextStyle(fontSize: 12.5, color: AppColors.textMuted),
                  )
                else
                  for (final s in fySettlements)
                    Container(
                      padding: const EdgeInsets.symmetric(vertical: 8),
                      decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: AppColors.line, width: 0.6))),
                      child: Row(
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
                                    Pill(s.isAdvance ? 'Advance' : 'Settled', color: s.isAdvance ? AppColors.violet : AppColors.primaryDeep),
                                    if (s.settledMonth.isNotEmpty) Pill(_fmtMonthLabel(s.settledMonth), color: AppColors.accent),
                                    Text('${fmtDate(s.date)} · ${s.mode}', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                                  ],
                                ),
                                if (s.accountBookName.isNotEmpty || s.note.isNotEmpty || s.reference.isNotEmpty) ...[
                                  const SizedBox(height: 3),
                                  Text(
                                    [s.accountBookName, s.reference.isNotEmpty ? 'Ref ${s.reference}' : '', s.note].where((x) => x.isNotEmpty).join(' · '),
                                    style: const TextStyle(fontSize: 11.5, color: AppColors.textMuted),
                                  ),
                                ],
                              ],
                            ),
                          ),
                          const SizedBox(width: 8),
                          Text(
                            inr(s.amount),
                            style: TextStyle(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w800,
                              color: s.isAdvance ? AppColors.violet : AppColors.primaryDeep,
                              fontFeatures: const [FontFeature.tabularFigures()],
                            ),
                          ),
                          if (me?.isAdmin == true) ...[
                            const SizedBox(width: 4),
                            IconButton(
                              visualDensity: VisualDensity.compact,
                              tooltip: 'Delete entry',
                              icon: const Icon(Icons.delete_outline_rounded, size: 18, color: AppColors.danger),
                              onPressed: _busy ? null : () => _deleteEntry(s),
                            ),
                          ],
                        ],
                      ),
                    ),
              ],
            ),
          ),
          const SizedBox(height: 24),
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
