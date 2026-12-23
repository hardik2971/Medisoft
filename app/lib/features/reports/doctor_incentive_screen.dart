import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:share_plus/share_plus.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

class DoctorIncentiveScreen extends ConsumerStatefulWidget {
  const DoctorIncentiveScreen({super.key});

  @override
  ConsumerState<DoctorIncentiveScreen> createState() => _DoctorIncentiveScreenState();
}

class _DoctorIncentiveScreenState extends ConsumerState<DoctorIncentiveScreen> {
  DateTime _from = DateTime(DateTime.now().year, DateTime.now().month, 1);
  DateTime _to = DateTime.now();
  String? _mrId;
  String _q = '';
  final Set<String> _collapsed = {};
  Future<Map<String, dynamic>>? _future;

  @override
  void initState() {
    super.initState();
    _load();
  }

  void _load() {
    final scope = ref.read(scopeMrIdProvider);
    setState(() {
      _future = ref.read(repoProvider).report('doctorIncentive', from: _from, to: _to, mrId: scope ?? _mrId);
    });
  }

  void _shareAll(List<Map> doctors) {
    final b = StringBuffer('*Doctor Incentive Report* (${fmtDate(_from)} – ${fmtDate(_to)})\n');
    double grandSales = 0;
    double grandInc = 0;
    for (final d in doctors) {
      final sales = (d['sales'] as num?)?.toDouble() ?? 0;
      final inc = (d['incentive'] as num?)?.toDouble() ?? 0;
      grandSales += sales;
      grandInc += inc;
      b.writeln('\n*${d['drName']}*${'${d['drArea']}'.isNotEmpty ? ' (${d['drArea']})' : ''}');
      b.writeln('Sales: ${inr(sales)} · Incentive: *${inr(inc)}*');
      final prods = List<Map>.from(d['products'] ?? const []);
      for (final p in prods) {
        final q = (p['qty'] as num?)?.toInt() ?? 0;
        final f = (p['free'] as num?)?.toInt() ?? 0;
        final pSales = (p['taxable'] as num?)?.toDouble() ?? 0;
        final pct = (p['pct'] as num?)?.toDouble() ?? 0;
        final pInc = (p['incentive'] as num?)?.toDouble() ?? 0;
        b.writeln('  • ${p['productName']}: $q${f > 0 ? '+$f' : ''} · ${inr(pSales)} @ ${pct.toStringAsFixed(1)}% = ${inr(pInc)}');
      }
    }
    b.writeln('\nTotal Sales: ${inr(grandSales)} | Total Incentive: *${inr(grandInc)}*');
    SharePlus.instance.share(ShareParams(text: b.toString(), subject: 'Doctor Incentive Report'));
  }

  void _shareOne(Map d) {
    final b = StringBuffer('*${d['drName']}* Incentive (${fmtDate(_from)} – ${fmtDate(_to)})\n');
    final sales = (d['sales'] as num?)?.toDouble() ?? 0;
    final inc = (d['incentive'] as num?)?.toDouble() ?? 0;
    final prods = List<Map>.from(d['products'] ?? const []);
    for (final p in prods) {
      final q = (p['qty'] as num?)?.toInt() ?? 0;
      final f = (p['free'] as num?)?.toInt() ?? 0;
      final pSales = (p['taxable'] as num?)?.toDouble() ?? 0;
      final pct = (p['pct'] as num?)?.toDouble() ?? 0;
      final pInc = (p['incentive'] as num?)?.toDouble() ?? 0;
      b.writeln('• ${p['productName']}: $q${f > 0 ? '+$f' : ''} · ${inr(pSales)} @ ${pct.toStringAsFixed(1)}% = *${inr(pInc)}*');
    }
    b.writeln('\nTotal Sales: ${inr(sales)} | Total Incentive: *${inr(inc)}*');
    SharePlus.instance.share(ShareParams(text: b.toString(), subject: '${d['drName']} Incentive'));
  }

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final users = me?.canSeeAll == true ? (ref.watch(usersProvider).valueOrNull ?? const <AppUser>[]) : const <AppUser>[];

    return PremiumPage(
      title: 'Dr. Incentive',
      subtitle: 'Doctor & product-wise incentive amount',
      slivers: [
        SliverToBoxAdapter(
          child: DateRangeBar(
            from: _from,
            to: _to,
            onChanged: (f, t) {
              _from = f;
              _to = t;
              _load();
            },
          ),
        ),
        if (users.isNotEmpty)
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
              child: PickerField(
                label: 'Salesman',
                icon: Icons.badge_outlined,
                value: users.where((u) => u.id == _mrId).firstOrNull?.name ?? 'All salesmen',
                onClear: _mrId == null
                    ? null
                    : () {
                        _mrId = null;
                        _load();
                      },
                onTap: () async {
                  final u = await showPickerSheet<AppUser>(context, title: 'Salesman', items: users, label: (u) => u.name);
                  if (u != null) {
                    _mrId = u.id;
                    _load();
                  }
                },
              ),
            ),
          ),
        SliverToBoxAdapter(
          child: SearchBox(
            hint: 'Search doctor, area, party, product',
            onChanged: (v) => setState(() => _q = v.trim().toLowerCase()),
          ),
        ),
        FutureBuilder<Map<String, dynamic>>(
          future: _future,
          builder: (context, s) {
            if (s.connectionState != ConnectionState.done) {
              return const SliverToBoxAdapter(child: Padding(padding: EdgeInsets.only(top: 12), child: ShimmerList(count: 5, height: 84)));
            }
            if (s.hasError) {
              return SliverToBoxAdapter(
                child: EmptyState(
                  icon: Icons.cloud_off_rounded,
                  title: 'Could not load incentive report',
                  message: friendlyError(s.error!),
                  action: TextButton(onPressed: _load, child: const Text('Retry')),
                ),
              );
            }
            final allDoctors = List<Map>.from(s.data?['doctors'] ?? const []);
            final doctors = allDoctors.where((d) {
              if (_q.isEmpty) return true;
              final prods = List<Map>.from(d['products'] ?? const []);
              final parties = List<Map>.from(d['parties'] ?? const []);
              final haystack = [
                '${d['drName'] ?? ''}',
                '${d['drArea'] ?? ''}',
                for (final p in prods) '${p['productName'] ?? ''}',
                for (final pa in parties) '${pa['partyName'] ?? ''}',
              ].join(' ').toLowerCase();
              return haystack.contains(_q);
            }).toList();

            if (doctors.isEmpty) {
              return const SliverToBoxAdapter(
                child: Padding(
                  padding: EdgeInsets.only(top: 32),
                  child: EmptyState(icon: Icons.volunteer_activism_outlined, title: 'No doctor incentive data for this range'),
                ),
              );
            }

            final totalIncentive = doctors.fold<double>(0, (sum, d) => sum + ((d['incentive'] as num?)?.toDouble() ?? 0));
            final totalSales = doctors.fold<double>(0, (sum, d) => sum + ((d['sales'] as num?)?.toDouble() ?? 0));
            final allCollapsed = doctors.every((d) => _collapsed.contains('${d['drId']}'));

            return SliverList.list(children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
                child: Container(
                  padding: const EdgeInsets.all(18),
                  decoration: BoxDecoration(gradient: AppColors.violetGradient, borderRadius: BorderRadius.circular(24)),
                  child: Row(children: [
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        const Text('Total doctor incentive', style: TextStyle(color: Colors.white70, fontSize: 12.5)),
                        const SizedBox(height: 2),
                        AnimatedCounter(
                          value: totalIncentive,
                          currency: true,
                          style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w800, color: Colors.white),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          '${doctors.length} ${doctors.length == 1 ? 'doctor' : 'doctors'} · Pre-GST sales ${inr(totalSales)}',
                          style: const TextStyle(color: Colors.white70, fontSize: 12),
                        ),
                      ]),
                    ),
                    Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                      IconButton.filled(
                        style: IconButton.styleFrom(backgroundColor: Colors.white24),
                        tooltip: 'Share report',
                        icon: const Icon(Icons.ios_share_rounded, color: Colors.white),
                        onPressed: () => _shareAll(doctors),
                      ),
                      const SizedBox(height: 4),
                      TextButton(
                        style: TextButton.styleFrom(
                          foregroundColor: Colors.white,
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                          minimumSize: Size.zero,
                          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        ),
                        onPressed: () => setState(() {
                          if (allCollapsed) {
                            _collapsed.clear();
                          } else {
                            for (final d in doctors) {
                              _collapsed.add('${d['drId']}');
                            }
                          }
                        }),
                        child: Text(allCollapsed ? 'Expand all' : 'Collapse all', style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700)),
                      ),
                    ]),
                  ]),
                ),
              ),
              for (final (i, d) in doctors.indexed)
                _DoctorIncentiveCard(
                  doctor: d,
                  expanded: !_collapsed.contains('${d['drId']}'),
                  onToggle: () => setState(() {
                    final id = '${d['drId']}';
                    if (_collapsed.contains(id)) {
                      _collapsed.remove(id);
                    } else {
                      _collapsed.add(id);
                    }
                  }),
                  onShare: () => _shareOne(d),
                ).stagger(i),
              const SizedBox(height: 24),
            ]);
          },
        ),
      ],
    );
  }
}

class _DoctorIncentiveCard extends StatelessWidget {
  const _DoctorIncentiveCard({
    required this.doctor,
    required this.expanded,
    required this.onToggle,
    required this.onShare,
  });

  final Map doctor;
  final bool expanded;
  final VoidCallback onToggle;
  final VoidCallback onShare;

  @override
  Widget build(BuildContext context) {
    final name = '${doctor['drName'] ?? 'Doctor'}';
    final area = '${doctor['drArea'] ?? ''}';
    final sales = (doctor['sales'] as num?)?.toDouble() ?? 0;
    final incentive = (doctor['incentive'] as num?)?.toDouble() ?? 0;
    final pct = (doctor['pct'] as num?)?.toDouble() ?? 0;
    final billCount = (doctor['billCount'] as num?)?.toInt() ?? 0;
    final parties = List<Map>.from(doctor['parties'] ?? const []);
    final products = List<Map>.from(doctor['products'] ?? const []);

    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      child: GlassCard(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          InkWell(
            onTap: onToggle,
            borderRadius: BorderRadius.circular(12),
            child: Row(children: [
              Avatar(name: name, size: 40),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(name, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                  const SizedBox(height: 2),
                  Text(
                    '${area.isNotEmpty ? '$area · ' : ''}${parties.length} ${parties.length == 1 ? 'party' : 'parties'} · $billCount ${billCount == 1 ? 'bill' : 'bills'}',
                    style: const TextStyle(color: AppColors.textMuted, fontSize: 12),
                  ),
                ]),
              ),
              Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                Text(
                  inr(incentive),
                  style: TextStyle(
                    fontWeight: FontWeight.w800,
                    fontSize: 16,
                    color: incentive >= 0 ? AppColors.primaryDeep : AppColors.danger,
                  ),
                ),
                Text('Sales ${inrCompact(sales)} · ${pct.toStringAsFixed(1)}%', style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5)),
              ]),
              const SizedBox(width: 4),
              IconButton(
                visualDensity: VisualDensity.compact,
                tooltip: 'Share',
                icon: const Icon(Icons.share_rounded, size: 18, color: AppColors.primaryDeep),
                onPressed: onShare,
              ),
              Icon(expanded ? Icons.expand_less_rounded : Icons.expand_more_rounded, color: AppColors.textMuted),
            ]),
          ),
          if (expanded && products.isNotEmpty) ...[
            const Divider(height: 18),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              decoration: BoxDecoration(color: AppColors.surfaceHigh, borderRadius: BorderRadius.circular(8)),
              child: const Row(children: [
                Expanded(flex: 5, child: Text('Product', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted))),
                Expanded(flex: 2, child: Text('Qty', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted))),
                Expanded(flex: 3, child: Text('Sales', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted))),
                Expanded(flex: 2, child: Text('%', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted))),
                Expanded(flex: 3, child: Text('Amount', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep))),
              ]),
            ),
            const SizedBox(height: 4),
            for (var idx = 0; idx < products.length; idx++) ...[
              if (idx > 0) const Divider(height: 1, color: AppColors.line),
              () {
                final p = products[idx];
                final q = (p['qty'] as num?)?.toInt() ?? 0;
                final f = (p['free'] as num?)?.toInt() ?? 0;
                final pSales = (p['taxable'] as num?)?.toDouble() ?? 0;
                final pPct = (p['pct'] as num?)?.toDouble() ?? 0;
                final pInc = (p['incentive'] as num?)?.toDouble() ?? 0;
                return Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                  child: Row(children: [
                    Expanded(flex: 5, child: Text('${p['productName'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12.5))),
                    Expanded(
                      flex: 2,
                      child: Text('$q${f > 0 ? '+$f' : ''}', textAlign: TextAlign.right, style: const TextStyle(fontSize: 12, color: AppColors.textMuted)),
                    ),
                    Expanded(
                      flex: 3,
                      child: Text(inrCompact(pSales), textAlign: TextAlign.right, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
                    ),
                    Expanded(
                      flex: 2,
                      child: Text('${pPct.toStringAsFixed(1)}%', textAlign: TextAlign.right, style: const TextStyle(fontSize: 11.5, color: AppColors.violet, fontWeight: FontWeight.w700)),
                    ),
                    Expanded(
                      flex: 3,
                      child: Text(
                        inr(pInc),
                        textAlign: TextAlign.right,
                        style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: pInc >= 0 ? AppColors.primaryDeep : AppColors.danger),
                      ),
                    ),
                  ]),
                );
              }(),
            ],
          ],
          if (expanded && parties.isNotEmpty) ...[
            const SizedBox(height: 8),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                for (final pa in parties)
                  Pill('${pa['partyName'] ?? ''}', color: AppColors.accent, icon: Icons.storefront_outlined),
              ],
            ),
          ],
        ]),
      ),
    );
  }
}
