import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

class RemindersScreen extends ConsumerStatefulWidget {
  const RemindersScreen({super.key});

  @override
  ConsumerState<RemindersScreen> createState() => _RemindersScreenState();
}

class _RemindersScreenState extends ConsumerState<RemindersScreen> {
  String _tab = 'active'; // 'active' | 'completed'

  String _repeatLabel(String r) => switch (r) {
        'daily' => 'Daily',
        'weekly' => 'Weekly',
        'monthly' => 'Monthly',
        _ => 'Once',
      };

  @override
  Widget build(BuildContext context) {
    final remsAsync = ref.watch(mrRemindersProvider);
    final all = remsAsync.valueOrNull ?? const <MrReminder>[];
    final now = DateTime.now();
    final active = all.where((r) => !r.completed).toList();
    final completed = all.where((r) => r.completed).toList()
      ..sort((a, b) => (b.completedAt ?? b.dueAt).compareTo(a.completedAt ?? a.dueAt));
    final list = _tab == 'active' ? active : completed;
    final todayCount = active.where((r) => r.isDueOnOrBeforeEndOfToday(now)).length;

    return Scaffold(
      backgroundColor: AppColors.bg,
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('Reminders'),
            Text(
              '$todayCount due today · ${active.length} active',
              style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5, fontWeight: FontWeight.w500),
            ),
          ],
        ),
        actions: [
          FilledButton.icon(
            style: FilledButton.styleFrom(
              backgroundColor: AppColors.primaryDeep,
              minimumSize: const Size(0, 34),
              padding: const EdgeInsets.symmetric(horizontal: 12),
            ),
            onPressed: () => _openFormSheet(context, null),
            icon: const Icon(Icons.add_alarm_rounded, size: 17),
            label: const Text('Add Reminder', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800)),
          ),
          const SizedBox(width: 12),
        ],
      ),
      body: AuroraBackground(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 10, 16, 6),
              child: Row(
                children: [
                  ChoiceChip(
                    label: Text('Active (${active.length})'),
                    selected: _tab == 'active',
                    onSelected: (_) => setState(() => _tab = 'active'),
                  ),
                  const SizedBox(width: 8),
                  ChoiceChip(
                    label: Text('Completed (${completed.length})'),
                    selected: _tab == 'completed',
                    onSelected: (_) => setState(() => _tab = 'completed'),
                  ),
                ],
              ),
            ),
            Expanded(
              child: remsAsync.isLoading && all.isEmpty
                  ? const ShimmerList(count: 4)
                  : list.isEmpty
                      ? EmptyState(
                          icon: Icons.alarm_on_rounded,
                          title: _tab == 'active' ? 'No active reminders' : 'No completed reminders',
                          message: _tab == 'active'
                              ? 'Add personal reminders with date, time and repetition.'
                              : null,
                          action: _tab == 'active'
                              ? FilledButton.icon(
                                  onPressed: () => _openFormSheet(context, null),
                                  icon: const Icon(Icons.add_alarm_rounded, size: 18),
                                  label: const Text('Add Reminder'),
                                )
                              : null,
                        )
                      : ListView.separated(
                          padding: const EdgeInsets.fromLTRB(16, 6, 16, 24),
                          itemCount: list.length,
                          separatorBuilder: (_, _) => const SizedBox(height: 8),
                          itemBuilder: (_, i) {
                            final r = list[i];
                            final dueToday = r.isDueOnOrBeforeEndOfToday(now);
                            final overdue = !r.completed && r.effectiveAt.isBefore(now);
                            return GlassCard(
                              padding: const EdgeInsets.all(12),
                              borderColor: overdue
                                  ? AppColors.danger.withValues(alpha: 0.55)
                                  : (dueToday ? AppColors.warning.withValues(alpha: 0.5) : null),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    children: [
                                      Pill(
                                        _repeatLabel(r.repeat),
                                        color: r.repeat == 'none' ? AppColors.accent : AppColors.violet,
                                      ),
                                      const SizedBox(width: 6),
                                      if (overdue)
                                        const Pill('Overdue', color: AppColors.danger)
                                      else if (dueToday)
                                        const Pill('Today', color: AppColors.warning),
                                      const Spacer(),
                                      Text(
                                        fmtDateTime(r.effectiveAt),
                                        style: TextStyle(
                                          fontSize: 11.5,
                                          fontWeight: FontWeight.w700,
                                          color: overdue ? AppColors.danger : AppColors.textMuted,
                                        ),
                                      ),
                                      IconButton(
                                        tooltip: 'Delete',
                                        visualDensity: VisualDensity.compact,
                                        padding: const EdgeInsets.only(left: 4),
                                        constraints: const BoxConstraints(),
                                        onPressed: () => ref.read(repoProvider).deleteMrReminder(r.id),
                                        icon: const Icon(Icons.delete_outline_rounded, size: 18, color: AppColors.danger),
                                      ),
                                    ],
                                  ),
                                  const SizedBox(height: 6),
                                  Text(
                                    r.title,
                                    style: TextStyle(
                                      fontWeight: FontWeight.w800,
                                      fontSize: 14,
                                      decoration: r.completed ? TextDecoration.lineThrough : null,
                                    ),
                                  ),
                                  if (r.partyName.isNotEmpty || r.doctorName.isNotEmpty) ...[
                                    const SizedBox(height: 3),
                                    Text(
                                      [
                                        if (r.doctorName.isNotEmpty) 'Dr. ${r.doctorName}',
                                        if (r.partyName.isNotEmpty) r.partyName,
                                      ].join(' · '),
                                      style: const TextStyle(color: AppColors.primaryDeep, fontSize: 12, fontWeight: FontWeight.w600),
                                    ),
                                  ],
                                  if (r.note.isNotEmpty) ...[
                                    const SizedBox(height: 3),
                                    Text(r.note, style: const TextStyle(color: AppColors.textSecondary, fontSize: 12)),
                                  ],
                                  if (!r.completed) ...[
                                    const SizedBox(height: 10),
                                    Row(
                                      children: [
                                        Expanded(
                                          child: FilledButton.icon(
                                            style: FilledButton.styleFrom(
                                              backgroundColor: AppColors.primaryDeep,
                                              minimumSize: const Size(0, 36),
                                            ),
                                            onPressed: () async {
                                              await ref.read(repoProvider).completeMrReminder(r);
                                              if (!context.mounted) return;
                                              toast(
                                                context,
                                                r.repeat == 'none'
                                                    ? 'Reminder completed ✓'
                                                    : 'Completed · scheduled next (${_repeatLabel(r.repeat)}) ✓',
                                              );
                                            },
                                            icon: const Icon(Icons.check_rounded, size: 16),
                                            label: Text(
                                              r.repeat == 'none' ? 'Complete' : 'Complete (Next)',
                                              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800),
                                            ),
                                          ),
                                        ),
                                        const SizedBox(width: 8),
                                        Expanded(
                                          child: OutlinedButton.icon(
                                            style: OutlinedButton.styleFrom(
                                              minimumSize: const Size(0, 36),
                                              foregroundColor: AppColors.warning,
                                              side: BorderSide(color: AppColors.warning.withValues(alpha: 0.6)),
                                            ),
                                            onPressed: () => _pickSnooze(context, r),
                                            icon: const Icon(Icons.snooze_rounded, size: 16),
                                            label: const Text('Snooze', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800)),
                                          ),
                                        ),
                                        IconButton(
                                          tooltip: 'Edit',
                                          onPressed: () => _openFormSheet(context, r),
                                          icon: const Icon(Icons.edit_outlined, size: 19),
                                        ),
                                      ],
                                    ),
                                  ],
                                ],
                              ),
                            );
                          },
                        ),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _pickSnooze(BuildContext context, MrReminder r) async {
    final now = DateTime.now();
    final choice = await showModalBottomSheet<DateTime>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('Snooze "${r.title}"', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
              const SizedBox(height: 10),
              ListTile(
                leading: const Icon(Icons.schedule_rounded),
                title: const Text('In 15 minutes'),
                onTap: () => Navigator.pop(ctx, now.add(const Duration(minutes: 15))),
              ),
              ListTile(
                leading: const Icon(Icons.schedule_rounded),
                title: const Text('In 1 hour'),
                onTap: () => Navigator.pop(ctx, now.add(const Duration(hours: 1))),
              ),
              ListTile(
                leading: const Icon(Icons.wb_sunny_outlined),
                title: const Text('Tomorrow 9:00 AM'),
                onTap: () => Navigator.pop(ctx, DateTime(now.year, now.month, now.day + 1, 9, 0)),
              ),
              ListTile(
                leading: const Icon(Icons.edit_calendar_rounded),
                title: const Text('Pick custom date & time…'),
                onTap: () async {
                  final d = await showDatePicker(
                    context: ctx,
                    initialDate: r.effectiveAt.isAfter(now) ? r.effectiveAt : now,
                    firstDate: now.subtract(const Duration(days: 1)),
                    lastDate: now.add(const Duration(days: 365)),
                  );
                  if (d == null || !ctx.mounted) return;
                  final t = await showTimePicker(
                    context: ctx,
                    initialTime: TimeOfDay.fromDateTime(r.effectiveAt),
                  );
                  if (t == null || !ctx.mounted) return;
                  Navigator.pop(ctx, DateTime(d.year, d.month, d.day, t.hour, t.minute));
                },
              ),
            ],
          ),
        ),
      ),
    );
    if (choice == null) return;
    await ref.read(repoProvider).snoozeMrReminder(r.id, choice);
    if (context.mounted) {
      toast(context, 'Snoozed to ${fmtDateTime(choice)}');
    }
  }

  void _openFormSheet(BuildContext context, MrReminder? editing) {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _ReminderFormSheet(editing: editing),
    );
  }
}

class _ReminderFormSheet extends ConsumerStatefulWidget {
  const _ReminderFormSheet({this.editing});
  final MrReminder? editing;

  @override
  ConsumerState<_ReminderFormSheet> createState() => _ReminderFormSheetState();
}

class _ReminderFormSheetState extends ConsumerState<_ReminderFormSheet> {
  final _titleCtrl = TextEditingController();
  final _noteCtrl = TextEditingController();
  DateTime _due = DateTime.now().add(const Duration(hours: 1));
  String _repeat = 'none';
  Party? _party;
  Doctor? _doctor;
  bool _busy = false;
  bool _init = false;

  @override
  void dispose() {
    _titleCtrl.dispose();
    _noteCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final parties = ref.watch(partiesProvider).valueOrNull ?? const <Party>[];
    final doctors = mergeDoctorsWithDoctorParties(ref.watch(doctorsProvider).valueOrNull ?? const <Doctor>[], parties);
    final me = ref.watch(currentUserProvider).valueOrNull;

    if (!_init) {
      _init = true;
      final ed = widget.editing;
      if (ed != null) {
        _titleCtrl.text = ed.title;
        _noteCtrl.text = ed.note;
        _due = ed.dueAt;
        _repeat = ed.repeat;
        if (ed.partyId.isNotEmpty) _party = parties.where((p) => p.id == ed.partyId).firstOrNull;
        if (ed.doctorId.isNotEmpty) _doctor = doctors.where((d) => d.id == ed.doctorId).firstOrNull;
      }
    }

    return Padding(
      padding: EdgeInsets.fromLTRB(16, 12, 16, MediaQuery.viewInsetsOf(context).bottom + 18),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                const IconBubble(icon: Icons.alarm_add_rounded, gradient: AppColors.primaryGradient, size: 36),
                const SizedBox(width: 10),
                Text(widget.editing != null ? 'Edit Reminder' : 'New Reminder', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                const Spacer(),
                IconButton(icon: const Icon(Icons.close_rounded), onPressed: () => Navigator.pop(context)),
              ],
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _titleCtrl,
              decoration: const InputDecoration(labelText: 'Reminder title *', hintText: 'e.g. Follow up Dr. Mehta for order', isDense: true),
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () async {
                      final d = await showDatePicker(
                        context: context,
                        initialDate: _due,
                        firstDate: DateTime.now().subtract(const Duration(days: 1)),
                        lastDate: DateTime.now().add(const Duration(days: 730)),
                      );
                      if (d != null) {
                        setState(() => _due = DateTime(d.year, d.month, d.day, _due.hour, _due.minute));
                      }
                    },
                    icon: const Icon(Icons.calendar_today_rounded, size: 15),
                    label: Text(fmtDate(_due)),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () async {
                      final t = await showTimePicker(context: context, initialTime: TimeOfDay.fromDateTime(_due));
                      if (t != null) {
                        setState(() => _due = DateTime(_due.year, _due.month, _due.day, t.hour, t.minute));
                      }
                    },
                    icon: const Icon(Icons.access_time_rounded, size: 15),
                    label: Text(fmtTime(_due)),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            DropdownButtonFormField<String>(
              initialValue: _repeat,
              decoration: const InputDecoration(labelText: 'Repetition', isDense: true),
              items: const [
                DropdownMenuItem(value: 'none', child: Text('One-time (No repeat)')),
                DropdownMenuItem(value: 'daily', child: Text('Daily')),
                DropdownMenuItem(value: 'weekly', child: Text('Weekly')),
                DropdownMenuItem(value: 'monthly', child: Text('Monthly')),
              ],
              onChanged: (v) => setState(() => _repeat = v ?? 'none'),
            ),
            const SizedBox(height: 10),
            PickerField(
              label: 'Doctor (optional)',
              icon: Icons.medical_services_outlined,
              value: _doctor?.name,
              onClear: _doctor == null ? null : () => setState(() => _doctor = null),
              onTap: () async {
                final d = await showPickerSheet<Doctor>(context, title: 'Select doctor', items: doctors, label: (d) => d.name, subtitle: (d) => d.areaName);
                if (d != null) setState(() => _doctor = d);
              },
            ),
            const SizedBox(height: 8),
            PickerField(
              label: 'Party (optional)',
              icon: Icons.storefront_outlined,
              value: _party?.name,
              onClear: _party == null ? null : () => setState(() => _party = null),
              onTap: () async {
                final p = await showPickerSheet<Party>(context, title: 'Select party', items: parties, label: (p) => p.name, subtitle: (p) => p.areaName);
                if (p != null) setState(() => _party = p);
              },
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _noteCtrl,
              maxLines: 2,
              decoration: const InputDecoration(labelText: 'Note (optional)', isDense: true),
            ),
            const SizedBox(height: 14),
            FilledButton.icon(
              style: FilledButton.styleFrom(backgroundColor: AppColors.primaryDeep, minimumSize: const Size(0, 44)),
              onPressed: _busy
                  ? null
                  : () async {
                      final title = _titleCtrl.text.trim();
                      if (title.isEmpty || me == null) {
                        toast(context, 'Enter reminder title', error: true);
                        return;
                      }
                      setState(() => _busy = true);
                      try {
                        await ref.read(repoProvider).saveMrReminder(
                              MrReminder(
                                id: widget.editing?.id ?? '',
                                mrId: me.id,
                                mrName: me.name,
                                title: title,
                                note: _noteCtrl.text.trim(),
                                partyId: _party?.id ?? '',
                                partyName: _party?.name ?? '',
                                doctorId: _doctor?.id ?? '',
                                doctorName: _doctor?.name ?? '',
                                dueAt: _due,
                                repeat: _repeat,
                                completed: widget.editing?.completed ?? false,
                              ),
                            );
                        if (!context.mounted) return;
                        Navigator.pop(context);
                        toast(context, 'Reminder saved');
                      } catch (e) {
                        if (context.mounted) toast(context, friendlyError(e), error: true);
                      } finally {
                        if (mounted) setState(() => _busy = false);
                      }
                    },
              icon: const Icon(Icons.check_rounded, size: 18),
              label: Text(_busy ? 'Saving…' : 'Save Reminder', style: const TextStyle(fontWeight: FontWeight.w800)),
            ),
          ],
        ),
      ),
    );
  }
}
