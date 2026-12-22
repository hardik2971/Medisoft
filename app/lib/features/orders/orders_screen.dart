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

typedef _OrdQ = ({String? mrId, String from, String to});
final _ordersProvider = StreamProvider.autoDispose.family<List<SalesOrder>, _OrdQ>(
  (ref, q) => ref.watch(repoProvider).orders(mrId: q.mrId, from: DateTime.parse(q.from), to: DateTime.parse(q.to)),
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
  DateTime _from = DateTime(DateTime.now().year, DateTime.now().month, 1);
  DateTime _to = DateTime.now();
  OrderStatus? _status;
  String? _mrId;
  String _q = '';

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
        .where((o) => targetMr != null && targetMr.isNotEmpty ? o.mrId == targetMr : true)
        .toList();
  }

  List<SalesOrder> _applyFilters(List<SalesOrder> list) => list
      .where((o) => (_status == null || o.status == _status) && (_q.isEmpty || '${o.partyName} ${o.orderNo} ${o.billNo}'.toLowerCase().contains(_q)))
      .toList();

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final scope = ref.watch(scopeMrIdProvider);
    final drafts = ref.watch(orderDraftsProvider);
    final users = me?.canSeeAll == true ? (ref.watch(usersProvider).valueOrNull ?? const <AppUser>[]) : const <AppUser>[];
    final orders = ref.watch(_ordersProvider((mrId: scope ?? _mrId, from: dayKey(_from), to: dayKey(_to))));
    final isDelivery = widget.mode == OrdersViewMode.delivery;

    return PremiumPage(
      title: isDelivery ? 'Delivery' : 'Orders',
      subtitle: '${fmtDateShort(_from)} → ${fmtDateShort(_to)}',
      showBack: false,
      fab: isDelivery
          ? null
          : FloatingActionButton.extended(onPressed: () => context.push('/order/new'), icon: const Icon(Icons.add_shopping_cart_rounded), label: const Text('Place order')),
      slivers: [
        SliverToBoxAdapter(child: DateRangeBar(from: _from, to: _to, onChanged: (f, t) => setState(() { _from = f; _to = t; }))),
        SliverToBoxAdapter(child: SearchBox(hint: 'Search party or order no.', onChanged: (v) => setState(() => _q = v.toLowerCase()))),
        SliverToBoxAdapter(
          child: SizedBox(
            height: 44,
            child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 16), children: [
              Padding(padding: const EdgeInsets.only(right: 8), child: ChoiceChip(label: const Text('All'), selected: _status == null, onSelected: (_) => setState(() => _status = null))),
              for (final s in (isDelivery ? const [OrderStatus.billed, OrderStatus.ready, OrderStatus.dispatched] : OrderStatus.values))
                Padding(padding: const EdgeInsets.only(right: 8), child: ChoiceChip(
                    avatar: Icon(orderStatusIcon(s), size: 16, color: orderStatusColor(s)),
                    label: Text(s.label),
                    selected: _status == s,
                    onSelected: (_) => setState(() => _status = s),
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
          builder: (all) {
            final list = _applyFilters(_ordersForMode(all, me));
            if (list.isEmpty) {
              return SliverFillRemaining(
                hasScrollBody: false,
                child: EmptyState(
                  icon: isDelivery ? Icons.local_shipping_outlined : Icons.receipt_long_outlined,
                  title: isDelivery ? 'No deliveries assigned' : 'No orders in this range',
                ),
              );
            }
            final hasOwnOrders = list.any((o) => !o.isDeliveryOnlyFor(me));
            final total = list.where((o) => o.status != OrderStatus.cancelled && !o.isDeliveryOnlyFor(me)).fold<double>(0, (s, o) => s + o.total);
            return SliverList.list(children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 4, 20, 10),
                child: Row(children: [
                  Pill('${list.length} ${isDelivery ? 'deliveries' : 'orders'}'),
                  if (!isDelivery && hasOwnOrders) ...[const SizedBox(width: 8), Pill(inr(total), color: AppColors.gold)],
                ]),
              ),
              for (final (i, o) in list.indexed)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                  child: OrderTile(order: o, showParty: true, deliveryOnly: isDelivery ? o.isDeliveryOnlyFor(me) : false).stagger(i),
                ),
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
