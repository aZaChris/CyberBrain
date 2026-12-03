import type { ReactNode } from "react";
import { useHashRoute } from "./lib/useHashRoute";
import { Nav } from "./components/Nav";
import { StudioPage } from "./pages/StudioPage";
import { ReviewDuePage } from "./pages/ReviewDuePage";
import { QuizPage } from "./pages/QuizPage";
import { ReviewQueuePage } from "./pages/ReviewQueuePage";
import { ApprovedItemsPage } from "./pages/ApprovedItemsPage";
import { GeneratePage } from "./pages/GeneratePage";
import { PathsPage } from "./pages/PathsPage";
import { PathDetailPage } from "./pages/PathDetailPage";
import { SourcePage } from "./pages/SourcePage";

/**
 * Fase 2 (schermate reali), a partire da `apps/web/docs/learning-ux.md`.
 * Router minimo basato su hash (nessuna dipendenza aggiuntiva).
 */
function App() {
  const [segments] = useHashRoute();
  const [root, param] = segments;

  let page: ReactNode;
  switch (root) {
    case "ripasso":
      page = <ReviewDuePage />;
      break;
    case "quiz":
      page = <QuizPage />;
      break;
    case "revisione":
      page = <ReviewQueuePage />;
      break;
    case "approvate":
      page = <ApprovedItemsPage />;
      break;
    case "genera":
      page = <GeneratePage />;
      break;
    case "percorsi":
      page = param ? <PathDetailPage pathId={param} /> : <PathsPage />;
      break;
    case "fonte":
      page = <SourcePage chunkId={param} />;
      break;
    case "studio":
    default:
      page = <StudioPage />;
      break;
  }

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10 focus:rounded-md focus:bg-neutral-900 focus:px-3 focus:py-2 focus:text-white"
      >
        Vai al contenuto principale
      </a>
      <Nav current={root ?? "studio"} />
      <main id="main-content" className="mx-auto max-w-3xl px-4 py-6">
        {page}
      </main>
    </div>
  );
}

export default App;
