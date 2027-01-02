import '../../data/models/models.dart';

double _r2(double v) => (v * 100).roundToDouble() / 100;
double _r0(double v) => v.roundToDouble();

class DoctorBillProductLine {
  final String productId;
  final String productName;
  final int qty;
  final int free;
  final double taxable;
  final double pct;
  final double incentive;

  const DoctorBillProductLine({
    required this.productId,
    required this.productName,
    required this.qty,
    required this.free,
    required this.taxable,
    required this.pct,
    required this.incentive,
  });
}

class DoctorBillIncentive {
  final SalesOrder order;
  final DateTime date;
  final double taxableSales;
  final double earned;
  final double settledAmount;
  final double advanceCut;
  final double returnAdjusted;
  final double netPayable;
  final double effectivePct;
  final bool isPrevFy;
  final List<DoctorBillProductLine> products;

  const DoctorBillIncentive({
    required this.order,
    required this.date,
    required this.taxableSales,
    required this.earned,
    this.settledAmount = 0,
    this.advanceCut = 0,
    this.returnAdjusted = 0,
    this.netPayable = 0,
    this.effectivePct = 0,
    this.isPrevFy = false,
    this.products = const [],
  });

  bool get isReturn => order.isReturn || earned < 0;
  bool get isSettled => !isReturn && netPayable <= 0.01;
}

class DoctorIncentiveSummary {
  /// Bills ordered newest-first for UI display.
  final List<DoctorBillIncentive> bills;
  final double totalSales;
  final double totalEarned;
  final double totalAdvanceGiven;
  final double totalAdvanceCut;
  final double remainingAdvance;
  final double totalSettled;
  final double unallocatedSettlement;
  final double netPayable;
  final double prevFyPayable;
  final double currFyEarned;

  const DoctorIncentiveSummary({
    this.bills = const [],
    this.totalSales = 0,
    this.totalEarned = 0,
    this.totalAdvanceGiven = 0,
    this.totalAdvanceCut = 0,
    this.remainingAdvance = 0,
    this.totalSettled = 0,
    this.unallocatedSettlement = 0,
    this.netPayable = 0,
    this.prevFyPayable = 0,
    this.currFyEarned = 0,
  });

  /// Signed net balance: negative when settled/advance exceeds earned reward (automatically settles against future bills).
  double get signedNetPending => _r2(netPayable - remainingAdvance - unallocatedSettlement);
}

/// Computes bill-wise doctor incentive compensation and automatically cuts any given advance FIFO
/// from unsettled / future bills chronologically.
DoctorIncentiveSummary computeDoctorBillIncentives({
  required Doctor doctor,
  required List<SalesOrder> orders,
  required Map<String, double> rules,
  required List<DoctorSettlement> settlements,
  List<Map<String, dynamic>> qtyOverrides = const [],
  DateTime? activeFyStartDate,
  DateTime? maxFyEndDate,
}) {
  final relevant = orders
      .where((o) {
        if (o.status == OrderStatus.cancelled || (!o.status.isSold && !o.isReturn)) return false;
        if (maxFyEndDate != null) {
          final dt = o.billedAt ?? o.createdAt;
          if (dt.isAfter(maxFyEndDate)) return false;
        }
        return true;
      })
      .toList()
    ..sort((a, b) {
      final ad = a.billedAt ?? a.createdAt;
      final bd = b.billedAt ?? b.createdAt;
      final cmp = ad.compareTo(bd);
      return cmp != 0 ? cmp : a.orderNo.compareTo(b.orderNo);
    });

  final isBizMode = doctor.rewardMode == 'biz';
  String dkOf(DateTime d) =>
      '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  // Precompute per-(partyId, productId) scaling factors for quantity overrides from Dr Reward.
  final prodScaleByLine = <String, double>{}; // key: '${order.id}|${productId}' -> factor
  if (qtyOverrides.isNotEmpty) {
    for (final ov in qtyOverrides) {
      final ovParty = '${ov['partyId'] ?? ''}'.trim();
      final ovProd = '${ov['productId'] ?? ''}'.trim();
      final fromKey = '${ov['from'] ?? ''}'.trim();
      final toKey = '${ov['to'] ?? ''}'.trim();
      final delta = ((ov['deltaQty'] as num?)?.toDouble() ??
          (((ov['adjustedQty'] as num?)?.toDouble() ?? 0) - ((ov['billedQty'] as num?)?.toDouble() ?? 0)));
      if (ovParty.isEmpty || ovProd.isEmpty || delta.abs() < 0.001) continue;
      final matching = <({String key, double qty})>[];
      var billedSum = 0.0;
      for (final o in relevant) {
        if (o.partyId != ovParty) continue;
        final dk = dkOf(o.billedAt ?? o.createdAt);
        if (fromKey.isNotEmpty && dk.compareTo(fromKey) < 0) continue;
        if (toKey.isNotEmpty && dk.compareTo(toKey) > 0) continue;
        final sign = o.isReturn ? -1.0 : 1.0;
        for (final it in o.items) {
          if (it.productId != ovProd) continue;
          final q = sign * it.qty.abs();
          billedSum += q;
          matching.add((key: '${o.id}|${it.productId}', qty: q));
        }
      }
      if (billedSum.abs() > 0.001 && matching.isNotEmpty) {
        final factor = (billedSum + delta) / billedSum;
        for (final m in matching) {
          prodScaleByLine[m.key] = (prodScaleByLine[m.key] ?? 1.0) * factor;
        }
      }
    }
  }

  final baseBills = <DoctorBillIncentive>[];
  var totalSales = 0.0;
  var totalEarned = 0.0;

  for (final o in relevant) {
    final sign = o.isReturn ? -1.0 : 1.0;
    var billTaxable = 0.0;
    var billEarned = 0.0;
    final prodLines = <DoctorBillProductLine>[];

    for (final it in o.items) {
      final scale = prodScaleByLine['${o.id}|${it.productId}'] ?? 1.0;
      final lineTaxable = sign * it.taxable * scale;
      final pct = isBizMode ? 100.0 : (rules['${o.partyId}|${it.productId}'] ?? doctor.commissionPct);
      final lineInc = isBizMode ? lineTaxable : (lineTaxable * pct / 100);
      billTaxable += lineTaxable;
      billEarned += lineInc;
      final rawQty = (o.isReturn ? -1 : 1) * it.qty.abs();
      final adjQty = (rawQty * scale).round();
      final lineIncRounded = _r0(lineInc);
      prodLines.add(DoctorBillProductLine(
        productId: it.productId,
        productName: it.productName.isEmpty ? it.productId : it.productName,
        qty: adjQty,
        free: (o.isReturn ? -1 : 1) * it.free.abs(),
        taxable: _r2(lineTaxable),
        pct: pct,
        incentive: lineIncRounded,
      ));
    }

    final bt = _r2(billTaxable);
    final be = _r0(billEarned);
    totalSales = _r2(totalSales + bt);
    totalEarned = _r0(totalEarned + be);
    final effPct = isBizMode ? 100.0 : (bt.abs() > 0.01 ? _r2((be / bt) * 100) : doctor.commissionPct);

    baseBills.add(DoctorBillIncentive(
      order: o,
      date: o.billedAt ?? o.createdAt,
      taxableSales: bt,
      earned: be,
      effectivePct: effPct,
      products: prodLines,
    ));
  }

  // Separate explicit bill settlements, unallocated settlements, and advances (oldest first).
  final sortedEntries = [...settlements]
      .where((s) => maxFyEndDate == null || !s.date.isAfter(maxFyEndDate))
      .toList()
    ..sort((a, b) => a.date.compareTo(b.date));
  final explicitByBill = <String, double>{};
  var unallocSettlePool = 0.0;
  var totalSettled = 0.0;
  var totalAdvanceGiven = 0.0;

  for (final s in sortedEntries) {
    if (s.amount <= 0) continue;
    if (s.isAdvance) {
      totalAdvanceGiven = _r0(totalAdvanceGiven + s.amount);
    } else {
      totalSettled = _r0(totalSettled + s.amount);
      var allocatedOnBills = 0.0;
      for (final a in s.billAllocations) {
        if (a.orderId.isEmpty || a.amount <= 0) continue;
        explicitByBill[a.orderId] = _r0((explicitByBill[a.orderId] ?? 0) + a.amount);
        allocatedOnBills = _r0(allocatedOnBills + a.amount);
      }
      final leftover = _r0(s.amount - allocatedOnBills);
      if (leftover > 0.01) {
        unallocSettlePool = _r0(unallocSettlePool + leftover);
      }
    }
  }

  // 1) Apply explicit settlements & unallocated settlements FIFO to positive bills.
  final settledMap = <String, double>{};
  for (final b in baseBills) {
    if (b.isReturn || b.earned <= 0) continue;
    final expAmt = explicitByBill[b.order.id] ?? 0;
    final capDirect = expAmt > b.earned ? b.earned : expAmt;
    var used = _r0(capDirect);
    final excessExp = _r0(expAmt - capDirect);
    if (excessExp > 0.01) unallocSettlePool = _r0(unallocSettlePool + excessExp);

    var rem = _r0(b.earned - used);
    if (rem > 0.01 && unallocSettlePool > 0.01) {
      final take = rem < unallocSettlePool ? rem : unallocSettlePool;
      used = _r0(used + take);
      unallocSettlePool = _r0(unallocSettlePool - take);
    }
    settledMap[b.order.id] = used;
  }

  // 2) Apply return credits FIFO against positive unsettled bills.
  var returnPool = _r0(baseBills.where((b) => b.earned < 0).fold<double>(0, (s, b) => s + b.earned.abs()));
  final returnAdjMap = <String, double>{};
  for (final b in baseBills) {
    if (b.isReturn || b.earned <= 0 || returnPool <= 0.01) continue;
    final rem = _r0(b.earned - (settledMap[b.order.id] ?? 0));
    if (rem <= 0.01) continue;
    final adj = rem < returnPool ? rem : returnPool;
    returnAdjMap[b.order.id] = _r0(adj);
    returnPool = _r0(returnPool - adj);
  }

  // 3) Automatically cut given advances FIFO from remaining compensation on current & future bills!
  var advancePool = totalAdvanceGiven;
  var totalAdvanceCut = 0.0;
  final advCutMap = <String, double>{};

  for (final b in baseBills) {
    if (b.isReturn || b.earned <= 0 || advancePool <= 0.01) continue;
    final used = (settledMap[b.order.id] ?? 0) + (returnAdjMap[b.order.id] ?? 0);
    final rem = _r0(b.earned - used);
    if (rem <= 0.01) continue;
    final cut = rem < advancePool ? rem : advancePool;
    advCutMap[b.order.id] = _r0(cut);
    advancePool = _r0(advancePool - cut);
    totalAdvanceCut = _r0(totalAdvanceCut + cut);
  }

  final finalBills = <DoctorBillIncentive>[];
  var sumNetPayable = 0.0;
  var sumPrevFyPayable = 0.0;
  var sumCurrFyEarned = 0.0;
  for (final b in baseBills) {
    final sAmt = settledMap[b.order.id] ?? 0;
    final rAmt = returnAdjMap[b.order.id] ?? 0;
    final aAmt = advCutMap[b.order.id] ?? 0;
    final netDue = b.isReturn ? 0.0 : _r0((b.earned - sAmt - rAmt - aAmt).clamp(0, double.infinity));
    final prevFy = activeFyStartDate != null && b.date.isBefore(activeFyStartDate);
    sumNetPayable = _r0(sumNetPayable + netDue);
    if (prevFy) sumPrevFyPayable = _r0(sumPrevFyPayable + netDue);
    if (!prevFy && !b.isReturn) sumCurrFyEarned = _r0(sumCurrFyEarned + b.earned);
    finalBills.add(DoctorBillIncentive(
      order: b.order,
      date: b.date,
      taxableSales: b.taxableSales,
      earned: b.earned,
      settledAmount: sAmt,
      advanceCut: aAmt,
      returnAdjusted: rAmt,
      netPayable: netDue,
      effectivePct: b.effectivePct,
      isPrevFy: prevFy,
      products: b.products,
    ));
  }

  final displayBills = finalBills.reversed.toList();
  final netPayableAfterExcess = _r0((sumNetPayable - returnPool).clamp(0, double.infinity));

  return DoctorIncentiveSummary(
    bills: displayBills,
    totalSales: totalSales,
    totalEarned: totalEarned,
    totalAdvanceGiven: totalAdvanceGiven,
    totalAdvanceCut: totalAdvanceCut,
    remainingAdvance: advancePool,
    totalSettled: totalSettled,
    unallocatedSettlement: unallocSettlePool,
    netPayable: netPayableAfterExcess,
    prevFyPayable: sumPrevFyPayable,
    currFyEarned: sumCurrFyEarned,
  );
}
