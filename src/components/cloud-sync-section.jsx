import { Cloud, CloudOff, Loader2, RefreshCw } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  getSyncStatus,
  isCloudConfigured,
  sendMagicLink,
  signOut,
  SYNC_STATUS_EVENT,
  syncNow,
} from "@/lib/cloud-sync";

const subscribe = (callback) => {
  globalThis.addEventListener(SYNC_STATUS_EVENT, callback);
  return () => globalThis.removeEventListener(SYNC_STATUS_EVENT, callback);
};

const formatTime = (ms) =>
  ms
    ? new Date(ms).toLocaleString(undefined, {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "never";

/** Settings block: sign in with an email link, then games sync to Supabase. */
const CloudSyncSection = () => {
  const status = useSyncExternalStore(subscribe, getSyncStatus);
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState(null);
  const [error, setError] = useState(null);

  if (!isCloudConfigured) {
    return (
      <div className="space-y-1 rounded-md border border-border p-3">
        <label className="flex items-center gap-2 text-sm font-medium">
          <CloudOff className="h-4 w-4" />
          Cloud Sync
        </label>
        <p className="text-xs text-muted-foreground">
          Not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to
          back up games and sync across devices.
        </p>
      </div>
    );
  }

  const handleSend = async (event) => {
    event.preventDefault();
    setSending(true);
    setError(null);
    try {
      await sendMagicLink(email.trim());
      setSentTo(email.trim());
    } catch (error_) {
      setError(error_.message ?? String(error_));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <label className="flex items-center gap-2 text-sm font-medium">
        <Cloud className="h-4 w-4" />
        Cloud Sync 雲端同步
      </label>

      {status.user ? (
        <>
          <p className="text-xs text-muted-foreground">
            Signed in as{" "}
            <span className="font-medium">{status.user.email}</span>. Games,
            tactic cards, progress and profiles back up automatically.
          </p>
          <p className="text-xs text-muted-foreground">
            Last sync: {formatTime(status.lastSync)}
          </p>
          {status.error && (
            <p className="text-xs text-destructive">
              Sync failed: {status.error}
            </p>
          )}
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={status.syncing}
              onClick={() => syncNow()}
            >
              {status.syncing ? (
                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="mr-1 h-3 w-3" />
              )}
              Sync now
            </Button>
            <Button size="sm" variant="ghost" onClick={() => signOut()}>
              Sign out
            </Button>
          </div>
        </>
      ) : sentTo ? (
        <p className="text-xs text-muted-foreground">
          Sign-in link sent to <span className="font-medium">{sentTo}</span>.
          Open it in this browser to finish signing in. 請到信箱點登入連結。
        </p>
      ) : (
        <form onSubmit={handleSend} className="space-y-2">
          <p className="text-xs text-muted-foreground">
            Sign in to back up your data so clearing the browser doesn&apos;t
            lose it. We&apos;ll email you a sign-in link — no password.
          </p>
          <div className="flex gap-2">
            <Input
              type="email"
              required
              placeholder="you@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <Button type="submit" size="sm" disabled={sending || !email}>
              {sending && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
              Send link
            </Button>
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
        </form>
      )}
    </div>
  );
};

export default CloudSyncSection;
