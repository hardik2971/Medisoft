import 'package:flutter_test/flutter_test.dart';
import 'package:neosoft_mr/data/models/models.dart';

void main() {
  group('CallScheduleRule', () {
    test('last weekday of month matches 5th Wednesday when month has 5 Wednesdays', () {
      const rule = CallScheduleRule(weeks: ['last'], days: [DateTime.wednesday]);
      // December 2026: Wednesdays are 2, 9, 16, 23, 30
      expect(rule.matchesDate(DateTime(2026, 12, 23)), isFalse);
      expect(rule.matchesDate(DateTime(2026, 12, 30)), isTrue);
      expect(rule.matchesDate(DateTime(2026, 12, 31)), isFalse);
    });

    test('multi-week selection matches multiple weeks in the same rule', () {
      const rule = CallScheduleRule(
        weeks: ['1', '3', 'last'],
        days: [DateTime.thursday, DateTime.saturday],
      );
      // December 2026: Thursdays are 3 (1st), 10 (2nd), 17 (3rd), 24 (4th), 31 (5th & last)
      expect(rule.matchesDate(DateTime(2026, 12, 3)), isTrue);
      expect(rule.matchesDate(DateTime(2026, 12, 5)), isTrue);
      expect(rule.matchesDate(DateTime(2026, 12, 10)), isFalse);
      expect(rule.matchesDate(DateTime(2026, 12, 17)), isTrue);
      expect(rule.matchesDate(DateTime(2026, 12, 19)), isTrue);
      expect(rule.matchesDate(DateTime(2026, 12, 24)), isFalse);
      expect(rule.matchesDate(DateTime(2026, 12, 31)), isTrue);
      expect(rule.summary, '1st, 3rd, Last wk · Thu, Sat');
    });

    test('every week matches all selected weekdays regardless of week number', () {
      const rule = CallScheduleRule(weeks: ['every'], days: [DateTime.monday]);
      expect(rule.matchesDate(DateTime(2026, 12, 7)), isTrue);
      expect(rule.matchesDate(DateTime(2026, 12, 28)), isTrue);
      expect(rule.matchesDate(DateTime(2026, 12, 29)), isFalse);
    });

    test('fromMap supports legacy single week key and new weeks list', () {
      final legacy = CallScheduleRule.fromMap({'week': 'last', 'days': [3]});
      expect(legacy.weeks, ['last']);
      expect(legacy.days, [3]);

      final multi = CallScheduleRule.fromMap({'weeks': ['3', '1'], 'days': [6, 4]});
      expect(multi.weeks, ['1', '3']);
      expect(multi.days, [4, 6]);
    });
  });
}
