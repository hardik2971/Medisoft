import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

/// Premium route transitions. Every route in the app uses one of these.

const _dur = Duration(milliseconds: 520);
const _rev = Duration(milliseconds: 380);

/// Material "fade through": outgoing fades out, incoming fades+scales in. Used for tabs/auth.
CustomTransitionPage<void> fadeThroughPage(GoRouterState s, Widget child) => CustomTransitionPage(
      key: s.pageKey,
      child: child,
      transitionDuration: _dur,
      reverseTransitionDuration: _rev,
      transitionsBuilder: (context, a, sa, child) {
        final inCurve = CurvedAnimation(parent: a, curve: const Interval(0.3, 1, curve: Curves.easeOutCubic));
        return FadeTransition(
          opacity: inCurve,
          child: ScaleTransition(scale: Tween(begin: 0.94, end: 1.0).animate(inCurve), child: child),
        );
      },
    );

/// Horizontal shared-axis: slide + fade, previous page recedes. Used for drill-down screens.
CustomTransitionPage<void> sharedAxisPage(GoRouterState s, Widget child) => CustomTransitionPage(
      key: s.pageKey,
      child: child,
      transitionDuration: _dur,
      reverseTransitionDuration: _rev,
      transitionsBuilder: (context, a, sa, child) {
        final c = CurvedAnimation(parent: a, curve: Curves.easeOutQuart, reverseCurve: Curves.easeInCubic);
        final out = CurvedAnimation(parent: sa, curve: Curves.easeOutCubic);
        return SlideTransition(
          position: Tween(begin: const Offset(0.18, 0), end: Offset.zero).animate(c),
          child: FadeTransition(
            opacity: c,
            child: SlideTransition(
              position: Tween(begin: Offset.zero, end: const Offset(-0.08, 0)).animate(out),
              child: FadeTransition(opacity: Tween(begin: 1.0, end: 0.4).animate(out), child: child),
            ),
          ),
        );
      },
    );

/// Bottom-sheet-like rise for create/edit forms.
CustomTransitionPage<void> slideUpPage(GoRouterState s, Widget child) => CustomTransitionPage(
      key: s.pageKey,
      child: child,
      transitionDuration: const Duration(milliseconds: 560),
      reverseTransitionDuration: _rev,
      transitionsBuilder: (context, a, sa, child) {
        final c = CurvedAnimation(parent: a, curve: Curves.easeOutExpo, reverseCurve: Curves.easeInCubic);
        return SlideTransition(
          position: Tween(begin: const Offset(0, 0.22), end: Offset.zero).animate(c),
          child: FadeTransition(opacity: c, child: child),
        );
      },
    );

/// Zoom-in with soft fade, for detail views (order, report).
CustomTransitionPage<void> zoomPage(GoRouterState s, Widget child) => CustomTransitionPage(
      key: s.pageKey,
      child: child,
      transitionDuration: _dur,
      reverseTransitionDuration: _rev,
      transitionsBuilder: (context, a, sa, child) {
        final c = CurvedAnimation(parent: a, curve: Curves.easeOutBack, reverseCurve: Curves.easeIn);
        return FadeTransition(
          opacity: CurvedAnimation(parent: a, curve: Curves.easeOut),
          child: ScaleTransition(scale: Tween(begin: 0.88, end: 1.0).animate(c), child: child),
        );
      },
    );
