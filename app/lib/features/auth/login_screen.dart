import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/widgets.dart';
import '../../data/providers.dart';
import 'splash_screen.dart';

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});
  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _form = GlobalKey<FormState>();
  final _user = TextEditingController();
  final _pass = TextEditingController();
  bool _hide = true;
  bool _busy = false;

  Future<void> _login() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    try {
      await ref.read(repoProvider).signIn(_user.text, _pass.text);
      // Router redirect takes over once auth state changes.
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _forgot() async {
    if (!_user.text.contains('@')) {
      toast(context, 'Enter your email to receive a reset link', error: true);
      return;
    }
    try {
      await ref.read(repoProvider).resetPassword(_user.text);
      if (mounted) toast(context, 'Reset link sent to ${_user.text}');
    } catch (e) {
      if (mounted) toast(context, friendlyError(e), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Scaffold(
      body: AuroraBackground(
        child: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 440),
                child: Form(
                  key: _form,
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    const Hero(tag: 'brand', child: BrandMark(size: 64)),
                    const SizedBox(height: 28),
                    Text('Welcome back', style: t.headlineLarge?.copyWith(fontWeight: FontWeight.w800, letterSpacing: -1.2)),
                    const SizedBox(height: 6),
                    const Text('Sign in to manage visits, tour plans and orders.', style: TextStyle(color: AppColors.textMuted, fontSize: 15)),
                    const SizedBox(height: 32),
                    GlassCard(
                      padding: const EdgeInsets.fromLTRB(18, 22, 18, 8),
                      child: Column(children: [
                        AppField(label: 'Username or email', controller: _user, icon: Icons.person_outline_rounded, validator: V.required, caps: TextCapitalization.none, keyboard: TextInputType.emailAddress),
                        AppField(
                          label: 'Password',
                          controller: _pass,
                          icon: Icons.lock_outline_rounded,
                          obscure: _hide,
                          validator: V.required,
                          caps: TextCapitalization.none,
                          suffix: IconButton(icon: Icon(_hide ? Icons.visibility_rounded : Icons.visibility_off_rounded), onPressed: () => setState(() => _hide = !_hide)),
                        ),
                        Align(alignment: Alignment.centerRight, child: TextButton(onPressed: _forgot, child: const Text('Forgot password?'))),
                      ]),
                    ),
                    const SizedBox(height: 24),
                    GradientButton(label: 'Sign in', icon: Icons.arrow_forward_rounded, loading: _busy, onPressed: _login),
                    const SizedBox(height: 28),
                    const Center(child: Text('Mediport Pharma Pvt. Ltd. · Powered by Medisoft', style: TextStyle(color: AppColors.textMuted, fontSize: 12))),
                  ].animate(interval: 70.ms).fadeIn(duration: 500.ms).slideY(begin: 0.15, curve: Curves.easeOutCubic)),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
