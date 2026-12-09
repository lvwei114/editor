import { OrganizeCoursewareMenu } from "@/components/VideoNotePanel/organize/OrganizeCoursewareMenu";
import {
  notebookCoursewareChoices,
  type CoursewareChoice,
} from "@/components/VideoNotePanel/organize/courseware";
import { useState } from "react";
import { ListChecks } from "lucide-react";
import { Button, ConfirmDialog, Tooltip, toast } from "@tau/ui";
import { startVLTask } from "../tasks/runner";
import { useVLTaskStore } from "../tasks/store";
import { useNotebookI18n, NotebookUiError, notebookError } from "../../../i18n";
import { useProjectVideoI18n } from "@/features/projects/components/ProjectView/VideoNoteView/i18n";
import { openLlmAssignment } from "@/services/prerequisites";
import { useLLMConfig } from "@/hooks/useLLMConfig";
import { OrganizeVisionMenu } from "@/components/VideoNotePanel/organize/OrganizeVisionMenu";
import {
  notebookFrameSource,
  supportsImages,
  type OrganizeVisionMode,
} from "@/components/VideoNotePanel/organize/vision";
import type { VLResource } from "@/types/vibe-learning";

export function OrganizeResourceButton({
  resource,
  resources,
  mainDbName,
}: {
  resource: VLResource;
  resources: VLResource[];
  mainDbName: string;
}) {
  const { t } = useNotebookI18n();
  const { t: videoT } = useProjectVideoI18n();
  const { model } = useLLMConfig("videoNoteOrganize");
  const { model: description } = useLLMConfig("videoNoteOrganizeVision");
  const [settings, setSettings] = useState(false);
  const [courseware, setCourseware] = useState<CoursewareChoice | null>(null);
  const choices = notebookCoursewareChoices(resources);
  const selected = choices.find(choice => choice.key === courseware?.key) ?? null;
  const ready = resource.transcriptSegments?.some(s => s.text.trim());
  const running = useVLTaskStore(s =>
    Object.values(s.tasks).some(
      task =>
        task.status === "running" &&
        task.databaseName === mainDbName &&
        task.projectId === resource.projectId &&
        task.organizeResourceId === resource.id
    )
  );
  const run = async (organizeVisionMode: OrganizeVisionMode = "auto") => {
    try {
      const { taskId } = await startVLTask({
        kind: "organize",
        organizeVisionMode,
        organizeCourseware: selected?.source,
        projectId: resource.projectId,
        mainDbName,
        resourceIds: [resource.id],
        resourceNames: [resource.name],
        title: t("resource.organizedTitle", { name: resource.name }),
      });
      useVLTaskStore.getState().requestOpen(resource.projectId, { kind: "task", id: taskId });
    } catch (error) {
      if (error instanceof NotebookUiError && error.messageKey === "task.modelMissing")
        setSettings(true);
      else toast.error(notebookError(error, "generate.startFailed"));
    }
  };
  return (
    <>
      <Tooltip content={ready ? videoT("organize.action") : t("resource.organizeNeedsTranscript")}>
        <span
          tabIndex={ready ? undefined : 0}
          aria-label={ready ? undefined : t("resource.organizeNeedsTranscript")}
        >
          <Button
            size="sm"
            variant="ghost"
            icon={ListChecks}
            disabled={!ready || running}
            onClick={() => void run()}
          >
            {videoT("organize.action")}
          </Button>
        </span>
      </Tooltip>
      {ready && !running && choices.length > 0 && (
        <OrganizeCoursewareMenu selected={selected} onSelect={setCourseware} load={() => choices} />
      )}
      {ready &&
        !running &&
        model &&
        notebookFrameSource(resource) &&
        (supportsImages(model) || supportsImages(description)) && (
          <OrganizeVisionMenu canDescribe={supportsImages(description)} onSelect={run} />
        )}
      <ConfirmDialog
        open={settings}
        onOpenChange={setSettings}
        title={videoT("organize.model")}
        description={videoT("organize.modelHint")}
        confirmText={videoT("settings.open")}
        onConfirm={() => {
          setSettings(false);
          openLlmAssignment("videoNoteOrganize");
        }}
      />
    </>
  );
}
