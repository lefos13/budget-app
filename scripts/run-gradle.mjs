#!/usr/bin/env node
/**
 * Run Gradle with the toolchain Capacitor 8 / AGP requires.
 *
 * The default `java` on this Mac is Zulu 17, but AGP needs Java 21. Every Gradle call goes
 * through this wrapper so the local terminal, `pnpm android:*` and CI behave the same:
 *
 *   node scripts/run-gradle.mjs assemblePlayDebug
 *
 * Env overrides: JAVA_HOME (must be 21), ANDROID_HOME / ANDROID_SDK_ROOT.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ANDROID_DIR = path.join(ROOT, 'android');

function isJava21(home) {
  if (!home) return false;
  const java = path.join(home, 'bin', 'java');
  if (!fs.existsSync(java)) return false;
  try {
    const result = spawnSync(java, ['-version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    return /version "21\./.test(output);
  } catch {
    return false;
  }
}

function resolveJavaHome() {
  const explicit = process.env.JAVA_HOME;
  if (isJava21(explicit)) return explicit;

  const candidates = [
    '/opt/homebrew/opt/openjdk@21',
    '/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home',
    '/usr/local/opt/openjdk@21',
    '/Library/Java/JavaVirtualMachines/openjdk-21.jdk/Contents/Home',
    '/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home',
    '/Library/Java/JavaVirtualMachines/zulu-21.jdk/Contents/Home',
  ];

  // Last resort: ask the system (may still return 17 on machines with several JDKs).
  try {
    const detected = execFileSync('/usr/libexec/java_home', ['-v', '21'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    candidates.push(detected);
  } catch {
    // ignore
  }

  for (const candidate of candidates) {
    if (isJava21(candidate)) return candidate;
  }

  console.error(
    '❌ Java 21 not found. Install it (brew install openjdk@21) or set JAVA_HOME to a JDK 21 home.'
  );
  process.exit(1);
}

function resolveAndroidHome() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(os.homedir(), 'Library', 'Android', 'sdk'),
    '/opt/homebrew/share/android-commandlinetools',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'platform-tools'))) return candidate;
  }
  return candidates[0] ?? path.join(os.homedir(), 'Library', 'Android', 'sdk');
}

const JAVA_HOME = resolveJavaHome();
const ANDROID_HOME = resolveAndroidHome();
const ANDROID_SDK_ROOT = ANDROID_HOME;

if (!fs.existsSync(ANDROID_DIR)) {
  console.error(`❌ Android project not found at ${ANDROID_DIR}. Run \`pnpm exec cap add android\` first.`);
  process.exit(1);
}

const gradle = path.join(ANDROID_DIR, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
if (!fs.existsSync(gradle)) {
  console.error(`❌ Gradle wrapper not found at ${gradle}.`);
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error('Usage: node scripts/run-gradle.mjs <gradle tasks...>');
  process.exit(1);
}

const env = {
  ...process.env,
  JAVA_HOME,
  ANDROID_HOME,
  ANDROID_SDK_ROOT,
  PATH: `${path.join(JAVA_HOME, 'bin')}:${process.env.PATH ?? ''}`,
};

console.log(`☕ JAVA_HOME=${JAVA_HOME}`);
console.log(`📱 ANDROID_HOME=${ANDROID_HOME}`);
console.log(`🛠  ./gradlew ${args.join(' ')}\n`);

const result = spawnSync(gradle, args, { cwd: ANDROID_DIR, env, stdio: 'inherit' });
if (result.error) {
  console.error(`❌ Failed to run Gradle: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
