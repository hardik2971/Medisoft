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
    Future.delayed(const Duration(milliseconds: 2200), () {
      if (!mounted) return;
      context.go(FirebaseAuth.instance.currentUser == null ? '/login' : '/home');
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: AuroraBackground(
        child: Center(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            const BrandMark(size: 96)
                .animate()
                .scale(begin: const Offset(0.4, 0.4), duration: 900.ms, curve: Curves.easeOutBack)
                .fadeIn(duration: 500.ms)
                .then()
                .shimmer(duration: 1200.ms, color: Colors.white54),
            const SizedBox(height: 26),
            Text('Medisoft', style: Theme.of(context).textTheme.headlineMedium?.copyWith(fontWeight: FontWeight.w800, letterSpacing: -1))
                .animate(delay: 350.ms)
                .fadeIn(duration: 600.ms)
                .slideY(begin: 0.4, curve: Curves.easeOutCubic),
            const SizedBox(height: 6),
            const Text('Field force & order intelligence', style: TextStyle(color: AppColors.textMuted, letterSpacing: 0.4)).animate(delay: 600.ms).fadeIn(duration: 600.ms),
            const SizedBox(height: 40),
            SizedBox(
              width: 120,
              child: ClipRRect(
                borderRadius: BorderRadius.circular(10),
                child: const LinearProgressIndicator(minHeight: 3, backgroundColor: AppColors.surface, color: AppColors.primary),
              ),
            ).animate(delay: 900.ms).fadeIn(),
          ]),
        ),
      ),
    );
  }
}

class BrandMark extends StatelessWidget {
  const BrandMark({super.key, this.size = 72});
  final double size;
  @override
  Widget build(BuildContext context) => Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          gradient: AppColors.primaryGradient,
          borderRadius: BorderRadius.circular(size * 0.3),
          boxShadow: [BoxShadow(color: AppColors.primary.withValues(alpha: 0.45), blurRadius: 40, offset: const Offset(0, 14))],
        ),
        child: CustomPaint(painter: _MedisoftMPainter()),
      );
}

/// Medisoft mark: a rounded white "M" with a dot below — same artwork as the web favicon / app icons.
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
