import { describe, expect, it } from "vitest";
import { provenanceLabel } from "../src/db/provenance";

describe("provenanceLabel", () => {
  it("source_original + unverified => contenuto_originale", () => {
    expect(
      provenanceLabel({ origin: "source_original", reviewStatus: "unverified", sourceTrust: "untrusted" }),
    ).toBe("contenuto_originale");
  });

  it("source_original + approved => conoscenza_approvata", () => {
    expect(
      provenanceLabel({ origin: "source_original", reviewStatus: "approved", sourceTrust: "trusted" }),
    ).toBe("conoscenza_approvata");
  });

  it("user_note + unverified => suggerimento_non_verificato", () => {
    expect(
      provenanceLabel({ origin: "user_note", reviewStatus: "unverified", sourceTrust: "untrusted" }),
    ).toBe("suggerimento_non_verificato");
  });

  it("user_note + approved => nota_utente", () => {
    expect(
      provenanceLabel({ origin: "user_note", reviewStatus: "approved", sourceTrust: "reviewed" }),
    ).toBe("nota_utente");
  });
});
