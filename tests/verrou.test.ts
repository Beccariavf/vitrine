import { strict as assert } from "node:assert";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { acquerirVerrou, cheminVerrou } from "../mcp/corpus/verrou.ts";

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), "vitrine-verrou-"));
}

describe("le verrou de passe", () => {
  it("refuse une seconde passe quand le PID tient encore le verrou et le nomme", () => {
    const root = tempRoot();
    try {
      const liberer = acquerirVerrou(root);
      try {
        assert.equal(readFileSync(cheminVerrou(root), "utf8").trim(), String(process.pid));
        assert.throws(() => acquerirVerrou(root), new RegExp(`PID ${process.pid}`));
      } finally {
        liberer();
      }
      assert.ok(!existsSync(cheminVerrou(root)), "le verrou est rendu");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reprend un verrou laissé par un processus mort", async () => {
    const root = tempRoot();
    try {
      const enfant = spawn(process.execPath, ["-e", ""]);
      const [code] = await once(enfant, "exit");
      assert.equal(code, 0);
      const pidMort = enfant.pid;
      assert.ok(pidMort !== undefined, "le processus fils a un PID");
      const chemin = cheminVerrou(root);
      mkdirSync(dirname(chemin), { recursive: true });
      writeFileSync(chemin, `${pidMort}\n`, "utf8");

      const liberer = acquerirVerrou(root);
      try {
        assert.equal(readFileSync(chemin, "utf8").trim(), String(process.pid));
      } finally {
        liberer();
      }
      assert.ok(!existsSync(chemin));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("ne prend pas le verrou avec --dry-run ni --planifier", () => {
    const root = tempRoot();
    try {
      const chemin = cheminVerrou(root);
      mkdirSync(dirname(chemin), { recursive: true });
      writeFileSync(chemin, `${process.pid}\n`, "utf8");
      const script = fileURLToPath(new URL("../mcp/corpus/sync.ts", import.meta.url));

      const dryRun = spawnSync(
        process.execPath,
        [script, "--root", root, "--dry-run", "--json"],
        { encoding: "utf8" },
      );
      assert.equal(dryRun.status, 0, dryRun.stderr);
      assert.equal(readFileSync(chemin, "utf8").trim(), String(process.pid));

      const planifier = spawnSync(
        process.execPath,
        [script, "--root", root, "--planifier", "--dry-run", "--dossier", join(root, "plan")],
        { encoding: "utf8" },
      );
      assert.equal(planifier.status, 0, planifier.stderr);
      assert.equal(readFileSync(chemin, "utf8").trim(), String(process.pid));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rend le verrou après une erreur des points d'entrée sync et index", () => {
    const root = tempRoot();
    try {
      const sync = fileURLToPath(new URL("../mcp/corpus/sync.ts", import.meta.url));
      const resultatSync = spawnSync(
        process.execPath,
        [sync, "--root", root, "--date", "pas-une-date"],
        { encoding: "utf8" },
      );
      assert.equal(resultatSync.status, 1);
      assert.match(resultatSync.stderr, /Date de passe attendue/);
      assert.ok(!existsSync(cheminVerrou(root)), "sync rend le verrou en cas d'erreur");

      const index = fileURLToPath(new URL("../mcp/index/build.ts", import.meta.url));
      const resultatIndex = spawnSync(process.execPath, [index, "--root", root], {
        encoding: "utf8",
      });
      assert.equal(resultatIndex.status, 1);
      assert.match(resultatIndex.stderr, /Aucune unité à indexer/);
      assert.ok(!existsSync(cheminVerrou(root)), "index rend le verrou en cas d'erreur");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
