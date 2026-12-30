import 'package:flutter/foundation.dart' show Uint8List;
import 'package:printing/printing.dart';
import 'package:share_plus/share_plus.dart';

/// Shares a generated PDF directly via the OS / Web Share Sheet so users can
/// pick WhatsApp immediately instead of downloading first. Falls back to
/// [Printing.sharePdf] when the browser/platform does not support file sharing.
///
/// Returns `true` when handed off to the native/browser share sheet directly.
Future<bool> sharePdfFile(
  Uint8List bytes, {
  required String filename,
  String? subject,
  String? text,
}) async {
  try {
    final res = await SharePlus.instance.share(
      ShareParams(
        files: [XFile.fromData(bytes, mimeType: 'application/pdf', name: filename)],
        subject: subject,
        text: text,
      ),
    );
    if (res.status != ShareResultStatus.unavailable) return true;
  } catch (_) {}
  await Printing.sharePdf(bytes: bytes, filename: filename);
  return false;
}
