import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

// ============================================================ Areas
/// Area master with doctor target per area (e.g. Botad 50, Vinchhiya 15, Paliyad 10, Gadhada 5).
class AreasScreen extends ConsumerWidget {
  const AreasScreen({super.key});

  Future<void> _edit(BuildContext context, WidgetRef ref, [Area? a]) async {
    final name = TextEditingController(text: a?.name);
    final target = TextEditingController(text: a == null || a.targetDoctors == 0 ? '' : '${a.targetDoctors}');
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => Padding(
        padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.viewInsetsOf(ctx).bottom + 20),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(a == null ? 'New area' : 'Edit area', style: Theme.of(ctx).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
          const SizedBox(height: 16),
          AppField(label: 'Area name', controller: name, icon: Icons.map_outlined),
          AppField(label: 'Target doctors in area', controller: target, icon: Icons.flag_outlined, keyboard: TextInputType.number),
          GradientButton(label: 'Save', icon: Icons.check_rounded, onPressed: () => Navigator.pop(ctx, true)),
        ]),
      ),
    );
    if (ok != true || name.text.trim().isEmpty) return;
    await ref.read(repoProvider).saveArea(Area(id: a?.id ?? '', name: name.text.trim(), targetDoctors: int.tryParse(target.text) ?? 0));
    if (context.mounted) toast(context, 'Area saved');
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final areas = ref.watch(areasProvider);
    final doctors = ref.watch(doctorsProvider).valueOrNull ?? const <Doctor>[];
    final isAdmin = ref.watch(currentUserProvider).valueOrNull?.isAdmin == true;
    return PremiumPage(
      title: 'Areas',
      subtitle: 'Territory & doctor targets',
      fab: isAdmin ? FloatingActionButton.extended(onPressed: () => _edit(context, ref), icon: const Icon(Icons.add_location_alt_rounded), label: const Text('Area')) : null,
      slivers: [
        AsyncSliver(
          value: areas,
          builder: (list) => list.isEmpty
              ? const SliverFillRemaining(hasScrollBody: false, child: EmptyState(icon: Icons.map_outlined, title: 'No areas yet'))
              : SliverList.builder(
                  itemCount: list.length,
                  itemBuilder: (_, i) {
                    final a = list[i];
                    final n = doctors.where((d) => d.areaId == a.id).length;
                    return Padding(
                      padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                      child: GlassCard(
                        padding: const EdgeInsets.all(14),
                        onTap: isAdmin ? () => _edit(context, ref, a) : null,
                        child: Row(children: [
                          const IconBubble(icon: Icons.location_city_rounded, gradient: AppColors.goldGradient, size: 42),
                          const SizedBox(width: 12),
                          Expanded(child: Text(a.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15))),
                          Pill('$n doctors', color: AppColors.accent),
                          const SizedBox(width: 6),
                          if (a.targetDoctors > 0) Pill('target ${a.targetDoctors}', color: AppColors.gold),
                        ]),
                      ).stagger(i),
                    );
                  },
                ),
        ),
      ],
    );
  }
}

// ============================================================ Users / salesmen
class UsersScreen extends ConsumerWidget {
  const UsersScreen({super.key});

  Future<void> _create(BuildContext context, WidgetRef ref) async {
    final name = TextEditingController();
    final username = TextEditingController();
    final email = TextEditingController();
    final mobile = TextEditingController();
    final pass = TextEditingController();
    var role = 'mr';
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => Padding(
          padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.viewInsetsOf(ctx).bottom + 20),
          child: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Text('New user', style: Theme.of(ctx).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
              const SizedBox(height: 16),
              AppField(label: 'Full name', controller: name, icon: Icons.badge_outlined),
              AppField(label: 'Username', controller: username, icon: Icons.alternate_email_rounded, caps: TextCapitalization.none),
              AppField(label: 'Email', controller: email, icon: Icons.mail_outline_rounded, keyboard: TextInputType.emailAddress, caps: TextCapitalization.none),
              AppField(label: 'Mobile', controller: mobile, icon: Icons.phone_iphone_rounded, keyboard: TextInputType.phone),
              AppField(label: 'Temporary password (min 6)', controller: pass, icon: Icons.lock_outline_rounded, caps: TextCapitalization.none),
              SegmentedButton<String>(
                segments: const [ButtonSegment(value: 'mr', label: Text('MR')), ButtonSegment(value: 'manager', label: Text('Manager')), ButtonSegment(value: 'admin', label: Text('Admin'))],
                selected: {role},
                onSelectionChanged: (s) => setS(() => role = s.first),
              ),
              const SizedBox(height: 16),
              GradientButton(label: 'Create user', icon: Icons.person_add_alt_1_rounded, onPressed: () => Navigator.pop(ctx, true)),
            ]),
          ),
        ),
      ),
    );
    if (ok != true) return;
    try {
      await ref.read(repoProvider).call('createUser', {
        'name': name.text.trim(),
        'username': username.text.trim().toLowerCase(),
        'email': email.text.trim(),
        'mobile': mobile.text.trim(),
        'password': pass.text,
        'role': role,
      });
      if (context.mounted) toast(context, 'User created');
    } catch (e) {
      if (context.mounted) toast(context, friendlyError(e), error: true);
    }
  }

  Future<void> _assignAreas(BuildContext context, WidgetRef ref, AppUser u) async {
    final areas = ref.read(areasProvider).valueOrNull ?? const <Area>[];
    final sel = {...u.areaIds};
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => SizedBox(
          height: MediaQuery.sizeOf(ctx).height * 0.7,
          child: Column(children: [
            Text('Areas for ${u.name}', style: Theme.of(ctx).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
            Expanded(
              child: ListView(children: [
                for (final a in areas) CheckboxListTile(value: sel.contains(a.id), title: Text(a.name), onChanged: (v) => setS(() => v == true ? sel.add(a.id) : sel.remove(a.id))),
              ]),
            ),
            SafeArea(minimum: const EdgeInsets.all(16), child: GradientButton(label: 'Save', onPressed: () => Navigator.pop(ctx, true))),
          ]),
        ),
      ),
    );
    if (ok != true) return;
    try {
      await ref.read(repoProvider).call('updateUser', {'uid': u.id, 'areaIds': sel.toList()});
      if (context.mounted) toast(context, 'Areas updated');
    } catch (e) {
      if (context.mounted) toast(context, friendlyError(e), error: true);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final users = ref.watch(usersProvider);
    final areas = ref.watch(areasProvider).valueOrNull ?? const <Area>[];
    return PremiumPage(
      title: 'Users',
      subtitle: 'Salesmen, managers & admins',
      fab: FloatingActionButton.extended(onPressed: () => _create(context, ref), icon: const Icon(Icons.person_add_alt_1_rounded), label: const Text('User')),
      slivers: [
        AsyncSliver(
          value: users,
          builder: (list) => SliverList.builder(
            itemCount: list.length,
            itemBuilder: (_, i) {
              final u = list[i];
              final names = areas.where((a) => u.areaIds.contains(a.id)).map((a) => a.name).join(', ');
              return Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                child: GlassCard(
                  padding: const EdgeInsets.all(14),
                  onTap: () => _assignAreas(context, ref, u),
                  child: Row(children: [
                    Avatar(name: u.name),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(u.name, style: const TextStyle(fontWeight: FontWeight.w700)),
                        Text('@${u.username} · ${u.email}', style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
                        if (names.isNotEmpty) Text(names, style: const TextStyle(color: AppColors.accent, fontSize: 12)),
                      ]),
                    ),
                    Pill(roleLabel(u.role), color: u.isAdmin ? AppColors.gold : AppColors.primary),
                  ]),
                ).stagger(i),
              );
            },
          ),
        ),
      ],
    );
  }
}

// ============================================================ Companies (imported from Excel CompanyMaster)
class CompaniesScreen extends ConsumerWidget {
  const CompaniesScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final companies = ref.watch(companiesProvider);
    return PremiumPage(
      title: 'Companies',
      subtitle: 'Financial years from company master',
      slivers: [
        AsyncSliver(
          value: companies,
          builder: (list) => list.isEmpty
              ? const SliverFillRemaining(hasScrollBody: false, child: EmptyState(icon: Icons.business_outlined, title: 'No companies', message: 'Run the Excel seed script to import CompanyMaster.'))
              : SliverList.builder(
                  itemCount: list.length,
                  itemBuilder: (_, i) {
                    final c = list[i];
                    return Padding(
                      padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                      child: GlassCard(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Row(children: [
                            const IconBubble(icon: Icons.business_rounded, size: 42),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                Text(c.name, style: const TextStyle(fontWeight: FontWeight.w800)),
                                Text(c.id, style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
                              ]),
                            ),
                            Pill('${fmtDateShort(c.fromDate)} – ${fmtDate(c.toDate)}', color: AppColors.accent),
                          ]),
                          const SizedBox(height: 10),
                          Text('${c.address}, ${c.city}, ${c.state}', style: const TextStyle(color: AppColors.textMuted)),
                          const SizedBox(height: 6),
                          Wrap(spacing: 6, runSpacing: 6, children: [
                            if (c.gstin.isNotEmpty) Pill('GST ${c.gstin}', color: AppColors.gold),
                            if (c.dl1.isNotEmpty) Pill('DL ${c.dl1}', color: AppColors.violet),
                            if (c.dl2.isNotEmpty) Pill('DL ${c.dl2}', color: AppColors.violet),
                            if (c.phone.isNotEmpty) Pill(c.phone, color: AppColors.primary, icon: Icons.phone_rounded),
                          ]),
                        ]),
                      ).stagger(i),
                    );
                  },
                ),
        ),
      ],
    );
  }
}
