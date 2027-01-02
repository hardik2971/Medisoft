import 'dart:io' show Platform;

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:timezone/data/latest_all.dart' as tz;
import 'package:timezone/timezone.dart' as tz;

import '../../data/models/models.dart';

const String kReminderChannelId = 'mediport_reminders';
const String kReminderChannelName = 'Reminders & Payment Alerts';
const String kReminderChannelDesc = 'Scheduled MR reminders, payment reminders, and delivery notifications';

@pragma('vm:entry-point')
Future<void> firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  try {
    if (Firebase.apps.isEmpty) {
      await Firebase.initializeApp();
    }
  } catch (_) {}
}

class NotificationService {
  NotificationService._();
  static final NotificationService instance = NotificationService._();

  final FlutterLocalNotificationsPlugin _local = FlutterLocalNotificationsPlugin();
  bool _initialized = false;
  bool _tzInitialized = false;
  final Set<int> _scheduledIds = <int>{};
  String? _lastSyncedToken;

  bool get _disabled => kIsWeb || Platform.environment.containsKey('FLUTTER_TEST') || Firebase.apps.isEmpty;
  bool get isDisabled => _disabled;

  void _ensureTz() {
    if (_tzInitialized) return;
    _tzInitialized = true;
    tz.initializeTimeZones();
    try {
      tz.setLocalLocation(tz.getLocation('Asia/Kolkata'));
    } catch (_) {
      tz.setLocalLocation(tz.UTC);
    }
  }

  Future<void> init() async {
    if (_initialized || _disabled) return;
    _initialized = true;
    _ensureTz();

    const androidInit = AndroidInitializationSettings('@mipmap/ic_launcher');
    const darwinInit = DarwinInitializationSettings(
      requestAlertPermission: true,
      requestBadgePermission: true,
      requestSoundPermission: true,
    );
    await _local.initialize(
      settings: const InitializationSettings(android: androidInit, iOS: darwinInit),
    );

    final androidPlugin = _local.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
    if (androidPlugin != null) {
      await androidPlugin.createNotificationChannel(
        const AndroidNotificationChannel(
          kReminderChannelId,
          kReminderChannelName,
          description: kReminderChannelDesc,
          importance: Importance.max,
          playSound: true,
          enableVibration: true,
        ),
      );
      try {
        await androidPlugin.requestNotificationsPermission();
      } catch (_) {}
    }

    try {
      await FirebaseMessaging.instance.requestPermission(alert: true, badge: true, sound: true);
    } catch (_) {}

    FirebaseMessaging.onMessage.listen((msg) {
      final n = msg.notification;
      final title = n?.title ?? '${msg.data['title'] ?? 'MediPort MR'}';
      final body = n?.body ?? '${msg.data['body'] ?? ''}';
      if (title.isEmpty && body.isEmpty) return;
      showInstantNotification(
        id: (msg.messageId ?? '${DateTime.now().millisecondsSinceEpoch}').hashCode & 0x7FFFFFFF,
        title: title,
        body: body,
      );
    });
  }

  Future<void> syncFcmToken(Future<void> Function(String token) register) async {
    if (_disabled) return;
    await init();
    try {
      final token = await FirebaseMessaging.instance.getToken();
      if (token != null && token.isNotEmpty && token != _lastSyncedToken) {
        _lastSyncedToken = token;
        await register(token);
      }
      FirebaseMessaging.instance.onTokenRefresh.listen((newToken) async {
        if (newToken.isNotEmpty && newToken != _lastSyncedToken) {
          _lastSyncedToken = newToken;
          try {
            await register(newToken);
          } catch (_) {}
        }
      });
    } catch (_) {}
  }

  Future<void> showInstantNotification({
    required int id,
    required String title,
    required String body,
  }) async {
    if (_disabled) return;
    await init();
    const details = NotificationDetails(
      android: AndroidNotificationDetails(
        kReminderChannelId,
        kReminderChannelName,
        channelDescription: kReminderChannelDesc,
        importance: Importance.max,
        priority: Priority.high,
        playSound: true,
        enableVibration: true,
      ),
      iOS: DarwinNotificationDetails(presentAlert: true, presentSound: true, presentBadge: true),
    );
    await _local.show(id: id, title: title, body: body, notificationDetails: details);
  }

  int _idForReminder(String id) => 100000 + (id.hashCode & 0x0FFFFFFF);

  DateTimeComponents? _repeatComponent(String repeat) => switch (repeat) {
        'daily' => DateTimeComponents.time,
        'weekly' => DateTimeComponents.dayOfWeekAndTime,
        'monthly' => DateTimeComponents.dayOfMonthAndTime,
        _ => null,
      };

  Future<void> syncReminders(List<MrReminder> reminders) async {
    if (_disabled) return;
    await init();
    _ensureTz();

    final now = DateTime.now();
    final keepIds = <int>{};
    const details = NotificationDetails(
      android: AndroidNotificationDetails(
        kReminderChannelId,
        kReminderChannelName,
        channelDescription: kReminderChannelDesc,
        importance: Importance.max,
        priority: Priority.high,
        playSound: true,
        enableVibration: true,
      ),
      iOS: DarwinNotificationDetails(presentAlert: true, presentSound: true, presentBadge: true),
    );

    for (final r in reminders) {
      if (r.completed || r.id.isEmpty) continue;
      final nid = _idForReminder(r.id);
      var when = r.effectiveAt;
      if (!when.isAfter(now)) {
        if (r.repeat == 'none') continue;
        // Advance repeating schedule to the next future occurrence so OS keeps firing on schedule.
        while (!when.isAfter(now)) {
          when = switch (r.repeat) {
            'daily' => when.add(const Duration(days: 1)),
            'weekly' => when.add(const Duration(days: 7)),
            'monthly' => DateTime(when.year, when.month + 1, when.day, when.hour, when.minute),
            _ => when.add(const Duration(days: 1)),
          };
        }
      }
      keepIds.add(nid);
      final scheduledTz = tz.TZDateTime.from(when, tz.local);
      final subtitleParts = <String>[
        if (r.doctorName.isNotEmpty) 'Dr. ${r.doctorName}',
        if (r.partyName.isNotEmpty) r.partyName,
        if (r.note.isNotEmpty) r.note,
      ];
      final body = subtitleParts.isNotEmpty ? subtitleParts.join(' · ') : 'Reminder due now';
      final matchComp = _repeatComponent(r.repeat);
      try {
        await _local.zonedSchedule(
          id: nid,
          title: r.title,
          body: body,
          scheduledDate: scheduledTz,
          notificationDetails: details,
          androidScheduleMode: AndroidScheduleMode.exactAllowWhileIdle,
          matchDateTimeComponents: matchComp,
        );
      } catch (_) {
        try {
          await _local.zonedSchedule(
            id: nid,
            title: r.title,
            body: body,
            scheduledDate: scheduledTz,
            notificationDetails: details,
            androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
            matchDateTimeComponents: matchComp,
          );
        } catch (_) {}
      }
    }

    for (final oldId in _scheduledIds.difference(keepIds).toList()) {
      try {
        await _local.cancel(id: oldId);
      } catch (_) {}
    }
    _scheduledIds
      ..clear()
      ..addAll(keepIds);
  }
}
