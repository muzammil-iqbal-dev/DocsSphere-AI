class FileRevealResult {
  final bool ok;
  final String message;

  const FileRevealResult({required this.ok, required this.message});
}

Future<FileRevealResult> revealFileInExplorer(String path) async {
  return const FileRevealResult(
    ok: false,
    message:
        'Browser security prevents opening local laptop folders directly. Use the Windows Desktop app to reveal files in File Explorer.',
  );
}
