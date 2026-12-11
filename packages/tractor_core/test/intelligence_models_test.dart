import 'package:flutter_test/flutter_test.dart';
import 'package:tractor_core/testing.dart';
import 'package:tractor_core/tractor_core.dart';

void main() {
  test('numbers and ranges read the way people say them', () {
    expect(numText(7.5), '7.5');
    expect(numText(250.0), '250');
    expect(rangeText(250, 300, 'hours'), '250 to 300 hours');
    expect(rangeText(7.5, 7.5, 'litres'), '7.5 litres');
    expect(rangeText(null, null, 'hours'), isNull);
    expect(rangeText(1000, null, 'hours'), '1000 hours');
  });

  test('a profile is read with its ties, verification, reminders and history', () {
    final p = TractorProfile.maybe(sampleTractorProfileJson())!;
    expect(p.matched, isTrue);
    expect(p.tractor.title, 'Mahindra 575 DI XP Plus');
    expect(p.overview!.series!.hpText, '33 to 50 hp');
    expect(p.fluids.single.tier, Tier.family);
    expect(p.fluids.single.lines.first.quantity, '7.5 litres');
    expect(p.fluids.single.lines.first.interval, '250 to 300 hours');
    expect(p.filters.map((f) => f.tier), [Tier.family, Tier.exact]);
    expect(p.filters.first.verification.isVerified, isFalse);
    expect(p.filters.last.verification.isVerified, isTrue);
    expect(p.filters.first.primaryPartNumber, '005557147R91');
    expect(p.filters.first.estimateDescription, 'Engine oil filter, Spin-on (OEM 005557147R91)');
    expect(p.dueReminders.single.label, 'Engine oil change');
    expect(p.services.single.performedOn, '2026-12-10');
    expect(p.notices.first, 'Specifications not yet verified.');
  });

  test('the bracketed qualifier is shown once: the server already puts it in the model list', () {
    // As the real API sends it.
    expect(modelsLabel('275 DI, 475 DI (Bhumiputra / Sarpanch)', 'Bhumiputra / Sarpanch'), '275 DI, 475 DI (Bhumiputra / Sarpanch)');
    // No qualifier, or an empty one: the text is left alone.
    expect(modelsLabel('575 DI', null), '575 DI');
    expect(modelsLabel('575 DI', '  '), '575 DI');
    // A qualifier the text does not carry is added, so nothing the sheet said is lost.
    expect(modelsLabel('575 DI', 'Dry Air Type'), '575 DI (Dry Air Type)');
  });

  test('a reminder that is on track is not "due"', () {
    final p = TractorProfile.maybe(sampleTractorProfileJson(hours: 1100, oilStatus: 'OK'))!;
    expect(p.dueReminders, isEmpty);
    expect(p.reminders.single.hoursRemaining, closeTo(162.5, 0.001));
  });

  test('something that is not a profile is not read as one', () {
    expect(TractorProfile.maybe(null), isNull);
    expect(TractorProfile.maybe('x'), isNull);
  });

  test('the finder page knows whether there is more', () {
    final f = FoundParts.fromJson({'items': [], 'total': 45, 'page': 2, 'pageSize': 20});
    expect(f.hasMore, isTrue);
    expect(FoundParts.fromJson({'items': [], 'total': 40, 'page': 2, 'pageSize': 20}).hasMore, isFalse);
  });
}
