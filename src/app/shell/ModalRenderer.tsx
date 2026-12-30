import { lazy, Suspense } from "react";

import type { CardCheckModalProps, CardLintModalProps } from "../../features/catalog/characters/shell";
import type {
  CreateLorebookModalDefaults,
  SaveMomentLoreDraftModalProps,
} from "../../features/catalog/lorebooks/shell";
import { useUIStore } from "../../shared/stores/ui.store";
import { CreditsModal } from "./CreditsModal";

const CreateCharacterModal = lazy(() =>
  import("../../features/catalog/characters/shell").then((m) => ({ default: m.CreateCharacterModal })),
);
const ImportCharacterModal = lazy(() =>
  import("../../features/catalog/characters/shell").then((m) => ({ default: m.ImportCharacterModal })),
);
const CardLintModal = lazy(() =>
  import("../../features/catalog/characters/shell").then((m) => ({ default: m.CardLintModal })),
);
const CardCheckModal = lazy(() =>
  import("../../features/catalog/characters/shell").then((m) => ({ default: m.CardCheckModal })),
);
const CharacterMakerModal = lazy(() =>
  import("../../features/catalog/characters/shell").then((m) => ({ default: m.CharacterMakerModal })),
);
const CharacterCardUpdateModal = lazy(() =>
  import("../../features/catalog/characters/shell").then((m) => ({ default: m.CharacterCardUpdateModal })),
);
const CreateLorebookModal = lazy(() =>
  import("../../features/catalog/lorebooks/shell").then((m) => ({ default: m.CreateLorebookModal })),
);
const ImportLorebookModal = lazy(() =>
  import("../../features/catalog/lorebooks/shell").then((m) => ({ default: m.ImportLorebookModal })),
);
const LorebookMakerModal = lazy(() =>
  import("../../features/catalog/lorebooks/shell").then((m) => ({ default: m.LorebookMakerModal })),
);
const LorebookKeeperReviewModal = lazy(() =>
  import("../../features/catalog/lorebooks/shell").then((m) => ({ default: m.LorebookKeeperReviewModal })),
);
const SaveMomentLoreDraftModal = lazy(() =>
  import("../../features/catalog/lorebooks/shell").then((m) => ({ default: m.SaveMomentLoreDraftModal })),
);
const CreatePresetModal = lazy(() =>
  import("../../features/catalog/presets/shell").then((m) => ({ default: m.CreatePresetModal })),
);
const ImportPresetModal = lazy(() =>
  import("../../features/catalog/presets/shell").then((m) => ({ default: m.ImportPresetModal })),
);
const ImportPersonaModal = lazy(() =>
  import("../../features/catalog/personas/shell").then((m) => ({ default: m.ImportPersonaModal })),
);
const PersonaMakerModal = lazy(() =>
  import("../../features/catalog/personas/shell").then((m) => ({ default: m.PersonaMakerModal })),
);
const CreatePersonaModal = lazy(() =>
  import("../../features/catalog/personas/shell").then((m) => ({ default: m.CreatePersonaModal })),
);
const CreateConnectionModal = lazy(() =>
  import("../../features/shell/connections/shell").then((m) => ({ default: m.CreateConnectionModal })),
);
const STBulkImportModal = lazy(() =>
  import("../../features/shell/imports/shell").then((m) => ({ default: m.STBulkImportModal })),
);

export function ModalRenderer() {
  const modal = useUIStore((s) => s.modal);
  const closeModal = useUIStore((s) => s.closeModal);

  if (!modal?.type) return null;

  const renderModal = () => {
    switch (modal.type) {
      case "create-character":
        return <CreateCharacterModal open onClose={closeModal} />;
      case "import-character":
        return <ImportCharacterModal open onClose={closeModal} />;
      case "card-lint":
        return (
          <CardLintModal open onClose={closeModal} {...(modal.props as Omit<CardLintModalProps, "open" | "onClose">)} />
        );
      case "card-check":
        return (
          <CardCheckModal
            open
            onClose={closeModal}
            {...(modal.props as Omit<CardCheckModalProps, "open" | "onClose">)}
          />
        );
      case "character-maker":
        return <CharacterMakerModal open onClose={closeModal} />;
      case "create-lorebook":
        return (
          <CreateLorebookModal open onClose={closeModal} {...((modal.props ?? {}) as CreateLorebookModalDefaults)} />
        );
      case "import-lorebook":
        return <ImportLorebookModal open onClose={closeModal} />;
      case "lorebook-maker":
        return <LorebookMakerModal open onClose={closeModal} />;
      case "lorebook-keeper-review":
        return <LorebookKeeperReviewModal open onClose={closeModal} />;
      case "save-moment-lore-draft":
        return (
          <SaveMomentLoreDraftModal
            open
            onClose={closeModal}
            {...((modal.props ?? {}) as Omit<SaveMomentLoreDraftModalProps, "open" | "onClose">)}
          />
        );
      case "create-preset":
        return <CreatePresetModal open onClose={closeModal} />;
      case "import-preset":
        return <ImportPresetModal open onClose={closeModal} />;
      case "import-persona":
        return <ImportPersonaModal open onClose={closeModal} />;
      case "persona-maker":
        return <PersonaMakerModal open onClose={closeModal} />;
      case "create-connection":
        return <CreateConnectionModal open onClose={closeModal} />;
      case "create-persona":
        return <CreatePersonaModal open onClose={closeModal} />;
      case "st-bulk-import":
        return <STBulkImportModal open onClose={closeModal} />;
      case "character-card-update":
        return <CharacterCardUpdateModal open onClose={closeModal} />;
      case "credits":
        return <CreditsModal open onClose={closeModal} />;
      default:
        return null;
    }
  };

  return <Suspense fallback={null}>{renderModal()}</Suspense>;
}
