// Packages dist/ into a Chrome Web Store upload ZIP using the OS archiver (no dependencies).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dist = join(root, 'dist');
if (!existsSync(join(dist, 'manifest.json'))) {
  console.error('dist/manifest.json not found. Run "npm run build" first.');
  process.exit(1);
}
const { version } = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
const out = join(root, `ccc-reading-tracker-${version}.zip`);
rmSync(out, { force: true });

// .vite/ holds build metadata that doesn't belong in the store package.
if (process.platform === 'win32') {
  // Compress-Archive on Windows PowerShell 5.1 writes "\" in entry names, which the Web Store
  // rejects, so build the archive entry-by-entry with forward slashes.
  const ps = `
    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    $root = (Resolve-Path -LiteralPath '${dist}').Path
    $zip = [System.IO.Compression.ZipFile]::Open('${out}', 'Create')
    try {
      Get-ChildItem -LiteralPath $root -Recurse -File | Where-Object { $_.FullName -notlike (Join-Path $root '.vite*') } | ForEach-Object {
        $name = $_.FullName.Substring($root.Length + 1).Replace('\\', '/')
        [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $name, 'Optimal')
      }
    } finally { $zip.Dispose() }`;
  execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: 'inherit' });
} else {
  execFileSync('zip', ['-r', '-X', out, '.', '-x', '.vite/*'], { cwd: dist, stdio: 'inherit' });
}
console.log(`Created ${out}`);
