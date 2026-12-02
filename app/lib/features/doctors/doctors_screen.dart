import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/providers.dart';

class DoctorsScreen extends ConsumerStatefulWidget {
  const DoctorsScreen({super.key});
  @override
  ConsumerState<DoctorsScreen> createState() => _DoctorsScreenState();
}

class _DoctorsScreenState extends ConsumerState<DoctorsScreen> {
  String _q = '';
  String? _areaId;

  @override
  Widget build(BuildContext context) {
    final doctors = ref.watch(doctorsProvider);
    final areas = ref.watch(areasProvider).value ?? const [];

    return PremiumPage(
      title: 'Doctors',
      subtitle: '${doctors.value?.length ?? 0} doctors in your territory',
      showBack: false,
      actions: [IconButton(tooltip: 'Visit history', icon: const Icon(Icons.history_rounded), onPressed: () => context.push('/visits'))],
      fab: Padding(
        padding: const EdgeInsets.only(bottom: 84),
        child: FloatingActionButton.extended(onPressed: () => context.push('/doctor/new'), icon: const Icon(Icons.person_add_alt_1_rounded), label: const Text('Add doctor')),
      ),
      slivers: [
        SliverToBoxAdapter(child: SearchBox(hint: 'Search name, degree, mobile', onChanged: (v) => setState(() => _q = v.toLowerCase()))),
        SliverToBoxAdapter(
          child: SizedBox(
            height: 44,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 16),
              children: [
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
          builder: (all) {
            final list = all.where((d) {
              if (_areaId != null && d.areaId != _areaId) return false;
              if (_q.isEmpty) return true;
              return '${d.name} ${d.degree} ${d.mobile} ${d.areaName} ${d.speciality}'.toLowerCase().contains(_q);
            }).toList();
            if (list.isEmpty) {
              return SliverFillRemaining(
                hasScrollBody: false,
                child: EmptyState(
                  icon: Icons.medical_services_outlined,
                  title: 'No doctors yet',
                  message: 'Add doctors in your areas to start planning visits.',
                  action: GradientButton(label: 'Add doctor', expanded: false, icon: Icons.add_rounded, onPressed: () => context.push('/doctor/new')),
                ),
              );
            }
            return SliverList.builder(
              itemCount: list.length,
              itemBuilder: (_, i) {
                final d = list[i];
                return Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                  child: GlassCard(
                    padding: const EdgeInsets.all(14),
                    onTap: () => context.push('/doctor/${d.id}'),
                    child: Row(children: [
                      Avatar(name: d.name, heroTag: 'doc-${d.id}'),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(d.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15.5)),
                          const SizedBox(height: 2),
                          Text([d.degree, d.areaName].where((e) => e.isNotEmpty).join(' · '), style: const TextStyle(color: AppColors.textMuted, fontSize: 12.5)),
                          const SizedBox(height: 6),
                          Wrap(spacing: 6, runSpacing: 4, children: [
                            if (d.opdCount > 0) Pill('OPD ${d.opdCount}', color: AppColors.accent),
                            Pill(d.lastVisitAt == null ? 'Never visited' : 'Visited ${fmtDateShort(d.lastVisitAt)}', color: d.lastVisitAt == null ? AppColors.warning : AppColors.primary),
                          ]),
                        ]),
                      ),
                      IconButton(tooltip: 'Add visit', icon: const Icon(Icons.add_task_rounded, color: AppColors.primary), onPressed: () => context.push('/visit/new?doctorId=${d.id}')),
                    ]),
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
