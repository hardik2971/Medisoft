import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:share_plus/share_plus.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/utils/pdf_share.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

class ReportDef {
  const ReportDef(this.type, this.title, this.subtitle, this.icon, this.gradient);
  final String type;
  final String title;
  final String subtitle;
  final IconData icon;
  final Gradient gradient;
}

const reportDefs = [
  ReportDef('salesByDate', 'Date-wise sales', 'Daily sales summary', Icons.calendar_view_day_rounded, AppColors.primaryGradient),
  ReportDef('partyProduct', 'Product + party', 'Product-wise party & quantity', Icons.view_list_rounded, AppColors.violetGradient),
  ReportDef('topProducts', 'Top selling products', 'Best sellers by value', Icons.emoji_events_rounded, AppColors.roseGradient),
  ReportDef('nonBilledParties', 'Non-billed parties', 'Parties with no order in range', Icons.person_off_rounded, AppColors.goldGradient),
  ReportDef('doctorCommission', 'Dr. Incentive', 'Doctor & product-wise incentive amount', Icons.volunteer_activism_rounded, AppColors.violetGradient),
  ReportDef('partyAnalysis', 'Party analysis', 'Monthly sale per party', Icons.analytics_rounded, AppColors.primaryGradient),
  ReportDef('outstandingCollection', 'Outstanding collection', 'Approved & pending O/S receipts', Icons.account_balance_wallet_rounded, AppColors.roseGradient),
  ReportDef('visitSummary', 'Visit summary', 'Doctor calls per salesman', Icons.how_to_reg_rounded, AppColors.primaryGradient),
];

class ReportsHubScreen extends StatelessWidget {
  const ReportsHubScreen({super.key});
  @override
  Widget build(BuildContext context) => PremiumPage(
        title: 'Reports',
        subtitle: 'Sales intelligence',
        slivers: [
          SliverPadding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            sliver: SliverGrid.builder(
              gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(maxCrossAxisExtent: 260, mainAxisSpacing: 10, crossAxisSpacing: 10, mainAxisExtent: 124),
              itemCount: reportDefs.length,
              itemBuilder: (_, i) {
                final r = reportDefs[i];
                return GlassCard(
                  padding: const EdgeInsets.all(12),
                  onTap: () => context.push(r.type == 'doctorCommission' ? '/dr-incentive' : '/reports/${r.type}'),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Hero(tag: 'rep-${r.type}', child: IconBubble(icon: r.icon, gradient: r.gradient, size: 38)),
                    const Spacer(),
                    Text(r.title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5)),
                    const SizedBox(height: 2),
                    Text(r.subtitle, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5)),
                  ]),
                ).stagger(i);
              },
            ),
          ),
        ],
      );
}

class ReportViewScreen extends ConsumerStatefulWidget {
  const ReportViewScreen({super.key, required this.type});
  final String type;
  @override
  ConsumerState<ReportViewScreen> createState() => _ReportViewScreenState();
}

class _ReportViewScreenState extends ConsumerState<ReportViewScreen> {
  DateTime _from = DateTime(DateTime.now().year, DateTime.now().month, 1);
  DateTime _to = DateTime.now();
  String? _mrId;
  Future<Map<String, dynamic>>? _future;

  ReportDef get _def => reportDefs.firstWhere((r) => r.type == widget.type, orElse: () => reportDefs.first);

  @override
  void initState() {
    super.initState();
    _load();
  }

  void _load() {
    final me = ref.read(currentUserProvider).valueOrNull;
    final sc = ref.read(saleControlsProvider).valueOrNull;
    final scope = ref.read(scopeMrIdProvider);
    final allowAllOs = widget.type == 'outstanding' && (sc?.canViewAllOutstanding(me) ?? false);
    setState(() {
      _future = ref.read(repoProvider).report(widget.type, from: _from, to: _to, mrId: allowAllOs ? _mrId : (scope ?? _mrId));
    });
  }

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final sc = ref.watch(saleControlsProvider).valueOrNull;
    final allowAllOs = widget.type == 'outstanding' && (sc?.canViewAllOutstanding(me) ?? false);
    final users = (me?.canSeeAll == true || allowAllOs) ? (ref.watch(usersProvider).valueOrNull ?? const <AppUser>[]) : const <AppUser>[];
    return PremiumPage(
      title: _def.title,
      subtitle: _def.subtitle,
      actions: [
        Hero(tag: 'rep-${_def.type}', child: IconBubble(icon: _def.icon, gradient: _def.gradient, size: 36)),
      ],
      slivers: [
        if (widget.type != 'nonBilledParties')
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
          child: FutureBuilder<Map<String, dynamic>>(
            future: _future,
            builder: (context, s) {
              if (s.connectionState != ConnectionState.done) return const Padding(padding: EdgeInsets.only(top: 12), child: ShimmerList(count: 5, height: 60));
              if (s.hasError) return EmptyState(icon: Icons.cloud_off_rounded, title: 'Could not load report', message: friendlyError(s.error!), action: TextButton(onPressed: _load, child: const Text('Retry')));
              return _ReportBody(data: s.data!, title: _def.title, from: _from, to: _to);
            },
          ),
        ),
      ],
    );
  }
}

/// Generic renderer: `{columns:[{key,label,type}], rows:[{...}], chart:[{label,value}], summary:[{label,value,type}]}`
class _ReportBody extends StatelessWidget {
  const _ReportBody({required this.data, required this.title, required this.from, required this.to});
  final Map<String, dynamic> data;
  final String title;
  final DateTime from;
  final DateTime to;

  static bool _isDateCol(Map c) {
    final t = '${c['type'] ?? ''}'.toLowerCase();
    final k = '${c['key'] ?? ''}'.toLowerCase();
    final l = '${c['label'] ?? ''}'.toLowerCase();
    return t == 'date' || k == 'date' || k == 'billdate' || k == 'lastbilldate' || l.contains('date');
  }

  static bool _isBillCol(Map c) {
    final k = '${c['key'] ?? ''}'.toLowerCase();
    final l = '${c['label'] ?? ''}'.toLowerCase();
    return k == 'billno' ||
        k == 'invno' ||
        k == 'invoiceno' ||
        k == 'bill' ||
        k == 'vouchtype' ||
        k == 'voucherno' ||
        l == 'bill no' ||
        l == 'bill no.' ||
        l == 'inv no' ||
        l == 'invoice no' ||
        l == 'billno' ||
        l == 'voucher';
  }

  static bool _isFitCol(Map c) => _isDateCol(c) || _isBillCol(c);

  String _fmt(dynamic v, String? type) {
    if (v == null || '$v'.isEmpty) return '—';
    if (type == 'money' && v is num) return inr(v);
    if (type == 'pct' && v is num) return '${v.toStringAsFixed(1)}%';
    if (type == 'date' && v is String) return fmtDate(DateTime.tryParse(v));
    if (type == 'qty' && v is num) {
      return v == v.roundToDouble() ? '${v.toInt()}' : v.toStringAsFixed(2);
    }
    if (v is double) return v.toStringAsFixed(2);
    return '$v';
  }

  @override
  Widget build(BuildContext context) {
    final cols = List<Map>.from(data['columns'] ?? const []);
    final rows = List<Map>.from(data['rows'] ?? const []);
    final dataRowCount = rows.where((r) => r['_kind'] != 'group' && r['_kind'] != 'subtotal' && r['_kind'] != 'grand').length;
    final chart = List<Map>.from(data['chart'] ?? const []);
    final summary = List<Map>.from(data['summary'] ?? const []);

    if (rows.isEmpty) {
      return const Padding(
        padding: EdgeInsets.only(top: 40),
        child: EmptyState(icon: Icons.insert_chart_outlined_rounded, title: 'No data for this range'),
      );
    }

    final colCount = cols.length;
    final tableMinW = (colCount * 108.0).clamp(340.0, 920.0);

    return Column(children: [
      if (summary.isNotEmpty)
        SizedBox(
          height: 92,
          child: ListView.separated(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
            scrollDirection: Axis.horizontal,
            itemCount: summary.length,
            separatorBuilder: (_, _) => const SizedBox(width: 10),
            itemBuilder: (_, i) => SizedBox(
              width: 158,
              child: GlassCard(
                padding: const EdgeInsets.all(12),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${summary[i]['label']}', style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5)),
                  const Spacer(),
                  AnimatedCounter(value: (summary[i]['value'] as num?) ?? 0, currency: summary[i]['type'] == 'money', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 17)),
                ]),
              ),
            ).stagger(i),
          ),
        ),
      if (chart.isNotEmpty)
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
          child: GlassCard(child: SizedBox(height: 200, child: _BarChart(points: chart.take(12).toList()))).animate().fadeIn(delay: 150.ms),
        ),
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 6),
        child: Row(children: [
          Text('$dataRowCount rows', style: const TextStyle(color: AppColors.textMuted, fontWeight: FontWeight.w600, fontSize: 12.5)),
          const Spacer(),
          TextButton.icon(
            icon: const Icon(Icons.picture_as_pdf_rounded, size: 17),
            label: const Text('PDF'),
            onPressed: () => _sharePdfReport(context, cols, rows),
          ),
          TextButton.icon(
            icon: const Icon(Icons.ios_share_rounded, size: 18),
            label: const Text('Share'),
            onPressed: () async {
              final choice = await showModalBottomSheet<String>(
                context: context,
                showDragHandle: true,
                builder: (ctx) => SafeArea(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        ListTile(
                          leading: const Icon(Icons.picture_as_pdf_rounded, color: AppColors.danger),
                          title: const Text('Share as PDF', style: TextStyle(fontWeight: FontWeight.w700)),
                          onTap: () => Navigator.pop(ctx, 'pdf'),
                        ),
                        ListTile(
                          leading: const Icon(Icons.text_snippet_outlined, color: AppColors.primaryDeep),
                          title: const Text('Share as Text', style: TextStyle(fontWeight: FontWeight.w700)),
                          onTap: () => Navigator.pop(ctx, 'text'),
                        ),
                      ],
                    ),
                  ),
                ),
              );
              if (choice == 'pdf') {
                if (context.mounted) await _sharePdfReport(context, cols, rows);
              } else if (choice == 'text') {
                final b = StringBuffer('*$title* (${fmtDate(from)} – ${fmtDate(to)})\n\n');
                b.writeln(cols.map((c) => c['label']).join(' | '));
                for (final r in rows) {
                  if (r['_kind'] == 'group') {
                    b.writeln('\n*${r['_groupTitle'] ?? ''}*');
                  } else {
                    b.writeln(cols.map((c) => _fmt(r[c['key']], c['type'])).join(' | '));
                  }
                }
                SharePlus.instance.share(ShareParams(text: b.toString(), subject: title));
              }
            },
          ),
        ]),
      ),
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 20),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(14),
          child: Container(
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: AppColors.line),
              boxShadow: AppColors.softShadow,
            ),
            child: LayoutBuilder(
              builder: (context, constraints) {
                final w = constraints.maxWidth >= tableMinW ? constraints.maxWidth : tableMinW;
                final grid = SizedBox(
                  width: w,
                  child: Table(
                    columnWidths: {
                      for (var ci = 0; ci < cols.length; ci++)
                        ci: _isFitCol(cols[ci])
                            ? const IntrinsicColumnWidth()
                            : cols[ci]['type'] == 'money' || cols[ci]['type'] == 'qty' || cols[ci]['type'] == 'num' || cols[ci]['align'] == 'right'
                                ? const FlexColumnWidth(1.15)
                                : (ci == 0 ? const FlexColumnWidth(1.85) : const FlexColumnWidth(1.3)),
                    },
                    border: TableBorder.symmetric(
                      inside: BorderSide(color: AppColors.line.withValues(alpha: 0.75), width: 0.8),
                    ),
                    defaultVerticalAlignment: TableCellVerticalAlignment.middle,
                    children: [
                      TableRow(
                        decoration: const BoxDecoration(color: AppColors.primarySoft),
                        children: [
                          for (final c in cols)
                            Padding(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                              child: Text(
                                '${c['label']}',
                                maxLines: _isFitCol(c) ? 1 : null,
                                softWrap: !_isFitCol(c),
                                textAlign: c['type'] == 'money' || c['type'] == 'qty' || c['type'] == 'num' || c['type'] == 'pct' || c['align'] == 'right'
                                    ? TextAlign.right
                                    : TextAlign.left,
                                style: const TextStyle(fontWeight: FontWeight.w800, color: AppColors.primaryDeep, fontSize: 12),
                              ),
                            ),
                        ],
                      ),
                      for (var ri = 0; ri < rows.length; ri++)
                        () {
                          final r = rows[ri];
                          final isGroupRow = r['_kind'] == 'group';
                          final isSummaryRow = r['_kind'] == 'subtotal' || r['_kind'] == 'grand';
                          if (isGroupRow) {
                            return TableRow(
                              decoration: BoxDecoration(color: AppColors.primarySoft.withValues(alpha: 0.65)),
                              children: [
                                for (var ci = 0; ci < cols.length; ci++)
                                  Padding(
                                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                                    child: Text(
                                      ci == 0 ? '${r['_groupTitle'] ?? ''}' : '',
                                      style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w900, color: AppColors.primaryDeep),
                                    ),
                                  ),
                              ],
                            );
                          }
                          return TableRow(
                            decoration: BoxDecoration(
                              color: r['_kind'] == 'grand'
                                  ? AppColors.primarySoft.withValues(alpha: 0.75)
                                  : isSummaryRow
                                      ? const Color(0xFFF1F5F9)
                                      : (ri.isEven ? Colors.white : const Color(0xFFF8FAFC)),
                            ),
                            children: [
                              for (final c in cols)
                                Padding(
                                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
                                  child: Text(
                                    _fmt(r[c['key']], c['type']),
                                    maxLines: _isFitCol(c) ? 1 : null,
                                    softWrap: !_isFitCol(c),
                                    textAlign: c['type'] == 'money' || c['type'] == 'qty' || c['type'] == 'num' || c['type'] == 'pct' || c['align'] == 'right'
                                        ? TextAlign.right
                                        : TextAlign.left,
                                    style: TextStyle(
                                      fontSize: 12.5,
                                      fontWeight: isSummaryRow || c['type'] == 'money' ? FontWeight.w800 : FontWeight.w600,
                                      color: c['type'] == 'money' ? AppColors.primaryDeep : AppColors.text,
                                      fontFeatures: const [FontFeature.tabularFigures()],
                                    ),
                                  ),
                                ),
                            ],
                          );
                        }(),
                    ],
                  ),
                );
                if (constraints.maxWidth >= tableMinW) return grid;
                return SingleChildScrollView(scrollDirection: Axis.horizontal, child: grid);
              },
            ),
          ),
        ).animate().fadeIn(delay: 200.ms).slideY(begin: 0.04),
      ),
    ]);
  }

  Future<void> _sharePdfReport(BuildContext context, List<Map> cols, List<Map> rows) async {
    try {
      final doc = pw.Document(title: title);
      final headers = [for (final c in cols) '${c['label'] ?? ''}'];
      final dataRows = <List<String>>[
        for (final r in rows)
          r['_kind'] == 'group'
              ? [
                  '${r['_groupTitle'] ?? ''}',
                  for (var ci = 1; ci < cols.length; ci++) '',
                ]
              : [
                  for (final c in cols) _fmt(r[c['key']], c['type']),
                ],
      ];
      doc.addPage(
        pw.MultiPage(
          pageFormat: cols.length > 5 ? PdfPageFormat.a4.landscape : PdfPageFormat.a4,
          margin: const pw.EdgeInsets.all(24),
          build: (_) => [
            pw.Text('MEDIPORT PHARMA PVT. LTD.', style: pw.TextStyle(fontSize: 13, fontWeight: pw.FontWeight.bold)),
            pw.SizedBox(height: 2),
            pw.Text('$title · ${fmtDate(from)} – ${fmtDate(to)}', style: const pw.TextStyle(fontSize: 10, color: PdfColors.grey700)),
            pw.SizedBox(height: 10),
            pw.TableHelper.fromTextArray(
              headers: headers,
              data: dataRows,
              headerStyle: pw.TextStyle(fontSize: 8.5, fontWeight: pw.FontWeight.bold, color: PdfColors.white),
              headerDecoration: const pw.BoxDecoration(color: PdfColor.fromInt(0xFF059669)),
              cellStyle: const pw.TextStyle(fontSize: 8),
              cellAlignments: {
                for (var ci = 0; ci < cols.length; ci++)
                  if (cols[ci]['type'] == 'money' || cols[ci]['type'] == 'qty' || cols[ci]['type'] == 'num' || cols[ci]['type'] == 'pct' || cols[ci]['align'] == 'right')
                    ci: pw.Alignment.centerRight,
              },
              columnWidths: {
                for (var ci = 0; ci < cols.length; ci++)
                  if (_isFitCol(cols[ci])) ci: const pw.IntrinsicColumnWidth(),
              },
            ),
          ],
        ),
      );
      final bytes = await doc.save();
      final slug = title.replaceAll(RegExp(r'[^A-Za-z0-9]+'), '_');
      final sharedDirectly = await sharePdfFile(
        bytes,
        filename: '$slug.pdf',
        subject: title,
      );
      if (!sharedDirectly && context.mounted) {
        toast(context, 'PDF downloaded — attach in WhatsApp (browser share sheet unavailable on this device)');
      }
    } catch (e) {
      if (context.mounted) toast(context, friendlyError(e), error: true);
    }
  }
}

class _BarChart extends StatelessWidget {
  const _BarChart({required this.points});
  final List<Map> points;
  @override
  Widget build(BuildContext context) {
    final maxY = points.fold<double>(0, (m, p) => ((p['value'] as num?) ?? 0).toDouble() > m ? ((p['value'] as num?) ?? 0).toDouble() : m);
    return BarChart(
      BarChartData(
        maxY: maxY == 0 ? 1 : maxY * 1.15,
        gridData: FlGridData(show: true, drawVerticalLine: false, getDrawingHorizontalLine: (_) => const FlLine(color: AppColors.stroke, strokeWidth: 1)),
        borderData: FlBorderData(show: false),
        titlesData: FlTitlesData(
          leftTitles: const AxisTitles(),
          rightTitles: const AxisTitles(),
          topTitles: const AxisTitles(),
          bottomTitles: AxisTitles(
            sideTitles: SideTitles(
              showTitles: true,
              reservedSize: 34,
              getTitlesWidget: (v, _) {
                final i = v.toInt();
                if (i < 0 || i >= points.length) return const SizedBox();
                final s = '${points[i]['label']}';
                return Padding(padding: const EdgeInsets.only(top: 6), child: Text(s.length > 8 ? '${s.substring(0, 7)}…' : s, style: const TextStyle(fontSize: 9.5, color: AppColors.textMuted)));
              },
            ),
          ),
        ),
        barTouchData: BarTouchData(
          touchTooltipData: BarTouchTooltipData(
            getTooltipColor: (_) => AppColors.surfaceHigh,
            getTooltipItem: (g, _, r, _) => BarTooltipItem('${points[g.x]['label']}\n${inrCompact(r.toY)}', const TextStyle(fontWeight: FontWeight.w700, fontSize: 12)),
          ),
        ),
        barGroups: [
          for (var i = 0; i < points.length; i++)
            BarChartGroupData(x: i, barRods: [
              BarChartRodData(
                toY: ((points[i]['value'] as num?) ?? 0).toDouble(),
                width: 16,
                borderRadius: const BorderRadius.vertical(top: Radius.circular(6)),
                gradient: const LinearGradient(colors: [AppColors.accent, AppColors.primary], begin: Alignment.bottomCenter, end: Alignment.topCenter),
              ),
            ]),
        ],
      ),
      duration: const Duration(milliseconds: 900),
      curve: Curves.easeOutCubic,
    );
  }
}
