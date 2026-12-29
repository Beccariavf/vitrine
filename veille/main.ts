import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  FEED_URL as CNIL_FEED_URL,
  parseCnilPageReferences,
  parseFeed as parseCnilFeed,
} from "./sources/cnil.ts";
import { FEED_URL as CJEU_FEED_URL, parseFeed as parseCjeuFeed } from "./sources/cjeu.ts";
import { FEED_URL as ANSSI_FEED_URL, parseFeed as parseAnssiFeed } from "./sources/anssi.ts";
import { FEED_URL as CEPD_FEED_URL, parseFeed as parseCepdFeed, passeDocumentsCePd } from "./sources/cepd.ts";
import { FEED_URL as ARCEP_FEED_URL, parseFeed as parseArcepFeed } from "./sources/arcep.ts";
import { FEED_URL as COMMISSION_FEED_URL, PAGE as COMMISSION_PAGE, parseFeed as parseCommissionFeed } from "./sources/commission.ts";
import { FEED_URL as COMMISSION_DMA_FEED_URL, parseFeed as parseCommissionDmaFeed } from "./sources/commission-dma.ts";
import { FEED_URL as ARCOM_FEED_URL, PAGE as ARCOM_PAGE, parseFeed as parseArcomFeed } from "./sources/arcom.ts";
import { fetchEntries as fetchCetatEntries } from "./sources/cetat.ts";
import { fetchEntries as fetchJudilibreEntries } from "./sources/judilibre.ts";
import { ENDPOINT_SPARQL, passeEurlex } from "./sources/eurlex.ts";
import { passeConstit } from "./sources/constit.ts";
import { passeDoctrine } from "./sources/cnil-doctrine.ts";
import { passeDoctrineUe } from "./sources/doctrine-ue.ts";
import { passeHal } from "./sources/hal.ts";
import { passePreparation } from "./sources/preparation.ts";
import { passeCada } from "./sources/cada.ts";
import { SOURCES_CORPUS } from "../mcp/corpus/registre.ts";
import { flushUsage } from "./piste.ts";
import { assignThemes, readThemes } from "./themes.ts";
import type { Theme } from "./themes.ts";
import type { Entry } from "./types.ts";
import { readEntryById, writeEntries, writeRaw } from "./write.ts";
import type { FetchInit, FetchLike } from "./fetch.ts";
import type { FetchFlux } from "../mcp/corpus/tar.ts";
import { noterLectures } from "../mcp/corpus/lectures.ts";

export type { FetchLike } from "./fetch.ts";

/** Une source à flux : son identité, son flux et le parseur qui produit ses entrées. */
export type Source = {
  kind: "rss";
  id: string;
  feedUrl: string;
  parse(xml: string): Entry[];
  /** Enrichissement optionnel : lit la page officielle pour le titre, le résumé et le filtre. */
  page?: {
    url(entry: Entry): string;
    parse(html: string): {
      summary: string | null;
      keep: boolean;
      title?: string;
      localized?: boolean;
    };
    /** Une page en panne écarte l'entrée par défaut ; `false` garde l'entrée d'origine. */
    required?: boolean;
  };
  /** Enrichissement optionnel depuis la page officielle de chaque entrée. */
  references?: {
    pageUrl(entry: Entry): string;
    parsePage(html: string): string[];
  };
  /** Collecte complémentaire de la même source : documents du corpus, pas des actualités. */
  documents?: (context: ApiContext) => Promise<Omit<ApiResult, "raw">>;
};

/** Ce qu'une source API rend : ses réponses brutes, ses entrées et ses avertissements. */
export type ApiResult = {
  raw: string[];
  entries: Entry[];
  warnings: string[];
  /** Lignes informatives, imprimées par la passe sans préfixe d'avertissement. */
  notes?: string[];
  /**
   * Enrichissement optionnel, appelé après le rattachement et seulement pour une
   * entrée pas encore écrite. Il rend les références de l'entrée, `null` quand le
   * références n'ont pas pu être lues (l'entrée est différée), ou `[]` quand la source n'en rend aucune.
   * Il peut pousser ses réponses brutes dans `raw`.
   */
  enrich?: (entry: Entry) => Promise<string[] | null>;
};

export type ApiContext = {
  fetchImpl: FetchLike;
  /** `fetch` en flux, pour les sources qui lisent une archive sans la charger entière. */
  fetchFlux: FetchFlux;
  themes: Theme[];
  now?: Date;
  /** Racine du dépôt : une source peut y lire les descripteurs et le corpus. */
  rootDir: string;
};

/** Une source API : elle interroge un service et rend des entrées normalisées. */
export type ApiSource = {
  kind: "api";
  id: string;
  fetchEntries(context: ApiContext): Promise<ApiResult>;
};

export type AnySource = Source | ApiSource;

export const SOURCES: AnySource[] = [
  {
    kind: "rss",
    id: "cnil",
    feedUrl: CNIL_FEED_URL,
    parse: (xml) => parseCnilFeed(xml),
    references: {
      pageUrl: (entry) => entry.url,
      parsePage: parseCnilPageReferences,
    },
  },
  {
    kind: "rss",
    id: "cjeu",
    feedUrl: CJEU_FEED_URL,
    parse: (xml) => parseCjeuFeed(xml),
  },
  {
    kind: "rss",
    id: "anssi",
    feedUrl: ANSSI_FEED_URL,
    parse: (xml) => parseAnssiFeed(xml),
  },
  {
    kind: "rss",
    id: "cepd",
    feedUrl: CEPD_FEED_URL,
    parse: (xml) => parseCepdFeed(xml),
    // Les documents du corpus ne sont pas des actualités : la même source les
    // ajoute à ses entrées, sans PDF et sans écriture dans `data/`.
    documents: async (context) => {
      const resultat = await passeDocumentsCePd({
        rootDir: context.rootDir,
        fetchImpl: context.fetchImpl,
        ...(context.now === undefined ? {} : { maintenant: context.now }),
      });
      return {
        entries: resultat.entries,
        warnings: resultat.warnings,
        notes: resultat.notes,
      };
    },
  },
  {
    kind: "rss",
    id: "arcep",
    feedUrl: ARCEP_FEED_URL,
    parse: (xml) => parseArcepFeed(xml),
  },
  {
    kind: "rss",
    id: "commission",
    feedUrl: COMMISSION_FEED_URL,
    parse: (xml) => parseCommissionFeed(xml),
    page: COMMISSION_PAGE,
  },
  {
    kind: "rss",
    id: "commission-dma",
    feedUrl: COMMISSION_DMA_FEED_URL,
    parse: (xml) => parseCommissionDmaFeed(xml),
  },
  {
    kind: "rss",
    id: "arcom",
    feedUrl: ARCOM_FEED_URL,
    parse: (xml) => parseArcomFeed(xml),
    page: ARCOM_PAGE,
  },
  {
    kind: "api",
    id: "cetat",
    fetchEntries: (context) => fetchCetatEntries(context),
  },
  {
    kind: "api",
    id: "judilibre",
    fetchEntries: (context) => fetchJudilibreEntries(context),
  },
  {
    kind: "api",
    id: "eurlex",
    fetchEntries: async (context) => {
      const resultat = await passeEurlex({
        fetchImpl: context.fetchImpl,
        ...(context.now === undefined ? {} : { maintenant: context.now }),
        dossierCorpus: join(context.rootDir, "mcp", "corpus"),
        descripteurAdequation: join(context.rootDir, "mcp", "corpus", "adequation", "descripteur.json"),
      });
      return { raw: resultat.raw, entries: resultat.entries, warnings: resultat.warnings };
    },
  },
  {
    kind: "api",
    id: "preparation",
    fetchEntries: async (context) => {
      // Les documents suivis sont les unités du corpus : la source relit leur
      // statut dans CELLAR et n'écrit rien quand il n'a pas changé.
      const resultat = await passePreparation({
        rootDir: context.rootDir,
        fetchImpl: context.fetchImpl,
        ...(context.now === undefined ? {} : { maintenant: context.now }),
      });
      return {
        raw: [],
        entries: resultat.entries,
        warnings: resultat.warnings,
        notes: resultat.notes,
      };
    },
  },
  {
    kind: "api",
    id: "cada",
    fetchEntries: async (context) => {
      // La source compare la ressource data.gouv à l'état du corpus : aucun
      // document n'est lu, aucun CSV n'est téléchargé quand rien n'a changé.
      const resultat = await passeCada({
        rootDir: context.rootDir,
        fetchImpl: context.fetchImpl,
        ...(context.now === undefined ? {} : { maintenant: context.now }),
      });
      return {
        raw: resultat.raw,
        entries: resultat.entries,
        warnings: resultat.warnings,
        notes: resultat.notes,
      };
    },
  },
  {
    kind: "api",
    id: "constit",
    fetchEntries: async (context) => {
      const resultat = await passeConstit({
        rootDir: context.rootDir,
        fetchImpl: context.fetchImpl,
        fetchFlux: context.fetchFlux,
        ...(context.now === undefined ? {} : { maintenant: context.now }),
      });
      return {
        raw: resultat.raw,
        entries: resultat.entries,
        warnings: resultat.warnings,
        notes: resultat.notes,
      };
    },
  },
  {
    kind: "api",
    id: "cnil_doctrine",
    fetchEntries: async (context) => {
      const resultat = await passeDoctrine({
        rootDir: context.rootDir,
        fetchHtml: (url, init) => context.fetchImpl(url, init as FetchInit),
        ...(context.now === undefined ? {} : { maintenant: context.now }),
      });
      return {
        raw: resultat.raw,
        entries: resultat.entries,
        warnings: resultat.warnings,
        notes: resultat.notes,
      };
    },
  },
  {
    kind: "api",
    id: "doctrine_ue",
    fetchEntries: async (context) => {
      // La source compare les pages de référence au manifeste du corpus : aucun
      // PDF n'est téléchargé, seule l'URL d'un document dit qu'il existe.
      const resultat = await passeDoctrineUe({
        rootDir: context.rootDir,
        fetchHtml: (url, init) => context.fetchImpl(url, init as FetchInit),
        ...(context.now === undefined ? {} : { maintenant: context.now }),
      });
      return {
        raw: resultat.raw,
        entries: resultat.entries,
        warnings: resultat.warnings,
        notes: resultat.notes,
      };
    },
  },
  {
    kind: "api",
    id: "hal",
    fetchEntries: async (context) => {
      // La source interroge l'API de recherche avec la requête du corpus, bornée
      // aux dépôts récents, et compare au manifeste : aucun PDF n'est téléchargé.
      const resultat = await passeHal({
        rootDir: context.rootDir,
        fetchHal: (url, init) => context.fetchImpl(url, init as FetchInit),
        ...(context.now === undefined ? {} : { maintenant: context.now }),
      });
      return {
        raw: resultat.raw,
        entries: resultat.entries,
        warnings: resultat.warnings,
        notes: resultat.notes,
      };
    },
  },
];

/**
 * Sources qui alimentent un corpus ; `legi` est servi par la passe séparée
 * `npm run veille:textes-fr`, pas par cette passe.
 */
const SOURCES_HORS_PASSE = new Set(["legi"]);

// Le registre déclare les sources de chaque corpus : une source ajoutée au
// registre sans être branchée ici arrête le démarrage plutôt que de laisser la
// veille croire qu'elle sera lue.
for (const id of SOURCES_CORPUS) {
  if (SOURCES_HORS_PASSE.has(id)) continue;
  if (!SOURCES.some((source) => source.id === id)) {
    throw new Error(
      `Source de veille « ${id} » déclarée par le registre des corpus mais non branchée dans veille/main.ts`,
    );
  }
}

export type RunOptions = {
  fetchImpl: FetchLike;
  /** `fetch` en flux ; par défaut le `fetch` global, pour les sources qui lisent une archive. */
  fetchFlux?: FetchFlux;
  /** Racine du dépôt : `data/` est écrit en dessous. */
  rootDir: string;
  /** Sources à exécuter ; toutes par défaut. */
  sources?: AnySource[];
  /** Catalogue déjà chargé, utile aux tests hors d'un dépôt complet. */
  themes?: Theme[];
  /** Date de la passe, pour les sources qui en dépendent. */
  now?: Date;
};

export type SourceRun = {
  source: string;
  /** Première réponse brute ; conservée pour les flux. */
  rawPath: string;
  rawPaths: string[];
  pagePaths: string[];
  entryPaths: string[];
};

export type RunResult = {
  sources: SourceRun[];
  entryPaths: string[];
  warnings: string[];
  notes: string[];
};

/** Récupère un texte ; une panne réseau est reformulée avec le libellé et l'URL. */
async function fetchText(
  fetchImpl: FetchLike,
  url: string,
  label: string,
): Promise<string> {
  let response: Awaited<ReturnType<FetchLike>>;
  try {
    response = await fetchImpl(url);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${label} fetch failed for ${url}: ${reason}`, { cause: error });
  }

  if (!response.ok) {
    throw new Error(`${label} unavailable: HTTP ${response.status} for ${url}`);
  }

  return response.text();
}

function fetchFeed(fetchImpl: FetchLike, url: string, source: string): Promise<string> {
  return fetchText(fetchImpl, url, `${source} feed`);
}

/** Lit une page ; le message reste la raison seule, l'appelant ajoute la source et l'URL. */
async function fetchPage(fetchImpl: FetchLike, url: string): Promise<string> {
  let response: Awaited<ReturnType<FetchLike>>;
  try {
    response = await fetchImpl(url);
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error), { cause: error });
  }

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return response.text();
}

/**
 * Une passe complète : chaque source est lue, snapshotée puis parsée.
 * Une source en panne n'empêche pas les autres d'écrire, mais la passe échoue
 * avec un message qui nomme la source.
 */
export async function run({
  fetchImpl,
  fetchFlux,
  rootDir,
  sources = SOURCES,
  themes,
  now,
}: RunOptions): Promise<RunResult> {
  const catalog = themes ?? readThemes(rootDir);
  const archiveFetch = fetchFlux ?? (fetch as unknown as FetchFlux);

  const results: SourceRun[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  const notes: string[] = [];
  // Sources lues sans erreur : elles seules datent leur dernière lecture réussie.
  const reussies: string[] = [];

  for (const source of sources) {
    try {
      if (source.kind === "api") {
        const result = await source.fetchEntries({
          fetchImpl,
          fetchFlux: archiveFetch,
          themes: catalog,
          rootDir,
          ...(now === undefined ? {} : { now }),
        });
        let assigned = assignThemes(result.entries, catalog);

        if (result.enrich) {
          const enrich = result.enrich;
          const enriched: Entry[] = [];

          for (const entry of assigned) {
            const previous = readEntryById(rootDir, entry.id);
            if (previous !== null) {
              enriched.push({ ...entry, references: previous.references });
              continue;
            }

            try {
              const references = await enrich(entry);
              if (references === null) {
                warnings.push(`${source.id} entry ${entry.id}: references not read, entry deferred`);
                continue;
              }
              enriched.push({ ...entry, references });
            } catch (error) {
              const reason = error instanceof Error ? error.message : String(error);
              warnings.push(`${source.id} entry ${entry.id}: references not read (${reason}), entry deferred`);
            }
          }

          assigned = enriched;
        }

        // Le snapshot couvre l'enrichissement : il s'écrit une fois les lectures faites.
        const rawPaths = result.raw.map((body) => writeRaw(rootDir, body, "json"));
        warnings.push(...result.warnings);
        notes.push(...(result.notes ?? []));
        const entryPaths = writeEntries(rootDir, assigned);
        results.push({
          source: source.id,
          rawPath: rawPaths[0] ?? "",
          rawPaths,
          pagePaths: [],
          entryPaths,
        });
        reussies.push(source.id);
        continue;
      }

      const xml = await fetchFeed(fetchImpl, source.feedUrl, source.id);
      const rawPath = writeRaw(rootDir, xml);
      let entries = source.parse(xml);
      const pagePaths: string[] = [];

      if (source.page) {
        const page = source.page;
        const kept: Entry[] = [];

        for (const entry of entries) {
          const url = page.url(entry);
          try {
            const html = await fetchPage(fetchImpl, url);
            const enriched = page.parse(html);
            if (!enriched.keep) continue;
            kept.push({
              ...entry,
              title: enriched.title ?? entry.title,
              url: enriched.localized === true ? url : entry.url,
              summary: enriched.summary ?? entry.summary,
            });
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            warnings.push(`${source.id} page ${url}: ${reason}`);
            if (page.required === false) {
              // Une page facultative en panne ne dégrade jamais une entrée déjà
              // enrichie : l'entrée du disque est gardée telle quelle.
              const previous = readEntryById(rootDir, entry.id);
              if (previous !== null) {
                warnings.push(`${source.id} entry ${entry.id}: page unavailable, existing entry kept`);
                kept.push(previous);
              } else {
                kept.push(entry);
              }
            }
          }
        }

        entries = kept;
      }

      if (source.references) {
        const enriched: Entry[] = [];

        for (const entry of entries) {
          const url = source.references.pageUrl(entry);
          const previous = readEntryById(rootDir, entry.id);
          let references: string[] = [];
          let html: string | null = null;

          try {
            html = await fetchPage(fetchImpl, url);
            references = source.references.parsePage(html);
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            warnings.push(`${source.id} page ${url}: ${reason}`);
            html = null;
          }

          const unchanged =
            previous !== null &&
            JSON.stringify(previous.references) === JSON.stringify(references);

          if (html !== null && references.length > 0 && !unchanged) {
            pagePaths.push(writeRaw(rootDir, html, "html"));
          }

          enriched.push({ ...entry, references });
        }

        entries = enriched;
      }

      // Collecte complémentaire de la même source : ses entrées s'ajoutent à
      // celles du flux, qui gardent leur snapshot et leurs entrées. La source ne
      // conserve aucune réponse brute : le corpus garde les pages qu'il a lues.
      let documentsError: string | null = null;
      if (source.documents) {
        try {
          const result = await source.documents({
            fetchImpl,
            fetchFlux: archiveFetch,
            themes: catalog,
            rootDir,
            ...(now === undefined ? {} : { now }),
          });
          warnings.push(...result.warnings);
          notes.push(...(result.notes ?? []));
          entries.push(...result.entries);
        } catch (error) {
          // Le flux a déjà réussi : ses entrées sont écrites. La passe échoue
          // avec un message qui nomme la source, la collecte sera rejouée.
          documentsError = error instanceof Error ? error.message : String(error);
        }
      }

      const entryPaths = writeEntries(rootDir, assignThemes(entries, catalog));

      results.push({ source: source.id, rawPath, rawPaths: [rawPath], pagePaths, entryPaths });
      // La collecte complémentaire en échec laisse la source non lue : la passe
      // la rejoue, et la dernière lecture réussie ne doit pas avancer.
      if (documentsError === null) reussies.push(source.id);
      if (documentsError !== null) errors.push(`${source.id} documents: ${documentsError}`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      errors.push(`${source.id}: ${reason}`);
    }
  }

  // Les sources lues datent leur dernière lecture réussie, y compris quand la
  // passe échoue ailleurs : ce qui a été lu l'a été.
  noterLectures(rootDir, reussies, (now ?? new Date()).toISOString().slice(0, 10));

  flushUsage(rootDir);

  if (errors.length > 0) {
    throw new Error(errors.join("; "));
  }

  return {
    sources: results,
    entryPaths: results.flatMap((result) => result.entryPaths),
    warnings,
    notes,
  };
}

const USER_AGENT = "vitrine-veille/0.1 (+https://github.com/Beccariavf/vitrine)";

/** Une archive pèse quelques mégaoctets : le délai de la liste ne lui suffit pas. */
const ARCHIVE_TIMEOUT_MS = 120_000;

/**
 * Délai d'un appel réseau. Le point SPARQL CELLAR répond en une vingtaine de
 * secondes sur une requête groupée : il lui faut plus que les appels de liste.
 */
export function delaiPour(url: string): number {
  return url.startsWith(ENDPOINT_SPARQL) ? 60_000 : 10_000;
}

/** Le vrai réseau, borné dans le temps et identifié auprès de la source. */
export const cliFetch: FetchLike = (url, init = {}) =>
  fetch(url, {
    ...init,
    signal: AbortSignal.timeout(delaiPour(url)),
    headers: { "user-agent": USER_AGENT, ...init.headers },
  });

/** Le vrai réseau en flux, pour une archive lue sans être chargée entière. */
const cliFetchFlux: FetchFlux = (url) =>
  fetch(url, {
    signal: AbortSignal.timeout(ARCHIVE_TIMEOUT_MS),
    headers: { "user-agent": USER_AGENT },
  }) as unknown as ReturnType<FetchFlux>;

const calledDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

/** Sources à exécuter : `--source <id>` limite la passe à une seule. */
function choisirSources(argv: string[]): AnySource[] {
  const index = argv.indexOf("--source");
  if (index < 0) return SOURCES;
  const id = argv[index + 1];
  const choisies = SOURCES.filter((source) => source.id === id);
  if (choisies.length === 0) {
    const connues = SOURCES.map((source) => source.id).join(", ");
    throw new Error(`source inconnue « ${id ?? ""} » ; sources : ${connues}`);
  }
  return choisies;
}

if (calledDirectly) {
  try {
    process.loadEnvFile(resolve(process.cwd(), ".env"));
  } catch {
    // Pas de `.env` : les secrets peuvent venir de l'environnement.
  }

  let sources: AnySource[] = SOURCES;
  try {
    sources = choisirSources(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }

  run({ fetchImpl: cliFetch, fetchFlux: cliFetchFlux, rootDir: process.cwd(), sources })
    .then(({ sources, entryPaths, warnings, notes }) => {
      for (const warning of warnings) console.warn(`warning: ${warning}`);
      for (const note of notes) console.log(note);

      for (const source of sources) {
        if (source.rawPath !== "") console.log(`${source.source} snapshot: ${source.rawPath}`);
        if (source.pagePaths.length > 0) {
          console.log(`${source.source} pages: ${source.pagePaths.length}`);
        }
        console.log(`${source.source} entries: ${source.entryPaths.length}`);
      }
      console.log(`entries: ${entryPaths.length}`);
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
