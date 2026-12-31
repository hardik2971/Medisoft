import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/business_widgets.dart';
import '../../core/widgets/widgets.dart';
import '../../data/models/models.dart';
import '../../data/providers.dart';

class ProductsScreen extends ConsumerStatefulWidget {
  const ProductsScreen({super.key});
  @override
  ConsumerState<ProductsScreen> createState() => _ProductsScreenState();
}

class _ProductsScreenState extends ConsumerState<ProductsScreen> {
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final products = ref.watch(productsProvider);
    final me = ref.watch(currentUserProvider).valueOrNull;
    final sc = ref.watch(saleControlsProvider).valueOrNull;
    final isAdmin = me?.isAdmin == true;
    return PremiumPage(
      title: 'Products',
      subtitle: 'Product MRP & contents',
      fab: isAdmin ? FloatingActionButton.extended(onPressed: () => context.push('/product/edit'), icon: const Icon(Icons.add_rounded), label: const Text('Product')) : null,
      slivers: [
        SliverToBoxAdapter(child: SearchBox(hint: 'Search product or contents', onChanged: (v) => setState(() => _q = v.toLowerCase()))),
        AsyncSliver(
          value: products,
          builder: (all) {
            final visible = isAdmin
                ? all.where((p) => p.active).toList()
                : all.where((p) => sc?.isProductAllowed(p, me?.id) ?? (p.active && !p.saleBlocked)).toList();
            final list = visible.where((p) => _q.isEmpty || '${p.name} ${p.drugName}'.toLowerCase().contains(_q)).toList();
            if (list.isEmpty) return const SliverFillRemaining(hasScrollBody: false, child: EmptyState(icon: Icons.inventory_2_outlined, title: 'No products'));
            return SliverList.builder(
              itemCount: list.length,
              itemBuilder: (_, i) {
                final p = list[i];
                final mrpText = p.mrp == p.mrp.roundToDouble() ? p.mrp.toInt().toString() : p.mrp.toStringAsFixed(2);
                return Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                  child: GlassCard(
                    padding: const EdgeInsets.all(14),
                    onTap: () => showProductSheet(context, p, isAdmin: isAdmin),
                    child: Row(children: [
                      const IconBubble(icon: Icons.medication_rounded, gradient: AppColors.violetGradient, size: 42),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(p.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                          const SizedBox(height: 3),
                          Text(
                            p.drugName.trim().isNotEmpty ? 'Contains: ${p.drugName.trim()}' : 'Contains: —',
                            style: const TextStyle(color: AppColors.textMuted, fontSize: 12),
                          ),
                        ]),
                      ),
                      const SizedBox(width: 8),
                      if (p.images.isNotEmpty) ...[
                        OutlinedButton.icon(
                          style: OutlinedButton.styleFrom(
                            visualDensity: VisualDensity.compact,
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                            minimumSize: const Size(0, 30),
                            foregroundColor: AppColors.accent,
                            side: BorderSide(color: AppColors.accent.withValues(alpha: 0.4)),
                          ),
                          onPressed: () => openProductGallery(context, p),
                          icon: const Icon(Icons.photo_library_outlined, size: 14),
                          label: const Text('View Image', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700)),
                        ),
                        const SizedBox(width: 6),
                      ],
                      Pill('MRP ₹$mrpText', color: AppColors.primaryDeep),
                    ]),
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

/// Product detail sheet: Product Name, MRP, and Contains (Composition).
Future<void> showProductSheet(BuildContext context, Product p, {required bool isAdmin}) => showModalBottomSheet(
      context: context,
      builder: (_) => _ProductSheet(product: p, isAdmin: isAdmin),
    );

class _ProductSheet extends StatelessWidget {
  const _ProductSheet({required this.product, required this.isAdmin});
  final Product product;
  final bool isAdmin;

  static String _n(double v) => v == v.roundToDouble() ? v.toInt().toString() : v.toStringAsFixed(2);

  @override
  Widget build(BuildContext context) {
    final p = product;
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            const IconBubble(icon: Icons.medication_rounded, gradient: AppColors.violetGradient, size: 46),
            const SizedBox(width: 14),
            Expanded(
              child: Text(p.name, style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
            ),
            if (isAdmin)
              IconButton.filledTonal(
                tooltip: 'Edit',
                icon: const Icon(Icons.edit_rounded),
                onPressed: () {
                  Navigator.pop(context);
                  context.push('/product/edit', extra: p);
                },
              ),
          ]),
          const SizedBox(height: 14),
          GlassCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text('Product MRP', style: TextStyle(color: AppColors.textMuted, fontWeight: FontWeight.w700, fontSize: 13)),
                  Text('₹${_n(p.mrp)}', style: const TextStyle(color: AppColors.primaryDeep, fontWeight: FontWeight.w800, fontSize: 18)),
                ],
              ),
              const Divider(height: 20),
              const Text('Product Contains', style: TextStyle(color: AppColors.textMuted, fontWeight: FontWeight.w700, fontSize: 12)),
              const SizedBox(height: 4),
              Text(
                p.drugName.trim().isNotEmpty ? p.drugName.trim() : '—',
                style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5),
              ),
            ]),
          ),
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            child: FilledButton.icon(
              style: FilledButton.styleFrom(
                backgroundColor: p.images.isNotEmpty ? AppColors.primaryDeep : AppColors.surfaceHigh,
                foregroundColor: p.images.isNotEmpty ? Colors.white : AppColors.textMuted,
              ),
              onPressed: p.images.isNotEmpty
                  ? () {
                      Navigator.pop(context);
                      openProductGallery(context, p);
                    }
                  : null,
              icon: const Icon(Icons.photo_library_outlined, size: 18),
              label: Text(
                p.images.isNotEmpty ? 'View Image (${p.images.length})' : 'View Image (No photos uploaded)',
                style: const TextStyle(fontWeight: FontWeight.w700),
              ),
            ),
          ),
        ]),
      ),
    );
  }
}

void openProductGallery(BuildContext context, Product p) {
  if (p.images.isEmpty) return;
  Navigator.of(context).push(
    MaterialPageRoute<void>(
      fullscreenDialog: true,
      builder: (_) => _ProductGalleryScreen(product: p),
    ),
  );
}

class _ProductGalleryScreen extends StatefulWidget {
  const _ProductGalleryScreen({required this.product});
  final Product product;
  @override
  State<_ProductGalleryScreen> createState() => _ProductGalleryScreenState();
}

class _ProductGalleryScreenState extends State<_ProductGalleryScreen> {
  final _ctrl = PageController();
  int _idx = 0;

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  Widget _buildImage(String src) {
    if (src.startsWith('data:image')) {
      final comma = src.indexOf(',');
      if (comma > 0) {
        try {
          final Uint8List bytes = base64Decode(src.substring(comma + 1));
          return Image.memory(bytes, fit: BoxFit.contain);
        } catch (_) {}
      }
    }
    return Image.network(
      src,
      fit: BoxFit.contain,
      errorBuilder: (_, _, _) => const Icon(Icons.broken_image_outlined, color: Colors.white54, size: 64),
    );
  }

  @override
  Widget build(BuildContext context) {
    final imgs = widget.product.images;
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        title: Text('${widget.product.name} (${_idx + 1}/${imgs.length})', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
      ),
      body: PageView.builder(
        controller: _ctrl,
        itemCount: imgs.length,
        onPageChanged: (i) => setState(() => _idx = i),
        itemBuilder: (_, i) => InteractiveViewer(
          minScale: 0.8,
          maxScale: 4.0,
          child: Center(child: _buildImage(imgs[i])),
        ),
      ),
    );
  }
}

class BatchTile extends StatelessWidget {
  const BatchTile({super.key, required this.batch, this.showProduct = false});
  final Batch batch;
  final bool showProduct;
  @override
  Widget build(BuildContext context) {
    final b = batch;
    final level = b.expiryLevel;
    return GlassCard(
      padding: const EdgeInsets.all(12),
      borderColor: level == 2 ? AppColors.danger.withValues(alpha: 0.4) : (level == 1 ? AppColors.warning.withValues(alpha: 0.4) : null),
      child: Row(children: [
        Container(
          width: 46,
          height: 46,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            color: (level == 2 ? AppColors.danger : (level == 1 ? AppColors.warning : AppColors.primary)).withValues(alpha: 0.12),
          ),
          child: Text(b.expiryText, textAlign: TextAlign.center, style: TextStyle(fontWeight: FontWeight.w800, fontSize: 10.5, color: level == 2 ? AppColors.danger : (level == 1 ? AppColors.warning : AppColors.primaryDeep))),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(showProduct ? b.productName : 'Batch ${b.batchNo}', style: const TextStyle(fontWeight: FontWeight.w700)),
            Text(
              [if (showProduct) 'Batch ${b.batchNo}', 'Exp ${b.expiryText}', if (b.mrp > 0) 'MRP ₹${b.mrp}', if (b.ptr > 0) 'PTR ₹${b.ptr}', if (b.supplierName.isNotEmpty) b.supplierName].join(' · '),
              style: const TextStyle(color: AppColors.textMuted, fontSize: 12),
            ),
            const SizedBox(height: 6),
            ExpiryBadge(b),
          ]),
        ),
        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(10),
              color: (b.stock > 0 ? AppColors.primary : AppColors.danger).withValues(alpha: 0.14),
            ),
            child: Text(
              b.stock > 0 ? '${b.stock}' : '0 (Out)',
              style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: b.stock > 0 ? AppColors.primaryDeep : AppColors.danger),
            ),
          ),
          const SizedBox(height: 2),
          const Text('stock', style: TextStyle(color: AppColors.textMuted, fontSize: 11)),
          if (showProduct && b.value > 0) Text(inrCompact(b.value), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12)),
        ]),
      ]),
    );
  }
}

class ProductFormScreen extends ConsumerStatefulWidget {
  const ProductFormScreen({super.key, this.product});
  final Product? product;
  @override
  ConsumerState<ProductFormScreen> createState() => _ProductFormScreenState();
}

class _ProductFormScreenState extends ConsumerState<ProductFormScreen> {
  static const _gstSlabs = <double>[0, 5, 12, 18, 28];

  final _form = GlobalKey<FormState>();
  late final Product? _p = widget.product;
  late final _name = TextEditingController(text: _p?.name);
  late final _company = TextEditingController(text: _p?.company);
  late final _packing = TextEditingController(text: _p?.packing);
  late final _mrp = TextEditingController(text: _n(_p?.mrp));
  late final _retailPct = TextEditingController(text: _n(_p?.retailMarginPct ?? 23.81));
  late final _ptr = TextEditingController(text: _n(_p?.ptr));
  late final _wholesalePct = TextEditingController(text: _n(_p?.wholesaleMarginPct ?? 10));
  late final _pts = TextEditingController(text: _n(_p?.pts));
  late final _net = TextEditingController(text: _n(_p?.netRate));
  late final _purchase = TextEditingController(text: _n(_p?.purchaseRate));
  late final _disc = TextEditingController(text: _n(_p?.discountPct));
  late final _landing = TextEditingController(text: _n(_p?.landingCost));
  late double _gst = _slab(_p?.gstPct ?? 12);
  late double _purchaseGst = _slab(_p?.purchaseGstPct ?? _p?.gstPct ?? 12);
  late String _cat = _p?.category ?? 'Allopathic';
  bool _busy = false;

  static String _n(num? v) => v == null || v == 0 ? '' : (v == v.roundToDouble() ? '${v.toInt()}' : '${double.parse(v.toStringAsFixed(2))}');
  static double _slab(double v) => _gstSlabs.contains(v) ? v : 12;
  static double _v(TextEditingController c) => double.tryParse(c.text.trim()) ?? 0;
  static double _r2(double v) => (v * 100).roundToDouble() / 100;
  static void _put(TextEditingController c, double v) => c.text = v <= 0 ? '' : _n(_r2(v));

  // PTR = MRP × (1 − retail%) ; PTS = PTR × (1 − wholesale%)
  void _calcPtr() {
    if (_v(_mrp) > 0) _put(_ptr, _v(_mrp) * (1 - _v(_retailPct) / 100));
    _calcPts();
  }

  void _calcPts() {
    if (_v(_ptr) > 0) _put(_pts, _v(_ptr) * (1 - _v(_wholesalePct) / 100));
    setState(() {});
  }

  // Landing = purchase × (1 − disc%) × (1 + purchase GST%)
  void _calcLanding() {
    if (_v(_purchase) > 0) _put(_landing, _v(_purchase) * (1 - _v(_disc) / 100) * (1 + _purchaseGst / 100));
    setState(() {});
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    try {
      await ref.read(repoProvider).saveProduct(Product(
            id: _p?.id ?? '',
            name: _name.text.trim().toUpperCase(),
            company: _company.text.trim(),
            packing: _packing.text.trim(),
            category: _cat,
            mrp: _v(_mrp),
            retailMarginPct: _v(_retailPct),
            ptr: _v(_ptr),
            wholesaleMarginPct: _v(_wholesalePct),
            pts: _v(_pts),
            netRate: _v(_net),
            purchaseRate: _v(_purchase),
            discountPct: _v(_disc),
            landingCost: _v(_landing),
            gstPct: _gst,
            purchaseGstPct: _purchaseGst,
            saleBlocked: _p?.saleBlocked ?? false,
            blockedMrIds: _p?.blockedMrIds ?? const [],
            stock: 0, // only written for new products
          ));
      if (!mounted) return;
      toast(context, 'Product saved — rates are live in all apps');
      context.pop();
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final cats = ref.watch(categoriesProvider).valueOrNull ?? const ['Allopathic'];
    const dec = TextInputType.numberWithOptions(decimal: true);
    final margin = _v(_net) > 0 && _v(_landing) > 0 ? _v(_net) - _v(_landing) : null;
    return PremiumPage(
      title: _p == null ? 'New product' : 'Edit product',
      bottom: SafeArea(minimum: const EdgeInsets.fromLTRB(16, 0, 16, 12), child: GradientButton(label: 'Save product', icon: Icons.check_rounded, loading: _busy, onPressed: _save)),
      slivers: [
        SliverPadding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          sliver: SliverToBoxAdapter(
            child: Form(
              key: _form,
              child: Column(children: [
                _card('Product', [
                  AppField(label: 'Product name *', controller: _name, icon: Icons.medication_outlined, validator: V.required, caps: TextCapitalization.characters),
                  AppField(label: 'Manufacturer / company', controller: _company, icon: Icons.factory_outlined),
                  Row(children: [
                    Expanded(child: AppField(label: 'Packing', controller: _packing, caps: TextCapitalization.characters)),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Padding(
                        padding: const EdgeInsets.only(bottom: 14),
                        child: DropdownButtonFormField<String>(
                          initialValue: cats.contains(_cat) ? _cat : null,
                          decoration: const InputDecoration(labelText: 'Category'),
                          items: [for (final c in cats) DropdownMenuItem(value: c, child: Text(c))],
                          onChanged: (v) => setState(() => _cat = v ?? _cat),
                        ),
                      ),
                    ),
                  ]),
                ]),
                _card('Sale rates', [
                  AppField(label: 'MRP', controller: _mrp, icon: Icons.currency_rupee_rounded, keyboard: dec, validator: V.number, onChanged: (_) => _calcPtr()),
                  Row(children: [
                    Expanded(child: AppField(label: 'Retail margin %', controller: _retailPct, keyboard: dec, validator: V.number, onChanged: (_) => _calcPtr())),
                    const SizedBox(width: 12),
                    Expanded(child: AppField(label: 'PTR', controller: _ptr, keyboard: dec, validator: V.number, onChanged: (_) => _calcPts(), suffix: const _AutoTag())),
                  ]),
                  Row(children: [
                    Expanded(child: AppField(label: 'Wholesale margin %', controller: _wholesalePct, keyboard: dec, validator: V.number, onChanged: (_) => _calcPts())),
                    const SizedBox(width: 12),
                    Expanded(child: AppField(label: 'PTS', controller: _pts, keyboard: dec, validator: V.number, suffix: const _AutoTag())),
                  ]),
                  Row(children: [
                    Expanded(child: AppField(label: 'Net rate', controller: _net, keyboard: dec, validator: V.number, onChanged: (_) => setState(() {}))),
                    const SizedBox(width: 12),
                    Expanded(child: _gstDropdown('Sale GST %', _gst, (v) => setState(() => _gst = v))),
                  ]),
                ]),
                _card('Purchase', [
                  Row(children: [
                    Expanded(child: AppField(label: 'Purchase rate', controller: _purchase, keyboard: dec, validator: V.number, onChanged: (_) => _calcLanding())),
                    const SizedBox(width: 12),
                    Expanded(child: AppField(label: 'Discount %', controller: _disc, keyboard: dec, validator: V.number, onChanged: (_) => _calcLanding())),
                  ]),
                  Row(children: [
                    Expanded(
                      child: _gstDropdown('Purchase GST %', _purchaseGst, (v) {
                        _purchaseGst = v;
                        _calcLanding();
                      }),
                    ),
                    const SizedBox(width: 12),
                    Expanded(child: AppField(label: 'Landing cost', controller: _landing, keyboard: dec, validator: V.number, onChanged: (_) => setState(() {}), suffix: const _AutoTag())),
                  ]),
                  if (margin != null)
                    Row(children: [
                      Icon(margin >= 0 ? Icons.trending_up_rounded : Icons.trending_down_rounded, size: 16, color: margin >= 0 ? AppColors.primary : AppColors.danger),
                      const SizedBox(width: 6),
                      Text('Net margin ₹${margin.toStringAsFixed(2)} per unit', style: TextStyle(color: margin >= 0 ? AppColors.primaryDeep : AppColors.danger, fontWeight: FontWeight.w600)),
                    ]).animate().fadeIn(),
                ]),
                _card('Stock', [
                  Row(children: [
                    const IconBubble(icon: Icons.inventory_2_rounded, gradient: AppColors.goldGradient, size: 40),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(_p == null ? 'Starts at 0' : '${_p.stock} in stock · ${_p.batchCount} batch${_p.batchCount == 1 ? '' : 'es'}', style: const TextStyle(fontWeight: FontWeight.w800)),
                        const Text('Stock is added batch-wise by purchase bills in the admin panel.', style: TextStyle(color: AppColors.textMuted, fontSize: 12)),
                      ]),
                    ),
                  ]),
                ]),
              ].asMap().entries.map((e) => e.value.stagger(e.key)).toList()),
            ),
          ),
        ),
      ],
    );
  }

  Widget _gstDropdown(String label, double value, ValueChanged<double> onChanged) => Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: DropdownButtonFormField<double>(
          initialValue: value,
          decoration: InputDecoration(labelText: label),
          items: [for (final g in _gstSlabs) DropdownMenuItem(value: g, child: Text('${g.toInt()}%'))],
          onChanged: (v) => onChanged(v ?? value),
        ),
      );

  Widget _card(String title, List<Widget> children) => Padding(
        padding: const EdgeInsets.only(bottom: 14),
        child: GlassCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title.toUpperCase(), style: const TextStyle(color: AppColors.primary, fontWeight: FontWeight.w800, fontSize: 12, letterSpacing: 1.2)),
            const SizedBox(height: 14),
            ...children,
          ]),
        ),
      );
}

class _AutoTag extends StatelessWidget {
  const _AutoTag();
  @override
  Widget build(BuildContext context) => const Tooltip(message: 'Auto-calculated — you can still edit it', child: Icon(Icons.auto_awesome_rounded, size: 16, color: AppColors.violet));
}
