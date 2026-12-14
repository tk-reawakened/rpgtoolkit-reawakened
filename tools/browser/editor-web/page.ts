// The standalone editor page's entry: the code editor first, then the page. Modules run in import order.
import "./monaco-entry.ts";
import "./main.tsx";

// A separate scope and cache keep the editor's shell independent of the embedded player.
