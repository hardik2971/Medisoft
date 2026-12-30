import 'dart:convert';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image/image.dart' as img;
import 'package:image_picker/image_picker.dart';
import 'package:printing/printing.dart';
import 'package:share_plus/share_plus.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/utils/pdf_share.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

Uint8List? _decodeDataUrl(String dataUrl) {
  final idx = dataUrl.indexOf(',');
  if (idx < 0 || idx >= dataUrl.length - 1) return null;
  try {
    return base64Decode(dataUrl.substring(idx + 1));
  } catch (_) {
    return null;
  }
}

String _fmtAttachmentSize(int bytes) {
  if (bytes <= 0) return '';
  if (bytes < 1024) return '$bytes B';
  if (bytes < 1024 * 1024) return '${(bytes / 1024).toStringAsFixed(0)} KB';
  return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
}

Uint8List _compressImageBytes(Uint8List raw) {
  if (raw.length <= 260000) return raw;
  final decoded = img.decodeImage(raw);
  if (decoded == null) return raw;
  final resized = (decoded.width > 1080 || decoded.height > 1080)
      ? img.copyResize(
          decoded,
          width: decoded.width >= decoded.height ? 1080 : null,
          height: decoded.height > decoded.width ? 1080 : null,
        )
      : decoded;
  for (final q in const [75, 58, 42]) {
    final out = Uint8List.fromList(img.encodeJpg(resized, quality: q));
    if (out.length <= 260000) return out;
  }
  return Uint8List.fromList(img.encodeJpg(resized, quality: 32));
}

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
              final unreadCount = c.unreadCountFor(me.id);
              final unread = unreadCount > 0;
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
                          if (unreadCount > 0) ...[
                            const SizedBox(height: 5),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                              decoration: BoxDecoration(color: AppColors.danger, borderRadius: BorderRadius.circular(999)),
                              child: Text(
                                '$unreadCount',
                                style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w800, color: Colors.white),
                              ),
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
              final unreadCount = (me != null && dm != null) ? dm.unreadCountFor(me.id) : 0;
              final unread = unreadCount > 0;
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
                      if (unreadCount > 0)
                        Container(
                          margin: const EdgeInsets.only(left: 8),
                          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                          decoration: BoxDecoration(color: AppColors.danger, borderRadius: BorderRadius.circular(999)),
                          child: Text(
                            '$unreadCount',
                            style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w800, color: Colors.white),
                          ),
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
    if (chat.unreadCountFor(me.id) <= 0) return;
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
      final memberIds = ref.read(chatThreadProvider(widget.chatId)).valueOrNull?.memberIds ?? const <String>[];
      await ref.read(repoProvider).sendChatMessage(
            chatId: widget.chatId,
            sender: me,
            text: text,
            memberIds: memberIds,
          );
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _sendImage(AppUser me, ImageSource source) async {
    try {
      final picked = await ImagePicker().pickImage(
        source: source,
        maxWidth: 1080,
        maxHeight: 1080,
        imageQuality: 72,
      );
      if (picked == null || !mounted) return;
      setState(() => _sending = true);
      final raw = await picked.readAsBytes();
      final finalBytes = _compressImageBytes(raw);
      if (finalBytes.length > 680 * 1024) {
        if (mounted) toast(context, 'Image is too large even after compression.', error: true);
        return;
      }
      final caption = _msgCtrl.text.trim();
      _msgCtrl.clear();
      final memberIds = ref.read(chatThreadProvider(widget.chatId)).valueOrNull?.memberIds ?? const <String>[];
      await ref.read(repoProvider).sendChatMessage(
            chatId: widget.chatId,
            sender: me,
            text: caption,
            type: 'image',
            attachmentName: picked.name.isNotEmpty ? picked.name : 'photo.jpg',
            attachmentData: 'data:image/jpeg;base64,${base64Encode(finalBytes)}',
            attachmentSize: finalBytes.length,
            memberIds: memberIds,
          );
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _sendPdf(AppUser me) async {
    try {
      final picked = await FilePicker.pickFile(
        type: FileType.custom,
        allowedExtensions: const ['pdf'],
      );
      if (picked == null || !mounted) return;
      setState(() => _sending = true);
      final bytes = await picked.xFile.readAsBytes();
      if (bytes.isEmpty) {
        if (mounted) toast(context, 'Could not read selected PDF.', error: true);
        return;
      }
      if (bytes.length > 700 * 1024) {
        if (mounted) toast(context, 'PDF must be 700 KB or smaller.', error: true);
        return;
      }
      final caption = _msgCtrl.text.trim();
      _msgCtrl.clear();
      final memberIds = ref.read(chatThreadProvider(widget.chatId)).valueOrNull?.memberIds ?? const <String>[];
      await ref.read(repoProvider).sendChatMessage(
            chatId: widget.chatId,
            sender: me,
            text: caption,
            type: 'pdf',
            attachmentName: picked.name.isNotEmpty ? picked.name : 'document.pdf',
            attachmentData: 'data:application/pdf;base64,${base64Encode(bytes)}',
            attachmentSize: bytes.length,
            memberIds: memberIds,
          );
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  void _showAttachSheet(AppUser me) {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              ListTile(
                leading: const IconBubble(icon: Icons.photo_library_rounded, gradient: AppColors.primaryGradient, size: 38),
                title: const Text('Photo from Gallery', style: TextStyle(fontWeight: FontWeight.w700)),
                subtitle: const Text('Share compressed photo in chat', style: TextStyle(fontSize: 12)),
                onTap: () {
                  Navigator.pop(ctx);
                  _sendImage(me, ImageSource.gallery);
                },
              ),
              if (!kIsWeb)
                ListTile(
                  leading: const IconBubble(icon: Icons.camera_alt_rounded, gradient: AppColors.violetGradient, size: 38),
                  title: const Text('Take Photo', style: TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: const Text('Capture and share immediately', style: TextStyle(fontSize: 12)),
                  onTap: () {
                    Navigator.pop(ctx);
                    _sendImage(me, ImageSource.camera);
                  },
                ),
              ListTile(
                leading: const IconBubble(icon: Icons.picture_as_pdf_rounded, gradient: AppColors.roseGradient, size: 38),
                title: const Text('PDF Document', style: TextStyle(fontWeight: FontWeight.w700)),
                subtitle: const Text('Share PDF file (max 700 KB)', style: TextStyle(fontSize: 12)),
                onTap: () {
                  Navigator.pop(ctx);
                  _sendPdf(me);
                },
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _openImageViewer(Uint8List bytes, String name) {
    showDialog<void>(
      context: context,
      builder: (ctx) => Dialog.fullscreen(
        backgroundColor: Colors.black,
        child: SafeArea(
          child: Stack(
            children: [
              Center(
                child: InteractiveViewer(
                  child: Image.memory(bytes, fit: BoxFit.contain),
                ),
              ),
              Positioned(
                top: 12,
                right: 12,
                child: Row(
                  children: [
                    IconButton.filled(
                      style: IconButton.styleFrom(backgroundColor: Colors.white24),
                      tooltip: 'Share photo',
                      icon: const Icon(Icons.share_rounded, color: Colors.white),
                      onPressed: () async {
                        await SharePlus.instance.share(
                          ShareParams(
                            files: [XFile.fromData(bytes, mimeType: 'image/jpeg', name: name.isNotEmpty ? name : 'photo.jpg')],
                          ),
                        );
                      },
                    ),
                    const SizedBox(width: 8),
                    IconButton.filled(
                      style: IconButton.styleFrom(backgroundColor: Colors.white24),
                      tooltip: 'Close',
                      icon: const Icon(Icons.close_rounded, color: Colors.white),
                      onPressed: () => Navigator.pop(ctx),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _openGroupInfo(BuildContext context, ChatThread chat, AppUser me, List<AppUser> allUsers) {
    final canManage = me.isAdmin || chat.createdBy == me.id;
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (ctx) => _GroupMembersSheet(
        chat: chat,
        me: me,
        allUsers: allUsers,
        canManage: canManage,
        onDeleted: () {
          if (mounted) Navigator.of(context).maybePop();
        },
      ),
    );
  }

  Future<void> _confirmAndDeleteGroup(BuildContext context, ChatThread chat) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete group?'),
        content: Text('Delete "${chat.name}" and all its messages? This cannot be undone.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await ref.read(repoProvider).deleteChatGroup(chat.id);
      if (context.mounted) {
        toast(context, 'Group deleted');
        Navigator.of(context).maybePop();
      }
    } catch (e) {
      if (context.mounted) toast(context, friendlyError(e), error: true);
    }
  }

  Future<void> _editMessageDialog(ChatMessage m, {required bool isLatest}) async {
    final ctrl = TextEditingController(text: m.text);
    final updated = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Edit message'),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          minLines: 1,
          maxLines: 5,
          decoration: const InputDecoration(hintText: 'Message text…'),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
          FilledButton(
            onPressed: () {
              final next = ctrl.text.trim();
              if (!m.isImage && !m.isPdf && next.isEmpty) {
                toast(ctx, 'Message cannot be empty', error: true);
                return;
              }
              Navigator.pop(ctx, next);
            },
            child: const Text('Save'),
          ),
        ],
      ),
    );
    if (updated == null || updated == m.text.trim()) return;
    try {
      await ref.read(repoProvider).editChatMessage(
            chatId: widget.chatId,
            messageId: m.id,
            text: updated,
            isLatest: isLatest,
          );
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    }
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
          if (chat != null && chat.isGroup && me != null) ...[
            IconButton(
              tooltip: 'Group members',
              icon: const Icon(Icons.groups_rounded),
              onPressed: () => _openGroupInfo(context, chat, me, allUsers),
            ),
            if (me.isAdmin || chat.createdBy == me.id)
              IconButton(
                tooltip: 'Delete group',
                icon: const Icon(Icons.delete_outline_rounded, color: AppColors.danger),
                onPressed: () => _confirmAndDeleteGroup(context, chat),
              ),
          ],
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
                                  if (m.isImage)
                                    () {
                                      final bytes = _decodeDataUrl(m.attachmentData);
                                      if (bytes == null) return const SizedBox.shrink();
                                      return Padding(
                                        padding: const EdgeInsets.only(bottom: 4),
                                        child: GestureDetector(
                                          onTap: () => _openImageViewer(bytes, m.attachmentName),
                                          child: ClipRRect(
                                            borderRadius: BorderRadius.circular(10),
                                            child: Image.memory(
                                              bytes,
                                              width: 220,
                                              height: 170,
                                              fit: BoxFit.cover,
                                            ),
                                          ),
                                        ),
                                      );
                                    }(),
                                  if (m.isPdf)
                                    () {
                                      final bytes = _decodeDataUrl(m.attachmentData);
                                      final pdfName = m.attachmentName.isNotEmpty ? m.attachmentName : 'Document.pdf';
                                      return Padding(
                                        padding: const EdgeInsets.only(bottom: 4),
                                        child: InkWell(
                                          onTap: bytes == null
                                              ? null
                                              : () async {
                                                  await Printing.layoutPdf(onLayout: (_) async => bytes, name: pdfName);
                                                },
                                          borderRadius: BorderRadius.circular(10),
                                          child: Container(
                                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                                            decoration: BoxDecoration(
                                              color: isMine ? Colors.white.withValues(alpha: 0.16) : AppColors.bg,
                                              borderRadius: BorderRadius.circular(10),
                                              border: Border.all(
                                                color: isMine ? Colors.white24 : AppColors.line,
                                              ),
                                            ),
                                            child: Row(
                                              mainAxisSize: MainAxisSize.min,
                                              children: [
                                                Icon(
                                                  Icons.picture_as_pdf_rounded,
                                                  size: 24,
                                                  color: isMine ? Colors.white : AppColors.danger,
                                                ),
                                                const SizedBox(width: 8),
                                                Flexible(
                                                  child: Column(
                                                    crossAxisAlignment: CrossAxisAlignment.start,
                                                    children: [
                                                      Text(
                                                        pdfName,
                                                        maxLines: 1,
                                                        overflow: TextOverflow.ellipsis,
                                                        style: TextStyle(
                                                          fontSize: 12.5,
                                                          fontWeight: FontWeight.w700,
                                                          color: isMine ? Colors.white : AppColors.text,
                                                        ),
                                                      ),
                                                      Text(
                                                        'PDF${m.attachmentSize > 0 ? ' · ${_fmtAttachmentSize(m.attachmentSize)}' : ''} · Tap to view',
                                                        style: TextStyle(
                                                          fontSize: 10,
                                                          color: isMine ? Colors.white70 : AppColors.textMuted,
                                                        ),
                                                      ),
                                                    ],
                                                  ),
                                                ),
                                                if (bytes != null)
                                                  IconButton(
                                                    visualDensity: VisualDensity.compact,
                                                    tooltip: 'Share PDF',
                                                    icon: Icon(
                                                      Icons.share_rounded,
                                                      size: 18,
                                                      color: isMine ? Colors.white : AppColors.primaryDeep,
                                                    ),
                                                    onPressed: () async {
                                                      final shared = await sharePdfFile(bytes, filename: pdfName, subject: pdfName);
                                                      if (!shared && context.mounted) {
                                                        toast(context, 'PDF downloaded');
                                                      }
                                                    },
                                                  ),
                                              ],
                                            ),
                                          ),
                                        ),
                                      );
                                    }(),
                                  if (m.text.isNotEmpty)
                                    Text(
                                      m.text,
                                      style: TextStyle(
                                        fontSize: 13.5,
                                        height: 1.32,
                                        color: isMine ? Colors.white : AppColors.text,
                                      ),
                                    ),
                                  const SizedBox(height: 3),
                                  Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Text(
                                        '${fmtDateShort(m.createdAt)}, ${fmtTime(m.createdAt)}${m.isEdited ? ' · edited' : ''}',
                                        style: TextStyle(
                                          fontSize: 9.5,
                                          color: isMine ? Colors.white70 : AppColors.textMuted,
                                        ),
                                      ),
                                      if (isMine) ...[
                                        const SizedBox(width: 6),
                                        InkWell(
                                          onTap: () => _editMessageDialog(m, isLatest: i == 0),
                                          borderRadius: BorderRadius.circular(4),
                                          child: const Padding(
                                            padding: EdgeInsets.all(2),
                                            child: Icon(Icons.edit_outlined, size: 13, color: Colors.white70),
                                          ),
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
                  IconButton(
                    tooltip: 'Attach Image or PDF',
                    onPressed: (me == null || _sending) ? null : () => _showAttachSheet(me),
                    icon: const Icon(Icons.attach_file_rounded, color: AppColors.primaryDeep),
                  ),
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
                        hintText: 'Type a message or caption…',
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
    this.onDeleted,
  });
  final ChatThread chat;
  final AppUser me;
  final List<AppUser> allUsers;
  final bool canManage;
  final VoidCallback? onDeleted;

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
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(0, 46),
                          foregroundColor: AppColors.danger,
                          side: const BorderSide(color: AppColors.danger),
                        ),
                        onPressed: _saving
                            ? null
                            : () async {
                                final ok = await showDialog<bool>(
                                  context: context,
                                  builder: (ctx) => AlertDialog(
                                    title: const Text('Delete group?'),
                                    content: Text('Delete "${widget.chat.name}" and all its messages?'),
                                    actions: [
                                      TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
                                      FilledButton(
                                        style: FilledButton.styleFrom(backgroundColor: AppColors.danger),
                                        onPressed: () => Navigator.pop(ctx, true),
                                        child: const Text('Delete'),
                                      ),
                                    ],
                                  ),
                                );
                                if (ok != true) return;
                                setState(() => _saving = true);
                                try {
                                  await ref.read(repoProvider).deleteChatGroup(widget.chat.id);
                                  if (mounted) {
                                    toast(context, 'Group deleted');
                                    Navigator.pop(context);
                                    widget.onDeleted?.call();
                                  }
                                } catch (e) {
                                  if (mounted) toast(context, friendlyError(e), error: true);
                                  if (mounted) setState(() => _saving = false);
                                }
                              },
                        icon: const Icon(Icons.delete_outline_rounded, size: 18),
                        label: const Text('Delete Group', style: TextStyle(fontWeight: FontWeight.w800)),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: GradientButton(
                        label: _saving ? 'Saving…' : 'Save Changes',
                        icon: Icons.save_rounded,
                        onPressed: _saving ? null : _save,
                      ),
                    ),
                  ],
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
