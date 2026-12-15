import React from "react";
import { createRoot } from "react-dom/client";
import CollectionReceivablesModulePage from "../CollectionReceivablesModulePage";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <CollectionReceivablesModulePage />
  </React.StrictMode>,
);
