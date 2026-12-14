"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Arena from "@/components/Arena";
import Lobby from "@/components/Lobby";
import Results from "@/components/Results";
import WaitingRoom from "@/components/WaitingRoom";
import { useGameConnection } from "@/hooks/useGameConnection";
import { useInstallPrompt } from "@/hooks/useInstallPrompt";
import { preloadPoseModel, usePoseTracker } from "@/hooks/usePoseTracker";
import { usePracticeSession } from "@/hooks/usePracticeSession";
import { useSettings } from "@/hooks/useSettings";
import { loadName, loadWeapon, saveName, saveWeapon } from "@/lib/identity";
import { enterGameMode, exitGameMode, registerServiceWorker } from "@/lib/pwa";
import { hasSeenTutorial, markTutorialSeen } from "@/lib/settings";
import { sounds, vibrate } from "@/lib/sound";
import { type Ack, type BestOf, ROOM_CODE_LENGTH, type WeaponId, ZONE_LABEL } from "@d3athsync/shared";

interface Toast {
  id: number;
  text: string;
}

export default function Game() {
  const [name, setName] = useState("");
  const [weapon, setWeapon] = useState<WeaponId>("pistol");
  const [inviteCode, setInviteCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [hurt, setHurt] = useState({ count: 0, text: "" });
  const [incoming, setIncoming] = useState(0);
  const [showTutorial, setShowTutorial] = useState(false);
  const toastId = useRef(0);
  const youIdRef = useRef<string | null>(null);

  const { settings, update: updateSettings } = useSettings();
  const install = useInstallPrompt();

  const toast = useCallback((text: string) => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-2), { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);

  const conn = useGameConnection({
    onNotice: toast,
    onHit: (e) => {
      if (e.target !== youIdRef.current) return;
      sounds.gun(e.weapon, 0.35);
      sounds.hurt();
      vibrate(e.zone === "head" ? [80, 40, 160] : 150);
      setHurt((h) => ({ count: h.count + 1, text: `HIT ${ZONE_LABEL[e.zone]} −${e.damage}` }));
    },
    onShotFired: (e) => {
      sounds.gun(e.weapon, 0.25);
      setIncoming((n) => n + 1);
    },
  });
  const practice = usePracticeSession();

  // Practice runs locally and takes over the screens while active.
  const inPractice = practice.room !== null;
  const game = inPractice ? practice : conn;
  const room = game.room;
  youIdRef.current = conn.room?.youId ?? null;

  const tracker = usePoseTracker(!!room);

  // Restore saved callsign/weapon, read ?room= invite, warm up the model.
  useEffect(() => {
    setName(loadName());
    setWeapon(loadWeapon());
    setShowTutorial(!hasSeenTutorial());
    const code = new URLSearchParams(window.location.search).get("room");
    if (code) setInviteCode(code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, ROOM_CODE_LENGTH));
    registerServiceWorker();
    preloadPoseModel();
  }, []);

  // Audio can only start after a user gesture.
  useEffect(() => {
    const unlock = () => sounds.unlock();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  // Leave full screen / orientation lock when back in the lobby.
  useEffect(() => {
    if (!room) exitGameMode();
  }, [room]);

  // The first-match tips are shown once, during the first countdown.
  useEffect(() => {
    if (showTutorial && room?.phase === "playing") {
      markTutorialSeen();
      setShowTutorial(false);
    }
  }, [showTutorial, room?.phase]);

  const handleResult = useCallback(
    (res: Ack) => {
      if (!res.ok) toast(res.error ?? "Something went wrong. Try again.");
      return res.ok;
    },
    [toast]
  );

  const run = useCallback(
    async (action: () => Promise<Ack>) => {
      setBusy(true);
      const ok = handleResult(await action());
      setBusy(false);
      return ok;
    },
    [handleResult]
  );

  const clearInvite = () => {
    setInviteCode("");
    if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
  };

  const create = () => run(() => conn.createRoom(name, weapon));
  const quickMatch = () => run(() => conn.quickMatch(name, weapon));
  const join = async (code: string) => {
    if (await run(() => conn.joinRoom(code, name, weapon))) clearInvite();
  };

  // Follow an invite link automatically once connected.
  const autoJoined = useRef(false);
  useEffect(() => {
    if (!inviteCode || autoJoined.current || conn.status !== "connected" || conn.room !== null || inPractice) return;
    autoJoined.current = true;
    void join(inviteCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inviteCode, conn.status, conn.room, inPractice]);

  const changeName = (n: string) => {
    setName(n);
    saveName(n);
  };

  const changeWeapon = (w: WeaponId) => {
    setWeapon(w);
    saveWeapon(w);
    game.setWeapon(w);
  };

  const ready = (r: boolean) => {
    // Full screen + portrait lock need a tap, so request them here.
    if (r) void enterGameMode();
    game.setReady(r);
  };

  const setFormat = (bestOf: BestOf) => game.setFormat(bestOf);

  const leave = () => {
    void game.leaveRoom();
  };

  let screen: React.ReactNode;
  if (!room) {
    screen = (
      <Lobby
        status={conn.status}
        connectingSince={conn.connectingSince}
        latencyMs={conn.latencyMs}
        name={name}
        onNameChange={changeName}
        inviteCode={inviteCode}
        busy={busy || conn.room === undefined}
        onCreate={create}
        onJoin={join}
        onQuickMatch={quickMatch}
        onPractice={() => practice.start(name, weapon)}
        install={install}
        settings={settings}
        onSettings={updateSettings}
      />
    );
  } else if (room.phase === "waiting") {
    screen = (
      <WaitingRoom
        room={room}
        practice={inPractice}
        tracker={tracker}
        onReady={ready}
        onWeapon={changeWeapon}
        onFormat={setFormat}
        onLeave={leave}
        onToast={toast}
        settings={settings}
        onSettings={updateSettings}
      />
    );
  } else if (room.phase === "countdown" || room.phase === "playing") {
    screen = (
      <Arena
        room={room}
        practice={inPractice}
        roomReceivedAt={game.roomReceivedAt}
        latencyMs={inPractice ? null : conn.latencyMs}
        tracker={tracker}
        onShoot={game.shoot}
        onLeave={leave}
        hurt={hurt}
        incoming={incoming}
        showTutorial={showTutorial}
      />
    );
  } else {
    screen = (
      <Results room={room} practice={inPractice} elapsedMs={practice.elapsedMs} onRematch={game.rematch} onLeave={leave} />
    );
  }

  return (
    <div className="min-h-dvh bg-black text-white">
      <div className="scanlines pointer-events-none fixed inset-0 z-50" aria-hidden />
      {screen}
      {conn.room && conn.status !== "connected" && (
        <div className="font-orbitron fixed inset-x-0 top-0 z-40 bg-orange-500/90 py-1 text-center text-xs text-black">
          CONNECTION LOST. RECONNECTING…
        </div>
      )}
      <div className="pointer-events-none fixed inset-x-0 bottom-36 z-40 flex flex-col items-center gap-2 px-4" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="panel animate-fade-in px-4 py-2 text-center text-sm text-white">
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
