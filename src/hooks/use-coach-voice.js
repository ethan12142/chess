import { useCallback, useEffect, useRef, useState } from "react";

import { describeScan, scanPosition } from "@/lib/board-scan";
import { isSpeechSupported, speak, stopSpeaking } from "@/lib/speech";
import {
  feedbackLine,
  gameOverLine,
  hintLine,
  opponentLine,
  resultLine,
  scanLine,
  turnLine,
} from "@/lib/spoken-coach";
import useProfileStore from "@/store/use-profile-store";

const DEFAULTS = { enabled: false, simple: false };
const storageKey = (profileId) => `chess-coach-voice:${profileId ?? "default"}`;

const loadSettings = (profileId) => {
  try {
    return {
      ...DEFAULTS,
      ...JSON.parse(localStorage.getItem(storageKey(profileId)) || "{}"),
    };
  } catch {
    return DEFAULTS;
  }
};

/**
 * Speaks the coached-play coach aloud in Mandarin, for students who can't
 * read the panel. On/off and the simple (pre-reader) wording are kept per
 * profile, so each child's profile remembers its own setting.
 * @param {{ sparring: object, game: import("chess.js").Chess, playerColor: string, selfPlay: boolean }} options
 */
const useCoachVoice = ({ sparring, game, playerColor, selfPlay }) => {
  const profileId = useProfileStore((s) => s.activeProfileId);
  const [settings, setSettings] = useState(() => loadSettings(profileId));
  const [settingsFor, setSettingsFor] = useState(profileId);
  if (settingsFor !== profileId) {
    setSettingsFor(profileId);
    setSettings(loadSettings(profileId));
  }

  const update = useCallback(
    (changes) => {
      setSettings((previous) => {
        const next = { ...previous, ...changes };
        try {
          localStorage.setItem(storageKey(profileId), JSON.stringify(next));
        } catch {
          /* storage unavailable — the setting just won't persist */
        }
        return next;
      });
    },
    [profileId],
  );

  const lastSpokenReference = useRef("");
  const say = useCallback((text, options) => {
    if (!text) return;
    lastSpokenReference.current = text;
    speak(text, options);
  }, []);

  const { phase, result, hintLevel, scanShown, critical, isRetry, hints } =
    sparring;
  const previousReference = useRef({
    phase: null,
    result: null,
    hintLevel: 0,
    scanShown: false,
  });

  useEffect(() => {
    const previous = previousReference.current;
    previousReference.current = { phase, result, hintLevel, scanShown };
    if (!settings.enabled) return;
    const { simple } = settings;
    const parts = [];
    let interrupt = false;

    // The answer to the move just played — also when the student chose to
    // play on after a mistake ("feedback" → onward).
    if (
      result &&
      phase !== "feedback" &&
      (result !== previous.result || previous.phase === "feedback")
    ) {
      parts.push(resultLine({ moment: result, simple }));
    }
    if (phase !== previous.phase) {
      if (phase === "feedback" && result) {
        parts.push(feedbackLine({ moment: result, simple }));
      } else if (phase === "critical" || phase === "your-turn") {
        parts.push(turnLine({ phase, critical, isRetry, simple }));
      } else if (phase === "opponent" && selfPlay) {
        parts.push(opponentLine({ simple, playerColor }));
      } else if (phase === "over") {
        parts.push(gameOverLine({ game, playerColor, simple }));
      }
    }
    // Things the student just asked for are said right away.
    if (hintLevel > previous.hintLevel) {
      const { fen, lines } = sparring.turnContext();
      parts.push(
        hintLine({
          level: hintLevel,
          hints,
          fen,
          bestUci: lines[0]?.pv?.[0],
          simple,
        }),
      );
      interrupt = true;
    }
    if (scanShown && !previous.scanShown) {
      const last = game.history({ verbose: true }).at(-1);
      const lines = describeScan(
        scanPosition(game.fen(), last ? { to: last.to, san: last.san } : null),
      );
      parts.push(scanLine({ lines, simple }));
      interrupt = true;
    }

    say(parts.filter(Boolean).join(" "), { interrupt });
  }, [phase, result, hintLevel, scanShown, settings]); // eslint-disable-line react-hooks/exhaustive-deps

  // Stop talking when coached play closes.
  useEffect(() => () => stopSpeaking(), []);

  const setEnabled = useCallback(
    (enabled) => {
      update({ enabled });
      if (enabled) speak("語音已開啟。", { interrupt: true });
      else stopSpeaking();
    },
    [update],
  );

  const setSimple = useCallback((simple) => update({ simple }), [update]);

  /** Say the last thing again. */
  const replay = useCallback(
    () => speak(lastSpokenReference.current, { interrupt: true }),
    [],
  );

  return {
    supported: isSpeechSupported(),
    enabled: settings.enabled,
    simple: settings.simple,
    setEnabled,
    setSimple,
    replay,
    say,
  };
};

export default useCoachVoice;
