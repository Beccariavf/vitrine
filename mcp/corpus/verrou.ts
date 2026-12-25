/**
 * Verrou de passe d'une racine : empêche deux `corpus:sync` ou `corpus:index`
 * simultanés sur la même racine.
 *
 * Le verrou est un fichier créé en exclusivité (`wx`) sous
 * `data/corpus/.verrou`, contenant le PID du processus qui le tient. Un verrou
 * laissé par un processus mort est repris ; celui d'un processus vivant fait
 * échouer immédiatement le second passe en nommant le PID.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

/** Chemin du verrou de passe, relatif à la racine. */
export const VERROU_RELATIF = join("data", "corpus", ".verrou");

export function cheminVerrou(rootDir: string): string {
  return join(rootDir, VERROU_RELATIF);
}

/** Vrai si le processus du PID existe encore ; `EPERM` vaut vivant. */
function processusVivant(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** PID lu dans le verrou, ou `null` si le fichier est absent ou illisible. */
function lirePid(chemin: string): number | null {
  if (!existsSync(chemin)) return null;
  try {
    const texte = readFileSync(chemin, "utf8").trim();
    if (!/^\d+$/.test(texte)) return null;
    const pid = Number(texte);
    return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

/** Petite attente synchrone : un créateur concurrent vient d'ouvrir le fichier. */
function attendreCourt(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Erreur d'un verrou détenu par un processus vivant, nommant son PID. */
function verrouTenu(rootDir: string, chemin: string, pid: number): Error {
  return new Error(
    `Une passe est déjà en cours sur ${rootDir} (PID ${pid}, verrou ${chemin}). ` +
      "Attendez sa fin avant de relancer.",
  );
}

/**
 * Prend le verrou de `rootDir` ou échoue en nommant le PID qui le tient.
 * Rend une fonction idempotente qui libère le verrou, à appeler dans un
 * `finally` pour qu'une erreur de la passe ne le laisse pas derrière elle.
 */
export function acquerirVerrou(rootDir: string): () => void {
  const chemin = cheminVerrou(rootDir);
  mkdirSync(dirname(chemin), { recursive: true });

  for (let tentative = 0; tentative < 5; tentative += 1) {
    try {
      writeFileSync(chemin, `${process.pid}\n`, { encoding: "utf8", flag: "wx" });
      let libere = false;
      return () => {
        if (libere) return;
        libere = true;
        if (lirePid(chemin) !== process.pid) return;
        try {
          unlinkSync(chemin);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") throw error;

      let pid = lirePid(chemin);
      if (pid === null && existsSync(chemin)) {
        // Un autre processus peut avoir créé le fichier avant d'y écrire son PID.
        attendreCourt(20);
        pid = lirePid(chemin);
      }
      if (pid !== null && processusVivant(pid)) throw verrouTenu(rootDir, chemin, pid);
      // Verrou périmé (processus mort) ou fichier illisible : on le remplace.
      if (pid === null && existsSync(chemin) && tentative < 4) continue;
      rmSync(chemin, { force: true });
    }
  }

  throw new Error(`Impossible de prendre le verrou de passe ${chemin}.`);
}
