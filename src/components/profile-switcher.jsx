import { Check, ChevronDown, Lock, Users } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import useProfileStore from "@/store/use-profile-store";

/** Round avatar with the profile's initial and color. */
export const ProfileAvatar = ({ profile, size = "h-6 w-6 text-xs" }) => (
  <span
    className={`${size} rounded-full flex items-center justify-center font-bold text-white shrink-0`}
    style={{ backgroundColor: profile?.color || "#64748b" }}
  >
    {(profile?.name || "?").slice(0, 1).toUpperCase()}
  </span>
);

/** Asks for a profile's PIN before switching to it. */
const PinPrompt = ({ profile, onCancel, onUnlocked }) => {
  const verifyPin = useProfileStore((s) => s.verifyPin);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");

  const submit = async () => {
    if (await verifyPin(profile.id, pin)) onUnlocked();
    else {
      setError("PIN 不正確。");
      setPin("");
    }
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onCancel()}>
      <DialogContent className="max-w-xs">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ProfileAvatar profile={profile} />
            {profile.name}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Input
            autoFocus
            type="password"
            inputMode="numeric"
            maxLength={8}
            placeholder="輸入 PIN"
            value={pin}
            onChange={(e) => {
              setPin(e.target.value.replaceAll(/\D/g, ""));
              setError("");
            }}
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
          {error && <p className="text-xs text-red-400">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={onCancel}>
              Cancel
            </Button>
            <Button size="sm" onClick={submit} disabled={!pin}>
              進入
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

/**
 * Top-bar profile picker: shows who's using the app, switches profiles
 * (with PIN check), and opens profile management.
 * @param {{ onManage: () => void }} props
 */
export default function ProfileSwitcher({ onManage }) {
  const profiles = useProfileStore((s) => s.profiles);
  const active = useProfileStore((s) => s.activeProfile());
  const switchProfile = useProfileStore((s) => s.switchProfile);
  const [locked, setLocked] = useState(null);

  const choose = (profile) => {
    if (profile.id === active?.id) return;
    if (profile.pinHash) setLocked(profile);
    else switchProfile(profile.id);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="flex items-center gap-2 rounded-full border border-border pl-1 pr-2.5 py-1 hover:bg-secondary transition-colors"
            title="切換使用者"
          >
            <ProfileAvatar profile={active} />
            <span className="text-sm font-medium max-w-[120px] truncate">
              {active?.name}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60">
          <DropdownMenuLabel className="text-xs text-muted-foreground">
            切換使用者
          </DropdownMenuLabel>
          {profiles.map((profile) => (
            <DropdownMenuItem
              key={profile.id}
              onSelect={() => choose(profile)}
              className="gap-2"
            >
              <ProfileAvatar profile={profile} />
              <div className="flex-1 min-w-0">
                <p className="truncate text-sm">{profile.name}</p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {profile.accounts.length
                    ? profile.accounts.map((a) => a.username).join("、")
                    : "尚未加入帳號"}
                </p>
              </div>
              {profile.pinHash && (
                <Lock className="h-3 w-3 text-muted-foreground" />
              )}
              {profile.id === active?.id && (
                <Check className="h-3.5 w-3.5 text-primary" />
              )}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onManage} className="gap-2">
            <Users className="h-3.5 w-3.5" />
            管理使用者與帳號
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {locked && (
        <PinPrompt
          profile={locked}
          onCancel={() => setLocked(null)}
          onUnlocked={() => {
            switchProfile(locked.id);
            setLocked(null);
          }}
        />
      )}
    </>
  );
}
