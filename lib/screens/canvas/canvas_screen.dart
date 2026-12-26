import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../models/doc.dart';
import '../../services/api_config.dart';
import '../../services/document_service.dart';
import '../../theme/app_theme.dart';
import '../../widgets/page_shell.dart';
import '../../workspace/workspace_controller.dart';

typedef Json = Map<String, dynamic>;
const teal = Color(0xff007F78);
const shades = [
  Color(0xffC8F1EA),
  Color(0xffE3DEFF),
  Color(0xffFFE7C3),
  Color(0xffD3EBFF),
  Color(0xffFBDCE5)
];

class CanvasScreen extends StatefulWidget {
  final WorkspaceController controller;
  final VoidCallback? onUpload;
  final bool fullscreen;
  const CanvasScreen(
      {super.key,
      required this.controller,
      this.onUpload,
      this.fullscreen = false});
  @override
  State<CanvasScreen> createState() => _CanvasScreenState();
}

class _CanvasScreenState extends State<CanvasScreen> {
  final transform = TransformationController();
  final search = TextEditingController();
  final collapsed = <String>{};
  final moving = <String, Offset>{};
  Map<String, Doc> docs = {};
  Json data = {};
  String? selected, cat, ext, error;
  String query = '', signature = '';
  double minimum = 0;
  DateTimeRange? range;
  bool busy = true;
  bool get wide => widget.fullscreen;
  void open(Doc d) {
    if (wide) Navigator.pop(context);
    c.openDoc(d);
  }

  Future<void> fullscreen() async {
    if (wide) {
      Navigator.pop(context);
      return;
    }
    await Navigator.push(
        context,
        MaterialPageRoute<void>(
            builder: (_) => CanvasScreen(
                controller: c, fullscreen: true, onUpload: widget.onUpload)));
    if (mounted) load();
  }

  int generation = 0;
  Size viewport = Size.zero, world = Size.zero;
  WorkspaceController get c => widget.controller;
  List<Json> get edges => (data['edges'] as List? ?? []).cast<Json>();
  Map<String, Json> get nodes =>
      {for (final n in (data['nodes'] as List? ?? []).cast<Json>()) n['id']: n};
  String label(String id) => docs[id]?.name ?? nodes[id]?['label'] ?? '';
  String type(Doc d) {
    final name = d.originalName.isEmpty ? d.name : d.originalName;
    return name.contains('.') ? name.split('.').last.toUpperCase() : d.type;
  }

  @override
  void initState() {
    super.initState();
    c.addListener(sync);
    sync();
  }

  @override
  void dispose() {
    generation++;
    c.removeListener(sync);
    transform.dispose();
    search.dispose();
    super.dispose();
  }

  void sync() {
    final visible = c.visibleDocs;
    final key = jsonEncode([
      c.currentSession?.token,
      for (final d in visible)
        [
          d.id,
          d.status,
          d.category,
          d.name,
          d.text.hashCode,
          d.summary.hashCode,
          d.subjectArea,
          d.topics,
          d.concepts
        ]
    ]);
    if (key == signature) return;
    signature = key;
    docs = {
      for (final d in visible)
        if (d.id.isNotEmpty) d.id: d
    };
    if (!docs.containsKey(selected) && !nodes.containsKey(selected)) {
      selected = null;
    }
    load();
  }

  Future<void> load([Json? change, String? retry]) async {
    final version = ++generation;
    final token = c.currentSession?.token;
    if (token == null || token.isEmpty) {
      setState(() {
        busy = false;
        data = {};
        error = 'Sign in to load your private graph.';
      });
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final path = retry == null ? 'canvas' : '$retry/reprocess';
      final url = Uri.parse('${ApiConfig.baseUrl}/documents/$path');
      final headers = {
        'Authorization': 'Bearer $token',
        'Content-Type': 'application/json'
      };
      final response = await (retry != null
              ? DocumentService.client.post(url, headers: headers)
              : change == null
                  ? DocumentService.client.get(url, headers: headers)
                  : DocumentService.client
                      .patch(url, headers: headers, body: jsonEncode(change)))
          .timeout(const Duration(minutes: 5));
      if (!mounted || version != generation) return;
      if (retry != null) await c.loadDocuments();
      if (!mounted || version != generation) return;
      if (response.statusCode != 200) throw Exception();
      if (retry != null) {
        await load();
        return;
      }
      final result = jsonDecode(utf8.decode(response.bodyBytes)) as Json;
      setState(() {
        data = result;
        moving.clear();
        (result['positions'] as Json).forEach(
            (k, v) => moving[k] = Offset(v[0].toDouble(), v[1].toDouble()));
        if (!nodes.containsKey(selected) && docs[selected]?.status != 'Ready') {
          selected = null;
        }
      });
      if (change == null || change['action'] == 'reset') scheduleFit();
    } catch (_) {
      if (mounted && version == generation)
        setState(() {
          error = retry != null
              ? 'Processing failed. Check the original file and retry.'
              : change == null
                  ? 'Could not load Life Canvas. Check your server and embedding settings.'
                  : 'Change could not be saved. Reload to retry.';
          if (change == null) data = {};
        });
    } finally {
      if (mounted && version == generation) setState(() => busy = false);
    }
  }

  void scheduleFit() => WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) fit();
      });
  void fit() {
    if (world.isEmpty || viewport.isEmpty) return;
    final z = math.min(1.15,
        math.min(viewport.width / world.width, viewport.height / world.height));
    transform.value = Matrix4.identity()
      ..translateByDouble((viewport.width - world.width * z) / 2,
          (viewport.height - world.height * z) / 2, 0, 1)
      ..scaleByDouble(z, z, 1, 1);
  }

  void zoom(double f) {
    final s = transform.value.getMaxScaleOnAxis();
    final target = (s * f).clamp(.01, 3.0);
    final center = viewport.center(Offset.zero);
    final point = transform.toScene(center);
    transform.value = Matrix4.identity()
      ..translateByDouble(
          center.dx - point.dx * target, center.dy - point.dy * target, 0, 1)
      ..scaleByDouble(target, target, 1, 1);
  }

  void toggle(String id) {
    setState(() {
      if (!collapsed.add(id)) collapsed.remove(id);
    });
    scheduleFit();
  }

  Future<void> rename(String id) async {
    String name = label(id);
    final result = await showDialog<String>(
        context: context,
        builder: (ctx) => AlertDialog(
                title: const Text('Rename topic'),
                content: TextFormField(
                    initialValue: name,
                    maxLength: 64,
                    onChanged: (s) => name = s),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(ctx),
                      child: const Text('Cancel')),
                  FilledButton(
                      onPressed: () => Navigator.pop(ctx, name.trim()),
                      child: const Text('Save'))
                ]));
    if (mounted && result != null && result.isNotEmpty)
      load({'action': 'rename', 'id': id, 'value': result});
  }

  Future<String?> pick(String title, List<Doc> options) => showDialog<String>(
      context: context,
      builder: (ctx) => SimpleDialog(title: Text(title), children: [
            for (final d in options)
              SimpleDialogOption(
                  onPressed: () => Navigator.pop(ctx, d.id),
                  child: Text(d.name))
          ]));
  Future<void> connect([String? id]) async {
    final ready = docs.values.where((d) => d.status == 'Ready').toList();
    final a = id ?? await pick('First document', ready);
    if (!mounted || a == null) return;
    final b = await pick('Connect to', ready.where((d) => d.id != a).toList());
    if (mounted && b != null)
      load({'action': 'link', 'id': a, 'target': b, 'value': true});
  }

  Widget filter(String hint, String? value, List<String> items,
          ValueChanged<String?> update) =>
      DropdownButtonHideUnderline(
          child: DropdownButton<String>(
              value: items.contains(value) ? value : null,
              hint: Text(hint),
              isDense: true,
              style: TextStyle(fontSize: 13, color: context.palette.ink),
              items: [
                DropdownMenuItem(value: null, child: Text(hint)),
                for (final item in items)
                  DropdownMenuItem(value: item, child: Text(item))
              ],
              onChanged: (v) {
                setState(() => update(v));
                scheduleFit();
              }));
  Widget button(String tip, IconData icon, VoidCallback action) =>
      IconButton(tooltip: tip, icon: Icon(icon, size: 19), onPressed: action);
  bool passes(Doc d) =>
      d.status == 'Ready' &&
      (cat == null || d.category == cat) &&
      (ext == null || type(d) == ext) &&
      (range == null ||
          (!d.added.isBefore(range!.start) &&
              d.added.isBefore(range!.end.add(const Duration(days: 1)))));
  Widget toolbar() => Wrap(
          spacing: 14,
          runSpacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            SizedBox(
                width: 210,
                child: TextField(
                    controller: search,
                    decoration: const InputDecoration(
                        isDense: true,
                        hintText: 'Find a topic or file',
                        prefixIcon: Icon(Icons.search, size: 19)),
                    onChanged: (s) {
                      setState(() {
                        query = s.trim().toLowerCase();
                        if (query.isNotEmpty) collapsed.clear();
                      });
                      scheduleFit();
                    })),
            filter(
                'All categories',
                cat,
                docs.values.map((d) => d.category).toSet().toList(),
                (v) => cat = v),
            filter('All file types', ext,
                docs.values.map(type).toSet().toList(), (v) => ext = v),
            filter(
                'Any similarity',
                minimum == 0 ? null : '≥ ${(minimum * 100).round()}%',
                ['≥ 40%', '≥ 60%', '≥ 80%'],
                (v) => minimum =
                    v == null ? 0 : int.parse(v.substring(2, 4)) / 100),
            TextButton.icon(
                onPressed: () async {
                  if (range != null) {
                    setState(() => range = null);
                    scheduleFit();
                    return;
                  }
                  final dates = await showDateRangePicker(
                      context: context,
                      firstDate: DateTime(1970),
                      lastDate: DateTime.now(),
                      initialDateRange: range);
                  if (mounted) {
                    setState(() => range = dates);
                    scheduleFit();
                  }
                },
                icon: Icon(range == null ? Icons.date_range : Icons.clear,
                    size: 17),
                label: Text(range == null ? 'Upload date' : 'Clear dates')),
            button('Connect documents', Icons.add_link, () => connect()),
            button(wide ? 'Exit fullscreen' : 'Fullscreen',
                wide ? Icons.fullscreen_exit : Icons.fullscreen, fullscreen),
            button('Refresh graph', Icons.refresh, () async {
              await c.loadDocuments();
              if (mounted) load();
            }),
          ]);
  Set<String> childrenOf(String id, List<Json> links) {
    final out = <String>{};
    for (final e in links.where((e) => e['a'] == id)) {
      final b = e['b'] as String;
      out.add(b);
      if (!docs.containsKey(b)) out.addAll(childrenOf(b, links));
    }
    return out;
  }

  @override
  Widget build(BuildContext context) {
    final all = nodes;
    if (!docs.values.any((d) => d.category == cat)) cat = null;
    if (!docs.values.any((d) => type(d) == ext)) ext = null;
    final ready = docs.values.where(passes).toList();
    final allowed = ready.map((d) => d.id).toSet();
    // A topic must still have two distinct visible documents after filtering.
    final members = <String, Set<String>>{};
    final links = <Json>[];
    for (final edge in edges) {
      final a = edge['a'] as String;
      final b = edge['b'] as String;
      if (!allowed.contains(b) || all[b]?['kind'] != 'doc') continue;
      if (all[a]?['kind'] == 'doc') {
        if (a != b &&
            allowed.contains(a) &&
            minimum == 0 &&
            edge['reason'] == 'Manual connection') links.add(edge);
        continue;
      }
      if (all[a]?['kind'] != 'topic' || (edge['score'] ?? 0) < minimum)
        continue;
      if ((members[a] ??= <String>{}).add(b)) links.add(edge);
    }
    links.removeWhere((e) => (members[e['a']]?.length ?? 2) < 2);
    final relatedCount = links
        .expand((e) => [e['a'], e['b']])
        .where(allowed.contains)
        .toSet()
        .length;
    final topics = links.map((e) => e['a']).toSet();
    links.addAll(edges.where(
        (e) => topics.contains(e['b']) && all[e['a']]?['kind'] == 'parent'));
    final linked = links.expand((e) => [e['a'], e['b']]).toSet();
    final unmatched = ready
        .where((d) =>
            !linked.contains(d.id) && d.name.toLowerCase().contains(query))
        .toList();
    final pending = docs.values.where((d) => d.status != 'Ready').toList();
    final panel = selected != null && linked.contains(selected)
        ? details(selected!, links)
        : null;
    final chart = LayoutBuilder(builder: (ctx, box) {
      final side = panel != null && box.maxWidth >= 870;
      return Column(children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
              child: SizedBox(
                  height: wide
                      ? math.max(360.0, MediaQuery.sizeOf(context).height - 125)
                      : 550,
                  child: graph(all, links))),
          if (side)
            SizedBox(
                width: 310,
                height: wide ? MediaQuery.sizeOf(context).height - 125 : 550,
                child: SingleChildScrollView(child: panel)),
        ]),
        if (panel != null && !side) panel
      ]);
    });
    final body = <Widget>[
      toolbar(),
      const SizedBox(height: 12),
      if (busy) const LinearProgressIndicator(),
      if (error != null)
        ListTile(
            title: Text(error!),
            trailing: TextButton(
                onPressed: () => load(), child: const Text('Retry'))),
      if (!busy && docs.isEmpty && error == null)
        Center(
            child: TextButton.icon(
                onPressed: widget.onUpload,
                icon: const Icon(Icons.upload_file),
                label: const Text('Upload your first document'))),
      for (final d in pending)
        ListTile(
            leading: Icon(d.status == 'Failed'
                ? Icons.error_outline
                : Icons.pending_outlined),
            title: Text(d.name),
            subtitle: Text(d.status == 'Failed'
                ? (d.processingError.isEmpty
                    ? 'Processing failed'
                    : d.processingError)
                : d.status),
            trailing: d.status == 'Failed'
                ? TextButton(
                    onPressed: busy ? null : () => load(null, d.id),
                    child: const Text('Retry Processing'))
                : null,
            onTap: () => open(d)),
      if (links.isNotEmpty) ...[
        const SizedBox(height: 16),
        Text('Related documents ($relatedCount)',
            style: Theme.of(context).textTheme.titleMedium),
        const SizedBox(height: 10),
        chart,
      ] else if (!busy && error == null && ready.isNotEmpty)
        const Padding(
            padding: EdgeInsets.symmetric(vertical: 18),
            child: Text(
                'No shared topics in this view. A graph appears when two or more documents are related.')),
      if (ready.isEmpty && docs.isNotEmpty && pending.length != docs.length)
        const Text('No documents match these filters.'),
      if (unmatched.isNotEmpty && error == null && !busy) ...[
        const SizedBox(height: 20),
        Text('No related documents (${unmatched.length})',
            style: Theme.of(context).textTheme.titleMedium),
        const Text('These files have no matching document in this view.'),
        const SizedBox(height: 8),
        for (final d in unmatched)
          ListTile(
              leading: const Icon(Icons.description_outlined, color: teal),
              title: Text(d.name),
              subtitle: Text(d.category),
              onTap: () => open(d),
              trailing: button(
                  'Connect manually', Icons.add_link, () => connect(d.id))),
      ],
    ];
    if (wide)
      return Scaffold(
          body: SafeArea(
              child:
                  ListView(padding: const EdgeInsets.all(12), children: body)));
    return PageShell(
        title: 'Life Canvas',
        description:
            'Explore shared topics in your documents. Select a circle to see its sources.',
        content: body);
  }

  Widget graph(Map<String, Json> all, List<Json> links) {
    final visible = links
        .where((e) =>
            !collapsed.contains(e['a']) &&
            !links.any((p) => p['b'] == e['a'] && collapsed.contains(p['a'])))
        .toList();
    final ids = <String>{
      for (final e in visible) ...[e['a'], e['b']],
      for (final e in links)
        if (collapsed.contains(e['a']) &&
            !links.any((p) => p['b'] == e['a'] && collapsed.contains(p['a'])))
          e['a']
    };
    final roots = ids.where((id) => !visible.any((e) => e['b'] == id)).toList();
    final pos = <String, Offset>{}, colors = <String, Color>{};
    double y = 65;
    int index = 0;
    double place(String id, Color color) {
      if (pos.containsKey(id)) return pos[id]!.dy;
      final kind = all[id]!['kind'];
      final kids = visible
          .where((e) => e['a'] == id)
          .map((e) => e['b'] as String)
          .where((k) => !pos.containsKey(k))
          .toList();
      final start = y;
      if (kind == 'doc' || kids.isEmpty) y += kind == 'doc' ? 92 : 156;
      final ys = [for (final k in kids) place(k, color)];
      final cy = math.max(
          kind == 'parent' ? 90.0 : 65.0,
          ys.isEmpty
              ? start + (kind == 'doc' ? 0 : 20)
              : (ys.first + ys.last) / 2);
      if (kind != 'doc') y = math.max(y, start + 158);
      pos[id] = Offset(
          kind == 'parent'
              ? 110
              : kind == 'topic'
                  ? 365
                  : visible.any((e) => e['b'] == id && docs.containsKey(e['a']))
                      ? 925
                      : 650,
          cy);
      colors[id] = color;
      return cy;
    }

    for (final r in roots) {
      place(r, shades[index++ % shades.length]);
      y += 18;
    }
    for (final id in ids) {
      if (!pos.containsKey(id)) place(id, shades.first);
    }
    if (!ids.any((i) => all[i]?['kind'] == 'parent'))
      pos.updateAll((k, v) => v - const Offset(245, 0));
    final points = <String, Offset>{};
    Rect bounds(String id, Offset point) {
      final size = docs.containsKey(id)
          ? const Size(236, 82)
          : Size.square(all[id]?['kind'] == 'parent' ? 162 : 134);
      return Rect.fromCenter(
          center: point, width: size.width, height: size.height);
    }

    final occupied = <Rect>[];
    for (final id in [
      ...pos.keys.where(moving.containsKey),
      ...pos.keys.where((id) => !moving.containsKey(id))
    ]) {
      var point = moving[id] ?? pos[id]!;
      var rect = bounds(id, point);
      for (final other in occupied.toList()
        ..sort((a, b) => a.top.compareTo(b.top))) {
        if (rect.overlaps(other)) {
          point = Offset(point.dx, other.bottom + rect.height / 2);
          rect = bounds(id, point);
        }
      }
      occupied.add(rect);
      points[id] = point;
    }
    world = Size(
        points.values.fold<double>(400, (x, p) => math.max(x, p.dx + 140)),
        points.values.fold<double>(180, (y, p) => math.max(y, p.dy + 100)));
    final matches = ids
        .where((id) => query.isNotEmpty
            ? ('${label(id)} ${docs[id]?.originalName ?? ''}')
                .toLowerCase()
                .contains(query)
            : selected == id)
        .toSet();
    final lit = {...matches};
    for (final id in matches) {
      if (!docs.containsKey(id)) lit.addAll(childrenOf(id, visible));
      for (final e in visible) {
        if (e['b'] == id) {
          lit.add(e['a']);
          if (docs.containsKey(id) && !docs.containsKey(e['a']))
            lit.addAll(childrenOf(e['a'], visible));
        }
        if (e['a'] == id) lit.add(e['b']);
      }
    }
    final active = query.isNotEmpty || matches.isNotEmpty;
    return LayoutBuilder(builder: (context, box) {
      if (viewport != box.biggest) {
        viewport = box.biggest;
        scheduleFit();
      }
      return ClipRRect(
          borderRadius: BorderRadius.circular(18),
          child: ColoredBox(
              color: const Color(0xffF5FAF9),
              child: Stack(fit: StackFit.expand, children: [
                CustomPaint(painter: _Dots()),
                if (points.isEmpty)
                  Center(
                      child: Text(
                          busy
                              ? 'Analyzing documents…'
                              : 'No shared topics in this view',
                          style: const TextStyle(
                              color: teal, fontWeight: FontWeight.w600)))
                else
                  InteractiveViewer(
                      transformationController: transform,
                      constrained: false,
                      boundaryMargin: const EdgeInsets.all(double.infinity),
                      minScale: .001,
                      maxScale: 3,
                      child: SizedBox(
                          width: world.width,
                          height: world.height,
                          child: AnimatedSwitcher(
                              duration: const Duration(milliseconds: 200),
                              child: Stack(
                                  key: ValueKey(collapsed.join(',')),
                                  clipBehavior: Clip.none,
                                  children: [
                                    Positioned.fill(
                                        child: CustomPaint(
                                            painter: _Wires(
                                                points, visible, lit, active))),
                                    for (final id in points.keys)
                                      Builder(
                                          key: ValueKey(id),
                                          builder: (ctx) {
                                            final doc = docs[id];
                                            final parent =
                                                all[id]!['kind'] == 'parent';
                                            final w = doc != null
                                                ? 218.0
                                                : parent
                                                    ? 146.0
                                                    : 118.0;
                                            final h = doc != null ? 66.0 : w;
                                            final p = points[id]!;
                                            final chosen = matches.contains(id);
                                            return Positioned(
                                                left: p.dx - w / 2,
                                                top: p.dy - h / 2,
                                                width: w,
                                                height: h,
                                                child: TweenAnimationBuilder<
                                                        double>(
                                                    duration: const Duration(
                                                        milliseconds: 220),
                                                    tween: Tween(
                                                        begin: .75, end: 1),
                                                    builder: (_, v, child) =>
                                                        Transform.scale(
                                                            scale: v,
                                                            child: child),
                                                    child: AnimatedOpacity(
                                                        duration: const Duration(
                                                            milliseconds: 180),
                                                        opacity: active &&
                                                                !lit.contains(
                                                                    id)
                                                            ? 0.32
                                                            : 1,
                                                        child: GestureDetector(
                                                            onTap: () =>
                                                                setState(() =>
                                                                    selected =
                                                                        id),
                                                            onPanUpdate: (d) {
                                                              final point =
                                                                  (moving[id] ??
                                                                          p) +
                                                                      d.delta;
                                                              setState(() => moving[
                                                                      id] =
                                                                  Offset(
                                                                      math.max(
                                                                          w / 2 +
                                                                              4,
                                                                          point
                                                                              .dx),
                                                                      math.max(
                                                                          h / 2 +
                                                                              4,
                                                                          point
                                                                              .dy)));
                                                            },
                                                            onPanEnd: (_) {
                                                              final v =
                                                                  points[id];
                                                              if (v != null)
                                                                load({
                                                                  'action':
                                                                      'move',
                                                                  'id': id,
                                                                  'value': [
                                                                    v.dx,
                                                                    v.dy
                                                                  ]
                                                                });
                                                            },
                                                            child: Tooltip(
                                                                message: label(id),
                                                                child: Container(
                                                                    padding: const EdgeInsets.all(10),
                                                                    decoration: BoxDecoration(
                                                                        color: doc == null ? colors[id] : Colors.white,
                                                                        shape: doc == null ? BoxShape.circle : BoxShape.rectangle,
                                                                        borderRadius: doc == null ? null : BorderRadius.circular(13),
                                                                        border: Border.all(
                                                                            color: chosen
                                                                                ? teal
                                                                                : doc == null
                                                                                    ? Colors.white
                                                                                    : colors[id]!,
                                                                            width: chosen ? 3 : 2),
                                                                        boxShadow: const [BoxShadow(color: Color(0x13003436), blurRadius: 9, offset: Offset(0, 3))]),
                                                                    child: doc == null
                                                                        ? Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                                                                            Flexible(child: Text(label(id), textAlign: TextAlign.center, maxLines: 3, overflow: TextOverflow.ellipsis, style: TextStyle(color: const Color(0xff133D41), fontSize: parent ? 16 : 14, fontWeight: FontWeight.bold))),
                                                                            Text('${childrenOf(id, links).where(docs.containsKey).length} files  ${collapsed.contains(id) ? "+" : "−"}',
                                                                                style: const TextStyle(fontSize: 11, color: teal))
                                                                          ])
                                                                        : Row(children: [
                                                                            Icon(type(doc) == 'PDF' ? Icons.picture_as_pdf_outlined : Icons.description_outlined,
                                                                                color: teal),
                                                                            const SizedBox(width: 9),
                                                                            Expanded(child: Text(doc.originalName.isEmpty ? doc.name : doc.originalName, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: Color(0xff193C40))))
                                                                          ])))))));
                                          }),
                                  ])))),
                if (points.length > 7)
                  Positioned(
                      right: 12,
                      top: 12,
                      child: AnimatedBuilder(
                          animation: transform,
                          builder: (_, __) => CustomPaint(
                              size: const Size(136, 88),
                              painter: _Mini(
                                  points,
                                  world,
                                  transform.toScene(Offset.zero) &
                                      (viewport /
                                          transform.value
                                              .getMaxScaleOnAxis()))))),
                if (query.isNotEmpty)
                  Positioned(
                      left: 12,
                      top: 12,
                      child: Text('${matches.length} matches',
                          style: const TextStyle(color: teal))),
                Positioned(
                    bottom: 12,
                    left: 12,
                    child: Material(
                        color: Colors.white,
                        elevation: 2,
                        borderRadius: BorderRadius.circular(14),
                        child: Row(mainAxisSize: MainAxisSize.min, children: [
                          button('Zoom out', Icons.remove, () => zoom(.8)),
                          button('Zoom in', Icons.add, () => zoom(1.25)),
                          button('Fit graph', Icons.fit_screen, fit),
                          button('Reset layout', Icons.restart_alt, () {
                            collapsed.clear();
                            load({'action': 'reset'});
                          }),
                        ]))),
              ])));
    });
  }

  Widget details(String id, List<Json> links) {
    final doc = docs[id];
    final related = <String>{};
    final why = <String, String>{};
    final items = doc == null ? childrenOf(id, links) : <String>{};
    for (final e in links) {
      if (doc == null) {
        if (items.contains(e['b']) && docs.containsKey(e['b']))
          related.add(e['b']);
        continue;
      }
      if (e['a'] == id && docs.containsKey(e['b'])) {
        related.add(e['b']);
        why[e['b']] = 'Manual connection';
      }
      if (e['b'] != id) continue;
      if (docs.containsKey(e['a'])) {
        related.add(e['a']);
        why[e['a']] = 'Manual connection';
        continue;
      }
      for (final other
          in links.where((v) => v['a'] == e['a'] && v['b'] != id)) {
        related.add(other['b']);
        why[other['b']] = 'Both discuss ${label(e["a"])}.';
      }
    }
    final info = data['details']?[id] ?? {};
    final words = <String>{
      for (final d in related)
        ...List<String>.from(data['details']?[d]?['keywords'] ?? [])
    };
    return Padding(
        padding: const EdgeInsets.all(16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(
                child: Text(label(id),
                    style: const TextStyle(
                        fontSize: 18, fontWeight: FontWeight.bold))),
            button('Close', Icons.close, () => setState(() => selected = null))
          ]),
          if (doc == null) ...[
            Text('${related.length} documents',
                style: const TextStyle(color: teal)),
            Text(
                'These sources cover ${label(id)}${words.isEmpty ? "" : ", including ${words.take(5).join(", ")}"}.'),
            Wrap(children: [
              TextButton(
                  onPressed: () => toggle(id),
                  child: Text(collapsed.contains(id) ? 'Expand' : 'Collapse')),
              TextButton(
                  onPressed: () => rename(id), child: const Text('Rename'))
            ]),
            for (final k in items.where((k) => !docs.containsKey(k)))
              ActionChip(
                  label: Text('Subtopic · ${label(k)}'),
                  onPressed: () => setState(() => selected = k)),
          ] else ...[
            Text('Document Library / ${doc.category}'),
            Text(
                '${doc.added.toLocal().toString().split(" ").first} · ${type(doc)}'),
            const Divider(),
            const Text('Text preview',
                style: TextStyle(fontWeight: FontWeight.bold)),
            Text(info['excerpt'] ?? doc.text,
                maxLines: 6, overflow: TextOverflow.ellipsis),
            if (doc.summary.isNotEmpty) ...[
              const Divider(),
              const Text('Summary',
                  style: TextStyle(fontWeight: FontWeight.bold)),
              Text(doc.summary, maxLines: 7, overflow: TextOverflow.ellipsis)
            ],
            Text((info['keywords'] as List? ?? []).join(' · '),
                style: const TextStyle(color: teal)),
            for (final e in links
                .where((e) => e['b'] == id && !docs.containsKey(e['a'])))
              Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Text(
                      '${e["reason"]} · ${label(e["a"])}\nEmbedding similarity ${((e["score"] as num) * 100).toStringAsFixed(1)}% · ${e["evidence"].join(", ")}')),
            FilledButton.icon(
                onPressed: () => open(doc),
                icon: const Icon(Icons.open_in_new),
                label: const Text('Open Document')),
            TextButton(
                onPressed: () {
                  if (wide) Navigator.pop(context);
                  c.go('AI Assistant');
                  c.askAssistant(
                      'What are the main points of the document "${doc.name}"? Use only this document and cite it.');
                },
                child: const Text('Ask AI about this document')),
            TextButton.icon(
                onPressed: () => connect(id),
                icon: const Icon(Icons.add_link),
                label: const Text('Connect document')),
          ],
          const Divider(),
          const Text('Related documents',
              style: TextStyle(fontWeight: FontWeight.bold)),
          for (final k in related)
            ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(label(k)),
                subtitle: Text(why[k] ?? 'Shared topic'),
                onTap: () => setState(() => selected = k),
                trailing: doc == null
                    ? null
                    : button(
                        'Disconnect',
                        Icons.link_off,
                        () => load({
                              'action': 'link',
                              'id': id,
                              'target': k,
                              'value': false
                            }))),
        ]));
  }
}

class _Dots extends CustomPainter {
  @override
  void paint(Canvas c, Size s) {
    final p = Paint()..color = const Color(0xffD5E6E3);
    for (double x = 10; x < s.width; x += 20)
      for (double y = 10; y < s.height; y += 20)
        c.drawCircle(Offset(x, y), 1, p);
  }

  @override
  bool shouldRepaint(_Dots old) => false;
}

class _Wires extends CustomPainter {
  final Map<String, Offset> points;
  final List<Json> edges;
  final Set<String> lit;
  final bool active;
  _Wires(this.points, this.edges, this.lit, this.active);
  @override
  void paint(Canvas c, Size s) {
    for (final e in edges) {
      final a = points[e['a']]!, b = points[e['b']]!;
      final x = (a.dx + b.dx) / 2;
      final hot = lit.contains(e['a']) && lit.contains(e['b']);
      c.drawPath(
          Path()
            ..moveTo(a.dx, a.dy)
            ..cubicTo(x, a.dy, x, b.dy, b.dx, b.dy),
          Paint()
            ..style = PaintingStyle.stroke
            ..strokeWidth = hot ? 3 : 2
            ..color = hot
                ? teal
                : active
                    ? const Color(0xffDFEAE9)
                    : const Color(0xff91BFB9));
    }
  }

  @override
  bool shouldRepaint(_Wires old) => true;
}

class _Mini extends CustomPainter {
  final Map<String, Offset> points;
  final Size world;
  final Rect view;
  _Mini(this.points, this.world, this.view);
  @override
  void paint(Canvas c, Size size) {
    c.clipRect(Offset.zero & size);
    c.drawColor(Colors.white, BlendMode.srcOver);
    final x = size.width / world.width, y = size.height / world.height;
    for (final p in points.values)
      c.drawCircle(Offset(p.dx * x, p.dy * y), 2, Paint()..color = teal);
    c.drawRect(
        Rect.fromLTRB(
            view.left * x, view.top * y, view.right * x, view.bottom * y),
        Paint()
          ..color = teal
          ..style = PaintingStyle.stroke);
  }

  @override
  bool shouldRepaint(_Mini old) => true;
}
