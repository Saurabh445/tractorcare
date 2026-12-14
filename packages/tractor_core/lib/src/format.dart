import 'i18n/i18n.dart';
import 'package:intl/intl.dart';

/// "1234.5" -> "₹1,234.50". Takes the server's decimal string; only formats it, never calculates with it.
String rupees(String? value) {
  if (value == null || value.isEmpty) return '—';
  final n = num.tryParse(value);
  if (n == null) return value;
  final text = NumberFormat('#,##,##0.00', 'en_IN').format(n.abs());
  return '${n < 0 ? '−' : ''}₹$text';
}

final _day = DateFormat('EEE, d MMM yyyy');
final _dayTime = DateFormat('d MMM yyyy, h:mm a');
final _time = DateFormat('h:mm a');

/// "just now", "5 min ago", "2 h ago", "Yesterday, 4:10 PM", then the date. [now] is for tests.
String timeAgo(DateTime? at, {DateTime? now}) {
  if (at == null) return '';
  final current = now ?? DateTime.now();
  final local = at.toLocal(); // the server sends UTC; "yesterday" is the person's own calendar day
  final diff = current.difference(local);
  if (diff.isNegative || diff.inSeconds < 45) return tr('just now');
  if (diff.inMinutes < 60) return tr('{n} min ago', {'n': diff.inMinutes < 1 ? 1 : diff.inMinutes});
  final today = DateTime(current.year, current.month, current.day);
  final day = DateTime(local.year, local.month, local.day);
  if (day == today) return tr('{n} h ago', {'n': diff.inHours});
  if (day == today.subtract(const Duration(days: 1))) return tr('Yesterday, {time}', {'time': timeText(local)});
  return dayTimeText(local);
}

String dayText(DateTime? d) => d == null ? '—' : _day.format(d);
String dayTimeText(DateTime? d) => d == null ? '—' : _dayTime.format(d);
String timeText(DateTime? d) => d == null ? '—' : _time.format(d);

/// Calendar date as the API wants it: 2026-12-15.
String apiDate(DateTime d) => DateFormat('yyyy-MM-dd').format(d);

/// "COMPLETION_PENDING" -> "Completion pending".
String humanize(String? s) {
  if (s == null || s.isEmpty) return '—';
  final t = s.toLowerCase().replaceAll('_', ' ');
  return t[0].toUpperCase() + t.substring(1);
}

/// Keeps digits and a leading +, and puts the default country code in front of a plain local number.
///
/// People type a number in many ways, and all of these mean the same Indian mobile number:
/// `98765 43210`, `098765 43210`, `+91 98765 43210`, `91 98765 43210` (country code without the plus) and
/// `0091 98765 43210`. A country code that is already there is never put in front a second time.
String toE164(String input, String defaultCountryCode) {
  final cleaned = input.replaceAll(RegExp(r'[\s\-().]'), '');
  if (cleaned.startsWith('+')) return cleaned;
  if (cleaned.startsWith('00')) return '+${cleaned.substring(2)}'; // 00 is the international dialling prefix
  final digits = cleaned.replaceFirst(RegExp(r'^0+'), '');
  final code = defaultCountryCode.replaceFirst('+', '');
  // The country code typed without the plus, in front of a 10-digit number.
  if (digits.length == code.length + 10 && digits.startsWith(code)) return '+$digits';
  return '$defaultCountryCode$digits';
}

/// What is wrong with a typed mobile number, in words for the person typing it, or `null` when it is fine.
/// Checked on the phone, before anything is sent, so a mistake is explained where it was made.
String? mobileNumberProblem(String input, String defaultCountryCode) {
  final india = defaultCountryCode == '+91';
  final typedDigits = input.replaceAll(RegExp(r'\D'), '');
  if (typedDigits.isEmpty) return india ? tr('Enter your 10-digit mobile number.') : tr('Enter your mobile number.');

  final e164 = toE164(input, defaultCountryCode);
  // The specific Indian rules come first: a number that is too short is better told "it has 5 digits" than "it looks wrong".
  if (e164.startsWith('+91')) {
    final national = e164.substring(3);
    if (national.length != 10) return 'An Indian mobile number has 10 digits; this one has ${national.length}.';
    if (!RegExp(r'^[6-9]').hasMatch(national)) return 'An Indian mobile number starts with 6, 7, 8 or 9.';
  }
  if (!RegExp(r'^\+\d{8,15}$').hasMatch(e164)) {
    return 'That number does not look right. Check the digits and try again.';
  }
  return null;
}

String phoneForDisplay(String? phone) {
  if (phone == null) return '';
  if (phone.startsWith('+91') && phone.length == 13) return '+91 ${phone.substring(3, 8)} ${phone.substring(8)}';
  return phone;
}

/// Adds money strings exactly, in whole paise, so a total shown before booking can never be off by a rounding error.
/// (The server's own quote is the one that counts; this is only for a preview.)
String addMoney(Iterable<String> values) {
  var paise = 0;
  for (final v in values) {
    final neg = v.startsWith('-');
    final parts = (neg ? v.substring(1) : v).split('.');
    final whole = int.tryParse(parts[0]) ?? 0;
    final frac = parts.length > 1 ? int.tryParse(parts[1].padRight(2, '0').substring(0, 2)) ?? 0 : 0;
    paise += (whole * 100 + frac) * (neg ? -1 : 1);
  }
  final sign = paise < 0 ? '-' : '';
  final abs = paise.abs();
  return '$sign${abs ~/ 100}.${(abs % 100).toString().padLeft(2, '0')}';
}

/// "-60.00" -> true. Works on the server's string, not on a number.
bool isNegativeMoney(String v) => v.startsWith('-') && v.replaceAll(RegExp(r'[-0.]'), '').isNotEmpty;

/// "-60.00" -> "60.00".
String absMoney(String v) => v.startsWith('-') ? v.substring(1) : v;

/// price × quantity in whole paise, half-up: ("300.00", "2") -> "600.00", ("200.00", "0.5") -> "100.00". For previews only
/// (the estimate builder); the server's figure is the one that counts. Returns null when either input is not a number.
String? timesMoney(String price, String quantity) {
  final p = RegExp(r'^(\d+)(?:\.(\d{1,2}))?$').firstMatch(price.trim());
  final q = RegExp(r'^(\d+)(?:\.(\d{1,3}))?$').firstMatch(quantity.trim());
  if (p == null || q == null) return null;
  final paise = int.parse(p.group(1)!) * 100 + int.parse((p.group(2) ?? '').padRight(2, '0'));
  final milli = int.parse(q.group(1)!) * 1000 + int.parse((q.group(2) ?? '').padRight(3, '0'));
  final total = (paise * milli + 500) ~/ 1000;
  return '${total ~/ 100}.${(total % 100).toString().padLeft(2, '0')}';
}
