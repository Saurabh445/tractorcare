#!/usr/bin/env node
/**
 * Signing in to the real Android apps on the emulator, with the demo accounts.
 *
 *   node scripts/e2e/android-login-check.mjs [customer] [mechanic]      (default: both)
 *
 * For each app: a fresh install state (app data cleared), then the screen the person sees: an empty box and "Send code" is
 * explained on the box (and nothing is sent); the demo number typed plainly gets +91 put in front and the code screen opens
 * with the number shown back; the development code opens the app; and after the app is stopped and started again the person
 * is STILL signed in (the session is kept).
 *
 * The demo accounts come from `node scripts/demo-accounts.mjs`. Sign-in codes are limited to 5 an hour per phone (a protection
 * that stays on), and this script signs each app in once, so run it once an hour at most for the same phone.
 *
 * Needs: the backend on :3001, the emulator running, and the APKs installed (npm run android:build then
 * `adb install -r apps/<app>/build/app/outputs/flutter-apk/app-debug.apk`).
 * Screenshots: storage/e2e/android/login-*.png
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import { openAndroid } from './android-driver.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const env = parse(readFileSync(resolve(root, '.env')));
const API = `http://127.0.0.1:${env.BACKEND_PORT ?? 3001}/api/v1`;
const CODE = env.DEV_OTP_CODE ?? '123456';

const APPS = {
  customer: { pkg: 'app.tractorcare.customer_app', phone: '9876543211', shown: '+91 98765 43211', home: 'What does your tractor need today?', who: 'Demo Customer' },
  mechanic: { pkg: 'app.tractorcare.mechanic_app', phone: '9876543210', shown: '+91 98765 43210', home: 'You are on duty', who: 'Demo Mechanic' },
};
const wanted = process.argv.slice(2).filter((a) => APPS[a]);
const which = wanted.length ? wanted : Object.keys(APPS);

let checks = 0;
const ok = (cond, msg, detail) => {
  checks++;
  if (!cond) throw new Error(`FAILED: ${msg}${detail === undefined ? '' : `\n   got: ${String(detail).slice(0, 600)}`}`);
  console.log(`  ✓ ${msg}`);
};
const step = (s) => console.log(`\n== ${s}`);

const a = openAndroid();
try {
  const config = await fetch(`${API}/public/config`).then((r) => r.json());
  ok(config.devMode === true, 'the backend is in development mode (a fixed sign-in code, no SMS)');
  // The emulator reaches the PC's localhost as 10.0.2.2, which is what the apps use on Android.
  ok(a.adb('devices').includes('device\n') || /\tdevice/.test(a.adb('devices')), 'an Android device is connected');

  for (const name of which) {
    const app = APPS[name];
    step(`${name} app (${app.pkg})`);
    a.stop(app.pkg);
    a.clearData(app.pkg);
    a.clearLog();
    a.launch(app.pkg);
    await a.waitFor('Send code', 60000); // a debug build takes a while to start the first time
    ok(true, 'the sign-in screen opens');
    ok(await a.has('Just the 10 digits'), 'it says to type just the 10 digits (+91 is added for you)');
    a.shot(`login-${name}-1-start`);

    // Reported failure: with the box empty, "Send code" said "Enter your mobile number." while the grey example looked typed.
    await a.click('Send code');
    await a.waitFor('Enter your 10-digit mobile number.', 10000);
    ok(true, 'with nothing typed, "Send code" explains it on the box: "Enter your 10-digit mobile number."');
    a.shot(`login-${name}-2-empty`);

    await a.typeInto(0, app.phone);
    ok(!(await a.has('Enter your 10-digit mobile number.')), 'typing clears the message');
    a.shot(`login-${name}-3-typed`);
    await a.hideKeyboard();
    await a.click('Send code');
    await a.waitFor('Enter the 6-digit code sent to', 20000);
    ok(await a.has(app.shown), `the code screen shows the number back as ${app.shown} (+91 was put in front once)`);
    a.shot(`login-${name}-4-code`);

    await a.typeInto(0, CODE);
    await a.waitFor(app.home, 30000);
    ok(true, `the development code ${CODE} opens the app: "${app.home}"`);
    a.shot(`login-${name}-5-home`);

    // The server's side of the same sign-in.
    const stored = await fetch(`${API}/public/config`).then((r) => r.status);
    ok(stored === 200, 'the backend is still answering');

    step(`${name} app: the session survives the app being stopped and started again`);
    a.stop(app.pkg);
    await a.sleep(1500);
    a.launch(app.pkg);
    await a.waitFor(app.home, 60000);
    ok(!(await a.has('Send code')), 'started again, it opens straight on the home screen (no sign-in asked for)');
    a.shot(`login-${name}-6-after-restart`);

    const problems = a.problems(app.pkg).filter((l) => !/DEBUG|keyboard|Choreographer|skipped/i.test(l));
    ok(problems.length === 0, 'no crash or Dart error was logged', problems.join(' | '));
  }
  console.log(`\nAndroid login check passed (${checks} checks). Screenshots: storage/e2e/android/login-*.png`);
} catch (e) {
  console.error(`\n${e.message}`);
  try {
    a.shot('login-FAILED');
  } catch {
    /* no screenshot */
  }
  process.exitCode = 1;
}
