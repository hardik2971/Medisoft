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
              const BrandMark(size: 76)
                  .animate()
                  .scale(begin: const Offset(0.7, 0.7), duration: 450.ms, curve: Curves.easeOutBack)
                  .fadeIn(duration: 350.ms),
              const SizedBox(height: 18),
              Text(
                'Medisoft',
                style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800, letterSpacing: -0.6),
              ).animate(delay: 150.ms).fadeIn(duration: 350.ms),
              const SizedBox(height: 4),
              const Text(
                'Field force & order management',
                style: TextStyle(color: AppColors.textMuted, fontSize: 13, fontWeight: FontWeight.w500),
              ).animate(delay: 220.ms).fadeIn(duration: 350.ms),
              const SizedBox(height: 28),
              SizedBox(
                width: 110,
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(8),
                  child: const LinearProgressIndicator(minHeight: 3, backgroundColor: AppColors.line, color: AppColors.primaryDeep),
                ),
              ).animate(delay: 300.ms).fadeIn(),
            ],
          ),
        ),
      ),
    );
  }
}

class BrandMark extends StatelessWidget {
  const BrandMark({super.key, this.size = 64});
  final double size;
  @override
  Widget build(BuildContext context) => Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          gradient: AppColors.primaryGradient,
          borderRadius: BorderRadius.circular(size * 0.28),
          boxShadow: [BoxShadow(color: AppColors.primary.withValues(alpha: 0.28), blurRadius: 20, offset: const Offset(0, 8))],
        ),
        child: CustomPaint(painter: _MedisoftMPainter()),
      );
}

/// Medisoft mark: a rounded white "M" with a dot below — matching Admin Web icon.
class _MedisoftMPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size s) {
    final k = s.width / 64;
    final stroke = Paint()
      ..color = Colors.white
      ..style = PaintingStyle.stroke
      ..strokeWidth = 6 * k
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    final path = Path()
      ..moveTo(15 * k, 46 * k)
      ..lineTo(15 * k, 19 * k)
      ..lineTo(32 * k, 38 * k)
      ..lineTo(49 * k, 19 * k)
      ..lineTo(49 * k, 46 * k);
    canvas.drawPath(path, stroke);
    canvas.drawCircle(Offset(32 * k, 50 * k), 3.2 * k, Paint()..color = Colors.white);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}
