#!/usr/bin/env node
/**
 * Fails the build if the `play` flavor's merged manifest can access notifications, or if the
 * App Links contract for `gr.lnf.budget` is missing.
 *
 * Run after a Gradle build (the app/build directory holds the merged manifests):
 *   pnpm run android:verify-manifest
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD_DIR = path.join(ROOT, 'android', 'app', 'build');
const SOURCE_MANIFEST = path.join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');

function walk(dir, files = []) {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else files.push(full);
  }
  return files;
}

const mergedManifests = walk(BUILD_DIR).filter((file) => {
  const normalized = file.replaceAll(path.sep, '/');
  return (
    normalized.endsWith('AndroidManifest.xml') &&
    normalized.includes('merged_manifest') &&
    /\/play[^/]*\//.test(normalized)
  );
});

/*
 * The `full` flavor is where on-device capture lives. When a full build exists, its merged
 * manifest must actually declare the listener permission and service — otherwise the feature is
 * silently missing and #27 regresses without any visible failure.
 */
const mergedFullManifests = walk(BUILD_DIR).filter((file) => {
  const normalized = file.replaceAll(path.sep, '/');
  return (
    normalized.endsWith('AndroidManifest.xml') &&
    normalized.includes('merged_manifest') &&
    /\/full[^/]*\//.test(normalized)
  );
});

if (mergedManifests.length === 0) {
  console.error(
    '❌ No merged play-flavor manifest found under android/app/build. Run a Gradle build (e.g. pnpm android:apk:play) first.'
  );
  process.exit(1);
}

const failures = [];

for (const manifest of mergedManifests) {
  const text = fs.readFileSync(manifest, 'utf8');
  const relative = path.relative(ROOT, manifest);

  if (text.includes('BIND_NOTIFICATION_LISTENER_SERVICE')) {
    failures.push(`${relative}: declares BIND_NOTIFICATION_LISTENER_SERVICE (restricted permission)`);
  }
  if (text.includes('NotificationListenerService')) {
    failures.push(`${relative}: declares a NotificationListenerService`);
  }
  if (!text.includes('gr.lnf.budget')) {
    failures.push(`${relative}: package gr.lnf.budget is missing`);
  }
  if (!/android:host="budget\.lnf\.gr"/.test(text)) {
    failures.push(`${relative}: no App Link host budget.lnf.gr`);
  }
  for (const prefix of ['/invite', '/reset-password']) {
    if (!text.includes(`android:pathPrefix="${prefix}"`)) {
      failures.push(`${relative}: App Link path prefix ${prefix} is missing`);
    }
  }
  if (!text.includes('android.intent.action.VIEW')) {
    failures.push(`${relative}: no VIEW intent filter for App Links`);
  }
  if (!text.includes('android:autoVerify="true"')) {
    failures.push(`${relative}: App Links intent filter is not autoVerify`);
  }
}

for (const manifest of mergedFullManifests) {
  const text = fs.readFileSync(manifest, 'utf8');
  const relative = path.relative(ROOT, manifest);

  if (!text.includes('android.permission.BIND_NOTIFICATION_LISTENER_SERVICE')) {
    failures.push(`${relative}: missing BIND_NOTIFICATION_LISTENER_SERVICE (full flavor)`);
  }
  if (!text.includes('PaymentNotificationListenerService')) {
    failures.push(`${relative}: missing PaymentNotificationListenerService declaration`);
  }
}

if (fs.existsSync(SOURCE_MANIFEST)) {
  const source = fs.readFileSync(SOURCE_MANIFEST, 'utf8');
  if (source.includes('BIND_NOTIFICATION_LISTENER_SERVICE') || source.includes('NotificationListenerService')) {
    failures.push('android/app/src/main/AndroidManifest.xml: notification listener permission in main');
  }
}

if (failures.length > 0) {
  console.error('❌ Android manifest verification failed:');
  for (const failure of failures) console.error(`   • ${failure}`);
  process.exit(1);
}

const fullSuffix =
  mergedFullManifests.length > 0
    ? ` and ${mergedFullManifests.length} full-flavor manifest(s) with the notification listener`
    : ' (no full-flavor manifest built, skipped the full check)';
console.log(
  `✅ Verified ${mergedManifests.length} play-flavor manifest(s): no notification listener, App Links present${fullSuffix}.`
);
