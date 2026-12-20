/// Represents a locally picked file awaiting upload processing.
class LocalPick {
  LocalPick(
    this.name,
    this.size,
    this.extension, {
    this.status = 'Pending upload',
    this.path,
    this.bytes,
  });

  final String name;
  final int size;
  final String extension;
  String status;
  final String? path;
  final List<int>? bytes;
}
