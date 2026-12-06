/**
 * electron-builder `afterSign` hook (macOS only). There is no Apple Developer ID certificate
 * (owner's choice: keep the warning), so electron-builder skips signing (`mac.identity: null`).
 * Apple-silicon Macs refuse to run a bundle whose signature was broken by packaging, so the
 * finished .app gets an ad-hoc signature here, before the zip and dmg are made.
 * First launch still shows Gatekeeper's warning (System Settings › Privacy & Security › Open Anyway).
 */
'use strict';
const { execFileSync } = require('node:child_process');
const path = require('node:path');

exports.default = async function adhocSign(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
  console.log(`[adhoc-sign] signed ${app}`);
};
