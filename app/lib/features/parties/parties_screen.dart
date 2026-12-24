import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/business_widgets.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

class PartiesScreen extends ConsumerStatefulWidget {
  const PartiesScreen({super.key});
  @override
  ConsumerState<PartiesScreen> createState() => _PartiesScreenState();
}

class _PartiesScreenState extends ConsumerState<PartiesScreen> {
  String _q = '';
  bool _dueOnly = false;
  bool _pendingOnly = false;

  @override
  Widget build(BuildContext context) {
    final me = ref.watch(currentUserProvider).valueOrNull;
    final parties = ref.watch(partiesProvider);
    final sc = ref.watch(saleControlsProvider).valueOrNull;
    final scope = ref.watch(scopeMrIdProvider);
    bool allowedParty(Party p) => sc?.isPartyAllowed(p, me, forOrder: false) ?? (scope == null || p.mrId.isEmpty || p.mrId == scope);
    bool canSeeOs(Party p) => sc?.canSeePartyOutstanding(p, me) ?? (scope == null || p.mrId.isEmpty || p.mrId == scope);
    final pendingCount = (parties.valueOrNull ?? const []).where((p) => p.isPending && allowedParty(p)).length;
    return PremiumPage(
      title: 'Parties',
      subtitle: 'Billing parties & chemists',
      showBack: false,
      actions: [IconButton(tooltip: 'Outstanding', icon: const Icon(Icons.account_balance_wallet_rounded), onPressed: () => context.push('/outstanding'))],
      fab: FloatingActionButton.extended(onPressed: () => context.push('/party/new'), icon: const Icon(Icons.add_business_rounded), label: const Text('New party')),
      slivers: [
        SliverToBoxAdapter(child: SearchBox(hint: 'Search party, area, GST', onChanged: (v) => setState(() => _q = v.toLowerCase()))),
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
            child: Wrap(spacing: 8, runSpacing: 6, children: [
              FilterChip(label: const Text('With outstanding'), selected: _dueOnly, onSelected: (v) => setState(() => _dueOnly = v)),
              FilterChip(
                avatar: const Icon(Icons.hourglass_top_rounded, size: 16, color: AppColors.warning),
                label: Text('Pending approval${pendingCount > 0 ? ' · $pendingCount' : ''}'),
                selected: _pendingOnly,
                onSelected: (v) => setState(() => _pendingOnly = v),
              ),
            ]),
          ),
        ),
        AsyncSliver(
          value: parties,
          builder: (all) {
            final list = all.where((p) {
              if (!allowedParty(p)) return false;
              if (_dueOnly && (!canSeeOs(p) || p.outstanding <= 0)) return false;
              if (_pendingOnly && !p.isPending) return false;
              return _q.isEmpty || '${p.name} ${p.relatedDoctorName} ${p.areaName} ${p.gstNo} ${p.mobile}'.toLowerCase().contains(_q);
            }).toList();
            if (list.isEmpty) {
              return SliverFillRemaining(
                hasScrollBody: false,
                child: EmptyState(
                  icon: Icons.storefront_outlined,
                  title: 'No parties found',
                  action: GradientButton(label: 'Add party', expanded: false, icon: Icons.add_rounded, onPressed: () => context.push('/party/new')),
                ),
              );
            }
            return SliverList.builder(
              itemCount: list.length,
              itemBuilder: (_, i) {
                final p = list[i];
                final stale = p.lastOrderAt == null || DateTime.now().difference(p.lastOrderAt!).inDays > 30;
                final showOs = canSeeOs(p);
                final subParts = [p.areaName, p.partyType, if (p.relatedDoctorName.isNotEmpty) p.relatedDoctorName].where((e) => e.isNotEmpty).join(' · ');
                return Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 7),
                  child: GlassCard(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                    onTap: () => context.push('/party/${p.id}'),
                    child: LayoutBuilder(
                      builder: (context, constraints) {
                        final wide = constraints.maxWidth >= 500;
                        Widget miniTag(String text, Color color) => Container(
                              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                              decoration: BoxDecoration(
                                color: color.withValues(alpha: 0.10),
                                borderRadius: BorderRadius.circular(6),
                                border: Border.all(color: color.withValues(alpha: 0.25)),
                              ),
                              child: Text(text, style: TextStyle(color: color, fontSize: 10, fontWeight: FontWeight.w700)),
                            );
                        final ratePill = miniTag(p.rateType.short, AppColors.accent);
                        final stalePill = stale ? miniTag('Not billed 30d', AppColors.warning) : null;
                        final addOrderBtn = InkWell(
                          onTap: p.canOrder ? () => context.push('/order/new?partyId=${p.id}') : null,
                          borderRadius: BorderRadius.circular(10),
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                            decoration: BoxDecoration(
                              color: p.canOrder ? AppColors.primarySoft : AppColors.surfaceHigh,
                              borderRadius: BorderRadius.circular(10),
                              border: Border.all(color: p.canOrder ? AppColors.primary.withValues(alpha: 0.45) : AppColors.line),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Icon(Icons.add_shopping_cart_rounded, size: 14, color: p.canOrder ? AppColors.primaryDeep : AppColors.textMuted),
                                const SizedBox(width: 4),
                                Text(
                                  'Add order',
                                  style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, color: p.canOrder ? AppColors.primaryDeep : AppColors.textMuted),
                                ),
                              ],
                            ),
                          ),
                        );

                        return Row(
                          crossAxisAlignment: CrossAxisAlignment.center,
                          children: [
                            Avatar(name: p.name, size: 36, gradient: AppColors.primaryGradient, heroTag: 'party-${p.id}'),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(p.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                                  if (subParts.isNotEmpty || p.scheme.isNotEmpty || !p.canOrder)
                                    Padding(
                                      padding: const EdgeInsets.only(top: 1),
                                      child: Wrap(
                                        spacing: 6,
                                        runSpacing: 3,
                                        crossAxisAlignment: WrapCrossAlignment.center,
                                        children: [
                                          if (subParts.isNotEmpty)
                                            Text(subParts, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5)),
                                          if (p.scheme.isNotEmpty) Pill('Scheme ${p.scheme}', color: AppColors.violet, icon: Icons.card_giftcard_rounded),
                                          ApprovalBadge(p),
                                        ],
                                      ),
                                    ),
                                ],
                              ),
                            ),
                            const SizedBox(width: 8),
                            if (wide)
                              Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  if (stalePill != null) ...[
                                    stalePill,
                                    const SizedBox(width: 6),
                                  ],
                                  ratePill,
                                  if (showOs) ...[
                                    const SizedBox(width: 8),
                                    Text(inrCompact(p.outstanding), style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13, color: p.outstanding > 0 ? AppColors.danger : AppColors.primaryDeep)),
                                  ],
                                  const SizedBox(width: 8),
                                  addOrderBtn,
                                ],
                              )
                            else
                              Column(
                                crossAxisAlignment: CrossAxisAlignment.end,
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Wrap(
                                    spacing: 5,
                                    runSpacing: 3,
                                    crossAxisAlignment: WrapCrossAlignment.center,
                                    alignment: WrapAlignment.end,
                                    children: [
                                      ?stalePill,
                                      ratePill,
                                      if (showOs)
                                        Text(inrCompact(p.outstanding), style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5, color: p.outstanding > 0 ? AppColors.danger : AppColors.primaryDeep)),
                                    ],
                                  ),
                                  const SizedBox(height: 5),
                                  addOrderBtn,
                                ],
                              ),
                          ],
                        );
                      },
                    ),
                  ).stagger(i),
                );
              },
            );
          },
        ),
      ],
    );
  }
}
