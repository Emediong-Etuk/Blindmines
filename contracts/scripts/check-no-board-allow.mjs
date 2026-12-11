#!/usr/bin/env node
// Static guard (runs in CI): a board handle may only ever be granted to the game itself (FHE.allowThis) and made
// publicly decryptable after the reveal delay. Any FHE.allow / allowTransient / allowForDecryption on a variable
// whose name contains "board" fails the build, as does any second allowThis(board) or makePubliclyDecryptable
// outside publishBoard.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("../contracts/", import.meta.url).pathname;
const files = [];
(function walk(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) {
      if (f !== "test") walk(p); // test harnesses are not deployed
    } else if (f.endsWith(".sol")) files.push(p);
  }
})(root);

const problems = [];
let allowThisBoard = 0;
let publicBoard = 0;
for (const file of files) {
  const lines = readFileSync(file, "utf8").split("\n");
  let fn = "";
  lines.forEach((raw, i) => {
    const line = raw.replace(/\/\/.*$/, "");
    const m = line.match(/function\s+(\w+)/);
    if (m) fn = m[1];
    const where = `${relative(process.cwd(), file)}:${i + 1}`;
    for (const call of line.matchAll(/FHE\.(allow|allowTransient|allowForDecryption)\s*\(\s*([^,)]*)/g)) {
      if (/board/i.test(call[2])) problems.push(`${where}: FHE.${call[1]}(${call[2].trim()}, ...) grants a board`);
    }
    if (/FHE\.allowThis\s*\(\s*[^)]*board/i.test(line)) allowThisBoard++;
    if (/FHE\.makePubliclyDecryptable\s*\(\s*[^)]*board/i.test(line)) {
      publicBoard++;
      if (fn !== "publishBoard") problems.push(`${where}: board made publicly decryptable outside publishBoard (in ${fn})`);
    }
  });
}
if (allowThisBoard !== 1) problems.push(`expected exactly 1 FHE.allowThis(board), found ${allowThisBoard}`);
if (publicBoard !== 1) problems.push(`expected exactly 1 makePubliclyDecryptable(board), found ${publicBoard}`);

if (problems.length) {
  console.error("Board ACL check FAILED:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log(`Board ACL check passed (${files.length} files): board is only allowThis'd once and published once, in publishBoard.`);
