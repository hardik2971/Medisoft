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

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final chatsAsync = ref.watch(chatsProvider);
    final usersAsync = ref.watch(usersProvider);
    final canSeeAll = me?.canSeeAll == true;

    final rawActiveUsers = (usersAsync.valueOrNull ?? const <AppUser>[])
        .where((u) => u.active && u.id != me?.id)
        .toList();

    final visibleUsers = (canSeeAll
            ? rawActiveUsers
            : rawActiveUsers.where((u) => u.isAdmin).toList())
      ..sort((a, b) {
        final aMr = a.role == UserRole.mr;
        final bMr = b.role == UserRole.mr;
        if (aMr != bMr) return aMr ? -1 : 1;
        return a.name.toLowerCase().compareTo(b.name.toLowerCase());
      });

    // Salesmen opening Team Chat while users are loading wait cleanly instead of flashing an empty list.
    if (me != null && !canSeeAll && usersAsync.isLoading && rawActiveUsers.isEmpty) {
      return Scaffold(
        backgroundColor: AppColors.bg,
        appBar: AppBar(
          backgroundColor: Colors.white,
          surfaceTintColor: Colors.transparent,
          elevation: 0,
          title: const Text('Admin Chat', style: TextStyle(fontWeight: FontWeight.w800)),
        ),
        body: const Center(child: CircularProgressIndicator()),
      );
    }

    // Direct Admin Chat opens immediately for salesmen when a single active Admin exists.
    if (me != null && !canSeeAll && visibleUsers.length == 1) {
      return _DirectAdminChatView(me: me, admin: visibleUsers.first);
    }

    final visibleUserIds = visibleUsers.map((u) => u.id).toSet();
    final chats = (chatsAsync.valueOrNull ?? const <ChatThread>[])
        .where((c) => !c.isGroup && (canSeeAll || visibleUserIds.contains(c.otherPeerId(me?.id ?? ''))))
        .toList();

    final dmByPeerId = <String, ChatThread>{};
    if (me != null) {
      for (final c in chats) {
        final peerId = c.otherPeerId(me.id);
        if (peerId.isNotEmpty) dmByPeerId[peerId] = c;
      }
    }

    final q = _q.trim().toLowerCase();
    final filteredChats = chats.where((c) {
      if (q.isEmpty) return true;
      final title = me == null ? c.name : c.displayTitle(me.id);
      return title.toLowerCase().contains(q) || c.lastMessage.toLowerCase().contains(q);
    }).toList();

    final filteredUsers = visibleUsers.where((u) {
      if (q.isEmpty) return true;
      return u.name.toLowerCase().contains(q) ||
          u.username.toLowerCase().contains(q) ||
          roleLabel(u.role).toLowerCase().contains(q);
    }).toList();

    final salesmenCount = visibleUsers.where((u) => u.role == UserRole.mr).length;

    return PremiumPage(
      title: canSeeAll ? 'Team Chat' : 'Admin Chat',
      subtitle: canSeeAll ? '$salesmenCount salesmen · Direct chat' : 'Chat directly with Admin',
      slivers: [
        SliverToBoxAdapter(
          child: SearchBox(
            hint: canSeeAll ? 'Search messages or salesmen…' : 'Search Admin or messages…',
            onChanged: (v) => setState(() => _q = v),
          ),
        ),
        if (filteredChats.isNotEmpty && me != null) ...[
          SliverToBoxAdapter(child: SectionHeader('Recent Chats (${filteredChats.length})')),
          SliverList.builder(
            itemCount: filteredChats.length,
            itemBuilder: (_, i) {
              final c = filteredChats[i];
              final unreadCount = c.unreadCountFor(me.id);
              final unread = unreadCount > 0;
              final title = c.displayTitle(me.id);
              final preview = c.lastMessage.isNotEmpty
                  ? (c.lastSenderId == me.id ? 'You: ${c.lastMessage}' : c.lastMessage)
                  : 'Tap to message';

              return Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                child: GlassCard(
                  padding: const EdgeInsets.all(12),
                  borderColor: unread ? AppColors.primary.withValues(alpha: 0.5) : null,
                  onTap: () => context.push('/chat/${c.id}'),
                  child: Row(
                    children: [
                      Avatar(name: title, size: 42),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              title,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(fontWeight: unread ? FontWeight.w900 : FontWeight.w700, fontSize: 14.5),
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
        SliverToBoxAdapter(
          child: SectionHeader(canSeeAll ? 'All Salesmen & Team (${filteredUsers.length})' : 'Admin (${filteredUsers.length})'),
        ),
        if (usersAsync.isLoading && rawActiveUsers.isEmpty)
          const SliverToBoxAdapter(child: ShimmerList(count: 4))
        else if (filteredUsers.isEmpty)
          SliverToBoxAdapter(
            child: EmptyState(
              icon: Icons.support_agent_rounded,
              title: canSeeAll ? 'No team members found' : 'No admin available',
            ),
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

class _DirectAdminChatView extends ConsumerStatefulWidget {
  const _DirectAdminChatView({required this.me, required this.admin});
  final AppUser me;
  final AppUser admin;

  @override
  ConsumerState<_DirectAdminChatView> createState() => _DirectAdminChatViewState();
}

class _DirectAdminChatViewState extends ConsumerState<_DirectAdminChatView> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _ensureDm());
  }

  Future<void> _ensureDm() async {
    if (!mounted) return;
    try {
      await ref.read(repoProvider).openOrCreateDm(me: widget.me, peer: widget.admin);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) => ChatRoomScreen(
        chatId: dmChatId(widget.me.id, widget.admin.id),
        peerTitle: widget.admin.name.isNotEmpty ? widget.admin.name : 'Admin',
        peerSubtitle: 'Admin',
      );
}

class ChatRoomScreen extends ConsumerStatefulWidget {
  const ChatRoomScreen({super.key, required this.chatId, this.peerTitle, this.peerSubtitle});
  final String chatId;
  final String? peerTitle;
  final String? peerSubtitle;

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
    try {
      ref.read(repoProvider).markChatRead(widget.chatId, me.id);
    } catch (_) {}
  }

  List<String> _effectiveMembers(ChatThread? chat) {
    if (chat != null && chat.memberIds.isNotEmpty) return chat.memberIds;
    if (widget.chatId.startsWith('dm__')) {
      final parts = widget.chatId.split('__');
      if (parts.length == 3) return [parts[1], parts[2]];
    }
    return const <String>[];
  }

  Future<void> _send(AppUser me) async {
    final text = _msgCtrl.text.trim();
    if (text.isEmpty || _sending) return;
    setState(() => _sending = true);
    _msgCtrl.clear();
    try {
      final chat = ref.read(chatThreadProvider(widget.chatId)).valueOrNull;
      await ref.read(repoProvider).sendChatMessage(
            chatId: widget.chatId,
            sender: me,
            text: text,
            memberIds: _effectiveMembers(chat),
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
      final chat = ref.read(chatThreadProvider(widget.chatId)).valueOrNull;
      await ref.read(repoProvider).sendChatMessage(
            chatId: widget.chatId,
            sender: me,
            text: caption,
            type: 'image',
            attachmentName: picked.name.isNotEmpty ? picked.name : 'photo.jpg',
            attachmentData: 'data:image/jpeg;base64,${base64Encode(finalBytes)}',
            attachmentSize: finalBytes.length,
            memberIds: _effectiveMembers(chat),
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
      final chat = ref.read(chatThreadProvider(widget.chatId)).valueOrNull;
      await ref.read(repoProvider).sendChatMessage(
            chatId: widget.chatId,
            sender: me,
            text: caption,
            type: 'pdf',
            attachmentName: picked.name.isNotEmpty ? picked.name : 'document.pdf',
            attachmentData: 'data:application/pdf;base64,${base64Encode(bytes)}',
            attachmentSize: bytes.length,
            memberIds: _effectiveMembers(chat),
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

    WidgetsBinding.instance.addPostFrameCallback((_) => _markReadIfNeeded(chat, me));

    final title = (chat != null && me != null) ? chat.displayTitle(me.id) : (widget.peerTitle ?? 'Admin Chat');
    final subtitle = chat == null
        ? (widget.peerSubtitle ?? 'Direct Chat')
        : (() {
            final otherRole = chat.memberRoles[chat.otherPeerId(me?.id ?? '')] ?? 'mr';
            return otherRole == 'admin' || otherRole == 'superadmin' ? 'Admin' : 'Salesman';
          })();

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
