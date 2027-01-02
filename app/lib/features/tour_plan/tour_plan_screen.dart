import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:table_calendar/table_calendar.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

typedef _TpQ = ({String mrId, String month});
final _monthPlanProvider = StreamProvider.autoDispose.family<List<TourPlanDay>, _TpQ>(
  (ref, q) => ref.watch(repoProvider).tourPlanMonth(q.mrId, DateTime.parse('${q.month}-01')),
);

/// Monthly TP: calendar → select areas for a day → area doctors auto-distributed → add/remove.
/// Area panel shows how many doctors of each area are planned this month and how many are pending.
class TourPlanScreen extends ConsumerStatefulWidget {
  const TourPlanScreen({super.key, this.embedded = false});
  final bool embedded;
  @override
  ConsumerState<TourPlanScreen> createState() => _TourPlanScreenState();
}

class _TourPlanScreenState extends ConsumerState<TourPlanScreen> {
  DateTime _focused = DateTime.now();
  DateTime _selected = DateTime.now();
  AppUser? _mr; // admin may plan for another MR

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    if (me == null) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    final mr = _mr ?? me;
    final plans = ref.watch(_monthPlanProvider((mrId: mr.id, month: monthKey(_focused))));
    final areas = ref.watch(areasProvider).valueOrNull ?? const <Area>[];
    final rawDoctors = ref.watch(doctorsProvider).valueOrNull ?? const <Doctor>[];
    final parties = ref.watch(partiesProvider).valueOrNull ?? const <Party>[];
    final allDoctors = mergeDoctorsWithDoctorParties(rawDoctors, parties);
    final monthPlans = plans.valueOrNull ?? const <TourPlanDay>[];
    final byDay = {for (final p in monthPlans) p.dateKey: p};
    final today = byDay[dayKey(_selected)];

    // Scope doctors & areas to the selected salesman (admin sees all areas that have active doctors).
    final partyById = {for (final p in parties) p.id: p};
    final partiesByDoc = <String, List<Party>>{};
    for (final p in parties) {
      if (p.relatedDoctorId.isNotEmpty) {
        (partiesByDoc[p.relatedDoctorId] ??= []).add(p);
      }
    }
    bool isMrDoctor(Doctor d) {
      if (mr.canSeeAll) return true;
      final seen = <String>{};
      final linked = <Party>[];
      void addP(Party? p) {
        if (p != null && seen.add(p.id)) linked.add(p);
      }
      for (final pid in d.relatedPartyIds) {
        addP(partyById[pid]);
      }
      if (d.relatedPartyId.isNotEmpty) addP(partyById[d.relatedPartyId]);
      for (final p in partiesByDoc[d.id] ?? const <Party>[]) {
        addP(p);
      }
      if (linked.any((p) => p.mrId == mr.id)) return true;
      final hasExplicitOtherMr = linked.any((p) => p.mrId.isNotEmpty);
      return !hasExplicitOtherMr && (d.createdBy == mr.id || mr.areaIds.contains(d.areaId));
    }

    final doctors = allDoctors.where(isMrDoctor).toList();
    final mrAreaIds = {for (final d in doctors) if (d.areaId.isNotEmpty) d.areaId};
    final mrAreas = areas.where((a) => mrAreaIds.contains(a.id)).toList();
    final editorAreaIds = {...mrAreaIds, ...?today?.areaIds};
    final editorAreas = areas.where((a) => editorAreaIds.contains(a.id)).toList();
    final docById = {for (final d in allDoctors) d.id: d};

    // Area coverage for the month (only areas with at least one doctor of this salesman).
    final plannedIds = <String>{for (final p in monthPlans) ...p.doctors.map((d) => d.doctorId)};
    final coverage = mrAreas.map((a) {
      final inArea = doctors.where((d) => d.areaId == a.id).toList();
      final total = mr.canSeeAll && a.targetDoctors > 0 ? a.targetDoctors : inArea.length;
      final planned = inArea.where((d) => plannedIds.contains(d.id)).length;
      return (area: a, total: total, planned: planned, pending: (total - planned).clamp(0, 9999));
    }).where((c) => c.total > 0).toList();

    return PremiumPage(
      embedded: widget.embedded,
      title: 'Tour plan',
      subtitle: '${mr.name} · ${fmtMonth(_focused)}',
      actions: [
        if (me.canSeeAll)
          IconButton(
            tooltip: 'Choose MR',
            icon: const Icon(Icons.supervisor_account_rounded),
            onPressed: () async {
              final users = ref.read(usersProvider).valueOrNull ?? const <AppUser>[];
              final u = await showPickerSheet<AppUser>(context, title: 'Plan for', items: users, label: (u) => u.name, subtitle: (u) => roleLabel(u.role));
              if (u != null) setState(() => _mr = u);
            },
          ),
      ],
      fab: FloatingActionButton.extended(
        onPressed: () => _openDayEditor(context, mr, _selected, today, editorAreas, doctors),
        icon: const Icon(Icons.edit_calendar_rounded),
        label: Text(today == null ? 'Plan ${fmtDateShort(_selected)}' : 'Edit ${fmtDateShort(_selected)}'),
      ),
      slivers: [
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: GlassCard(
              padding: const EdgeInsets.fromLTRB(8, 8, 8, 12),
              child: TableCalendar<TourPlanDay>(
                firstDay: DateTime(2024),
                lastDay: DateTime(2030, 12, 31),
                focusedDay: _focused,
                startingDayOfWeek: StartingDayOfWeek.monday,
                availableCalendarFormats: const {CalendarFormat.month: 'Month'},
                availableGestures: AvailableGestures.horizontalSwipe,
                selectedDayPredicate: (d) => isSameDay(d, _selected),
                eventLoader: (d) => byDay[dayKey(d)] == null ? const [] : [byDay[dayKey(d)]!],
                onDaySelected: (s, f) => setState(() {
                  _selected = s;
                  _focused = f;
                }),
                onPageChanged: (f) => setState(() => _focused = f),
                headerStyle: const HeaderStyle(titleCentered: true, formatButtonVisible: false, titleTextStyle: TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                daysOfWeekStyle: const DaysOfWeekStyle(weekdayStyle: TextStyle(color: AppColors.textMuted), weekendStyle: TextStyle(color: AppColors.danger)),
                calendarStyle: CalendarStyle(
                  outsideDaysVisible: false,
                  weekendTextStyle: const TextStyle(color: AppColors.danger),
                  todayDecoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: AppColors.primary), color: Colors.transparent),
                  todayTextStyle: const TextStyle(color: AppColors.primary, fontWeight: FontWeight.w800),
                  selectedDecoration: const BoxDecoration(shape: BoxShape.circle, gradient: AppColors.primaryGradient),
                  selectedTextStyle: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800),
                ),
                calendarBuilders: CalendarBuilders(
                  markerBuilder: (context, day, events) {
                    if (events.isEmpty) return null;
                    final n = events.first.doctors.length;
                    return Positioned(
                      bottom: 2,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                        decoration: BoxDecoration(color: AppColors.violet, borderRadius: BorderRadius.circular(8)),
                        child: Text('$n', style: const TextStyle(fontSize: 9, fontWeight: FontWeight.w800, color: Colors.white)),
                      ),
                    );
                  },
                ),
              ),
            ).animate().fadeIn().slideY(begin: 0.06),
          ),
        ),

        // -------- Day-wise TP
        SliverToBoxAdapter(child: SectionHeader('Plan for ${fmtDate(_selected)}')),
        SliverToBoxAdapter(
          child: AnimatedSwitcher(
            duration: const Duration(milliseconds: 350),
            child: today == null
                ? Padding(
                    key: ValueKey('empty-${dayKey(_selected)}'),
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: GlassCard(
                      onTap: () => _openDayEditor(context, mr, _selected, null, editorAreas, doctors),
                      child: const Row(children: [
                        IconBubble(icon: Icons.add_road_rounded, gradient: AppColors.violetGradient),
                        SizedBox(width: 14),
                        Expanded(child: Text('Nothing planned. Tap to select areas — their doctors will be added automatically.', style: TextStyle(color: AppColors.textMuted))),
                      ]),
                    ),
                  )
                : Column(
                    key: ValueKey('plan-${today.id}-${today.doctors.length}'),
                    children: [
                      Padding(
                        padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                        child: Wrap(spacing: 6, runSpacing: 6, children: [
                          for (final a in today.areaNames) Pill(a, icon: Icons.map_rounded, color: AppColors.accent),
                          Pill('${today.doctors.length} doctors', icon: Icons.medical_services_rounded),
                        ]),
                      ),
                      for (final (i, d) in today.doctors.indexed)
                        Padding(
                          padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                          child: GlassCard(
                            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                            onTap: () => context.push('/doctor/${d.doctorId}'),
                            child: Row(children: [
                              Avatar(name: d.doctorName, size: 36),
                              const SizedBox(width: 12),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(d.doctorName, style: const TextStyle(fontWeight: FontWeight.w600)),
                                    if (docById[d.doctorId]?.isCallDueOn(_selected) == true)
                                      const Padding(
                                        padding: EdgeInsets.only(top: 3),
                                        child: Pill('Scheduled call', color: AppColors.primaryDeep, icon: Icons.event_repeat_rounded),
                                      ),
                                  ],
                                ),
                              ),
                              Text(d.areaName, style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
                              const SizedBox(width: 8),
                              Icon(d.visited ? Icons.verified_rounded : Icons.radio_button_unchecked_rounded, color: d.visited ? AppColors.primary : AppColors.textMuted, size: 20),
                            ]),
                          ).stagger(i),
                        ),
                    ],
                  ),
          ),
        ),

        // -------- Area coverage
        SliverToBoxAdapter(child: SectionHeader('Area coverage · ${fmtMonth(_focused)}')),
        SliverList.builder(
          itemCount: coverage.length,
          itemBuilder: (_, i) {
            final c = coverage[i];
            final pct = c.total == 0 ? 0.0 : (c.planned / c.total).clamp(0.0, 1.0);
            return Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
              child: GlassCard(
                padding: const EdgeInsets.all(14),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Expanded(child: Text(c.area.name, style: const TextStyle(fontWeight: FontWeight.w700))),
                    Text('${c.planned}/${c.total}', style: const TextStyle(fontWeight: FontWeight.w800)),
                    const SizedBox(width: 8),
                    Pill(c.pending == 0 ? 'Done' : '${c.pending} pending', color: c.pending == 0 ? AppColors.primary : AppColors.warning),
                  ]),
                  const SizedBox(height: 10),
                  TweenAnimationBuilder<double>(
                    tween: Tween(begin: 0, end: pct),
                    duration: const Duration(milliseconds: 900),
                    curve: Curves.easeOutCubic,
                    builder: (_, v, _) => ClipRRect(
                      borderRadius: BorderRadius.circular(8),
                      child: LinearProgressIndicator(value: v, minHeight: 7, backgroundColor: AppColors.surfaceHigh, color: v >= 1 ? AppColors.primary : AppColors.accent),
                    ),
                  ),
                ]),
              ).stagger(i),
            );
          },
        ),
      ],
    );
  }

  Future<void> _openDayEditor(BuildContext context, AppUser mr, DateTime day, TourPlanDay? existing, List<Area> areas, List<Doctor> doctors) async {
    await showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      builder: (_) => _DayEditor(mr: mr, day: day, existing: existing, areas: areas, doctors: doctors),
    );
  }
}

class _DayEditor extends ConsumerStatefulWidget {
  const _DayEditor({required this.mr, required this.day, required this.existing, required this.areas, required this.doctors});
  final AppUser mr;
  final DateTime day;
  final TourPlanDay? existing;
  final List<Area> areas;
  final List<Doctor> doctors;
  @override
  ConsumerState<_DayEditor> createState() => _DayEditorState();
}

class _DayEditorState extends ConsumerState<_DayEditor> {
  late final Set<String> _areaIds = {...?widget.existing?.areaIds};
  late final Map<String, TpDoctor> _selected = {for (final d in widget.existing?.doctors ?? const <TpDoctor>[]) d.doctorId: d};
  bool _busy = false;

  void _toggleArea(Area a, bool on) {
    setState(() {
      if (on) {
        _areaIds.add(a.id);
        // Area-wise doctors distributed automatically.
        for (final d in widget.doctors.where((d) => d.areaId == a.id)) {
          _selected.putIfAbsent(d.id, () => TpDoctor(doctorId: d.id, doctorName: d.name, areaId: a.id, areaName: a.name));
        }
      } else {
        _areaIds.remove(a.id);
        _selected.removeWhere((_, d) => d.areaId == a.id);
      }
    });
  }

  Future<void> _save() async {
    setState(() => _busy = true);
    try {
      final areaNames = widget.areas.where((a) => _areaIds.contains(a.id)).map((a) => a.name).toList();
      await ref.read(repoProvider).saveTourPlanDay(TourPlanDay(
            mrId: widget.mr.id,
            mrName: widget.mr.name,
            dateKey: dayKey(widget.day),
            monthKey: monthKey(widget.day),
            date: startOfDay(widget.day),
            areaIds: _areaIds.toList(),
            areaNames: areaNames,
            doctors: _selected.values.toList(),
          ));
      if (!mounted) return;
      Navigator.pop(context);
      toast(context, _selected.isEmpty ? 'Plan cleared' : 'Tour plan saved · ${_selected.length} doctors');
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final visibleDoctors = widget.doctors.where((d) => _areaIds.contains(d.areaId)).toList();
    final extra = _selected.values.where((d) => !_areaIds.contains(d.areaId)).toList();
    return SizedBox(
      height: MediaQuery.sizeOf(context).height * 0.88,
      child: Column(children: [
        Text('Plan · ${fmtDate(widget.day)}', style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
        const SizedBox(height: 4),
        Text('${_selected.length} doctors selected', style: const TextStyle(color: AppColors.textMuted)),
        const SizedBox(height: 12),
        SizedBox(
          height: 44,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 16),
            children: [
              for (final a in widget.areas)
                Padding(padding: const EdgeInsets.only(right: 8), child: FilterChip(label: Text(a.name), selected: _areaIds.contains(a.id), onSelected: (v) => _toggleArea(a, v))),
            ],
          ),
        ),
        const Divider(height: 20),
        Expanded(
          child: ListView(padding: const EdgeInsets.symmetric(horizontal: 8), children: [
            if (_areaIds.isEmpty && extra.isEmpty) const EmptyState(icon: Icons.map_outlined, title: 'Select one or more areas', message: 'Doctors of selected areas are added automatically. Untick any you won\'t meet.'),
            for (final d in visibleDoctors)
              CheckboxListTile(
                value: _selected.containsKey(d.id),
                onChanged: (v) => setState(() => v == true
                    ? _selected[d.id] = TpDoctor(doctorId: d.id, doctorName: d.name, areaId: d.areaId, areaName: d.areaName)
                    : _selected.remove(d.id)),
                title: Row(
                  children: [
                    Flexible(child: Text(d.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w600))),
                    if (d.isCallDueOn(widget.day)) ...[
                      const SizedBox(width: 6),
                      const Pill('Call due', color: AppColors.primaryDeep),
                    ],
                  ],
                ),
                subtitle: Text(
                  '${d.areaName}${d.lastVisitAt == null ? '' : ' · last ${fmtDateShort(d.lastVisitAt)}'}${d.callScheduleSummary.isEmpty ? '' : ' · ${d.callScheduleSummary}'}',
                  style: const TextStyle(color: AppColors.textMuted),
                ),
                secondary: Avatar(name: d.name, size: 36),
              ),
            for (final d in extra)
              ListTile(
                leading: Avatar(name: d.doctorName, size: 36),
                title: Text(d.doctorName),
                subtitle: Text(d.areaName),
                trailing: IconButton(icon: const Icon(Icons.remove_circle_outline, color: AppColors.danger), onPressed: () => setState(() => _selected.remove(d.doctorId))),
              ),
            TextButton.icon(
              icon: const Icon(Icons.person_add_alt_rounded),
              label: const Text('Add doctor from another area'),
              onPressed: () async {
                final d = await showPickerSheet<Doctor>(context, title: 'Add doctor', items: widget.doctors.where((d) => !_selected.containsKey(d.id)).toList(), label: (d) => d.name, subtitle: (d) => d.areaName);
                if (d != null) setState(() => _selected[d.id] = TpDoctor(doctorId: d.id, doctorName: d.name, areaId: d.areaId, areaName: d.areaName));
              },
            ),
          ]),
        ),
        SafeArea(
          minimum: const EdgeInsets.fromLTRB(16, 8, 16, 12),
          child: GradientButton(label: _selected.isEmpty && widget.existing != null ? 'Clear plan' : 'Save plan', icon: Icons.check_rounded, loading: _busy, onPressed: _save),
        ),
      ]),
    );
  }
}
