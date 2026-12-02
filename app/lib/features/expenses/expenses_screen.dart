import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/business_widgets.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

/// Office expense book: + receipts / − payments by category, month-wise.
class ExpensesScreen extends ConsumerStatefulWidget {
  const ExpensesScreen({super.key});
  @override
  ConsumerState<ExpensesScreen> createState() => _ExpensesScreenState();
}

class _ExpensesScreenState extends ConsumerState<ExpensesScreen> {
  DateTime _month = DateTime(DateTime.now().year, DateTime.now().month);
  String? _type; // null = all, 'in', 'out'

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).value;
    final entries = ref.watch(expensesProvider(monthKey(_month)));
    final all = entries.value ?? const <Expense>[];
    final inSum = all.where((e) => e.isIn).fold<double>(0, (s, e) => s + e.amount);
    final outSum = all.where((e) => !e.isIn).fold<double>(0, (s, e) => s + e.amount);

    // Category breakdown (net per category; payments negative)
    final byCat = <String, ({double inAmt, double outAmt})>{};
    for (final e in all) {
      final k = e.categoryName.isEmpty ? 'Other' : e.categoryName;
      final c = byCat[k] ?? (inAmt: 0.0, outAmt: 0.0);
      byCat[k] = e.isIn ? (inAmt: c.inAmt + e.amount, outAmt: c.outAmt) : (inAmt: c.inAmt, outAmt: c.outAmt + e.amount);
    }
    final cats = byCat.entries.toList()..sort((a, b) => (b.value.inAmt + b.value.outAmt).compareTo(a.value.inAmt + a.value.outAmt));
    final maxCat = cats.isEmpty ? 1.0 : cats.map((e) => e.value.inAmt + e.value.outAmt).reduce((a, b) => a > b ? a : b);

    return PremiumPage(
      title: 'Office Expense',
      subtitle: me?.canSeeAll == true ? 'Receipts (+) and payments (−)' : 'Your receipts (+) and payments (−)',
      fab: FloatingActionButton.extended(onPressed: () => _newEntry(context), icon: const Icon(Icons.add_rounded), label: const Text('New entry')),
      slivers: [
        SliverToBoxAdapter(child: MonthBar(month: _month, onChanged: (m) => setState(() => _month = m))),
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 0),
            child: Row(children: [
              Expanded(child: _sumCard('Receipts', inSum, Icons.south_west_rounded, AppColors.primaryGradient, AppColors.primaryDeep, 'in')),
              const SizedBox(width: 10),
              Expanded(child: _sumCard('Payments', outSum, Icons.north_east_rounded, AppColors.roseGradient, AppColors.danger, 'out')),
            ]),
          ),
        ),
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
            child: GlassCard(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
              child: Row(children: [
                const IconBubble(icon: Icons.account_balance_wallet_rounded, gradient: AppColors.violetGradient, size: 38),
                const SizedBox(width: 12),
                const Expanded(child: Text('Net (receipts − payments)', style: TextStyle(fontWeight: FontWeight.w700))),
                TweenAnimationBuilder<double>(
                  tween: Tween(begin: 0, end: inSum - outSum),
                  duration: const Duration(milliseconds: 1000),
                  curve: Curves.easeOutExpo,
                  builder: (_, v, _) => Text('${v < 0 ? '−' : '+'} ${inr(v.abs())}', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 17, color: v < 0 ? AppColors.danger : AppColors.primaryDeep)),
                ),
              ]),
            ).animate().fadeIn(delay: 120.ms).slideY(begin: 0.1),
          ),
        ),
        if (cats.isNotEmpty) ...[
          const SliverToBoxAdapter(child: SectionHeader('By category')),
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: GlassCard(
                child: Column(children: [
                  for (final (i, c) in cats.indexed)
                    Padding(
                      padding: EdgeInsets.only(bottom: i == cats.length - 1 ? 0 : 12),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Row(children: [
                          Expanded(child: Text(c.key, style: const TextStyle(fontWeight: FontWeight.w600))),
                          if (c.value.inAmt > 0) Text('+${inrCompact(c.value.inAmt)}  ', style: const TextStyle(color: AppColors.primaryDeep, fontWeight: FontWeight.w700, fontSize: 12.5)),
                          if (c.value.outAmt > 0) Text('−${inrCompact(c.value.outAmt)}', style: const TextStyle(color: AppColors.danger, fontWeight: FontWeight.w700, fontSize: 12.5)),
                        ]),
                        const SizedBox(height: 6),
                        AnimatedBar(
                          value: (c.value.inAmt + c.value.outAmt) / maxCat,
                          height: 7,
                          gradient: c.value.outAmt >= c.value.inAmt ? AppColors.roseGradient : AppColors.primaryGradient,
                        ),
                      ]),
                    ),
                ]),
              ).animate().fadeIn(delay: 180.ms),
            ),
          ),
        ],
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 18, 16, 8),
            child: Row(children: [
              Text('Entries', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
              const Spacer(),
              for (final t in const [(null, 'All'), ('in', '+ In'), ('out', '− Out')])
                Padding(padding: const EdgeInsets.only(left: 6), child: ChoiceChip(label: Text(t.$2), selected: _type == t.$1, onSelected: (_) => setState(() => _type = t.$1))),
            ]),
          ),
        ),
        AsyncSliver(
          value: entries,
          builder: (list) {
            final shown = list.where((e) => _type == null || e.type == _type).toList();
            if (shown.isEmpty) {
              return SliverToBoxAdapter(child: EmptyState(icon: Icons.receipt_long_outlined, title: 'No entries for ${fmtMonth(_month)}', message: 'Tap “New entry” to record a receipt or payment.'));
            }
            return SliverList.builder(
              itemCount: shown.length,
              itemBuilder: (_, i) => Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                child: _EntryTile(entry: shown[i], canDelete: me?.isAdmin == true, onDelete: () => _delete(shown[i])).stagger(i),
              ),
            );
          },
        ),
      ],
    );
  }

  Widget _sumCard(String label, double v, IconData icon, Gradient g, Color c, String type) => GlassCard(
        onTap: () => setState(() => _type = _type == type ? null : type),
        borderColor: _type == type ? c.withValues(alpha: 0.5) : null,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          IconBubble(icon: icon, gradient: g, size: 36),
          const SizedBox(height: 12),
          AnimatedCounter(value: v, currency: true, style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: c, letterSpacing: -0.4)),
          Text(label, style: const TextStyle(color: AppColors.textMuted, fontSize: 12.5)),
        ]),
      ).animate().fadeIn(duration: 400.ms).scale(begin: const Offset(0.95, 0.95));

  Future<void> _delete(Expense e) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete entry?'),
        content: Text('${e.isIn ? '+' : '−'} ${inr(e.amount)} · ${e.categoryName} · ${fmtDate(e.date)}'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Keep')),
          TextButton(style: TextButton.styleFrom(foregroundColor: AppColors.danger), onPressed: () => Navigator.pop(ctx, true), child: const Text('Delete')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await ref.read(repoProvider).deleteExpense(e.id);
      if (mounted) toast(context, 'Entry deleted');
    } catch (err) {
      if (mounted) toast(context, friendlyError(err), error: true);
    }
  }

  Future<void> _newEntry(BuildContext context) async {
    final saved = await showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (_) => _EntrySheet(initialDate: _defaultDate()));
    if (saved == true && context.mounted) toast(context, 'Entry saved');
  }

  /// Today when viewing the current month, else the 1st of the viewed month.
  DateTime _defaultDate() {
    final now = DateTime.now();
    return _month.year == now.year && _month.month == now.month ? now : _month;
  }
}

class _EntryTile extends StatelessWidget {
  const _EntryTile({required this.entry, required this.canDelete, required this.onDelete});
  final Expense entry;
  final bool canDelete;
  final VoidCallback onDelete;
  @override
  Widget build(BuildContext context) {
    final e = entry;
    final c = e.isIn ? AppColors.primaryDeep : AppColors.danger;
    final sub = [fmtDate(e.date), e.mode, if (e.paidTo.isNotEmpty) e.paidTo, if (e.createdByName.isNotEmpty) 'by ${e.createdByName}'].where((s) => s.isNotEmpty).join(' · ');
    final card = GlassCard(
      padding: const EdgeInsets.all(14),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Container(
          width: 42,
          height: 42,
          alignment: Alignment.center,
          decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), color: c.withValues(alpha: 0.12)),
          child: Icon(e.isIn ? Icons.add_rounded : Icons.remove_rounded, color: c),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(e.categoryName.isEmpty ? 'Other' : e.categoryName, style: const TextStyle(fontWeight: FontWeight.w700)),
            Text(sub, style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
            if (e.note.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 2), child: Text(e.note, style: const TextStyle(fontSize: 12.5))),
          ]),
        ),
        Text('${e.isIn ? '+' : '−'} ${inr(e.amount)}', style: TextStyle(fontWeight: FontWeight.w800, color: c)),
      ]),
    );
    return canDelete ? Pressable(onTap: () {}, onLongPress: onDelete, child: card) : card;
  }
}

class _EntrySheet extends ConsumerStatefulWidget {
  const _EntrySheet({required this.initialDate});
  final DateTime initialDate;
  @override
  ConsumerState<_EntrySheet> createState() => _EntrySheetState();
}

class _EntrySheetState extends ConsumerState<_EntrySheet> {
  final _form = GlobalKey<FormState>();
  final _amount = TextEditingController();
  final _paidTo = TextEditingController();
  final _note = TextEditingController();
  String _type = 'out';
  ExpenseCategory? _cat;
  late DateTime _date = widget.initialDate;
  String _mode = 'Cash';
  bool _busy = false;

  Future<void> _addCategory() async {
    final c = TextEditingController();
    final name = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('New category'),
        content: TextField(controller: c, autofocus: true, textCapitalization: TextCapitalization.sentences, decoration: const InputDecoration(labelText: 'Category name')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, c.text.trim()), child: const Text('Add')),
        ],
      ),
    );
    if (name == null || name.isEmpty) return;
    try {
      final cat = await ref.read(repoProvider).addExpenseCategory(name);
      setState(() => _cat = cat);
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    }
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    if (_cat == null) {
      toast(context, 'Pick a category', error: true);
      return;
    }
    final me = ref.read(currentUserProvider).value;
    final uid = ref.read(authStateProvider).value?.uid ?? me?.id ?? '';
    setState(() => _busy = true);
    try {
      await ref.read(repoProvider).addExpense(Expense(
            type: _type,
            amount: double.parse(_amount.text.trim()),
            categoryId: _cat!.id,
            categoryName: _cat!.name,
            date: DateTime(_date.year, _date.month, _date.day, 12),
            monthKey: monthKey(_date),
            mode: _mode,
            note: _note.text.trim(),
            paidTo: _paidTo.text.trim(),
            createdBy: uid,
            createdByName: me?.name ?? '',
          ));
      HapticFeedback.mediumImpact();
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final cats = ref.watch(expenseCategoriesProvider).value ?? const <ExpenseCategory>[];
    final isAdmin = ref.watch(currentUserProvider).value?.isAdmin == true;
    final isIn = _type == 'in';
    final c = isIn ? AppColors.primaryDeep : AppColors.danger;
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.viewInsetsOf(context).bottom + 20),
      child: Form(
        key: _form,
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('New entry', style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
            const SizedBox(height: 14),
            SizedBox(
              width: double.infinity,
              child: SegmentedButton<String>(
                segments: const [
                  ButtonSegment(value: 'in', label: Text('+ Receipt'), icon: Icon(Icons.south_west_rounded)),
                  ButtonSegment(value: 'out', label: Text('− Payment'), icon: Icon(Icons.north_east_rounded)),
                ],
                selected: {_type},
                onSelectionChanged: (s) => setState(() => _type = s.first),
              ),
            ),
            const SizedBox(height: 16),
            const Text('CATEGORY', style: TextStyle(color: AppColors.primary, fontWeight: FontWeight.w800, fontSize: 12, letterSpacing: 1.2)),
            const SizedBox(height: 8),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final cat in cats) ChoiceChip(label: Text(cat.name), selected: _cat?.id == cat.id, onSelected: (_) => setState(() => _cat = cat)),
              if (_cat != null && !cats.any((e) => e.id == _cat!.id)) ChoiceChip(label: Text(_cat!.name), selected: true, onSelected: (_) {}),
              if (isAdmin) ActionChip(avatar: const Icon(Icons.add_rounded, size: 16, color: AppColors.violet), label: const Text('Add category'), onPressed: _addCategory),
            ]),
            const SizedBox(height: 16),
            AnimatedContainer(
              duration: const Duration(milliseconds: 250),
              child: TextFormField(
                controller: _amount,
                autofocus: false,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
                style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: c),
                validator: (v) => (double.tryParse((v ?? '').trim()) ?? 0) > 0 ? null : 'Enter an amount',
                decoration: InputDecoration(labelText: 'Amount', prefixText: isIn ? '+ ₹ ' : '− ₹ ', prefixStyle: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: c)),
              ),
            ),
            const SizedBox(height: 14),
            PickerField(
              label: 'Date',
              icon: Icons.event_rounded,
              value: fmtDate(_date),
              onTap: () async {
                final d = await pickDate(context, initial: _date, first: DateTime(2020), last: DateTime.now().add(const Duration(days: 31)));
                if (d != null) setState(() => _date = d);
              },
            ),
            Padding(
              padding: const EdgeInsets.only(bottom: 14),
              child: SizedBox(
                width: double.infinity,
                child: SegmentedButton<String>(
                  showSelectedIcon: false,
                  segments: const [
                    ButtonSegment(value: 'Cash', label: Text('Cash')),
                    ButtonSegment(value: 'Bank', label: Text('Bank')),
                    ButtonSegment(value: 'UPI', label: Text('UPI')),
                    ButtonSegment(value: 'Cheque', label: Text('Cheque')),
                  ],
                  selected: {_mode},
                  onSelectionChanged: (s) => setState(() => _mode = s.first),
                ),
              ),
            ),
            AppField(label: isIn ? 'Received from' : 'Paid to', controller: _paidTo, icon: Icons.person_outline_rounded),
            AppField(label: 'Note', controller: _note, icon: Icons.notes_rounded, maxLines: 2, caps: TextCapitalization.sentences),
            GradientButton(
              label: isIn ? 'Save receipt' : 'Save payment',
              icon: Icons.check_rounded,
              loading: _busy,
              gradient: isIn ? AppColors.primaryGradient : AppColors.roseGradient,
              onPressed: _save,
            ),
          ]),
        ),
      ),
    );
  }
}
