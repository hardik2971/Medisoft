import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/utils/pdf_share.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

enum _IncentiveFilter { advance, cash, pending }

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
  _IncentiveFilter? _filter;
  final Set<String> _collapsed = {};
  Future<({Map<String, dynamic> report, List<DoctorSettlement> settlements})>? _future;

  double _r0(double v) => v.roundToDouble();

  @override
  void initState() {
    super.initState();
    _load();
  }

  void _load() {
    final scope = ref.read(scopeMrIdProvider);
    final repo = ref.read(repoProvider);
    setState(() {
      _future = Future.wait([
        repo.report('doctorIncentive', from: _from, to: _to, mrId: scope ?? _mrId),
        repo.doctorSettlementsInRange(_from, _to),
      ]).then((res) => (
            report: res[0] as Map<String, dynamic>,
            settlements: res[1] as List<DoctorSettlement>,
          ));
    });
  }

  List<Map<String, dynamic>> _mergeDoctors(
    Map<String, dynamic> report,
    List<DoctorSettlement> settlements,
    List<Doctor> allDoctorsMeta,
    List<Party> allParties,
  ) {
    final activeMr = ref.read(scopeMrIdProvider) ?? _mrId;
    final partyById = {for (final p in allParties) p.id: p};
    final doctorMetaById = {for (final d in allDoctorsMeta) d.id: d};
    Set<String>? allowedDrIds;
    if (activeMr != null && activeMr.isNotEmpty) {
      allowedDrIds = {};
      for (final d in allDoctorsMeta) {
        final partyIds = <String>{
          if (d.relatedPartyId.isNotEmpty) d.relatedPartyId,
          ...d.relatedPartyIds,
        };
        if (partyIds.any((pid) => partyById[pid]?.mrId == activeMr)) {
          allowedDrIds.add(d.id);
        }
      }
      for (final p in allParties) {
        if (p.mrId == activeMr && p.relatedDoctorId.isNotEmpty) {
          allowedDrIds.add(p.relatedDoctorId);
        }
      }
    }

    final advByDr = <String, double>{};
    final cashByDr = <String, double>{};
    final drMetaById = <String, DoctorSettlement>{};
    for (final s in settlements) {
      if (s.doctorId.isEmpty || s.amount <= 0) continue;
      drMetaById[s.doctorId] = s;
      if (s.isAdvance) {
        advByDr[s.doctorId] = _r0((advByDr[s.doctorId] ?? 0) + s.amount);
      } else {
        cashByDr[s.doctorId] = _r0((cashByDr[s.doctorId] ?? 0) + s.amount);
      }
    }

    final merged = <Map<String, dynamic>>[];
    final seenIds = <String>{};
    for (final raw in List<Map>.from(report['doctors'] ?? const [])) {
      final d = Map<String, dynamic>.from(raw);
      final id = '${d['drId'] ?? ''}';
      seenIds.add(id);
      final earned = _r0((d['incentive'] as num?)?.toDouble() ?? 0);
      final adv = advByDr[id] ?? 0;
      final cash = cashByDr[id] ?? 0;
      final pending = _r0(earned - cash - adv);
      d['incentive'] = earned;
      d['advancePaid'] = adv;
      d['cashPaid'] = cash;
      d['pendingCash'] = pending.abs() > 0.01 ? pending : 0.0;
      merged.add(d);
    }

    // Include doctors who have advance or cash settlements in this range even if 0 sales in range.
    for (final id in {...advByDr.keys, ...cashByDr.keys}) {
      if (seenIds.contains(id)) continue;
      if (allowedDrIds != null && !allowedDrIds.contains(id)) continue;
      final sample = drMetaById[id]!;
      final drMeta = doctorMetaById[id];
      merged.add({
        'drId': id,
        'drName': drMeta != null && drMeta.name.isNotEmpty
            ? drMeta.name
            : (sample.doctorName.isNotEmpty ? sample.doctorName : 'Doctor'),
        'drArea': drMeta?.areaName ?? '',
        'billCount': 0,
        'parties': const <Map>[],
        'sales': 0.0,
        'pct': 0.0,
        'incentive': 0.0,
        'products': const <Map>[],
        'advancePaid': advByDr[id] ?? 0,
        'cashPaid': cashByDr[id] ?? 0,
        'pendingCash': _r0(-(advByDr[id] ?? 0) - (cashByDr[id] ?? 0)),
      });
    }

    return merged;
  }

  String _fmtQty(dynamic v) {
    final qNum = (v as num?)?.toDouble() ?? 0;
    return qNum == qNum.roundToDouble() ? '${qNum.toInt()}' : qNum.toStringAsFixed(2);
  }

  String _pdfRs(double v) => 'Rs. ${v.round()}';

  Future<void> _shareDoctorsPdf(
    BuildContext context,
    List<Map<String, dynamic>> doctors, {
    required String heading,
    required String filename,
  }) async {
    try {
      final doc = pw.Document(title: heading);
      final widgets = <pw.Widget>[
        pw.Text('MEDIPORT PHARMA PVT. LTD.', style: pw.TextStyle(fontSize: 13, fontWeight: pw.FontWeight.bold)),
        pw.SizedBox(height: 2),
        pw.Text('$heading · ${fmtDate(_from)} – ${fmtDate(_to)}', style: const pw.TextStyle(fontSize: 9.5, color: PdfColors.grey700)),
        pw.SizedBox(height: 10),
      ];

      double grandSales = 0;
      double grandInc = 0;
      for (final d in doctors) {
        final drName = '${d['drName'] ?? 'Doctor'}';
        final drArea = '${d['drArea'] ?? ''}';
        final sales = (d['sales'] as num?)?.toDouble() ?? 0;
        final inc = (d['incentive'] as num?)?.toDouble() ?? 0;
        final billCount = (d['billCount'] as num?)?.toInt() ?? 0;
        grandSales += sales;
        grandInc += inc;

        widgets.add(
          pw.Container(
            padding: const pw.EdgeInsets.symmetric(horizontal: 8, vertical: 6),
            decoration: const pw.BoxDecoration(color: PdfColor.fromInt(0xFFECFDF5)),
            child: pw.Row(
              mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
              children: [
                pw.Text(
                  '$drName${drArea.isNotEmpty ? ' ($drArea)' : ''} · $billCount bills',
                  style: pw.TextStyle(fontSize: 10.5, fontWeight: pw.FontWeight.bold, color: const PdfColor.fromInt(0xFF065F46)),
                ),
                pw.Text(
                  'Incentive: ${_pdfRs(inc)}',
                  style: pw.TextStyle(fontSize: 10.5, fontWeight: pw.FontWeight.bold, color: const PdfColor.fromInt(0xFF065F46)),
                ),
              ],
            ),
          ),
        );

        final parties = List<Map>.from(d['parties'] ?? const []);
        final hasPartyProds = parties.any((pa) => (pa['products'] as List?)?.isNotEmpty == true);
        if (hasPartyProds) {
          for (final pa in parties) {
            final pProds = List<Map>.from(pa['products'] ?? const []);
            if (pProds.isEmpty) continue;
            final paName = '${pa['partyName'] ?? ''}';
            final paInc = (pa['incentive'] as num?)?.toDouble() ?? 0;
            widgets.add(
              pw.Padding(
                padding: const pw.EdgeInsets.only(top: 6, bottom: 2, left: 4),
                child: pw.Text(
                  paName,
                  style: pw.TextStyle(fontSize: 9.5, fontWeight: pw.FontWeight.bold, color: const PdfColor.fromInt(0xFF047857)),
                ),
              ),
            );
            widgets.add(
              pw.TableHelper.fromTextArray(
                headers: const ['Product', 'Qty', 'Incentive'],
                data: [
                  for (final p in pProds)
                    [
                      '${p['productName'] ?? ''}',
                      _fmtQty(p['qty']),
                      _pdfRs((p['incentive'] as num?)?.toDouble() ?? 0),
                    ],
                  ['$paName Total', '', _pdfRs(paInc)],
                ],
                headerStyle: pw.TextStyle(fontSize: 8, fontWeight: pw.FontWeight.bold, color: PdfColors.grey800),
                headerDecoration: const pw.BoxDecoration(color: PdfColors.grey200),
                cellStyle: const pw.TextStyle(fontSize: 8.5),
                cellAlignments: {1: pw.Alignment.centerRight, 2: pw.Alignment.centerRight},
              ),
            );
          }
          widgets.add(
            pw.Container(
              padding: const pw.EdgeInsets.symmetric(horizontal: 8, vertical: 5),
              margin: const pw.EdgeInsets.only(top: 4, bottom: 10),
              decoration: const pw.BoxDecoration(color: PdfColor.fromInt(0xFFD1FAE5)),
              child: pw.Row(
                mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
                children: [
                  pw.Text('Grand Total ($drName)', style: pw.TextStyle(fontSize: 9.5, fontWeight: pw.FontWeight.bold)),
                  pw.Text(_pdfRs(inc), style: pw.TextStyle(fontSize: 9.5, fontWeight: pw.FontWeight.bold)),
                ],
              ),
            ),
          );
        } else {
          final prods = List<Map>.from(d['products'] ?? const []);
          widgets.add(
            pw.Padding(
              padding: const pw.EdgeInsets.only(top: 4, bottom: 10),
              child: pw.TableHelper.fromTextArray(
                headers: const ['Product', 'Qty', 'Sales', 'Incentive'],
                data: [
                  for (final p in prods)
                    [
                      '${p['productName'] ?? ''}',
                      _fmtQty(p['qty']),
                      _pdfRs((p['taxable'] as num?)?.toDouble() ?? 0),
                      _pdfRs((p['incentive'] as num?)?.toDouble() ?? 0),
                    ],
                ],
                headerStyle: pw.TextStyle(fontSize: 8, fontWeight: pw.FontWeight.bold, color: PdfColors.grey800),
                headerDecoration: const pw.BoxDecoration(color: PdfColors.grey200),
                cellStyle: const pw.TextStyle(fontSize: 8.5),
                cellAlignments: {1: pw.Alignment.centerRight, 2: pw.Alignment.centerRight, 3: pw.Alignment.centerRight},
              ),
            ),
          );
        }
      }

      if (doctors.length > 1) {
        widgets.add(
          pw.Container(
            padding: const pw.EdgeInsets.all(8),
            decoration: const pw.BoxDecoration(color: PdfColor.fromInt(0xFF059669)),
            child: pw.Row(
              mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
              children: [
                pw.Text('Total Sales: ${_pdfRs(grandSales)}', style: pw.TextStyle(fontSize: 10, fontWeight: pw.FontWeight.bold, color: PdfColors.white)),
                pw.Text('Total Incentive: ${_pdfRs(grandInc)}', style: pw.TextStyle(fontSize: 10, fontWeight: pw.FontWeight.bold, color: PdfColors.white)),
              ],
            ),
          ),
        );
      }

      doc.addPage(
        pw.MultiPage(
          pageFormat: PdfPageFormat.a4,
          margin: const pw.EdgeInsets.all(24),
          build: (_) => widgets,
        ),
      );
      final bytes = await doc.save();
      final sharedDirectly = await sharePdfFile(
        bytes,
        filename: filename,
        subject: heading,
      );
      if (!sharedDirectly && context.mounted) {
        toast(context, 'PDF downloaded — attach in WhatsApp (browser share sheet unavailable on this device)');
      }
    } catch (e) {
      if (context.mounted) toast(context, friendlyError(e), error: true);
    }
  }

  void _shareAll(BuildContext context, List<Map<String, dynamic>> doctors) => _shareDoctorsPdf(
        context,
        doctors,
        heading: 'Doctor Incentive Report',
        filename: 'Doctor_Incentive_Report.pdf',
      );

  void _shareOne(BuildContext context, Map<String, dynamic> d) {
    final name = '${d['drName'] ?? 'Doctor'}';
    final slug = name.replaceAll(RegExp(r'[^A-Za-z0-9]+'), '_');
    _shareDoctorsPdf(
      context,
      [d],
      heading: '$name Incentive',
      filename: '${slug}_Incentive.pdf',
    );
  }

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final users = me?.canSeeAll == true ? (ref.watch(usersProvider).valueOrNull ?? const <AppUser>[]) : const <AppUser>[];
    final allDoctorsMeta = ref.watch(doctorsProvider).valueOrNull ?? const <Doctor>[];
    final allParties = ref.watch(partiesProvider).valueOrNull ?? const <Party>[];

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
        FutureBuilder<({Map<String, dynamic> report, List<DoctorSettlement> settlements})>(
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
            final merged = _mergeDoctors(
              s.data?.report ?? const <String, dynamic>{},
              s.data?.settlements ?? const <DoctorSettlement>[],
              allDoctorsMeta,
              allParties,
            );
            final searched = merged.where((d) {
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

            final advCount = searched.where((d) => ((d['advancePaid'] as num?)?.toDouble() ?? 0) > 0.01).length;
            final cashCount = searched.where((d) => ((d['cashPaid'] as num?)?.toDouble() ?? 0) > 0.01).length;
            final pendingCount = searched.where((d) => ((d['pendingCash'] as num?)?.toDouble() ?? 0) > 0.01).length;

            final doctors = searched.where((d) {
              final adv = (d['advancePaid'] as num?)?.toDouble() ?? 0;
              final cash = (d['cashPaid'] as num?)?.toDouble() ?? 0;
              final pend = (d['pendingCash'] as num?)?.toDouble() ?? 0;
              switch (_filter) {
                case _IncentiveFilter.advance:
                  return adv > 0.01;
                case _IncentiveFilter.cash:
                  return cash > 0.01;
                case _IncentiveFilter.pending:
                  return pend > 0.01;
                case null:
                  return true;
              }
            }).toList();

            final totalIncentive = doctors.fold<double>(0, (sum, d) => sum + ((d['incentive'] as num?)?.toDouble() ?? 0));
            final totalSales = doctors.fold<double>(0, (sum, d) => sum + ((d['sales'] as num?)?.toDouble() ?? 0));
            final totalAdv = doctors.fold<double>(0, (sum, d) => sum + ((d['advancePaid'] as num?)?.toDouble() ?? 0));
            final totalCash = doctors.fold<double>(0, (sum, d) => sum + ((d['cashPaid'] as num?)?.toDouble() ?? 0));
            final totalPending = doctors.fold<double>(0, (sum, d) => sum + ((d['pendingCash'] as num?)?.toDouble() ?? 0));

            final heroLabel = switch (_filter) {
              _IncentiveFilter.advance => 'Advance payment',
              _IncentiveFilter.cash => 'Cash payment',
              _IncentiveFilter.pending => 'Pending cash',
              null => 'Total doctor incentive',
            };
            final heroValue = switch (_filter) {
              _IncentiveFilter.advance => totalAdv,
              _IncentiveFilter.cash => totalCash,
              _IncentiveFilter.pending => totalPending,
              null => totalIncentive,
            };

            final allCollapsed = doctors.isNotEmpty && doctors.every((d) => _collapsed.contains('${d['drId']}'));

            return SliverList.list(children: [
              SizedBox(
                height: 42,
                child: ListView(
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  children: [
                    ChoiceChip(
                      label: Text('All (${searched.length})'),
                      selected: _filter == null,
                      onSelected: (_) => setState(() => _filter = null),
                    ),
                    const SizedBox(width: 8),
                    ChoiceChip(
                      label: Text('Advance Payment ($advCount)'),
                      selected: _filter == _IncentiveFilter.advance,
                      onSelected: (sel) => setState(() => _filter = sel ? _IncentiveFilter.advance : null),
                    ),
                    const SizedBox(width: 8),
                    ChoiceChip(
                      label: Text('Cash payment ($cashCount)'),
                      selected: _filter == _IncentiveFilter.cash,
                      onSelected: (sel) => setState(() => _filter = sel ? _IncentiveFilter.cash : null),
                    ),
                    const SizedBox(width: 8),
                    ChoiceChip(
                      label: Text('Pending cash ($pendingCount)'),
                      selected: _filter == _IncentiveFilter.pending,
                      onSelected: (sel) => setState(() => _filter = sel ? _IncentiveFilter.pending : null),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 8),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                child: Container(
                  padding: const EdgeInsets.all(18),
                  decoration: BoxDecoration(gradient: AppColors.violetGradient, borderRadius: BorderRadius.circular(24)),
                  child: Row(children: [
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(heroLabel, style: const TextStyle(color: Colors.white70, fontSize: 12.5)),
                        const SizedBox(height: 2),
                        AnimatedCounter(
                          value: heroValue,
                          currency: true,
                          style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w800, color: Colors.white),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          '${doctors.length} ${doctors.length == 1 ? 'doctor' : 'doctors'} · Sales ${inr(totalSales)} · Adv ${inrCompact(totalAdv)} · Paid ${inrCompact(totalCash)} · Pending ${inrCompact(totalPending)}',
                          style: const TextStyle(color: Colors.white70, fontSize: 11.5),
                        ),
                      ]),
                    ),
                    Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                      IconButton.filled(
                        style: IconButton.styleFrom(backgroundColor: Colors.white24),
                        tooltip: 'Share PDF report',
                        icon: const Icon(Icons.picture_as_pdf_rounded, color: Colors.white),
                        onPressed: doctors.isEmpty ? null : () => _shareAll(context, doctors),
                      ),
                      const SizedBox(height: 4),
                      if (doctors.isNotEmpty)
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
              if (doctors.isEmpty)
                const Padding(
                  padding: EdgeInsets.only(top: 24),
                  child: EmptyState(icon: Icons.volunteer_activism_outlined, title: 'No doctor data matches this filter'),
                ),
              for (final (i, d) in doctors.indexed)
                () {
                  final drId = '${d['drId'] ?? ''}';
                  return _DoctorIncentiveCard(
                    doctor: d,
                    filter: _filter,
                    expanded: !_collapsed.contains(drId),
                    onToggle: () => setState(() {
                      if (_collapsed.contains(drId)) {
                        _collapsed.remove(drId);
                      } else {
                        _collapsed.add(drId);
                      }
                    }),
                    onShare: () => _shareOne(context, d),
                  ).stagger(i);
                }(),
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
    required this.filter,
    required this.expanded,
    required this.onToggle,
    required this.onShare,
  });

  final Map<String, dynamic> doctor;
  final _IncentiveFilter? filter;
  final bool expanded;
  final VoidCallback onToggle;
  final VoidCallback onShare;

  @override
  Widget build(BuildContext context) {
    final name = '${doctor['drName'] ?? 'Doctor'}';
    final area = '${doctor['drArea'] ?? ''}';
    final sales = (doctor['sales'] as num?)?.toDouble() ?? 0;
    final incentive = (doctor['incentive'] as num?)?.toDouble() ?? 0;
    final adv = (doctor['advancePaid'] as num?)?.toDouble() ?? 0;
    final cash = (doctor['cashPaid'] as num?)?.toDouble() ?? 0;
    final pending = (doctor['pendingCash'] as num?)?.toDouble() ?? 0;
    final pct = (doctor['pct'] as num?)?.toDouble() ?? 0;
    final isBiz = '${doctor['rewardMode'] ?? ''}' == 'biz';
    final billCount = (doctor['billCount'] as num?)?.toInt() ?? 0;
    final parties = List<Map>.from(doctor['parties'] ?? const []);
    final products = List<Map>.from(doctor['products'] ?? const []);

    final mainValue = switch (filter) {
      _IncentiveFilter.advance => adv,
      _IncentiveFilter.cash => cash,
      _IncentiveFilter.pending => pending,
      null => incentive,
    };
    final mainColor = switch (filter) {
      _IncentiveFilter.advance => AppColors.violet,
      _IncentiveFilter.cash => AppColors.primaryDeep,
      _IncentiveFilter.pending => AppColors.danger,
      null => incentive >= 0 ? AppColors.primaryDeep : AppColors.danger,
    };

    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      child: GlassCard(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          InkWell(
            onTap: onToggle,
            borderRadius: BorderRadius.circular(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Avatar(name: name, size: 36),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5),
                      ),
                    ),
                    IconButton(
                      visualDensity: VisualDensity.compact,
                      tooltip: 'Share',
                      icon: const Icon(Icons.share_rounded, size: 18, color: AppColors.primaryDeep),
                      onPressed: onShare,
                    ),
                    Icon(expanded ? Icons.expand_less_rounded : Icons.expand_more_rounded, color: AppColors.textMuted),
                  ],
                ),
                const SizedBox(height: 6),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    Expanded(
                      child: Text(
                        '${area.isNotEmpty ? '$area · ' : ''}${parties.length} ${parties.length == 1 ? 'party' : 'parties'} · $billCount ${billCount == 1 ? 'bill' : 'bills'}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(color: AppColors.textMuted, fontSize: 12),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        Text(
                          inrCompact(mainValue.round()),
                          style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5, color: mainColor, fontFeatures: const [FontFeature.tabularFigures()]),
                        ),
                        Text(
                          isBiz ? 'Biz (Excl. GST) · ${inrCompact(sales)}' : 'Sales ${inrCompact(sales)} · ${pct.toStringAsFixed(1)}%',
                          style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5),
                        ),
                      ],
                    ),
                  ],
                ),
              ],
            ),
          ),
          if (adv > 0.01 || cash > 0.01 || pending.abs() > 0.01) ...[
            const SizedBox(height: 8),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                if (adv > 0.01) Pill('Adv ${inrCompact(adv.round())}', color: AppColors.violet, icon: Icons.payments_outlined),
                if (cash > 0.01) Pill('Paid ${inrCompact(cash.round())}', color: AppColors.primaryDeep, icon: Icons.check_circle_outline_rounded),
                if (pending > 0.01) Pill('Pending ${inrCompact(pending.round())}', color: AppColors.danger, icon: Icons.schedule_rounded),
                if (pending < -0.01) Pill('Pending ${inrCompact(pending.round())}', color: AppColors.violet, icon: Icons.auto_fix_high_rounded),
              ],
            ),
          ],
          if (expanded && (parties.any((pa) => (pa['products'] as List?)?.isNotEmpty == true) || products.isNotEmpty)) ...[
            const Divider(height: 14),
            if (parties.any((pa) => (pa['products'] as List?)?.isNotEmpty == true)) ...[
              for (final pa in parties)
                if ((pa['products'] as List?)?.isNotEmpty == true)
                  () {
                    final paProds = List<Map>.from(pa['products'] ?? const []);
                    final paName = '${pa['partyName'] ?? ''}';
                    final paTotal = (pa['incentive'] as num?)?.toDouble() ?? 0;
                    final paQtyTotal = paProds.fold<double>(0, (s, p) => s + ((p['qty'] as num?)?.toDouble() ?? 0));
                    final paQtyStr = paQtyTotal == paQtyTotal.roundToDouble() ? '${paQtyTotal.toInt()}' : paQtyTotal.toStringAsFixed(2);
                    return Container(
                      margin: const EdgeInsets.only(bottom: 10),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: AppColors.line),
                      ),
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(12),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                              color: AppColors.primarySoft,
                              child: Text(
                                paName,
                                style: const TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w800,
                                  color: AppColors.primaryDeep,
                                ),
                              ),
                            ),
                            Table(
                              columnWidths: const {
                                0: FlexColumnWidth(3.1),
                                1: FlexColumnWidth(0.95),
                                2: FlexColumnWidth(1.65),
                              },
                              border: TableBorder.symmetric(
                                inside: BorderSide(color: AppColors.line.withValues(alpha: 0.7), width: 0.8),
                              ),
                              defaultVerticalAlignment: TableCellVerticalAlignment.middle,
                              children: [
                                const TableRow(
                                  decoration: BoxDecoration(color: Color(0xFFF1F5F9)),
                                  children: [
                                    Padding(
                                      padding: EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                                      child: Text('Product', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: AppColors.textMuted)),
                                    ),
                                    Padding(
                                      padding: EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                                      child: Text('Qty', textAlign: TextAlign.right, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: AppColors.textMuted)),
                                    ),
                                    Padding(
                                      padding: EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                                      child: Text('Amount', textAlign: TextAlign.right, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                                    ),
                                  ],
                                ),
                                for (var idx = 0; idx < paProds.length; idx++)
                                  () {
                                    final p = paProds[idx];
                                    final qNum = (p['qty'] as num?)?.toDouble() ?? 0;
                                    final q = qNum == qNum.roundToDouble() ? '${qNum.toInt()}' : qNum.toStringAsFixed(2);
                                    final pInc = (p['incentive'] as num?)?.toDouble() ?? 0;
                                    return TableRow(
                                      decoration: BoxDecoration(color: idx.isEven ? Colors.white : const Color(0xFFF8FAFC)),
                                      children: [
                                        Padding(
                                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                                          child: Text(
                                            '${p['productName'] ?? ''}',
                                            style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: AppColors.text),
                                          ),
                                        ),
                                        Padding(
                                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 7),
                                          child: Text(
                                            q,
                                            textAlign: TextAlign.right,
                                            style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: AppColors.textMuted, fontFeatures: [FontFeature.tabularFigures()]),
                                          ),
                                        ),
                                        Padding(
                                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                                          child: Text(
                                            inrCompact(pInc.round()),
                                            textAlign: TextAlign.right,
                                            style: TextStyle(
                                              fontSize: 12,
                                              fontWeight: FontWeight.w700,
                                              color: pInc >= 0 ? AppColors.text : AppColors.danger,
                                              fontFeatures: const [FontFeature.tabularFigures()],
                                            ),
                                          ),
                                        ),
                                      ],
                                    );
                                  }(),
                                TableRow(
                                  decoration: BoxDecoration(color: AppColors.primarySoft.withValues(alpha: 0.45)),
                                  children: [
                                    Padding(
                                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                                      child: Text(
                                        '$paName Total',
                                        style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep),
                                      ),
                                    ),
                                    Padding(
                                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 7),
                                      child: Text(
                                        paQtyStr,
                                        textAlign: TextAlign.right,
                                        style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep, fontFeatures: [FontFeature.tabularFigures()]),
                                      ),
                                    ),
                                    Padding(
                                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                                      child: Text(
                                        inrCompact(paTotal.round()),
                                        textAlign: TextAlign.right,
                                        style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w900, color: AppColors.primaryDeep, fontFeatures: [FontFeature.tabularFigures()]),
                                      ),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    );
                  }(),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                decoration: BoxDecoration(
                  color: AppColors.primarySoft.withValues(alpha: 0.75),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: AppColors.primary.withValues(alpha: 0.25)),
                ),
                child: Row(
                  children: [
                    const Expanded(
                      child: Text(
                        'Grand Total',
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w900,
                          color: AppColors.primaryDeep,
                        ),
                      ),
                    ),
                    Text(
                      inrCompact(incentive.round()),
                      style: const TextStyle(
                        fontSize: 13.5,
                        fontWeight: FontWeight.w900,
                        color: AppColors.primaryDeep,
                        fontFeatures: [FontFeature.tabularFigures()],
                      ),
                    ),
                  ],
                ),
              ),
            ] else ...[
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                decoration: BoxDecoration(color: AppColors.surfaceHigh, borderRadius: BorderRadius.circular(8)),
                child: const Row(children: [
                  Expanded(flex: 5, child: Text('Product', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted))),
                  Expanded(flex: 2, child: Text('Qty', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted))),
                  Expanded(flex: 3, child: Text('Sales', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.textMuted))),
                  Expanded(flex: 3, child: Text('Amount', textAlign: TextAlign.right, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep))),
                ]),
              ),
              const SizedBox(height: 4),
              for (var idx = 0; idx < products.length; idx++) ...[
                if (idx > 0) const Divider(height: 1, color: AppColors.line),
                () {
                  final p = products[idx];
                  final qNum = (p['qty'] as num?)?.toDouble() ?? 0;
                  final q = qNum == qNum.roundToDouble() ? '${qNum.toInt()}' : qNum.toStringAsFixed(2);
                  final pSales = (p['taxable'] as num?)?.toDouble() ?? 0;
                  final pInc = (p['incentive'] as num?)?.toDouble() ?? 0;
                  return Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                    child: Row(children: [
                      Expanded(flex: 5, child: Text('${p['productName'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12.5))),
                      Expanded(
                        flex: 2,
                        child: Text(q, textAlign: TextAlign.right, style: const TextStyle(fontSize: 12, color: AppColors.textMuted)),
                      ),
                      Expanded(
                        flex: 3,
                        child: Text(inrCompact(pSales), textAlign: TextAlign.right, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
                      ),
                      Expanded(
                        flex: 3,
                        child: Text(
                          inrCompact(pInc.round()),
                          textAlign: TextAlign.right,
                          style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: pInc >= 0 ? AppColors.primaryDeep : AppColors.danger),
                        ),
                      ),
                    ]),
                  );
                }(),
              ],
              if (parties.isNotEmpty) ...[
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
            ],
          ],
        ]),
      ),
    );
  }
}
