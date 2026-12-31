import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image/image.dart' as img;
import 'package:image_picker/image_picker.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

/// Add New DR / Edit DR — fields per spec: name, mobile, degree, address, area, no. of OPD,
/// birthdate, anniversary, location, email, plus related party (medical). Commission % stays Admin-only.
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
  final _callNote = TextEditingController();
  Area? _area;
  List<Party> _parties = [];
  List<String> _origPartyIds = [];
  List<CallScheduleRule> _callRules = [];
  DateTime? _birth;
  DateTime? _anniv;
  String _certificatePhoto = '';
  String _letterheadPhoto = '';
  double _commissionPct = 0;
  String _rewardMode = 'pct';
  bool _pickingCert = false;
  bool _pickingLetter = false;
  bool _loaded = false;
  bool _busy = false;
  bool _saved = false;
  bool _restoringDraft = false;
  bool _hasDraft = false;
  bool _remoteDraftChecked = false;
  Timer? _draftTimer;

  bool get _isEdit => widget.id != null;

  String get _draftDocId {
    final uid = ref.read(currentUserProvider).valueOrNull?.id ?? '';
    return uid.isEmpty ? '' : '${uid}_doctor';
  }

  @override
  void initState() {
    super.initState();
    for (final c in [_name, _mobile, _degree, _spec, _address, _opd, _location, _email, _callNote]) {
      c.addListener(_onFieldChanged);
    }
    if (!_isEdit) {
      final local = ref.read(doctorFormDraftProvider);
      if (local != null && local.isNotEmpty) {
        _applyDraftMap(local);
      }
    }
  }

  void _onFieldChanged() {
    if (_isEdit || _restoringDraft || _saved) return;
    _scheduleDraftSave();
  }

  bool get _hasAnyDraftContent =>
      _name.text.trim().isNotEmpty ||
      _mobile.text.trim().isNotEmpty ||
      _degree.text.trim().isNotEmpty ||
      _spec.text.trim().isNotEmpty ||
      _address.text.trim().isNotEmpty ||
      _opd.text.trim().isNotEmpty ||
      _location.text.trim().isNotEmpty ||
      _email.text.trim().isNotEmpty ||
      _callNote.text.trim().isNotEmpty ||
      _area != null ||
      _parties.isNotEmpty ||
      _callRules.isNotEmpty ||
      _birth != null ||
      _anniv != null ||
      _certificatePhoto.isNotEmpty ||
      _letterheadPhoto.isNotEmpty;

  Map<String, dynamic> _toDraftMap() => {
        'name': _name.text,
        'mobile': _mobile.text,
        'degree': _degree.text,
        'spec': _spec.text,
        'address': _address.text,
        'opd': _opd.text,
        'location': _location.text,
        'email': _email.text,
        'callNote': _callNote.text,
        'areaId': _area?.id ?? '',
        'areaName': _area?.name ?? '',
        'partyIds': _parties.map((p) => p.id).toList(),
        'partyNames': _parties.map((p) => p.name).toList(),
        'callSchedule': _callRules.map((r) => r.toMap()).toList(),
        'birthMs': _birth?.millisecondsSinceEpoch,
        'annivMs': _anniv?.millisecondsSinceEpoch,
        'certificatePhoto': _certificatePhoto,
        'letterheadPhoto': _letterheadPhoto,
      };

  void _applyDraftMap(Map<String, dynamic> d) {
    _restoringDraft = true;
    try {
      _name.text = '${d['name'] ?? ''}';
      _mobile.text = '${d['mobile'] ?? ''}';
      _degree.text = '${d['degree'] ?? ''}';
      _spec.text = '${d['spec'] ?? ''}';
      _address.text = '${d['address'] ?? ''}';
      _opd.text = '${d['opd'] ?? ''}';
      _location.text = '${d['location'] ?? ''}';
      _email.text = '${d['email'] ?? ''}';
      _callNote.text = '${d['callNote'] ?? ''}';
      final areaId = '${d['areaId'] ?? ''}';
      final areaName = '${d['areaName'] ?? ''}';
      _area = areaId.isEmpty ? null : Area(id: areaId, name: areaName);
      final pIds = List<String>.from((d['partyIds'] as List?) ?? const []);
      final pNames = List<String>.from((d['partyNames'] as List?) ?? const []);
      _parties = [
        for (var i = 0; i < pIds.length; i++)
          Party(id: pIds[i], name: i < pNames.length ? pNames[i] : pIds[i]),
      ];
      _callRules = ((d['callSchedule'] as List?) ?? const [])
          .whereType<Map>()
          .map((e) => CallScheduleRule.fromMap(Map<String, dynamic>.from(e)))
          .toList();
      _birth = d['birthMs'] is num ? DateTime.fromMillisecondsSinceEpoch((d['birthMs'] as num).toInt()) : null;
      _anniv = d['annivMs'] is num ? DateTime.fromMillisecondsSinceEpoch((d['annivMs'] as num).toInt()) : null;
      _certificatePhoto = '${d['certificatePhoto'] ?? ''}';
      _letterheadPhoto = '${d['letterheadPhoto'] ?? ''}';
      _hasDraft = _hasAnyDraftContent;
    } finally {
      _restoringDraft = false;
    }
  }

  void _scheduleDraftSave() {
    if (_isEdit || _restoringDraft || _saved) return;
    _draftTimer?.cancel();
    _draftTimer = Timer(const Duration(milliseconds: 350), _flushDraftNow);
  }

  void _flushDraftNow({bool syncRemote = true}) {
    if (_isEdit || _restoringDraft || _saved) return;
    final id = _draftDocId;
    if (!_hasAnyDraftContent) {
      if (_hasDraft && mounted) setState(() => _hasDraft = false);
      ref.read(doctorFormDraftProvider.notifier).clear(id, syncRemote: syncRemote);
      return;
    }
    if (!_hasDraft && mounted) setState(() => _hasDraft = true);
    ref.read(doctorFormDraftProvider.notifier).save(id, _toDraftMap(), syncRemote: syncRemote);
  }

  Future<void> _maybeLoadRemoteDraft(String uid) async {
    if (_isEdit || _remoteDraftChecked || uid.isEmpty) return;
    _remoteDraftChecked = true;
    if (ref.read(doctorFormDraftProvider) != null || _hasAnyDraftContent) return;
    try {
      final d = await ref.read(repoProvider).getFormDraft('${uid}_doctor');
      if (!mounted || d == null || d.isEmpty || _hasAnyDraftContent) return;
      setState(() => _applyDraftMap(d));
      ref.read(doctorFormDraftProvider.notifier).save('${uid}_doctor', d, syncRemote: false);
    } catch (_) {}
  }

  void _clearDraft() {
    _draftTimer?.cancel();
    _restoringDraft = true;
    for (final c in [_name, _mobile, _degree, _spec, _address, _opd, _location, _email, _callNote]) {
      c.clear();
    }
    _area = null;
    _parties = [];
    _callRules = [];
    _birth = null;
    _anniv = null;
    _certificatePhoto = '';
    _letterheadPhoto = '';
    _hasDraft = false;
    _restoringDraft = false;
    ref.read(doctorFormDraftProvider.notifier).clear(_draftDocId);
    if (mounted) setState(() {});
  }

  void _fill(Doctor d, List<Area> areas, List<Party> parties) {
    _name.text = d.name;
    _mobile.text = d.mobile;
    _degree.text = d.degree;
    _spec.text = d.speciality;
    _address.text = d.address;
    _opd.text = d.opdCount == 0 ? '' : '${d.opdCount}';
    _location.text = d.location;
    _email.text = d.email;
    _commissionPct = d.commissionPct;
    _rewardMode = d.rewardMode;
    _callNote.text = d.callNote;
    _callRules = List.of(d.callSchedule);
    _birth = d.birthDate;
    _anniv = d.anniversaryDate;
    _certificatePhoto = d.certificatePhoto;
    _letterheadPhoto = d.letterheadPhoto;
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

  @override
  void dispose() {
    _draftTimer?.cancel();
    if (!_isEdit && !_saved) {
      try {
        _flushDraftNow();
      } catch (_) {}
    }
    for (final c in [_name, _mobile, _degree, _spec, _address, _opd, _location, _email, _callNote]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    if (_area == null) {
      toast(context, 'Please select an area', error: true);
      return;
    }
    final isAdmin = ref.read(currentUserProvider).valueOrNull?.isAdmin == true;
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
              certificatePhoto: _certificatePhoto,
              letterheadPhoto: _letterheadPhoto,
              callSchedule: _callRules.where((r) => r.weeks.isNotEmpty && r.days.isNotEmpty).toList(),
              callNote: _callNote.text.trim(),
              commissionPct: _isEdit ? _commissionPct : 0,
              rewardMode: _rewardMode,
            ),
            isAdmin: isAdmin,
            prevPartyIds: _origPartyIds,
          );
      if (!mounted) return;
      _saved = true;
      _draftTimer?.cancel();
      if (!_isEdit) {
        ref.read(doctorFormDraftProvider.notifier).clear(_draftDocId);
      }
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
    final areas = ref.watch(areasProvider).valueOrNull ?? const <Area>[];
    final parties = ref.watch(partiesProvider).valueOrNull ?? const <Party>[];
    final me = ref.watch(currentUserProvider).valueOrNull;
    if (!_isEdit && me != null && !_remoteDraftChecked) {
      Future.microtask(() => _maybeLoadRemoteDraft(me.id));
    }
    if (widget.id != null && !_loaded) {
      final d = ref.watch(doctorProvider(widget.id!)).valueOrNull;
      if (d != null) _fill(d, areas, parties);
    }

    return PremiumPage(
      title: widget.id == null ? 'New doctor' : 'Edit doctor',
      subtitle: 'Doctor master',
      bottom: SafeArea(top: false, child: Padding(padding: const EdgeInsets.fromLTRB(16, 10, 16, 10), child: GradientButton(label: 'Save doctor', icon: Icons.check_rounded, loading: _busy, onPressed: _save))),
      slivers: [
        SliverPadding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          sliver: SliverToBoxAdapter(
            child: Form(
              key: _form,
              child: Column(children: [
                if (!_isEdit && _hasDraft)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                      decoration: BoxDecoration(
                        color: AppColors.primarySoft,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: AppColors.primary.withValues(alpha: 0.35)),
                      ),
                      child: Row(children: [
                        const Icon(Icons.edit_note_rounded, size: 18, color: AppColors.primaryDeep),
                        const SizedBox(width: 8),
                        const Expanded(
                          child: Text(
                            'Draft auto-saved (removed automatically on Save)',
                            style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppColors.primaryDeep),
                          ),
                        ),
                        TextButton(
                          onPressed: _clearDraft,
                          style: TextButton.styleFrom(visualDensity: VisualDensity.compact),
                          child: const Text('Clear'),
                        ),
                      ]),
                    ),
                  ),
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
                      if (a != null) {
                        setState(() => _area = a);
                        _scheduleDraftSave();
                      }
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
                        onChanged: (d) {
                          setState(() => _birth = d);
                          _scheduleDraftSave();
                        },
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
                        onChanged: (d) {
                          setState(() => _anniv = d);
                          _scheduleDraftSave();
                        },
                      ),
                    ),
                  ]),
                ]),
                _section('Call schedule', [
                  const Padding(
                    padding: EdgeInsets.only(bottom: 10),
                    child: Text(
                      'Configure when this doctor gives call (e.g., 1st week Thu & Sat, or Last week Wed).',
                      style: TextStyle(fontSize: 12, color: AppColors.textMuted),
                    ),
                  ),
                  if (_callRules.isEmpty)
                    Container(
                      margin: const EdgeInsets.only(bottom: 12),
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                      decoration: BoxDecoration(
                        color: AppColors.surfaceHigh,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: AppColors.line),
                      ),
                      child: Row(
                        children: [
                          const Icon(Icons.event_repeat_rounded, size: 18, color: AppColors.textMuted),
                          const SizedBox(width: 8),
                          const Expanded(child: Text('No schedule set yet', style: TextStyle(fontSize: 13, color: AppColors.textMuted, fontWeight: FontWeight.w500))),
                          FilledButton.tonalIcon(
                            style: FilledButton.styleFrom(visualDensity: VisualDensity.compact),
                            onPressed: () => setState(() => _callRules = const [CallScheduleRule(weeks: ['every'], days: [])]),
                            icon: const Icon(Icons.add_rounded, size: 17),
                            label: const Text('Add call rule', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
                          ),
                        ],
                      ),
                    )
                  else ...[
                    for (final (idx, rule) in _callRules.indexed)
                      _CallRuleEditorCard(
                        rule: rule,
                        index: idx,
                        onChanged: (updated) {
                          setState(() {
                            final next = [..._callRules];
                            next[idx] = updated;
                            _callRules = next;
                          });
                          _scheduleDraftSave();
                        },
                        onRemove: () {
                          setState(() {
                            final next = [..._callRules]..removeAt(idx);
                            _callRules = next;
                          });
                          _scheduleDraftSave();
                        },
                      ),
                    Align(
                      alignment: Alignment.centerLeft,
                      child: TextButton.icon(
                        style: TextButton.styleFrom(visualDensity: VisualDensity.compact, foregroundColor: AppColors.primaryDeep),
                        onPressed: () => setState(() => _callRules = [..._callRules, const CallScheduleRule(weeks: ['1'], days: [])]),
                        icon: const Icon(Icons.add_alarm_rounded, size: 17),
                        label: const Text('Add another schedule rule', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5)),
                      ),
                    ),
                    const SizedBox(height: 6),
                  ],
                  AppField(
                    label: 'Call timing / note (optional)',
                    controller: _callNote,
                    icon: Icons.schedule_rounded,
                    caps: TextCapitalization.sentences,
                  ),
                ]),
                _section('Business link', [
                  PickerField(
                    label: 'Add related party (multiple allowed)',
                    icon: Icons.storefront_outlined,
                    value: null,
                    onTap: () async {
                      final avail = parties.where((p) => !_parties.any((x) => x.id == p.id)).toList();
                      final p = await showPickerSheet<Party>(context, title: 'Link party', items: avail, label: (p) => p.name, subtitle: (p) => p.areaName);
                      if (p != null) {
                        setState(() => _parties = [..._parties, p]);
                        _scheduleDraftSave();
                      }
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
                              onDeleted: () {
                                setState(() => _parties = _parties.where((x) => x.id != p.id).toList());
                                _scheduleDraftSave();
                              },
                            ),
                        ],
                      ),
                    ),
                  if (widget.id == null)
                    const Padding(
                      padding: EdgeInsets.only(bottom: 4),
                      child: Text('A default "<Dr. name> - SELF" party will be created automatically. Commission % is configured from Admin.', style: TextStyle(fontSize: 12, color: AppColors.textMuted)),
                    ),
                ]),
                _section('Documents (Photos)', [
                  Row(children: [
                    Expanded(
                      child: _PhotoSlot(
                        label: 'Certificate',
                        value: _certificatePhoto,
                        busy: _pickingCert,
                        onPick: () => _pickPhoto(isCertificate: true),
                        onClear: () => setState(() => _certificatePhoto = ''),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: _PhotoSlot(
                        label: 'Letterhead',
                        value: _letterheadPhoto,
                        busy: _pickingLetter,
                        onPick: () => _pickPhoto(isCertificate: false),
                        onClear: () => setState(() => _letterheadPhoto = ''),
                      ),
                    ),
                  ]),
                ]),
              ].asMap().entries.map((e) => e.value.stagger(e.key)).toList()),
            ),
          ),
        ),
      ],
    );
  }

  Future<void> _pickPhoto({required bool isCertificate}) async {
    ImageSource? source = ImageSource.gallery;
    if (!kIsWeb) {
      source = await showModalBottomSheet<ImageSource>(
        context: context,
        showDragHandle: true,
        builder: (ctx) => SafeArea(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            ListTile(leading: const Icon(Icons.photo_camera_rounded), title: const Text('Take photo (Camera)'), onTap: () => Navigator.pop(ctx, ImageSource.camera)),
            ListTile(leading: const Icon(Icons.photo_library_rounded), title: const Text('Choose from Gallery'), onTap: () => Navigator.pop(ctx, ImageSource.gallery)),
          ]),
        ),
      );
      if (source == null || !mounted) return;
    }
    setState(() => isCertificate ? _pickingCert = true : _pickingLetter = true);
    try {
      final picked = await ImagePicker().pickImage(source: source, maxWidth: 1000, maxHeight: 1000, imageQuality: 75);
      if (picked == null) return;
      final raw = await picked.readAsBytes();
      final decoded = img.decodeImage(raw);
      String dataUrl;
      if (decoded != null) {
        final longest = decoded.width > decoded.height ? decoded.width : decoded.height;
        final resized = longest > 1000 ? img.copyResize(decoded, width: decoded.width >= decoded.height ? 1000 : null, height: decoded.height > decoded.width ? 1000 : null) : decoded;
        var jpg = img.encodeJpg(resized, quality: 72);
        if (jpg.length > 180000) jpg = img.encodeJpg(resized, quality: 52);
        if (jpg.length > 180000) jpg = img.encodeJpg(resized, quality: 38);
        dataUrl = 'data:image/jpeg;base64,${base64Encode(jpg)}';
      } else {
        if (raw.length > 240000) {
          if (mounted) toast(context, 'Image is too large — please choose a smaller photo.', error: true);
          return;
        }
        dataUrl = 'data:image/jpeg;base64,${base64Encode(raw)}';
      }
      if (!mounted) return;
      setState(() {
        if (isCertificate) {
          _certificatePhoto = dataUrl;
        } else {
          _letterheadPhoto = dataUrl;
        }
      });
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => isCertificate ? _pickingCert = false : _pickingLetter = false);
    }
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

class _CallRuleEditorCard extends StatelessWidget {
  const _CallRuleEditorCard({
    required this.rule,
    required this.index,
    required this.onChanged,
    required this.onRemove,
  });

  final CallScheduleRule rule;
  final int index;
  final ValueChanged<CallScheduleRule> onChanged;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final isValid = rule.weeks.isNotEmpty && rule.days.isNotEmpty;
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppColors.bg,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: isValid ? AppColors.primary.withValues(alpha: 0.4) : AppColors.line),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: Alignment.centerLeft,
                    child: Pill(
                      rule.summary,
                      color: isValid ? AppColors.primaryDeep : AppColors.warning,
                      icon: Icons.event_repeat_rounded,
                    ),
                  ),
                ),
              ),
              IconButton(
                tooltip: 'Remove rule',
                visualDensity: VisualDensity.compact,
                icon: const Icon(Icons.delete_outline_rounded, size: 18, color: AppColors.danger),
                onPressed: onRemove,
              ),
            ],
          ),
          const SizedBox(height: 8),
          const Text('Week(s) of month', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppColors.textMuted)),
          const SizedBox(height: 5),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final w in CallScheduleRule.weekOptions)
                FilterChip(
                  visualDensity: VisualDensity.compact,
                  label: Text(w.$2, style: const TextStyle(fontSize: 11.5)),
                  selected: rule.weeks.contains(w.$1),
                  onSelected: (sel) {
                    if (w.$1 == 'every') {
                      onChanged(CallScheduleRule(weeks: sel ? const ['every'] : const [], days: rule.days));
                      return;
                    }
                    final next = rule.weeks.where((k) => k != 'every').toSet();
                    if (sel) {
                      next.add(w.$1);
                    } else {
                      next.remove(w.$1);
                    }
                    onChanged(CallScheduleRule(weeks: CallScheduleRule.normalizeWeeks(next), days: rule.days));
                  },
                ),
            ],
          ),
          const SizedBox(height: 8),
          const Text('Day(s)', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: AppColors.textMuted)),
          const SizedBox(height: 5),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final d in CallScheduleRule.dayOptions)
                FilterChip(
                  visualDensity: VisualDensity.compact,
                  label: Text(d.$2, style: const TextStyle(fontSize: 11.5)),
                  selected: rule.days.contains(d.$1),
                  onSelected: (sel) {
                    final nextDays = [...rule.days];
                    if (sel) {
                      if (!nextDays.contains(d.$1)) nextDays.add(d.$1);
                    } else {
                      nextDays.remove(d.$1);
                    }
                    nextDays.sort();
                    onChanged(CallScheduleRule(weeks: rule.weeks, days: nextDays));
                  },
                ),
            ],
          ),
        ],
      ),
    );
  }
}

class _PhotoSlot extends StatelessWidget {
  const _PhotoSlot({required this.label, required this.value, required this.busy, required this.onPick, required this.onClear});
  final String label;
  final String value;
  final bool busy;
  final VoidCallback onPick;
  final VoidCallback onClear;

  Uint8List? _bytesOf(String v) {
    final i = v.indexOf('base64,');
    if (i < 0) return null;
    try {
      return base64Decode(v.substring(i + 7));
    } catch (_) {
      return null;
    }
  }

  @override
  Widget build(BuildContext context) {
    final bytes = value.isNotEmpty ? _bytesOf(value) : null;
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: value.isNotEmpty ? AppColors.primary.withValues(alpha: 0.45) : Colors.black12),
        color: Colors.white.withValues(alpha: 0.6),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text(label, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5))),
          if (value.isNotEmpty)
            InkWell(
              onTap: onClear,
              child: const Padding(padding: EdgeInsets.all(2), child: Icon(Icons.delete_outline_rounded, size: 17, color: AppColors.danger)),
            ),
        ]),
        const SizedBox(height: 8),
        InkWell(
          onTap: busy ? null : onPick,
          borderRadius: BorderRadius.circular(12),
          child: Container(
            height: 112,
            width: double.infinity,
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(12),
              color: Colors.black.withValues(alpha: 0.04),
            ),
            clipBehavior: Clip.antiAlias,
            child: busy
                ? const Center(child: SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2)))
                : bytes != null
                    ? Image.memory(bytes, fit: BoxFit.cover)
                    : value.startsWith('http')
                        ? Image.network(value, fit: BoxFit.cover)
                        : Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                            const Icon(Icons.add_a_photo_rounded, size: 24, color: AppColors.primary),
                            const SizedBox(height: 4),
                            Text('Add $label', style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: AppColors.textMuted)),
                          ]),
          ),
        ),
      ]),
    );
  }
}
