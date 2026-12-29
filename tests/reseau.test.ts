import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  DELAI_GROS_FICHIER_MS,
  DELAI_RESEAU_MS,
  fetchReseau,
} from "../mcp/corpus/reseau.ts";

describe("les délais réseau par défaut", () => {
  it("vaut 60 s ou 30 min, borne le fetch et respecte un signal fourni", async () => {
    assert.equal(DELAI_RESEAU_MS, 60_000);
    assert.equal(DELAI_GROS_FICHIER_MS, 30 * 60_000);

    const originalFetch = globalThis.fetch;
    const originalTimeout = AbortSignal.timeout;
    const inits: Array<RequestInit | undefined> = [];
    const delais: number[] = [];
    globalThis.fetch = (async (
      _input: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      inits.push(init);
      return new Response("ok");
    }) as typeof fetch;
    AbortSignal.timeout = (ms: number): AbortSignal => {
      delais.push(ms);
      return new AbortController().signal;
    };
    try {
      const reponse = await fetchReseau()("https://example.test/");
      assert.equal(await reponse.text(), "ok");
      const signalFourni = new AbortController().signal;
      await fetchReseau(1_234)("https://example.test/", { signal: signalFourni });
      await fetchReseau(1_234)("https://example.test/");

      assert.deepEqual(delais, [DELAI_RESEAU_MS, 1_234]);
      assert.ok(inits[0]?.signal instanceof AbortSignal);
      assert.equal(inits[1]?.signal, signalFourni);
      assert.ok(inits[2]?.signal instanceof AbortSignal);
    } finally {
      globalThis.fetch = originalFetch;
      AbortSignal.timeout = originalTimeout;
    }
  });
});
