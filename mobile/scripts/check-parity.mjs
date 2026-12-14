/**
 * Guards the one way the phone app can fall behind the web app.
 *
 * The app loads the live website, so web and backend changes reach phones by themselves. The exception is native features: if the web code
 * starts to call a native plugin the installed app was not built with, that feature simply does nothing on phones that have the old app.
 *
 * This script lists every native plugin the web code calls (nativePlugin('Name')) and checks that the app project has it:
 *   1. the plugin is a known one (PLUGINS below),
 *   2. its package is in mobile/package.json,
 *   3. the package is really installed.
 * A plugin that is new compared to the version stored in .native-contract.json also tells you that a NEW APP BUILD must be released
 * (and the file is updated when you pass --update, once you have decided to release).
 *
 *   npm run check             (from /mobile; run it before every web deploy; exit code 1 = something needs a new app build)
 *   npm run check -- --update (after releasing a new app build, to record what the build contains)
 */
import { readFileSync, readdirSync, statSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const mobile = path.join(here, '..');
const webSrc = path.join(mobile, '..', 'apps', 'web', 'src');
const contractFile = path.join(mobile, '.native-contract.json');

/** Plugin name used in the web code  ->  the npm package that provides it in the app. */
const PLUGINS = {
  App: '@capacitor/app',
  PushNotifications: '@capacitor/push-notifications',
  StatusBar: '@capacitor/status-bar',
  SplashScreen: '@capacitor/splash-screen',
  Keyboard: '@capacitor/keyboard',
  Haptics: '@capacitor/haptics',
  Browser: '@capacitor/browser',
};

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) yield* files(p);
    // platform.ts only defines nativePlugin(); every other file is a place that calls it
    else if (/\.(ts|tsx)$/.test(name) && !/\.spec\./.test(name) && !p.endsWith(path.join('lib', 'native', 'platform.ts'))) yield p;
  }
}

const used = new Map();
for (const file of files(webSrc)) {
  // comments are not code: a plugin name mentioned in one must not count as a use
  const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  for (const m of text.matchAll(/nativePlugin[\s\S]{0,400}?\(\s*['"]([A-Za-z]+)['"]\s*\)/g)) {
    used.set(m[1], [...(used.get(m[1]) ?? []), path.relative(path.join(mobile, '..'), file).replaceAll('\\', '/')]);
  }
}

const pkg = JSON.parse(readFileSync(path.join(mobile, 'package.json'), 'utf8'));
const declared = { ...pkg.dependencies, ...pkg.devDependencies };
const problems = [];
for (const [name, where] of used) {
  const pkgName = PLUGINS[name];
  if (!pkgName) problems.push(`The web code uses the native plugin "${name}" (${[...new Set(where)].join(', ')}) but mobile/scripts/check-parity.mjs does not know it. Add it to PLUGINS and to mobile/package.json.`);
  else if (!declared[pkgName]) problems.push(`The web code uses "${name}" but ${pkgName} is not in mobile/package.json. Add it, run "npm install" and "npm run sync", and release a new app build.`);
  else if (!existsSync(path.join(mobile, 'node_modules', ...pkgName.split('/')))) problems.push(`${pkgName} is in mobile/package.json but not installed. Run "npm install" in /mobile.`);
}

const current = [...used.keys()].sort();
const recorded = existsSync(contractFile) ? JSON.parse(readFileSync(contractFile, 'utf8')).plugins ?? [] : null;
const added = recorded ? current.filter((n) => !recorded.includes(n)) : [];

if (process.argv.includes('--update')) {
  writeFileSync(contractFile, JSON.stringify({ note: 'Native plugins the released phone app contains. Updated with "npm run check -- --update" after each app release.', plugins: current }, null, 2) + '\n');
  console.log(`Recorded ${current.length} native plugins: ${current.join(', ') || '(none)'}`);
} else if (added.length) {
  problems.push(`The web code now uses native plugin(s) ${added.join(', ')} that the released app did not have. Phones with the old app will not get that feature until a NEW APP BUILD is released. After releasing it, run "npm run check -- --update".`);
}

if (problems.length) {
  console.error('Phone app check FAILED:\n - ' + problems.join('\n - '));
  process.exit(1);
}
console.log(`Phone app check passed. Native plugins used by the web code: ${current.join(', ') || '(none)'}.`);
