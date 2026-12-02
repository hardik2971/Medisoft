import 'package:intl/intl.dart';

final _inr = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 2);
final _inrCompact = NumberFormat.compactCurrency(locale: 'en_IN', symbol: '₹', decimalDigits: 1);

String inr(num v) => _inr.format(v);
String inrCompact(num v) => v.abs() < 100000 ? NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0).format(v) : _inrCompact.format(v);
String fmtDate(DateTime? d) => d == null ? '-' : DateFormat('dd MMM yyyy').format(d);
String fmtDateShort(DateTime? d) => d == null ? '-' : DateFormat('dd MMM').format(d);
String fmtTime(DateTime? d) => d == null ? '-' : DateFormat('hh:mm a').format(d);
String fmtDateTime(DateTime? d) => d == null ? '-' : DateFormat('dd MMM yyyy, hh:mm a').format(d);
String fmtMonth(DateTime d) => DateFormat('MMMM yyyy').format(d);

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
