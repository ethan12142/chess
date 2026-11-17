import { Plus, Trash2, UserPlus, X } from "lucide-react";
import { useState } from "react";

import { ProfileAvatar } from "@/components/profile-switcher";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { PLATFORMS, PROFILE_COLORS, withAccount } from "@/lib/profiles";
import useGameArchiveStore from "@/store/use-game-archive-store";
import useProfileStore from "@/store/use-profile-store";
import useTacticsNotebookStore from "@/store/use-tactics-notebook-store";

const SectionLabel = ({ children }) => (
  <p className="text-xs font-semibold text-muted-foreground">{children}</p>
);

/** Add / remove the online accounts that belong to a profile. */
const AccountsEditor = ({ profile, onChange }) => {
  const [platform, setPlatform] = useState("chess.com");
  const [username, setUsername] = useState("");

  const add = () => {
    const updated = withAccount(profile, platform, username);
    if (updated !== profile) onChange(updated.accounts);
    setUsername("");
  };

  return (
    <div className="space-y-2">
      {profile.accounts.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          還沒有帳號。加入後，Weakness Dashboard
          和戰術筆記本才知道哪一方是這個人。
        </p>
      ) : (
        <div className="space-y-1">
          {profile.accounts.map((account, index) => (
            <div
              key={`${account.platform}-${account.username}`}
              className="flex items-center gap-2 rounded-md border border-border bg-secondary/30 px-2.5 py-1.5 text-sm"
            >
              <span className="w-20 text-[11px] text-muted-foreground">
                {PLATFORMS[account.platform]?.label || account.platform}
              </span>
              <span className="flex-1 truncate">{account.username}</span>
              <button
                onClick={() =>
                  onChange(
                    profile.accounts.filter((_, index_) => index_ !== index),
                  )
                }
                title="移除帳號"
                className="p-0.5 rounded text-muted-foreground hover:text-destructive"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="flex gap-1.5">
        <select
          value={platform}
          onChange={(e) => setPlatform(e.target.value)}
          className="h-9 rounded-md border border-border bg-background px-2 text-xs"
        >
          {Object.entries(PLATFORMS).map(([key, { label }]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <Input
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
          placeholder="使用者名稱（小號也可以加）"
          className="h-9 text-sm"
        />
        <Button size="sm" onClick={add} disabled={!username.trim()}>
          <Plus className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
};

/** Set or remove a profile's PIN. */
const PinEditor = ({ profile }) => {
  const setPin = useProfileStore((s) => s.setPin);
  const [pin, setPinDraft] = useState("");
  const [message, setMessage] = useState("");

  return (
    <div className="space-y-1.5">
      <div className="flex gap-1.5">
        <Input
          type="password"
          inputMode="numeric"
          maxLength={8}
          value={pin}
          onChange={(e) => setPinDraft(e.target.value.replaceAll(/\D/g, ""))}
          placeholder={profile.pinHash ? "輸入新 PIN 以更換" : "4 位數字以上"}
          className="h-9 text-sm"
        />
        <Button
          size="sm"
          variant="secondary"
          disabled={pin.length < 4}
          onClick={async () => {
            await setPin(profile.id, pin);
            setPinDraft("");
            setMessage("已設定 PIN。");
          }}
        >
          設定
        </Button>
        {profile.pinHash && (
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              await setPin(profile.id, "");
              setMessage("已移除 PIN。");
            }}
          >
            移除
          </Button>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {message ||
          (profile.pinHash
            ? "切換到這個使用者時需要輸入 PIN。"
            : "選用：避免學生點進別人的檔案。這只是簡單的門鎖，不是真正的加密。")}
      </p>
    </div>
  );
};

/**
 * Manage local player profiles: create, rename, color, tracked accounts,
 * PIN, delete. Changes save immediately.
 * @param {{ open: boolean, onOpenChange: (open: boolean) => void }} props
 */
export default function ProfileManagerDialog({ open, onOpenChange }) {
  const profiles = useProfileStore((s) => s.profiles);
  const activeProfileId = useProfileStore((s) => s.activeProfileId);
  const addProfile = useProfileStore((s) => s.addProfile);
  const updateProfile = useProfileStore((s) => s.updateProfile);
  const deleteProfile = useProfileStore((s) => s.deleteProfile);

  const [selectedId, setSelectedId] = useState(activeProfileId);
  const [confirmName, setConfirmName] = useState("");
  const selected =
    profiles.find((p) => p.id === selectedId) ??
    profiles.find((p) => p.id === activeProfileId);

  const select = (id) => {
    setSelectedId(id);
    setConfirmName("");
  };

  const handleAdd = () => {
    const color = PROFILE_COLORS[profiles.length % PROFILE_COLORS.length];
    const profile = addProfile({ name: `學生 ${profiles.length + 1}`, color });
    select(profile.id);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle>使用者與帳號</DialogTitle>
          <DialogDescription>
            每個使用者有自己的棋局庫、弱點分析和戰術筆記本。資料只存在這台電腦的瀏覽器裡。
          </DialogDescription>
        </DialogHeader>

        <div className="flex gap-4 min-h-0 flex-1">
          {/* Profile list */}
          <div className="w-44 shrink-0 space-y-1 overflow-y-auto">
            {profiles.map((profile) => (
              <button
                key={profile.id}
                onClick={() => select(profile.id)}
                className={`w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors ${
                  profile.id === selected?.id
                    ? "bg-primary/15 text-foreground"
                    : "hover:bg-secondary text-muted-foreground"
                }`}
              >
                <ProfileAvatar profile={profile} />
                <span className="truncate flex-1">{profile.name}</span>
                {profile.id === activeProfileId && (
                  <span className="text-[10px] text-primary">使用中</span>
                )}
              </button>
            ))}
            <button
              onClick={handleAdd}
              className="w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-primary hover:bg-primary/10"
            >
              <UserPlus className="h-4 w-4" />
              新增使用者
            </button>
          </div>

          {/* Selected profile */}
          {selected && (
            <div className="flex-1 min-w-0 space-y-4 overflow-y-auto pr-1">
              <div className="space-y-1.5">
                <SectionLabel>名稱</SectionLabel>
                <Input
                  value={selected.name}
                  onChange={(e) =>
                    updateProfile(selected.id, { name: e.target.value })
                  }
                  className="h-9"
                />
                <div className="flex gap-1.5 pt-1">
                  {PROFILE_COLORS.map((color) => (
                    <button
                      key={color}
                      onClick={() => updateProfile(selected.id, { color })}
                      title={color}
                      className={`h-6 w-6 rounded-full transition-transform ${
                        selected.color === color
                          ? "ring-2 ring-offset-2 ring-offset-background ring-foreground scale-110"
                          : ""
                      }`}
                      style={{ backgroundColor: color }}
                    />
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <SectionLabel>追蹤的帳號</SectionLabel>
                <AccountsEditor
                  profile={selected}
                  onChange={(accounts) =>
                    updateProfile(selected.id, { accounts })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <SectionLabel>PIN（選用）</SectionLabel>
                <PinEditor key={selected.id} profile={selected} />
              </div>

              <div className="space-y-1.5 rounded-md border border-destructive/30 p-3">
                <SectionLabel>刪除使用者</SectionLabel>
                {profiles.length <= 1 ? (
                  <p className="text-[11px] text-muted-foreground">
                    至少要保留一個使用者。
                  </p>
                ) : (
                  <>
                    <p className="text-[11px] text-muted-foreground">
                      會一併刪除「{selected.name}
                      」的所有棋局和戰術題，無法復原。請輸入名稱確認：
                    </p>
                    <div className="flex gap-1.5">
                      <Input
                        value={confirmName}
                        onChange={(e) => setConfirmName(e.target.value)}
                        placeholder={selected.name}
                        className="h-9 text-sm"
                      />
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={confirmName !== selected.name}
                        onClick={async () => {
                          await deleteProfile(selected.id);
                          // The profile's games/cards are gone from
                          // IndexedDB; refresh the in-memory copies.
                          await useGameArchiveStore
                            .getState()
                            .fetchArchivedGames();
                          await useTacticsNotebookStore
                            .getState()
                            .fetchTacticCards();
                          select(useProfileStore.getState().activeProfileId);
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        刪除
                      </Button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
