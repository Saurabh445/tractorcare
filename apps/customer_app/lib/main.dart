import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:tractor_core/tractor_core.dart';

import 'app.dart';

void main() {
  runApp(
    ProviderScope(
      // A failed request is shown with a "Try again" button; it is not silently repeated in the background.
      retry: (count, error) => null,
      overrides: [appRoleProvider.overrideWithValue(AppRole.customer)],
      child: const CustomerApp(),
    ),
  );
}
