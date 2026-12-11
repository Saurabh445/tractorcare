import 'package:flutter_test/flutter_test.dart';
import 'package:tractor_core/tractor_core.dart';

void main() {
  test('rupees formats the Indian way and keeps two decimals', () {
    expect(rupees('1234.5'), '₹1,234.50');
    expect(rupees('1234567.00'), '₹12,34,567.00');
    expect(rupees('-60.00'), '−₹60.00');
    expect(rupees(null), '—');
  });

  test('addMoney is exact where doubles are not', () {
    expect(addMoney(['0.10', '0.20']), '0.30');
    expect(addMoney(['3304.00', '1416.00', '0.05']), '4720.05');
    expect(addMoney(['100.00', '-60.00']), '40.00');
    expect(addMoney([]), '0.00');
  });

  test('toE164 puts the country code in front of a local number only', () {
    expect(toE164('098765 43210', '+91'), '+919876543210');
    expect(toE164('+44 7700 900123', '+91'), '+447700900123');
  });

  test('toE164 gives one +91 however the number was typed, and never two', () {
    for (final typed in [
      '9876543210',
      '98765 43210',
      '098765 43210',
      '+91 98765 43210',
      '+91-98765-43210',
      '91 98765 43210', // country code typed without the plus
      '919876543210',
      '0091 98765 43210',
      '(98765) 43210',
    ]) {
      expect(toE164(typed, '+91'), '+919876543210', reason: typed);
    }
    // A local number that merely begins with the digits 91 is still local.
    expect(toE164('91234 56789', '+91'), '+919123456789');
  });

  test('mobileNumberProblem explains a mistake in plain words, and accepts every good way of typing', () {
    expect(mobileNumberProblem('', '+91'), 'Enter your 10-digit mobile number.');
    expect(mobileNumberProblem('   ', '+91'), 'Enter your 10-digit mobile number.');
    expect(mobileNumberProblem('98765', '+91'), 'An Indian mobile number has 10 digits; this one has 5.');
    expect(mobileNumberProblem('98765432109', '+91'), 'An Indian mobile number has 10 digits; this one has 11.');
    expect(mobileNumberProblem('5876543210', '+91'), 'An Indian mobile number starts with 6, 7, 8 or 9.');
    for (final good in ['9876543210', '+91 98765 43210', '91 9876543210', '0 98765 43210']) {
      expect(mobileNumberProblem(good, '+91'), isNull, reason: good);
    }
    // Another country's number, typed with its own code, is not held to the Indian rules.
    expect(mobileNumberProblem('+44 7700 900123', '+91'), isNull);
    // Without +91 as the default nothing Indian is assumed.
    expect(mobileNumberProblem('', '+44'), 'Enter your mobile number.');
  });

  test('ApiException reads problem+json fields and context', () {
    final e = ApiException(message: 'm', code: 'INVALID_OTP', status: 401);
    expect(e.isUnauthenticated, isTrue);
    expect(errorText(e), 'm');
    expect(errorText(StateError('x')), startsWith('Something went wrong'));
  });

  test('timesMoney multiplies price by quantity in whole paise, half-up, and rejects what is not a number', () {
    expect(timesMoney('300.00', '2'), '600.00');
    expect(timesMoney('200', '0.5'), '100.00');
    expect(timesMoney('1850.50', '1'), '1850.50');
    expect(timesMoney('0.10', '3'), '0.30', reason: 'doubles would give 0.30000000000000004');
    expect(timesMoney('19.99', '0.333'), '6.66'); // 6.65667 rounds to 6.66
    expect(timesMoney('0.01', '0.5'), '0.01'); // 0.005 rounds half up
    expect(timesMoney('', '1'), isNull);
    expect(timesMoney('12.', '1'), isNull);
    expect(timesMoney('abc', '1'), isNull);
    expect(timesMoney('10', '1.2345'), isNull, reason: 'more than three decimals in the quantity');
  });

  test('an estimate line works out its amount before tax from the total and the tax', () {
    const line = EstimateLine(itemType: 'LABOUR', description: 'Fitting', quantity: '1', unitPrice: '100.00', lineTotal: '118.00', taxAmount: '18.00');
    expect(line.beforeTax, '100.00');
  });
}
