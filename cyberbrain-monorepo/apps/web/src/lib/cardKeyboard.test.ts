import { test } from "node:test";
import assert from "node:assert/strict";
import { isCardActivationKey, shouldFlipCardOnKeyDown } from "./cardKeyboard.ts";

/**
 * Test unitari per `cardKeyboard.ts` (QA 2026-12-03, difetto C): Invio su un
 * controllo annidato (es. il link "Vai alla fonte") non deve girare la
 * carta, perché l'evento di tastiera risale (bubbling) fino al contenitore.
 */

const CARD = { id: "card" };
const NESTED_LINK = { id: "link" };

test("isCardActivationKey accetta solo Invio e Spazio", () => {
  assert.equal(isCardActivationKey("Enter"), true);
  assert.equal(isCardActivationKey(" "), true);
  assert.equal(isCardActivationKey("Tab"), false);
  assert.equal(isCardActivationKey("a"), false);
});

test("shouldFlipCardOnKeyDown: true quando Invio è premuto sulla carta stessa", () => {
  const e = { key: "Enter", target: CARD, currentTarget: CARD };
  assert.equal(shouldFlipCardOnKeyDown(e), true);
});

test("shouldFlipCardOnKeyDown: true quando Spazio è premuto sulla carta stessa", () => {
  const e = { key: " ", target: CARD, currentTarget: CARD };
  assert.equal(shouldFlipCardOnKeyDown(e), true);
});

test("shouldFlipCardOnKeyDown: false quando Invio arriva da un controllo annidato (link 'Vai alla fonte')", () => {
  // Riproduce il difetto C: il link ha un target proprio diverso dalla
  // carta, anche se l'evento risale (bubbling) fino al suo onKeyDown.
  const e = { key: "Enter", target: NESTED_LINK, currentTarget: CARD };
  assert.equal(shouldFlipCardOnKeyDown(e), false);
});

test("shouldFlipCardOnKeyDown: false per un tasto diverso da Invio/Spazio anche sulla carta", () => {
  const e = { key: "Tab", target: CARD, currentTarget: CARD };
  assert.equal(shouldFlipCardOnKeyDown(e), false);
});
