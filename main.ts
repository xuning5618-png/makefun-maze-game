// Lantern Labyrinth — make.fun 提交入口
// 职责：把 game/ 与 screenshots/ 摆进输出目录，再生成 dossier.json。

import { cpSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-game.ts";

const CAPS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? "/output");

function stageAssets(): void {
  mkdirSync(outDir, { recursive: true });
  for (const folder of ["game", "screenshots"]) {
    const from = join(here, folder);
    if (!existsSync(from)) {
      throw new Error(`Lantern Labyrinth: 缺少素材目录 ${folder}/`);
    }
    cpSync(from, join(outDir, folder), { recursive: true, force: true });
    console.log(`Lantern Labyrinth: 已复制 ${folder}/ -> ${join(outDir, folder)}`);
  }
}

function emitDossier(): number {
  // buildDossier 交回的是现成的 dossier 字节，落盘即可，别再序列化。
  const bytes = buildDossier(outDir, CAPS);
  const target = join(outDir, "dossier.json");
  writeFileSync(target, bytes);
  return statSync(target).size;
}

stageAssets();
const bytes = emitDossier();
console.log(`Lantern Labyrinth: dossier.json 已生成，${bytes} 字节 -> ${join(outDir, "dossier.json")}`);
