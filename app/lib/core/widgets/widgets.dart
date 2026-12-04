import 'dart:math' as math;
import 'dart:ui';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shimmer/shimmer.dart';

import '../theme/app_theme.dart';
import '../utils/formatters.dart';

// ============================================================ Background
/// Deep gradient with slowly drifting, blurred colour orbs — the signature premium backdrop.
class AuroraBackground extends StatefulWidget {
  const AuroraBackground({super.key, required this.child});
  final Widget child;
  @override
  State<AuroraBackground> createState() => _AuroraBackgroundState();
}

class _AuroraBackgroundState extends State<AuroraBackground> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(seconds: 18))..repeat();

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final size = MediaQuery.sizeOf(context);
    return DecoratedBox(
      decoration: const BoxDecoration(gradient: AppColors.bgGradient),
      child: Stack(
        children: [
          AnimatedBuilder(
            animation: _c,
            builder: (_, _) {
              final t = _c.value * 2 * math.pi;
              return Stack(
                children: [
                  _orb(Offset(size.width * (0.15 + 0.1 * math.sin(t)), size.height * (0.08 + 0.05 * math.cos(t))), 260, AppColors.primary.withValues(alpha: 0.22)),
                  _orb(Offset(size.width * (0.85 + 0.08 * math.cos(t)), size.height * (0.3 + 0.06 * math.sin(t))), 300, AppColors.violet.withValues(alpha: 0.20)),
                  _orb(Offset(size.width * (0.4 + 0.1 * math.sin(t + 2)), size.height * (0.9 + 0.04 * math.cos(t))), 280, AppColors.accent.withValues(alpha: 0.14)),
                ],
              );
            },
          ),
          Positioned.fill(
            child: BackdropFilter(filter: ImageFilter.blur(sigmaX: 60, sigmaY: 60), child: const SizedBox()),
          ),
          widget.child,
        ],
      ),
    );
  }

  Widget _orb(Offset c, double r, Color color) => Positioned(
    left: c.dx - r / 2,
    top: c.dy - r / 2,
    child: Container(
      width: r,
      height: r,
      decoration: BoxDecoration(shape: BoxShape.circle, color: color),
    ),
  );
}

/// Standard page: aurora backdrop + collapsing large title + optional actions/FAB.
class PremiumPage extends StatelessWidget {
  const PremiumPage({super.key, required this.title, this.subtitle, required this.slivers, this.actions, this.fab, this.showBack = true, this.bottom});
  final String title;
  final String? subtitle;
  final List<Widget> slivers;
  final List<Widget>? actions;
  final Widget? fab;
  final bool showBack;
  final Widget? bottom;

  @override
  Widget build(BuildContext context) {
    final canPop = Navigator.of(context).canPop();
    return Scaffold(
      backgroundColor: Colors.transparent,
      extendBody: true,
      floatingActionButton: fab,
      bottomNavigationBar: bottom,
      body: AuroraBackground(
        child: CustomScrollView(
          physics: const BouncingScrollPhysics(parent: AlwaysScrollableScrollPhysics()),
          slivers: [
            // Pinned frosted-glass header: title + subtitle always visible (no blank collapsing area).
            SliverAppBar(
              pinned: true,
              toolbarHeight: subtitle == null ? 64 : 72,
              backgroundColor: Colors.transparent,
              surfaceTintColor: Colors.transparent,
              automaticallyImplyLeading: false,
              titleSpacing: showBack && canPop ? 0 : 20,
              leading: showBack && canPop ? const _BackButton() : null,
              leadingWidth: 60,
              actions: [...?actions, const SizedBox(width: 8)],
              flexibleSpace: ClipRect(
                child: BackdropFilter(
                  filter: ImageFilter.blur(sigmaX: 20, sigmaY: 20),
                  child: Container(
                    decoration: BoxDecoration(
                      color: AppColors.bgElevated.withValues(alpha: 0.78),
                      border: const Border(bottom: BorderSide(color: AppColors.stroke)),
                    ),
                  ),
                ),
              ),
              title: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 22, letterSpacing: -0.6, color: AppColors.text),
                  ),
                  if (subtitle != null)
                    Text(
                      subtitle!,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.labelMedium?.copyWith(color: AppColors.textMuted),
                    ),
                ],
              ),
            ),
            const SliverToBoxAdapter(child: SizedBox(height: 12)),
            ...slivers,
            const SliverToBoxAdapter(child: SizedBox(height: 120)),
          ],
        ),
      ),
    );
  }
}

class _BackButton extends StatelessWidget {
  const _BackButton();
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.all(8),
    child: Pressable(
      onTap: () => Navigator.of(context).maybePop(),
      child: const GlassCard(
        padding: EdgeInsets.zero,
        radius: 14,
        child: Center(child: Icon(Icons.arrow_back_ios_new_rounded, size: 18)),
      ),
    ),
  );
}

// ============================================================ Surfaces
class GlassCard extends StatelessWidget {
  const GlassCard({super.key, required this.child, this.padding = const EdgeInsets.all(16), this.radius = 22, this.gradient, this.onTap, this.borderColor});
  final Widget child;
  final EdgeInsets padding;
  final double radius;
  final Gradient? gradient;
  final VoidCallback? onTap;
  final Color? borderColor;

  @override
  Widget build(BuildContext context) {
    final card = DecoratedBox(
      decoration: BoxDecoration(borderRadius: BorderRadius.circular(radius), boxShadow: AppColors.softShadow),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(radius),
        child: BackdropFilter(
          filter: ImageFilter.blur(sigmaX: 14, sigmaY: 14),
          child: Container(
            padding: padding,
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(radius),
              gradient: gradient ?? LinearGradient(colors: [Colors.white.withValues(alpha: 0.92), Colors.white.withValues(alpha: 0.74)], begin: Alignment.topLeft, end: Alignment.bottomRight),
              border: Border.all(color: borderColor ?? Colors.white),
            ),
            child: child,
          ),
        ),
      ),
    );
    return onTap == null ? card : Pressable(onTap: onTap!, child: card);
  }
}

/// Tactile scale-down on press with haptic feedback.
class Pressable extends StatefulWidget {
  const Pressable({super.key, required this.child, required this.onTap, this.onLongPress});
  final Widget child;
  final VoidCallback onTap;
  final VoidCallback? onLongPress;
  @override
  State<Pressable> createState() => _PressableState();
}

class _PressableState extends State<Pressable> {
  bool _down = false;
  @override
  Widget build(BuildContext context) => GestureDetector(
    behavior: HitTestBehavior.opaque,
    onTapDown: (_) => setState(() => _down = true),
    onTapCancel: () => setState(() => _down = false),
    onTapUp: (_) => setState(() => _down = false),
    onTap: () {
      HapticFeedback.selectionClick();
      widget.onTap();
    },
    onLongPress: widget.onLongPress,
    child: AnimatedScale(scale: _down ? 0.965 : 1, duration: const Duration(milliseconds: 140), curve: Curves.easeOut, child: widget.child),
  );
}

class GradientButton extends StatelessWidget {
  const GradientButton({super.key, required this.label, required this.onPressed, this.icon, this.loading = false, this.gradient = AppColors.primaryGradient, this.expanded = true});
  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;
  final bool loading;
  final Gradient gradient;
  final bool expanded;

  @override
  Widget build(BuildContext context) {
    final disabled = onPressed == null || loading;
    final content = AnimatedContainer(
      duration: const Duration(milliseconds: 250),
      height: 56,
      padding: const EdgeInsets.symmetric(horizontal: 24),
      decoration: BoxDecoration(
        gradient: gradient,
        borderRadius: BorderRadius.circular(18),
        boxShadow: disabled ? [] : [BoxShadow(color: AppColors.primary.withValues(alpha: 0.35), blurRadius: 24, offset: const Offset(0, 10))],
      ),
      child: Row(
        mainAxisSize: expanded ? MainAxisSize.max : MainAxisSize.min,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          AnimatedSwitcher(
            duration: const Duration(milliseconds: 250),
            child: loading
                ? const SizedBox(
                    key: ValueKey('l'),
                    width: 22,
                    height: 22,
                    child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white),
                  )
                : Row(
                    key: const ValueKey('t'),
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (icon != null) ...[Icon(icon, color: Colors.white, size: 20), const SizedBox(width: 10)],
                      Text(
                        label,
                        style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 15.5, letterSpacing: 0.2),
                      ),
                    ],
                  ),
          ),
        ],
      ),
    );
    return Opacity(
      opacity: onPressed == null ? 0.5 : 1,
      child: disabled ? content : Pressable(onTap: onPressed!, child: content),
    );
  }
}

class IconBubble extends StatelessWidget {
  const IconBubble({super.key, required this.icon, this.gradient = AppColors.primaryGradient, this.size = 44});
  final IconData icon;
  final Gradient gradient;
  final double size;
  @override
  Widget build(BuildContext context) => Container(
    width: size,
    height: size,
    decoration: BoxDecoration(gradient: gradient, borderRadius: BorderRadius.circular(size * 0.34)),
    child: Icon(icon, color: Colors.white, size: size * 0.5),
  );
}

class Avatar extends StatelessWidget {
  const Avatar({super.key, required this.name, this.size = 46, this.gradient = AppColors.violetGradient, this.heroTag});
  final String name;
  final double size;
  final Gradient gradient;
  final String? heroTag;
  @override
  Widget build(BuildContext context) {
    final w = Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        gradient: gradient,
        shape: BoxShape.circle,
        border: Border.all(color: Colors.white24, width: 1.5),
      ),
      child: Text(
        initials(name),
        style: TextStyle(fontWeight: FontWeight.w800, fontSize: size * 0.36, color: Colors.white),
      ),
    );
    return heroTag == null ? w : Hero(tag: heroTag!, child: w);
  }
}

class Pill extends StatelessWidget {
  const Pill(this.text, {super.key, this.color = AppColors.primary, this.icon});
  final String text;
  final Color color;
  final IconData? icon;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
    decoration: BoxDecoration(
      color: color.withValues(alpha: 0.14),
      borderRadius: BorderRadius.circular(30),
      border: Border.all(color: color.withValues(alpha: 0.35)),
    ),
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (icon != null) ...[Icon(icon, size: 13, color: color), const SizedBox(width: 4)],
        Text(
          text,
          style: TextStyle(color: color, fontSize: 11.5, fontWeight: FontWeight.w700),
        ),
      ],
    ),
  );
}

class SectionHeader extends StatelessWidget {
  const SectionHeader(this.title, {super.key, this.action, this.onAction});
  final String title;
  final String? action;
  final VoidCallback? onAction;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(20, 22, 12, 10),
    child: Row(
      children: [
        Expanded(
          child: Text(title, style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800, letterSpacing: -0.2)),
        ),
        if (action != null) TextButton(onPressed: onAction, child: Text(action!)),
      ],
    ),
  );
}

// ============================================================ Numbers
class AnimatedCounter extends StatelessWidget {
  const AnimatedCounter({super.key, required this.value, this.currency = false, this.style});
  final num value;
  final bool currency;
  final TextStyle? style;
  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
    tween: Tween(begin: 0, end: value.toDouble()),
    duration: const Duration(milliseconds: 1400),
    curve: Curves.easeOutExpo,
    builder: (_, v, _) => Text(currency ? inrCompact(v) : v.round().toString(), style: style),
  );
}

class StatTile extends StatelessWidget {
  const StatTile({super.key, required this.label, required this.value, required this.icon, this.gradient = AppColors.primaryGradient, this.currency = false, this.onTap});
  final String label;
  final num value;
  final IconData icon;
  final Gradient gradient;
  final bool currency;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => GlassCard(
    onTap: onTap,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        IconBubble(icon: icon, gradient: gradient, size: 40),
        const SizedBox(height: 14),
        FittedBox(
          fit: BoxFit.scaleDown,
          alignment: Alignment.centerLeft,
          child: AnimatedCounter(
            value: value,
            currency: currency,
            style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800, letterSpacing: -0.5),
          ),
        ),
        const SizedBox(height: 2),
        Text(
          label,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(color: AppColors.textMuted, fontSize: 12.5),
        ),
      ],
    ),
  );
}

// ============================================================ Inputs
class AppField extends StatelessWidget {
  const AppField({
    super.key,
    required this.label,
    this.controller,
    this.icon,
    this.validator,
    this.keyboard,
    this.maxLines = 1,
    this.enabled = true,
    this.obscure = false,
    this.suffix,
    this.caps = TextCapitalization.words,
    this.onChanged,
    this.initialValue,
  });
  final String label;
  final TextEditingController? controller;
  final IconData? icon;
  final String? Function(String?)? validator;
  final TextInputType? keyboard;
  final int maxLines;
  final bool enabled;
  final bool obscure;
  final Widget? suffix;
  final TextCapitalization caps;
  final ValueChanged<String>? onChanged;
  final String? initialValue;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 14),
    child: TextFormField(
      controller: controller,
      initialValue: initialValue,
      validator: validator,
      keyboardType: keyboard,
      maxLines: maxLines,
      enabled: enabled,
      obscureText: obscure,
      onChanged: onChanged,
      textCapitalization: caps,
      decoration: InputDecoration(labelText: label, prefixIcon: icon == null ? null : Icon(icon, size: 20), suffixIcon: suffix),
    ),
  );
}

/// A tappable read-only field (date pickers, select sheets …).
class PickerField extends StatelessWidget {
  const PickerField({super.key, required this.label, required this.value, required this.onTap, this.icon, this.onClear});
  final String label;
  final String? value;
  final VoidCallback onTap;
  final IconData? icon;
  final VoidCallback? onClear;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 14),
    child: InkWell(
      borderRadius: BorderRadius.circular(16),
      onTap: onTap,
      child: InputDecorator(
        decoration: InputDecoration(
          labelText: label,
          prefixIcon: icon == null ? null : Icon(icon, size: 20),
          suffixIcon: (value != null && value!.isNotEmpty && onClear != null) ? IconButton(icon: const Icon(Icons.close_rounded, size: 18), onPressed: onClear) : const Icon(Icons.expand_more_rounded),
        ),
        isEmpty: value == null || value!.isEmpty,
        child: Text(value ?? '', maxLines: 1, overflow: TextOverflow.ellipsis),
      ),
    ),
  );
}

class SearchBox extends StatelessWidget {
  const SearchBox({super.key, required this.onChanged, this.hint = 'Search'});
  final ValueChanged<String> onChanged;
  final String hint;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
    child: TextField(
      onChanged: onChanged,
      decoration: InputDecoration(hintText: hint, prefixIcon: const Icon(Icons.search_rounded), isDense: true),
    ),
  );
}

Future<DateTime?> pickDate(BuildContext context, {DateTime? initial, DateTime? first, DateTime? last}) =>
    showDatePicker(context: context, initialDate: initial ?? DateTime.now(), firstDate: first ?? DateTime(1940), lastDate: last ?? DateTime(2100), fieldHintText: 'dd/mm/yy', errorFormatText: 'Use DD/MM/YY');

/// Universal DD/MM/YY date field supporting typing (e.g. "12022026" → "12/02/26") and calendar picker.
class DateField extends StatefulWidget {
  const DateField({
    super.key,
    required this.label,
    required this.value,
    required this.onChanged,
    this.firstDate,
    this.lastDate,
    this.icon,
    this.clearable = false,
    this.dense = false,
    this.bottomPadding = 14,
  });
  final String label;
  final DateTime? value;
  final ValueChanged<DateTime?> onChanged;
  final DateTime? firstDate;
  final DateTime? lastDate;
  final IconData? icon;
  final bool clearable;
  final bool dense;
  final double bottomPadding;

  @override
  State<DateField> createState() => _DateFieldState();
}

class _DateFieldState extends State<DateField> {
  late final TextEditingController _c = TextEditingController(text: _display(widget.value));
  late final FocusNode _focus = FocusNode()..addListener(_onFocus);
  bool _invalid = false;

  static String _display(DateTime? d) => d == null ? '' : fmtDate(d);

  @override
  void initState() {
    super.initState();
  }

  @override
  void didUpdateWidget(covariant DateField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.value != oldWidget.value && !_focus.hasFocus) {
      _c.text = _display(widget.value);
      _invalid = false;
    } else if (widget.value != oldWidget.value && widget.value != null) {
      final expected = _display(widget.value);
      if (_c.text != expected) {
        _c.value = TextEditingValue(text: expected, selection: TextSelection.collapsed(offset: expected.length));
        _invalid = false;
      }
    }
  }

  @override
  void dispose() {
    _focus.dispose();
    _c.dispose();
    super.dispose();
  }

  bool _inBounds(DateTime d) {
    final day = startOfDay(d);
    if (widget.firstDate != null && day.isBefore(startOfDay(widget.firstDate!))) return false;
    if (widget.lastDate != null && day.isAfter(startOfDay(widget.lastDate!))) return false;
    return true;
  }

  void _onChanged(String raw) {
    final trimmed = raw.trim();
    if (trimmed.isEmpty) {
      setState(() => _invalid = false);
      if (widget.clearable) widget.onChanged(null);
      return;
    }
    final isFull = RegExp(r'^\d{8}$').hasMatch(trimmed) ||
        RegExp(r'^\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{4}$').hasMatch(trimmed) ||
        RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(trimmed);
    if (!isFull) {
      if (_invalid) setState(() => _invalid = false);
      return;
    }
    final dt = parseSmartDate(trimmed);
    if (dt != null && _inBounds(dt)) {
      final formatted = fmtDate(dt);
      _c.value = TextEditingValue(text: formatted, selection: TextSelection.collapsed(offset: formatted.length));
      setState(() => _invalid = false);
      widget.onChanged(dt);
    } else {
      setState(() => _invalid = true);
    }
  }

  void _commit() {
    final trimmed = _c.text.trim();
    if (trimmed.isEmpty) {
      if (!widget.clearable && widget.value != null) {
        _c.text = _display(widget.value);
      } else if (widget.clearable && widget.value != null) {
        widget.onChanged(null);
      }
      setState(() => _invalid = false);
      return;
    }
    final dt = parseSmartDate(trimmed, allowSixDigits: true);
    if (dt != null && _inBounds(dt)) {
      final formatted = fmtDate(dt);
      _c.value = TextEditingValue(text: formatted, selection: TextSelection.collapsed(offset: formatted.length));
      setState(() => _invalid = false);
      widget.onChanged(dt);
    } else {
      setState(() => _invalid = true);
    }
  }

  void _onFocus() {
    if (!_focus.hasFocus) _commit();
  }

  Future<void> _openPicker() async {
    final p = await pickDate(context, initial: widget.value ?? DateTime.now(), first: widget.firstDate, last: widget.lastDate);
    if (p != null) {
      final formatted = fmtDate(p);
      _c.value = TextEditingValue(text: formatted, selection: TextSelection.collapsed(offset: formatted.length));
      setState(() => _invalid = false);
      widget.onChanged(p);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(bottom: widget.bottomPadding),
      child: TextFormField(
        controller: _c,
        focusNode: _focus,
        keyboardType: TextInputType.datetime,
        inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9/.-]')), LengthLimitingTextInputFormatter(10)],
        onChanged: _onChanged,
        onFieldSubmitted: (_) => _commit(),
        style: widget.dense ? const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5) : null,
        decoration: InputDecoration(
          labelText: widget.label,
          hintText: 'DD/MM/YY',
          isDense: widget.dense,
          errorText: _invalid ? 'Invalid date' : null,
          prefixIcon: widget.icon == null ? null : Icon(widget.icon, size: 20),
          suffixIcon: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (widget.clearable && widget.value != null)
                IconButton(
                  icon: const Icon(Icons.close_rounded, size: 18),
                  onPressed: () {
                    _c.clear();
                    setState(() => _invalid = false);
                    widget.onChanged(null);
                  },
                ),
              IconButton(icon: const Icon(Icons.calendar_today_rounded, size: 18), onPressed: _openPicker),
            ],
          ),
        ),
      ),
    );
  }
}

/// Generic searchable bottom-sheet picker.
Future<T?> showPickerSheet<T>(BuildContext context, {required String title, required List<T> items, required String Function(T) label, String Function(T)? subtitle}) {
  return showModalBottomSheet<T>(
    context: context,
    isScrollControlled: true,
    builder: (ctx) => _PickerSheet<T>(title: title, items: items, label: label, subtitle: subtitle),
  );
}

class _PickerSheet<T> extends StatefulWidget {
  const _PickerSheet({required this.title, required this.items, required this.label, this.subtitle});
  final String title;
  final List<T> items;
  final String Function(T) label;
  final String Function(T)? subtitle;
  @override
  State<_PickerSheet<T>> createState() => _PickerSheetState<T>();
}

class _PickerSheetState<T> extends State<_PickerSheet<T>> {
  String q = '';
  @override
  Widget build(BuildContext context) {
    final list = widget.items.where((e) => widget.label(e).toLowerCase().contains(q.toLowerCase())).toList();
    return SizedBox(
      height: MediaQuery.sizeOf(context).height * 0.8,
      child: Column(
        children: [
          Text(widget.title, style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
          const SizedBox(height: 10),
          SearchBox(onChanged: (v) => setState(() => q = v)),
          Expanded(
            child: list.isEmpty
                ? const EmptyState(icon: Icons.search_off_rounded, title: 'Nothing found')
                : ListView.builder(
                    itemCount: list.length,
                    itemBuilder: (_, i) => ListTile(
                      leading: Avatar(name: widget.label(list[i]), size: 38, gradient: AppColors.primaryGradient),
                      title: Text(widget.label(list[i]), style: const TextStyle(fontWeight: FontWeight.w600)),
                      subtitle: widget.subtitle == null ? null : Text(widget.subtitle!(list[i]), style: const TextStyle(color: AppColors.textMuted)),
                      onTap: () => Navigator.pop(context, list[i]),
                    ).animate().fadeIn(duration: 220.ms, delay: (math.min(i, 12) * 25).ms).slideX(begin: 0.05),
                  ),
          ),
        ],
      ),
    );
  }
}

// ============================================================ States
class EmptyState extends StatelessWidget {
  const EmptyState({super.key, required this.icon, required this.title, this.message, this.action});
  final IconData icon;
  final String title;
  final String? message;
  final Widget? action;
  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(32),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 92,
            height: 92,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              gradient: RadialGradient(colors: [AppColors.primary.withValues(alpha: 0.25), Colors.transparent]),
            ),
            child: Icon(icon, size: 42, color: AppColors.primary),
          ).animate(onPlay: (c) => c.repeat(reverse: true)).scale(begin: const Offset(0.94, 0.94), end: const Offset(1.04, 1.04), duration: 1600.ms, curve: Curves.easeInOut),
          const SizedBox(height: 16),
          Text(
            title,
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
          ),
          if (message != null) ...[
            const SizedBox(height: 6),
            Text(
              message!,
              textAlign: TextAlign.center,
              style: const TextStyle(color: AppColors.textMuted),
            ),
          ],
          if (action != null) ...[const SizedBox(height: 18), action!],
        ],
      ),
    ).animate().fadeIn(duration: 400.ms).slideY(begin: 0.08),
  );
}

class ShimmerList extends StatelessWidget {
  const ShimmerList({super.key, this.count = 6, this.height = 76});
  final int count;
  final double height;
  @override
  Widget build(BuildContext context) => Shimmer.fromColors(
    baseColor: AppColors.surfaceHigh,
    highlightColor: Colors.white,
    child: Column(
      children: List.generate(
        count,
        (_) => Container(
          height: height,
          margin: const EdgeInsets.fromLTRB(16, 0, 16, 12),
          decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(22)),
        ),
      ),
    ),
  );
}

/// Renders an [AsyncValue] as a sliver with shimmer loading and friendly error state.
class AsyncSliver<T> extends StatelessWidget {
  const AsyncSliver({super.key, required this.value, required this.builder});
  final AsyncValue<T> value;
  final Widget Function(T data) builder;
  @override
  Widget build(BuildContext context) => value.when(
    data: builder,
    loading: () => const SliverToBoxAdapter(child: ShimmerList()),
    error: (e, _) => SliverFillRemaining(
      hasScrollBody: false,
      child: EmptyState(icon: Icons.cloud_off_rounded, title: 'Something went wrong', message: friendlyError(e)),
    ),
  );
}

String friendlyError(Object e) {
  final s = e.toString();
  final m = RegExp(r'\]\s*(.*)$').firstMatch(s);
  return (m?.group(1) ?? s).replaceAll('Exception: ', '');
}

void toast(BuildContext context, String msg, {bool error = false}) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(
      SnackBar(
        content: Row(
          children: [
            Icon(error ? Icons.error_outline_rounded : Icons.check_circle_rounded, color: error ? AppColors.danger : AppColors.primary),
            const SizedBox(width: 10),
            Expanded(child: Text(msg)),
          ],
        ),
      ),
    );
}

/// Staggered entrance used by list items across the app.
extension StaggerX on Widget {
  Widget stagger(int index) => animate().fadeIn(duration: 380.ms, delay: (math.min(index, 10) * 45).ms).slideY(begin: 0.12, curve: Curves.easeOutCubic);
}

/// Horizontal from/to date selector used by history and report screens.
class DateRangeBar extends StatelessWidget {
  const DateRangeBar({super.key, required this.from, required this.to, required this.onChanged});
  final DateTime from;
  final DateTime to;
  final void Function(DateTime from, DateTime to) onChanged;

  @override
  Widget build(BuildContext context) {
    final now = DateTime.now();
    final presets = <String, (DateTime, DateTime)>{
      'Today': (now, now),
      '7 Days': (now.subtract(const Duration(days: 6)), now),
      'This Month': (DateTime(now.year, now.month, 1), now),
      'Last Month': (DateTime(now.year, now.month - 1, 1), DateTime(now.year, now.month, 0)),
    };
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: GlassCard(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
            child: Row(
              children: [
                Expanded(
                  child: DateField(
                    label: 'From',
                    value: from,
                    dense: true,
                    bottomPadding: 0,
                    firstDate: DateTime(2020),
                    lastDate: DateTime.now().add(const Duration(days: 365)),
                    onChanged: (d) {
                      if (d != null) onChanged(d, d.isAfter(to) ? d : to);
                    },
                  ),
                ),
                const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 8),
                  child: Icon(Icons.arrow_forward_rounded, size: 16, color: AppColors.textMuted),
                ),
                Expanded(
                  child: DateField(
                    label: 'To',
                    value: to,
                    dense: true,
                    bottomPadding: 0,
                    firstDate: DateTime(2020),
                    lastDate: DateTime.now().add(const Duration(days: 365)),
                    onChanged: (d) {
                      if (d != null) onChanged(d.isBefore(from) ? d : from, d);
                    },
                  ),
                ),
              ],
            ),
          ),
        ),
        SizedBox(
          height: 48,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
            children: presets.entries.map((e) {
              final sel = dayKey(e.value.$1) == dayKey(from) && dayKey(e.value.$2) == dayKey(to);
              return Padding(
                padding: const EdgeInsets.only(right: 8),
                child: ChoiceChip(label: Text(e.key), selected: sel, onSelected: (_) => onChanged(e.value.$1, e.value.$2)),
              );
            }).toList(),
          ),
        ),
      ],
    );
  }
}
