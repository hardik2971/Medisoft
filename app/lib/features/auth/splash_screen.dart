import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_theme.dart';
import '../../core/widgets/widgets.dart';

class SplashScreen extends StatefulWidget {
  const SplashScreen({super.key});
  @override
  State<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends State<SplashScreen> {
  @override
  void initState() {
    super.initState();
    _boot();
  }

  Future<void> _boot() async {
    final minDelay = Future<void>.delayed(const Duration(milliseconds: 900));
    User? user = FirebaseAuth.instance.currentUser;
    try {
      user ??= await FirebaseAuth.instance.authStateChanges().first.timeout(const Duration(seconds: 3));
      if (user != null) {
        await user.getIdToken().timeout(const Duration(seconds: 4));
      }
    } catch (_) {}
    await minDelay;
    if (!mounted) return;
    context.go(FirebaseAuth.instance.currentUser == null ? '/login' : '/home');
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.bg,
      body: AuroraBackground(
        child: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Hero(
                tag: 'brand',
                child: BrandLogo(width: 248),
              )
                  .animate()
                  .scale(begin: const Offset(0.92, 0.92), duration: 420.ms, curve: Curves.easeOutBack)
                  .fadeIn(duration: 320.ms),
              const SizedBox(height: 18),
              const Text(
                'Field force & order management',
                style: TextStyle(color: AppColors.textMuted, fontSize: 13, fontWeight: FontWeight.w600),
              ).animate(delay: 180.ms).fadeIn(duration: 320.ms),
              const SizedBox(height: 24),
              SizedBox(
                width: 120,
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(8),
                  child: const LinearProgressIndicator(minHeight: 3, backgroundColor: AppColors.line, color: AppColors.primaryDeep),
                ),
              ).animate(delay: 260.ms).fadeIn(),
            ],
          ),
        ),
      ),
    );
  }
}

class BrandLogo extends StatelessWidget {
  const BrandLogo({super.key, this.width = 220});
  final double width;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 14),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: AppColors.line),
          boxShadow: [
            BoxShadow(color: const Color(0xFF0F172A).withValues(alpha: 0.06), blurRadius: 24, offset: const Offset(0, 10)),
          ],
        ),
        child: Image.asset(
          'assets/branding/mediport-logo.png',
          width: width,
          fit: BoxFit.contain,
          filterQuality: FilterQuality.high,
        ),
      );
}

class BrandMark extends StatelessWidget {
  const BrandMark({super.key, this.size = 64});
  final double size;

  @override
  Widget build(BuildContext context) => Container(
        width: size,
        height: size,
        padding: EdgeInsets.all(size * 0.1),
        decoration: BoxDecoration(
          color: Colors.white,
          shape: BoxShape.circle,
          border: Border.all(color: AppColors.line),
          boxShadow: [
            BoxShadow(color: const Color(0xFF0A6397).withValues(alpha: 0.18), blurRadius: 18, offset: const Offset(0, 6)),
          ],
        ),
        child: Image.asset(
          'assets/branding/mediport-icon.png',
          fit: BoxFit.contain,
          filterQuality: FilterQuality.high,
        ),
      );
}
