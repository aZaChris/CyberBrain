# Nota operativa: `drizzle-kit generate` e migrazioni scritte a mano

## Incidente (2026-12-02)

`pnpm --filter @cyberbrain/api run db:generate` ha prodotto `0000_square_thanos.sql`
che ridichiarava da zero tutte le 19 tabelle di `schema.ts` (incluso `healthchecks`).
`pnpm --filter @cyberbrain/api run db:migrate:local` ha poi fallito su
`0001_init.sql` con `table healthchecks already exists`, lasciando il D1 locale in
stato intermedio (0000 applicata, 0001-0004 non applicate).

## Causa confermata

- `0001_init.sql` (Task 2) e `0002_knowledge_core.sql` / `0003_knowledge_core_fts.sql`
  / `0004_seed_registries.sql` (Task 3) sono state scritte **a mano**, mai generate da
  `drizzle-kit generate`. Di conseguenza `apps/api/migrations/meta/` non conteneva
  alcuna cronologia (`_journal.json` / `*_snapshot.json`) prima di questo incidente.
- `drizzle-kit generate` decide cosa emettere confrontando `schema.ts` con l'ultimo
  snapshot in `meta/`. Senza alcuno snapshot precedente, considera lo stato di partenza
  vuoto e scrive l'intero schema corrente come un'unica nuova migrazione (`0000_square_thanos.sql`).
  Non è un bug applicativo: è la conseguenza diretta di non avere mai "baselinato"
  le migrazioni scritte a mano nel meta di drizzle-kit.
- `wrangler d1 migrations apply` non usa `meta/` (non è coinvolto nella causa del
  fallimento di migrazione): applica i file `.sql` in `migrations/` in ordine e tiene
  il proprio stato in una tabella interna del DB D1. Il fallimento su `0001_init.sql`
  è stato un effetto a catena: `0000_square_thanos.sql` (errata) ha creato tutte le
  tabelle, poi `0001_init.sql` ha provato a ricreare `healthchecks` e SQLite lo ha
  rifiutato.

## Correzione applicata in questo intervento

- Rimossa `migrations/0000_square_thanos.sql`.
- Rimossi `migrations/meta/0000_snapshot.json` e `migrations/meta/_journal.json`
  (creati insieme alla migrazione errata). Lo stato di `meta/` torna così quello
  precedente all'incidente: assente, migrazioni 0001-0004 gestite solo a mano.

## Regola valida finché non si fa un baseline vero

**Non eseguire `pnpm --filter @cyberbrain/api run db:generate`** fino a quando non si
decide di investire nel baseline corretto di drizzle-kit (ricostruire a mano
`meta/0000_snapshot.json`..`meta/0003_snapshot.json` + `_journal.json` con uno
snapshot per ciascuna delle 4 migrazioni esistenti, verificato con un
`drizzle-kit generate` di prova che non deve produrre diff). Finché questo non è
fatto, ogni nuova modifica allo schema in Task 4+ va scritta **a mano** come
`0005_...sql` (stesso pattern già usato per 0002-0004), aggiornando `schema.ts` in
parallelo per coerenza con i tipi TS, senza eseguire `db:generate`.
