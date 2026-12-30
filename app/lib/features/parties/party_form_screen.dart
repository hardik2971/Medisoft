import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

/// Add new billing party: name, contact, address, area, discount, GST no, PAN no, DL no 1/2,
/// rate (Net / Retail). On edit the party name is locked (spec: "Edit party – not party name").
class PartyFormScreen extends ConsumerStatefulWidget {
  const PartyFormScreen({super.key, this.id});
  final String? id;
  @override
  ConsumerState<PartyFormScreen> createState() => _PartyFormScreenState();
}

class _PartyFormScreenState extends ConsumerState<PartyFormScreen> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _contact = TextEditingController();
  final _mobile = TextEditingController();
  final _address = TextEditingController();
  final _disc = TextEditingController();
  final _gst = TextEditingController();
  final _pan = TextEditingController();
  final _dl1 = TextEditingController();
  final _dl2 = TextEditingController();
  final _scheme = TextEditingController();
  Area? _area;
  Doctor? _doctor;
  RateType _rate = RateType.net;
  String _type = 'Medical';
  String _taxCategory = 'retail_party';
  Party? _orig;
  bool _busy = false;

  bool get _isEdit => widget.id != null;

  void _fill(Party p, List<Doctor> doctors) {
    _orig = p;
    _name.text = p.name;
    _contact.text = p.contactPerson;
    _mobile.text = p.mobile;
    _address.text = p.address;
    _disc.text = p.discountPct == 0 ? '' : '${p.discountPct}';
    _gst.text = p.gstNo;
    _pan.text = p.panNo;
    _dl1.text = p.dlNo1;
    _dl2.text = p.dlNo2;
    _rate = p.rateType;
    _scheme.text = p.scheme;
    _customScheme = p.scheme.isNotEmpty && !_schemePresets.contains(_normScheme(p.scheme));
    _type = p.partyType;
    _taxCategory = p.gstNo.trim().isNotEmpty ? 'tax_party' : p.taxCategory;
    _area = p.areaId.isEmpty ? null : Area(id: p.areaId, name: p.areaName);
    _doctor = doctors.where((d) => d.id == p.relatedDoctorId).firstOrNull;
  }

  /// "10 + 1" → "10+1"; anything that isn't a valid buy+free scheme is stored as typed (trimmed).
  static String _normScheme(String s) {
    final p = parseScheme(s);
    return p == null ? s.trim() : '${p.buy}+${p.free}';
  }

  static const _schemePresets = ['', '10+1', '10+2', '5+1', '15+1', '20+3'];
  bool _customScheme = false;
  String get _schemeChoice {
    final s = _normScheme(_scheme.text);
    return !_customScheme && _schemePresets.contains(s) ? s : 'custom';
  }

  /// GSTIN = 2-digit state code + 10-char PAN + entity + Z + checksum → fill PAN automatically.
  void _onGst(String v) {
    // Fix the common O/0 and I/1 mix-ups by position: chars 1–2 and 8–11 are digits, 3–7 and 12 are letters.
    final chars = v.toUpperCase().replaceAll(RegExp(r'\s'), '').split('');
    for (var i = 0; i < chars.length && i < 15; i++) {
      if (const [0, 1, 7, 8, 9, 10].contains(i)) chars[i] = const {'O': '0', 'I': '1', 'L': '1'}[chars[i]] ?? chars[i];
      if (const [2, 3, 4, 5, 6, 11].contains(i)) chars[i] = const {'0': 'O', '1': 'I'}[chars[i]] ?? chars[i];
    }
    final g = chars.take(15).join();
    if (g != v) {
      _gst.value = TextEditingValue(text: g, selection: TextSelection.collapsed(offset: g.length));
    }
    if (g.length >= 12 && RegExp(r'^\d{2}[A-Z]{5}\d{4}[A-Z]').hasMatch(g)) _pan.text = g.substring(2, 12);
    if (g.isNotEmpty) _taxCategory = 'tax_party';
    setState(() {});
  }

  static String? _schemeValidator(String? v) {
    if (v == null || v.trim().isEmpty) return null;
    return parseScheme(v) == null ? 'Use the form 10+1' : null;
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    final me = ref.read(currentUserProvider).valueOrNull;
    setState(() => _busy = true);
    try {
      final id = await ref.read(repoProvider).saveParty(Party(
            id: widget.id ?? '',
            name: _name.text.trim().toUpperCase(),
            contactPerson: _contact.text.trim(),
            mobile: _mobile.text.trim(),
            address: _address.text.trim(),
            areaId: _area?.id ?? '',
            areaName: _area?.name ?? '',
            discountPct: double.tryParse(_disc.text) ?? 0,
            gstNo: _gst.text.trim(),
            panNo: _pan.text.trim(),
            dlNo1: _dl1.text.trim(),
            dlNo2: _dl2.text.trim(),
            rateType: _rate,
            scheme: _normScheme(_scheme.text),
            partyType: _type,
            taxCategory: _gst.text.trim().isNotEmpty ? 'tax_party' : _taxCategory,
            relatedDoctorId: _doctor?.id ?? '',
            relatedDoctorName: _doctor?.name ?? '',
            mrId: _orig?.mrId.isNotEmpty == true ? _orig!.mrId : (me?.id ?? ''),
            mrName: _orig?.mrName.isNotEmpty == true ? _orig!.mrName : (me?.name ?? ''),
          ), isAdmin: me?.isAdmin == true, original: _orig);
      if (!mounted) return;
      final needsApproval = me?.isAdmin != true && (!_isEdit || (_orig != null && (_orig!.rateType != _rate || _orig!.scheme != _normScheme(_scheme.text))));
      toast(context, needsApproval ? 'Saved — sent to admin for approval (you can place a pending order now)' : (_isEdit ? 'Party updated' : 'Party created'));
      _isEdit ? context.pop() : context.pushReplacement('/party/$id');
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final areas = ref.watch(areasProvider).valueOrNull ?? const <Area>[];
    final doctors = ref.watch(doctorsProvider).valueOrNull ?? const <Doctor>[];
    if (_isEdit && _orig == null) {
      final p = ref.watch(partyProvider(widget.id!)).valueOrNull;
      if (p != null) _fill(p, doctors);
    }

    return PremiumPage(
      title: _isEdit ? 'Edit party' : 'New billing party',
      bottom: SafeArea(minimum: const EdgeInsets.fromLTRB(16, 0, 16, 12), child: GradientButton(label: 'Save party', icon: Icons.check_rounded, loading: _busy, onPressed: _save)),
      slivers: [
        SliverPadding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          sliver: SliverToBoxAdapter(
            child: Form(
              key: _form,
              child: Column(children: [
                _card('Party', [
                  AppField(
                    label: 'Party name *',
                    controller: _name,
                    icon: Icons.storefront_outlined,
                    validator: V.required,
                    enabled: !_isEdit,
                    caps: TextCapitalization.characters,
                    suffix: _isEdit ? const Tooltip(message: 'Party name cannot be changed', child: Icon(Icons.lock_outline_rounded, size: 18)) : null,
                  ),
                  Padding(
                    padding: const EdgeInsets.only(bottom: 14),
                    child: SegmentedButton<String>(
                      segments: const [
                        ButtonSegment(value: 'Medical', label: Text('Medical')),
                        ButtonSegment(value: 'Doctor', label: Text('Doctor')),
                        ButtonSegment(value: 'Hospital', label: Text('Hospital')),
                        ButtonSegment(value: 'Sample', label: Text('Sample')),
                      ],
                      selected: {_type},
                      onSelectionChanged: (s) => setState(() => _type = s.first),
                    ),
                  ),
                  AppField(label: 'Contact person', controller: _contact, icon: Icons.person_outline_rounded),
                  AppField(label: 'Contact no.', controller: _mobile, icon: Icons.phone_iphone_rounded, keyboard: TextInputType.phone, validator: V.mobile),
                  AppField(label: 'Address', controller: _address, icon: Icons.location_on_outlined, maxLines: 2),
                  PickerField(
                    label: 'Area',
                    icon: Icons.map_outlined,
                    value: _area?.name,
                    onTap: () async {
                      final a = await showPickerSheet<Area>(context, title: 'Select area', items: areas, label: (a) => a.name);
                      if (a != null) setState(() => _area = a);
                    },
                  ),
                ]),
                _card('Pricing', [
                  Padding(
                    padding: const EdgeInsets.only(bottom: 14),
                    child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Expanded(
                        child: DropdownButtonFormField<RateType>(
                          key: ValueKey('rate-${_orig?.id}'),
                          initialValue: _rate,
                          isExpanded: true,
                          decoration: const InputDecoration(labelText: 'Rate type', prefixIcon: Icon(Icons.sell_outlined, size: 20)),
                          items: const [
                            DropdownMenuItem(value: RateType.net, child: Text('Net rate')),
                            DropdownMenuItem(value: RateType.retail, child: Text('PTR')),
                            DropdownMenuItem(value: RateType.pts, child: Text('PTS')),
                          ],
                          onChanged: (v) => setState(() => _rate = v ?? RateType.net),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: DropdownButtonFormField<String>(
                          key: ValueKey('scheme-${_orig?.id}'),
                          initialValue: _schemeChoice,
                          isExpanded: true,
                          decoration: const InputDecoration(labelText: 'Scheme type', prefixIcon: Icon(Icons.card_giftcard_rounded, size: 20)),
                          items: [
                            for (final s in _schemePresets) DropdownMenuItem(value: s, child: Text(s.isEmpty ? 'No scheme' : s)),
                            const DropdownMenuItem(value: 'custom', child: Text('Custom…')),
                          ],
                          onChanged: (v) => setState(() {
                            _customScheme = v == 'custom';
                            if (!_customScheme) _scheme.text = v ?? '';
                          }),
                        ),
                      ),
                    ]),
                  ),
                  if (_customScheme)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 14),
                      child: TextFormField(
                        controller: _scheme,
                        validator: _schemeValidator,
                        onChanged: (_) => setState(() {}),
                        decoration: const InputDecoration(labelText: 'Custom scheme (buy + free)', hintText: 'e.g. 12+2', prefixIcon: Icon(Icons.edit_note_rounded, size: 20)),
                      ),
                    ),
                  AppField(label: 'Discount %', controller: _disc, icon: Icons.percent_rounded, keyboard: const TextInputType.numberWithOptions(decimal: true), validator: V.number),
                  if (ref.watch(currentUserProvider).valueOrNull?.isAdmin == true) ...[
                    const SizedBox(height: 12),
                    DropdownButtonFormField<String>(
                      key: ValueKey('taxcat-${_orig?.id}-${_gst.text.trim().isNotEmpty}'),
                      initialValue: _gst.text.trim().isNotEmpty ? 'tax_party' : _taxCategory,
                      isExpanded: true,
                      decoration: InputDecoration(
                        labelText: 'Billing category (Admin)',
                        prefixIcon: const Icon(Icons.account_balance_outlined, size: 20),
                        helperText: _gst.text.trim().isNotEmpty ? 'GSTIN present — auto-classified as Tax Party' : null,
                      ),
                      items: const [
                        DropdownMenuItem(value: 'retail_party', child: Text('Retail Party')),
                        DropdownMenuItem(value: 'tax_party', child: Text('Tax Party')),
                        DropdownMenuItem(value: 'retail_bank', child: Text('Retail with bank Transfer')),
                      ],
                      onChanged: _gst.text.trim().isNotEmpty ? null : (v) => setState(() => _taxCategory = v ?? 'retail_party'),
                    ),
                  ],
                  if (ref.watch(currentUserProvider).valueOrNull?.isAdmin != true) ...[
                    const SizedBox(height: 12),
                    const Row(children: [
                      Icon(Icons.info_outline_rounded, size: 16, color: AppColors.warning),
                      SizedBox(width: 6),
                      Expanded(child: Text('New parties and changes to rate type or scheme need admin approval.', style: TextStyle(color: AppColors.textMuted, fontSize: 12))),
                    ]),
                  ],
                ]),
                _card('Statutory', [
                  AppField(
                    label: 'GST no.',
                    controller: _gst,
                    icon: Icons.receipt_outlined,
                    validator: V.gst,
                    caps: TextCapitalization.characters,
                    onChanged: _onGst,
                    suffix: V.gst(_gst.text) == null && _gst.text.trim().length == 15
                        ? const Tooltip(message: 'Valid GSTIN — PAN filled automatically', child: Icon(Icons.verified_rounded, size: 18, color: AppColors.primary))
                        : null,
                  ),
                  AppField(label: 'PAN no. (auto from GSTIN)', controller: _pan, icon: Icons.credit_card_rounded, validator: V.pan, caps: TextCapitalization.characters),
                  Row(children: [
                    Expanded(child: AppField(label: 'DL no. 1', controller: _dl1, caps: TextCapitalization.characters)),
                    const SizedBox(width: 12),
                    Expanded(child: AppField(label: 'DL no. 2', controller: _dl2, caps: TextCapitalization.characters)),
                  ]),
                ]),
                _card('Related doctor (optional)', [
                  PickerField(
                    label: 'Doctor (optional — leave blank if independent)',
                    icon: Icons.medical_services_outlined,
                    value: _doctor?.name,
                    onClear: () => setState(() => _doctor = null),
                    onTap: () async {
                      final d = await showPickerSheet<Doctor>(context, title: 'Related doctor', items: doctors, label: (d) => d.name, subtitle: (d) => d.areaName);
                      if (d != null) setState(() => _doctor = d);
                    },
                  ),
                ]),
              ].asMap().entries.map((e) => e.value.stagger(e.key)).toList()),
            ),
          ),
        ),
      ],
    );
  }

  Widget _card(String title, List<Widget> children) => Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: GlassCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title.toUpperCase(), style: const TextStyle(color: AppColors.primary, fontWeight: FontWeight.w800, fontSize: 12, letterSpacing: 1.2)),
            const SizedBox(height: 14),
            ...children,
          ]),
        ),
      );
}
