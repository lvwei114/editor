import { Button, Menu } from "@tau/ui";
import { ChevronDown } from "lucide-react";

export function ChoiceMenu<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange(value: NoInfer<T>): void;
}) {
  const current = options.find(o => o.value === value)?.label ?? label;
  return (
    <Menu
      trigger={
        <Button
          variant="secondary"
          size="sm"
          className="max-w-full min-w-0"
          aria-label={`${label}: ${current}`}
        >
          <span className="truncate">{current}</span>
          <ChevronDown size={12} />
        </Button>
      }
    >
      {options.map(o => (
        <Menu.Item key={o.value} onSelect={() => onChange(o.value)}>
          {o.label}
        </Menu.Item>
      ))}
    </Menu>
  );
}
