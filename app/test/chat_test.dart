import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:neosoft_mr/core/theme/app_theme.dart';
import 'package:neosoft_mr/data/models/models.dart';
import 'package:neosoft_mr/data/providers.dart';
import 'package:neosoft_mr/data/repository.dart';
import 'package:neosoft_mr/features/chat/chat_screens.dart';

class _FakeChatRepo implements Repo {
  @override
  Future<String> openOrCreateDm({required AppUser me, required AppUser peer}) async => dmChatId(me.id, peer.id);

  @override
  Future<void> markChatRead(String chatId, String userId) async {}

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  test('dmChatId sorts participant IDs deterministically and ChatThread tracks unread state', () {
    expect(dmChatId('u2', 'u1'), 'dm__u1__u2');
    expect(dmChatId('u1', 'u2'), 'dm__u1__u2');

    final t1 = DateTime(2026, 12, 30, 10, 0);
    final t2 = DateTime(2026, 12, 30, 10, 5);
    final thread = ChatThread(
      id: 'g-1',
      type: 'group',
      name: 'Surat Team',
      memberIds: const ['u1', 'u2', 'u3'],
      memberNames: const {'u1': 'Admin', 'u2': 'Manish', 'u3': 'Pradip'},
      lastMessage: 'Stock updated',
      lastMessageAt: t2,
      lastSenderId: 'u2',
      lastSenderName: 'Manish',
      lastReadAt: {'u1': t1, 'u2': t2},
      unreadCounts: const {'u1': 4, 'u2': 0, 'u3': 2},
    );

    expect(thread.displayTitle('u1'), 'Surat Team');
    expect(thread.isUnreadFor('u1'), isTrue);
    expect(thread.unreadCountFor('u1'), 4);
    expect(thread.isUnreadFor('u2'), isFalse);
    expect(thread.unreadCountFor('u2'), 0);
    expect(thread.isUnreadFor('u3'), isTrue);
    expect(thread.unreadCountFor('u3'), 2);
  });

  testWidgets('Salesman ChatListScreen opens direct Admin chat and hides groups/other salesmen', (tester) async {
    const me = AppUser(id: 'u1', name: 'Manish', username: 'manish', email: 'm@t.com', mobile: '9999999999', role: UserRole.mr, areaIds: [], companyList: [], active: true);
    const s2 = AppUser(id: 'u2', name: 'Pradipbhai', username: 'pradip', email: 'p@t.com', mobile: '8888888888', role: UserRole.mr, areaIds: [], companyList: [], active: true);
    const adm = AppUser(id: 'u0', name: 'Boss Admin', username: 'admin', email: 'a@t.com', mobile: '7777777777', role: UserRole.admin, areaIds: [], companyList: [], active: true);
    final dmId = dmChatId(me.id, adm.id);
    final adminDm = ChatThread(
      id: dmId,
      type: 'dm',
      memberIds: const ['u0', 'u1'],
      memberNames: const {'u0': 'Boss Admin', 'u1': 'Manish'},
      memberRoles: const {'u0': 'admin', 'u1': 'mr'},
      lastMessage: 'Please call Dr. Patel',
      lastMessageAt: DateTime(2026, 12, 30, 14, 0),
      lastSenderId: 'u0',
      lastSenderName: 'Boss Admin',
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          repoProvider.overrideWithValue(_FakeChatRepo()),
          currentUserProvider.overrideWith((_) => Stream.value(me)),
          usersProvider.overrideWith((_) => Stream.value(const [me, s2, adm])),
          chatsProvider.overrideWith((_) => Stream.value([adminDm])),
          chatThreadProvider(dmId).overrideWith((_) => Stream.value(adminDm)),
          chatMessagesProvider(dmId).overrideWith((_) => Stream.value(const [])),
        ],
        child: MaterialApp(theme: AppTheme.light, home: const ChatListScreen()),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Boss Admin'), findsOneWidget);
    expect(find.text('Admin'), findsOneWidget);
    expect(find.text('Pradipbhai'), findsNothing);
    expect(find.text('New group'), findsNothing);
  });

  testWidgets('Admin ChatListScreen lists all salesmen for 1-on-1 DM without Create Group', (tester) async {
    const adm = AppUser(id: 'u0', name: 'Boss Admin', username: 'admin', email: 'a@t.com', mobile: '7777777777', role: UserRole.admin, areaIds: [], companyList: [], active: true);
    const s1 = AppUser(id: 'u1', name: 'Manish', username: 'manish', email: 'm@t.com', mobile: '9999999999', role: UserRole.mr, areaIds: [], companyList: [], active: true);
    const s2 = AppUser(id: 'u2', name: 'Pradipbhai', username: 'pradip', email: 'p@t.com', mobile: '8888888888', role: UserRole.mr, areaIds: [], companyList: [], active: true);
    final oldGroup = ChatThread(
      id: 'g-1',
      type: 'group',
      name: 'Old Sales Group',
      memberIds: const ['u0', 'u1', 'u2'],
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          currentUserProvider.overrideWith((_) => Stream.value(adm)),
          usersProvider.overrideWith((_) => Stream.value(const [adm, s1, s2])),
          chatsProvider.overrideWith((_) => Stream.value([oldGroup])),
        ],
        child: MaterialApp(theme: AppTheme.light, home: const ChatListScreen()),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('Team Chat'), findsOneWidget);
    expect(find.text('Manish'), findsOneWidget);
    expect(find.text('Pradipbhai'), findsOneWidget);
    expect(find.text('New group'), findsNothing);
    expect(find.text('Old Sales Group'), findsNothing);
  });

  testWidgets('ChatRoomScreen renders PDF attachment message and attach button', (tester) async {
    const me = AppUser(id: 'u1', name: 'Manish', username: 'manish', email: 'm@t.com', mobile: '', role: UserRole.mr, areaIds: [], companyList: [], active: true);
    final chat = ChatThread(
      id: 'g-1',
      type: 'group',
      name: 'Surat Team',
      memberIds: const ['u0', 'u1'],
      memberNames: const {'u0': 'Admin', 'u1': 'Manish'},
    );
    final pdfMsg = ChatMessage(
      id: 'm-1',
      type: 'pdf',
      text: 'Price list attached',
      attachmentName: 'RateCard.pdf',
      attachmentData: 'data:application/pdf;base64,${base64Encode(Uint8List.fromList([37, 80, 68, 70]))}',
      attachmentSize: 4096,
      senderId: 'u0',
      senderName: 'Admin',
      createdAt: DateTime(2026, 12, 30, 15, 0),
    );
    final ownMsg = ChatMessage(
      id: 'm-2',
      type: 'text',
      text: 'Updated stock list',
      senderId: 'u1',
      senderName: 'Manish',
      createdAt: DateTime(2026, 12, 30, 15, 5),
      editedAt: DateTime(2026, 12, 30, 15, 6),
    );
    expect(ownMsg.isEdited, isTrue);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          repoProvider.overrideWithValue(_FakeChatRepo()),
          currentUserProvider.overrideWith((_) => Stream.value(me)),
          usersProvider.overrideWith((_) => Stream.value(const [me])),
          chatThreadProvider('g-1').overrideWith((_) => Stream.value(chat)),
          chatMessagesProvider('g-1').overrideWith((_) => Stream.value([ownMsg, pdfMsg])),
        ],
        child: MaterialApp(theme: AppTheme.light, home: const ChatRoomScreen(chatId: 'g-1')),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('RateCard.pdf'), findsOneWidget);
    expect(find.text('Price list attached'), findsOneWidget);
    expect(find.textContaining('edited'), findsOneWidget);
    expect(find.byIcon(Icons.edit_outlined), findsOneWidget);
    expect(find.byTooltip('Attach Image or PDF'), findsOneWidget);
  });
}
