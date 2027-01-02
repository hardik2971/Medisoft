import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/providers.dart';

double _r2(double x) => (x * 100).roundToDouble() / 100;

({double withoutGst, double gstAmt}) calculateGstReverse({required double withGst, required int gstPct}) {
  if (withGst <= 0) return (withoutGst: 0, gstAmt: 0);
  final withoutGst = _r2(withGst / (1 + gstPct / 100));
  final gstAmt = _r2(withGst - withoutGst);
  return (withoutGst: withoutGst, gstAmt: gstAmt);
}

({
  double autoPtr,
  double ptr,
  double pts,
  double agencyMarginAmt,
  double drCutAmt,
  double aVal,
  double bVal,
  int totalQty,
  double schemeRate,
  double finalRate,
}) calculateSchemeRate({
  required double mrp,
  double retailDiscPct = 23.81,
  double? manualPtr,
  bool agencyMarginOn = false,
  double drCutPct = 0,
  double schemeDiscPct = 20,
  int buyQty = 10,
  int freeQty = 0,
}) {
  final safeBuy = buyQty < 1 ? 1 : buyQty;
  final safeFree = freeQty < 0 ? 0 : freeQty;
  final autoPtr = mrp > 0 ? _r2(mrp * (1 - retailDiscPct / 100)) : 0.0;
  final ptr = (manualPtr != null && manualPtr > 0) ? manualPtr : autoPtr;
  final pts = ptr > 0 ? _r2(ptr * 0.9) : 0.0;
  final agencyMarginAmt = agencyMarginOn && ptr > 0 ? ptr * 0.1 : 0.0;
  final drCutAmt = ptr > 0 ? ptr * (drCutPct / 100) : 0.0;
  final aVal = mrp > 0 ? mrp * (1 - schemeDiscPct / 100) : 0.0;
  final bVal = aVal * safeBuy;
  final totalQty = safeBuy + safeFree;
  final schemeRate = totalQty > 0 ? _r2(bVal / totalQty) : 0.0;
  final finalRate = _r2(schemeRate - drCutAmt - agencyMarginAmt);
  return (
    autoPtr: autoPtr,
    ptr: ptr,
    pts: pts,
    agencyMarginAmt: agencyMarginAmt,
    drCutAmt: drCutAmt,
    aVal: aVal,
    bVal: bVal,
    totalQty: totalQty,
    schemeRate: schemeRate,
    finalRate: finalRate,
  );
}

class CalculatorScreen extends ConsumerStatefulWidget {
  const CalculatorScreen({super.key});
  @override
  ConsumerState<CalculatorScreen> createState() => _CalculatorScreenState();
}

class _CalculatorScreenState extends ConsumerState<CalculatorScreen> {
  int _tab = 0; // 0 = GST Calc, 1 = Scheme Calc

  // GST Calculator state
  final _withGstCtrl = TextEditingController();
  int _gstPct = 5;

  // Scheme Calculator state
  final _mrpCtrl = TextEditingController();
  final _retailDiscCtrl = TextEditingController(text: '23.81');
  final _ptrManualCtrl = TextEditingController();
  bool _agencyOn = false;
  final _drCutCtrl = TextEditingController(text: '0');
  final _buyQtyCtrl = TextEditingController(text: '10');
  final _freeQtyCtrl = TextEditingController(text: '0');

  @override
  void dispose() {
    for (final c in [
      _withGstCtrl,
      _mrpCtrl,
      _retailDiscCtrl,
      _ptrManualCtrl,
      _drCutCtrl,
      _buyQtyCtrl,
      _freeQtyCtrl,
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final sc = ref.watch(saleControlsProvider).valueOrNull;
    final allowed = sc?.canUseCalculator(me) ?? (me?.isAdmin == true);

    return PremiumPage(
      title: 'Calculator',
      subtitle: 'GST reverse & Scheme final rate',
      slivers: [
        if (!allowed)
          const SliverFillRemaining(
            hasScrollBody: false,
            child: EmptyState(
              icon: Icons.lock_outline_rounded,
              title: 'Calculator not enabled',
              message: 'Ask Admin to enable Calculator access under Salesman permissions.',
            ),
          )
        else
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
            sliver: SliverList.list(children: [
              GlassCard(
                padding: const EdgeInsets.all(6),
                child: Row(children: [
                  Expanded(
                    child: _TabPill(
                      icon: Icons.calculate_rounded,
                      label: 'GST Calc (5% / 18%)',
                      selected: _tab == 0,
                      accent: AppColors.primaryDeep,
                      onTap: () => setState(() => _tab = 0),
                    ),
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: _TabPill(
                      icon: Icons.percent_rounded,
                      label: 'Scheme & Rate Calc',
                      selected: _tab == 1,
                      accent: AppColors.violet,
                      onTap: () => setState(() => _tab = 1),
                    ),
                  ),
                ]),
              ),
              const SizedBox(height: 14),
              if (_tab == 0) _buildGstCalc() else _buildSchemeCalc(),
            ]),
          ),
      ],
    );
  }

  Widget _buildGstCalc() {
    final withGst = double.tryParse(_withGstCtrl.text.trim()) ?? 0;
    final res = calculateGstReverse(withGst: withGst, gstPct: _gstPct);

    return GlassCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            const Text('Select GST Slab', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
            Wrap(
              spacing: 6,
              children: [
                for (final g in const [5, 18, 12, 28])
                  ChoiceChip(
                    label: Text('$g%'),
                    selected: _gstPct == g,
                    onSelected: (_) => setState(() => _gstPct = g),
                    visualDensity: VisualDensity.compact,
                  ),
              ],
            ),
          ],
        ),
        const SizedBox(height: 14),
        TextField(
          controller: _withGstCtrl,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          onChanged: (_) => setState(() {}),
          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800, fontFeatures: [FontFeature.tabularFigures()]),
          decoration: InputDecoration(
            labelText: 'Rate WITH $_gstPct% GST (₹)',
            hintText: 'e.g. 105 or 118',
            prefixIcon: const Icon(Icons.currency_rupee_rounded, size: 20),
            suffixIcon: _withGstCtrl.text.isEmpty
                ? null
                : IconButton(icon: const Icon(Icons.clear_rounded, size: 18), onPressed: () => setState(() => _withGstCtrl.clear())),
          ),
        ),
        const SizedBox(height: 16),
        Row(children: [
          Expanded(
            child: Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: AppColors.primarySoft,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: AppColors.primary.withValues(alpha: 0.3)),
              ),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Text('Without GST Rate', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppColors.textMuted)),
                const SizedBox(height: 4),
                Text(
                  withGst > 0 ? inr(res.withoutGst) : '—',
                  style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900, color: AppColors.primaryDeep, fontFeatures: [FontFeature.tabularFigures()]),
                ),
              ]),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: AppColors.surfaceHigh,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: AppColors.line),
              ),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('GST ($_gstPct%) Included', style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppColors.textMuted)),
                const SizedBox(height: 4),
                Text(
                  withGst > 0 ? inr(res.gstAmt) : '—',
                  style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: AppColors.text, fontFeatures: [FontFeature.tabularFigures()]),
                ),
              ]),
            ),
          ),
        ]),
      ]),
    );
  }

  Widget _buildSchemeCalc() {
    final mrp = double.tryParse(_mrpCtrl.text.trim()) ?? 0;
    final retailDisc = (double.tryParse(_retailDiscCtrl.text.trim()) ?? 23.81).clamp(0.0, 99.9);
    final manualPtr = double.tryParse(_ptrManualCtrl.text.trim());
    final drCut = (double.tryParse(_drCutCtrl.text.trim()) ?? 0).clamp(0.0, 100.0);
    const schemeDisc = 20.0;
    final buyQty = int.tryParse(_buyQtyCtrl.text.trim()) ?? 10;
    final freeQty = int.tryParse(_freeQtyCtrl.text.trim()) ?? 0;

    final res = calculateSchemeRate(
      mrp: mrp,
      retailDiscPct: retailDisc,
      manualPtr: manualPtr,
      agencyMarginOn: _agencyOn,
      drCutPct: drCut,
      schemeDiscPct: schemeDisc,
      buyQty: buyQty,
      freeQty: freeQty,
    );

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      GlassCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(
              child: _numField(
                controller: _mrpCtrl,
                label: 'MRP (₹)',
                hint: 'e.g. 210',
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: _numField(
                controller: _retailDiscCtrl,
                label: 'Retail Disc %',
                hint: '23.81',
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: _numField(
                controller: _ptrManualCtrl,
                label: 'PTR Override',
                hint: mrp > 0 ? res.autoPtr.toStringAsFixed(2) : 'Auto',
              ),
            ),
          ]),
          const SizedBox(height: 10),
          Row(children: [
            Expanded(
              child: _miniStatBox('PTR', mrp > 0 ? inr(res.ptr) : '—', AppColors.primaryDeep, const Color(0xFFEFF6FF)),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: _miniStatBox('PTS (PTR − 10%)', mrp > 0 ? inr(res.pts) : '—', AppColors.text, AppColors.surfaceHigh),
            ),
          ]),
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: const Color(0xFFFFFBEB),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0xFFFDE68A)),
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('Agency Margin (10% on PTR)', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: Color(0xFF92400E))),
                  Text(
                    _agencyOn && mrp > 0 ? 'Deducting ${inr(_r2(res.agencyMarginAmt))}' : 'No agency margin deducted',
                    style: const TextStyle(fontSize: 11, color: Color(0xFFB45309)),
                  ),
                ]),
                SegmentedButton<bool>(
                  style: ButtonStyle(visualDensity: VisualDensity.compact),
                  segments: const [
                    ButtonSegment(value: false, label: Text('No')),
                    ButtonSegment(value: true, label: Text('Yes')),
                  ],
                  selected: {_agencyOn},
                  onSelectionChanged: (s) => setState(() => _agencyOn = s.first),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              const Text('DR Cut % (on PTR)', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800)),
              Text(
                mrp > 0 ? '${drCut.toStringAsFixed(drCut % 1 == 0 ? 0 : 1)}% = ${inr(_r2(res.drCutAmt))}' : '0%',
                style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: AppColors.primaryDeep),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              for (final pct in const [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50])
                ChoiceChip(
                  label: Text('$pct%'),
                  selected: (_drCutCtrl.text.trim() == '$pct'),
                  visualDensity: VisualDensity.compact,
                  onSelected: (_) => setState(() => _drCutCtrl.text = '$pct'),
                ),
              SizedBox(
                width: 82,
                child: TextField(
                  controller: _drCutCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  onChanged: (_) => setState(() {}),
                  textAlign: TextAlign.center,
                  style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800),
                  decoration: const InputDecoration(
                    isDense: true,
                    contentPadding: EdgeInsets.symmetric(horizontal: 8, vertical: 8),
                    labelText: 'Custom %',
                  ),
                ),
              ),
            ],
          ),
        ]),
      ),
      const SizedBox(height: 12),
      GlassCard(
        borderColor: AppColors.violet.withValues(alpha: 0.35),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              const Flexible(
                child: Text('Scheme (Buy + Free & MRP Disc %)', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: AppColors.violet)),
              ),
              Wrap(
                spacing: 6,
                children: [
                  for (final pair in const [(10, 1), (10, 2), (10, 3)])
                    ChoiceChip(
                      label: Text('${pair.$1}+${pair.$2}'),
                      selected: buyQty == pair.$1 && freeQty == pair.$2,
                      visualDensity: VisualDensity.compact,
                      onSelected: (_) => setState(() {
                        _buyQtyCtrl.text = '${pair.$1}';
                        _freeQtyCtrl.text = '${pair.$2}';
                      }),
                    ),
                ],
              ),
            ],
          ),
          const SizedBox(height: 12),
          Row(children: [
            Expanded(
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                decoration: BoxDecoration(
                  color: AppColors.violet.withValues(alpha: 0.08),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: AppColors.violet.withValues(alpha: 0.25)),
                ),
                child: const Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('MRP Disc % (Fix)', style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w600, color: AppColors.textMuted)),
                  SizedBox(height: 1),
                  Text('20%', style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w900, color: AppColors.violet, fontFeatures: [FontFeature.tabularFigures()])),
                ]),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(child: _numField(controller: _buyQtyCtrl, label: 'Buy Qty', hint: '10', isInt: true)),
            const SizedBox(width: 10),
            Expanded(child: _numField(controller: _freeQtyCtrl, label: 'Free Qty', hint: '0', isInt: true)),
          ]),
          const SizedBox(height: 12),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
            decoration: BoxDecoration(
              color: AppColors.violet.withValues(alpha: 0.08),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Wrap(
              spacing: 12,
              runSpacing: 4,
              children: [
                Text('A = MRP − 20% = ${inr(_r2(res.aVal))}', style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppColors.violet)),
                Text('B = A × ${buyQty < 1 ? 1 : buyQty} = ${inr(_r2(res.bVal))}', style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppColors.violet)),
                Text('Scheme = B / ${res.totalQty} = ${inr(res.schemeRate)}', style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.violet)),
              ],
            ),
          ),
        ]),
      ),
      const SizedBox(height: 14),
      Container(
        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 16),
        decoration: BoxDecoration(gradient: AppColors.primaryGradient, borderRadius: BorderRadius.circular(20)),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Text('FINAL RATE', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, letterSpacing: 1.1, color: Colors.white70)),
                const SizedBox(height: 3),
                Text(
                  '${inr(res.schemeRate)} − ${inr(_r2(res.drCutAmt))} (Cut)${_agencyOn ? ' − ${inr(_r2(res.agencyMarginAmt))} (Agency)' : ''}',
                  style: const TextStyle(fontSize: 12, color: Colors.white, fontWeight: FontWeight.w600),
                ),
              ]),
            ),
            const SizedBox(width: 12),
            Text(
              mrp > 0 ? inr(res.finalRate) : '—',
              style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w900, color: Colors.white, fontFeatures: [FontFeature.tabularFigures()]),
            ),
          ],
        ),
      ),
    ]);
  }

  Widget _numField({required TextEditingController controller, required String label, String? hint, bool isInt = false}) => TextField(
        controller: controller,
        keyboardType: TextInputType.numberWithOptions(decimal: !isInt),
        onChanged: (_) => setState(() {}),
        style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800, fontFeatures: [FontFeature.tabularFigures()]),
        decoration: InputDecoration(
          labelText: label,
          hintText: hint,
          isDense: true,
          contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 11),
        ),
      );

  Widget _miniStatBox(String label, String val, Color color, Color bg) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: AppColors.line),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w700, color: AppColors.textMuted)),
          const SizedBox(height: 2),
          Text(val, style: TextStyle(fontSize: 15, fontWeight: FontWeight.w900, color: color, fontFeatures: [FontFeature.tabularFigures()])),
        ]),
      );
}

class _TabPill extends StatelessWidget {
  const _TabPill({required this.icon, required this.label, required this.selected, required this.accent, required this.onTap});
  final IconData icon;
  final String label;
  final bool selected;
  final Color accent;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 8),
          decoration: BoxDecoration(
            color: selected ? accent.withValues(alpha: 0.12) : Colors.transparent,
            borderRadius: BorderRadius.circular(12),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(icon, size: 16, color: selected ? accent : AppColors.textMuted),
              const SizedBox(width: 6),
              Flexible(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: selected ? accent : AppColors.textMuted),
                ),
              ),
            ],
          ),
        ),
      );
}
