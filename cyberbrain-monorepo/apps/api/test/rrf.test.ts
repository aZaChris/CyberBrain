import { describe, expect, it } from "vitest";
import { dedupeByKey, fuseRrf, type RankedList } from "../src/search/rrf";

describe("fuseRrf", () => {
  it("applica la formula RRF pesata e ordina dal punteggio più alto", () => {
    const lists: RankedList[] = [
      { name: "ident", weight: 2.0, rankedIds: ["c1"], truncated: false },
      { name: "fts", weight: 1.0, rankedIds: ["c2", "c1", "c3"], truncated: false },
    ];
    const fused = fuseRrf(lists);
    // c1: ident rank1 (2.0/61) + fts rank2 (1.0/62); c2: fts rank1 (1.0/61); c3: fts rank3 (1.0/63)
    expect(fused.map((f) => f.id)).toEqual(["c1", "c2", "c3"]);
    expect(fused[0].ranks).toEqual({ ident: 1, fts: 2 });
  });

  it("usa il tie-break deterministico a pari punteggio RRF (invariante R10)", () => {
    const lists: RankedList[] = [
      { name: "fts", weight: 1.0, rankedIds: ["a", "b"], truncated: false },
      { name: "ident", weight: 1.0, rankedIds: ["b", "a"], truncated: false },
    ];
    // Punteggi identici per costruzione (stessa coppia di ranghi scambiata);
    // senza tieBreak il fallback è l'ordine lessicografico sull'id.
    const fused = fuseRrf(lists);
    expect(fused.map((f) => f.id)).toEqual(["a", "b"]);
  });

  it("due fusioni consecutive con lo stesso input producono lo stesso ordine (R10)", () => {
    const lists: RankedList[] = [
      { name: "fts", weight: 1.0, rankedIds: ["x", "y", "z"], truncated: false },
    ];
    const first = fuseRrf(lists).map((f) => f.id);
    const second = fuseRrf(lists).map((f) => f.id);
    expect(first).toEqual(second);
  });

  it("applica il tie-break custom quando fornito", () => {
    const lists: RankedList[] = [
      { name: "fts", weight: 1.0, rankedIds: ["a", "b"], truncated: false },
      { name: "ident", weight: 1.0, rankedIds: ["b", "a"], truncated: false },
    ];
    const fused = fuseRrf(lists, { tieBreak: (a, b) => (a === "b" ? -1 : 1) });
    expect(fused.map((f) => f.id)).toEqual(["b", "a"]);
  });
});

describe("dedupeByKey", () => {
  it("mantiene solo la prima occorrenza per chiave", () => {
    const items = [
      { id: "c1", hash: "h1" },
      { id: "c2", hash: "h1" },
      { id: "c3", hash: "h2" },
    ];
    const result = dedupeByKey(items, (i) => i.hash);
    expect(result.map((i) => i.id)).toEqual(["c1", "c3"]);
  });
});
