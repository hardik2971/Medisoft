import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';
import '../doctors/doctor_detail_screen.dart';
import '../tour_plan/tour_plan_screen.dart';

/// Unified Visits & Tour Plan screen: Log Visit, Tour Plan, and Visit History (Today by default).
class VisitsHubScreen extends StatefulWidget {
  const VisitsHubScreen({super.key, this.initialTab = 2, this.doctorId});
  final int initialTab;
  final String? doctorId;

  @override
  State<VisitsHubScreen> createState() => _VisitsHubScreenState();
}

class _VisitsHubScreenState extends State<VisitsHubScreen> {
  late int _tab = widget.initialTab.clamp(0, 2);

  @override
  Widget build(BuildContext context) {
    final canPop = Navigator.of(context).canPop();
    return Scaffold(
      backgroundColor: AppColors.bg,
      appBar: AppBar(
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        automaticallyImplyLeading: canPop,
        title: const Text('Visits & Tour Plan', style: TextStyle(fontWeight: FontWeight.w800)),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(54),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
            child: SegmentedButton<int>(
              showSelectedIcon: false,
              segments: const [
                ButtonSegment(value: 0, label: Text('Add visit'), icon: Icon(Icons.add_location_alt_outlined, size: 16)),
                ButtonSegment(value: 1, label: Text('Tour plan'), icon: Icon(Icons.calendar_month_outlined, size: 16)),
                ButtonSegment(value: 2, label: Text('Visit history'), icon: Icon(Icons.history_rounded, size: 16)),
              ],
              selected: {_tab},
              onSelectionChanged: (s) => setState(() => _tab = s.first),
            ),
          ),
        ),
      ),
      body: IndexedStack(
        index: _tab,
        children: [
          VisitFormScreen(
            doctorId: widget.doctorId,
            embedded: true,
            onSaved: () => setState(() => _tab = 2),
          ),
          const TourPlanScreen(embedded: true),
          VisitHistoryScreen(doctorId: widget.doctorId, embedded: true),
        ],
      ),
    );
  }
}

/// Add visit → Doctor, Date–Time, Note. Supports "Also add other DR" (unlisted doctor met on the round).
class VisitFormScreen extends ConsumerStatefulWidget {
  const VisitFormScreen({super.key, this.doctorId, this.embedded = false, this.onSaved});
  final String? doctorId;
  final bool embedded;
  final VoidCallback? onSaved;
  @override
  ConsumerState<VisitFormScreen> createState() => _VisitFormScreenState();
}

class _VisitFormScreenState extends ConsumerState<VisitFormScreen> {
  Doctor? _doctor;
  bool _other = false;
  final _otherName = TextEditingController();
  final _otherArea = TextEditingController();
  final _note = TextEditingController();
  DateTime _at = DateTime.now();
  final Set<String> _products = {};
  bool _busy = false;
  bool _init = false;

  Future<void> _save() async {
    final user = ref.read(currentUserProvider).valueOrNull;
    if (user == null) return;
    if (!_other && _doctor == null) {
      toast(context, 'Select a doctor', error: true);
      return;
    }
    if (_other && _otherName.text.trim().isEmpty) {
      toast(context, 'Enter the doctor name', error: true);
      return;
    }
    setState(() => _busy = true);
    try {
      await ref.read(repoProvider).addVisit(Visit(
            doctorId: _other ? '' : _doctor!.id,
            doctorName: _other ? _otherName.text.trim() : _doctor!.name,
            areaName: _other ? _otherArea.text.trim() : _doctor!.areaName,
            mrId: user.id,
            mrName: user.name,
            visitAt: _at,
            note: _note.text.trim(),
            isOtherDoctor: _other,
            productsDetailed: _products.toList(),
          ));
      if (!mounted) return;
      toast(context, 'Visit saved');
      if (widget.embedded && widget.onSaved != null) {
        _note.clear();
        _products.clear();
        widget.onSaved!();
      } else {
        context.pop();
      }
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final parties = ref.watch(partiesProvider).valueOrNull ?? const <Party>[];
    final doctors = mergeDoctorsWithDoctorParties(ref.watch(doctorsProvider).valueOrNull ?? const <Doctor>[], parties);
    final me = ref.watch(currentUserProvider).valueOrNull;
    final sc = ref.watch(saleControlsProvider).valueOrNull;
    final allProducts = ref.watch(productsProvider).valueOrNull ?? const <Product>[];
    final products = allProducts
        .where((p) => isMediportCompany(p.company) && (sc?.isProductAllowed(p, me?.isAdmin == true ? null : me?.id) ?? (p.active && !p.saleBlocked)))
        .toList()
      ..sort((a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()));
    if (!_init && widget.doctorId != null && doctors.isNotEmpty) {
      _doctor = doctors.where((d) => d.id == widget.doctorId).firstOrNull;
      _init = true;
    }

    return PremiumPage(
      embedded: widget.embedded,
      title: 'Add visit',
      subtitle: 'Log a doctor call',
      bottom: SafeArea(minimum: const EdgeInsets.fromLTRB(16, 0, 16, 12), child: GradientButton(label: 'Save visit', icon: Icons.check_rounded, loading: _busy, onPressed: _save)),
      slivers: [
        SliverPadding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          sliver: SliverList.list(children: [
            GlassCard(
              child: Column(children: [
                SegmentedButton<bool>(
                  segments: const [
                    ButtonSegment(value: false, label: Text('Listed doctor'), icon: Icon(Icons.verified_user_rounded)),
                    ButtonSegment(value: true, label: Text('Other DR'), icon: Icon(Icons.person_search_rounded)),
                  ],
                  selected: {_other},
                  onSelectionChanged: (s) => setState(() => _other = s.first),
                ),
                const SizedBox(height: 18),
                AnimatedSwitcher(
                  duration: const Duration(milliseconds: 350),
                  transitionBuilder: (c, a) => FadeTransition(opacity: a, child: SizeTransition(sizeFactor: a, child: c)),
                  child: _other
                      ? Column(key: const ValueKey('o'), children: [
                          AppField(label: 'Doctor name *', controller: _otherName, icon: Icons.badge_outlined),
                          AppField(label: 'Area / place', controller: _otherArea, icon: Icons.map_outlined),
                        ])
                      : PickerField(
                          key: const ValueKey('l'),
                          label: 'Doctor *',
                          icon: Icons.medical_services_outlined,
                          value: _doctor == null ? null : '${_doctor!.name} · ${_doctor!.areaName}',
                          onTap: () async {
                            final d = await showPickerSheet<Doctor>(context, title: 'Select doctor', items: doctors, label: (d) => d.name, subtitle: (d) => '${d.degree} · ${d.areaName}');
                            if (d != null) setState(() => _doctor = d);
                          },
                        ),
                ),
              ]),
            ).stagger(0),
            const SizedBox(height: 14),
            GlassCard(
              child: Column(children: [
                Row(children: [
                  Expanded(
                    flex: 3,
                    child: DateField(
                      label: 'Date',
                      icon: Icons.event_rounded,
                      value: _at,
                      firstDate: DateTime.now().subtract(const Duration(days: 60)),
                      lastDate: DateTime.now(),
                      onChanged: (d) {
                        if (d != null) setState(() => _at = DateTime(d.year, d.month, d.day, _at.hour, _at.minute));
                      },
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    flex: 2,
                    child: PickerField(
                      label: 'Time',
                      icon: Icons.schedule_rounded,
                      value: fmtTime(_at),
                      onTap: () async {
                        final t = await showTimePicker(context: context, initialTime: TimeOfDay.fromDateTime(_at));
                        if (t != null) setState(() => _at = DateTime(_at.year, _at.month, _at.day, t.hour, t.minute));
                      },
                    ),
                  ),
                ]),
                AppField(label: 'Note during visit', controller: _note, icon: Icons.sticky_note_2_outlined, maxLines: 4, caps: TextCapitalization.sentences),
              ]),
            ).stagger(1),
            if (products.isNotEmpty) ...[
              const SectionHeader('Products detailed'),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: products.map((p) {
                  final sel = _products.contains(p.name);
                  return FilterChip(label: Text(p.name), selected: sel, onSelected: (v) => setState(() => v ? _products.add(p.name) : _products.remove(p.name)));
                }).toList(),
              ).stagger(2),
            ],
          ]),
        ),
      ],
    );
  }
}

class VisitHistoryScreen extends ConsumerStatefulWidget {
  const VisitHistoryScreen({super.key, this.doctorId, this.embedded = false});
  final String? doctorId;
  final bool embedded;
  @override
  ConsumerState<VisitHistoryScreen> createState() => _VisitHistoryScreenState();
}

class _VisitHistoryScreenState extends ConsumerState<VisitHistoryScreen> {
  DateTime _from = DateTime.now();
  DateTime _to = DateTime.now();
  String? _mrId;

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final scope = ref.watch(scopeMrIdProvider);
    final mrId = scope ?? _mrId;
    final users = me?.canSeeAll == true ? (ref.watch(usersProvider).valueOrNull ?? const <AppUser>[]) : const <AppUser>[];
    final visits = ref.watch(_visitsProvider((mrId: mrId, doctorId: widget.doctorId, from: dayKey(_from), to: dayKey(_to))));

    return PremiumPage(
      embedded: widget.embedded,
      title: 'Visit history',
      subtitle: '${fmtDateShort(_from)} → ${fmtDateShort(_to)}',
      slivers: [
        SliverToBoxAdapter(child: DateRangeBar(from: _from, to: _to, onChanged: (f, t) => setState(() { _from = f; _to = t; }))),
        if (users.isNotEmpty)
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
              child: PickerField(
                label: 'Medical rep',
                icon: Icons.badge_outlined,
                value: users.where((u) => u.id == _mrId).firstOrNull?.name ?? 'All MRs',
                onClear: _mrId == null ? null : () => setState(() => _mrId = null),
                onTap: () async {
                  final u = await showPickerSheet<AppUser>(context, title: 'Select MR', items: users, label: (u) => u.name, subtitle: (u) => roleLabel(u.role));
                  if (u != null) setState(() => _mrId = u.id);
                },
              ),
            ),
          ),
        AsyncSliver(
          value: visits,
          builder: (list) {
            if (list.isEmpty) return const SliverFillRemaining(hasScrollBody: false, child: EmptyState(icon: Icons.event_busy_rounded, title: 'No visits in this range'));
            return SliverList.list(children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 8, 20, 10),
                child: Row(children: [
                  Pill('${list.length} visits', icon: Icons.how_to_reg_rounded),
                  const SizedBox(width: 8),
                  Pill('${list.map((v) => v.doctorName).toSet().length} doctors', color: AppColors.accent),
                ]),
              ),
              for (final (i, v) in list.indexed) Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 10), child: VisitTimelineTile(visit: v, showDoctor: true, first: i == 0).stagger(i)),
            ]);
          },
        ),
      ],
    );
  }
}

typedef _VisitQ = ({String? mrId, String? doctorId, String from, String to});

final _visitsProvider = StreamProvider.autoDispose.family<List<Visit>, _VisitQ>((ref, q) => ref.watch(repoProvider).visits(
      mrId: q.mrId,
      doctorId: q.doctorId,
      from: DateTime.parse(q.from),
      to: DateTime.parse(q.to),
    ));
