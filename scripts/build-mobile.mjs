#!/usr/bin/env node
/**
 * Build the locally bundled web UI for the Capacitor Android shell.
 *
 * The app is a hybrid: authenticated screens are client-rendered, but the web build also
 * ships API routes, a middleware proxy, generated metadata routes and the prerendered
 * marketing site — none of which exist in a static export. Instead of mutating tracked
 * files with build-time conditionals, this script:
 *
 *   1. stages an isolated copy of the app in `.mobile-build/`
 *   2. removes server-only routes there
 *   3. runs `next build` with `MOBILE_EXPORT=1` and the native flags
 *   4. copies `out/` back to the repo and verifies every entry screen exists
 *
 * The tracking files (`src/`, `next.config.ts`, `package.json`) are never edited.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STAGE = path.join(ROOT, '.mobile-build');
const OUT = path.join(ROOT, 'out');

const COPY_ENTRIES = [
  'src',
  'public',
  'next.config.ts',
  'tsconfig.json',
  'postcss.config.mjs',
  'package.json',
  'next-env.d.ts',
];

/** Paths that only exist in the server/SSR build and break `output: 'export'`. */
const SERVER_ONLY = [
  'src/app/api',
  'src/proxy.ts',
  // Static export cannot prerender a dynamic segment; `/invite?code=` serves the same screen.
  'src/app/(app)/invite/[code]',
  'src/app/(marketing)',
  'src/app/robots.ts',
  'src/app/sitemap.ts',
  'src/app/icon.tsx',
  'src/app/apple-icon.tsx',
  'src/app/manifest.ts',
];

const REQUIRED_OUTPUT = [
  'index.html',
  'login/index.html',
  'register/index.html',
  'payments/index.html',
  'expenses/index.html',
  'savings/index.html',
  'wallet/index.html',
  'profile/index.html',
  'privacy/index.html',
  'delete-account/index.html',
  'invite/index.html',
  'reset-password/index.html',
];

function log(message) {
  console.log(message);
}

/**
 * Turbopack refuses a staged `node_modules` symlink that points out of the build root (the setup
 * this worktree uses, and some CI checkouts). Webpack handles the same symlink, so only fall back
 * when the dependency directory is actually a symlink; normal checkouts keep the Turbopack build.
 */
function stagedNodeModulesIsSymlink() {
  try {
    return fs.lstatSync(path.join(ROOT, 'node_modules')).isSymbolicLink();
  } catch {
    return false;
  }
}

function cleanStage() {
  fs.rmSync(STAGE, { recursive: true, force: true });
}

function stage() {
  cleanStage();
  fs.mkdirSync(STAGE, { recursive: true });

  for (const entry of COPY_ENTRIES) {
    const source = path.join(ROOT, entry);
    if (!fs.existsSync(source)) continue;
    fs.cpSync(source, path.join(STAGE, entry), { recursive: true });
  }

  // Reuse the installed dependencies without copying them.
  const nodeModules = path.join(ROOT, 'node_modules');
  if (fs.existsSync(nodeModules)) {
    fs.symlinkSync(nodeModules, path.join(STAGE, 'node_modules'), 'dir');
  }

  for (const relative of SERVER_ONLY) {
    fs.rmSync(path.join(STAGE, relative), { recursive: true, force: true });
  }

  // The dynamic invite route is deleted above; the static `/invite` page owns the deep link.
  const inviteDir = path.join(STAGE, 'src/app/(app)/invite');
  if (!fs.existsSync(inviteDir)) {
    throw new Error('The static /invite page was removed by the mobile staging step.');
  }
}

function build() {
  const env = {
    ...process.env,
    MOBILE_EXPORT: '1',
    NEXT_PUBLIC_MOBILE_SHELL: 'true',
    NEXT_PUBLIC_API_BASE_URL: process.env.NEXT_PUBLIC_API_BASE_URL || 'https://budget.lnf.gr',
    // Keep output stable; the stage copies only what it needs.
    NEXT_TELEMETRY_DISABLED: '1',
  };

  log('🏗  Building static mobile export in .mobile-build/ …');
  const buildArgs = ['next', 'build'];
  if (stagedNodeModulesIsSymlink()) buildArgs.push('--webpack');
  const result = spawnSync('npx', buildArgs, {
    cwd: STAGE,
    env,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`next build exited with ${result.status}`);
}

function publish() {
  const builtOut = path.join(STAGE, 'out');
  if (!fs.existsSync(builtOut)) throw new Error('next build produced no out/ directory.');

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.cpSync(builtOut, OUT, { recursive: true });

  const missing = REQUIRED_OUTPUT.filter((relative) => !fs.existsSync(path.join(OUT, relative)));
  if (missing.length > 0) {
    throw new Error(`Static export is missing: ${missing.join(', ')}`);
  }
  log(`✅ Static mobile export ready: ${OUT}`);
}

function main() {
  // Clean the destination only after a successful build so a failed run never leaves half an app.
  try {
    stage();
    build();
    publish();
  } finally {
    cleanStage();
  }
}

try {
  main();
} catch (error) {
  console.error(`❌ Mobile build failed: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
