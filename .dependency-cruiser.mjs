export default {
  "forbidden": [
    {
      "name": "r1-core-workspace-edges",
      "severity": "error",
      "comment": "packages/core/ may import only its own files (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/core/"
      },
      "to": {
        "path": "^packages/(?!(?:core)/)"
      }
    },
    {
      "name": "r1-core-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/core/ must resolve inside packages/core/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/core/"
      },
      "to": {
        "pathNot": "^packages/core/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-script-tools-workspace-edges",
      "severity": "error",
      "comment": "packages/script-tools/ may import only its own files and packages/core/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/script-tools/"
      },
      "to": {
        "path": "^packages/(?!(?:script-tools|core)/)"
      }
    },
    {
      "name": "r1-script-tools-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/script-tools/ must resolve inside packages/script-tools/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/script-tools/"
      },
      "to": {
        "pathNot": "^packages/script-tools/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-script-cli-workspace-edges",
      "severity": "error",
      "comment": "packages/script-cli/ may import only its own files and packages/core/, packages/script-tools/, packages/script-spec/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/script-cli/"
      },
      "to": {
        "path": "^packages/(?!(?:script-cli|core|script-tools|script-spec)/)"
      }
    },
    {
      "name": "r1-script-cli-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/script-cli/ must resolve inside packages/script-cli/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/script-cli/"
      },
      "to": {
        "pathNot": "^packages/script-cli/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-synth-workspace-edges",
      "severity": "error",
      "comment": "packages/synth/ may import only its own files and packages/core/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/synth/"
      },
      "to": {
        "path": "^packages/(?!(?:synth|core)/)"
      }
    },
    {
      "name": "r1-synth-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/synth/ must resolve inside packages/synth/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/synth/"
      },
      "to": {
        "pathNot": "^packages/synth/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-render-webgl2-workspace-edges",
      "severity": "error",
      "comment": "packages/render-webgl2/ may import only its own files and packages/core/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/render-webgl2/"
      },
      "to": {
        "path": "^packages/(?!(?:render-webgl2|core)/)"
      }
    },
    {
      "name": "r1-render-webgl2-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/render-webgl2/ must resolve inside packages/render-webgl2/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/render-webgl2/"
      },
      "to": {
        "pathNot": "^packages/render-webgl2/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-runner-harness-workspace-edges",
      "severity": "error",
      "comment": "packages/runner-harness/ may import only its own files and packages/core/, packages/synth/, packages/plugin-tk2-compat/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/runner-harness/"
      },
      "to": {
        "path": "^packages/(?!(?:runner-harness|core|synth|plugin-tk2-compat)/)"
      }
    },
    {
      "name": "r1-runner-harness-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/runner-harness/ must resolve inside packages/runner-harness/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/runner-harness/"
      },
      "to": {
        "pathNot": "^packages/runner-harness/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-runner-headless-workspace-edges",
      "severity": "error",
      "comment": "packages/runner-headless/ may import only its own files and packages/core/, packages/runner-harness/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/runner-headless/"
      },
      "to": {
        "path": "^packages/(?!(?:runner-headless|core|runner-harness)/)"
      }
    },
    {
      "name": "r1-runner-headless-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/runner-headless/ must resolve inside packages/runner-headless/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/runner-headless/"
      },
      "to": {
        "pathNot": "^packages/runner-headless/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-runner-web-workspace-edges",
      "severity": "error",
      "comment": "packages/runner-web/ may import only its own files and packages/core/, packages/synth/, packages/render-webgl2/, packages/runner-harness/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/runner-web/"
      },
      "to": {
        "path": "^packages/(?!(?:runner-web|core|synth|render-webgl2|runner-harness)/)"
      }
    },
    {
      "name": "r1-runner-web-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/runner-web/ must resolve inside packages/runner-web/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/runner-web/"
      },
      "to": {
        "pathNot": "^packages/runner-web/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-runner-desktop-workspace-edges",
      "severity": "error",
      "comment": "packages/runner-desktop/ may import only its own files and packages/core/, packages/synth/, packages/render-webgl2/, packages/runner-harness/, packages/runner-web/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/runner-desktop/"
      },
      "to": {
        "path": "^packages/(?!(?:runner-desktop|core|synth|render-webgl2|runner-harness|runner-web)/)"
      }
    },
    {
      "name": "r1-runner-desktop-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/runner-desktop/ must resolve inside packages/runner-desktop/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/runner-desktop/"
      },
      "to": {
        "pathNot": "^packages/runner-desktop/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-runner-mobile-workspace-edges",
      "severity": "error",
      "comment": "packages/runner-mobile/ may import only its own files and packages/runner-web/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/runner-mobile/"
      },
      "to": {
        "path": "^packages/(?!(?:runner-mobile|runner-web)/)"
      }
    },
    {
      "name": "r1-runner-mobile-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/runner-mobile/ must resolve inside packages/runner-mobile/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/runner-mobile/"
      },
      "to": {
        "pathNot": "^packages/runner-mobile/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-lsp-workspace-edges",
      "severity": "error",
      "comment": "packages/lsp/ may import only its own files and packages/core/, packages/script-tools/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/lsp/"
      },
      "to": {
        "path": "^packages/(?!(?:lsp|core|script-tools)/)"
      }
    },
    {
      "name": "r1-lsp-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/lsp/ must resolve inside packages/lsp/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/lsp/"
      },
      "to": {
        "pathNot": "^packages/lsp/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-script-spec-workspace-edges",
      "severity": "error",
      "comment": "packages/script-spec/ may import only its own files and packages/core/, packages/runner-harness/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/script-spec/"
      },
      "to": {
        "path": "^packages/(?!(?:script-spec|core|runner-harness)/)"
      }
    },
    {
      "name": "r1-script-spec-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/script-spec/ must resolve inside packages/script-spec/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/script-spec/"
      },
      "to": {
        "pathNot": "^packages/script-spec/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-dap-workspace-edges",
      "severity": "error",
      "comment": "packages/dap/ may import only its own files and packages/core/, packages/runner-harness/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/dap/"
      },
      "to": {
        "path": "^packages/(?!(?:dap|core|runner-harness)/)"
      }
    },
    {
      "name": "r1-dap-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/dap/ must resolve inside packages/dap/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/dap/"
      },
      "to": {
        "pathNot": "^packages/dap/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-platform-services-workspace-edges",
      "severity": "error",
      "comment": "packages/platform-services/ may import only its own files (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/platform-services/"
      },
      "to": {
        "path": "^packages/(?!(?:platform-services)/)"
      }
    },
    {
      "name": "r1-platform-services-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/platform-services/ must resolve inside packages/platform-services/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/platform-services/"
      },
      "to": {
        "pathNot": "^packages/platform-services/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-editor-model-workspace-edges",
      "severity": "error",
      "comment": "packages/editor-model/ may import only its own files and packages/core/, packages/native-data-import/, packages/platform-services/, packages/native-data/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/editor-model/"
      },
      "to": {
        "path": "^packages/(?!(?:editor-model|core|native-data-import|platform-services|native-data)/)"
      }
    },
    {
      "name": "r1-editor-model-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/editor-model/ must resolve inside packages/editor-model/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/editor-model/"
      },
      "to": {
        "pathNot": "^packages/editor-model/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-editor-ui-workspace-edges",
      "severity": "error",
      "comment": "packages/editor-ui/ may import only its own files and packages/render-webgl2/, packages/core/, packages/runner-web/, packages/script-spec/, packages/editor-model/, packages/platform-services/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/editor-ui/"
      },
      "to": {
        "path": "^packages/(?!(?:editor-ui|render-webgl2|core|runner-web|script-spec|editor-model|platform-services)/)"
      }
    },
    {
      "name": "r1-editor-ui-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/editor-ui/ must resolve inside packages/editor-ui/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/editor-ui/"
      },
      "to": {
        "pathNot": "^packages/editor-ui/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-host-vscode-workspace-edges",
      "severity": "error",
      "comment": "packages/host-vscode/ may import only its own files and packages/lsp/, packages/dap/, packages/editor-model/, packages/editor-ui/, packages/platform-services/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/host-vscode/"
      },
      "to": {
        "path": "^packages/(?!(?:host-vscode|lsp|dap|editor-model|editor-ui|platform-services)/)"
      }
    },
    {
      "name": "r1-host-vscode-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/host-vscode/ must resolve inside packages/host-vscode/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/host-vscode/"
      },
      "to": {
        "pathNot": "^packages/host-vscode/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-host-web-workspace-edges",
      "severity": "error",
      "comment": "packages/host-web/ may import only its own files and packages/lsp/, packages/editor-model/, packages/editor-ui/, packages/platform-services/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/host-web/"
      },
      "to": {
        "path": "^packages/(?!(?:host-web|lsp|editor-model|editor-ui|platform-services)/)"
      }
    },
    {
      "name": "r1-host-web-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/host-web/ must resolve inside packages/host-web/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/host-web/"
      },
      "to": {
        "pathNot": "^packages/host-web/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-host-desktop-workspace-edges",
      "severity": "error",
      "comment": "packages/host-desktop/ may import only its own files and packages/lsp/, packages/editor-ui/, packages/platform-services/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/host-desktop/"
      },
      "to": {
        "path": "^packages/(?!(?:host-desktop|lsp|editor-ui|platform-services)/)"
      }
    },
    {
      "name": "r1-host-desktop-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/host-desktop/ must resolve inside packages/host-desktop/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/host-desktop/"
      },
      "to": {
        "pathNot": "^packages/host-desktop/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-plugin-tk2-compat-workspace-edges",
      "severity": "error",
      "comment": "packages/plugin-tk2-compat/ may import only its own files and packages/core/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/plugin-tk2-compat/"
      },
      "to": {
        "path": "^packages/(?!(?:plugin-tk2-compat|core)/)"
      }
    },
    {
      "name": "r1-plugin-tk2-compat-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/plugin-tk2-compat/ must resolve inside packages/plugin-tk2-compat/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/plugin-tk2-compat/"
      },
      "to": {
        "pathNot": "^packages/plugin-tk2-compat/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-native-data-workspace-edges",
      "severity": "error",
      "comment": "packages/native-data/ may import only its own files (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/native-data/"
      },
      "to": {
        "path": "^packages/(?!(?:native-data)/)"
      }
    },
    {
      "name": "r1-native-data-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/native-data/ must resolve inside packages/native-data/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/native-data/"
      },
      "to": {
        "pathNot": "^packages/native-data/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-native-data-cli-workspace-edges",
      "severity": "error",
      "comment": "packages/native-data-cli/ may import only its own files and packages/core/, packages/native-data/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/native-data-cli/"
      },
      "to": {
        "path": "^packages/(?!(?:native-data-cli|core|native-data)/)"
      }
    },
    {
      "name": "r1-native-data-cli-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/native-data-cli/ must resolve inside packages/native-data-cli/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/native-data-cli/"
      },
      "to": {
        "pathNot": "^packages/native-data-cli/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-native-data-import-workspace-edges",
      "severity": "error",
      "comment": "packages/native-data-import/ may import only its own files and packages/core/, packages/native-data/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/native-data-import/"
      },
      "to": {
        "path": "^packages/(?!(?:native-data-import|core|native-data)/)"
      }
    },
    {
      "name": "r1-native-data-import-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/native-data-import/ must resolve inside packages/native-data-import/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/native-data-import/"
      },
      "to": {
        "pathNot": "^packages/native-data-import/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r1-native-data-rename-workspace-edges",
      "severity": "error",
      "comment": "packages/native-data-rename/ may import only its own files and packages/native-data/, packages/native-data-cli/ (G2 rule 5, AD-22; tools/deps/edges.json).",
      "from": {
        "path": "^packages/native-data-rename/"
      },
      "to": {
        "path": "^packages/(?!(?:native-data-rename|native-data|native-data-cli)/)"
      }
    },
    {
      "name": "r1-native-data-rename-no-relative-escape",
      "severity": "error",
      "comment": "a relative import in packages/native-data-rename/ must resolve inside packages/native-data-rename/ (G2 rule 5, AD-22).",
      "from": {
        "path": "^packages/native-data-rename/"
      },
      "to": {
        "pathNot": "^packages/native-data-rename/",
        "dependencyTypes": [
          "local"
        ],
        "dependencyTypesNot": [
          "aliased"
        ]
      }
    },
    {
      "name": "r2-no-deep-package-imports",
      "severity": "error",
      "comment": "a package is reached only through its public entry point `@tk-reawakened/<pkg>` (AD-22); a subpath is never exported.",
      "from": {},
      "to": {
        "path": "^@tk-reawakened/[^/]+/."
      }
    },
    {
      "name": "r6-testing-entry-only-in-tests",
      "severity": "error",
      "comment": "a package's `./testing` entry (src/testing.ts) is for tests: only a file under packages/<pkg>/test/ imports another package's (AD-22). Every other file of a package is guarded, not only src/, because the `./testing` path mapping stops r2 seeing it.",
      "from": {
        "path": "^packages/([^/]+)/",
        "pathNot": "^packages/[^/]+/test/"
      },
      "to": {
        "path": "^packages/[^/]+/src/testing\\.ts$",
        "pathNot": "^packages/$1/"
      }
    },
    {
      "name": "r3-render-engines-only-in-render",
      "severity": "error",
      "comment": "third-party render engines are confined to a renderer implementation, packages/runner-*/src/render/** (G4 rule 4).",
      "from": {
        "pathNot": "^packages/runner-[^/]+/src/render/"
      },
      "to": {
        "path": "node_modules/(\\.pnpm/)?((phaser|pixi\\.js|excalibur)[@/]|@pixi/)"
      }
    },
    {
      "name": "r5-lsp-no-node",
      "severity": "error",
      "comment": "packages/lsp/src/ imports no Node built-in: the transport lives with the host (TOOL-1; G2).",
      "from": {
        "path": "^packages/lsp/src/"
      },
      "to": {
        "dependencyTypes": [
          "core"
        ]
      }
    },
    {
      "name": "r4-script-tools-no-node",
      "severity": "error",
      "comment": "packages/script-tools/src/ imports no Node built-in: it is a pure library over core (G2; docs/spec/engine/rpgcode-tooling.md#tool-3).",
      "from": {
        "path": "^packages/script-tools/src/"
      },
      "to": {
        "dependencyTypes": [
          "core"
        ]
      }
    }
  ],
  "options": {
    "tsPreCompilationDeps": true,
    "tsConfig": {
      "fileName": "tsconfig.depcruise.json"
    },
    "enhancedResolveOptions": {
      "exportsFields": [
        "exports"
      ]
    },
    "doNotFollow": {
      "path": "node_modules"
    },
    "preserveSymlinks": false,
    "exclude": {
      "path": [
        "(^|/)packages/core/dist/",
        "(^|/)packages/core/test/fixtures/",
        "(^|/)packages/script-tools/dist/",
        "(^|/)packages/script-tools/test/fixtures/",
        "(^|/)packages/script-cli/dist/",
        "(^|/)packages/script-cli/test/fixtures/",
        "(^|/)packages/synth/dist/",
        "(^|/)packages/synth/test/fixtures/",
        "(^|/)packages/render-webgl2/dist/",
        "(^|/)packages/render-webgl2/test/fixtures/",
        "(^|/)packages/runner-harness/dist/",
        "(^|/)packages/runner-harness/test/fixtures/",
        "(^|/)packages/runner-headless/dist/",
        "(^|/)packages/runner-headless/test/fixtures/",
        "(^|/)packages/runner-web/dist/",
        "(^|/)packages/runner-web/test/fixtures/",
        "(^|/)packages/runner-desktop/dist/",
        "(^|/)packages/runner-desktop/test/fixtures/",
        "(^|/)packages/runner-mobile/dist/",
        "(^|/)packages/runner-mobile/test/fixtures/",
        "(^|/)packages/lsp/dist/",
        "(^|/)packages/lsp/test/fixtures/",
        "(^|/)packages/script-spec/dist/",
        "(^|/)packages/script-spec/test/fixtures/",
        "(^|/)packages/dap/dist/",
        "(^|/)packages/dap/test/fixtures/",
        "(^|/)packages/platform-services/dist/",
        "(^|/)packages/platform-services/test/fixtures/",
        "(^|/)packages/editor-model/dist/",
        "(^|/)packages/editor-model/test/fixtures/",
        "(^|/)packages/editor-ui/dist/",
        "(^|/)packages/editor-ui/test/fixtures/",
        "(^|/)packages/host-vscode/dist/",
        "(^|/)packages/host-vscode/test/fixtures/",
        "(^|/)packages/host-web/dist/",
        "(^|/)packages/host-web/test/fixtures/",
        "(^|/)packages/host-desktop/dist/",
        "(^|/)packages/host-desktop/test/fixtures/",
        "(^|/)packages/plugin-tk2-compat/dist/",
        "(^|/)packages/plugin-tk2-compat/test/fixtures/",
        "(^|/)packages/native-data/dist/",
        "(^|/)packages/native-data/test/fixtures/",
        "(^|/)packages/native-data-cli/dist/",
        "(^|/)packages/native-data-cli/test/fixtures/",
        "(^|/)packages/native-data-import/dist/",
        "(^|/)packages/native-data-import/test/fixtures/",
        "(^|/)packages/native-data-rename/dist/",
        "(^|/)packages/native-data-rename/test/fixtures/"
      ]
    }
  }
};
