import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:neosoft_mr/core/theme/app_theme.dart';
import 'package:neosoft_mr/data/models/models.dart';
import 'package:neosoft_mr/data/providers.dart';
import 'package:neosoft_mr/features/chat/chat_screens.dart';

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

  testWidgets('ChatListScreen displays groups, all salesmen, and Create Group sheet', (tester) async {
    const me = AppUser(id: 'u1', name: 'Manish', username: 'manish', email: 'm@t.com', mobile: '9999999999', role: UserRole.mr, areaIds: [], companyList: [], active: true);
    const s2 = AppUser(id: 'u2', name: 'Pradipbhai', username: 'pradip', email: 'p@t.com', mobile: '8888888888', role: UserRole.mr, areaIds: [], companyList: [], active: true);
    const adm = AppUser(id: 'u0', name: 'Boss Admin', username: 'admin', email: 'a@t.com', mobile: '7777777777', role: UserRole.admin, areaIds: [], companyList: [], active: true);
    final group = ChatThread(
      id: 'g-1',
      type: 'group',
      name: 'Surat Sales Team',
      memberIds: const ['u0', 'u1', 'u2'],
      memberNames: const {'u0': 'Boss Admin', 'u1': 'Manish', 'u2': 'Pradipbhai'},
      lastMessage: 'Target meeting at 5 PM',
      lastMessageAt: DateTime(2026, 12, 30, 14, 0),
      lastSenderId: 'u0',
      lastSenderName: 'Boss Admin',
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          currentUserProvider.overrideWith((_) => Stream.value(me)),
          usersProvider.overrideWith((_) => Stream.value(const [me, s2, adm])),
          chatsProvider.overrideWith((_) => Stream.value([group])),
        ],
        child: MaterialApp(theme: AppTheme.light, home: const ChatListScreen()),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('Team Chat'), findsOneWidget);
    expect(find.text('Surat Sales Team'), findsOneWidget);
    expect(find.text('Pradipbhai'), findsOneWidget);
    expect(find.text('Boss Admin'), findsOneWidget);
    expect(find.text('New group'), findsOneWidget);

    await tester.tap(find.text('New group'));
    await tester.pumpAndSettle();
    expect(find.text('Create Group'), findsOneWidget);
    expect(find.text('All Salesmen (1)'), findsOneWidget);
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
