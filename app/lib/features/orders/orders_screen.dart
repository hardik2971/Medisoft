import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/business_widgets.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';
import '../parties/party_detail_screen.dart';
import '../samples/samples_screen.dart' show SampleVoucherTile, confirmAndDeleteSample, openSampleDetailScreen, openSampleFormScreen;

typedef _OrdQ = ({String? mrId, String from, String to});
final _ordersProvider = StreamProvider.autoDispose.family<List<SalesOrder>, _OrdQ>(
  (ref, q) => guardedAuthStream(
    ref,
    () => ref.watch(repoProvider).orders(mrId: q.mrId, from: DateTime.parse(q.from), to: DateTime.parse(q.to)),
    whenSignedOut: const [],
  ),
);

enum OrdersViewMode { orders, delivery }

/// Order / Delivery history — salesman-wise for admins, separated cleanly into Orders and Delivery tabs.
class OrdersScreen extends ConsumerStatefulWidget {
  const OrdersScreen({super.key, this.mode = OrdersViewMode.orders});
  final OrdersViewMode mode;
  @override
  ConsumerState<OrdersScreen> createState() => _OrdersScreenState();
}

class _OrdersScreenState extends ConsumerState<OrdersScreen> {
  late DateTime _from = widget.mode == OrdersViewMode.orders
      ? DateTime.now()
      : DateTime(DateTime.now().year, DateTime.now().month, 1);
  DateTime _to = DateTime.now();
  OrderStatus? _status;
  bool _samplesOnly = false;
  String? _mrId;
  String _q = '';
  final Set<String> _selectedIds = {};
  bool _bulkBusy = false;

  List<SalesOrder> _ordersForMode(List<SalesOrder> all, AppUser? me) {
    final targetMr = me?.canSeeAll == true ? _mrId : me?.id;
    if (widget.mode == OrdersViewMode.delivery) {
      return all
          .where((o) =>
              o.status.isSold &&
              o.status != OrderStatus.delivered &&
              o.deliveryMrId.isNotEmpty &&
              (targetMr == null || targetMr.isEmpty || o.deliveryMrId == targetMr))
          .toList();
    }
    return all
        .where((o) => targetMr != null && targetMr.isNotEmpty ? (o.mrId == targetMr || o.bookedById == targetMr) : true)
        .toList();
  }

  List<SalesOrder> _applyFilters(List<SalesOrder> list) => list
      .where((o) => (_status == null || o.status == _status) && (_q.isEmpty || '${o.partyName} ${o.orderNo} ${o.billNo}'.toLowerCase().contains(_q)))
      .toList();

  Future<void> _bulkUpdateStatus(List<SalesOrder> visible, OrderStatus targetStatus, {String? transport, String? lrNo, String? note}) async {
    final targets = visible
        .where((o) =>
            _selectedIds.contains(o.id) &&
            (targetStatus == OrderStatus.dispatched
                ? (o.status == OrderStatus.billed || o.status == OrderStatus.ready)
                : o.status == OrderStatus.dispatched))
        .toList();
    if (targets.isEmpty) return;
    setState(() => _bulkBusy = true);
    var ok = 0;
    String? errMsg;
    try {
      final repo = ref.read(repoProvider);
      for (var i = 0; i < targets.length; i += 5) {
        final chunk = targets.skip(i).take(5).toList();
        await Future.wait(chunk.map((o) async {
          try {
            await repo.setOrderStatus(o.id, targetStatus, transport: transport, lrNo: lrNo, note: note);
            ok++;
          } catch (e) {
            errMsg ??= friendlyError(e);
          }
        }));
      }
      if (!mounted) return;
      setState(() => _selectedIds.clear());
      final verb = targetStatus == OrderStatus.dispatched ? 'dispatched' : 'delivered';
      if (errMsg != null && ok == 0) {
        toast(context, errMsg!, error: true);
      } else if (errMsg != null) {
        toast(context, 'Marked $ok/${targets.length} $verb ($errMsg)', error: true);
      } else {
        toast(context, 'Marked $ok ${ok == 1 ? 'bill' : 'bills'} $verb ✓');
      }
    } finally {
      if (mounted) setState(() => _bulkBusy = false);
    }
  }

  Future<void> _bulkDispatch(List<SalesOrder> visible, int dispatchCount) async {
    final tr = TextEditingController();
    final lr = TextEditingController();
    final note = TextEditingController();
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => Padding(
        padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.viewInsetsOf(ctx).bottom + 20),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text('Dispatch $dispatchCount ${dispatchCount == 1 ? 'bill' : 'bills'}', style: Theme.of(ctx).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
          const SizedBox(height: 12),
          TextField(controller: tr, decoration: const InputDecoration(labelText: 'Transport / courier (optional)', prefixIcon: Icon(Icons.local_shipping_outlined))),
          const SizedBox(height: 10),
          TextField(controller: lr, decoration: const InputDecoration(labelText: 'LR / docket no. (optional)', prefixIcon: Icon(Icons.receipt_long_outlined))),
          const SizedBox(height: 10),
          TextField(controller: note, decoration: const InputDecoration(labelText: 'Note (optional)', prefixIcon: Icon(Icons.notes_rounded))),
          const SizedBox(height: 16),
          GradientButton(
            label: 'Confirm Dispatch ($dispatchCount)',
            icon: Icons.local_shipping_rounded,
            onPressed: () => Navigator.pop(ctx, true),
          ),
        ]),
      ),
    );
    final tVal = tr.text.trim(), lVal = lr.text.trim(), nVal = note.text.trim();
    tr.dispose();
    lr.dispose();
    note.dispose();
    if (ok == true) {
      await _bulkUpdateStatus(visible, OrderStatus.dispatched, transport: tVal, lrNo: lVal, note: nVal);
    }
  }

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final scope = ref.watch(scopeMrIdProvider);
    final drafts = ref.watch(orderDraftsProvider);
    final users = me?.canSeeAll == true ? (ref.watch(usersProvider).valueOrNull ?? const <AppUser>[]) : const <AppUser>[];
    final parties = ref.watch(partiesProvider).valueOrNull ?? const <Party>[];
    final partyById = {for (final p in parties) p.id: p};
    final orders = ref.watch(_ordersProvider((mrId: scope ?? _mrId, from: dayKey(_from), to: dayKey(_to))));
    final isDelivery = widget.mode == OrdersViewMode.delivery;
    final allLoaded = orders.valueOrNull ?? const <SalesOrder>[];
    final visibleList = _applyFilters(_ordersForMode(allLoaded, me));
    final canSeeAll = me?.canSeeAll == true;
    final isAdmin = me?.isAdmin == true;
    final allSamples = isDelivery ? const <SampleIssue>[] : (ref.watch(sampleIssuesProvider).valueOrNull ?? const <SampleIssue>[]);
    final fromStart = DateTime(_from.year, _from.month, _from.day);
    final toEnd = DateTime(_to.year, _to.month, _to.day, 23, 59, 59);
    final targetMr = canSeeAll ? _mrId : me?.id;
    final matchingSamples = allSamples.where((s) {
      if (targetMr != null && targetMr.isNotEmpty && s.mrId != targetMr) return false;
      if (s.date.isBefore(fromStart) || s.date.isAfter(toEnd)) return false;
      if (_q.isEmpty) return true;
      return s.voucherNo.toLowerCase().contains(_q) ||
          s.mrName.toLowerCase().contains(_q) ||
          s.doctorName.toLowerCase().contains(_q) ||
          s.note.toLowerCase().contains(_q) ||
          s.items.any((it) => it.productName.toLowerCase().contains(_q) || it.batchNo.toLowerCase().contains(_q));
    }).toList();
    final selectedOrders = visibleList.where((o) => _selectedIds.contains(o.id)).toList();
    final activeSelectedCount = selectedOrders.length;
    final dispatchableCount = selectedOrders.where((o) => o.status == OrderStatus.billed || o.status == OrderStatus.ready).length;
    final inTransitCount = selectedOrders.where((o) => o.status == OrderStatus.dispatched).length;

    return PremiumPage(
      title: isDelivery ? 'Delivery' : 'Orders',
      subtitle: '${fmtDateShort(_from)} → ${fmtDateShort(_to)}',
      showBack: false,
      fab: isDelivery
          ? null
          : FloatingActionButton.extended(onPressed: () => context.push('/order/new'), icon: const Icon(Icons.add_shopping_cart_rounded), label: const Text('Place order')),
      bottom: isDelivery && activeSelectedCount > 0
          ? SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 10),
                child: Row(children: [
                  OutlinedButton(
                    style: OutlinedButton.styleFrom(minimumSize: const Size(0, 46), backgroundColor: Colors.white, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12))),
                    onPressed: _bulkBusy ? null : () => setState(() => _selectedIds.clear()),
                    child: const Text('Clear'),
                  ),
                  if (dispatchableCount > 0 && inTransitCount == 0) ...[
                    const SizedBox(width: 8),
                    Expanded(
                      child: GradientButton(
                        label: 'Dispatch ($dispatchableCount)',
                        icon: Icons.local_shipping_rounded,
                        loading: _bulkBusy,
                        onPressed: () => _bulkDispatch(visibleList, dispatchableCount),
                      ),
                    ),
                  ] else if (inTransitCount > 0 && dispatchableCount == 0) ...[
                    const SizedBox(width: 8),
                    Expanded(
                      child: GradientButton(
                        label: 'Mark Delivered ($inTransitCount)',
                        icon: Icons.check_circle_rounded,
                        loading: _bulkBusy,
                        onPressed: () => _bulkUpdateStatus(visibleList, OrderStatus.delivered),
                      ),
                    ),
                  ] else if (dispatchableCount > 0 && inTransitCount > 0) ...[
                    const SizedBox(width: 8),
                    Expanded(
                      child: OutlinedButton.icon(
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(0, 46),
                          foregroundColor: AppColors.accent,
                          side: const BorderSide(color: AppColors.accent, width: 1.4),
                          backgroundColor: Colors.white,
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                        ),
                        onPressed: _bulkBusy ? null : () => _bulkDispatch(visibleList, dispatchableCount),
                        icon: const Icon(Icons.local_shipping_rounded, size: 18),
                        label: Text('Dispatch ($dispatchableCount)', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700)),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: GradientButton(
                        label: 'Delivered ($inTransitCount)',
                        icon: Icons.check_circle_rounded,
                        loading: _bulkBusy,
                        onPressed: () => _bulkUpdateStatus(visibleList, OrderStatus.delivered),
                      ),
                    ),
                  ],
                ]),
              ),
            )
          : null,
      slivers: [
        SliverToBoxAdapter(child: DateRangeBar(from: _from, to: _to, onChanged: (f, t) => setState(() { _from = f; _to = t; }))),
        SliverToBoxAdapter(child: SearchBox(hint: 'Search party or order no.', onChanged: (v) => setState(() => _q = v.toLowerCase()))),
        SliverToBoxAdapter(
          child: SizedBox(
            height: 44,
            child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 16), children: [
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: ChoiceChip(
                  label: const Text('All'),
                  selected: _status == null && !_samplesOnly,
                  onSelected: (_) => setState(() {
                    _status = null;
                    _samplesOnly = false;
                  }),
                ),
              ),
              if (!isDelivery)
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: ChoiceChip(
                    avatar: const Icon(Icons.science_outlined, size: 16, color: Color(0xFFB45309)),
                    label: Text(matchingSamples.isNotEmpty ? 'Sample (${matchingSamples.length})' : 'Sample'),
                    selected: _samplesOnly,
                    onSelected: (_) => setState(() {
                      _samplesOnly = true;
                      _status = null;
                    }),
                  ),
                ),
              for (final s in (isDelivery ? const [OrderStatus.billed, OrderStatus.ready, OrderStatus.dispatched] : OrderStatus.values))
                Padding(padding: const EdgeInsets.only(right: 8), child: ChoiceChip(
                    avatar: Icon(orderStatusIcon(s), size: 16, color: orderStatusColor(s)),
                    label: Text(isDelivery && s == OrderStatus.dispatched ? 'In transit' : s.label),
                    selected: !_samplesOnly && _status == s,
                    onSelected: (_) => setState(() {
                      _samplesOnly = false;
                      _status = s;
                    }),
                  )),
              if (users.isNotEmpty)
                ActionChip(
                  avatar: const Icon(Icons.badge_outlined, size: 16),
                  label: Text(users.where((u) => u.id == _mrId).firstOrNull?.name ?? 'All salesmen'),
                  onPressed: () async {
                    final u = await showPickerSheet<AppUser>(context, title: 'Salesman', items: [const AppUser(id: '', name: 'All salesmen', username: '', email: '', mobile: '', role: UserRole.mr, areaIds: [], companyList: [], active: true), ...users], label: (u) => u.name);
                    if (u != null) setState(() => _mrId = u.id.isEmpty ? null : u.id);
                  },
                ),
            ]),
          ),
        ),
        AsyncSliver(
          value: orders,
          onRetry: () => ref.invalidate(_ordersProvider((mrId: scope ?? _mrId, from: dayKey(_from), to: dayKey(_to)))),
          builder: (all) {
            final list = _applyFilters(_ordersForMode(all, me));
            final showSamplesInFeed = !isDelivery && (_samplesOnly || (_status == null && matchingSamples.isNotEmpty));

            if (!isDelivery && _samplesOnly) {
              if (matchingSamples.isEmpty) {
                return const SliverFillRemaining(
                  hasScrollBody: false,
                  child: EmptyState(icon: Icons.science_outlined, title: 'No sample orders in this range'),
                );
              }
              final totSampleQty = matchingSamples.fold<int>(0, (s, x) => s + x.totalQty);
              return SliverList.list(children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 4, 16, 10),
                  child: Row(children: [
                    Pill('${matchingSamples.length} sample${matchingSamples.length == 1 ? '' : 's'}', color: const Color(0xFFB45309)),
                    const SizedBox(width: 8),
                    Pill('$totSampleQty qty', color: AppColors.primaryDeep),
                  ]),
                ),
                for (final (i, s) in matchingSamples.indexed)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                    child: SampleVoucherTile(
                      sample: s,
                      canSeeAll: canSeeAll,
                      isAdmin: isAdmin,
                      canModify: isAdmin || (me != null && s.mrId == me.id),
                      onTap: () => openSampleDetailScreen(context, s),
                      onEdit: () => openSampleFormScreen(context, s),
                      onDelete: () => confirmAndDeleteSample(context, ref, s),
                    ).stagger(i),
                  ),
              ]);
            }

            if (list.isEmpty && !showSamplesInFeed) {
              return SliverFillRemaining(
                hasScrollBody: false,
                child: EmptyState(
                  icon: isDelivery ? Icons.local_shipping_outlined : Icons.receipt_long_outlined,
                  title: isDelivery ? 'No deliveries assigned' : 'No orders in this range',
                ),
              );
            }
            final hasOwnOrders = list.any((o) => !o.isDeliveryOnlyFor(me));
            final total = list
                .where((o) => o.status != OrderStatus.cancelled && (_status == OrderStatus.pending || o.status != OrderStatus.pending) && !o.isDeliveryOnlyFor(me))
                .fold<double>(0, (s, o) => s + o.total);
            final allSelected = isDelivery && list.isNotEmpty && list.every((o) => _selectedIds.contains(o.id));
            return SliverList.list(children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 4, 16, 10),
                child: Row(children: [
                  Pill('${list.length} ${isDelivery ? 'deliveries' : 'orders'}'),
                  if (!isDelivery && hasOwnOrders) ...[const SizedBox(width: 8), Pill(inr(total), color: AppColors.gold)],
                  if (!isDelivery && showSamplesInFeed) ...[
                    const SizedBox(width: 8),
                    Pill('${matchingSamples.length} sample${matchingSamples.length == 1 ? '' : 's'}', color: const Color(0xFFB45309)),
                  ],
                  if (isDelivery) ...[
                    const Spacer(),
                    FilterChip(
                      visualDensity: VisualDensity.compact,
                      selected: allSelected,
                      avatar: Icon(allSelected ? Icons.check_box_rounded : Icons.select_all_rounded, size: 16, color: AppColors.primaryDeep),
                      label: Text(allSelected ? 'Deselect all' : 'Select all (${list.length})', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                      onSelected: (on) => setState(() {
                        if (on) {
                          _selectedIds.addAll(list.map((o) => o.id));
                        } else {
                          _selectedIds.removeAll(list.map((o) => o.id));
                        }
                      }),
                    ),
                  ],
                ]),
              ),
              for (final (i, o) in list.indexed)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                  child: isDelivery
                      ? Row(
                          children: [
                            Checkbox(
                              value: _selectedIds.contains(o.id),
                              activeColor: AppColors.primaryDeep,
                              onChanged: (checked) => setState(() {
                                if (checked == true) {
                                  _selectedIds.add(o.id);
                                } else {
                                  _selectedIds.remove(o.id);
                                }
                              }),
                            ),
                            Expanded(
                              child: OrderTile(
                                order: o,
                                showParty: true,
                                salesmanName: partyById[o.partyId]?.mrName,
                                deliveryOnly: o.isDeliveryOnlyFor(me),
                                onTap: _selectedIds.isNotEmpty
                                    ? () => setState(() {
                                          if (_selectedIds.contains(o.id)) {
                                            _selectedIds.remove(o.id);
                                          } else {
                                            _selectedIds.add(o.id);
                                          }
                                        })
                                    : null,
                              ),
                            ),
                          ],
                        ).stagger(i)
                      : OrderTile(order: o, showParty: true, salesmanName: partyById[o.partyId]?.mrName, deliveryOnly: false).stagger(i),
                ),
              if (showSamplesInFeed) ...[
                SectionHeader('Sample orders (${matchingSamples.length})'),
                for (final (i, s) in matchingSamples.indexed)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                    child: SampleVoucherTile(
                      sample: s,
                      canSeeAll: canSeeAll,
                      isAdmin: isAdmin,
                      canModify: isAdmin || (me != null && s.mrId == me.id),
                      onTap: () => openSampleDetailScreen(context, s),
                      onEdit: () => openSampleFormScreen(context, s),
                      onDelete: () => confirmAndDeleteSample(context, ref, s),
                    ).stagger(list.length + i),
                  ),
              ],
            ]);
          },
        ),
        if (!isDelivery && drafts.isNotEmpty) ...[
          SliverToBoxAdapter(child: SectionHeader('Drafts (${drafts.length}) · Tap to resume')),
          SliverList.builder(
            itemCount: drafts.length,
            itemBuilder: (_, i) {
              final d = drafts[i];
              return Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                child: GlassCard(
                  padding: const EdgeInsets.all(14),
                  borderColor: AppColors.warning.withValues(alpha: 0.45),
                  onTap: () => context.push('/order/new', extra: d),
                  child: Row(children: [
                    const IconBubble(icon: Icons.edit_document, gradient: AppColors.goldGradient, size: 42),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(d.partyName, style: const TextStyle(fontWeight: FontWeight.w800)),
                        Text('${d.items.length} items · ${inr(d.estimatedTotal)} · ${fmtDateTime(d.updatedAt)}', style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
                      ]),
                    ),
                    IconButton(
                      tooltip: 'Delete draft',
                      icon: const Icon(Icons.delete_outline_rounded, color: AppColors.danger),
                      onPressed: () => ref.read(localOrderDraftsProvider.notifier).remove(d.id, partyId: d.partyId),
                    ),
                  ]),
                ),
              );
            },
          ),
        ],
      ],
    );
  }
}
