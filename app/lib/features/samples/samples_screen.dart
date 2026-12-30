import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

String _monthKeyOf(DateTime d) => '${d.year}-${d.month.toString().padLeft(2, '0')}';

class SamplesScreen extends ConsumerStatefulWidget {
  const SamplesScreen({super.key});

  @override
  ConsumerState<SamplesScreen> createState() => _SamplesScreenState();
}

class _SamplesScreenState extends ConsumerState<SamplesScreen> {
  String _period = 'thisMonth'; // 'today' | 'thisMonth' | 'lastMonth' | 'all' | 'custom'
  DateTime _from = DateTime(DateTime.now().year, DateTime.now().month, 1);
  DateTime _to = DateTime.now();
  String? _mrFilterId;
  String _search = '';

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(currentUserProvider).valueOrNull;
    final canSeeAll = user?.canSeeAll == true;
    final isAdmin = user?.isAdmin == true;
    final samplesAsync = ref.watch(sampleIssuesProvider);
    final all = samplesAsync.valueOrNull ?? const <SampleIssue>[];

    final now = DateTime.now();
    final todayStr = dayKey(now);
    final thisMonth = _monthKeyOf(now);
    final prevDate = DateTime(now.year, now.month - 1, 1);
    final lastMonth = _monthKeyOf(prevDate);
    final fromStart = DateTime(_from.year, _from.month, _from.day);
    final toEnd = DateTime(_to.year, _to.month, _to.day, 23, 59, 59);

    final periodFiltered = all.where((s) {
      if (_period == 'today') {
        final dk = s.dateKey.isNotEmpty ? s.dateKey : dayKey(s.date);
        return dk == todayStr;
      }
      if (_period == 'custom') {
        return !s.date.isBefore(fromStart) && !s.date.isAfter(toEnd);
      }
      final mk = s.monthKey.isNotEmpty ? s.monthKey : _monthKeyOf(s.date);
      if (_period == 'thisMonth') return mk == thisMonth;
      if (_period == 'lastMonth') return mk == lastMonth;
      return true;
    }).toList();

    final mrSummary = <String, ({String name, int count, int qty})>{};
    for (final s in periodFiltered) {
      final id = s.mrId.isNotEmpty ? s.mrId : s.mrName;
      final prev = mrSummary[id];
      mrSummary[id] = (
        name: s.mrName.isNotEmpty ? s.mrName : 'MR',
        count: (prev?.count ?? 0) + 1,
        qty: (prev?.qty ?? 0) + s.totalQty,
      );
    }

    final q = _search.trim().toLowerCase();
    final filtered = periodFiltered.where((s) {
      if (canSeeAll && _mrFilterId != null && (s.mrId.isNotEmpty ? s.mrId : s.mrName) != _mrFilterId) {
        return false;
      }
      if (q.isEmpty) return true;
      return s.voucherNo.toLowerCase().contains(q) ||
          s.mrName.toLowerCase().contains(q) ||
          s.doctorName.toLowerCase().contains(q) ||
          s.note.toLowerCase().contains(q) ||
          s.items.any((it) => it.productName.toLowerCase().contains(q) || it.batchNo.toLowerCase().contains(q));
    }).toList();

    final totQty = filtered.fold<int>(0, (s, x) => s + x.totalQty);
    final totPurchaseVal = filtered.fold<double>(0, (s, x) => s + x.totalPurchaseValue);

    return Scaffold(
      backgroundColor: AppColors.bg,
      appBar: AppBar(
        title: const Text('Sample'),
        actions: [
          FilledButton.icon(
            style: FilledButton.styleFrom(
              backgroundColor: AppColors.primaryDeep,
              minimumSize: const Size(0, 34),
              padding: const EdgeInsets.symmetric(horizontal: 12),
            ),
            onPressed: () => _openFormScreen(context, null),
            icon: const Icon(Icons.add_rounded, size: 17),
            label: const Text('New Sample', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800)),
          ),
          const SizedBox(width: 12),
        ],
      ),
      body: AuroraBackground(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: [
                        for (final entry in const [
                          ('today', 'Today'),
                          ('thisMonth', 'This Month'),
                          ('lastMonth', 'Last Month'),
                          ('all', 'All Months'),
                          ('custom', 'Custom Date'),
                        ]) ...[
                          ChoiceChip(
                            label: Text(entry.$2),
                            selected: _period == entry.$1,
                            onSelected: (_) => setState(() => _period = entry.$1),
                          ),
                          const SizedBox(width: 6),
                        ],
                      ],
                    ),
                  ),
                  if (_period == 'custom') ...[
                    const SizedBox(height: 6),
                    DateRangeBar(
                      from: _from,
                      to: _to,
                      onChanged: (f, t) => setState(() {
                        _from = f;
                        _to = t;
                      }),
                    ),
                  ],
                  if (canSeeAll && mrSummary.length > 1) ...[
                    const SizedBox(height: 6),
                    SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: Row(
                        children: [
                          FilterChip(
                            label: Text('All MRs (${periodFiltered.length})'),
                            selected: _mrFilterId == null,
                            onSelected: (_) => setState(() => _mrFilterId = null),
                          ),
                          const SizedBox(width: 6),
                          for (final e in mrSummary.entries) ...[
                            FilterChip(
                              label: Text('${e.value.name} (${e.value.qty})'),
                              selected: _mrFilterId == e.key,
                              onSelected: (_) => setState(() => _mrFilterId = _mrFilterId == e.key ? null : e.key),
                            ),
                            const SizedBox(width: 6),
                          ],
                        ],
                      ),
                    ),
                  ],
                  const SizedBox(height: 8),
                  TextField(
                    onChanged: (v) => setState(() => _search = v),
                    decoration: const InputDecoration(
                      hintText: 'Search sample voucher, product, batch, note…',
                      prefixIcon: Icon(Icons.search_rounded, size: 19),
                      isDense: true,
                    ),
                  ),
                  const SizedBox(height: 8),
                  GlassCard(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                    child: Row(
                      children: [
                        const Icon(Icons.science_rounded, size: 18, color: Color(0xFFB45309)),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            '${filtered.length} vouchers · $totQty sample units${isAdmin ? ' · Cost ${inr(totPurchaseVal)}' : ''}',
                            style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5),
                          ),
                        ),
                        const Pill('Stock Only', color: Color(0xFFB45309)),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 8),
            Expanded(
              child: samplesAsync.isLoading && all.isEmpty
                  ? const ShimmerList(count: 4)
                  : filtered.isEmpty
                      ? EmptyState(
                          icon: Icons.science_outlined,
                          title: 'No samples in this period',
                          action: FilledButton.icon(
                            onPressed: () => _openFormScreen(context, null),
                            icon: const Icon(Icons.add_rounded, size: 18),
                            label: const Text('Add Sample'),
                          ),
                        )
                      : ListView.separated(
                          padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
                          itemCount: filtered.length,
                          separatorBuilder: (_, _) => const SizedBox(height: 8),
                          itemBuilder: (_, i) {
                            final s = filtered[i];
                            final canModify = isAdmin || (user != null && s.mrId == user.id);
                            return GlassCard(
                              padding: const EdgeInsets.all(12),
                              onTap: () => _openDetailScreen(context, s),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    children: [
                                      Pill(
                                        s.voucherNo.isNotEmpty ? s.voucherNo : 'SMP',
                                        color: const Color(0xFFB45309),
                                      ),
                                      const SizedBox(width: 8),
                                      Expanded(
                                        child: Text(
                                          canSeeAll ? s.mrName : fmtDate(s.date),
                                          style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5),
                                        ),
                                      ),
                                      Pill('${s.totalQty} qty', color: AppColors.primaryDeep),
                                      if (canModify) ...[
                                        IconButton(
                                          tooltip: 'Edit sample',
                                          visualDensity: VisualDensity.compact,
                                          padding: const EdgeInsets.symmetric(horizontal: 4),
                                          constraints: const BoxConstraints(),
                                          onPressed: () => _openFormScreen(context, s),
                                          icon: const Icon(Icons.edit_outlined, size: 18, color: AppColors.textSecondary),
                                        ),
                                        IconButton(
                                          tooltip: 'Delete sample',
                                          visualDensity: VisualDensity.compact,
                                          padding: const EdgeInsets.symmetric(horizontal: 4),
                                          constraints: const BoxConstraints(),
                                          onPressed: () => _confirmAndDeleteSample(context, s),
                                          icon: const Icon(Icons.delete_outline_rounded, size: 18, color: AppColors.danger),
                                        ),
                                      ],
                                    ],
                                  ),
                                  const SizedBox(height: 6),
                                  for (final it in s.items.take(3))
                                    Padding(
                                      padding: const EdgeInsets.only(bottom: 2),
                                      child: Row(
                                        children: [
                                          Expanded(
                                            child: Text(
                                              '• ${it.productName}${it.batchNo.isNotEmpty ? ' (${it.batchNo})' : ''}',
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                                            ),
                                          ),
                                          Text('${it.qty}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5)),
                                        ],
                                      ),
                                    ),
                                  if (s.items.length > 3)
                                    Text('+${s.items.length - 3} more items', style: const TextStyle(color: AppColors.textMuted, fontSize: 11)),
                                  const SizedBox(height: 4),
                                  Row(
                                    children: [
                                      Expanded(
                                        child: Text(
                                          [
                                            if (canSeeAll) fmtDate(s.date),
                                            if (s.doctorName.isNotEmpty) 'Dr. ${s.doctorName}',
                                            if (s.note.isNotEmpty) s.note,
                                          ].join(' · '),
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5),
                                        ),
                                      ),
                                      if (isAdmin)
                                        Text(
                                          inr(s.totalPurchaseValue),
                                          style: const TextStyle(color: AppColors.danger, fontWeight: FontWeight.w800, fontSize: 12),
                                        ),
                                    ],
                                  ),
                                ],
                              ),
                            );
                          },
                        ),
            ),
          ],
        ),
      ),
    );
  }

  void _openFormScreen(BuildContext context, SampleIssue? editing) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        fullscreenDialog: true,
        builder: (_) => _SampleFormScreen(editing: editing),
      ),
    );
  }

  void _openDetailScreen(BuildContext context, SampleIssue s) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => _SampleDetailScreen(sampleId: s.id, initial: s),
      ),
    );
  }

  Future<void> _confirmAndDeleteSample(BuildContext context, SampleIssue s) async {
    final deleted = await _showDeleteSampleDialog(context, ref, s);
    if (deleted && context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Deleted ${s.voucherNo.isNotEmpty ? s.voucherNo : 'sample'} & restored stock')),
      );
    }
  }
}

Future<bool> _showDeleteSampleDialog(BuildContext context, WidgetRef ref, SampleIssue s) async {
  final ok = await showDialog<bool>(
    context: context,
    builder: (dctx) => AlertDialog(
      title: const Text('Delete sample voucher?'),
      content: const Text('Deducted stock will be restored automatically.'),
      actions: [
        TextButton(onPressed: () => Navigator.pop(dctx, false), child: const Text('Cancel')),
        FilledButton(
          style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
          onPressed: () => Navigator.pop(dctx, true),
          child: const Text('Delete'),
        ),
      ],
    ),
  );
  if (ok != true) return false;
  try {
    await ref.read(repoProvider).deleteSampleIssue(s.id);
    return true;
  } catch (e) {
    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
    return false;
  }
}

class _SampleDetailScreen extends ConsumerWidget {
  const _SampleDetailScreen({required this.sampleId, required this.initial});
  final String sampleId;
  final SampleIssue initial;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final user = ref.watch(currentUserProvider).valueOrNull;
    final isAdmin = user?.isAdmin == true;
    final all = ref.watch(sampleIssuesProvider).valueOrNull ?? const <SampleIssue>[];
    final idx = all.indexWhere((x) => x.id == sampleId);
    final s = idx >= 0 ? all[idx] : initial;
    final canModify = isAdmin || (user != null && s.mrId == user.id);

    final historyEntries = s.history.isNotEmpty
        ? s.history.reversed.toList()
        : [
            SampleHistoryEntry(
              action: 'created',
              at: s.createdAt ?? s.date,
              by: s.createdByName.isNotEmpty ? s.createdByName : s.mrName,
              mrName: s.mrName,
              doctorName: s.doctorName,
              note: s.note,
              dateKey: s.dateKey,
              totalQty: s.totalQty,
              items: [
                for (final it in s.items)
                  SampleHistoryItem(
                    productId: it.productId,
                    productName: it.productName,
                    batchNo: it.batchNo,
                    qty: it.qty,
                  ),
              ],
            ),
          ];

    final relatedHistory = all.where((other) {
      if (other.id == s.id) return false;
      if (s.doctorId.isNotEmpty) return other.doctorId == s.doctorId;
      return s.mrId.isNotEmpty && other.mrId == s.mrId;
    }).take(15).toList();

    return Scaffold(
      backgroundColor: AppColors.bg,
      appBar: AppBar(
        title: Text(s.voucherNo.isNotEmpty ? s.voucherNo : 'Sample Voucher'),
        actions: [
          if (canModify) ...[
            IconButton(
              tooltip: 'Edit sample',
              onPressed: () {
                Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    fullscreenDialog: true,
                    builder: (_) => _SampleFormScreen(editing: s),
                  ),
                );
              },
              icon: const Icon(Icons.edit_rounded, size: 20),
            ),
            IconButton(
              tooltip: 'Delete & restore stock',
              onPressed: () async {
                final deleted = await _showDeleteSampleDialog(context, ref, s);
                if (deleted && context.mounted) {
                  Navigator.of(context).pop();
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(content: Text('Deleted ${s.voucherNo.isNotEmpty ? s.voucherNo : 'sample'} & restored stock')),
                  );
                }
              },
              icon: const Icon(Icons.delete_outline_rounded, size: 20, color: AppColors.danger),
            ),
          ],
          const SizedBox(width: 4),
        ],
      ),
      body: AuroraBackground(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 32),
          children: [
            GlassCard(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Pill(
                        s.voucherNo.isNotEmpty ? s.voucherNo : 'SMP',
                        color: const Color(0xFFB45309),
                      ),
                      const SizedBox(width: 8),
                      const Pill('Stock Only', color: Color(0xFFB45309)),
                      const Spacer(),
                      Pill('${s.totalQty} qty', color: AppColors.primaryDeep),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Text(
                    s.mrName.isNotEmpty ? s.mrName : 'MR',
                    style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    [
                      fmtDate(s.date),
                      if (s.doctorName.isNotEmpty) 'Dr. ${s.doctorName}',
                    ].join(' · '),
                    style: const TextStyle(color: AppColors.textSecondary, fontSize: 13, fontWeight: FontWeight.w600),
                  ),
                  if (s.note.isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Text('Note: ${s.note}', style: const TextStyle(fontSize: 12.5, color: AppColors.textSecondary)),
                  ],
                  if (isAdmin && s.totalPurchaseValue > 0) ...[
                    const SizedBox(height: 8),
                    Text(
                      'Purchase Cost: ${inr(s.totalPurchaseValue)}',
                      style: const TextStyle(color: AppColors.danger, fontSize: 13, fontWeight: FontWeight.w800),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 16),
            Text(
              'SAMPLE ITEMS (${s.items.length})',
              style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted, letterSpacing: 0.4),
            ),
            const SizedBox(height: 8),
            for (final it in s.items)
              Padding(
                padding: const EdgeInsets.only(bottom: 7),
                child: GlassCard(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(it.productName, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
                            const SizedBox(height: 2),
                            Text(
                              [
                                if (it.packing.isNotEmpty) it.packing,
                                if (it.batchNo.isNotEmpty) 'Batch ${it.batchNo}' else 'Batch -',
                                if (it.expiry.isNotEmpty) 'Exp ${it.expiry}',
                              ].join(' · '),
                              style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5),
                            ),
                          ],
                        ),
                      ),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          Text('${it.qty} qty', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5)),
                          if (isAdmin && it.purchaseValue > 0)
                            Text(inr(it.purchaseValue), style: const TextStyle(color: AppColors.danger, fontSize: 11, fontWeight: FontWeight.w700)),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            const SizedBox(height: 16),
            Text(
              'VOUCHER HISTORY (${historyEntries.length})',
              style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted, letterSpacing: 0.4),
            ),
            const SizedBox(height: 8),
            for (final h in historyEntries)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: GlassCard(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Pill(
                            h.action == 'edited' ? 'Edited' : 'Created',
                            color: h.action == 'edited' ? const Color(0xFF0284C7) : AppColors.primaryDeep,
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              h.by.isNotEmpty ? h.by : (s.mrName.isNotEmpty ? s.mrName : 'System'),
                              style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
                            ),
                          ),
                          Text(
                            fmtDateTime(h.at),
                            style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5),
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      Text(
                        h.prevTotalQty != null
                            ? 'Total Qty: ${h.prevTotalQty} -> ${h.totalQty} units'
                            : 'Total Qty: ${h.totalQty} units',
                        style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: AppColors.textSecondary),
                      ),
                      if (h.changes.isNotEmpty) ...[
                        const SizedBox(height: 6),
                        for (final c in h.changes)
                          Padding(
                            padding: const EdgeInsets.only(bottom: 2),
                            child: Text(
                              '• $c',
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: c.startsWith('+ ')
                                    ? AppColors.primaryDeep
                                    : c.startsWith('- ')
                                        ? AppColors.danger
                                        : AppColors.textSecondary,
                              ),
                            ),
                          ),
                      ] else if (h.items.isNotEmpty) ...[
                        const SizedBox(height: 6),
                        for (final it in h.items)
                          Padding(
                            padding: const EdgeInsets.only(bottom: 2),
                            child: Text(
                              '• ${it.productName}${it.batchNo.isNotEmpty ? ' (${it.batchNo})' : ''}: ${it.qty} qty',
                              style: const TextStyle(fontSize: 12, color: AppColors.textSecondary),
                            ),
                          ),
                      ],
                    ],
                  ),
                ),
              ),
            if (relatedHistory.isNotEmpty) ...[
              const SizedBox(height: 16),
              Text(
                s.doctorName.isNotEmpty
                    ? 'PAST SAMPLES · DR. ${s.doctorName.toUpperCase()} (${relatedHistory.length})'
                    : 'RECENT MR SAMPLES · ${s.mrName.toUpperCase()} (${relatedHistory.length})',
                style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted, letterSpacing: 0.4),
              ),
              const SizedBox(height: 8),
              for (final rel in relatedHistory)
                Padding(
                  padding: const EdgeInsets.only(bottom: 7),
                  child: GlassCard(
                    padding: const EdgeInsets.all(12),
                    onTap: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) => _SampleDetailScreen(sampleId: rel.id, initial: rel),
                      ),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Pill(rel.voucherNo.isNotEmpty ? rel.voucherNo : 'SMP', color: const Color(0xFFB45309)),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                '${fmtDate(rel.date)}${rel.doctorName.isNotEmpty ? ' · Dr. ${rel.doctorName}' : ''}',
                                style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5),
                              ),
                            ),
                            Pill('${rel.totalQty} qty', color: AppColors.primaryDeep),
                          ],
                        ),
                        const SizedBox(height: 5),
                        Text(
                          rel.items.map((it) => '${it.productName} (${it.qty})').join(', '),
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 12, color: AppColors.textSecondary),
                        ),
                      ],
                    ),
                  ),
                ),
            ],
          ],
        ),
      ),
    );
  }
}

class _DraftLine {
  final Product product;
  int qty;
  _DraftLine(this.product, this.qty);
}

class _SampleFormScreen extends ConsumerStatefulWidget {
  const _SampleFormScreen({this.editing});
  final SampleIssue? editing;

  @override
  ConsumerState<_SampleFormScreen> createState() => _SampleFormScreenState();
}

class _SampleFormScreenState extends ConsumerState<_SampleFormScreen> {
  final _noteCtrl = TextEditingController();
  final _searchCtrl = TextEditingController();
  final List<_DraftLine> _lines = [];
  DateTime _date = DateTime.now();
  String? _selectedMrId;
  String? _doctorId;
  bool _busy = false;
  bool _initialized = false;

  @override
  void dispose() {
    _noteCtrl.dispose();
    _searchCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final isAdmin = me?.isAdmin == true;
    final users = ref.watch(usersProvider).valueOrNull ?? const <AppUser>[];
    final doctors = ref.watch(doctorsProvider).valueOrNull ?? const <Doctor>[];
    final products = (ref.watch(productsProvider).valueOrNull ?? const <Product>[])
        .where((p) => p.active)
        .toList()
      ..sort((a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()));

    if (!_initialized && products.isNotEmpty) {
      _initialized = true;
      final ed = widget.editing;
      if (ed != null) {
        _date = ed.date;
        _selectedMrId = ed.mrId;
        _doctorId = ed.doctorId.isNotEmpty ? ed.doctorId : null;
        _noteCtrl.text = ed.note;
        final byId = {for (final p in products) p.id: p};
        for (final it in ed.items) {
          final p = byId[it.productId];
          if (p != null && it.qty > 0) _lines.add(_DraftLine(p, it.qty));
        }
      } else {
        _selectedMrId = me?.id;
      }
    }

    final q = _searchCtrl.text.trim().toLowerCase();
    final filteredProds = q.isEmpty
        ? products
        : products.where((p) =>
            p.name.toLowerCase().contains(q) ||
            p.drugName.toLowerCase().contains(q) ||
            p.company.toLowerCase().contains(q)).toList();

    return Scaffold(
      backgroundColor: AppColors.bg,
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              widget.editing != null ? 'Edit Sample · ${widget.editing!.voucherNo}' : 'New Sample Voucher',
              style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
            ),
            const Text(
              'Deducts stock only · Separate from billing & Dr. Reward',
              style: TextStyle(color: AppColors.textMuted, fontSize: 11),
            ),
          ],
        ),
      ),
      body: AuroraBackground(
        child: Column(
          children: [
            Expanded(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
                children: [
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () async {
                          final picked = await showDatePicker(
                            context: context,
                            initialDate: _date,
                            firstDate: DateTime(2024),
                            lastDate: DateTime.now().add(const Duration(days: 7)),
                          );
                          if (picked != null) setState(() => _date = picked);
                        },
                        icon: const Icon(Icons.calendar_today_rounded, size: 15),
                        label: Text(fmtDate(_date)),
                      ),
                    ),
                    if (isAdmin && users.isNotEmpty) ...[
                      const SizedBox(width: 8),
                      Expanded(
                        child: DropdownButtonFormField<String>(
                          initialValue: users.any((u) => u.id == _selectedMrId) ? _selectedMrId : null,
                          decoration: const InputDecoration(labelText: 'MR', isDense: true),
                          items: [
                            for (final u in users.where((x) => x.active))
                              DropdownMenuItem(value: u.id, child: Text(u.name, overflow: TextOverflow.ellipsis)),
                          ],
                          onChanged: (v) => setState(() => _selectedMrId = v),
                        ),
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 8),
                if (doctors.isNotEmpty)
                  DropdownButtonFormField<String>(
                    initialValue: doctors.where((x) => x.active).any((d) => d.id == _doctorId) ? _doctorId : null,
                    decoration: const InputDecoration(labelText: 'Doctor (optional)', isDense: true),
                    items: [
                      const DropdownMenuItem<String>(value: null, child: Text('Monthly MR Sample / No Doctor')),
                      for (final d in doctors.where((x) => x.active))
                        DropdownMenuItem(value: d.id, child: Text(d.name, overflow: TextOverflow.ellipsis)),
                    ],
                    onChanged: (v) => setState(() => _doctorId = v),
                  ),
                const SizedBox(height: 8),
                TextField(
                  controller: _noteCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Note (optional)',
                    hintText: 'e.g. Monthly sample stock',
                    isDense: true,
                  ),
                ),
                if (_lines.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  const Text('SELECTED SAMPLES', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: AppColors.textMuted)),
                  const SizedBox(height: 6),
                  for (final (idx, line) in _lines.indexed)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 6),
                      child: GlassCard(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                        child: Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(line.product.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                                  Text('Stock: ${line.product.stock}', style: const TextStyle(color: AppColors.textMuted, fontSize: 11)),
                                ],
                              ),
                            ),
                            IconButton(
                              visualDensity: VisualDensity.compact,
                              icon: const Icon(Icons.remove_circle_outline_rounded, size: 20),
                              onPressed: () => setState(() {
                                if (line.qty > 1) {
                                  line.qty--;
                                } else {
                                  _lines.removeAt(idx);
                                }
                              }),
                            ),
                            Text('${line.qty}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
                            IconButton(
                              visualDensity: VisualDensity.compact,
                              icon: const Icon(Icons.add_circle_outline_rounded, size: 20, color: AppColors.primaryDeep),
                              onPressed: () => setState(() => line.qty++),
                            ),
                          ],
                        ),
                      ),
                    ),
                ],
                const SizedBox(height: 12),
                TextField(
                  controller: _searchCtrl,
                  onChanged: (_) => setState(() {}),
                  decoration: const InputDecoration(
                    hintText: 'Add product (search name, contents, company)…',
                    prefixIcon: Icon(Icons.add_box_outlined, size: 19),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 8),
                for (final p in filteredProds.take(30))
                  Padding(
                    padding: const EdgeInsets.only(bottom: 5),
                    child: GlassCard(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                      onTap: () => setState(() {
                        final idx = _lines.indexWhere((x) => x.product.id == p.id);
                        if (idx >= 0) {
                          _lines[idx].qty++;
                        } else {
                          _lines.add(_DraftLine(p, 1));
                        }
                      }),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(p.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                                Text(
                                  [
                                    if (p.packing.isNotEmpty) p.packing,
                                    if (p.drugName.isNotEmpty) p.drugName,
                                  ].join(' · '),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(color: AppColors.textMuted, fontSize: 11),
                                ),
                              ],
                            ),
                          ),
                          Pill('Stk ${p.stock}', color: p.stock > 0 ? AppColors.primaryDeep : AppColors.danger),
                        ],
                      ),
                    ),
                  ),
              ],
            ),
          ),
          Container(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 14),
            decoration: BoxDecoration(color: Colors.white, border: Border(top: BorderSide(color: Colors.grey.shade200))),
            child: SafeArea(
              top: false,
              child: SizedBox(
                width: double.infinity,
                child: FilledButton(
                  style: FilledButton.styleFrom(backgroundColor: AppColors.primaryDeep, minimumSize: const Size(0, 46)),
                  onPressed: _busy || _lines.isEmpty ? null : () => _submit(context),
                  child: Text(
                    _busy
                        ? 'Saving…'
                        : 'Save Sample (${_lines.fold<int>(0, (s, x) => s + x.qty)} units)',
                    style: const TextStyle(fontWeight: FontWeight.w800),
                  ),
                ),
              ),
            ),
          ),
        ],
        ),
      ),
    );
  }

  Future<void> _submit(BuildContext context) async {
    setState(() => _busy = true);
    try {
      final out = await ref.read(repoProvider).saveSampleIssue(
            id: widget.editing?.id,
            mrId: _selectedMrId,
            date: DateTime(_date.year, _date.month, _date.day, 12),
            doctorId: _doctorId,
            note: _noteCtrl.text.trim(),
            items: [
              for (final l in _lines)
                {'productId': l.product.id, 'qty': l.qty},
            ],
          );
      if (!context.mounted) return;
      Navigator.pop(context);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Saved sample ${out['voucherNo'] ?? ''}')),
      );
    } catch (e) {
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }
}
