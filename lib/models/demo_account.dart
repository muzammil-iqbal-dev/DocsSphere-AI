/// Demo admin account model for the Admin management panel.
class DemoAccount {
  DemoAccount(
    this.name,
    this.email,
    this.status,
    this.created,
    this.last, {
    this.id,
    this.docCount = 0,
    this.documents = const [],
  });

  final String name;
  final String email;
  String status;
  final DateTime created;
  final String last;
  final String? id;
  final int docCount;
  final List<Map<String, dynamic>> documents;
}
