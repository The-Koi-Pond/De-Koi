const fs = require("node:fs");
const path = require("node:path");

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function listSubdirectories(dirPath) {
  if (!fs.existsSync(dirPath)) return [];
  return fs
    .readdirSync(dirPath, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function discoverFeaturePackages() {
  const featuresRoot = path.join(__dirname, "src", "features");
  const packages = [];

  for (const layer of ["catalog", "runtime", "shell"]) {
    const layerDir = path.join(featuresRoot, layer);
    for (const pkgName of listSubdirectories(layerDir)) {
      packages.push(`${layer}/${pkgName}`);
    }
  }

  const modesDir = path.join(featuresRoot, "modes");
  for (const entryName of listSubdirectories(modesDir)) {
    if (entryName === "shared") {
      const sharedDir = path.join(modesDir, "shared");
      for (const sharedPkg of listSubdirectories(sharedDir)) {
        packages.push(`modes/shared/${sharedPkg}`);
      }
    } else {
      packages.push(`modes/${entryName}`);
    }
  }

  return packages.sort();
}

function buildCrossPackagePrivateImportRules() {
  return discoverFeaturePackages().map((pkg) => {
    const escapedPkg = escapeRegex(pkg);
    const ruleSuffix = pkg.replace(/\//g, "-");
    return {
      name: `no-cross-package-private-imports-${ruleSuffix}`,
      comment: `Import src/features/${pkg} through its public entrypoints instead of private folders.`,
      severity: "error",
      from: {
        path: `^src/(app|shared|engine|features/(?!${escapedPkg}/))`,
      },
      to: {
        path: `^src/features/${escapedPkg}/(components|hooks|stores|state|lib|api|encounter)/`,
      },
    };
  });
}

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      comment: "Circular module dependencies are forbidden.",
      severity: "error",
      from: {},
      to: {
        circular: true,
      },
    },
    {
      name: "shared-must-not-import-features",
      comment: "src/shared is a lower layer and must not depend on src/features.",
      severity: "error",
      from: {
        path: "^src/shared/",
      },
      to: {
        path: "^src/features/",
      },
    },
    {
      name: "shared-must-not-import-app",
      comment: "src/shared is a lower layer and must not depend on src/app.",
      severity: "error",
      from: {
        path: "^src/shared/",
      },
      to: {
        path: "^src/app/",
      },
    },
    {
      name: "engine-must-not-import-tauri-adapters",
      comment: "src/engine must depend on capability ports, not concrete src/shared/api adapters.",
      severity: "error",
      from: {
        path: "^src/engine/",
      },
      to: {
        path: "^src/shared/api/",
      },
    },
    {
      name: "engine-must-not-import-tauri-runtime",
      comment: "src/engine must remain decoupled from @tauri-apps/api.",
      severity: "error",
      from: {
        path: "^src/engine/",
      },
      to: {
        path: "^node_modules/@tauri-apps/api/",
      },
    },
    {
      name: "engine-must-not-import-react",
      comment: "src/engine must remain React-free.",
      severity: "error",
      from: {
        path: "^src/engine/",
      },
      to: {
        path: "^node_modules/(react|react-dom)/",
      },
    },
    {
      name: "engine-must-not-import-zustand",
      comment: "src/engine must remain independent of Zustand UI stores.",
      severity: "error",
      from: {
        path: "^src/engine/",
      },
      to: {
        path: "^node_modules/zustand/",
      },
    },
    {
      name: "catalog-must-not-import-higher-feature-layers",
      comment: "src/features/catalog must not import runtime, modes, or shell feature layers.",
      severity: "error",
      from: {
        path: "^src/features/catalog/",
      },
      to: {
        path: "^src/features/(runtime|modes|shell)/",
      },
    },
    {
      name: "runtime-must-not-import-higher-feature-layers",
      comment: "src/features/runtime must not import modes or shell feature layers.",
      severity: "error",
      from: {
        path: "^src/features/runtime/",
      },
      to: {
        path: "^src/features/(modes|shell)/",
      },
    },
    {
      name: "modes-must-not-import-shell",
      comment: "src/features/modes must not import src/features/shell.",
      severity: "error",
      from: {
        path: "^src/features/modes/",
      },
      to: {
        path: "^src/features/shell/",
      },
    },
    {
      name: "chat-mode-must-not-import-roleplay-game-or-fanfic",
      comment: "Chat/conversation mode must remain isolated from sibling modes.",
      severity: "error",
      from: {
        path: "^src/(engine/modes/chat|features/modes/conversation)/",
      },
      to: {
        path: "^src/(engine/modes/(roleplay|game|fanfic|trance)|features/modes/(roleplay|game|fanfic|trance))/",
      },
    },
    {
      name: "roleplay-mode-must-not-import-chat-game-or-fanfic",
      comment: "Roleplay mode must remain isolated from sibling modes.",
      severity: "error",
      from: {
        path: "^src/(engine/modes/roleplay|features/modes/roleplay)/",
      },
      to: {
        path: "^src/(engine/modes/(chat|game|fanfic|trance)|features/modes/(conversation|game|fanfic|trance))/",
      },
    },
    {
      name: "game-mode-must-not-import-chat-roleplay-or-fanfic",
      comment: "Game mode must remain isolated from sibling modes.",
      severity: "error",
      from: {
        path: "^src/(engine/modes/game|features/modes/game)/",
      },
      to: {
        path: "^src/(engine/modes/(chat|roleplay|fanfic|trance)|features/modes/(conversation|roleplay|fanfic|trance))/",
      },
    },
    {
      name: "fanfic-mode-must-not-import-chat-roleplay-or-game",
      comment: "Fanfic mode must remain isolated from sibling modes and game assets.",
      severity: "error",
      from: {
        path: "^src/(engine/modes/fanfic|features/modes/fanfic)/",
      },
      to: {
        path: "^src/(engine/modes/(chat|roleplay|game|trance)|features/modes/(conversation|roleplay|game|trance)|features/game-assets)/",
      },
    },
    {
      name: "trance-mode-must-not-import-other-modes",
      comment: "Trance mode must remain isolated from sibling modes and game assets.",
      severity: "error",
      from: {
        path: "^src/(engine/modes/trance|features/modes/trance)/",
      },
      to: {
        path: "^src/(engine/modes/(chat|roleplay|game|fanfic)|features/modes/(conversation|roleplay|game|fanfic)|features/game-assets)/",
      },
    },
    {
      name: "shared-mode-ui-must-not-import-concrete-modes",
      comment: "Shared mode UI must stay lower than concrete mode packages.",
      severity: "error",
      from: {
        path: "^src/features/modes/shared/",
      },
      to: {
        path: "^src/features/modes/(conversation|roleplay|game|fanfic|trance)/",
      },
    },
    ...buildCrossPackagePrivateImportRules(),
  ],
  options: {
    doNotFollow: {
      path: "node_modules",
    },
    tsConfig: {
      fileName: "tsconfig.json",
    },
    tsPreCompilationDeps: true,
    combinedDependencies: true,
    exclude: {
      path: "(^dist/|^node_modules/|\\.d\\.ts$)",
    },
    reporterOptions: {
      dot: {
        collapsePattern: "node_modules/[^/]+",
      },
    },
  },
};
