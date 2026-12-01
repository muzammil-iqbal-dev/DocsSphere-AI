// API Configuration for DocSphereAI Client
import 'dart:io' show Platform;
import 'package:flutter/foundation.dart' show kIsWeb;

class ApiConfig {
  // Use 10.0.2.2 for Android emulator, localhost for desktop/web
  static String get baseUrl {
    if (kIsWeb) {
      return 'http://localhost:5000/api';
    }
    if (Platform.isAndroid) {
      return 'http://10.0.2.2:5000/api';
    }
    return 'http://localhost:5000/api';
  }

  /// General API request timeout (auth, fetch, metadata updates)
  static const Duration timeout = Duration(seconds: 30);

  /// Upload timeout — OCR on large PDFs can take 20-30s before the server
  /// responds. Embedding now runs in background so this only needs to cover
  /// file transfer + OCR + classification, not embedding.
  static const Duration uploadTimeout = Duration(seconds: 120);
}
