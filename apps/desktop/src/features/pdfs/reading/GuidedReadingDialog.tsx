import { useState } from "react";
import { Button, Checkbox, Dialog, DialogBody } from "@tau/ui";
import { pdfText as t, usePdfI18n } from "../i18n";

export function GuidedReadingDialog({
  open,
  paperTitle,
  skillName,
  onConfirm,
  onDismiss,
  onDisableAutoPrompt,
}: {
  open: boolean;
  paperTitle: string;
  skillName: string;
  onConfirm(): void;
  onDismiss(): void;
  onDisableAutoPrompt(): void;
}) {
  usePdfI18n();
  const [dontAskAgain, setDontAskAgain] = useState(false);

  const commitAutoPrompt = () => {
    if (dontAskAgain) onDisableAutoPrompt();
  };

  const handleDismiss = () => {
    commitAutoPrompt();
    onDismiss();
  };

  const handleConfirm = () => {
    commitAutoPrompt();
    onConfirm();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        if (!next) handleDismiss();
      }}
      onAfterClose={() => setDontAskAgain(false)}
      title={t("study.guidedTitle")}
      size="sm"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={handleDismiss}>
            {t("study.guidedSkip")}
          </Button>
          <Button variant="primary" size="sm" data-autofocus onClick={handleConfirm}>
            {t("study.guidedStart")}
          </Button>
        </>
      }
    >
      <DialogBody>
        <div className="flex flex-col gap-3">
          <p className="text-tau-body text-ink-1 font-medium break-words">{paperTitle}</p>
          <p className="text-tau-meta text-ink-2 leading-relaxed">
            {t("study.guidedDesc", { skill: skillName })}
          </p>
          <Checkbox
            checked={dontAskAgain}
            onChange={e => setDontAskAgain(e.target.checked)}
            label={t("study.guidedDontAsk")}
          />
        </div>
      </DialogBody>
    </Dialog>
  );
}
