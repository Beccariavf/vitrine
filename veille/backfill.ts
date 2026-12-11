import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { SOURCES, cliFetch } from "./main.ts";
import type { Source } from "./main.ts";
import type { FetchLike } from "./fetch.ts";
import { assignThemes, readThemes } from "./themes.ts";
import type { Entry } from "./types.ts";
import { writeEntries } from "./write.ts";

type StoredEntry = Omit<Entry, "themes"> & { themes?: string[] };

/** Une source à flux dont la page enrichissante est déclarée. */
type SourceAvecPage = Source & { page: NonNullable<Source["page"]> };

/** Liste récursivement les fichiers d'une extension sous `dir`. */
function listFiles(dir: string, extension: string): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, item.name);
    if (item.isDirectory()) files.push(...listFiles(path, extension));
    else if (item.isFile() && item.name.endsWith(extension)) files.push(path);
  }
  return files;
}

function readStored(path: string): Entry {
  const stored = JSON.parse(readFileSync(path, "utf8")) as StoredEntry;
  return { ...stored, themes: stored.themes ?? [] } as Entry;
}

/**
 * Recalcule les matières de toutes les entrées déjà écrites. Utile après une
 * évolution du contrat : `data/` n'est jamais édité à la main.
 */
export function backfill(rootDir: string = process.cwd()): number {
  const themes = readThemes(rootDir);
  const entriesDir = join(rootDir, "data", "entries");
  const entries = listFiles(entriesDir, ".json").map(readStored);

  const assigned = assignThemes(entries, themes);
  writeEntries(rootDir, assigned);
  return assigned.length;
}

/** Entrées de flux conservées sous `data/raw/`, indexées par identifiant. */
function entriesDuFlux(rootDir: string, source: Source): Map<string, Entry> {
  const index = new Map<string, Entry>();
  for (const path of listFiles(join(rootDir, "data", "raw"), ".xml").sort()) {
    try {
      for (const entry of source.parse(readFileSync(path, "utf8"))) {
        if (!index.has(entry.id)) index.set(entry.id, entry);
      }
    } catch {
      // Un snapshot qui n'est pas le flux de cette source est ignoré.
    }
  }
  return index;
}

/** Attend avant de réessayer une page limitée par la source. */
function attendre(ms: number): Promise<void> {
  return new Promise((resolveAttente) => setTimeout(resolveAttente, ms));
}

/**
 * Relit la page enrichissante des entrées déjà écrites d'une source et réécrit
 * chacune par `writeEntries`. La page fait foi. Quand elle ne répond pas ou
 * n'est pas française, une entrée jamais localisée est réparée par le snapshot
 * du flux conservé dans `data/raw/` ; une entrée déjà localisée garde ses
 * valeurs, et aucun titre ou résumé n'est inventé.
 */
export async function backfillPages(
  rootDir: string,
  sourceId: string,
  fetchImpl: FetchLike,
): Promise<{ entries: number; rewritten: number; warnings: string[] }> {
  const candidate = SOURCES.find(
    (source): source is SourceAvecPage =>
      source.kind === "rss" && source.id === sourceId && source.page !== undefined,
  );
  if (candidate === undefined) {
    throw new Error(`source sans page enrichissante « ${sourceId} »`);
  }
  const page = candidate.page;

  const stored = listFiles(join(rootDir, "data", "entries"), ".json")
    .map(readStored)
    .filter((entry) => entry.source === sourceId);
  const flux = entriesDuFlux(rootDir, candidate);
  const warnings: string[] = [];
  let rewritten = 0;

  const updated: Entry[] = [];
  for (const entry of stored) {
    const url = page.url(entry);
    let next = entry;
    let localized = false;

    let html: string | null = null;
    let reason: string | null = null;
    for (let essai = 0; essai < 3 && html === null; essai += 1) {
      try {
        const response = await fetchImpl(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        html = await response.text();
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error);
        if ((reason === "HTTP 429" || reason === "HTTP 503") && essai < 2) {
          await attendre(5_000 * (essai + 1));
          continue;
        }
        break;
      }
    }
    if (html === null) warnings.push(`${sourceId} page ${url}: ${reason ?? "réponse illisible"}`);

    if (html !== null) {
      const enriched = page.parse(html);
      if (enriched.keep) {
        next = {
          ...entry,
          title: enriched.title ?? entry.title,
          summary: enriched.summary ?? entry.summary,
          url: enriched.localized === true ? url : entry.url,
        };
        localized = enriched.localized === true;
      } else {
        warnings.push(`${sourceId} entry ${entry.id}: page écartée, entrée inchangée`);
      }
    }

    if (!localized) {
      // Une entrée servie en `/en/` n'a jamais reçu de valeurs de page : le flux
      // la répare. Une entrée déjà localisée garde ses valeurs quand la page
      // manque, pour ne pas remplacer un enrichissement par le flux.
      const jamaisLocalisee = url !== entry.url;
      const feedEntry = jamaisLocalisee ? flux.get(entry.id) : undefined;
      if (feedEntry !== undefined) {
        next = { ...next, title: feedEntry.title, summary: feedEntry.summary };
      } else if (html === null) {
        warnings.push(`${sourceId} entry ${entry.id}: page indisponible, entrée inchangée`);
      } else if (jamaisLocalisee) {
        warnings.push(`${sourceId} entry ${entry.id}: page non localisée et flux indisponible, entrée inchangée`);
      }
    }

    if (JSON.stringify(next) !== JSON.stringify(entry)) rewritten += 1;
    updated.push(next);
  }

  writeEntries(rootDir, updated);
  return { entries: updated.length, rewritten, warnings };
}

const calledDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (calledDirectly) {
  const argv = process.argv.slice(2);
  const index = argv.indexOf("--pages");
  try {
    if (index >= 0) {
      const sourceId = argv[index + 1];
      if (sourceId === undefined || sourceId === "") {
        throw new Error("--pages attend un identifiant de source");
      }
      const result = await backfillPages(process.cwd(), sourceId, cliFetch);
      for (const warning of result.warnings) console.warn(`warning: ${warning}`);
      console.log(`pages: ${result.rewritten}/${result.entries} entrées réécrites`);
    } else {
      const count = backfill(process.cwd());
      console.log(`themes: ${count} entries`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
