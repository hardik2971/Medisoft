import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shimmer/shimmer.dart';

import '../theme/app_theme.dart';
import '../utils/formatters.dart';

// ============================================================ Background
/// Clean `#F4F7FB` pharma canvas with subtle static emerald/sky corner wash matching Admin Web.
class AuroraBackground extends StatelessWidget {
  const AuroraBackground({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return ColoredBox(
      color: AppColors.bg,
      child: Stack(
        fit: StackFit.expand,
        children: [
          IgnorePointer(
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: RadialGradient(
                  center: const Alignment(-0.85, -0.95),
                  radius: 1.15,
                  colors: [AppColors.primary.withValues(alpha: 0.06), Colors.transparent],
                ),
              ),
            ),
          ),
          IgnorePointer(
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: RadialGradient(
                  center: const Alignment(0.95, -0.85),
                  radius: 1.0,
                  colors: [AppColors.accent.withValues(alpha: 0.05), Colors.transparent],
                ),
              ),
            ),
          ),
          child,
        ],
      ),
    );
  }
}

/// Standard page: clean solid pinned header + responsive 960px centered scroll view + optional docked bottom bar.
class PremiumPage extends StatelessWidget {
  const PremiumPage({
    super.key,
    required this.title,
    this.subtitle,
    required this.slivers,
    this.actions,
    this.fab,
    this.showBack = true,
    this.bottom,
    this.embedded = false,
  });
  final String title;
  final String? subtitle;
  final List<Widget> slivers;
  final List<Widget>? actions;
  final Widget? fab;
  final bool showBack;
  final Widget? bottom;
  final bool embedded;

  static const double maxContentWidth = 960;

  @override
  Widget build(BuildContext context) {
    final canPop = Navigator.of(context).canPop();
    final width = MediaQuery.sizeOf(context).width;
    final sideInset = math.max(0.0, (width - maxContentWidth) / 2);

    final scroll = CustomScrollView(
      physics: const AlwaysScrollableScrollPhysics(),
      slivers: [
        if (!embedded)
          SliverAppBar(
            pinned: true,
            toolbarHeight: subtitle == null ? 58 : 64,
            backgroundColor: Colors.white,
            surfaceTintColor: Colors.transparent,
            automaticallyImplyLeading: false,
            titleSpacing: (showBack && canPop ? 0 : 16) + sideInset,
            leading: showBack && canPop ? Padding(padding: EdgeInsets.only(left: sideInset), child: const _BackButton()) : null,
            leadingWidth: showBack && canPop ? 54 + sideInset : null,
            actions: [...?actions, SizedBox(width: 8 + sideInset)],
            shape: const Border(bottom: BorderSide(color: AppColors.line)),
            title: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 18.5, letterSpacing: -0.4, color: AppColors.text),
                ),
                if (subtitle != null && subtitle!.isNotEmpty)
                  Text(
                    subtitle!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(color: AppColors.textMuted, fontSize: 11.5, fontWeight: FontWeight.w500),
                  ),
              ],
            ),
          ),
        const SliverToBoxAdapter(child: SizedBox(height: 12)),
        for (final s in slivers)
          sideInset > 0
              ? SliverPadding(padding: EdgeInsets.symmetric(horizontal: sideInset), sliver: s)
              : s,
        SliverToBoxAdapter(child: SizedBox(height: fab != null ? 84 : 24)),
      ],
    );

    if (embedded) {
      return AuroraBackground(
        child: Column(
          children: [
            Expanded(
              child: Stack(
                children: [
                  scroll,
                  if (fab != null)
                    Positioned(right: 16 + sideInset, bottom: 16, child: fab!),
                ],
              ),
            ),
            if (bottom != null)
              Container(
                decoration: const BoxDecoration(
                  color: Colors.white,
                  border: Border(top: BorderSide(color: AppColors.line)),
                ),
                child: Align(
                  alignment: Alignment.bottomCenter,
                  heightFactor: 1,
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: maxContentWidth),
                    child: bottom!,
                  ),
                ),
              ),
          ],
        ),
      );
    }

    return Scaffold(
      backgroundColor: AppColors.bg,
      extendBody: false,
      floatingActionButton: fab,
      bottomNavigationBar: bottom == null
          ? null
          : Container(
              decoration: const BoxDecoration(
                color: Colors.white,
                border: Border(top: BorderSide(color: AppColors.line)),
              ),
              child: Align(
                alignment: Alignment.bottomCenter,
                heightFactor: 1,
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: maxContentWidth),
                  child: bottom!,
                ),
              ),
            ),
      body: AuroraBackground(child: scroll),
    );
  }
}

class _BackButton extends StatelessWidget {
  const _BackButton();
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(10, 9, 6, 9),
        child: Pressable(
          onTap: () => Navigator.of(context).maybePop(),
          child: Container(
            decoration: BoxDecoration(
              color: AppColors.surfaceHigh,
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: AppColors.line),
            ),
            child: const Center(child: Icon(Icons.arrow_back_ios_new_rounded, size: 16, color: AppColors.text)),
          ),
        ),
      );
}

// ============================================================ Surfaces
/// Crisp elevated card matching Admin Web (`#FFFFFF`, `1px` `#E2E8F0` border, subtle shadow).
class GlassCard extends StatelessWidget {
  const GlassCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(14),
    this.radius = 14,
    this.gradient,
    this.onTap,
    this.borderColor,
  });
  final Widget child;
  final EdgeInsets padding;
  final double radius;
  final Gradient? gradient;
  final VoidCallback? onTap;
  final Color? borderColor;

  @override
  Widget build(BuildContext context) {
    final card = Container(
      padding: padding,
      decoration: BoxDecoration(
        color: gradient == null ? AppColors.surface : null,
        gradient: gradient,
        borderRadius: BorderRadius.circular(radius),
        border: Border.all(color: borderColor ?? AppColors.line),
        boxShadow: AppColors.softShadow,
      ),
      child: child,
    );
    return onTap == null ? card : Pressable(onTap: onTap!, child: card);
  }
}

/// Tactile scale-down on press with light haptic feedback.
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
        child: AnimatedScale(
          scale: _down ? 0.98 : 1,
          duration: const Duration(milliseconds: 120),
          curve: Curves.easeOut,
          child: widget.child,
        ),
      );
}

class GradientButton extends StatelessWidget {
  const GradientButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.icon,
    this.loading = false,
    this.gradient = AppColors.primaryGradient,
    this.expanded = true,
  });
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
      duration: const Duration(milliseconds: 200),
      height: 46,
      padding: const EdgeInsets.symmetric(horizontal: 18),
      decoration: BoxDecoration(
        gradient: gradient,
        borderRadius: BorderRadius.circular(12),
        boxShadow: disabled ? const [] : [BoxShadow(color: AppColors.primary.withValues(alpha: 0.25), blurRadius: 12, offset: const Offset(0, 4))],
      ),
      child: Row(
        mainAxisSize: expanded ? MainAxisSize.max : MainAxisSize.min,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Flexible(
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: AnimatedSwitcher(
            duration: const Duration(milliseconds: 200),
            child: loading
                ? const SizedBox(
                    key: ValueKey('l'),
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2.2, color: Colors.white),
                  )
                : Row(
                    key: const ValueKey('t'),
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (icon != null) ...[Icon(icon, color: Colors.white, size: 18), const SizedBox(width: 8)],
                      Text(
                        label,
                        maxLines: 1,
                        style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 14, letterSpacing: 0.1),
                      ),
                    ],
                  ),
              ),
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
  const IconBubble({super.key, required this.icon, this.gradient = AppColors.primaryGradient, this.size = 38});
  final IconData icon;
  final Gradient gradient;
  final double size;
  @override
  Widget build(BuildContext context) => Container(
        width: size,
        height: size,
        decoration: BoxDecoration(gradient: gradient, borderRadius: BorderRadius.circular(size * 0.28)),
        child: Icon(icon, color: Colors.white, size: size * 0.5),
      );
}

class Avatar extends StatelessWidget {
  const Avatar({super.key, required this.name, this.size = 40, this.gradient = AppColors.violetGradient, this.heroTag});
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
      decoration: BoxDecoration(gradient: gradient, shape: BoxShape.circle),
      child: Text(
        initials(name),
        style: TextStyle(fontWeight: FontWeight.w800, fontSize: size * 0.35, color: Colors.white),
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
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3.5),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.10),
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: color.withValues(alpha: 0.25)),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (icon != null) ...[Icon(icon, size: 12, color: color), const SizedBox(width: 4)],
            Text(
              text,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(color: color, fontSize: 11, fontWeight: FontWeight.w700),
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
        padding: const EdgeInsets.fromLTRB(16, 18, 12, 8),
        child: Row(
          children: [
            Expanded(
              child: Text(
                title,
                style: Theme.of(context).textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800, fontSize: 14, color: AppColors.text, letterSpacing: -0.1),
              ),
            ),
            if (action != null)
              TextButton(
                style: TextButton.styleFrom(visualDensity: VisualDensity.compact, foregroundColor: AppColors.primaryDeep),
                onPressed: onAction,
                child: Text(action!, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5)),
              ),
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
        duration: const Duration(milliseconds: 900),
        curve: Curves.easeOutCubic,
        builder: (_, v, _) => Text(currency ? inrCompact(v) : v.round().toString(), style: style),
      );
}

class StatTile extends StatelessWidget {
  const StatTile({
    super.key,
    required this.label,
    required this.value,
    this.icon,
    this.gradient = AppColors.primaryGradient,
    this.currency = false,
    this.accentColor,
    this.onTap,
  });
  final String label;
  final num value;
  final IconData? icon;
  final Gradient gradient;
  final bool currency;
  final Color? accentColor;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    final valColor = accentColor ?? AppColors.text;
    return GlassCard(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      onTap: onTap,
      child: Row(
        children: [
          Expanded(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(color: AppColors.textSecondary, fontSize: 12, fontWeight: FontWeight.w700),
            ),
          ),
          const SizedBox(width: 8),
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 110),
            child: FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerRight,
              child: AnimatedCounter(
                value: value,
                currency: currency,
                style: TextStyle(fontSize: 17, fontWeight: FontWeight.w900, letterSpacing: -0.3, color: valColor),
              ),
            ),
          ),
        ],
      ),
    );
  }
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
        padding: const EdgeInsets.only(bottom: 10),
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
          style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500),
          decoration: InputDecoration(
            labelText: label,
            prefixIcon: icon == null ? null : Icon(icon, size: 18),
            suffixIcon: suffix,
          ),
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
        padding: const EdgeInsets.only(bottom: 10),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: onTap,
          child: InputDecorator(
            decoration: InputDecoration(
              labelText: label,
              prefixIcon: icon == null ? null : Icon(icon, size: 18),
              suffixIcon: (value != null && value!.isNotEmpty && onClear != null)
                  ? IconButton(icon: const Icon(Icons.close_rounded, size: 18), onPressed: onClear)
                  : const Icon(Icons.expand_more_rounded, size: 20),
            ),
            isEmpty: value == null || value!.isEmpty,
            child: Text(value ?? '', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500)),
          ),
        ),
      );
}

class SearchBox extends StatelessWidget {
  const SearchBox({super.key, required this.onChanged, this.hint = 'Search', this.autofocus = false});
  final ValueChanged<String> onChanged;
  final String hint;
  final bool autofocus;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 2, 16, 8),
        child: TextField(
          autofocus: autofocus,
          onChanged: onChanged,
          style: const TextStyle(fontSize: 13.5),
          decoration: InputDecoration(
            hintText: hint,
            prefixIcon: const Icon(Icons.search_rounded, size: 19),
            isDense: true,
            contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
          ),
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
    this.bottomPadding = 10,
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
        style: widget.dense ? const TextStyle(fontWeight: FontWeight.w700, fontSize: 13) : const TextStyle(fontSize: 14, fontWeight: FontWeight.w500),
        decoration: InputDecoration(
          labelText: widget.label,
          hintText: 'DD/MM/YY',
          isDense: true,
          errorText: _invalid ? 'Invalid date' : null,
          prefixIcon: widget.icon == null ? null : Icon(widget.icon, size: 18),
          suffixIcon: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (widget.clearable && widget.value != null)
                IconButton(
                  icon: const Icon(Icons.close_rounded, size: 17),
                  onPressed: () {
                    _c.clear();
                    setState(() => _invalid = false);
                    widget.onChanged(null);
                  },
                ),
              IconButton(icon: const Icon(Icons.calendar_today_rounded, size: 17), onPressed: _openPicker),
            ],
          ),
        ),
      ),
    );
  }
}

/// Generic searchable bottom-sheet picker.
Future<T?> showPickerSheet<T>(BuildContext context, {required String title, required List<T> items, required String Function(T) label, String Function(T)? subtitle, bool autofocus = false}) {
  return showModalBottomSheet<T>(
    context: context,
    isScrollControlled: true,
    builder: (ctx) => _PickerSheet<T>(title: title, items: items, label: label, subtitle: subtitle, autofocus: autofocus),
  );
}

class _PickerSheet<T> extends StatefulWidget {
  const _PickerSheet({required this.title, required this.items, required this.label, this.subtitle, this.autofocus = false});
  final String title;
  final List<T> items;
  final String Function(T) label;
  final String Function(T)? subtitle;
  final bool autofocus;
  @override
  State<_PickerSheet<T>> createState() => _PickerSheetState<T>();
}

class _PickerSheetState<T> extends State<_PickerSheet<T>> {
  String q = '';
  @override
  Widget build(BuildContext context) {
    final list = widget.items.where((e) => widget.label(e).toLowerCase().contains(q.toLowerCase())).toList();
    final viewH = MediaQuery.sizeOf(context).height;
    final kbH = MediaQuery.viewInsetsOf(context).bottom;
    final sheetH = (viewH - kbH - 48).clamp(220.0, viewH * 0.78);
    return Padding(
      padding: EdgeInsets.only(bottom: kbH),
      child: SizedBox(
        height: sheetH,
        child: Column(
          children: [
            Text(widget.title, style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800)),
            const SizedBox(height: 8),
            SearchBox(autofocus: widget.autofocus, onChanged: (v) => setState(() => q = v)),
            Expanded(
              child: list.isEmpty
                  ? const EmptyState(icon: Icons.search_off_rounded, title: 'Nothing found')
                  : ListView.separated(
                      itemCount: list.length,
                      separatorBuilder: (_, _) => const Divider(height: 1),
                      itemBuilder: (_, i) => ListTile(
                        leading: Avatar(name: widget.label(list[i]), size: 36, gradient: AppColors.primaryGradient),
                        title: Text(widget.label(list[i]), style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5)),
                        subtitle: widget.subtitle == null ? null : Text(widget.subtitle!(list[i]), style: const TextStyle(color: AppColors.textMuted, fontSize: 12)),
                        onTap: () => Navigator.pop(context, list[i]),
                      ),
                    ),
            ),
          ],
        ),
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
          padding: const EdgeInsets.all(24),
          child: GlassCard(
            padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 28),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 60,
                  height: 60,
                  decoration: const BoxDecoration(shape: BoxShape.circle, color: AppColors.primarySoft),
                  child: Icon(icon, size: 28, color: AppColors.primaryDeep),
                ),
                const SizedBox(height: 14),
                Text(
                  title,
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
                ),
                if (message != null && message!.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Text(
                    message!,
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: AppColors.textMuted, fontSize: 13),
                  ),
                ],
                if (action != null) ...[const SizedBox(height: 16), action!],
              ],
            ),
          ),
        ).animate().fadeIn(duration: 240.ms),
      );
}

class ShimmerList extends StatelessWidget {
  const ShimmerList({super.key, this.count = 6, this.height = 68});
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
              margin: const EdgeInsets.fromLTRB(16, 0, 16, 10),
              decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(14), border: Border.all(color: AppColors.line)),
            ),
          ),
        ),
      );
}

/// Renders an [AsyncValue] as a sliver with shimmer loading and friendly error state.
class AsyncSliver<T> extends StatelessWidget {
  const AsyncSliver({super.key, required this.value, required this.builder, this.onRetry});
  final AsyncValue<T> value;
  final Widget Function(T data) builder;
  final VoidCallback? onRetry;
  @override
  Widget build(BuildContext context) => value.when(
        data: builder,
        loading: () => const SliverToBoxAdapter(child: ShimmerList()),
        error: (e, _) => SliverFillRemaining(
          hasScrollBody: false,
          child: EmptyState(
            icon: Icons.cloud_off_rounded,
            title: 'Unable to load data',
            message: friendlyError(e),
            action: onRetry == null
                ? null
                : OutlinedButton.icon(
                    onPressed: onRetry,
                    icon: const Icon(Icons.refresh_rounded, size: 17),
                    label: const Text('Retry'),
                  ),
          ),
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
            Icon(error ? Icons.error_outline_rounded : Icons.check_circle_rounded, color: error ? AppColors.danger : AppColors.primary, size: 18),
            const SizedBox(width: 10),
            Expanded(child: Text(msg)),
          ],
        ),
      ),
    );
}

/// Subtle staggered fade entrance used by list items.
extension StaggerX on Widget {
  Widget stagger(int index) => index >= 8 ? this : animate().fadeIn(duration: 200.ms, delay: (index * 24).ms);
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
                  padding: EdgeInsets.symmetric(horizontal: 6),
                  child: Icon(Icons.arrow_forward_rounded, size: 15, color: AppColors.textMuted),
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
          height: 44,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
            children: presets.entries.map((e) {
              final sel = dayKey(e.value.$1) == dayKey(from) && dayKey(e.value.$2) == dayKey(to);
              return Padding(
                padding: const EdgeInsets.only(right: 6),
                child: ChoiceChip(label: Text(e.key), selected: sel, onSelected: (_) => onChanged(e.value.$1, e.value.$2)),
              );
            }).toList(),
          ),
        ),
      ],
    );
  }
}
