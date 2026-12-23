import { cpSync, rmSync } from 'node:fs';
// Copy the built UI into tsfunnel's embed dir so the APK serves it at /owner.
rmSync('../tsfunnel/ownerui', { recursive: true, force: true });
cpSync('dist', '../tsfunnel/ownerui', { recursive: true });
console.log('synced dist -> ../tsfunnel/ownerui');
