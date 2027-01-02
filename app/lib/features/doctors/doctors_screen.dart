import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

class DoctorsScreen extends ConsumerStatefulWidget {
  const DoctorsScreen({super.key});
  @override
  ConsumerState<DoctorsScreen> createState() => _DoctorsScreenState();
}

class _DoctorsScreenState extends ConsumerState<DoctorsScreen> {
  String _q = '';
  String? _areaId;
  bool _callTodayOnly = false;
  bool _withDueOnly = false;

  String _fmtAmt(double v) => v == v.roundToDouble() ? inrCompact(v) : inr(v);

  @override
  Widget build(BuildContext context) {
    final doctors = ref.watch(doctorsProvider);
    final areas = ref.watch(areasProvider).valueOrNull ?? const <Area>[];
    final parties = ref.watch(partiesProvider).valueOrNull ?? const <Party>[];
    final me = ref.watch(currentUserProvider).valueOrNull;
    final sc = ref.watch(saleControlsProvider).valueOrNull;
    final scope = ref.watch(scopeMrIdProvider);

    bool canSeeOs(Party p) => sc?.canSeePartyOutstanding(p, me) ?? (scope == null || p.mrId.isEmpty || p.mrId == scope);

    final partyById = {for (final p in parties) p.id: p};
    final partiesByDoc = <String, List<Party>>{};
    for (final p in parties) {
      if (p.relatedDoctorId.isNotEmpty) {
        (partiesByDoc[p.relatedDoctorId] ??= []).add(p);
      }
    }

    List<Party> linkedPartiesFor(Doctor d) {
      final seen = <String>{};
      final out = <Party>[];
      void add(Party? p) {
        if (p != null && seen.add(p.id)) out.add(p);
      }

      for (final pid in d.relatedPartyIds) {
        add(partyById[pid]);
      }
      if (d.relatedPartyId.isNotEmpty) add(partyById[d.relatedPartyId]);
      for (final p in partiesByDoc[d.id] ?? const <Party>[]) {
        add(p);
      }
      return out;
    }

    List<Party> duePartiesFor(Doctor d) {
      final due = [
        for (final p in linkedPartiesFor(d))
          if (canSeeOs(p) && p.outstanding > 0.01) p,
      ]..sort((a, b) => b.outstanding.compareTo(a.outstanding));
      return due;
    }

    final allRawDocs = mergeDoctorsWithDoctorParties(doctors.valueOrNull ?? const <Doctor>[], parties);
    final isScopedMr = me != null && !me.canSeeAll;
    bool canSeeDoctor(Doctor d) =>
        !isScopedMr || (sc ?? const SaleControls()).isDoctorAssigned(d, me, parties);
    final allDocs = allRawDocs.where(canSeeDoctor).toList();
    final withDueCount = allDocs.where((d) => duePartiesFor(d).isNotEmpty).length;

    return PremiumPage(
      title: 'Doctors',
      subtitle: '${allDocs.length} doctors in your territory',
      showBack: false,
      actions: [IconButton(tooltip: 'Visit history', icon: const Icon(Icons.history_rounded), onPressed: () => context.push('/visits'))],
      fab: FloatingActionButton.extended(onPressed: () => context.push('/doctor/new'), icon: const Icon(Icons.person_add_alt_1_rounded), label: const Text('Add doctor')),
      slivers: [
        SliverToBoxAdapter(child: SearchBox(hint: 'Search doctor, party, degree, mobile', onChanged: (v) => setState(() => _q = v.toLowerCase()))),
        SliverToBoxAdapter(
          child: SizedBox(
            height: 44,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 16),
              children: [
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: FilterChip(
                    avatar: const Icon(Icons.notifications_active_rounded, size: 15, color: AppColors.primaryDeep),
                    label: Text('Call today (${allDocs.where((d) => d.isCallDueToday).length})'),
                    selected: _callTodayOnly,
                    onSelected: (v) => setState(() => _callTodayOnly = v),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: FilterChip(
                    avatar: const Icon(Icons.account_balance_wallet_rounded, size: 15, color: AppColors.danger),
                    label: Text('With due ($withDueCount)'),
                    selected: _withDueOnly,
                    onSelected: (v) => setState(() => _withDueOnly = v),
                  ),
                ),
                Padding(padding: const EdgeInsets.only(right: 8), child: ChoiceChip(label: const Text('All areas'), selected: _areaId == null, onSelected: (_) => setState(() => _areaId = null))),
                for (final a in areas)
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ChoiceChip(label: Text(a.name), selected: _areaId == a.id, onSelected: (_) => setState(() => _areaId = a.id)),
                  ),
              ],
            ),
          ),
        ),
        const SliverToBoxAdapter(child: SizedBox(height: 8)),
        AsyncSliver(
          value: doctors,
          onRetry: () {
            ref.invalidate(currentUserProvider);
            ref.invalidate(doctorsProvider);
            ref.invalidate(partiesProvider);
            ref.invalidate(areasProvider);
          },
          builder: (all) {
            final combined = mergeDoctorsWithDoctorParties(all, parties);
            final list = combined.where((d) {
              if (!canSeeDoctor(d)) return false;
              if (_callTodayOnly && !d.isCallDueToday) return false;
              if (_withDueOnly && duePartiesFor(d).isEmpty) return false;
              if (_areaId != null && d.areaId != _areaId) return false;
              if (_q.isEmpty) return true;
              final partyNames = linkedPartiesFor(d).map((p) => p.name).join(' ');
              return '${d.name} ${d.degree} ${d.mobile} ${d.areaName} ${d.speciality} ${d.callScheduleSummary} $partyNames'.toLowerCase().contains(_q);
            }).toList();
            if (list.isEmpty) {
              return SliverFillRemaining(
                hasScrollBody: false,
                child: EmptyState(
                  icon: Icons.medical_services_outlined,
                  title: _callTodayOnly
                      ? 'No calls due today'
                      : (_withDueOnly ? 'No pending payments' : 'No doctors yet'),
                  message: _callTodayOnly
                      ? 'Configure doctor call schedules to see due calls here.'
                      : (_withDueOnly ? 'No linked parties with outstanding balance.' : 'Add doctors in your areas to start planning visits.'),
                  action: GradientButton(label: 'Add doctor', expanded: false, icon: Icons.add_rounded, onPressed: () => context.push('/doctor/new')),
                ),
              );
            }
            return SliverList.builder(
              itemCount: list.length,
              itemBuilder: (_, i) {
                final d = list[i];
                final dueParties = duePartiesFor(d);
                final totalDue = dueParties.fold<double>(0, (s, p) => s + p.outstanding);
                return Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 7),
                  child: GlassCard(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                    onTap: () => context.push('/doctor/${d.id}'),
                    child: LayoutBuilder(
                      builder: (context, constraints) {
                        final wide = constraints.maxWidth >= 500;
                        final dialUri = phoneDialUri(d.mobile);
                        final visitPill = Pill(
                          d.lastVisitAt == null ? 'Never visited' : 'Visited ${fmtDateShort(d.lastVisitAt)}',
                          color: d.lastVisitAt == null ? AppColors.warning : AppColors.primaryDeep,
                        );
                        final callBtn = dialUri == null
                            ? null
                            : InkWell(
                                onTap: () async {
                                  try {
                                    await launchUrl(dialUri, mode: LaunchMode.externalApplication);
                                  } catch (_) {
                                    if (context.mounted) toast(context, 'Could not open dialer for ${d.mobile}', error: true);
                                  }
                                },
                                borderRadius: BorderRadius.circular(10),
                                child: Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
                                  decoration: BoxDecoration(
                                    color: AppColors.accentSoft,
                                    borderRadius: BorderRadius.circular(10),
                                    border: Border.all(color: AppColors.accent.withValues(alpha: 0.4)),
                                  ),
                                  child: const Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Icon(Icons.call_rounded, size: 14, color: AppColors.accent),
                                      SizedBox(width: 3),
                                      Text('Call', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.accent)),
                                    ],
                                  ),
                                ),
                              );
                        final addVisitBtn = InkWell(
                          onTap: () => context.push('/visit/new?doctorId=${d.id}'),
                          borderRadius: BorderRadius.circular(10),
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                            decoration: BoxDecoration(
                              color: AppColors.primarySoft,
                              borderRadius: BorderRadius.circular(10),
                              border: Border.all(color: AppColors.primary.withValues(alpha: 0.45)),
                            ),
                            child: const Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Icon(Icons.add_rounded, size: 15, color: AppColors.primaryDeep),
                                SizedBox(width: 3),
                                Text('Add visit', style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: AppColors.primaryDeep)),
                              ],
                            ),
                          ),
                        );

                        return Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              crossAxisAlignment: CrossAxisAlignment.center,
                              children: [
                                Avatar(name: d.name, size: 36, heroTag: 'doc-${d.id}'),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(d.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                                      if ([d.degree, d.areaName].any((e) => e.isNotEmpty) || d.isCallDueToday || d.callScheduleSummary.isNotEmpty || d.opdCount > 0)
                                        Padding(
                                          padding: const EdgeInsets.only(top: 1),
                                          child: Wrap(
                                            spacing: 6,
                                            runSpacing: 3,
                                            crossAxisAlignment: WrapCrossAlignment.center,
                                            children: [
                                              if ([d.degree, d.areaName].any((e) => e.isNotEmpty))
                                                Text([d.degree, d.areaName].where((e) => e.isNotEmpty).join(' · '), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5)),
                                              if (d.isCallDueToday)
                                                const Pill('Call today', color: AppColors.primaryDeep, icon: Icons.notifications_active_rounded)
                                              else if (d.callScheduleSummary.isNotEmpty)
                                                Pill(d.callScheduleSummary, color: AppColors.violet, icon: Icons.event_repeat_rounded),
                                              if (d.opdCount > 0) Pill('OPD ${d.opdCount}', color: AppColors.accent),
                                            ],
                                          ),
                                        ),
                                    ],
                                  ),
                                ),
                                const SizedBox(width: 8),
                                if (wide)
                                  Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      visitPill,
                                      if (totalDue > 0) ...[
                                        const SizedBox(width: 8),
                                        Text(_fmtAmt(totalDue), style: const TextStyle(color: AppColors.danger, fontWeight: FontWeight.w800, fontSize: 13)),
                                      ],
                                      if (callBtn != null) ...[
                                        const SizedBox(width: 8),
                                        callBtn,
                                      ],
                                      const SizedBox(width: 8),
                                      addVisitBtn,
                                    ],
                                  )
                                else
                                  Column(
                                    crossAxisAlignment: CrossAxisAlignment.end,
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          if (totalDue > 0) ...[
                                            Text(_fmtAmt(totalDue), style: const TextStyle(color: AppColors.danger, fontWeight: FontWeight.w800, fontSize: 12.5)),
                                            const SizedBox(width: 6),
                                          ],
                                          visitPill,
                                        ],
                                      ),
                                      const SizedBox(height: 5),
                                      Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          if (callBtn != null) ...[
                                            callBtn,
                                            const SizedBox(width: 6),
                                          ],
                                          addVisitBtn,
                                        ],
                                      ),
                                    ],
                                  ),
                              ],
                            ),
                            if (dueParties.isNotEmpty) ...[
                              const SizedBox(height: 6),
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                                decoration: BoxDecoration(
                                  color: AppColors.danger.withValues(alpha: 0.05),
                                  borderRadius: BorderRadius.circular(10),
                                  border: Border.all(color: AppColors.danger.withValues(alpha: 0.16)),
                                ),
                                child: Column(
                                  children: [
                                    for (final (pi, p) in dueParties.indexed)
                                      InkWell(
                                        onTap: () => context.push('/party/${p.id}'),
                                        child: Padding(
                                          padding: EdgeInsets.only(top: pi == 0 ? 0 : 3),
                                          child: Row(
                                            children: [
                                              const Icon(Icons.storefront_rounded, size: 13, color: AppColors.textMuted),
                                              const SizedBox(width: 6),
                                              Expanded(
                                                child: Text(
                                                  p.name,
                                                  maxLines: 1,
                                                  overflow: TextOverflow.ellipsis,
                                                  style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: AppColors.textSecondary),
                                                ),
                                              ),
                                              const SizedBox(width: 8),
                                              Text(
                                                _fmtAmt(p.outstanding),
                                                style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: AppColors.danger),
                                              ),
                                            ],
                                          ),
                                        ),
                                      ),
                                  ],
                                ),
                              ),
                            ],
                          ],
                        );
                      },
                    ),
                  ).stagger(i),
                );
              },
            );
          },
        ),
      ],
    );
  }
}
