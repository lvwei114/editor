import { ChevronDown } from "lucide-react";
import { IconButton, Menu } from "@tau/ui";
import { useProjectVideoI18n } from "@/features/projects/components/ProjectView/VideoNoteView/i18n";
import type { OrganizeVisionMode } from "./vision";

export function OrganizeVisionMenu({
  canDescribe,
  onSelect,
}: {
  canDescribe: boolean;
  onSelect: (mode: OrganizeVisionMode) => Promise<void>;
}) {
  const { t } = useProjectVideoI18n();
  return (
    <Menu
      align="end"
      trigger={
        <IconButton title={t("organize.modes")} aria-label={t("organize.modes")}>
          <ChevronDown size={14} />
        </IconButton>
      }
    >
      <Menu.Item onSelect={() => void onSelect("auto")}>{t("organize.modeAuto")}</Menu.Item>
      {canDescribe && (
        <Menu.Item onSelect={() => void onSelect("describe")}>
          {t("organize.modeDescribe")}
        </Menu.Item>
      )}
      <Menu.Item onSelect={() => void onSelect("transcript")}>
        {t("organize.modeTranscript")}
      </Menu.Item>
    </Menu>
  );
}
