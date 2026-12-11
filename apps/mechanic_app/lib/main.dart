import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:tractor_core/tractor_core.dart';

import 'app.dart';

void main() {
  runApp(
    ProviderScope(
      retry: (count, error) => null,
      overrides: [appRoleProvider.overrideWithValue(AppRole.mechanic)],
      child: const MechanicApp(),
    ),
  );
}
