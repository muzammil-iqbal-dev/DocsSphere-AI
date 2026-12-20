import 'package:flutter/material.dart';
import '../../widgets/app_components.dart';
import '../../widgets/page_shell.dart';
import '../../workspace/workspace_controller.dart';

/// Owner-facing screen to submit a technical or support issue directly to Administrators.
class ReportIssueScreen extends StatefulWidget {
  final WorkspaceController controller;

  const ReportIssueScreen({super.key, required this.controller});

  @override
  State<ReportIssueScreen> createState() => _ReportIssueScreenState();
}

class _ReportIssueScreenState extends State<ReportIssueScreen> {
  final _titleCtrl = TextEditingController();
  final _detailCtrl = TextEditingController();
  String _service = 'Document Upload & Preview';
  bool _submitting = false;
  bool _submitted = false;

  static const _services = [
    'Document Upload & Preview',
    'OCR & Text Extraction',
    'Smart Search',
    'AI Assistant',
    'Account & Security',
    'Other',
  ];

  @override
  void dispose() {
    _titleCtrl.dispose();
    _detailCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final title = _titleCtrl.text.trim();
    final detail = _detailCtrl.text.trim();
    if (title.isEmpty || detail.isEmpty) {
      widget.controller
          .toast('Please fill in both title and description.', error: true);
      return;
    }
    setState(() => _submitting = true);
    final ok =
        await widget.controller.submitIssueReport(_service, title, detail);
    if (!mounted) return;
    setState(() {
      _submitting = false;
      if (ok) {
        _submitted = true;
        _titleCtrl.clear();
        _detailCtrl.clear();
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return PageShell(
      title: 'Report an Issue',
      description:
          'Tell the administrator what went wrong and which feature was affected.',
      content: [
        const NoticeBanner(
          message:
              'Privacy notice: Do not paste private document text or passwords. Only the issue details below are visible to Administrators.',
          isSuccess: false,
        ),
        if (_submitted) ...[
          const SizedBox(height: 12),
          const NoticeBanner(
            message:
                'Your report has been submitted and is now visible in Admin Reported Issues.',
            isSuccess: true,
          ),
        ],
        const SizedBox(height: 16),
        AppCard(
          padding: const EdgeInsets.all(24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              DropdownButtonFormField<String>(
                isExpanded: true,
                initialValue: _service,
                decoration: const InputDecoration(
                  labelText: 'Affected Feature / Service',
                  border: OutlineInputBorder(),
                ),
                items: _services
                    .map((s) => DropdownMenuItem(value: s, child: Text(s)))
                    .toList(),
                onChanged: (v) =>
                    setState(() => _service = v ?? _services.first),
              ),
              const SizedBox(height: 16),
              TextField(
                controller: _titleCtrl,
                maxLength: 80,
                decoration: const InputDecoration(
                  labelText: 'Issue Title',
                  hintText: 'e.g. Preview image stuck loading on PPTX',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 14),
              TextField(
                controller: _detailCtrl,
                minLines: 4,
                maxLines: 8,
                maxLength: 500,
                decoration: const InputDecoration(
                  labelText: 'Description',
                  hintText: 'Describe what happened and what you expected...',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 16),
              Align(
                alignment: Alignment.centerRight,
                child: FilledButton.icon(
                  onPressed: _submitting ? null : _submit,
                  icon: _submitting
                      ? const SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(
                              strokeWidth: 2, color: Colors.white),
                        )
                      : const Icon(Icons.send_outlined, size: 18),
                  label: Text(_submitting ? 'Submitting...' : 'Submit Report'),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
