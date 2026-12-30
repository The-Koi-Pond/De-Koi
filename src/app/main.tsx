import "../styles/globals.css";

import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { apiQueryRetryDelay, shouldRetryApiQuery } from "../shared/api/query-retry";
import { registerPreloadErrorRecovery } from "../shared/lib/browser-runtime";
import { markPerformanceMilestone } from "../shared/lib/performance-diagnostics";
import { App } from "./App";
import { GlobalErrorBoundary, installGlobalErrorDiagnostics, reportReactRootError } from "./GlobalErrorBoundary";

installGlobalErrorDiagnostics();
registerPreloadErrorRecovery();
markPerformanceMilestone("app.boot");

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      networkMode: "offlineFirst",
      staleTime: 30_000,
      retry: shouldRetryApiQuery,
      retryDelay: apiQueryRetryDelay,
      refetchOnWindowFocus: false,
    },
    mutations: {
      networkMode: "offlineFirst",
    },
  },
});

const rootElement = document.getElementById("root");
if (rootElement) {
  ReactDOM.createRoot(rootElement, {
    onCaughtError(error, errorInfo) {
      reportReactRootError("caught", error, errorInfo);
    },
    onUncaughtError(error, errorInfo) {
      reportReactRootError("uncaught", error, errorInfo);
    },
    onRecoverableError(error, errorInfo) {
      reportReactRootError("recoverable", error, errorInfo);
    },
  }).render(
    <React.StrictMode>
      <GlobalErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <App />
        </QueryClientProvider>
      </GlobalErrorBoundary>
    </React.StrictMode>,
  );
}
