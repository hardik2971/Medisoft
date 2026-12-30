import 'dart:typed_data';

import 'package:intl/intl.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import '../../core/utils/formatters.dart';
import '../../core/utils/pdf_share.dart';
import '../../data/models/models.dart';
import '../../data/repository.dart';

/// Pharma-style TAX INVOICE (landscape A4) for a billed order.
/// Company / bank / terms come from `settings/invoice`.
class InvoicePdf {
  InvoicePdf(this.repo);
  final Repo repo;

  /// Gathers settings, party and the party's open bills, then renders the PDF.
  Future<Uint8List> build(SalesOrder o, {String? scopeMrId}) async {
    final settingsF = repo.invoiceSettings();
    final partyF = repo.party(o.partyId).first;
    final s = await settingsF;
    final party = await partyF;
    final outstanding = party == null ? <SalesOrder>[] : await _openBills(party, scopeMrId);
    return render(o, s, party, outstanding);
  }

  /// Party's billed orders, newest first, until their sum covers the party outstanding.
  Future<List<SalesOrder>> _openBills(Party p, String? scopeMrId) async {
    if (p.outstanding <= 0) return const [];
    final now = DateTime.now();
    try {
      final all = await repo.orders(partyId: p.id, mrId: scopeMrId, from: DateTime(now.year - 2, now.month, now.day), to: now).first;
      final sold = all.where((e) => e.status.isSold).toList()..sort((a, b) => b.createdAt.compareTo(a.createdAt));
      final out = <SalesOrder>[];
      var sum = 0.0;
      for (final e in sold) {
        if (sum >= p.outstanding - 0.005) break;
        out.add(e);
        sum += e.total;
      }
      return out;
    } catch (_) {
      return const []; // the outstanding box is informational only
    }
  }

  Future<void> printOrPreview(SalesOrder o, {String? scopeMrId}) async {
    final bytes = await build(o, scopeMrId: scopeMrId);
    await Printing.layoutPdf(onLayout: (_) async => bytes, name: _fileName(o), format: PdfPageFormat.a4.landscape);
  }

  Future<void> share(SalesOrder o, {String? scopeMrId}) async {
    final bytes = await build(o, scopeMrId: scopeMrId);
    await sharePdfFile(bytes, filename: '${_fileName(o)}.pdf', subject: _fileName(o));
  }

  static String _fileName(SalesOrder o) => 'Invoice_${o.invoiceNo.replaceAll(RegExp(r'[^A-Za-z0-9-]'), '')}_${_clean(o.partyName).replaceAll(RegExp(r'[^A-Za-z0-9]+'), '_')}';

  // ------------------------------------------------------------------ rendering
  static final _money = NumberFormat('#,##,##0.00', 'en_IN');
  static String _m(num v) => _money.format(v);
  static String _q(num v) => v == v.roundToDouble() ? v.toInt().toString() : v.toStringAsFixed(2);
  static String _date(DateTime? d) => d == null ? '-' : DateFormat('dd/MM/yy').format(d);

  /// The built-in Helvetica only covers Latin-1 — map/strip everything else.
  static String _clean(String s) => s
      .replaceAll('₹', 'Rs.')
      .replaceAll(RegExp('[–—]'), '-')
      .replaceAll(RegExp('[‘’]'), "'")
      .replaceAll(RegExp('[“”]'), '"')
      .replaceAll('•', '-')
      .replaceAll('·', '|')
      .replaceAll(RegExp(r'[^\x00-\xFF]'), '');

  static const _ink = PdfColor.fromInt(0xFF0F172A);
  static const _muted = PdfColor.fromInt(0xFF475569);
  static const _subtle = PdfColor.fromInt(0xFF64748B);
  static const _navy = PdfColor.fromInt(0xFF1E3A5F);
  static const _titleNavy = PdfColor.fromInt(0xFF0C4A6E);
  static const _tagGreen = PdfColor.fromInt(0xFF047857);
  static const _borderLight = PdfColor.fromInt(0xFFCBD5E1);
  static const _rowBorder = PdfColor.fromInt(0xFFE2E8F0);
  static const _thLine = PdfColor.fromInt(0xFF94A3B8);
  static const _headBg = PdfColor.fromInt(0xFFF1F5F9);
  static const _coBg = PdfColor.fromInt(0xFFF4FAFF);

  pw.Widget _t(String s, {double size = 8, bool bold = false, PdfColor color = _ink, pw.TextAlign? align, bool italic = false}) => pw.Text(
        _clean(s),
        textAlign: align,
        style: pw.TextStyle(fontSize: size, fontWeight: bold ? pw.FontWeight.bold : pw.FontWeight.normal, color: color, fontStyle: italic ? pw.FontStyle.italic : pw.FontStyle.normal),
      );

  pw.Widget _kvText(String label, String val, {double size = 7.5, PdfColor color = _ink}) => pw.RichText(
        text: pw.TextSpan(
          style: pw.TextStyle(fontSize: size, color: color),
          children: [
            pw.TextSpan(text: _clean(label), style: pw.TextStyle(fontWeight: pw.FontWeight.bold)),
            pw.TextSpan(text: _clean(val)),
          ],
        ),
      );

  Future<Uint8List> render(SalesOrder o, InvoiceSettings s, Party? party, List<SalesOrder> openBills) async {
    final doc = pw.Document(title: 'Tax Invoice ${o.invoiceNo}', author: s.companyName);
    final company = s.companyName.isEmpty ? 'MEDIPORT PHARMA PVT. LTD.' : s.companyName;
    final items = o.items;
    final gross = items.fold<double>(0, (a, e) => a + e.gross);
    final disc = o.discount > 0.005 ? o.discount : items.fold<double>(0, (a, e) => a + e.discount);
    final taxable = items.fold<double>(0, (a, e) => a + e.taxable);
    final gst = items.fold<double>(0, (a, e) => a + e.gst);
    final net = taxable + gst;
    final rounded = o.total > 0 ? o.total : net.roundToDouble();
    final roundOff = rounded - net;
    final billDate = o.billedAt ?? o.createdAt;
    final deliverBy = o.deliveryMrName.isNotEmpty
        ? o.deliveryMrName
        : (party?.mrName.isNotEmpty == true ? party!.mrName : o.mrName);

    final totQty = items.fold<int>(0, (a, e) => a + e.qty);
    final totFree = items.fold<int>(0, (a, e) => a + e.free);

    // GST-rate wise tax summary
    final slabs = <double, ({double taxable, double gst})>{};
    for (final it in items) {
      final cur = slabs[it.gstPct] ?? (taxable: 0.0, gst: 0.0);
      slabs[it.gstPct] = (taxable: cur.taxable + it.taxable, gst: cur.gst + it.gst);
    }
    final slabKeys = slabs.keys.toList()..sort();

    const headers = ['Sr', 'Product', 'HSN', 'Pack', 'Exp', 'Batch', 'MRP', 'Qty', 'Free', 'Rate', 'Amount', 'Disc%', 'Taxable', 'GST%', 'GST Amt', 'Net Amt'];
    const widths = <double>[2.2, 18.5, 4.4, 4.6, 4.2, 6.4, 4.8, 3.3, 3.2, 5, 6, 3.8, 6, 3.6, 5.4, 6.6];
    const centerCols = {0, 2, 3, 4, 5};
    const rightFrom = 6; // numeric columns start at MRP

    pw.Widget cell(String v, int col, {bool bold = false, pw.EdgeInsets? padding, double fontSize = 7.5}) => pw.Container(
          padding: padding ?? const pw.EdgeInsets.symmetric(horizontal: 3, vertical: 4.5),
          alignment: col >= rightFrom
              ? pw.Alignment.centerRight
              : (centerCols.contains(col) ? pw.Alignment.center : pw.Alignment.centerLeft),
          child: _t(v, size: fontSize, bold: bold),
        );

    final tableRows = <pw.TableRow>[
      pw.TableRow(
        decoration: const pw.BoxDecoration(
          color: _headBg,
          border: pw.Border(bottom: pw.BorderSide(color: _thLine, width: 0.8)),
        ),
        children: [
          for (var i = 0; i < headers.length; i++)
            cell(headers[i], i, bold: true, fontSize: 7.2, padding: const pw.EdgeInsets.symmetric(horizontal: 3, vertical: 5)),
        ],
      ),
      for (final (i, it) in items.indexed)
        pw.TableRow(
          decoration: const pw.BoxDecoration(
            border: pw.Border(bottom: pw.BorderSide(color: _rowBorder, width: 0.5)),
          ),
          children: [
            cell('${i + 1}', 0),
            cell(it.productName, 1, bold: true),
            cell(it.hsn, 2),
            cell(it.packing, 3),
            cell(fmtExpiry(it.expiry), 4),
            cell(it.batchNo, 5),
            cell(it.mrp > 0 ? _m(it.mrp) : '', 6),
            cell(_q(it.qty), 7),
            cell(it.free > 0 ? _q(it.free) : '', 8),
            cell(_m(it.rate), 9),
            cell(_m(it.gross), 10),
            cell(_m(it.discPct), 11),
            cell(_m(it.taxable), 12),
            cell(_m(it.gstPct), 13),
            cell(_m(it.gst), 14),
            cell(_m(it.amount), 15, bold: true),
          ],
        ),
    ];

    final billAddr = [
      party?.address ?? '',
      if (party?.areaName.isNotEmpty == true) party!.areaName else if (o.areaName.isNotEmpty) o.areaName,
    ].where((e) => e.trim().isNotEmpty).join(', ');
    final dlText = (party != null && (party.dlNo1.isNotEmpty || party.dlNo2.isNotEmpty))
        ? [party.dlNo1, party.dlNo2].where((e) => e.isNotEmpty).join(', ')
        : '-';

    final header = pw.Container(
      decoration: const pw.BoxDecoration(
        border: pw.Border(bottom: pw.BorderSide(color: _navy, width: 1.2)),
      ),
      child: pw.Table(
        columnWidths: const {
          0: pw.FlexColumnWidth(125),
          1: pw.FlexColumnWidth(100),
        },
        border: const pw.TableBorder(
          verticalInside: pw.BorderSide(color: _navy, width: 1.2),
        ),
        children: [
          pw.TableRow(
            children: [
              pw.Container(
                color: _coBg,
                padding: const pw.EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                child: pw.Column(
                  crossAxisAlignment: pw.CrossAxisAlignment.start,
                  children: [
                    _t(company, size: 15, bold: true, color: _titleNavy),
                    if (s.tagline.isNotEmpty) _t(s.tagline, size: 8, italic: true, color: _tagGreen),
                    pw.SizedBox(height: 2.5),
                    if (s.address.isNotEmpty) _t(s.address, size: 7.5),
                    if (s.phone.isNotEmpty || s.email.isNotEmpty)
                      _t([if (s.phone.isNotEmpty) 'Ph: ${s.phone}', if (s.email.isNotEmpty) s.email].join('  ·  '), size: 7.5),
                    pw.SizedBox(height: 1.5),
                    pw.Row(
                      children: [
                        if (s.gstNo.isNotEmpty) _kvText('GSTIN: ', s.gstNo),
                        if (s.gstNo.isNotEmpty && s.dlNo.isNotEmpty) pw.SizedBox(width: 10),
                        if (s.dlNo.isNotEmpty) _kvText('DL No.: ', s.dlNo),
                      ],
                    ),
                  ],
                ),
              ),
              pw.Padding(
                padding: const pw.EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                child: pw.Column(
                  crossAxisAlignment: pw.CrossAxisAlignment.start,
                  children: [
                    _t('Bill to', size: 7, color: _muted),
                    _t(party?.name ?? o.partyName, size: 10.5, bold: true),
                    if (billAddr.isNotEmpty) _t(billAddr, size: 7.5),
                    if ((party?.mobile ?? '').isNotEmpty) _t('Ph: ${party!.mobile}', size: 7.5),
                    pw.SizedBox(height: 1),
                    pw.Row(
                      children: [
                        _kvText('GSTIN: ', (party?.gstNo ?? '').isNotEmpty ? party!.gstNo : '-'),
                        pw.SizedBox(width: 10),
                        _kvText('PAN: ', (party?.panNo ?? '').isNotEmpty ? party!.panNo : '-'),
                      ],
                    ),
                    _kvText('DL No.: ', dlText),
                  ],
                ),
              ),
            ],
          ),
        ],
      ),
    );

    final metaBar = pw.Container(
      padding: const pw.EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: const pw.BoxDecoration(
        color: PdfColor.fromInt(0xFFF8FAFC),
        border: pw.Border(bottom: pw.BorderSide(color: _rowBorder, width: 0.7)),
      ),
      child: pw.Row(
        children: [
          pw.Expanded(
            child: _t(
              '${o.isReturn ? 'SALE RETURN / CREDIT NOTE' : 'TAX INVOICE'} · Inv. No.: ${o.invoiceNo}${o.isReturn ? '' : ' / Credit'} · Deliver by: $deliverBy${o.status == OrderStatus.cancelled ? ' · CANCELLED' : ''}',
              size: 8,
              bold: true,
              color: o.status == OrderStatus.cancelled ? PdfColors.red700 : _subtle,
            ),
          ),
          _t('Date: ${_date(billDate)}', size: 8, bold: true, color: _subtle),
          pw.SizedBox(width: 14),
          _t('Outstanding: Rs. ${_m(party?.outstanding ?? 0)}', size: 8, bold: true, color: _subtle),
        ],
      ),
    );

    final terms = s.terms.isNotEmpty
        ? s.terms
        : [
            'Goods once sold will not be taken back or exchanged.',
            if (s.interestPct > 0) 'Bills not paid by the due date will attract ${_q(s.interestPct)}% interest.',
            if (s.jurisdiction.isNotEmpty) 'All disputes subject to ${s.jurisdiction} jurisdiction only.',
          ];

    pw.Widget sumRow(String label, String val, {bool bold = false, double labelSize = 8, double valSize = 8, PdfColor color = _ink}) => pw.Padding(
          padding: const pw.EdgeInsets.symmetric(vertical: 1.5),
          child: pw.Row(
            children: [
              pw.Expanded(child: _t(label, size: labelSize, bold: bold, color: color, align: pw.TextAlign.center)),
              _t(val, size: valSize, bold: bold, color: color, align: pw.TextAlign.right),
            ],
          ),
        );

    final bottomSection = pw.Container(
      decoration: const pw.BoxDecoration(
        border: pw.Border(top: pw.BorderSide(color: _navy, width: 1.2)),
      ),
      child: pw.Table(
        columnWidths: const {
          0: pw.FlexColumnWidth(120),
          1: pw.FlexColumnWidth(100),
          2: pw.FlexColumnWidth(100),
        },
        border: const pw.TableBorder(
          verticalInside: pw.BorderSide(color: _borderLight, width: 0.8),
        ),
        children: [
          pw.TableRow(
            children: [
              // Bottom Col 1: Items count, Qty + Free, Tax type breakup, Open bills
              pw.Padding(
                padding: const pw.EdgeInsets.all(9),
                child: pw.Column(
                  crossAxisAlignment: pw.CrossAxisAlignment.start,
                  children: [
                    pw.Row(
                      children: [
                        _t('Total items: ${items.length}', size: 8, bold: true),
                        pw.SizedBox(width: 12),
                        _t('Qty: $totQty + $totFree free', size: 8),
                      ],
                    ),
                    pw.SizedBox(height: 5),
                    pw.Table(
                      children: [
                        pw.TableRow(
                          decoration: const pw.BoxDecoration(
                            color: _headBg,
                            border: pw.Border(bottom: pw.BorderSide(color: _thLine, width: 0.7)),
                          ),
                          children: [
                            _pad(_t('Tax type', size: 7.2, bold: true)),
                            _pad(_t('Taxable', size: 7.2, bold: true, align: pw.TextAlign.right)),
                            _pad(_t('CGST', size: 7.2, bold: true, align: pw.TextAlign.right)),
                            _pad(_t('SGST', size: 7.2, bold: true, align: pw.TextAlign.right)),
                          ],
                        ),
                        for (final k in slabKeys)
                          pw.TableRow(
                            decoration: const pw.BoxDecoration(
                              border: pw.Border(bottom: pw.BorderSide(color: _rowBorder, width: 0.5)),
                            ),
                            children: [
                              _pad(_t('GST ${_q(k)}%', size: 7.5)),
                              _pad(_t(_m(slabs[k]!.taxable), size: 7.5, align: pw.TextAlign.right)),
                              _pad(_t(_m(slabs[k]!.gst / 2), size: 7.5, align: pw.TextAlign.right)),
                              _pad(_t(_m(slabs[k]!.gst / 2), size: 7.5, align: pw.TextAlign.right)),
                            ],
                          ),
                      ],
                    ),
                    if (openBills.isNotEmpty) ...[
                      pw.SizedBox(height: 6),
                      _t('Outstanding bills', size: 7.5, bold: true),
                      for (final b in openBills.take(4))
                        pw.Row(
                          children: [
                            _t(_date(b.reachedAt(OrderStatus.billed) ?? b.createdAt), size: 7, color: _muted),
                            pw.SizedBox(width: 8),
                            pw.Expanded(child: _t(b.invoiceNo, size: 7)),
                            _t(_m(b.total), size: 7, align: pw.TextAlign.right),
                          ],
                        ),
                    ],
                  ],
                ),
              ),

              // Bottom Col 2: Terms & Conditions + Bank + Remarks
              pw.Padding(
                padding: const pw.EdgeInsets.all(9),
                child: pw.Column(
                  crossAxisAlignment: pw.CrossAxisAlignment.start,
                  children: [
                    _t('Terms & Conditions', size: 8, bold: true),
                    pw.SizedBox(height: 3),
                    for (final (i, t) in terms.indexed)
                      pw.Padding(
                        padding: const pw.EdgeInsets.only(bottom: 1),
                        child: _t('  ${i + 1}. $t', size: 7.2, color: _muted),
                      ),
                    pw.SizedBox(height: 5),
                    if (s.bankName.isNotEmpty || s.bankAccount.isNotEmpty)
                      pw.Row(
                        children: [
                          if (s.bankName.isNotEmpty) _kvText('Bank: ', s.bankName, color: _muted),
                          if (s.bankName.isNotEmpty && s.bankAccount.isNotEmpty) pw.SizedBox(width: 8),
                          if (s.bankAccount.isNotEmpty) _kvText('A/C: ', s.bankAccount, color: _muted),
                        ],
                      ),
                    if (s.ifsc.isNotEmpty || s.branch.isNotEmpty)
                      pw.Row(
                        children: [
                          if (s.ifsc.isNotEmpty) _kvText('IFSC: ', s.ifsc, color: _muted),
                          if (s.ifsc.isNotEmpty && s.branch.isNotEmpty) pw.SizedBox(width: 8),
                          if (s.branch.isNotEmpty) _kvText('Branch: ', s.branch, color: _muted),
                        ],
                      ),
                    if (o.remarks.isNotEmpty) ...[
                      pw.SizedBox(height: 4),
                      _kvText('Remarks: ', o.remarks, size: 7.2, color: _muted),
                    ],
                  ],
                ),
              ),

              // Bottom Col 3: Taxable / GST / Round off / Net amount + Rupees + Signatory
              pw.Padding(
                padding: const pw.EdgeInsets.all(9),
                child: pw.Column(
                  crossAxisAlignment: pw.CrossAxisAlignment.stretch,
                  children: [
                    if (disc > 0.005) ...[
                      sumRow('Gross', _m(gross)),
                      sumRow('Discount', '-${_m(disc)}'),
                    ],
                    sumRow('Taxable', _m(taxable)),
                    sumRow('GST', _m(gst)),
                    sumRow('Round off', roundOff >= 0 ? '+${_m(roundOff)}' : '-${_m(roundOff.abs())}'),
                    pw.SizedBox(height: 2),
                    sumRow(
                      'Net amount',
                      'Rs. ${_m(rounded)}',
                      bold: true,
                      labelSize: 12,
                      valSize: 13.5,
                      color: _titleNavy,
                    ),
                    pw.SizedBox(height: 4),
                    _t('Rupees ${_wordsOnly(rounded)} only', size: 7.2, color: _muted),
                    pw.SizedBox(height: 20),
                    pw.Align(
                      alignment: pw.Alignment.centerRight,
                      child: pw.Column(
                        crossAxisAlignment: pw.CrossAxisAlignment.end,
                        children: [
                          _t('For, $company', size: 8, bold: true),
                          pw.SizedBox(height: 8),
                          _t('Authorised signatory', size: 7.2, color: _muted),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ],
      ),
    );

    doc.addPage(
      pw.MultiPage(
        pageFormat: PdfPageFormat.a4.landscape,
        margin: const pw.EdgeInsets.all(18),
        header: (ctx) => ctx.pageNumber == 1
            ? pw.SizedBox()
            : pw.Padding(
                padding: const pw.EdgeInsets.only(bottom: 4),
                child: _t('$company - Invoice ${o.invoiceNo} (contd.)', size: 8, color: _muted),
              ),
        build: (ctx) => [
          pw.Container(
            decoration: pw.BoxDecoration(
              border: pw.Border.all(color: _navy, width: 1.2),
              borderRadius: pw.BorderRadius.circular(4),
            ),
            child: pw.Column(
              crossAxisAlignment: pw.CrossAxisAlignment.stretch,
              children: [
                header,
                metaBar,
                pw.Table(
                  columnWidths: {for (var i = 0; i < widths.length; i++) i: pw.FlexColumnWidth(widths[i])},
                  children: tableRows,
                ),
                bottomSection,
              ],
            ),
          ),
        ],
      ),
    );
    return doc.save();
  }

  pw.Widget _pad(pw.Widget c) => pw.Padding(padding: const pw.EdgeInsets.symmetric(horizontal: 4, vertical: 3), child: c);
}

String _wordsOnly(double amount) {
  final full = amountInWords(amount);
  return full.replaceFirst(RegExp(r'^Rupees\s+'), '').replaceFirst(RegExp(r'\s+Only$'), '');
}

/// Indian-system amount in words, e.g. 12345.5 → "Rupees Twelve Thousand Three Hundred Forty Five and Fifty Paise Only".
String amountInWords(double amount) {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  String two(int n) => n < 20 ? ones[n] : '${tens[n ~/ 10]}${n % 10 > 0 ? ' ${ones[n % 10]}' : ''}';
  String three(int n) => [if (n >= 100) '${ones[n ~/ 100]} Hundred', if (n % 100 > 0) two(n % 100)].join(' ');
  String words(int n) {
    if (n == 0) return 'Zero';
    final parts = <String>[];
    final crore = n ~/ 10000000;
    n %= 10000000;
    final lakh = n ~/ 100000;
    n %= 100000;
    final thousand = n ~/ 1000;
    n %= 1000;
    if (crore > 0) parts.add('${words(crore)} Crore');
    if (lakh > 0) parts.add('${two(lakh)} Lakh');
    if (thousand > 0) parts.add('${two(thousand)} Thousand');
    if (n > 0) parts.add(three(n));
    return parts.join(' ');
  }

  final abs = amount.abs();
  final rupees = abs.floor();
  final paise = ((abs - rupees) * 100).round();
  return 'Rupees ${words(rupees)}${paise > 0 ? ' and ${two(paise)} Paise' : ''} Only';
}
