/**
 * Logica pura di attivazione da tastiera per la carta di `ReviewDuePage`
 * (QA 2026-12-03, difetto C), separata da React per essere testabile senza
 * DOM/jsdom (non presente in questo pacchetto: nessuna nuova dipendenza).
 *
 * Problema osservato: `onKeyDown` è sulla carta (contenitore con
 * `role="button"`), ma gli eventi di tastiera di controlli annidati (il link
 * "Vai alla fonte" dentro `CitationBlock`, il pulsante "Gira") risalgono
 * (bubbling) fino a questo handler. Un Invio premuto su quel link veniva
 * intercettato qui con `preventDefault()`, che annullava la navigazione del
 * link e girava di nuovo la carta invece di aprire la pagina fonte.
 *
 * Regola: l'attivazione (Invio/Spazio -> gira la carta) va gestita solo
 * quando l'evento è originato sulla carta stessa (`target === currentTarget`),
 * non quando ha già raggiunto la carta risalendo da un controllo interattivo
 * annidato con il proprio target.
 */
export interface CardKeyboardEvent {
  key: string;
  target: unknown;
  currentTarget: unknown;
}

export function isCardActivationKey(key: string): boolean {
  return key === "Enter" || key === " ";
}

/** true se l'evento deve girare la carta (ricevuto dalla carta stessa, non da un controllo annidato). */
export function shouldFlipCardOnKeyDown(e: CardKeyboardEvent): boolean {
  return e.target === e.currentTarget && isCardActivationKey(e.key);
}
