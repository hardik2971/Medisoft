import 'package:intl/intl.dart';

final _inr = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 2);
final _inr0 = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0);

String inr(num v) => _inr.format(v);
String inrCompact(num v) => _inr0.format(v);
String fmtDate(DateTime? d) => d == null ? '-' : DateFormat('dd/MM/yy').format(d);
String fmtDateDash(DateTime? d) => d == null ? '-' : DateFormat('dd-MM-yyyy').format(d);
String fmtDateShort(DateTime? d) => d == null ? '-' : DateFormat('dd/MM/yy').format(d);
String fmtTime(DateTime? d) => d == null ? '-' : DateFormat('hh:mm a').format(d);
String fmtDateTime(DateTime? d) => d == null ? '-' : DateFormat('dd/MM/yy, hh:mm a').format(d);
String fmtMonth(DateTime d) => DateFormat('MMMM yyyy').format(d);

/// Formats expiry labels (e.g. "10/2027", "10/27", DateTime) to universal MM/YY.
String fmtExpiry(String? raw, [DateTime? fallback]) {
  final s = (raw ?? '').trim();
  if (s.isNotEmpty) {
    final m = RegExp(r'^(\d{1,2})\s*[/-]\s*(\d{2,4})$').firstMatch(s);
    if (m != null) {
      final mo = int.tryParse(m.group(1)!) ?? 0;
      if (mo >= 1 && mo <= 12) {
        final y = m.group(2)!;
        final yy = y.length >= 2 ? y.substring(y.length - 2) : y.padLeft(2, '0');
        return '${mo.toString().padLeft(2, '0')}/$yy';
      }
    }
    final isoM = RegExp(r'^(\d{4})-(\d{2})(?:-\d{2})?$').firstMatch(s);
    if (isoM != null) return '${isoM.group(2)}/${isoM.group(1)!.substring(2)}';
    final digits = s.replaceAll(RegExp(r'\D'), '');
    if (digits.length == 4 || digits.length == 6) {
      final mo = int.tryParse(digits.substring(0, 2)) ?? 0;
      if (mo >= 1 && mo <= 12) return '${mo.toString().padLeft(2, '0')}/${digits.substring(digits.length - 2)}';
    }
    return s;
  }
  if (fallback != null) {
    return '${fallback.month.toString().padLeft(2, '0')}/${(fallback.year % 100).toString().padLeft(2, '0')}';
  }
  return '-';
}

DateTime? _validCalendarDate(int y, int m, int d) {
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  final dt = DateTime(y, m, d);
  return dt.year == y && dt.month == m && dt.day == d ? dt : null;
}

int _expandTwoDigitYear(int yy) => yy <= (DateTime.now().year % 100) + 25 ? 2000 + yy : 1900 + yy;

/// Parses typed/pasted dates like "12022026" (DDMMYYYY), "12/02/2026",
/// "12/02/26", "2026-02-12", or (when allowSixDigits) "120226".
DateTime? parseSmartDate(String raw, {bool allowSixDigits = false}) {
  final s = raw.trim();
  if (s.isEmpty) return null;
  if (RegExp(r'^\d+$').hasMatch(s)) {
    if (s.length == 8) {
      return _validCalendarDate(int.parse(s.substring(4, 8)), int.parse(s.substring(2, 4)), int.parse(s.substring(0, 2)));
    }
    if (allowSixDigits && s.length == 6) {
      return _validCalendarDate(_expandTwoDigitYear(int.parse(s.substring(4, 6))), int.parse(s.substring(2, 4)), int.parse(s.substring(0, 2)));
    }
    return null;
  }
  final isoM = RegExp(r'^(\d{4})-(\d{1,2})-(\d{1,2})$').firstMatch(s);
  if (isoM != null) {
    return _validCalendarDate(int.parse(isoM.group(1)!), int.parse(isoM.group(2)!), int.parse(isoM.group(3)!));
  }
  final dmy = RegExp(r'^(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{2}|\d{4})$').firstMatch(s);
  if (dmy != null) {
    final yStr = dmy.group(3)!;
    final yRaw = int.parse(yStr);
    final y = yStr.length == 2 ? _expandTwoDigitYear(yRaw) : yRaw;
    return _validCalendarDate(y, int.parse(dmy.group(2)!), int.parse(dmy.group(1)!));
  }
  return null;
}

/// yyyy-MM-dd key used for day-bucketed documents (tour plans, reports).
String dayKey(DateTime d) => DateFormat('yyyy-MM-dd').format(d);
String monthKey(DateTime d) => DateFormat('yyyy-MM').format(d);

DateTime startOfDay(DateTime d) => DateTime(d.year, d.month, d.day);
DateTime endOfDay(DateTime d) => DateTime(d.year, d.month, d.day, 23, 59, 59, 999);

String initials(String name) {
  final parts = name.replaceAll(RegExp(r'^(dr\.?\s*)', caseSensitive: false), '').trim().split(RegExp(r'\s+'));
  if (parts.isEmpty || parts.first.isEmpty) return '?';
  return (parts.first[0] + (parts.length > 1 ? parts.last[0] : '')).toUpperCase();
}

Uri? phoneDialUri(String mobile) {
  final cleaned = mobile.trim().replaceAll(RegExp(r'[^0-9+]'), '');
  return cleaned.isEmpty ? null : Uri(scheme: 'tel', path: cleaned);
}

/// Very small set of validators used by the forms.
class V {
  static String? required(String? v) => (v == null || v.trim().isEmpty) ? 'Required' : null;
  static String? mobile(String? v) {
    if (v == null || v.trim().isEmpty) return null;
    return RegExp(r'^[6-9]\d{9}$').hasMatch(v.trim()) ? null : 'Enter a valid 10-digit mobile';
  }

  static String? email(String? v) {
    if (v == null || v.trim().isEmpty) return null;
    return RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(v.trim()) ? null : 'Invalid email';
  }

  static String? gst(String? v) {
    if (v == null || v.trim().isEmpty) return null;
    return RegExp(r'^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$').hasMatch(v.trim().toUpperCase()) ? null : 'Invalid GSTIN';
  }

  static String? pan(String? v) {
    if (v == null || v.trim().isEmpty) return null;
    return RegExp(r'^[A-Z]{5}\d{4}[A-Z]$').hasMatch(v.trim().toUpperCase()) ? null : 'Invalid PAN';
  }

  static String? number(String? v) {
    if (v == null || v.trim().isEmpty) return null;
    return num.tryParse(v.trim()) == null ? 'Enter a number' : null;
  }
}

/// Builds a direct WhatsApp share link (`https://wa.me/...`), normalizing 10-digit Indian mobile numbers with `91`.
Uri whatsappUri(String text, {String mobile = ''}) {
  final phone = whatsappPhone(mobile);
  final q = Uri.encodeComponent(text);
  return Uri.parse(phone.isNotEmpty ? 'https://wa.me/$phone?text=$q' : 'https://wa.me/?text=$q');
}

/// Normalizes a 10-digit Indian mobile number to `91XXXXXXXXXX`.
String whatsappPhone(String mobile) {
  final digits = mobile.replaceAll(RegExp(r'\D'), '');
  return digits.length == 10
      ? '91$digits'
      : (digits.length > 10 && digits.startsWith('0') ? '91${digits.substring(digits.length - 10)}' : digits);
}

/// Native WhatsApp deep-link (`whatsapp://send?...`) that avoids browser/wa.me redirect stripping of emojis.
Uri whatsappNativeUri(String text, {String mobile = ''}) {
  final phone = whatsappPhone(mobile);
  final q = Uri.encodeComponent(text);
  return Uri.parse(phone.isNotEmpty ? 'whatsapp://send?phone=$phone&text=$q' : 'whatsapp://send?text=$q');
}

/// Direct WhatsApp Web URL (`https://web.whatsapp.com/send?...`) which avoids
/// `wa.me`'s server-side redirect that corrupts 4-byte UTF-8 emojis into `?`.
Uri whatsappWebUri(String text, {String mobile = ''}) {
  final phone = whatsappPhone(mobile);
  final q = Uri.encodeComponent(text);
  return Uri.parse(phone.isNotEmpty ? 'https://web.whatsapp.com/send?phone=$phone&text=$q' : 'https://web.whatsapp.com/send?text=$q');
}
