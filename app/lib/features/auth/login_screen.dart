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

  @override
  void dispose() {
    _user.dispose();
    _pass.dispose();
    super.dispose();
  }

  Future<void> _login() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    try {
      await ref.read(repoProvider).signIn(_user.text, _pass.text);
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
      backgroundColor: AppColors.bg,
      body: AuroraBackground(
        child: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(20),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 400),
                child: Form(
                  key: _form,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const Center(child: Hero(tag: 'brand', child: BrandLogo(width: 215))),
                      const SizedBox(height: 18),
                      Text(
                        'Sign in to Mediport',
                        textAlign: TextAlign.center,
                        style: t.headlineSmall?.copyWith(fontWeight: FontWeight.w800, letterSpacing: -0.5),
                      ),
                      const SizedBox(height: 4),
                      const Text(
                        'Manage doctor visits, tour plans, and orders',
                        textAlign: TextAlign.center,
                        style: TextStyle(color: AppColors.textMuted, fontSize: 13.5),
                      ),
                      const SizedBox(height: 22),
                      GlassCard(
                        padding: const EdgeInsets.fromLTRB(18, 20, 18, 18),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            AppField(
                              label: 'Username or email',
                              controller: _user,
                              icon: Icons.person_outline_rounded,
                              validator: V.required,
                              caps: TextCapitalization.none,
                              keyboard: TextInputType.emailAddress,
                            ),
                            AppField(
                              label: 'Password',
                              controller: _pass,
                              icon: Icons.lock_outline_rounded,
                              obscure: _hide,
                              validator: V.required,
                              caps: TextCapitalization.none,
                              suffix: IconButton(
                                icon: Icon(_hide ? Icons.visibility_outlined : Icons.visibility_off_outlined, size: 19),
                                onPressed: () => setState(() => _hide = !_hide),
                              ),
                            ),
                            Align(
                              alignment: Alignment.centerRight,
                              child: TextButton(
                                style: TextButton.styleFrom(visualDensity: VisualDensity.compact, foregroundColor: AppColors.primaryDeep),
                                onPressed: _forgot,
                                child: const Text('Forgot password?', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                              ),
                            ),
                            const SizedBox(height: 8),
                            GradientButton(label: 'Sign in', icon: Icons.arrow_forward_rounded, loading: _busy, onPressed: _login),
                          ],
                        ),
                      ),
                      const SizedBox(height: 20),
                      const Center(
                        child: Text(
                          'Mediport Pharma Pvt. Ltd. · Medisoft MR',
                          style: TextStyle(color: AppColors.textMuted, fontSize: 11.5),
                        ),
                      ),
                    ],
                  ).animate().fadeIn(duration: 280.ms).slideY(begin: 0.05),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
