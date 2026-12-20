import 'package:flutter/material.dart';
import '../theme/app_theme.dart';
import '../models/doc.dart';

class Reveal extends StatelessWidget {
  const Reveal({super.key, required this.child, this.index = 0});
  final Widget child;
  final int index;
  @override
  Widget build(BuildContext context) {
    if (context.reduceMotion) return child;
    final delay = index.clamp(0, 5) * 30;
    return TweenAnimationBuilder<double>(
        duration: Duration(milliseconds: 260 + delay),
        tween: Tween(begin: 0, end: 1),
        curve: Interval(delay / (260 + delay), 1, curve: Curves.easeOutCubic),
        builder: (_, v, w) => Opacity(
            opacity: v,
            child:
                Transform.translate(offset: Offset(0, (1 - v) * 9), child: w)),
        child: child);
  }
}

class BrandLogo extends StatelessWidget {
  const BrandLogo({super.key, this.compact = false, this.large = false});
  final bool compact, large;
  @override
  Widget build(BuildContext context) {
    final mark = CustomPaint(
        size: Size.square(large ? 80 : 37), painter: const _PageMark());
    if (compact) return mark;
    final label = Text.rich(
        TextSpan(text: 'DocSphere', children: [
          TextSpan(text: 'AI', style: TextStyle(color: context.palette.primary))
        ]),
        style: TextStyle(
            fontWeight: FontWeight.w700,
            fontSize: large ? 35 : 21,
            letterSpacing: -.85,
            color: context.palette.ink));
    return large
        ? Column(
            mainAxisSize: MainAxisSize.min,
            children: [mark, const SizedBox(height: 14), label])
        : Row(mainAxisSize: MainAxisSize.min, children: [
            mark,
            const SizedBox(width: 8),
            Flexible(child: FittedBox(fit: BoxFit.scaleDown, child: label))
          ]);
  }
}

class _PageMark extends CustomPainter {
  const _PageMark();
  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 40, size.height / 42);
    void face(int color, List<Offset> p) => canvas.drawPath(
        Path()..addPolygon(p, true), Paint()..color = Color(color));
    face(0xff54ceac,
        const [Offset(3, 10), Offset(20, 1), Offset(37, 10), Offset(20, 21)]);
    face(0xff0b937f,
        const [Offset(3, 10), Offset(3, 30), Offset(20, 40), Offset(20, 20)]);
    face(0xff056359,
        const [Offset(20, 20), Offset(20, 40), Offset(37, 30), Offset(37, 10)]);
    face(0xffffffff, const [
      Offset(8, 9),
      Offset(20, 15),
      Offset(32, 9),
      Offset(32, 24),
      Offset(20, 31),
      Offset(8, 24)
    ]);
    face(0xffb0efdc,
        const [Offset(20, 15), Offset(32, 9), Offset(32, 24), Offset(20, 31)]);
    face(0xff098170, const [
      Offset(12, 5.6),
      Offset(20, 10),
      Offset(28, 5.6),
      Offset(28, 10.6),
      Offset(20, 15),
      Offset(12, 10.6)
    ]);
  }

  @override
  bool shouldRepaint(_PageMark oldDelegate) => false;
}

class Landscape extends StatelessWidget {
  const Landscape({super.key, required this.child, this.portrait = false});
  final Widget child;
  final bool portrait;
  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final name = portrait ? 'login' : 'home';
    final suffix = p.dark ? '_dark' : '';
    return ClipRRect(
        borderRadius: BorderRadius.circular(portrait ? 0 : 16),
        child: Stack(fit: StackFit.passthrough, children: [
          Positioned.fill(
              child: ColoredBox(
                  color: p.primaryPale,
                  child: Image.asset('assets/landscape/$name$suffix.webp',
                      fit: BoxFit.fill, excludeFromSemantics: true))),
          if (!portrait && MediaQuery.sizeOf(context).width < 650)
            Positioned.fill(
                child: ColoredBox(color: p.primaryPale.withValues(alpha: .55))),
          child
        ]));
  }
}

/// Placeholder shown only while a real request is pending.
class LoadingRows extends StatelessWidget {
  const LoadingRows({super.key, required this.label});
  final String label;
  @override
  Widget build(BuildContext context) => Semantics(
      liveRegion: true,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(label, style: Theme.of(context).textTheme.bodySmall),
        const SizedBox(height: 10),
        if (!context.reduceMotion) const LinearProgressIndicator(minHeight: 2),
        for (int i = 0; i < 3; i++)
          Reveal(
              index: i,
              child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  child: Row(children: [
                    Container(
                        width: 36,
                        height: 40,
                        decoration: BoxDecoration(
                            color: context.palette.lineSubtle,
                            borderRadius: BorderRadius.circular(6))),
                    const SizedBox(width: 14),
                    Expanded(
                        child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                          for (final fraction in [.7 - i * .11, .42])
                            FractionallySizedBox(
                                widthFactor: fraction,
                                child: Container(
                                    height: 9,
                                    margin:
                                        const EdgeInsets.symmetric(vertical: 4),
                                    decoration: BoxDecoration(
                                        color: context.palette.lineSubtle,
                                        borderRadius:
                                            BorderRadius.circular(4))))
                        ]))
                  ])))
      ]));
}

class SessionSplash extends StatelessWidget {
  const SessionSplash({super.key});
  @override
  Widget build(BuildContext context) => Center(
          child: Reveal(
              child: Column(mainAxisSize: MainAxisSize.min, children: [
        const BrandLogo(large: true),
        const SizedBox(height: 28),
        if (!context.reduceMotion)
          const SizedBox(
              width: 144, child: LinearProgressIndicator(minHeight: 3))
      ])));
}

class IconTile extends StatelessWidget {
  const IconTile(this.icon, {super.key, this.tint, this.size = 42});
  final IconData icon;
  final Color? tint;
  final double size;
  @override
  Widget build(BuildContext context) {
    final color = tint ?? context.palette.primary;
    return Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
            color: color.withValues(alpha: .10),
            borderRadius: BorderRadius.circular(size * .27)),
        child: Icon(icon, size: size * .54, color: color));
  }
}

class FileMark extends StatelessWidget {
  const FileMark(this.doc, {super.key, this.width = 32});
  final Doc doc;
  final double width;
  @override
  Widget build(BuildContext context) {
    final ext = doc.originalName.split('.').last.toLowerCase();
    final sheet = ext == 'xlsx' || doc.category == 'Finance';
    final slides = ext == 'pptx' || doc.category == 'Presentations';
    final color = ext == 'pdf'
        ? const Color(0xffca5454)
        : slides
            ? const Color(0xffda713b)
            : sheet
                ? const Color(0xff149372)
                : switch (doc.category) {
                    'Research' => const Color(0xff8761c6),
                    'Identity' => const Color(0xff087768),
                    'Legal' => const Color(0xffcc5757),
                    _ => const Color(0xff367bd6)
                  };
    return CustomPaint(
        painter: _Sheet(color),
        child: SizedBox(
            width: width,
            height: width * 1.2,
            child: Padding(
                padding: EdgeInsets.only(top: width * .23),
                child: Icon(
                    slides
                        ? Icons.slideshow
                        : sheet
                            ? Icons.grid_on
                            : Icons.notes_rounded,
                    color: Colors.white,
                    size: width * .6))));
  }
}

class _Sheet extends CustomPainter {
  const _Sheet(this.color);
  final Color color;
  @override
  void paint(Canvas c, Size size) {
    c.scale(size.width / 32, size.height / 38);
    c.drawPath(
        Path()
          ..moveTo(5, 0)
          ..lineTo(20, 0)
          ..lineTo(31, 11)
          ..lineTo(31, 34)
          ..quadraticBezierTo(31, 38, 27, 38)
          ..lineTo(5, 38)
          ..quadraticBezierTo(1, 38, 1, 34)
          ..lineTo(1, 4)
          ..quadraticBezierTo(1, 0, 5, 0),
        Paint()..color = color);
    c.drawPath(
        Path()
          ..moveTo(20, 0)
          ..lineTo(20, 8)
          ..quadraticBezierTo(20, 11, 23, 11)
          ..lineTo(31, 11),
        Paint()..color = Colors.white60);
  }

  @override
  bool shouldRepaint(_Sheet oldDelegate) => color != oldDelegate.color;
}
