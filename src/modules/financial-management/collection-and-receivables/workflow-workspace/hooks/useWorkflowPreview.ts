"use client";

import { useEffect, useRef, useState } from "react";
import type { Actor, ARState } from "../types";
import type { AREngine } from "../domain/engine";
import { ARService, LocalDemoRepository } from "../services/repository";
import { demoState } from "../fixtures/demo";

export function useWorkflowPreview(actor: Actor) {
  const [state, setState] = useState<ARState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const service = useRef<ARService | null>(null);
  const running = useRef(false);
  useEffect(() => {
    service.current = new ARService(
      new LocalDemoRepository(window.localStorage),
    );
    let active = true;
    service.current
      .repository.load()
      .then((value) => {
        if (active) setState(value);
      })
      .catch((error) => {
        if (active)
          setError(
            error instanceof Error
              ? error.message
              : "Unable to load local demo.",
          );
      });
    return () => {
      active = false;
    };
  }, []);
  async function openPreview() {
    if (!service.current || running.current) return;
    running.current = true;
    setBusy(true);
    try {
      setState(await service.current.initialize(demoState()));
      setError("");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to open preview.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  async function execute<T>(work: (engine: AREngine) => T): Promise<T> {
    if (!state || !service.current || running.current)
      throw new Error("Workspace is loading or another action is running.");
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const transaction = await service.current.execute(
        state.revision,
        actor,
        work,
      );
      setState(transaction.state);
      return transaction.result;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Action failed.";
      setError(message);
      throw error;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  async function reload() {
    try {
      const current = await service.current?.repository.load();
      if (current) setState(current);
      setError("");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Reload failed.");
    }
  }
  return { state, error, busy, execute, reload, openPreview };
}
