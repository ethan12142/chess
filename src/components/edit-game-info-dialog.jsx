import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { TIME_CONTROLS } from "@/hooks/use-chess-clock";
import { TIME_CLASS_LABELS, timeClassOf } from "@/lib/archive-view";
import { timeControlLabel } from "@/lib/clock";
import {
  applyHeaderEdits,
  inputDateToPgn,
  normalizeTimeControlInput,
  pgnDateToInput,
  RESULT_OPTIONS,
} from "@/lib/game-info-edit";

// The clock presets, as PGN TimeControl values ("180+2").
// Plus 90+30, the usual over-the-board tournament control.
const PRESETS = [
  ...TIME_CONTROLS.map((tc) => ({
    value: `${tc.time / 1000}+${tc.inc / 1000}`,
    label: tc.display,
  })),
  { value: "5400+30", label: "90+30" },
];

const Field = ({ label, children, hint }) => (
  <label className="block space-y-1">
    <span className="text-xs font-medium text-muted-foreground">{label}</span>
    {children}
    {hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}
  </label>
);

const NameChips = ({ names, onPick }) =>
  names.length > 0 && (
    <div className="flex flex-wrap gap-1 pt-0.5">
      {names.map((name) => (
        <button
          key={name}
          type="button"
          onClick={() => onPick(name)}
          className="px-1.5 py-0.5 rounded text-[10px] border border-border text-muted-foreground hover:text-foreground hover:border-primary/50"
        >
          填入 {name}
        </button>
      ))}
    </div>
  );

/**
 * Edit an archived game's players, date, time control and result — for
 * pasted PGNs with placeholder names or no TimeControl. Mount it with a
 * `key` per game so the form starts from that game's values.
 * @param {{ record: object|null, myAccounts: string[], onSave: (record: object) => Promise<void>, onClose: () => void }} props
 */
export default function EditGameInfoDialog({
  record,
  myAccounts,
  onSave,
  onClose,
}) {
  const headers = record?.headers ?? {};
  const [white, setWhite] = useState(headers.White ?? "");
  const [black, setBlack] = useState(headers.Black ?? "");
  const [date, setDate] = useState(pgnDateToInput(headers.Date));
  const [timeControl, setTimeControl] = useState(
    timeControlLabel(headers.TimeControl) ?? "",
  );
  const [result, setResult] = useState(headers.Result ?? "*");
  const [saving, setSaving] = useState(false);

  const normalized = normalizeTimeControlInput(timeControl);
  const timeClass = normalized ? timeClassOf(normalized) : null;

  const handleSave = async () => {
    if (normalized === null) return;
    setSaving(true);
    try {
      await onSave(
        applyHeaderEdits(record, {
          White: white,
          Black: black,
          Date: inputDateToPgn(date),
          TimeControl: normalized,
          Result: result,
        }),
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={Boolean(record)} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>編輯棋局資訊</DialogTitle>
        </DialogHeader>

        <div className="space-y-3">
          <p className="text-[11px] text-muted-foreground">
            選手名字要和「管理使用者與帳號」裡的帳號一樣，這盤棋才會算進弱點統計和戰術本。
          </p>

          <div className="grid grid-cols-2 gap-3">
            <Field label="白方">
              <Input value={white} onChange={(e) => setWhite(e.target.value)} />
              <NameChips names={myAccounts} onPick={setWhite} />
            </Field>
            <Field label="黑方">
              <Input value={black} onChange={(e) => setBlack(e.target.value)} />
              <NameChips names={myAccounts} onPick={setBlack} />
            </Field>
          </div>

          <Field
            label="時制（分鐘+每步加秒）"
            hint={
              normalized === null
                ? "格式像 15+10 或 3+2"
                : timeClass
                  ? `→ ${TIME_CLASS_LABELS[timeClass]}`
                  : "留空＝不知道"
            }
          >
            <Input
              value={timeControl}
              placeholder="15+10"
              onChange={(e) => setTimeControl(e.target.value)}
              aria-invalid={normalized === null}
            />
            <div className="flex flex-wrap gap-1 pt-0.5">
              {PRESETS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => setTimeControl(p.label)}
                  className={`px-1.5 py-0.5 rounded text-[10px] border ${
                    normalized === p.value
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="日期">
              <Input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </Field>
            <Field label="結果">
              <select
                value={result}
                onChange={(e) => setResult(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
              >
                {RESULT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" size="sm" onClick={onClose}>
              取消
            </Button>
            <Button
              size="sm"
              onClick={handleSave}
              disabled={saving || normalized === null}
            >
              儲存
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
