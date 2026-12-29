import { strict as assert } from "node:assert";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { FEED_URL, PAGE, parseFeed } from "../veille/sources/commission.ts";
import { SOURCES, run } from "../veille/main.ts";
import type { FetchLike, Source } from "../veille/main.ts";
import { assignThemes, readThemes } from "../veille/themes.ts";
import { backfillPages } from "../veille/backfill.ts";
import { readEntryById, writeEntries } from "../veille/write.ts";

const FEED = readFileSync(new URL("./fixtures/commission/rss.xml", import.meta.url), "utf8");
const FR_PAGE = readFileSync(new URL("./fixtures/commission/page-fr.html", import.meta.url), "utf8");
const EN_PAGE = readFileSync(new URL("./fixtures/commission/page-en.html", import.meta.url), "utf8");
const THEMES = readThemes(fileURLToPath(new URL("..", import.meta.url)));
const COMMISSION = SOURCES.find((source): source is Source => source.kind === "rss" && source.id === "commission");
if (COMMISSION === undefined) throw new Error("source commission absente de la passe");
const FRENCH_TITLE =
  "La Commission désigne les services d’informatique en nuage d’Amazon et de Microsoft au titre du règlement sur les marchés numériques";
const FRENCH_URL =
  "https://digital-strategy.ec.europa.eu/fr/news/commission-designates-amazons-and-microsofts-cloud-services-under-digital-markets-act";
const ENGLISH_URL =
  "https://digital-strategy.ec.europa.eu/en/news/commission-designates-amazons-and-microsofts-cloud-services-under-digital-markets-act";

/** Le flux répond, la page enrichissante est en panne. */
const pageEnPanne: FetchLike = async (url) => {
  if (url === FEED_URL) return { ok: true, status: 200, text: async () => FEED };
  throw new Error("HTTP 429");
};

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), "vitrine-commission-"));
}

describe("le flux Commission", () => {
  const entries = parseFeed(FEED);

  it("garde les actualités et écarte événements et consultations", () => {
    assert.equal(entries.length, 3);
    for (const entry of entries) assert.match(entry.url, /\/news\//);
  });

  it("tire le titre français du premier span et garde le titre anglais en titre officiel", () => {
    const entry = entries[0];
    assert.ok(entry);
    assert.equal(entry.source, "commission");
    assert.equal(entry.title, FRENCH_TITLE);
    assert.equal(
      entry.officialTitle,
      "Commission designates Amazon's and Microsoft's cloud services under the Digital Markets Act",
    );
    assert.equal(entry.url, ENGLISH_URL);
    assert.equal(entry.publishedAt, "2026-12-08T08:16:28.000Z");
  });

  it("tire le résumé du chapeau français, jamais de l'auteur ni de la date", () => {
    const entry = entries[0];
    assert.ok(entry);
    assert.match(entry.summary ?? "", /^La Commission européenne a désigné/);
    for (const current of entries) {
      for (const polluant of ["Anonymous", "not verified", "baertal"]) {
        assert.ok(!(current.summary ?? "").includes(polluant), `${current.id} : ${polluant}`);
      }
      assert.doesNotMatch(current.summary ?? "", /\b\d{2}\/\d{2}\/\d{4}\b/);
    }
  });

  it("rend un résumé nul quand l'item n'a pas de chapeau", () => {
    const sansChapeau = FEED.replace(
      /&lt;p class="ecl-page-header-standardised__description"&gt;[\s\S]*?&lt;\/p&gt;/,
      "",
    );
    const [entry] = parseFeed(sansChapeau);
    assert.ok(entry);
    assert.equal(entry.summary, null);
    assert.equal(entry.title, FRENCH_TITLE, "le titre français du span reste lu");
  });

  it("retombe sur le titre du flux quand la description n'a pas de span", () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0"><channel><title>Flux</title>
<item>
  <title>English title</title>
  <link>https://digital-strategy.ec.europa.eu/en/news/english-title</link>
  <description>Description sans balise de titre</description>
  <pubDate>Mon, 26 Oct 2026 09:28:00 +0000</pubDate>
</item>
</channel></rss>`;
    const [entry] = parseFeed(xml);
    assert.ok(entry);
    assert.equal(entry.title, "English title");
    assert.equal(entry.officialTitle, "English title");
    assert.equal(entry.summary, null);
  });

  it("refuse un lien hors domaine", () => {
    const hostile = FEED.replace(
      "https://digital-strategy.ec.europa.eu/en/news/commission-designates-amazons-and-microsofts-cloud-services-under-digital-markets-act",
      "https://example.com/news/ai",
    );
    assert.throws(() => parseFeed(hostile), /leaves digital-strategy.ec.europa.eu/);
  });

  it("refuse un XML invalide", () => {
    assert.throws(() => parseFeed("<rss><channel></rss>"), /not valid XML/);
  });
});

describe("la page française Commission", () => {
  const entry = parseFeed(FEED)[0];

  it("remplace l'URL anglaise par la française", () => {
    assert.ok(entry);
    assert.equal(PAGE.url(entry), FRENCH_URL);
  });

  it("lit le titre et le résumé français", () => {
    const page = PAGE.parse(FR_PAGE);
    assert.equal(page.keep, true);
    assert.equal(page.localized, true);
    assert.equal(page.title, FRENCH_TITLE);
    assert.match(page.summary ?? "", /contrôleurs d’accès/);
  });

  it("garde le français quand la page n'est pas traduite", () => {
    const page = PAGE.parse(EN_PAGE);
    assert.equal(page.keep, true);
    assert.equal(page.localized, undefined);
    assert.equal(page.summary, null);
  });
});

describe("la passe Commission quand la page est en panne", () => {
  it("ne remplace jamais une entrée enrichie déjà sur disque", async () => {
    const root = tempRoot();
    try {
      const fromFeed = parseFeed(FEED)[0];
      assert.ok(fromFeed);
      const previous = assignThemes(
        [{ ...fromFeed, title: "Titre enrichi", summary: "Résumé enrichi", url: FRENCH_URL }],
        THEMES,
      )[0];
      assert.ok(previous);
      writeEntries(root, [previous]);

      const result = await run({
        fetchImpl: pageEnPanne,
        rootDir: root,
        sources: [COMMISSION],
        themes: THEMES,
      });

      assert.deepEqual(readEntryById(root, previous.id), previous);
      assert.match(result.warnings.join(" "), /page unavailable, existing entry kept/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("garde l'entrée du flux, déjà française, quand aucune entrée n'existe", async () => {
    const root = tempRoot();
    try {
      await run({
        fetchImpl: pageEnPanne,
        rootDir: root,
        sources: [COMMISSION],
        themes: THEMES,
      });

      const written = readEntryById(root, parseFeed(FEED)[0]?.id ?? "");
      assert.ok(written);
      assert.equal(written.title, FRENCH_TITLE);
      assert.match(written.summary ?? "", /^La Commission européenne a désigné/);
      assert.equal(written.url, ENGLISH_URL);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("la réparation des entrées Commission", () => {
  it("relit la page française et réécrit titre, résumé et URL", async () => {
    const root = tempRoot();
    try {
      const fromFeed = parseFeed(FEED)[0];
      assert.ok(fromFeed);
      const degraded = {
        ...fromFeed,
        title: "English title",
        url: ENGLISH_URL,
        summary: "Résumé pollué Anonymous (not verified) Tue, 12/08/2026 - 09:16",
      };
      writeEntries(root, [degraded]);

      const fetchImpl: FetchLike = async () => ({ ok: true, status: 200, text: async () => FR_PAGE });
      const result = await backfillPages(root, "commission", fetchImpl);

      assert.equal(result.entries, 1);
      assert.equal(result.rewritten, 1);
      assert.deepEqual(result.warnings, []);
      const repaired = readEntryById(root, degraded.id);
      assert.ok(repaired);
      assert.equal(repaired.title, FRENCH_TITLE);
      assert.match(repaired.summary ?? "", /contrôleurs d’accès/);
      assert.equal(repaired.url, FRENCH_URL);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("retombe sur le snapshot du flux quand la page ne répond pas", async () => {
    const root = tempRoot();
    try {
      const fromFeed = parseFeed(FEED)[0];
      assert.ok(fromFeed);
      const degraded = {
        ...fromFeed,
        title: "English title",
        summary: "Résumé pollué Anonymous (not verified)",
      };
      writeEntries(root, [degraded]);

      mkdirSync(join(root, "data", "raw", "aa"), { recursive: true });
      copyFileSync(
        fileURLToPath(new URL("./fixtures/commission/rss.xml", import.meta.url)),
        join(root, "data", "raw", "aa", "flux.xml"),
      );

      const fetchImpl: FetchLike = async () => {
        throw new Error("HTTP 404");
      };
      const result = await backfillPages(root, "commission", fetchImpl);

      assert.equal(result.rewritten, 1);
      const repaired = readEntryById(root, degraded.id);
      assert.ok(repaired);
      assert.equal(repaired.title, FRENCH_TITLE);
      assert.match(repaired.summary ?? "", /^La Commission européenne a désigné/);
      assert.equal(repaired.url, ENGLISH_URL, "la page absente n'invente pas d'URL française");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("laisse une entrée déjà localisée quand la page échoue", async () => {
    const root = tempRoot();
    try {
      const fromFeed = parseFeed(FEED)[0];
      assert.ok(fromFeed);
      const localized = {
        ...fromFeed,
        title: FRENCH_TITLE,
        summary: "Résumé déjà lu sur la page.",
        url: FRENCH_URL,
      };
      writeEntries(root, [localized]);

      mkdirSync(join(root, "data", "raw", "aa"), { recursive: true });
      copyFileSync(
        fileURLToPath(new URL("./fixtures/commission/rss.xml", import.meta.url)),
        join(root, "data", "raw", "aa", "flux.xml"),
      );

      const fetchImpl: FetchLike = async () => {
        throw new Error("HTTP 404");
      };
      const result = await backfillPages(root, "commission", fetchImpl);

      assert.equal(result.rewritten, 0);
      assert.deepEqual(readEntryById(root, localized.id), localized);
      assert.ok(result.warnings.some((warning) => warning.includes("page indisponible")));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
