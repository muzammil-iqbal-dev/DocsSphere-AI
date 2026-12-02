import '../services/document_service.dart';
import 'doc.dart';

/// Represents one turn in the AI assistant chat history.
class ChatTurn {
  ChatTurn(
    this.user,
    this.text, {
    this.source,
    this.type = 'answer',
    this.items = const [],
    this.sources = const [],
    this.table,
    this.clarify,
    this.uploadLabel,
    this.followUps = const [],
    this.isError = false,
    this.retryQuery,
  });

  final bool user;
  final String text;
  final Doc? source;
  final String type;
  final List<AssistantItem> items;
  final List<AssistantV2Source> sources;
  final AssistantCompareTable? table;
  final AssistantClarify? clarify;
  final String? uploadLabel;
  final List<String> followUps;
  final bool isError;
  final String? retryQuery;
}
