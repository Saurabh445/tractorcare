// Throwaway probe: does uiautomator see the Flutter screen, and how are labels and text boxes reported?
import { openAndroid } from './android-driver.mjs';
const PKG = process.argv[2] ?? 'app.tractorcare.customer_app';
const a = openAndroid();
a.clearData(PKG);
a.launch(PKG);
await a.sleep(9000);
const nodes = await a.dump();
console.log(`${nodes.length} nodes`);
for (const n of nodes) if (n.label || /EditText/.test(n.cls)) console.log(`${n.cls.split('.').pop().padEnd(12)} clk=${n.clickable ? 1 : 0} [${n.bounds.l},${n.bounds.t},${n.bounds.r},${n.bounds.b}] "${n.label.replace(/\n/g, ' / ').slice(0, 90)}"`);
a.shot('probe-' + PKG.split('.').pop());
