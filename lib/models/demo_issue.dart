/// A reported system issue/error visible in the Admin panel.
class DemoIssue {
  DemoIssue(
    this.title,
    this.type,
    this.service,
    this.status,
    this.time,
    this.detail, {
    this.note = '',
    this.id,
  });
  final String? id;
  final String title;
  final String type;
  final String service;
  String status;
  final String time;
  final String detail;
  String note;

  factory DemoIssue.fromJson(Map<String, dynamic> json) => DemoIssue(
        json['type']?.toString() ?? 'System issue',
        json['type']?.toString() ?? 'Error',
        json['service']?.toString() ?? 'Application',
        json['status']?.toString() ?? 'New',
        DateTime.tryParse(json['createdAt']?.toString() ?? '')?.toLocal().toString() ?? 'Recently',
        json['detail']?.toString() ?? 'No additional diagnostic details.',
        note: json['note']?.toString() ?? '',
        id: json['_id']?.toString() ?? json['id']?.toString(),
      );
}
