import 'dart:convert';
import 'dart:async';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:file_picker/file_picker.dart';
import 'dart:typed_data';
import '../models/doc.dart';
import '../services/api_config.dart';
import '../services/document_service.dart';

class DocumentPreview extends StatefulWidget {
  const DocumentPreview(
      {super.key,
      required this.doc,
      required this.token,
      required this.onChanged});
  final Doc doc;
  final String? token;
  final ValueChanged<Doc> onChanged;

  @override
  State<DocumentPreview> createState() => _DocumentPreviewState();
}

class _DocumentPreviewState extends State<DocumentPreview> {
  int page = 1;
  bool saving = false;
  String? error;
  Timer? previewPoll;
  int previewPollAttempts = 0;

  @override
  void initState() {
    super.initState();
    _pollPreviewStatus();
  }

  @override
  void didUpdateWidget(covariant DocumentPreview oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.doc.previewStatus == 'pending') {
      _pollPreviewStatus();
    } else {
      previewPoll?.cancel();
    }
  }

  void _pollPreviewStatus() {
    if (previewPoll != null ||
        widget.doc.previewStatus != 'pending' ||
        widget.token == null) {
      return;
    }
    previewPoll = Timer.periodic(const Duration(seconds: 2), (_) async {
      try {
        final updated =
            await DocumentService.fetchDocument(widget.doc.id, widget.token!);
        if (!mounted) {
          return;
        }
        if (updated.previewStatus != 'pending') {
          previewPoll?.cancel();
          previewPoll = null;
          widget.onChanged(updated);
          setState(() {});
        }
      } catch (_) {
        previewPollAttempts++;
        if (previewPollAttempts >= 15 && mounted) {
          previewPoll?.cancel();
          previewPoll = null;
          setState(() => error =
              'Could not check preview status. Use Refresh extracted text to retry.');
        }
      }
    });
  }

  String _cleanText(String raw) => raw
      .replaceAll(RegExp(r'<[^>]*>'), ' ')
      .replaceAll(RegExp(r'<\/?[A-Za-z][^>]*'), ' ')
      .replaceAll(RegExp(r'[ \t]{2,}'), ' ')
      .trim();

  @override
  void dispose() {
    previewPoll?.cancel();
    super.dispose();
  }

  String get imageUrl =>
      '${ApiConfig.baseUrl}/documents/${widget.doc.id}/pages/$page/image?size=full';
  Map<String, dynamic>? get currentPage => widget.doc.pages
      .cast<Map<String, dynamic>?>()
      .firstWhere((p) => (p?['index'] as num?)?.toInt() == page,
          orElse: () => null);

  Future<void> _edit() async {
    final text = TextEditingController(
        text: _cleanText(
            (currentPage?['text'] ?? (page == 1 ? widget.doc.text : ''))
                .toString()));
    final value = await showDialog<String>(
        context: context,
        builder: (context) => AlertDialog(
              title: Text('Edit extracted text · page $page'),
              content: SizedBox(
                  width: 600,
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    const Align(
                        alignment: Alignment.centerLeft,
                        child: Text(
                            'Change the readable words below. This updates search and the assistant, but does not change the slide design.')),
                    const SizedBox(height: 12),
                    TextField(
                        controller: text,
                        minLines: 8,
                        maxLines: 16,
                        decoration: const InputDecoration(
                            labelText: 'Page text',
                            helperText:
                                'For layout changes, edit the original PowerPoint and replace the file.',
                            border: OutlineInputBorder()))
                  ])),
              actions: [
                TextButton(
                    onPressed: () => Navigator.pop(context),
                    child: const Text('Cancel')),
                FilledButton(
                    onPressed: () => Navigator.pop(context, text.text),
                    child: const Text('Save page'))
              ],
            ));
    if (value == null || widget.token == null) {
      return;
    }
    setState(() {
      saving = true;
      error = null;
    });
    try {
      final response = await http.put(
          Uri.parse(
              '${ApiConfig.baseUrl}/documents/${widget.doc.id}/pages/$page/text'),
          headers: {
            'Authorization': 'Bearer ${widget.token}',
            'Content-Type': 'application/json'
          },
          body: jsonEncode({'text': value}));
      final data = jsonDecode(response.body) as Map<String, dynamic>;
      if (response.statusCode != 200) {
        throw Exception(data['message'] ?? 'Could not save text');
      }
      final updated = Doc.fromJson(data['document'] as Map<String, dynamic>);
      widget.onChanged(updated);
    } catch (e) {
      setState(() => error = e.toString());
    } finally {
      if (mounted) {
        setState(() => saving = false);
      }
    }
  }

  Future<void> _replaceFile() async {
    final selected = await FilePicker.pickFiles(
        allowMultiple: false,
        withData: true,
        type: FileType.custom,
        allowedExtensions: [
          'pdf',
          'png',
          'jpg',
          'jpeg',
          'webp',
          'tiff',
          'txt',
          'docx',
          'pptx',
          'xlsx'
        ]);
    if (selected == null ||
        selected.files.single.bytes == null ||
        widget.token == null) {
      return;
    }
    setState(() {
      saving = true;
      error = null;
    });
    try {
      final request = http.MultipartRequest('PUT',
          Uri.parse('${ApiConfig.baseUrl}/documents/${widget.doc.id}/replace'))
        ..headers['Authorization'] = 'Bearer ${widget.token}';
      request.files.add(http.MultipartFile.fromBytes(
          'file', selected.files.single.bytes!,
          filename: selected.files.single.name));
      final response = await http.Response.fromStream(await request.send());
      final data = jsonDecode(response.body) as Map<String, dynamic>;
      if (response.statusCode != 200) {
        throw Exception(data['message'] ?? 'Could not replace file');
      }
      widget.onChanged(Doc.fromJson(data['document'] as Map<String, dynamic>));
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
            content: Text('Original replaced; preview is preparing.')));
      }
    } catch (e) {
      setState(() => error = e.toString());
    } finally {
      if (mounted) {
        setState(() => saving = false);
      }
    }
  }

  Future<void> _downloadOriginal() async {
    if (widget.token == null) {
      return;
    }
    try {
      final response = await http.get(
          Uri.parse('${ApiConfig.baseUrl}/documents/${widget.doc.id}/file'),
          headers: {'Authorization': 'Bearer ${widget.token}'});
      if (response.statusCode != 200) {
        throw Exception('Original file download failed.');
      }
      final target = await FilePicker.saveFile(
          fileName: widget.doc.originalName.isEmpty
              ? widget.doc.name
              : widget.doc.originalName,
          bytes: Uint8List.fromList(response.bodyBytes));
      if (target == null) {
        return;
      }
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Original saved to $target')));
      }
    } catch (e) {
      if (mounted) {
        setState(() => error = e.toString());
      }
    }
  }

  Future<void> _refreshExtractedText() async {
    if (widget.token == null) return;
    setState(() {
      saving = true;
      error = null;
    });
    try {
      final response = await http.post(
        Uri.parse('${ApiConfig.baseUrl}/documents/${widget.doc.id}/reprocess'),
        headers: {'Authorization': 'Bearer ${widget.token}'},
      );
      final data = jsonDecode(response.body) as Map<String, dynamic>;
      if (response.statusCode != 200) {
        throw Exception(data['message'] ?? 'Could not refresh document text');
      }
      final updated = Doc.fromJson(data['document'] as Map<String, dynamic>);
      widget.onChanged(updated);
      previewPollAttempts = 0;
      _pollPreviewStatus();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
            content: Text('Text refreshed from the original file.')));
      }
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  Widget _structuredPage() {
    final blocks = (currentPage?['blocks'] as List<dynamic>? ?? []);
    if (blocks.isEmpty) {
      return SelectableText(_cleanText((currentPage?['text'] ??
              (page == 1 ? widget.doc.text : 'No extracted text on this page.'))
          .toString()));
    }
    return ListView(
        shrinkWrap: true,
        children: blocks.map((dynamic item) {
          final block = item as Map<String, dynamic>;
          final kind = block['type'];
          if (kind == 'table') {
            final rows = (block['rows'] as List<dynamic>? ?? [])
                .map((r) => (r as List<dynamic>)
                    .map((c) => DataCell(Text(_cleanText(c.toString()))))
                    .toList())
                .toList();
            if (rows.isNotEmpty) {
              return SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: DataTable(
                      columns: List.generate(rows.first.length,
                          (i) => DataColumn(label: Text(''))),
                      rows: rows.map((r) => DataRow(cells: r)).toList()));
            }
          }
          final text = _cleanText((block['text'] ?? '').toString());
          return Padding(
              padding: const EdgeInsets.symmetric(vertical: 5),
              child: Text(kind == 'bullet' ? '•  $text' : text,
                  style: TextStyle(
                      fontSize: kind == 'heading' ? 18 : 14,
                      fontWeight: kind == 'heading'
                          ? FontWeight.bold
                          : FontWeight.normal)));
        }).toList());
  }

  @override
  Widget build(BuildContext context) {
    final count = widget.doc.pageCount.clamp(1, 100);
    final editor =
        Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [
        Expanded(
            child: Text('Extracted text · page $page of $count',
                style: const TextStyle(fontWeight: FontWeight.w700))),
        Wrap(spacing: 4, children: [
          TextButton.icon(
              onPressed: saving ? null : _edit,
              icon: const Icon(Icons.edit_outlined),
              label: Text(saving ? 'Saving…' : 'Edit page text')),
          TextButton.icon(
              onPressed: saving ? null : _refreshExtractedText,
              icon: const Icon(Icons.refresh),
              label: const Text('Refresh extracted text'))
        ])
      ]),
      if (widget.doc.previewStatus == 'failed')
        const Align(
            alignment: Alignment.centerLeft,
            child: Text(
                'Page image preview is unavailable. The extracted text below is still editable.',
                style: TextStyle(fontSize: 12, color: Colors.deepOrange)))
      else if (error != null)
        Text(error!, style: const TextStyle(color: Colors.red)),
      const SizedBox(height: 8),
      Expanded(child: _structuredPage()),
      const SizedBox(height: 8),
      const Text(
          'Text edits update search and assistant results. Edit the original file and replace it to change layout.',
          style: TextStyle(fontSize: 12)),
    ]);
    final original = Column(children: [
      Expanded(
          child: widget.doc.previewStatus == 'pending'
              ? const Center(
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                  CircularProgressIndicator(),
                  SizedBox(height: 10),
                  Text('Preparing preview…')
                ]))
              : InteractiveViewer(
                  minScale: .7,
                  maxScale: 4,
                  child: Center(
                      child: Image.network(imageUrl,
                          headers: widget.token == null
                              ? {}
                              : {'Authorization': 'Bearer ${widget.token}'},
                          fit: BoxFit.contain,
                          errorBuilder: (_, __, ___) => _structuredPage())))),
      SizedBox(
          height: 76,
          child: ListView.builder(
              scrollDirection: Axis.horizontal,
              itemCount: count,
              itemBuilder: (context, i) => Padding(
                  padding: const EdgeInsets.all(4),
                  child: InkWell(
                      onTap: () => setState(() => page = i + 1),
                      child: Container(
                          width: 58,
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                              border: Border.all(
                                  color: page == i + 1
                                      ? Theme.of(context).colorScheme.primary
                                      : Colors.grey),
                              borderRadius: BorderRadius.circular(6)),
                          child: Stack(fit: StackFit.expand, children: [
                            Image.network(
                              '${ApiConfig.baseUrl}/documents/${widget.doc.id}/pages/${i + 1}/image?size=thumb',
                              headers: widget.token == null
                                  ? {}
                                  : {'Authorization': 'Bearer ${widget.token}'},
                              fit: BoxFit.cover,
                              errorBuilder: (_, __, ___) => const Icon(
                                  Icons.description_outlined,
                                  size: 22),
                            ),
                            Align(
                                alignment: Alignment.bottomRight,
                                child: Container(
                                    color: Colors.black54,
                                    padding: const EdgeInsets.symmetric(
                                        horizontal: 4),
                                    child: Text('${i + 1}',
                                        style: const TextStyle(
                                            color: Colors.white,
                                            fontSize: 10)))),
                          ]))))))
    ]);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text('Original page and extracted text',
                style: Theme.of(context).textTheme.titleMedium),
            Wrap(spacing: 6, children: [
              TextButton.icon(
                  onPressed: _downloadOriginal,
                  icon: const Icon(Icons.download_outlined),
                  label: const Text('Download original')),
              TextButton.icon(
                  onPressed: saving ? null : _replaceFile,
                  icon: const Icon(Icons.find_replace),
                  label: const Text('Replace file'))
            ])
          ]),
      const SizedBox(height: 10),
      SizedBox(
          height: 440,
          child: LayoutBuilder(
              builder: (context, constraints) => constraints.maxWidth < 650
                  ? Column(children: [
                      Expanded(child: original),
                      const Divider(),
                      Expanded(child: editor)
                    ])
                  : Row(children: [
                      Expanded(child: original),
                      const VerticalDivider(),
                      Expanded(child: editor)
                    ]))),
    ]);
  }
}
