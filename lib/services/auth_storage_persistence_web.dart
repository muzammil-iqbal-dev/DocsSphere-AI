import 'package:web/web.dart' as web;

Future<String?> authGetString(String key) async {
  return web.window.localStorage.getItem(key);
}

Future<void> authSetString(String key, String value) async {
  web.window.localStorage.setItem(key, value);
}

Future<void> authRemove(String key) async {
  web.window.localStorage.removeItem(key);
}
