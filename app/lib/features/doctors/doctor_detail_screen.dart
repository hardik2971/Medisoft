import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

final _doctorVisitsProvider = StreamProvider.autoDispose.family<List<Visit>, String>((ref, id) {
  final now = DateTime.now();
  return ref.watch(repoProvider).visits(doctorId: id, from: DateTime(now.year - 1, now.month, now.day), to: now);
});

class DoctorDetailScreen extends ConsumerWidget {
  const DoctorDetailScreen({super.key, required this.id});
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final sc = ref.watch(saleControlsProvider).valueOrNull;
    final doc = ref.watch(doctorProvider(id));
    final visits = ref.watch(_doctorVisitsProvider(id));
    final d = doc.valueOrNull;
    final allParties = ref.watch(partiesProvider).valueOrNull ?? const <Party>[];
    final linkedIds = <String>{
      if (d != null) ...d.relatedPartyIds,
      if (d != null && d.relatedPartyId.isNotEmpty) d.relatedPartyId,
    };
    final linkedParties = d == null
        ? const <Party>[]
        : allParties.where((p) => (linkedIds.contains(p.id) || p.relatedDoctorId == d.id) && (sc?.isPartyAllowed(p, me, forOrder: true) ?? true)).toList();

    return PremiumPage(
      title: d?.name ?? 'Doctor',
      subtitle: d == null ? null : [d.degree, d.speciality].where((e) => e.isNotEmpty).join(' · '),
      actions: [if (d != null) IconButton(icon: const Icon(Icons.edit_rounded), onPressed: () => context.push('/doctor/$id/edit'))],
      fab: d == null
          ? null
          : FloatingActionButton.extended(onPressed: () => context.push('/visit/new?doctorId=$id'), icon: const Icon(Icons.add_task_rounded), label: const Text('Add visit')),
      slivers: [
        if (doc.isLoading) const SliverToBoxAdapter(child: ShimmerList(count: 3, height: 120)),
        if (d != null) ...[
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: GlassCard(
                padding: const EdgeInsets.all(14),
                child: Row(children: [
                  Avatar(name: d.name, size: 56, heroTag: 'doc-${d.id}'),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(d.areaName, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
                      const SizedBox(height: 6),
                      Wrap(spacing: 6, runSpacing: 6, children: [
                        if (d.isCallDueToday) const Pill('Call today', color: AppColors.primaryDeep, icon: Icons.notifications_active_rounded),
                        Pill('${d.visitCount} visits', icon: Icons.how_to_reg_rounded),
                        if (d.opdCount > 0) Pill('OPD ${d.opdCount}', color: AppColors.accent),
                        if (d.commissionPct > 0) Pill('${d.commissionPct}% comm.', color: AppColors.gold),
                      ]),
                    ]),
                  ),
                ]),
              ),
            ),
          ),
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
              child: GlassCard(
                child: Column(children: [
                  _info(Icons.phone_iphone_rounded, 'Mobile', d.mobile),
                  _info(Icons.alternate_email_rounded, 'Email', d.email),
                  _info(Icons.location_on_outlined, 'Address', d.address),
                  _info(Icons.pin_drop_outlined, 'Location', d.location),
                  _info(Icons.cake_outlined, 'Birthdate', d.birthDate == null ? '' : fmtDate(d.birthDate)),
                  _info(Icons.favorite_outline_rounded, 'Anniversary', d.anniversaryDate == null ? '' : fmtDate(d.anniversaryDate)),
                  _info(Icons.event_repeat_rounded, 'Call schedule', d.callScheduleSummary),
                  _info(Icons.schedule_rounded, 'Call note', d.callNote),
                  _info(Icons.schedule_rounded, 'Last visit', d.lastVisitAt == null ? 'Never' : fmtDateTime(d.lastVisitAt)),
                ]),
              ).stagger(1),
            ),
          ),
          if (d.certificatePhoto.isNotEmpty || d.letterheadPhoto.isNotEmpty) ...[
            const SliverToBoxAdapter(child: SectionHeader('Documents')),
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                child: Row(children: [
                  if (d.certificatePhoto.isNotEmpty)
                    Expanded(child: _docPhotoCard(context, 'Certificate', d.certificatePhoto)),
                  if (d.certificatePhoto.isNotEmpty && d.letterheadPhoto.isNotEmpty) const SizedBox(width: 12),
                  if (d.letterheadPhoto.isNotEmpty)
                    Expanded(child: _docPhotoCard(context, 'Letterhead', d.letterheadPhoto)),
                ]),
              ),
            ),
          ],
          if (linkedParties.isNotEmpty) ...[
            SliverToBoxAdapter(child: SectionHeader('Related ${linkedParties.length == 1 ? 'party' : 'parties (${linkedParties.length})'}')),
            for (final (i, party) in linkedParties.indexed)
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                  child: GlassCard(
                    onTap: () => context.push('/party/${party.id}'),
                    child: Row(children: [
                      const IconBubble(icon: Icons.storefront_rounded),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(party.name, style: const TextStyle(fontWeight: FontWeight.w700)),
                          Text(party.areaName, style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
                        ]),
                      ),
                      if (sc?.canSeePartyOutstanding(party, me) ?? true)
                        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                          const Text('Outstanding', style: TextStyle(color: AppColors.textMuted, fontSize: 11)),
                          Text(inr(party.outstanding), style: TextStyle(fontWeight: FontWeight.w800, color: party.outstanding > 0 ? AppColors.danger : AppColors.primary)),
                        ]),
                    ]),
                  ).stagger(2 + i),
                ),
              ),
          ],
          SliverToBoxAdapter(child: SectionHeader('Visit history', action: 'See all', onAction: () => context.push('/visits?doctorId=$id'))),
          AsyncSliver(
            value: visits,
            builder: (list) => list.isEmpty
                ? const SliverToBoxAdapter(child: EmptyState(icon: Icons.event_busy_rounded, title: 'No visits recorded'))
                : SliverList.builder(
                    itemCount: list.length.clamp(0, 10),
                    itemBuilder: (_, i) => Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 10), child: VisitTimelineTile(visit: list[i], first: i == 0).stagger(i)),
                  ),
          ),
        ],
      ],
    );
  }

  Widget _info(IconData icon, String label, String value) => value.isEmpty
      ? const SizedBox.shrink()
      : Padding(
          padding: const EdgeInsets.symmetric(vertical: 7),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(icon, size: 18, color: AppColors.textMuted),
            const SizedBox(width: 12),
            SizedBox(width: 92, child: Text(label, style: const TextStyle(color: AppColors.textMuted))),
            Expanded(child: Text(value, style: const TextStyle(fontWeight: FontWeight.w600))),
          ]),
        );

  Uint8List? _decodePhoto(String v) {
    final i = v.indexOf('base64,');
    if (i < 0) return null;
    try {
      return base64Decode(v.substring(i + 7));
    } catch (_) {
      return null;
    }
  }

  Widget _docPhotoCard(BuildContext context, String label, String src) {
    final bytes = _decodePhoto(src);
    final Widget imgWidget = bytes != null ? Image.memory(bytes, fit: BoxFit.cover) : Image.network(src, fit: BoxFit.cover);
    return GlassCard(
      padding: const EdgeInsets.all(10),
      onTap: () => showDialog<void>(
        context: context,
        builder: (ctx) => Dialog(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 8, 4),
              child: Row(children: [
                Text(label, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                const Spacer(),
                IconButton(onPressed: () => Navigator.pop(ctx), icon: const Icon(Icons.close_rounded)),
              ]),
            ),
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 520),
              child: InteractiveViewer(child: bytes != null ? Image.memory(bytes, fit: BoxFit.contain) : Image.network(src, fit: BoxFit.contain)),
            ),
            const SizedBox(height: 12),
          ]),
        ),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(label, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5)),
        const SizedBox(height: 8),
        ClipRRect(borderRadius: BorderRadius.circular(10), child: SizedBox(height: 110, width: double.infinity, child: imgWidget)),
      ]),
    );
  }
}

class VisitTimelineTile extends StatelessWidget {
  const VisitTimelineTile({super.key, required this.visit, this.first = false, this.showDoctor = false});
  final Visit visit;
  final bool first;
  final bool showDoctor;
  @override
  Widget build(BuildContext context) => GlassCard(
        padding: const EdgeInsets.all(14),
        onTap: showDoctor && visit.doctorId.isNotEmpty ? () => context.push('/doctor/${visit.doctorId}') : null,
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Column(children: [
            Container(
              width: 12,
              height: 12,
              decoration: BoxDecoration(shape: BoxShape.circle, gradient: first ? AppColors.primaryGradient : null, color: first ? null : AppColors.textMuted),
            ),
          ]),
          const SizedBox(width: 14),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(child: Text(showDoctor ? visit.doctorName : fmtDate(visit.visitAt), style: const TextStyle(fontWeight: FontWeight.w700))),
                Text(showDoctor ? fmtDateTime(visit.visitAt) : fmtTime(visit.visitAt), style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
              ]),
              if (showDoctor) Text(visit.areaName, style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
              if (visit.note.isNotEmpty) ...[const SizedBox(height: 6), Text(visit.note)],
              const SizedBox(height: 6),
              Wrap(spacing: 6, runSpacing: 4, children: [
                Pill(visit.mrName, color: AppColors.accent, icon: Icons.person_rounded),
                if (visit.isOtherDoctor) const Pill('Other DR', color: AppColors.gold),
                for (final p in visit.productsDetailed) Pill(p, color: AppColors.violet),
              ]),
            ]),
          ),
        ]),
      );
}
