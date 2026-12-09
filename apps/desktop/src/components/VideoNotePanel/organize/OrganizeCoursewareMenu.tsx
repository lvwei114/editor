import { useState } from "react";
import { BookOpen } from "lucide-react";
import { IconButton, Menu, toast } from "@tau/ui";
import { useProjectVideoI18n } from "@/features/projects/components/ProjectView/VideoNoteView/i18n";
import type { CoursewareChoice } from "./courseware";

export function OrganizeCoursewareMenu({
  selected,
  onSelect,
  load,
}: {
  selected: CoursewareChoice | null;
  onSelect: (choice: CoursewareChoice | null) => void;
  load: () => CoursewareChoice[] | Promise<CoursewareChoice[]>;
}) {
  const { t } = useProjectVideoI18n();
  const [options, setOptions] = useState<CoursewareChoice[] | null>(null);
  const title = t("organize.courseware");
  return (
    <Menu
      align="end"
      onOpenChange={open => {
        if (!open) return;
        setOptions(null);
        void Promise.resolve()
          .then(load)
          .then(setOptions)
          .catch(error => {
            console.warn("[Courseware] Could not load choices", error);
            setOptions([]);
            toast.error(t("organize.coursewareLoadFailed"));
          });
      }}
      trigger={
        <IconButton
          title={selected ? `${title}: ${selected.label}` : title}
          aria-label={title}
          aria-pressed={!!selected}
          className="aria-pressed:bg-selected aria-pressed:text-accent-text"
        >
          <BookOpen size={16} />
        </IconButton>
      }
    >
      <Menu.RadioGroup
        value={selected?.key ?? ""}
        onValueChange={key => onSelect(options?.find(option => option.key === key) ?? null)}
      >
        <Menu.RadioItem value="">{t("organize.noCourseware")}</Menu.RadioItem>
        {options?.map(option => (
          <Menu.RadioItem key={option.key} value={option.key}>
            {option.label}
          </Menu.RadioItem>
        ))}
      </Menu.RadioGroup>
      {!options ? (
        <Menu.Item disabled>{t("organize.preparing")}</Menu.Item>
      ) : (
        !options.length && <Menu.Item disabled>{t("organize.coursewareEmpty")}</Menu.Item>
      )}
    </Menu>
  );
}
