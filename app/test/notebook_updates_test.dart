import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:neosoft_mr/core/theme/app_theme.dart';
import 'package:neosoft_mr/core/utils/formatters.dart';
import 'package:neosoft_mr/data/models/models.dart';
import 'package:neosoft_mr/data/providers.dart';
import 'package:neosoft_mr/data/repository.dart';
import 'package:neosoft_mr/features/reports/reports_screens.dart';

class _FakeReportRepo implements Repo {
  @override
  Future<Map<String, dynamic>> report(String type, {required DateTime from, required DateTime to, String? mrId}) async => {
        'columns': [
          {'key': 'date', 'label': 'Date', 'type': 'date'},
          {'key': 'partyName', 'label': 'Party Name'},
          {'key': 'total', 'label': 'Net Sales', 'type': 'money', 'align': 'right'},
        ],
        'rows': [
          {'date': '2026-12-30', 'partyName': 'SHREE KRISHNA MEDICAL STORE', 'total': 4500},
        ],
      };

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  group('MrReminder logic', () {
    test('isDueOnOrBeforeEndOfToday checks completion and snoozedUntil', () {
      final todayMorning = DateTime(2026, 12, 30, 9, 0);
      final dueToday = MrReminder(
        id: 'r-1',
        mrId: 'mr-1',
        title: 'Call Dr. Shah',
        dueAt: todayMorning,
      );
      expect(dueToday.isDueOnOrBeforeEndOfToday(DateTime(2026, 12, 30, 14, 0)), isTrue);
      expect(dueToday.isDueOnOrBeforeEndOfToday(DateTime(2026, 12, 29, 23, 59)), isFalse);

      final completed = MrReminder(
        id: 'r-2',
        mrId: 'mr-1',
        title: 'Done',
        dueAt: todayMorning,
        completed: true,
      );
      expect(completed.isDueOnOrBeforeEndOfToday(todayMorning), isFalse);

      final snoozedTomorrow = MrReminder(
        id: 'r-3',
        mrId: 'mr-1',
        title: 'Snoozed',
        dueAt: todayMorning,
        snoozedUntil: DateTime(2026, 12, 31, 10, 0),
      );
      expect(snoozedTomorrow.isDueOnOrBeforeEndOfToday(todayMorning), isFalse);
      expect(snoozedTomorrow.isDueOnOrBeforeEndOfToday(DateTime(2026, 12, 31, 10, 0)), isTrue);
    });

    test('nextRepeatDueDate handles daily, weekly, and monthly clamping', () {
      final jan31 = MrReminder(
        id: 'r-4',
        mrId: 'mr-1',
        title: 'Monthly check',
        dueAt: DateTime(2027, 1, 31, 11, 30),
        repeat: 'monthly',
      );
      expect(jan31.nextRepeatDueDate(), DateTime(2027, 2, 28, 11, 30));

      final daily = MrReminder(
        id: 'r-5',
        mrId: 'mr-1',
        title: 'Daily',
        dueAt: DateTime(2026, 12, 30, 9, 0),
        repeat: 'daily',
      );
      expect(daily.nextRepeatDueDate(), DateTime(2026, 12, 31, 9, 0));

      final weekly = MrReminder(
        id: 'r-6',
        mrId: 'mr-1',
        title: 'Weekly',
        dueAt: DateTime(2026, 12, 30, 9, 0),
        repeat: 'weekly',
      );
      expect(weekly.nextRepeatDueDate(), DateTime(2027, 1, 6, 9, 0));
    });
  });

  test('whatsappNativeUri preserves emoji payloads using whatsapp://send', () {
    const sample = '🙏 Namaste Dr. Mayur,\n🌟 Greetings\n📌 PRODUCT REMINDER\n• Cefpodoxime 200 mg\n🤝 Thank you';
    final uri = whatsappNativeUri(sample, mobile: '9876543210');
    expect(uri.scheme, 'whatsapp');
    expect(uri.host, 'send');
    expect(uri.queryParameters['phone'], '919876543210');
    expect(uri.queryParameters['text'], sample);
  });

  test('reportDefs match updated MR app reports list', () {
    final types = reportDefs.map((r) => r.type).toSet();
    expect(types, containsAll(['salesByDate', 'partyProduct', 'topProducts', 'nonBilledParties', 'doctorCommission', 'partyAnalysis', 'outstandingCollection', 'visitSummary']));
    expect(types.contains('outstanding'), isFalse);
    expect(types.contains('salesmanProducts'), isFalse);
    expect(types.contains('salesmanManufacturers'), isFalse);
  });

  testWidgets('ReportViewScreen renders date columns single-line with IntrinsicColumnWidth', (tester) async {
    const mr = AppUser(id: 'mr-1', name: 'Manish', username: 'manish', email: 'm@t.com', mobile: '', role: UserRole.mr, areaIds: [], companyList: [], active: true);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          repoProvider.overrideWithValue(_FakeReportRepo()),
          currentUserProvider.overrideWith((_) => Stream.value(mr)),
          saleControlsProvider.overrideWith((_) => Stream.value(const SaleControls())),
        ],
        child: MaterialApp(theme: AppTheme.light, home: const ReportViewScreen(type: 'salesByDate')),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));

    final table = tester.widget<Table>(find.byType(Table));
    expect(table.columnWidths?[0], isA<IntrinsicColumnWidth>());
    expect(find.descendant(of: find.byType(Table), matching: find.text('30/12/26')), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(milliseconds: 100));
  });
}
