import 'dart:typed_data';

import 'package:intl/intl.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import '../../core/utils/formatters.dart';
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
    await Printing.sharePdf(bytes: bytes, filename: '${_fileName(o)}.pdf');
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
      .replaceAll(RegExp(r'[^\x00-\xFF]'), '');

  static const _ink = PdfColor.fromInt(0xFF0F172A);
  static const _muted = PdfColor.fromInt(0xFF475569);
  static const _line = PdfColor.fromInt(0xFF94A3B8);
  static const _head = PdfColor.fromInt(0xFFE2F3EC);
  static const _accent = PdfColor.fromInt(0xFF059669);

  pw.Widget _t(String s, {double size = 8, bool bold = false, PdfColor color = _ink, pw.TextAlign? align, bool italic = false}) => pw.Text(
        _clean(s),
        textAlign: align,
        style: pw.TextStyle(fontSize: size, fontWeight: bold ? pw.FontWeight.bold : pw.FontWeight.normal, color: color, fontStyle: italic ? pw.FontStyle.italic : pw.FontStyle.normal),
      );

  pw.Widget _box(pw.Widget child, {pw.EdgeInsets padding = const pw.EdgeInsets.all(6)}) =>
      pw.Container(padding: padding, decoration: pw.BoxDecoration(border: pw.Border.all(color: _line, width: 0.7)), child: child);

  Future<Uint8List> render(SalesOrder o, InvoiceSettings s, Party? party, List<SalesOrder> openBills) async {
    final doc = pw.Document(title: 'Tax Invoice ${o.invoiceNo}', author: s.companyName);
    final company = s.companyName.isEmpty ? 'Company' : s.companyName;
    final items = o.items;
    final gross = items.fold<double>(0, (a, e) => a + e.gross);
    final disc = items.fold<double>(0, (a, e) => a + e.discount);
    final taxable = items.fold<double>(0, (a, e) => a + e.taxable);
    final gst = items.fold<double>(0, (a, e) => a + e.gst);
    final net = taxable + gst;
    final rounded = net.roundToDouble();
    final roundOff = rounded - net;
    final billDate = o.reachedAt(OrderStatus.billed) ?? o.createdAt;

    // GST-rate wise tax summary
    final slabs = <double, ({double taxable, double gst})>{};
    for (final it in items) {
      final cur = slabs[it.gstPct] ?? (taxable: 0.0, gst: 0.0);
      slabs[it.gstPct] = (taxable: cur.taxable + it.taxable, gst: cur.gst + it.gst);
    }
    final slabKeys = slabs.keys.toList()..sort();

    const headers = ['Sr', 'Product', 'HSN', 'Mfg', 'Pack', 'Exp', 'Batch', 'MRP', 'Qty', 'Free', 'Rate', 'Amount', 'Disc%', 'Taxable', 'GST%', 'GST Amt', 'Net Amt'];
    const widths = <double>[2.2, 13, 4.5, 6, 4.5, 4.2, 6, 4.8, 3.4, 3.2, 5, 6, 3.6, 6, 3.4, 5.4, 6.6];
    const rightFrom = 7; // numeric columns start at MRP

    pw.Widget cell(String v, int col, {bool bold = false, PdfColor? bg}) => pw.Container(
          color: bg,
          padding: const pw.EdgeInsets.symmetric(horizontal: 2.5, vertical: 3),
          alignment: col >= rightFrom ? pw.Alignment.centerRight : (col == 0 ? pw.Alignment.center : pw.Alignment.centerLeft),
          child: _t(v, size: 7, bold: bold),
        );

    final rows = <pw.TableRow>[
      pw.TableRow(children: [for (var i = 0; i < headers.length; i++) cell(headers[i], i, bold: true, bg: _head)]),
      for (final (i, it) in items.indexed)
        pw.TableRow(children: [
          cell('${i + 1}', 0),
          cell(it.productName, 1),
          cell(it.hsn, 2),
          cell(it.mfg, 3),
          cell(it.packing, 4),
          cell(fmtExpiry(it.expiry), 5),
          cell(it.batchNo, 6),
          cell(it.mrp > 0 ? _m(it.mrp) : '', 7),
          cell(_q(it.qty), 8),
          cell(it.free > 0 ? _q(it.free) : '', 9),
          cell(_m(it.rate), 10),
          cell(_m(it.gross), 11),
          cell(it.discPct > 0 ? _q(it.discPct) : '', 12),
          cell(_m(it.taxable), 13),
          cell(_q(it.gstPct), 14),
          cell(_m(it.gst), 15),
          cell(_m(it.amount), 16, bold: true),
        ]),
      pw.TableRow(children: [
        for (var i = 0; i < headers.length; i++)
          cell(
            switch (i) {
              1 => 'Total (${items.length} items)',
              8 => _q(items.fold<int>(0, (a, e) => a + e.qty)),
              9 => _q(items.fold<int>(0, (a, e) => a + e.free)),
              11 => _m(gross),
              13 => _m(taxable),
              15 => _m(gst),
              16 => _m(net),
              _ => '',
            },
            i,
            bold: true,
            bg: _head,
          ),
      ]),
    ];

    final header = pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
      pw.Expanded(
        flex: 6,
        child: _box(pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
          _t(company, size: 15, bold: true, color: _accent),
          if (s.tagline.isNotEmpty) _t(s.tagline, size: 8, italic: true, color: _muted),
          pw.SizedBox(height: 3),
          if (s.address.isNotEmpty) _t(s.address, size: 8),
          if (s.phone.isNotEmpty || s.email.isNotEmpty) _t([if (s.phone.isNotEmpty) 'Ph: ${s.phone}', if (s.email.isNotEmpty) 'Email: ${s.email}'].join('   '), size: 8),
          if (s.gstNo.isNotEmpty) _t('GSTIN: ${s.gstNo}${s.stateCode.isEmpty ? '' : '   State code: ${s.stateCode}'}', size: 8, bold: true),
          if (s.dlNo.isNotEmpty) _t('D.L. No.: ${s.dlNo}', size: 8),
        ])),
      ),
      pw.Expanded(
        flex: 3,
        child: _box(
          pw.Column(children: [
            _t('TAX INVOICE', size: 14, bold: true),
            pw.SizedBox(height: 4),
            _t('Original for recipient', size: 7, color: _muted),
            if (o.status == OrderStatus.cancelled) ...[pw.SizedBox(height: 4), _t('CANCELLED', size: 12, bold: true, color: PdfColors.red)],
          ]),
          padding: const pw.EdgeInsets.all(10),
        ),
      ),
      pw.Expanded(
        flex: 6,
        child: _box(pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
          _t('Billed to', size: 7, color: _muted),
          _t(party?.name ?? o.partyName, size: 11, bold: true),
          if ((party?.address ?? '').isNotEmpty) _t(party!.address, size: 8),
          if (o.areaName.isNotEmpty) _t('Area: ${o.areaName}', size: 8),
          if ((party?.gstNo ?? '').isNotEmpty) _t('GSTIN: ${party!.gstNo}', size: 8, bold: true),
          if (party != null && (party.dlNo1.isNotEmpty || party.dlNo2.isNotEmpty)) _t('D.L. No.: ${[party.dlNo1, party.dlNo2].where((e) => e.isNotEmpty).join(' / ')}', size: 8),
          if ((party?.mobile ?? '').isNotEmpty) _t('Mobile: ${party!.mobile}', size: 8),
        ])),
      ),
    ]);

    final infoLine = _box(
      pw.Row(children: [
        _t('Inv. No.: ${o.invoiceNo}', size: 9, bold: true),
        pw.SizedBox(width: 18),
        _t('Credit', size: 9),
        pw.SizedBox(width: 18),
        _t('Date: ${_date(billDate)}', size: 9),
        pw.SizedBox(width: 18),
        _t('Order: #${o.orderNo}', size: 9),
        pw.SizedBox(width: 18),
        _t('Salesman: ${o.mrName}', size: 9),
        if (o.transport.isNotEmpty || o.lrNo.isNotEmpty) ...[
          pw.SizedBox(width: 18),
          _t('Transport: ${[o.transport, if (o.lrNo.isNotEmpty) 'LR ${o.lrNo}'].where((e) => e.isNotEmpty).join(' / ')}', size: 9),
        ],
      ]),
      padding: const pw.EdgeInsets.symmetric(horizontal: 6, vertical: 4),
    );

    final taxSummary = _box(pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
      _t('Tax summary', size: 8, bold: true),
      pw.SizedBox(height: 3),
      pw.Table(
        border: pw.TableBorder.all(color: _line, width: 0.5),
        children: [
          pw.TableRow(decoration: const pw.BoxDecoration(color: _head), children: [for (final h in ['GST%', 'Taxable', 'CGST', 'SGST', 'Total GST']) _pad(_t(h, size: 7, bold: true))]),
          for (final k in slabKeys)
            pw.TableRow(children: [
              _pad(_t('${_q(k)}%', size: 7)),
              _pad(_t(_m(slabs[k]!.taxable), size: 7, align: pw.TextAlign.right)),
              _pad(_t(_m(slabs[k]!.gst / 2), size: 7, align: pw.TextAlign.right)),
              _pad(_t(_m(slabs[k]!.gst / 2), size: 7, align: pw.TextAlign.right)),
              _pad(_t(_m(slabs[k]!.gst), size: 7, align: pw.TextAlign.right)),
            ]),
          pw.TableRow(decoration: const pw.BoxDecoration(color: _head), children: [
            _pad(_t('Total', size: 7, bold: true)),
            _pad(_t(_m(taxable), size: 7, bold: true, align: pw.TextAlign.right)),
            _pad(_t(_m(gst / 2), size: 7, bold: true, align: pw.TextAlign.right)),
            _pad(_t(_m(gst / 2), size: 7, bold: true, align: pw.TextAlign.right)),
            _pad(_t(_m(gst), size: 7, bold: true, align: pw.TextAlign.right)),
          ]),
        ],
      ),
    ]));

    final outstandingBox = _box(pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
      pw.Row(children: [
        pw.Expanded(child: _t('Outstanding', size: 8, bold: true)),
        _t('Rs. ${_m(party?.outstanding ?? 0)}', size: 8, bold: true, color: (party?.outstanding ?? 0) > 0 ? PdfColors.red800 : _accent),
      ]),
      pw.SizedBox(height: 3),
      if (openBills.isEmpty) _t((party?.outstanding ?? 0) > 0 ? 'Bill-wise details not available' : 'No dues', size: 7, color: _muted),
      for (final b in openBills.take(8))
        pw.Row(children: [
          pw.Expanded(child: _t('${_date(b.reachedAt(OrderStatus.billed) ?? b.createdAt)}  ${b.invoiceNo}', size: 7)),
          _t(_m(b.total), size: 7),
        ]),
      if (openBills.length > 8) _t('+ ${openBills.length - 8} more bills', size: 7, color: _muted),
    ]));

    pw.Widget totalRow(String k, String v, {bool bold = false, double size = 8}) => pw.Padding(
          padding: const pw.EdgeInsets.symmetric(vertical: 1),
          child: pw.Row(children: [pw.Expanded(child: _t(k, size: size, bold: bold)), _t(v, size: size, bold: bold)]),
        );

    final totalsBox = _box(pw.Column(children: [
      totalRow('Gross amount', _m(gross)),
      totalRow('Discount', '- ${_m(disc)}'),
      totalRow('Taxable', _m(taxable)),
      totalRow('CGST', _m(gst / 2)),
      totalRow('SGST', _m(gst / 2)),
      if (roundOff.abs() >= 0.005) totalRow('Round off', '${roundOff >= 0 ? '+' : '-'} ${_m(roundOff.abs())}'),
      pw.Divider(color: _line, thickness: 0.6, height: 6),
      totalRow('NET PAYABLE', 'Rs. ${_m(rounded)}', bold: true, size: 11),
    ]));

    final terms = s.terms.isNotEmpty
        ? s.terms
        : [
            'Goods once sold will not be taken back or exchanged.',
            if (s.interestPct > 0) 'Interest @ ${_q(s.interestPct)}% p.a. will be charged on bills unpaid after due date.',
            if (s.jurisdiction.isNotEmpty) 'Subject to ${s.jurisdiction} jurisdiction.',
          ];

    final footer = pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
      pw.Expanded(
        flex: 5,
        child: _box(pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
          _t('Terms & conditions', size: 8, bold: true),
          pw.SizedBox(height: 2),
          for (final (i, t) in terms.indexed) _t('${i + 1}. $t', size: 7),
        ])),
      ),
      pw.Expanded(
        flex: 4,
        child: _box(pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
          _t('Bank details', size: 8, bold: true),
          pw.SizedBox(height: 2),
          if (s.bankName.isNotEmpty) _t('Bank: ${s.bankName}', size: 7.5),
          if (s.bankAccount.isNotEmpty) _t('A/c No.: ${s.bankAccount}', size: 7.5),
          if (s.ifsc.isNotEmpty) _t('IFSC: ${s.ifsc}', size: 7.5),
          if (s.branch.isNotEmpty) _t('Branch: ${s.branch}', size: 7.5),
          if (s.bankName.isEmpty && s.bankAccount.isEmpty) _t('-', size: 7.5, color: _muted),
        ])),
      ),
      pw.Expanded(
        flex: 4,
        child: _box(
          pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.end, children: [
            _t('For, $company', size: 9, bold: true),
            pw.SizedBox(height: 34),
            _t('Authorised Signatory', size: 7.5, color: _muted),
          ]),
        ),
      ),
    ]);

    doc.addPage(
      pw.MultiPage(
        pageFormat: PdfPageFormat.a4.landscape,
        margin: const pw.EdgeInsets.all(18),
        header: (ctx) => ctx.pageNumber == 1 ? pw.SizedBox() : pw.Padding(padding: const pw.EdgeInsets.only(bottom: 6), child: _t('$company - Invoice ${o.invoiceNo} (contd.)', size: 8, color: _muted)),
        footer: (ctx) => pw.Align(alignment: pw.Alignment.centerRight, child: _t('Page ${ctx.pageNumber} of ${ctx.pagesCount}', size: 7, color: _muted)),
        build: (ctx) => [
          header,
          infoLine,
          pw.SizedBox(height: 4),
          pw.Table(
            border: pw.TableBorder.all(color: _line, width: 0.5),
            columnWidths: {for (var i = 0; i < widths.length; i++) i: pw.FlexColumnWidth(widths[i])},
            children: rows,
          ),
          pw.SizedBox(height: 6),
          pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
            pw.Expanded(flex: 5, child: taxSummary),
            pw.Expanded(flex: 4, child: outstandingBox),
            pw.Expanded(flex: 4, child: totalsBox),
          ]),
          _box(_t('Amount in words: ${amountInWords(rounded)}', size: 8, bold: true), padding: const pw.EdgeInsets.symmetric(horizontal: 6, vertical: 4)),
          if (o.remarks.isNotEmpty) _box(_t('Remarks: ${o.remarks}', size: 7.5), padding: const pw.EdgeInsets.symmetric(horizontal: 6, vertical: 4)),
          footer,
        ],
      ),
    );
    return doc.save();
  }

  pw.Widget _pad(pw.Widget c) => pw.Padding(padding: const pw.EdgeInsets.symmetric(horizontal: 3, vertical: 2), child: c);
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
