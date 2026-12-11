// Throwaway: print what is on the Android screen, optionally after tapping texts given as arguments (in order).
//   node scripts/e2e/.android-look.mjs [--app customer|mechanic] ["text to tap" ...]
import { openAndroid } from './android-driver.mjs';
const args = process.argv.slice(2);
const appName = args[0] === '--app' ? args.splice(0, 2)[1] : null;
const pkgs = { customer: 'app.tractorcare.customer_app', mechanic: 'app.tractorcare.mechanic_app' };
const a = openAndroid();
if (appName) {
  a.launch(pkgs[appName]);
  await a.sleep(3500);
}
for (const t of args) {
  if (t.startsWith('@')) {
    await a.sleep(Number(t.slice(1)));
    continue;
  }
  if (t === '~') {
    await a.hideKeyboard();
    continue;
  }
  if (t.startsWith('>')) {
    await a.scrollDown(Number(t.slice(1)));
    continue;
  }
  if (t.startsWith('=')) {
    const [i, ...v] = t.slice(1).split(':');
    await a.typeInto(/^\d+$/.test(i) ? Number(i) : i, v.join(':'));
    continue;
  }
  await a.click(t);
}
const nodes = await a.dump();
for (const n of nodes) {
  if (!n.label && !/EditText/.test(n.cls)) continue;
  console.log(`${n.cls.split('.').pop().padEnd(9)}${n.clickable ? 'C' : ' '} y${String(n.bounds.t).padStart(4)} "${n.label.replace(/\n/g, ' / ').slice(0, 110)}"`);
}
a.shot('look');
