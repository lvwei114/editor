import { useState } from "react";
import { Button, toast } from "@tau/ui";
import { useQueryClient } from "@tanstack/react-query";
import { usePage } from "@/page/PageProvider";
import { createReadingNotebook } from "@/commands/pdf";
import { addVLIndexTask } from "@/commands/vibe-learning";
import { useDatabaseCommands } from "@/hooks/useDatabaseCommands";
import { getDatabaseConnection } from "@/services/command-context";
import useSettingStore from "@/stores/useSettingStore";
import type { Pdf } from "@/types";
import { useDatabaseReady } from "../queries";
import { pdfText as t } from "../i18n";
const writes = { createReadingNotebook, addVLIndexTask };
export function SaveNotebook({ pdf, beforeSave }: { pdf: Pdf; beforeSave?(): Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const { database } = useDatabaseReady();
  const { commands, connectionId } = useDatabaseCommands(writes, database);
  const { navigator } = usePage();
  const client = useQueryClient();
  return (
    <Button
      size="sm"
      loading={busy}
      onClick={async () => {
        if (busy) return;
        setBusy(true);
        try {
          await beforeSave?.();
          const result = await commands.createReadingNotebook(pdf.id);
          void client.invalidateQueries({ queryKey: ["vibe-learning", "list"] });
          try {
            await commands.addVLIndexTask({ ...result, mainDbName: database, type: "full" });
          } catch {
            toast.warning(t("study.indexLater"));
          }
          if (
            useSettingStore.getState().setting.database.active === database &&
            getDatabaseConnection(database)?.connectionId === connectionId
          )
            navigator.push("vibe-learning-detail", { id: result.projectId });
        } catch (error) {
          toast.error(String(error));
        } finally {
          setBusy(false);
        }
      }}
    >
      {t("study.saveBook")}
    </Button>
  );
}
