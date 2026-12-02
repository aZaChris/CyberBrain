-- Migrazione iniziale: tabella minima per validare D1 + Drizzle end-to-end
-- (task 2 - Fondazione). Scritta a mano perché in questa sessione non è
-- stato possibile eseguire `drizzle-kit generate` (vedi report di consegna);
-- va rigenerata con `pnpm --filter @cyberbrain/api run db:generate` e
-- confrontata con questo file non appena l'ambiente locale è disponibile.
CREATE TABLE `healthchecks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`checked_at` integer NOT NULL,
	`note` text NOT NULL
);
