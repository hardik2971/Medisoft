import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

class ChatListScreen extends ConsumerStatefulWidget {
  const ChatListScreen({super.key});

  @override
  ConsumerState<ChatListScreen> createState() => _ChatListScreenState();
}

class _ChatListScreenState extends ConsumerState<ChatListScreen> {
  String _q = '';
  bool _opening = false;

  Future<void> _openDm(AppUser me, AppUser peer) async {
    if (_opening) return;
    setState(() => _opening = true);
    try {
      final id = await ref.read(repoProvider).openOrCreateDm(me: me, peer: peer);
      if (mounted) context.push('/chat/$id');
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _opening = false);
    }
  }

  Future<void> _createGroup(AppUser me, List<AppUser> allUsers) async {
    final groupId = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => _CreateGroupSheet(me: me, allUsers: allUsers),
    );
    if (groupId != null && mounted) {
      context.push('/chat/$groupId');
    }
  }

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final chatsAsync = ref.watch(chatsProvider);
    final usersAsync = ref.watch(usersProvider);
    final allUsers = (usersAsync.valueOrNull ?? const <AppUser>[])
        .where((u) => u.active && u.id != me?.id)
        .toList()
      ..sort((a, b) {
        final aMr = a.role == UserRole.mr;
        final bMr = b.role == UserRole.mr;
        if (aMr != bMr) return aMr ? -1 : 1;
        return a.name.toLowerCase().compareTo(b.name.toLowerCase());
      });

    final chats = chatsAsync.valueOrNull ?? const <ChatThread>[];
    final dmByPeerId = <String, ChatThread>{};
    if (me != null) {
      for (final c in chats) {
        if (!c.isGroup) {
          final peerId = c.otherPeerId(me.id);
          if (peerId.isNotEmpty) dmByPeerId[peerId] = c;
        }
      }
    }

    final q = _q.trim().toLowerCase();
    final filteredChats = chats.where((c) {
      if (q.isEmpty) return true;
      final title = me == null ? c.name : c.displayTitle(me.id);
      return title.toLowerCase().contains(q) || c.lastMessage.toLowerCase().contains(q);
    }).toList();

    final filteredUsers = allUsers.where((u) {
      if (q.isEmpty) return true;
      return u.name.toLowerCase().contains(q) ||
          u.username.toLowerCase().contains(q) ||
          roleLabel(u.role).toLowerCase().contains(q);
    }).toList();

    final salesmenCount = allUsers.where((u) => u.role == UserRole.mr).length;

    return PremiumPage(
      title: 'Team Chat',
      subtitle: 'Groups & $salesmenCount salesmen',
      actions: [
        if (me != null)
          FilledButton.icon(
            style: FilledButton.styleFrom(
              backgroundColor: AppColors.primaryDeep,
              foregroundColor: Colors.white,
              padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
              minimumSize: const Size(0, 34),
            ),
            onPressed: () => _createGroup(me, allUsers),
            icon: const Icon(Icons.group_add_rounded, size: 16),
            label: const Text('New group', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800)),
          ),
      ],
      slivers: [
        SliverToBoxAdapter(
          child: SearchBox(
            hint: 'Search groups, messages, or salesmen…',
            onChanged: (v) => setState(() => _q = v),
          ),
        ),
        if (filteredChats.isNotEmpty && me != null) ...[
          SliverToBoxAdapter(child: SectionHeader('Recent & Groups (${filteredChats.length})')),
          SliverList.builder(
            itemCount: filteredChats.length,
            itemBuilder: (_, i) {
              final c = filteredChats[i];
              final unread = c.isUnreadFor(me.id);
              final title = c.displayTitle(me.id);
              final preview = c.lastMessage.isNotEmpty
                  ? (c.lastSenderId == me.id ? 'You: ${c.lastMessage}' : '${c.isGroup && c.lastSenderName.isNotEmpty ? '${c.lastSenderName}: ' : ''}${c.lastMessage}')
                  : (c.isGroup ? '${c.memberIds.length} members · Say hello' : 'Tap to message');

              return Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                child: GlassCard(
                  padding: const EdgeInsets.all(12),
                  borderColor: unread ? AppColors.primary.withValues(alpha: 0.5) : null,
                  onTap: () => context.push('/chat/${c.id}'),
                  child: Row(
                    children: [
                      c.isGroup
                          ? const IconBubble(icon: Icons.groups_rounded, gradient: AppColors.violetGradient, size: 42)
                          : Avatar(name: title, size: 42),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    title,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(fontWeight: unread ? FontWeight.w900 : FontWeight.w700, fontSize: 14.5),
                                  ),
                                ),
                                if (c.isGroup)
                                  Padding(
                                    padding: const EdgeInsets.only(left: 6),
                                    child: Pill('${c.memberIds.length}', color: AppColors.violet),
                                  ),
                              ],
                            ),
                            const SizedBox(height: 2),
                            Text(
                              preview,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 12.5,
                                color: unread ? AppColors.text : AppColors.textMuted,
                                fontWeight: unread ? FontWeight.w700 : FontWeight.normal,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          if (c.lastMessageAt != null)
                            Text(
                              fmtTime(c.lastMessageAt),
                              style: TextStyle(
                                fontSize: 11,
                                color: unread ? AppColors.primaryDeep : AppColors.textMuted,
                                fontWeight: unread ? FontWeight.w800 : FontWeight.normal,
                              ),
                            ),
                          if (unread) ...[
                            const SizedBox(height: 5),
                            Container(
                              width: 10,
                              height: 10,
                              decoration: const BoxDecoration(color: AppColors.primaryDeep, shape: BoxShape.circle),
                            ),
                          ],
                        ],
                      ),
                    ],
                  ),
                ),
              );
            },
          ),
        ],
        SliverToBoxAdapter(child: SectionHeader('All Salesmen & Team (${filteredUsers.length})')),
        if (usersAsync.isLoading && allUsers.isEmpty)
          const SliverToBoxAdapter(child: ShimmerList(count: 4))
        else if (filteredUsers.isEmpty)
          const SliverToBoxAdapter(
            child: EmptyState(icon: Icons.people_outline_rounded, title: 'No team members found'),
          )
        else
          SliverList.builder(
            itemCount: filteredUsers.length,
            itemBuilder: (_, i) {
              final u = filteredUsers[i];
              final dm = dmByPeerId[u.id];
              final unread = me != null && dm != null && dm.isUnreadFor(me.id);
              return Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                child: GlassCard(
                  padding: const EdgeInsets.all(12),
                  onTap: me == null ? null : () => _openDm(me, u),
                  child: Row(
                    children: [
                      Avatar(name: u.name, size: 40),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    u.name.isNotEmpty ? u.name : u.username,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
                                  ),
                                ),
                                Pill(
                                  roleLabel(u.role),
                                  color: u.role == UserRole.mr ? AppColors.primaryDeep : AppColors.violet,
                                ),
                              ],
                            ),
                            const SizedBox(height: 2),
                            Text(
                              dm != null && dm.lastMessage.isNotEmpty
                                  ? dm.lastMessage
                                  : (u.mobile.isNotEmpty ? u.mobile : 'Tap to start chat'),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 12,
                                color: unread ? AppColors.text : AppColors.textMuted,
                                fontWeight: unread ? FontWeight.w700 : FontWeight.normal,
                              ),
                            ),
                          ],
                        ),
                      ),
                      if (unread)
                        Container(
                          margin: const EdgeInsets.only(left: 8),
                          width: 9,
                          height: 9,
                          decoration: const BoxDecoration(color: AppColors.primaryDeep, shape: BoxShape.circle),
                        )
                      else
                        const Icon(Icons.chevron_right_rounded, color: AppColors.textMuted, size: 18),
                    ],
                  ),
                ),
              );
            },
          ),
        const SliverToBoxAdapter(child: SizedBox(height: 24)),
      ],
    );
  }
}

class _CreateGroupSheet extends ConsumerStatefulWidget {
  const _CreateGroupSheet({required this.me, required this.allUsers});
  final AppUser me;
  final List<AppUser> allUsers;

  @override
  ConsumerState<_CreateGroupSheet> createState() => _CreateGroupSheetState();
}

class _CreateGroupSheetState extends ConsumerState<_CreateGroupSheet> {
  final _nameCtrl = TextEditingController();
  final Set<String> _selectedIds = {};
  String _search = '';
  bool _saving = false;

  @override
  void dispose() {
    _nameCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final name = _nameCtrl.text.trim();
    if (name.isEmpty) {
      toast(context, 'Enter a group name', error: true);
      return;
    }
    if (_selectedIds.isEmpty) {
      toast(context, 'Select at least one salesman or member', error: true);
      return;
    }
    setState(() => _saving = true);
    try {
      final members = widget.allUsers.where((u) => _selectedIds.contains(u.id)).toList();
      final id = await ref.read(repoProvider).createChatGroup(
            me: widget.me,
            name: name,
            members: members,
          );
      if (mounted) Navigator.pop(context, id);
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final q = _search.trim().toLowerCase();
    final filtered = widget.allUsers.where((u) {
      if (q.isEmpty) return true;
      return u.name.toLowerCase().contains(q) || roleLabel(u.role).toLowerCase().contains(q);
    }).toList();
    final allSalesmenIds = widget.allUsers.where((u) => u.role == UserRole.mr).map((u) => u.id).toSet();
    final allSalesmenSelected = allSalesmenIds.isNotEmpty && allSalesmenIds.every(_selectedIds.contains);

    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(16, 4, 16, MediaQuery.viewInsetsOf(context).bottom + 16),
        child: SizedBox(
          height: MediaQuery.sizeOf(context).height * 0.78,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('Create Group', style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
              const SizedBox(height: 10),
              AppField(
                label: 'Group Name (e.g. Surat Sales Team)',
                controller: _nameCtrl,
                icon: Icons.groups_rounded,
              ),
              TextField(
                onChanged: (v) => setState(() => _search = v),
                decoration: const InputDecoration(
                  hintText: 'Search salesmen or admins…',
                  prefixIcon: Icon(Icons.search_rounded, size: 18),
                  isDense: true,
                ),
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                children: [
                  FilterChip(
                    label: Text('All Salesmen (${allSalesmenIds.length})'),
                    selected: allSalesmenSelected,
                    onSelected: (sel) => setState(() {
                      if (sel) {
                        _selectedIds.addAll(allSalesmenIds);
                      } else {
                        _selectedIds.removeAll(allSalesmenIds);
                      }
                    }),
                  ),
                  ActionChip(
                    label: const Text('Clear'),
                    onPressed: () => setState(() => _selectedIds.clear()),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Expanded(
                child: ListView.builder(
                  itemCount: filtered.length,
                  itemBuilder: (_, i) {
                    final u = filtered[i];
                    final checked = _selectedIds.contains(u.id);
                    return CheckboxListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      value: checked,
                      onChanged: (v) => setState(() {
                        if (v == true) {
                          _selectedIds.add(u.id);
                        } else {
                          _selectedIds.remove(u.id);
                        }
                      }),
                      secondary: Avatar(name: u.name, size: 32),
                      title: Text(u.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
                      subtitle: Text(roleLabel(u.role), style: const TextStyle(fontSize: 11.5, color: AppColors.textMuted)),
                    );
                  },
                ),
              ),
              const SizedBox(height: 10),
              GradientButton(
                label: _saving ? 'Creating…' : 'Create Group (${_selectedIds.length} selected)',
                icon: Icons.check_circle_rounded,
                onPressed: _saving ? null : _submit,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class ChatRoomScreen extends ConsumerStatefulWidget {
  const ChatRoomScreen({super.key, required this.chatId});
  final String chatId;

  @override
  ConsumerState<ChatRoomScreen> createState() => _ChatRoomScreenState();
}

class _ChatRoomScreenState extends ConsumerState<ChatRoomScreen> {
  final _msgCtrl = TextEditingController();
  bool _sending = false;
  DateTime? _lastMarkedAt;

  @override
  void dispose() {
    _msgCtrl.dispose();
    super.dispose();
  }

  void _markReadIfNeeded(ChatThread? chat, AppUser? me) {
    if (chat == null || me == null) return;
    final lastAt = chat.lastMessageAt;
    if (!chat.isUnreadFor(me.id)) return;
    if (_lastMarkedAt != null && lastAt != null && !_lastMarkedAt!.isBefore(lastAt)) return;
    _lastMarkedAt = lastAt ?? DateTime.now();
    ref.read(repoProvider).markChatRead(widget.chatId, me.id);
  }

  Future<void> _send(AppUser me) async {
    final text = _msgCtrl.text.trim();
    if (text.isEmpty || _sending) return;
    setState(() => _sending = true);
    _msgCtrl.clear();
    try {
      await ref.read(repoProvider).sendChatMessage(
            chatId: widget.chatId,
            sender: me,
            text: text,
          );
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  void _openGroupInfo(BuildContext context, ChatThread chat, AppUser me, List<AppUser> allUsers) {
    final canManage = me.isAdmin || chat.createdBy == me.id;
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (ctx) => _GroupMembersSheet(chat: chat, me: me, allUsers: allUsers, canManage: canManage),
    );
  }

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final chat = ref.watch(chatThreadProvider(widget.chatId)).valueOrNull;
    final msgsAsync = ref.watch(chatMessagesProvider(widget.chatId));
    final allUsers = ref.watch(usersProvider).valueOrNull ?? const <AppUser>[];

    WidgetsBinding.instance.addPostFrameCallback((_) => _markReadIfNeeded(chat, me));

    final title = (chat != null && me != null) ? chat.displayTitle(me.id) : 'Chat';
    final subtitle = chat == null
        ? 'Loading…'
        : (chat.isGroup
            ? '${chat.memberIds.length} members'
            : (() {
                final otherRole = chat.memberRoles[chat.otherPeerId(me?.id ?? '')] ?? 'mr';
                return otherRole == 'admin' || otherRole == 'superadmin' ? 'Admin' : 'Salesman';
              })());

    final msgs = msgsAsync.valueOrNull ?? const <ChatMessage>[];

    return Scaffold(
      backgroundColor: AppColors.bg,
      appBar: AppBar(
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        shape: const Border(bottom: BorderSide(color: AppColors.line)),
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: AppColors.text)),
            Text(subtitle, style: const TextStyle(fontSize: 11.5, color: AppColors.textMuted)),
          ],
        ),
        actions: [
          if (chat != null && chat.isGroup && me != null)
            IconButton(
              tooltip: 'Group members',
              icon: const Icon(Icons.groups_rounded),
              onPressed: () => _openGroupInfo(context, chat, me, allUsers),
            ),
        ],
      ),
      body: Column(
        children: [
          Expanded(
            child: msgsAsync.isLoading && msgs.isEmpty
                ? const Center(child: CircularProgressIndicator())
                : msgs.isEmpty
                    ? const Center(
                        child: EmptyState(
                          icon: Icons.chat_bubble_outline_rounded,
                          title: 'No messages yet',
                          message: 'Send the first message below.',
                        ),
                      )
                    : ListView.builder(
                        reverse: true,
                        padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                        itemCount: msgs.length,
                        itemBuilder: (_, i) {
                          final m = msgs[i];
                          final isMine = me != null && m.senderId == me.id;
                          return Align(
                            alignment: isMine ? Alignment.centerRight : Alignment.centerLeft,
                            child: Container(
                              margin: const EdgeInsets.only(bottom: 8),
                              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                              constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.76),
                              decoration: BoxDecoration(
                                color: isMine ? AppColors.primaryDeep : Colors.white,
                                borderRadius: BorderRadius.only(
                                  topLeft: const Radius.circular(14),
                                  topRight: const Radius.circular(14),
                                  bottomLeft: Radius.circular(isMine ? 14 : 4),
                                  bottomRight: Radius.circular(isMine ? 4 : 14),
                                ),
                                border: isMine ? null : Border.all(color: AppColors.line),
                              ),
                              child: Column(
                                crossAxisAlignment: isMine ? CrossAxisAlignment.end : CrossAxisAlignment.start,
                                children: [
                                  if (!isMine && (chat?.isGroup ?? false))
                                    Padding(
                                      padding: const EdgeInsets.only(bottom: 2),
                                      child: Text(
                                        m.senderName.isNotEmpty ? m.senderName : 'Team',
                                        style: const TextStyle(
                                          fontSize: 10.5,
                                          fontWeight: FontWeight.w800,
                                          color: AppColors.primaryDeep,
                                        ),
                                      ),
                                    ),
                                  Text(
                                    m.text,
                                    style: TextStyle(
                                      fontSize: 13.5,
                                      height: 1.32,
                                      color: isMine ? Colors.white : AppColors.text,
                                    ),
                                  ),
                                  const SizedBox(height: 3),
                                  Text(
                                    '${fmtDateShort(m.createdAt)}, ${fmtTime(m.createdAt)}',
                                    style: TextStyle(
                                      fontSize: 9.5,
                                      color: isMine ? Colors.white70 : AppColors.textMuted,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          );
                        },
                      ),
          ),
          Container(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 10),
            decoration: const BoxDecoration(
              color: Colors.white,
              border: Border(top: BorderSide(color: AppColors.line)),
            ),
            child: SafeArea(
              top: false,
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _msgCtrl,
                      minLines: 1,
                      maxLines: 4,
                      textInputAction: TextInputAction.send,
                      onSubmitted: (_) {
                        if (me != null) _send(me);
                      },
                      decoration: InputDecoration(
                        hintText: 'Type a message…',
                        isDense: true,
                        filled: true,
                        fillColor: AppColors.bg,
                        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(22),
                          borderSide: const BorderSide(color: AppColors.line),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  FilledButton(
                    style: FilledButton.styleFrom(
                      backgroundColor: AppColors.primaryDeep,
                      shape: const CircleBorder(),
                      padding: const EdgeInsets.all(12),
                      minimumSize: const Size(44, 44),
                    ),
                    onPressed: (me == null || _sending) ? null : () => _send(me),
                    child: const Icon(Icons.send_rounded, size: 18, color: Colors.white),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _GroupMembersSheet extends ConsumerStatefulWidget {
  const _GroupMembersSheet({
    required this.chat,
    required this.me,
    required this.allUsers,
    required this.canManage,
  });
  final ChatThread chat;
  final AppUser me;
  final List<AppUser> allUsers;
  final bool canManage;

  @override
  ConsumerState<_GroupMembersSheet> createState() => _GroupMembersSheetState();
}

class _GroupMembersSheetState extends ConsumerState<_GroupMembersSheet> {
  late final TextEditingController _nameCtrl;
  late final Set<String> _memberIds;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _nameCtrl = TextEditingController(text: widget.chat.name);
    _memberIds = widget.chat.memberIds.toSet();
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    setState(() => _saving = true);
    try {
      final activeById = {for (final u in widget.allUsers.where((u) => u.active)) u.id: u, widget.me.id: widget.me};
      final members = _memberIds.map((id) => activeById[id]).whereType<AppUser>().toList();
      await ref.read(repoProvider).updateChatGroup(
            widget.chat.id,
            name: _nameCtrl.text.trim(),
            members: members,
          );
      if (mounted) {
        toast(context, 'Group updated');
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final users = widget.allUsers.where((u) => u.active).toList()
      ..sort((a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()));

    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(16, 4, 16, MediaQuery.viewInsetsOf(context).bottom + 16),
        child: SizedBox(
          height: MediaQuery.sizeOf(context).height * 0.7,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('Group Info (${_memberIds.length})', style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
              const SizedBox(height: 10),
              if (widget.canManage)
                AppField(label: 'Group Name', controller: _nameCtrl, icon: Icons.groups_rounded),
              Expanded(
                child: ListView.builder(
                  itemCount: users.length,
                  itemBuilder: (_, i) {
                    final u = users[i];
                    final isMember = _memberIds.contains(u.id);
                    if (!widget.canManage && !isMember) return const SizedBox.shrink();
                    return CheckboxListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      value: isMember,
                      onChanged: (!widget.canManage || u.id == widget.me.id)
                          ? null
                          : (v) => setState(() {
                                if (v == true) {
                                  _memberIds.add(u.id);
                                } else {
                                  _memberIds.remove(u.id);
                                }
                              }),
                      secondary: Avatar(name: u.name, size: 32),
                      title: Text(u.id == widget.me.id ? '${u.name} (You)' : u.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
                      subtitle: Text(u.role == UserRole.mr ? 'Salesman' : 'Admin', style: const TextStyle(fontSize: 11.5, color: AppColors.textMuted)),
                    );
                  },
                ),
              ),
              if (widget.canManage) ...[
                const SizedBox(height: 8),
                GradientButton(
                  label: _saving ? 'Saving…' : 'Save Changes',
                  icon: Icons.save_rounded,
                  onPressed: _saving ? null : _save,
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
