/// Document model representing a single user document in DocSphereAI.
class Doc {
  Doc(
    this.name,
    this.category,
    this.type,
    this.status,
    this.added, {
    this.expiry,
    this.text = '',
    this.summary = '',
    this.subjectArea = '',
    this.topics = const [],
    this.concepts = const [],
    this.author = '',
    this.favorite = false,
    this.pinned = false,
    this.hidden = false,
    this.deleted = false,
    this.id = '',
    this.ocrConfidence = 0,
    this.size = 0,
    this.originalName = '',
    this.mimeType = '',
    this.pages = const [],
    this.pageCount = 1,
    this.previewStatus = 'pending',
    this.processingStage = '',
    this.processingError = '',
    this.sourcePath = '',
  });

  String name;
  String category;
  String type;
  String status;
  final DateTime added;
  DateTime? expiry;
  String text;
  String summary;
  String subjectArea;
  List<String> topics;
  List<String> concepts;
  String author;
  bool favorite;
  bool pinned;
  bool hidden;
  bool deleted;
  String id;
  num ocrConfidence;
  int size;
  String originalName;
  String mimeType;
  List<Map<String, dynamic>> pages;
  int pageCount;
  String previewStatus;
  String processingStage;
  String processingError;
  String sourcePath;

  bool get isImage {
    if (mimeType.toLowerCase().startsWith('image/')) return true;
    final target =
        (originalName.isNotEmpty ? originalName : name).toLowerCase();
    return target.endsWith('.jpg') ||
        target.endsWith('.jpeg') ||
        target.endsWith('.png') ||
        target.endsWith('.webp') ||
        target.endsWith('.gif') ||
        target.endsWith('.bmp');
  }

  factory Doc.fromJson(Map<String, dynamic> json) {
    DateTime parseDate(dynamic val) {
      if (val == null) return DateTime.now();
      if (val is DateTime) return val;
      return DateTime.tryParse(val.toString()) ?? DateTime.now();
    }

    DateTime? parseNullableDate(dynamic val) {
      if (val == null) return null;
      if (val is DateTime) return val;
      return DateTime.tryParse(val.toString());
    }

    return Doc(
      (json['name'] ?? 'Untitled Document').toString(),
      (json['category'] ?? 'Other').toString(),
      (json['type'] ?? 'Document').toString(),
      (json['status'] ?? 'Ready').toString(),
      parseDate(json['createdAt'] ?? json['added']),
      expiry: parseNullableDate(json['expiry']),
      text: (json['text'] ?? '').toString(),
      summary: (json['summary'] ?? '').toString(),
      subjectArea: (json['subjectArea'] ?? '').toString(),
      topics: (json['topics'] as List?)?.whereType<String>().toList() ?? [],
      concepts: (json['concepts'] as List?)?.whereType<String>().toList() ?? [],
      author: (json['author'] ?? '').toString(),
      favorite: json['favorite'] == true,
      pinned: json['pinned'] == true,
      hidden: json['hidden'] == true,
      deleted: json['deleted'] == true,
      id: (json['_id'] ?? json['id'] ?? '').toString(),
      ocrConfidence: json['ocrConfidence'] is num ? json['ocrConfidence'] : 0,
      size: json['size'] is int
          ? json['size']
          : int.tryParse(json['size']?.toString() ?? '0') ?? 0,
      originalName: (json['originalName'] ?? '').toString(),
      mimeType: (json['mimeType'] ?? '').toString(),
      pages: (json['pages'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .toList(),
      pageCount: (json['pageCount'] as num?)?.toInt() ?? 1,
      previewStatus: (json['previewStatus'] ?? 'pending').toString(),
      processingStage: (json['processingStage'] ?? '').toString(),
      processingError: (json['processingError'] ?? '').toString(),
      sourcePath: (json['sourcePath'] ?? '').toString(),
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'name': name,
      'category': category,
      'type': type,
      'status': status,
      'added': added.toIso8601String(),
      'expiry': expiry?.toIso8601String(),
      'text': text,
      'summary': summary,
      'subjectArea': subjectArea,
      'topics': topics,
      'concepts': concepts,
      'author': author,
      'favorite': favorite,
      'pinned': pinned,
      'hidden': hidden,
      'deleted': deleted,
      'ocrConfidence': ocrConfidence,
      'size': size,
      'originalName': originalName,
      'mimeType': mimeType,
      'sourcePath': sourcePath,
    };
  }
}
