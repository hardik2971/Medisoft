import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

/// Add New DR / Edit DR — fields per spec: name, mobile, degree, address, area, no. of OPD,
/// birthdate, anniversary, location, email, plus related party (medical) and commission %.
class DoctorFormScreen extends ConsumerStatefulWidget {
  const DoctorFormScreen({super.key, this.id});
  final String? id;
  @override
  ConsumerState<DoctorFormScreen> createState() => _DoctorFormScreenState();
}

class _DoctorFormScreenState extends ConsumerState<DoctorFormScreen> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _mobile = TextEditingController();
  final _degree = TextEditingController();
  final _spec = TextEditingController();
  final _address = TextEditingController();
  final _opd = TextEditingController();
  final _location = TextEditingController();
  final _email = TextEditingController();
  final _commission = TextEditingController();
  Area? _area;
  List<Party> _parties = [];
  List<String> _origPartyIds = [];
  DateTime? _birth;
  DateTime? _anniv;
  bool _loaded = false;
  bool _busy = false;

  void _fill(Doctor d, List<Area> areas, List<Party> parties) {
    _name.text = d.name;
    _mobile.text = d.mobile;
    _degree.text = d.degree;
    _spec.text = d.speciality;
    _address.text = d.address;
    _opd.text = d.opdCount == 0 ? '' : '${d.opdCount}';
    _location.text = d.location;
    _email.text = d.email;
    _commission.text = d.commissionPct == 0 ? '' : '${d.commissionPct}';
    _birth = d.birthDate;
    _anniv = d.anniversaryDate;
    _area = areas.where((a) => a.id == d.areaId).firstOrNull ?? (d.areaId.isEmpty ? null : Area(id: d.areaId, name: d.areaName));
    final ids = <String>{
      ...d.relatedPartyIds,
      if (d.relatedPartyId.isNotEmpty) d.relatedPartyId,
      for (final p in parties)
        if (p.relatedDoctorId == d.id) p.id,
    };
    _origPartyIds = ids.toList();
    _parties = [for (final id in ids) ...parties.where((p) => p.id == id)];
    _loaded = true;
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    if (_area == null) {
      toast(context, 'Please select an area', error: true);
      return;
    }
    final isAdmin = ref.read(currentUserProvider).value?.isAdmin == true;
    setState(() => _busy = true);
    try {
      final id = await ref.read(repoProvider).saveDoctor(
            Doctor(
              id: widget.id ?? '',
              name: _name.text.trim(),
              mobile: _mobile.text.trim(),
              degree: _degree.text.trim(),
              speciality: _spec.text.trim(),
              address: _address.text.trim(),
              areaId: _area!.id,
              areaName: _area!.name,
              opdCount: int.tryParse(_opd.text) ?? 0,
              birthDate: _birth,
              anniversaryDate: _anniv,
              location: _location.text.trim(),
              email: _email.text.trim(),
              relatedPartyId: _parties.isNotEmpty ? _parties.first.id : '',
              relatedPartyName: _parties.isNotEmpty ? _parties.first.name : '',
              relatedPartyIds: _parties.map((p) => p.id).toList(),
              relatedPartyNames: _parties.map((p) => p.name).toList(),
              commissionPct: double.tryParse(_commission.text) ?? 0,
            ),
            isAdmin: isAdmin,
            prevPartyIds: _origPartyIds,
          );
      if (!mounted) return;
      toast(context, widget.id == null ? 'Doctor & SELF party added' : 'Doctor updated');
      widget.id == null ? context.pushReplacement('/doctor/$id') : context.pop();
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final areas = ref.watch(areasProvider).value ?? const <Area>[];
    final parties = ref.watch(partiesProvider).value ?? const <Party>[];
    if (widget.id != null && !_loaded) {
      final d = ref.watch(doctorProvider(widget.id!)).value;
      if (d != null) _fill(d, areas, parties);
    }

    return PremiumPage(
      title: widget.id == null ? 'New doctor' : 'Edit doctor',
      subtitle: 'Doctor master',
      bottom: SafeArea(minimum: const EdgeInsets.fromLTRB(16, 0, 16, 12), child: GradientButton(label: 'Save doctor', icon: Icons.check_rounded, loading: _busy, onPressed: _save)),
      slivers: [
        SliverPadding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          sliver: SliverToBoxAdapter(
            child: Form(
              key: _form,
              child: Column(children: [
                _section('Profile', [
                  AppField(label: 'Doctor name *', controller: _name, icon: Icons.badge_outlined, validator: V.required),
                  Row(children: [
                    Expanded(child: AppField(label: 'Degree', controller: _degree, icon: Icons.school_outlined, caps: TextCapitalization.characters)),
                    const SizedBox(width: 12),
                    Expanded(child: AppField(label: 'Speciality', controller: _spec)),
                  ]),
                  AppField(label: 'Mobile no.', controller: _mobile, icon: Icons.phone_iphone_rounded, keyboard: TextInputType.phone, validator: V.mobile),
                  AppField(label: 'Email ID', controller: _email, icon: Icons.alternate_email_rounded, keyboard: TextInputType.emailAddress, validator: V.email, caps: TextCapitalization.none),
                ]),
                _section('Clinic', [
                  PickerField(
                    label: 'Area *',
                    icon: Icons.map_outlined,
                    value: _area?.name,
                    onTap: () async {
                      final a = await showPickerSheet<Area>(context, title: 'Select area', items: areas, label: (a) => a.name);
                      if (a != null) setState(() => _area = a);
                    },
                  ),
                  AppField(label: 'Address', controller: _address, icon: Icons.location_on_outlined, maxLines: 2),
                  AppField(label: 'Location / landmark / map link', controller: _location, icon: Icons.pin_drop_outlined, caps: TextCapitalization.none),
                  AppField(label: 'No. of OPD (patients/day)', controller: _opd, icon: Icons.groups_2_outlined, keyboard: TextInputType.number, validator: V.number),
                ]),
                _section('Important dates', [
                  Row(children: [
                    Expanded(
                      child: DateField(
                        label: 'Birthdate',
                        icon: Icons.cake_outlined,
                        value: _birth,
                        clearable: true,
                        lastDate: DateTime.now(),
                        onChanged: (d) => setState(() => _birth = d),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: DateField(
                        label: 'Anniversary',
                        icon: Icons.favorite_outline_rounded,
                        value: _anniv,
                        clearable: true,
                        lastDate: DateTime.now(),
                        onChanged: (d) => setState(() => _anniv = d),
                      ),
                    ),
                  ]),
                ]),
                _section('Business link', [
                  PickerField(
                    label: 'Add related party (multiple allowed)',
                    icon: Icons.storefront_outlined,
                    value: null,
                    onTap: () async {
                      final avail = parties.where((p) => !_parties.any((x) => x.id == p.id)).toList();
                      final p = await showPickerSheet<Party>(context, title: 'Link party', items: avail, label: (p) => p.name, subtitle: (p) => p.areaName);
                      if (p != null) setState(() => _parties = [..._parties, p]);
                    },
                  ),
                  if (_parties.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 14),
                      child: Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          for (final p in _parties)
                            InputChip(
                              label: Text(p.name),
                              onDeleted: () => setState(() => _parties = _parties.where((x) => x.id != p.id).toList()),
                            ),
                        ],
                      ),
                    ),
                  if (widget.id == null)
                    const Padding(
                      padding: EdgeInsets.only(bottom: 14),
                      child: Text('A default "<Dr. name> - SELF" party will be created automatically.', style: TextStyle(fontSize: 12, color: AppColors.textMuted)),
                    ),
                  AppField(label: 'Commission %', controller: _commission, icon: Icons.percent_rounded, keyboard: const TextInputType.numberWithOptions(decimal: true), validator: V.number),
                ]),
              ].asMap().entries.map((e) => e.value.stagger(e.key)).toList()),
            ),
          ),
        ),
      ],
    );
  }

  Widget _section(String title, List<Widget> children) => Padding(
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
