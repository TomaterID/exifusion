#!/usr/bin/env node
// Downloads, verifies, and extracts the pinned official ExifTool Windows
// distribution. Also owns the version bump when --version is passed.
//
// Version management: packaging/exiftool-manifest.json is the single source of
// truth for the ExifTool version, URL, and SHA-256.
//
//   node scripts/fetch-exiftool.mjs                 # ensure the pinned version is staged
//   node scripts/fetch-exiftool.mjs --version 13.70 # bump the version, refresh the
//                                                   # cached license, and stage the result
//
// With --version N.N the script:
//   1. downloads the official archive and computes its SHA-256;
//   2. replaces version/url/sha256 in packaging/exiftool-manifest.json;
//   3. refreshes the cached license snapshot licenses/exiftool-LICENSE.txt
//      from the archive's exiftool_files/LICENSE.
// Running the test suites afterwards is a documented instruction step, not a
// responsibility of this script.
//
// Caching: distributions are cached in the local build/downloads directory
// (gitignored). The cache file name embeds the version, so a version bump
// naturally causes a fresh download; unchanged versions are reused after a
// SHA-256 check.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function flagValue(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const manifestPath = path.resolve(root, flagValue("--manifest", path.join("packaging", "exiftool-manifest.json")));
const cacheDir = path.resolve(root, flagValue("--cache", path.join("build", "downloads")));
const destDir = path.resolve(root, flagValue("--dest", path.join("build", "staging", "runtime")));
const licensePath = path.resolve(root, "licenses", "exiftool-LICENSE.txt");

let manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
fs.mkdirSync(cacheDir, { recursive: true });

// --- Optional version bump -------------------------------------------
if (process.argv.includes("--version")) {
  const requested = flagValue("--version", null);
  if (!/^\d+\.\d+$/.test(requested ?? "")) {
    throw new Error(`invalid --version "${requested}" (expected N.N)`);
  }
  const current = manifest.exiftool?.version;
  if (current !== requested) {
    const url = `https://exiftool.org/exiftool-${requested}_64.zip`;
    const zipPath = path.join(cacheDir, path.basename(url));

    console.log(`downloading ${url} ...`);
    const buf = await download(url);
    fs.writeFileSync(`${zipPath}.part`, buf);
    fs.renameSync(`${zipPath}.part`, zipPath);

    const sha256 = createHash("sha256").update(buf).digest("hex");
    manifest.exiftool = { version: requested, url, sha256 };
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`updated ${path.relative(root, manifestPath)} -> ${requested} (SHA-256 ${sha256})`);

    refreshLicense(zipPath);
  } else {
    console.log(`manifest already at version ${requested}; no bump needed`);
  }
}

// --- Normal fetch ------------------------------------------------------
const exif = manifest.exiftool;
if (!exif?.url || !exif?.sha256) {
  throw new Error("manifest is missing exiftool.url or exiftool.sha256");
}
const expected = exif.sha256.toLowerCase();
const zipName = path.basename(new URL(exif.url).pathname);
const zipPath = path.join(cacheDir, zipName);

if (sha256Of(zipPath) === expected) {
  console.log(`using cached distribution ${zipName} (SHA-256 verified)`);
} else {
  if (fs.existsSync(zipPath)) {
    console.warn(`cached ${zipName} failed SHA-256 verification; re-downloading`);
  }
  console.log(`downloading ${exif.url} ...`);
  fs.writeFileSync(`${zipPath}.part`, await download(exif.url));
  fs.renameSync(`${zipPath}.part`, zipPath);
  const actual = sha256Of(zipPath);
  if (actual !== expected) {
    throw new Error(`SHA-256 mismatch for ${zipPath}: expected ${expected}, got ${actual}`);
  }
  console.log("SHA-256 OK");
}

fs.mkdirSync(destDir, { recursive: true });
console.log(`extracting to ${destDir} ...`);
extractZip(zipPath, destDir);
flatten(destDir);
console.log(`ExifTool ${exif.version} staged at ${destDir}`);

// --- Helpers ----------------------------------------------------------

async function download(url) {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`download failed: ${resp.status} ${resp.statusText}`);
  }
  return Buffer.from(await resp.arrayBuffer());
}

function sha256Of(file) {
  if (!fs.existsSync(file)) {
    return null;
  }
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function extractZip(zip, dest) {
  // bsdtar (ships with Windows 10+, macOS, Linux) extracts zip archives.
  const r = spawnSync("tar", ["-xf", zip, "-C", dest], { stdio: "inherit" });
  if (r.status !== 0) {
    throw new Error(`tar extraction failed (exit ${r.status})`);
  }
}

// The archive contains a single versioned directory (for example
// "exiftool-13.69_64") holding "exiftool(-k).exe" and "exiftool_files".
// Flatten it so the portable layout is <dest>\exiftool.exe plus
// <dest>\exiftool_files\.
function flatten(dest) {
  const exe = find(dest, (p, e) => e.isFile() && p.endsWith("exiftool(-k).exe"))[0];
  if (!exe) {
    throw new Error("exiftool(-k).exe not found in the archive");
  }
  fs.renameSync(exe, path.join(dest, "exiftool.exe"));

  const filesDir = find(dest, (p, e) => e.isDirectory() && p.endsWith("exiftool_files"))[0];
  if (filesDir) {
    const target = path.join(dest, "exiftool_files");
    if (fs.existsSync(target)) {
      fs.rmSync(target, { recursive: true, force: true });
    }
    fs.renameSync(filesDir, target);
  }

  for (const entry of fs.readdirSync(dest, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name !== "exiftool_files") {
      fs.rmSync(path.join(dest, entry.name), { recursive: true, force: true });
    }
  }
}

function refreshLicense(zipPath) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "exiftool-license-"));
  try {
    const r = spawnSync("tar", ["-xf", zipPath, "-C", tmp], { stdio: "inherit" });
    if (r.status !== 0) {
      throw new Error(`tar extraction failed (exit ${r.status})`);
    }
    const license = find(tmp, isExifToolLicense)[0];
    if (!license) {
      throw new Error("exiftool_files/LICENSE not found in the archive");
    }
    fs.copyFileSync(license, licensePath);
    console.log(`refreshed ${path.relative(root, licensePath)}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function isExifToolLicense(p, e) {
  return (
    e.isFile() &&
    path.basename(p).toLowerCase() === "license" &&
    path.basename(path.dirname(p)).toLowerCase() === "exiftool_files"
  );
}

function find(dir, predicate) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (predicate(p, entry)) {
      out.push(p);
    }
    if (entry.isDirectory()) {
      out.push(...find(p, predicate));
    }
  }
  return out;
}
