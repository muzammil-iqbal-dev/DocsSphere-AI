import 'dart:io';

class FileRevealResult {
  final bool ok;
  final String message;

  const FileRevealResult({required this.ok, required this.message});
}

Future<FileRevealResult> revealFileInExplorer(String path) async {
  final trimmed = path.trim();
  if (trimmed.isEmpty) {
    return const FileRevealResult(
      ok: false,
      message: 'Original laptop file path is not recorded for this document (uploaded from Web or older version).',
    );
  }
  final file = File(trimmed);
  if (!file.existsSync()) {
    return FileRevealResult(
      ok: false,
      message: 'File was moved or deleted from: $trimmed',
    );
  }
  try {
    if (Platform.isWindows) {
      final winPath = file.absolute.path.replaceAll('/', '\\');
      await Process.start('explorer.exe', ['/select,$winPath']);
      return const FileRevealResult(ok: true, message: 'Opened in File Explorer.');
    }
    if (Platform.isMacOS) {
      await Process.start('open', ['-R', file.absolute.path]);
      return const FileRevealResult(ok: true, message: 'Opened in Finder.');
    }
    if (Platform.isLinux) {
      await Process.start('xdg-open', [file.parent.absolute.path]);
      return const FileRevealResult(ok: true, message: 'Opened containing folder.');
    }
    return const FileRevealResult(
      ok: false,
      message: 'Opening local folder is not supported on this platform.',
    );
  } catch (e) {
    return FileRevealResult(
      ok: false,
      message: 'Could not open folder: $e',
    );
  }
}
